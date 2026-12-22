/* eslint-disable import/first -- vi.mock 必须写在被 mock 的 import 之前（vitest 会提升 mock） */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';



const memory = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  failMove: (_uri: string): boolean => false,
  deleted: [] as string[],
}));

const concat = (chunks: Uint8Array[]): Uint8Array => {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
};

vi.mock('expo-file-system', () => {
  const files = memory.files;
  const keyOf = (parts: unknown[]) =>
    parts.map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? ''))).join('/');

  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = keyOf(parts);
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.get(this.uri)?.length ?? 0;
    }
    create() {
      if (!files.has(this.uri)) files.set(this.uri, new Uint8Array(0));
    }
    delete() {
      memory.deleted.push(this.uri);
      files.delete(this.uri);
    }
    async move(to: File) { this.moveSync(to); }
    moveSync(to: File) {
      if (memory.failMove(to.uri)) {
        files.delete(to.uri);
        throw Error('模拟写入失败');
      }
      files.set(to.uri, files.get(this.uri)!);
      files.delete(this.uri);
      this.uri = to.uri;
    }
    async copy(to: File) {
      files.set(to.uri, files.get(this.uri)!);
    }
    async write(data: string | Uint8Array) {
      files.set(this.uri, typeof data === 'string' ? new TextEncoder().encode(data) : data);
    }
    async text() {
      return new TextDecoder().decode(files.get(this.uri) ?? new Uint8Array(0));
    }
    readableStream() {
      const bytes = files.get(this.uri) ?? new Uint8Array(0);
      let offset = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.length) {
            controller.close();
            return;
          }
          controller.enqueue(bytes.slice(offset, offset + 16));
          offset += 16;
        },
      });
    }
    writableStream() {
      const uri = this.uri;
      const parts: Uint8Array[] = [];
      return new WritableStream<Uint8Array>({
        write(chunk) {
          parts.push(chunk.slice());
        },
        close() {
          files.set(uri, concat(parts));
        },
      });
    }
  }

  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = keyOf(parts);
    }
    get exists() {
      return true;
    }
    create() {}
    delete() {}
    list() {
      return [...files.keys()].filter(uri => uri.startsWith(this.uri + '/')).map(uri => new File(uri));
    }
  }

  return {
    File,
    Directory,
    Paths: { document: new Directory('file:///documents'), cache: new Directory('file:///cache'), availableDiskSpace: 1 << 30 },
  };
});

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => true),
  shareAsync: vi.fn(async () => undefined),
}));

import { emptyDb, type Db, type ExtraTake } from '../../domain/types';
import { createBatch, inspect, deliver, restoreBatch, canShareCsv, shareBatchCsv, listDeliveryHistory, type Batch } from '../export';
import { Paths } from 'expo-file-system';
import { ROOT } from '../fs';
import { shareAsync } from 'expo-sharing';
import { planParts } from '../../domain/exportParts';

function seedDb(): Db {
  const db = emptyDb(0);
  db.plans.push({ id: 'p1', editOrder: ['s1','s2','s3'], shootOrder: null, round: null, title: '厨房快手菜: 第3期', createdAt: 0, updatedAt: 0 });
  db.shots.push(
    { id: 's1', planId: 'p1', name: '开场 · 切菜特写', tagIds: [], cancelled: false, retakeRequested: false, confirmedIds: [], lastTakeNo: 2, referenceId: 'r1', startMs: 0, endMs: 1000, createdAt: 0 },
    { id: 's2', planId: 'p1', name: '空镜/摆盘', tagIds: [], cancelled: false, retakeRequested: false, confirmedIds: [], lastTakeNo: 2, referenceId: 'r1', startMs: 0, endMs: 1000, createdAt: 0 },
    { id: 's3', planId: 'p1', name: '还没有素材', tagIds: [], cancelled: false, retakeRequested: false, confirmedIds: [], lastTakeNo: 2, referenceId: 'r1', startMs: 0, endMs: 1000, createdAt: 0 },
  );
  db.materials.push(
    { id: 'm1', shotId: 's1', uri: 'file:///docs/Slate/plans/p1/shots/s1/a.mp4', thumbUri: null, durationMs: 1000, sizeBytes: 3, takeNo: 1, rating: 'pending', reviewed: false, requestId: 'a', availability: 'present', createdAt: 100 },
    { id: 'm2', shotId: 's1', uri: 'file:///docs/Slate/plans/p1/shots/s1/b.mov', thumbUri: null, durationMs: 1000, sizeBytes: 2, takeNo: 2, rating: 'preferred', reviewed: true, requestId: 'b', availability: 'present', createdAt: 200 },
  );
  memory.files.set(db.materials[0].uri, new Uint8Array([1, 2, 3]));
  memory.files.set(db.materials[1].uri, new Uint8Array([4, 5]));
  return db;
}

function addExtra(db: Db, extraNo = 2, sizeBytes = 6) {
  const id = 'e' + extraNo;
  const extra: ExtraTake = { id, extraNo, sizeBytes, requestId: id, durationMs: 100, createdAt: 99,
    uri: 'file:///docs/Slate/plans/p1/extras/' + id + '.mov', thumbUri: null, availability: 'present' };
  const plan = db.plans[0];
  (plan.extras ??= []).unshift(extra);
  plan.lastExtraNo = extraNo;
  memory.files.set(extra.uri, new Uint8Array(sizeBytes).fill(extraNo));
  return extra;
}

function moveExtra(db: Db) {
  const { extraNo, ...extra } = db.plans[0].extras!.pop()!;
  db.materials.push({ ...extra, shotId: 's2', takeNo: ++db.shots[1].lastTakeNo, rating: 'pending',
    reviewed: false, originExtraNo: extraNo });
}

const exportsPath = 'file:///documents/Slate/plans/p1/exports/';
const legacyKey = exportsPath + 'delivery-v2-default.json';
const pointer = exportsPath + 'delivery-current-default.json';
const snapshot = (batch: Batch) => exportsPath + 'delivery-batch-' + batch.id + '.json';
const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

function downgrade(batch: Batch) {
  memory.files.set(legacyKey, json(batch));
  memory.files.delete(snapshot(batch));
  memory.files.delete(pointer);
}

describe('导出目录结构', () => {
  it('iOS 升级后保留旧快照收件状态，再次保存不写绝对路径', async () => {
    const root = ROOT.uri;
    const newRoot = 'file:///var/mobile/Containers/Data/Application/BBBB/Documents/Slate';
    try {
      Object.assign(ROOT,{uri:newRoot});
      const db = seedDb();
      for (const m of db.materials) {
        const uri = m.uri.replace('file:///docs/Slate',newRoot);
        memory.files.set(uri,memory.files.get(m.uri)!);
        m.uri = uri;
      }
      const current = () => inspect(db,'p1','default');
      const batch = await deliver(createBatch(current()),0,'share',current);
      const key = snapshot(batch);
      expect(new TextDecoder().decode(memory.files.get(key))).toContain('slate:/plans/');
      memory.files.set(key,json(JSON.parse(JSON.stringify(batch).replaceAll('/BBBB/','/AAAA/'))));
      expect(await restoreBatch(current())).toEqual(batch);
      const received = await deliver(batch,0,'receive',current);
      expect(await restoreBatch(current())).toEqual(received);
      expect(new TextDecoder().decode(memory.files.get(key))).not.toContain(newRoot);
    } finally {
      Object.assign(ROOT,{uri:root});
    }
  });

  it('非空但长度变化的普通原片不可交付，未知原始大小仍按非空检查', () => {
    const db = seedDb();
    memory.files.set(db.materials[1].uri, new Uint8Array([4]));
    const manifest = inspect(db,'p1','default');
    expect(manifest.dirs[0].missing.map(m=>m.id)).toEqual(['m2']);
    expect(manifest.fileCount).toBe(1);
    db.materials[1].sizeBytes = 0;
    expect(inspect(db,'p1','default').fileCount).toBe(2);
  });

  beforeEach(() => {
    memory.files.clear();
    memory.failMove = () => false;
    memory.deleted.length = 0;
    vi.clearAllMocks();
  });

  it('收件回写在旧文件已离开后失败，历史和当前仍能找到原批次并继续确认', async () => {
    const db = seedDb();
    const current = () => inspect(db,'p1','default');
    const sent = await deliver(createBatch(current()),0,'share',current);
    memory.failMove = uri => uri === snapshot(sent);
    await expect(deliver(sent,0,'receive',current)).rejects.toThrow('模拟写入失败');
    memory.failMove = () => false;
    expect(await listDeliveryHistory('p1')).toEqual([sent]);
    const restored = await restoreBatch(current());
    expect(restored).toEqual(sent);
    expect((await deliver(restored,0,'receive',current)).items[0].status).toBe('已确认收到');
    expect(await listDeliveryHistory('p1')).toHaveLength(1);
  });

  it.each([0, 100000])('归类加拍变短时不可通过预检、ZIP 或直传，预算 %i',async budget=>{
    const db = seedDb();
    const extra = addExtra(db);
    moveExtra(db);
    const current = () => inspect(db,'p1','default');
    memory.files.set(extra.uri,new Uint8Array(1));
    expect(current().missingCount).toBe(1);
    expect(current().needsVerification).toBe(true);
    expect(current().dirs.flatMap(d=>d.files).some(f=>f.id===extra.id)).toBe(false);
    await expect(deliver(createBatch(current(),budget),0,'share',current)).rejects.toThrow('核实');
    expect(shareAsync).not.toHaveBeenCalled();
  });

  it.each(['损坏','丢失'])('已分享的当前副本%s后仍能确认原文件名，拒绝重发和错误释放',async reason=>{
    const db = seedDb();
    const current = () => inspect(db,'p1','default');
    const sent = await deliver(createBatch(current()),0,'share',current);
    const uri = vi.mocked(shareAsync).mock.calls[0][0];
    if(reason==='损坏') memory.files.set(uri,new Uint8Array(1));
    else memory.files.delete(uri);
    const b = await restoreBatch(current());
    expect(b.items[0]).toEqual(sent.items[0]);
    expect(canShareCsv(b)).toBe(false);
    await expect(deliver(b,0,'share',current)).rejects.toThrow();
    const received = await deliver(b,0,'receive',current);
    expect(received.items[0].status).toBe('已确认收到');
    await expect(deliver(received,0,'release',current)).rejects.toThrow('导出副本');
    expect(shareAsync).toHaveBeenCalledTimes(1);
  });

  it('计划和镜头名的百分号转义样式在预览、交付和恢复时使用同一个安全名称',async()=>{
    const db = seedDb();
    db.plans[0].title='100%ABC';
    db.shots[0].name='%2f%2E%2e电线';
    const current = () => inspect(db,'p1','default');
    const sent = await deliver(createBatch(current()),0,'share',current);
    expect(current().rootName).toBe('100％ABC');
    expect(sent.items[0].sharedName).toContain(current().rootName);
    expect(current().dirs[0].dirName).not.toContain('%2');
    expect(await restoreBatch(current())).toEqual(sent);
    expect(db.plans[0].title).toBe('100%ABC');
  });

  it('混合分包按 ID 比对解压字节、实际直传名和两份清单，归类后只保留正式路径', async () => {
    const db = seedDb();
    addExtra(db);
    addExtra(db, 3, 5000);
    const current = () => inspect(db, 'p1', 'default');
    const tree = current();
    const budget = Math.max(...planParts(tree, undefined, 5).slice(0, 3).map(p => p.bytes));
    const parts = planParts(tree, budget);
    expect(parts.map(p => p.kind)).toEqual(['zip', 'zip', 'zip', 'original']);
    let batch = createBatch(tree, budget);
    for (let i = 0; i < parts.length; i++) batch = await deliver(batch, i, 'share', current);
    await shareBatchCsv(batch, current);
    const calls = vi.mocked(shareAsync).mock.calls.map(([uri]) => uri);
    const rows = new TextDecoder().decode(memory.files.get(calls[4])).trim().split('\r\n').slice(1);
    expect(rows).toHaveLength(4);
    expect(batch.fileIds.flat()).toEqual(['m1', 'm2', 'e2', 'e3']);
    for (const [i, part] of parts.entries()) {
      const file = part.files[0];
      const output = memory.files.get(calls[i])!;
      expect(rows[i]).toContain('"' + calls[i].split('/').pop() + '"');
      if (i >= 2) expect(rows[i]).toContain(`"","临时加拍","0${i}","待筛选"`);
      if (part.kind === 'zip') {
        const zip = unzipSync(output);
        const csv = new TextDecoder().decode(zip[tree.rootName + '/00_拍摄说明/清单.csv']);
        expect(csv.trim().split('\r\n')).toHaveLength(2);
        expect(csv).toContain(file.relativePath);
        expect(rows[i]).toContain(file.relativePath);
        expect(zip[tree.rootName + '/' + file.relativePath]).toEqual(memory.files.get(file.uri));
      } else {
        expect(calls[i]).toMatch(/临时加拍_b-.*_加拍_第03条\.mov$/);
        expect(output).toEqual(memory.files.get(file.uri));
      }
    }
    moveExtra(db);
    expect(current().dirs.flatMap(d => d.files).filter(f => f.id === 'e2').map(f => f.relativePath))
      .toEqual(['02_空镜摆盘/待筛选_第03条.mov']);
    await expect(deliver(batch, 0, 'share', current)).rejects.toThrow('变化');
    await expect(shareBatchCsv(batch, current)).rejects.toThrow('变化');
    expect(shareAsync).toHaveBeenCalledTimes(5);
  });

  it('临时原片长度不符不交付，生成期间归类不分享', async () => {
    const db = seedDb();
    const extra = addExtra(db);
    const current = () => inspect(db, 'p1', 'default');
    memory.files.set(extra.uri, new Uint8Array(1));
    expect(current().missingCount).toBe(1);
    memory.files.set(extra.uri, new Uint8Array(extra.sizeBytes));
    await expect(deliver(createBatch(current()), 0, 'share', current, () => {
      if (db.plans[0].extras?.length) moveExtra(db);
    })).rejects.toThrow('变化');
    expect(shareAsync).not.toHaveBeenCalled();
  });

  it('归类后首次读取 0.2.5 旧记录，重启、新包、确认、释放互相独立且不能重发旧清单', async () => {
    const db = seedDb();
    const extra = addExtra(db);
    const current = () => inspect(db, 'p1', 'default');
    const old = await deliver(createBatch(current()), 0, 'share', current);
    const copy = vi.mocked(shareAsync).mock.calls[0][0];
    downgrade(old);
    moveExtra(db);
    vi.resetModules();
    const restarted = await import('../export');
    const draft = await restarted.restoreBatch(current());
    expect(draft.id).not.toBe(old.id);
    expect(memory.files.has(snapshot(old))).toBe(true);
    expect(await listDeliveryHistory('p1')).toEqual([old]);
    const newer = await restarted.deliver(draft, 0, 'share', current);
    const newCopy = vi.mocked(shareAsync).mock.calls[1][0];
    vi.resetModules();
    const fresh = await import('../export');
    const history = await fresh.listDeliveryHistory('p1');
    const original = history.find(b => b.id === old.id)!;
    await expect(deliver(original, 0, 'share', () => old.tree)).rejects.toThrow('变化');
    await expect(shareBatchCsv(original, () => old.tree)).rejects.toThrow('变化');
    const received = await fresh.deliver(original, 0, 'receive', current);
    expect(received.items[0].status).toBe('已确认收到');
    expect(await restoreBatch(current())).toEqual(newer);
    expect(memory.files.has(copy)).toBe(true);
    const released = await fresh.deliver(received, 0, 'release', current);
    await fresh.deliver(received, 0, 'release', current);
    expect(released.items[0].released).toBe(true);
    expect(memory.deleted.filter(k => k === copy)).toHaveLength(1);
    expect(memory.files.has(copy)).toBe(false);
    expect(memory.files.has(newCopy)).toBe(true);
    expect(memory.files.get(extra.uri)).toEqual(new Uint8Array(6).fill(2));
    vi.resetModules();
    const afterRelease = await import('../export');
    expect(await afterRelease.listDeliveryHistory('p1')).toEqual([newer]);
    expect(await afterRelease.restoreBatch(current())).toEqual(newer);
    expect(memory.files.get(legacyKey)).toEqual(json(old));
    expect(shareAsync).toHaveBeenCalledTimes(2);
  });

  it('0.2.5 标题和镜头名允许 # 与普通百分号，续传和释放按原名称核对', async () => {
    const db = seedDb();
    db.plans[0].title = '样片 #2 100%';
    db.shots[0].name = '工人 #3';
    const current = () => inspect(db, 'p1', 'default');
    const old = createBatch(current());
    const name = '样片 #2 100%_' + old.id + '_01-of-01.zip';
    const bytes = planParts(old.tree)[0].bytes;
    old.items[0] = { status: '已发起分享', sharedName: name, bytes };
    memory.files.set(exportsPath + name, new Uint8Array(bytes));
    downgrade(old);
    const resumed = await restoreBatch(current());
    expect(resumed).toEqual(old);
    const received = await deliver(resumed, 0, 'receive', current);
    await deliver(received, 0, 'release', current);
    expect(memory.files.has(exportsPath + name)).toBe(false);
  });

  it('归类后即使无可交付视频，原件直传只能确认，历史清单不再包含已确认的原件', async () => {
    const db = seedDb();
    db.materials = [];
    const extra = addExtra(db);
    const current = () => inspect(db, 'p1', 'default');
    const paths = Paths as { availableDiskSpace: number };
    const free = paths.availableDiskSpace;
    try {
      paths.availableDiskSpace = 1;
      const old = await deliver(createBatch(current(), 0), 0, 'share', current);
      expect(old.items[0]).toMatchObject({ original: true, sharedName: 'e2.mov' });
      moveExtra(db);
      db.materials[0].rating = 'rejected';
      expect((await restoreBatch(current())).items).toEqual([]);
      expect(await listDeliveryHistory('p1')).toEqual([old]);
      const received = await deliver(old, 0, 'receive', current);
      await expect(deliver(received, 0, 'release', current)).rejects.toThrow('导出副本');
      expect(await listDeliveryHistory('p1')).toEqual([]);
      expect(memory.files.get(extra.uri)).toEqual(new Uint8Array(6).fill(2));
    } finally {
      paths.availableDiskSpace = free;
    }
  });

  it('0.2.5 迁移失败保留旧件，重试后原批次续传，不让旧状态回写', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    const old = await deliver(createBatch(current(), 0), 0, 'share', current);
    downgrade(old);
    memory.failMove = uri => uri === snapshot(old);
    await expect(restoreBatch(current())).rejects.toThrow('模拟写入失败');
    expect(memory.files.get(legacyKey)).toEqual(json(old));
    expect(memory.files.has(pointer)).toBe(false);
    memory.failMove = () => false;
    const restored = await restoreBatch(current());
    expect(restored.id).toEqual(old.id);
    const continued = await deliver(restored, 1, 'share', current);
    expect(continued.items.map(item => item.status)).toEqual(['已发起分享', '已发起分享']);
    expect((await listDeliveryHistory('p1'))[0]).toEqual(continued);
    expect(await restoreBatch(current())).toEqual(continued);
  });

  it('新快照写完后切换指针失败不分享，新旧批次并存，旧回执不夺回指针', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    let complete!: () => void;
    let started!: () => void;
    const launch = new Promise<void>(resolve => { started = resolve; });
    vi.mocked(shareAsync).mockImplementationOnce(() => new Promise(resolve => {
      complete = () => resolve();
      started();
    }));
    const first = createBatch(current());
    const slow = deliver(first, 0, 'share', current);
    await launch;
    const next = createBatch(current());
    memory.failMove = uri => uri === pointer;
    await expect(deliver(next, 0, 'share', current)).rejects.toThrow('模拟写入失败');
    expect(memory.files.has(snapshot(next))).toBe(true);
    expect((await restoreBatch(current())).id).toEqual(first.id);
    expect(shareAsync).toHaveBeenCalledTimes(1);
    memory.failMove = () => false;
    const newer = await deliver(createBatch(current()), 0, 'share', current);
    complete();
    const old = await slow;
    expect((await listDeliveryHistory('p1')).find(b => b.id === first.id)).toEqual(old);
    expect(await restoreBatch(current())).toEqual(newer);
    await expect(deliver(old, 0, 'share', current)).rejects.toThrow('变化');
    await expect(shareBatchCsv(old, current)).rejects.toThrow('变化');
    expect(shareAsync).toHaveBeenCalledTimes(2);
  });

  it('同批并发确认不同项不会覆盖，迟到的再次分享不能把已确认改回分享中', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    const first = await deliver(createBatch(current(), 0), 0, 'share', current);
    const ready = await deliver(first, 1, 'share', current);
    let complete!: () => void;
    let started!: () => void;
    const launch = new Promise<void>(resolve => { started = resolve; });
    vi.mocked(shareAsync).mockImplementationOnce(() => new Promise(resolve => {
      complete = () => resolve();
      started();
    }));
    const slow = deliver(ready, 0, 'share', current);
    await launch;
    await Promise.all([0, 1].map(index => deliver(ready, index, 'receive', current)));
    complete();
    await slow;
    expect((await restoreBatch(current())).items.map(i => i.status)).toEqual(['已确认收到', '已确认收到']);
  });

  it('历史记录损坏、越界、指向原片或副本大小不符均拒绝释放，删除后写失败只补记一次', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    const first = await deliver(createBatch(current()), 0, 'share', current);
    const copy = vi.mocked(shareAsync).mock.calls[0][0];
    const received = await deliver(first, 0, 'receive', current);
    const newer = await deliver(createBatch(current()), 0, 'share', current);
    const key = snapshot(received);
    for (const mutate of [
      (b: Batch) => { b.tree.planId = '../p2'; },
      (b: Batch) => { b.tree.scope = 'all'; },
      (b: Batch) => { b.tree.rootName = '%2e%2e%2f'; },
      (b: Batch) => { b.tree.dirs[0].files[0].uri = copy; },
      (b: Batch) => { b.fileIds[0].reverse(); },
      (b: Batch) => { b.items[0].sharedName = '../a.mp4'; },
      (b: Batch) => { b.items[0].retry = 1; },
      (b: Batch) => { b.items[0].status = '已发起分享'; },
      (b: Batch) => { b.items[0].bytes = 1; },
      (b: Batch) => { b.items = []; },
    ]) {
      const broken = structuredClone(received);
      mutate(broken);
      memory.files.set(key, json(broken));
      await expect(deliver(received, 0, 'release', current)).rejects.toThrow();
      expect(memory.files.has(copy)).toBe(true);
    }
    memory.files.set(key, json(received));
    const bytes = memory.files.get(copy)!;
    memory.files.set(copy, bytes.slice(1));
    await expect(deliver(received, 0, 'release', current)).rejects.toThrow();
    expect(memory.files.has(copy)).toBe(true);
    memory.files.set(copy, bytes);
    memory.failMove = uri => !memory.files.has(copy) && uri === key;
    await expect(deliver(received, 0, 'release', current)).rejects.toThrow('模拟写入失败');
    memory.failMove = () => false;
    expect(memory.files.has(copy)).toBe(false);
    const pending = (await listDeliveryHistory('p1')).find(b => b.id === received.id)!;
    expect((await deliver(pending, 0, 'release', current)).items[0].released).toBe(true);
    expect(memory.deleted.filter(k => k === copy)).toHaveLength(1);
    expect(await restoreBatch(current())).toEqual(newer);
  });

  it('交付清单与解压目录和原片字节一致', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    const tree = current();
    await deliver(createBatch(tree), 0, 'share', current);
    const data = memory.files.get(vi.mocked(shareAsync).mock.calls[0][0])!;
    expect(data.length).toBe(planParts(tree)[0].bytes);
    const unzipped = unzipSync(data);
    const names = Object.keys(unzipped).sort();

    expect(names).toEqual(
      [
        '厨房快手菜 第3期/',
        '厨房快手菜 第3期/00_拍摄说明/',
        '厨房快手菜 第3期/00_拍摄说明/清单.csv',
        '厨房快手菜 第3期/01_开场 · 切菜特写/',
        '厨房快手菜 第3期/01_开场 · 切菜特写/待筛选_第01条.mp4',
        '厨房快手菜 第3期/01_开场 · 切菜特写/首选_第02条.mov',
        '厨房快手菜 第3期/02_空镜摆盘/',
        '厨房快手菜 第3期/03_还没有素材/',
      ].sort(),
    );
    expect(Array.from(unzipped['厨房快手菜 第3期/01_开场 · 切菜特写/待筛选_第01条.mp4'] ?? [])).toEqual([1, 2, 3]);
  });

  it('标题与镜头名里的非法字符被清掉，不会破坏 zip 路径', () => {
    const db = seedDb();
    db.plans[0]!.title = 'a/b\\c:d*e?f"g<h>i|j';
    const tree = planParts(inspect(db, 'p1', 'default'))[0].entries;
    expect(tree.every((entry) => !/[\\:*?"<>|]/.test(entry.name))).toBe(true);
  });

  it('不同批次不覆盖，取消系统分享不算收到，重启可继续分享和释放', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    await deliver(createBatch(inspect(db, 'p1', 'all')), 0, 'share', () => inspect(db, 'p1', 'all'));
    const batch = await deliver(createBatch(current()), 0, 'share', current);
    const restored = await restoreBatch(current());
    expect(restored.items[0].status).toBe('已发起分享');
    expect(restored.id).toBe(batch.id);
    await deliver(restored, 0, 'share', current);
    const [first, second, third] = vi.mocked(shareAsync).mock.calls.map(call => call[0]);
    expect(first).not.toBe(second);
    expect(second).toBe(third);
    await expect(deliver(restored, 0, 'release', current)).rejects.toThrow('确认');
    const received = await deliver(restored, 0, 'receive', current);
    await deliver(received, 0, 'release', current);
    expect(memory.files.has(first)).toBe(true);
    expect(memory.files.has(second)).toBe(false);
    expect(memory.files.has(db.materials[0].uri)).toBe(true);
  });

  it('预检后源丢失或中途丢失均不分享，保留旧包且清理临时文件', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    await deliver(createBatch(current()), 0, 'share', current);
    const previous = vi.mocked(shareAsync).mock.calls[0][0];
    const batch = createBatch(current());
    await expect(deliver(batch, 0, 'share', current, () => memory.files.delete(db.materials[1].uri))).rejects.toThrow();
    await expect(deliver(batch, 0, 'share', current)).rejects.toThrow('变化');
    expect(memory.files.has(previous)).toBe(true);
    expect([...memory.files.keys()].some(k => k.includes('/partial-'))).toBe(false);
    expect(shareAsync).toHaveBeenCalledTimes(1);
  });

  it('多包可逐包解压，重启后继续第二包，源变化不能分享旧包', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    const budget = Math.max(...planParts(current(), undefined, 5).map(p => p.bytes));
    const batch = createBatch(current(), budget);
    expect(batch.items.length).toBe(2);
    await deliver(batch, 0, 'share', current);
    const restored = await restoreBatch(current());
    expect(restored.items.map(i => i.status)).toEqual(['已发起分享', '待生成']);
    await deliver(restored, 1, 'share', current);
    const videos = vi.mocked(shareAsync).mock.calls.flatMap(([uri], i) => {
      const entries = unzipSync(memory.files.get(uri)!);
      const part = planParts(batch.tree, budget)[i];
      expect(memory.files.get(uri)!.length).toBe(part.bytes);
      expect(part.bytes).toBeLessThanOrEqual(budget);
      const rows = new TextDecoder().decode(entries[batch.tree.rootName + '/00_拍摄说明/清单.csv']).trim().split('\r\n');
      expect(rows).toHaveLength(2);
      return part.files.map(f => {
        expect(rows[1]).toContain(f.relativePath);
        return [...entries[batch.tree.rootName + '/' + f.relativePath]];
      });
    });
    expect(videos).toEqual([[1,2,3], [4,5]]);
    db.materials[0].rating = 'rejected';
    await expect(deliver(restored, 0, 'share', current)).rejects.toThrow('变化');
  });

  it('空间不足时阻止打包，逐条直传原 URI，禁止释放原片', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    const paths = Paths as { availableDiskSpace: number };
    const old = paths.availableDiskSpace;
    paths.availableDiskSpace = 1;
    try {
      await expect(deliver(createBatch(current()), 0, 'share', current)).rejects.toThrow('空间不足');
      const shared = await deliver(createBatch(current(), 0), 0, 'share', current);
      expect(vi.mocked(shareAsync).mock.calls[0][0]).toBe(db.materials[0].uri);
      const received = await deliver(shared, 0, 'receive', current);
      await expect(deliver(received, 0, 'release', current)).rejects.toThrow();
      expect(memory.files.has(db.materials[0].uri)).toBe(true);
    } finally {
      paths.availableDiskSpace = old;
    }
  });

  it('取消或异常后复用已生成副本，副本受损时仅重试当前项', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    vi.mocked(shareAsync).mockRejectedValueOnce(new Error('cancelled'));
    await expect(deliver(createBatch(current()), 0, 'share', current)).rejects.toThrow('cancelled');
    const restored = await restoreBatch(current());
    expect(restored.items[0].status).toBe('已生成');
    const first = vi.mocked(shareAsync).mock.calls[0][0];
    memory.files.set(first, new Uint8Array(1));
    const retry = await restoreBatch(current());
    expect(retry.items[0].status).toBe('待生成');
    await deliver(retry, 0, 'share', current);
    expect(memory.files.get(first)?.length).toBe(1);
    expect(vi.mocked(shareAsync).mock.calls[1][0]).not.toBe(first);
  });

  it('整批清单等待所有实际去向，兼容原 URI 与带名副本，重试改名后拒绝旧清单', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    const first = await deliver(createBatch(current(), 0), 0, 'share', current);
    expect(canShareCsv(first)).toBe(false);
    await expect(shareBatchCsv(first, current)).rejects.toThrow('全部');
    const paths = Paths as { availableDiskSpace: number };
    const old = paths.availableDiskSpace;
    paths.availableDiskSpace = 1;
    try {
      const ready = await deliver(first, 1, 'share', current);
      await shareBatchCsv(ready, current);
      const [copy, original, csv] = vi.mocked(shareAsync).mock.calls.map(call => call[0]);
      const rows = new TextDecoder().decode(memory.files.get(csv)).split('\r\n');
      expect(rows[1]).toContain('"' + copy.split('/').pop() + '","",');
      expect(rows[2]).toContain('"b.mov","",');
      expect(original).toEqual(db.materials[1].uri);
      expect(await restoreBatch(current())).toEqual(ready);
      memory.files.set(copy, new Uint8Array(1));
      expect(canShareCsv(await restoreBatch(current()))).toBe(false);
      await expect(shareBatchCsv(ready, current)).rejects.toThrow('变化');
      expect(shareAsync).toHaveBeenCalledTimes(3);
    } finally {
      paths.availableDiskSpace = old;
    }
  });

  it('旧记录和分包顺序不匹配的记录均不恢复', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    const batch = await deliver(createBatch(current()), 0, 'share', current);
    downgrade(batch);
    const key = legacyKey;
    const legacy = key.replace('-v2-', '-');
    memory.files.set(legacy, memory.files.get(key)!);
    memory.files.delete(key);
    expect((await restoreBatch(current())).id).not.toBe(batch.id);
    for (const changes of [{ format: 1 }, { fileIds: [['m2', 'm1']] }, { budget: -1 }]) {
      memory.files.set(key, new TextEncoder().encode(JSON.stringify({ ...batch, ...changes })));
      expect((await restoreBatch(current())).id).not.toBe(batch.id);
    }
    expect(memory.files.has(legacy)).toBe(true);
  });

  it('ZIP 和直传混合交付，整批清单与两种去向一一对应，修改源后失效', async () => {
    const db = seedDb();
    memory.files.set(db.materials[1].uri, new Uint8Array(5000));
    db.materials[1].sizeBytes = 5000;
    const current = () => inspect(db, 'p1', 'default');
    const budget = 2000;
    expect(planParts(current(), budget).map(part => part.kind)).toEqual(['zip', 'original']);
    const first = await deliver(createBatch(current(), budget), 0, 'share', current);
    const ready = await deliver(first, 1, 'share', current);
    const batch = await restoreBatch(current());
    expect(batch).toEqual(ready);
    await shareBatchCsv(batch, current);
    const [zip, direct, csv] = vi.mocked(shareAsync).mock.calls.map(call => call[0]);
    const rows = new TextDecoder().decode(memory.files.get(csv)).trim().split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toContain('"01","ZIP","' + zip.split('/').pop() + '","' + batch.tree.dirs[0].files[0].relativePath + '"');
    expect(rows[2]).toContain('"02","直传","' + direct.split('/').pop() + '","",');
    expect((await restoreBatch(current())).items.map(item => item.status)).toEqual(['已发起分享', '已发起分享']);
    memory.files.delete(db.materials[0].uri);
    await expect(shareBatchCsv(batch, current)).rejects.toThrow('变化');
    expect(shareAsync).toHaveBeenCalledTimes(3);
  });

  it('有空间时直传带名副本，释放后仍保留原片', async () => {
    const db = seedDb();
    const current = () => inspect(db, 'p1', 'default');
    const shared = await deliver(createBatch(current(), 0), 1, 'share', current);
    const copy = vi.mocked(shareAsync).mock.calls[0][0];
    expect(copy).toMatch(/01_b-.*_首选_第02条\.mov$/);
    expect(memory.files.get(copy)).toEqual(memory.files.get(db.materials[1].uri));
    const received = await deliver(shared, 1, 'receive', current);
    await deliver(received, 1, 'release', current);
    expect(memory.files.has(copy)).toBe(false);
    expect(memory.files.has(db.materials[1].uri)).toBe(true);
  });
});
