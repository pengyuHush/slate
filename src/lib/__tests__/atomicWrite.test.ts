/* eslint-disable import/first -- vi.mock 必须先于被 mock 的 import */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 回归 B2：写库必须用「不是目标名前缀」的临时文件名，且每次调用重新构造 File。
 * 线上 bug：tmp 叫 db.json.tmp，expo-file-system 的 move 保护把 db.json 判成「包含源」直接拒绝，
 * 导致第一次之后的每次保存都失败；另外模块级 File 常量被 move 改写 uri 后会自己移动到自己。
 */

const memory = vi.hoisted(() => ({ files: new Map<string, string>(), moves: [] as { from: string; to: string }[], interrupt: false, afterRename:false }));

vi.mock('expo-file-system', () => {
  const files = memory.files;
  const moves = memory.moves;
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
    create() {
      if (!files.has(this.uri)) files.set(this.uri, '');
    }
    async write(data: string) {
      files.set(this.uri, data);
    }
    async text() {
      return files.get(this.uri) ?? '';
    }
    async copy(dest: File) {
      if (!files.has(this.uri)) throw new Error('source missing');
      files.set(dest.uri, files.get(this.uri) ?? '');
    }
    copySync(dest: File) {
      files.set(dest.uri, files.get(this.uri) ?? '');
    }
    async move(dest: File) { this.moveSync(dest); }
    moveSync(dest: File) {
      if (memory.interrupt && this.uri.endsWith('.db-tmp')) {
        files.delete(dest.uri);
        throw Error('模拟移动中断');
      }
      // 复刻原生保护：目标路径是源路径前缀时拒绝
      if (this.uri === dest.uri || this.uri.startsWith(dest.uri)) {
        throw new Error('Destination is the source or contains it');
      }
      files.set(dest.uri, files.get(this.uri) ?? '');
      files.delete(this.uri);
      moves.push({ from: this.uri, to: dest.uri });
      if (memory.afterRename && this.uri.endsWith('.db-tmp')) throw Error('改名已完成后报错');
      this.uri = dest.uri; // 原生实现同样会改写实例 uri
    }
    delete() {
      files.delete(this.uri);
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
      return [];
    }
  }

  return {
    File,
    Directory,
    Paths: { document: new Directory('file:///doc'), cache: new Directory('file:///cache'), availableDiskSpace: 1 << 30 },
  };
});

import { loadDb, saveDb } from '../db';
import { extraFixture } from '../../domain/__tests__/fixtures/extra';
import { addTake, reviewFixture } from '../../domain/__tests__/fixtures/review';
import { choose, pkFixture, pkStart } from '../../domain/__tests__/fixtures/pk';
import { reducePk } from '../../domain/pk';
import { validateDb } from '../../domain/validateDb';
import { makeCommit } from '../../store/commit';
import { pkActions } from '../../store/pkActions';
import { createReview } from '../../domain/review';
import { demoDb } from '../web-demo';
import { resumeRound, startRound } from '../../domain/shootingRound';
import { changeTake, markAvailability } from '../../domain/field';
import { dbFile, dbTmpFile, dbPrevFile, ROOT, writeJsonAtomic } from '../fs';

describe('writeJsonAtomic', () => {
  beforeEach(() => {
    memory.files.clear();
    memory.moves.length = 0;
  });

  it('临时文件名不是目标名的前缀（线上 bug 回归）', () => {
    const target = 'db.json';
    const tmpName = dbTmpFile().uri.split('/').pop() ?? '';
    expect(tmpName).not.toBe(target);
    expect(tmpName.startsWith(target)).toBe(false);
    expect(target.startsWith(tmpName)).toBe(false);
  });

  it('连续两次写入都成功，且第二次生成了 prev 备份', async () => {
    await writeJsonAtomic({ n: 1 });
    expect(memory.files.get(dbFile().uri)).toContain('"n":1');

    await writeJsonAtomic({ n: 2 });
    expect(memory.files.get(dbFile().uri)).toContain('"n":2');

    const prev = [...memory.files.entries()].find(([uri]) => uri.endsWith('db.prev.json'));
    expect(prev?.[1]).toContain('"n":1');

    expect(memory.moves.filter(move => move.to.endsWith('/db.json'))).toHaveLength(2);
  });

  it('第三次写入仍然成功（防止实例 uri 被 move 改写后自我移动）', async () => {
    for (const n of [1, 2, 3]) {
      await expect(writeJsonAtomic({ n })).resolves.toBeUndefined();
    }
    expect(memory.files.get(dbFile().uri)).toContain('"n":3');
  });
});

describe('V2 全新启动与失败保护',()=>{
  beforeEach(()=>memory.files.clear());
  it('iOS 换容器后从备份恢复加拍和首选，改名已成功时按相对路径核对提交', async () => {
    const root = ROOT.uri;
    const old = 'file:///var/mobile/Containers/Data/Application/AAAA/Documents/Slate';
    const current = old.replace('AAAA','BBBB');
    try {
      Object.assign(ROOT,{uri:current});
      const db = extraFixture(1);
      const extra = db.plans[0].extras![0];
      extra.uri = extra.uri.replace(root,old);
      const take = db.materials[0];
      take.uri = old+'/plans/demo-plan-1/shots/'+take.shotId+'/'+take.id+'.mov';
      take.availability = 'present';
      changeTake(db,take.id,'preferred');
      const expected = JSON.parse(JSON.stringify(db).replaceAll(old,current));
      memory.files.set(dbPrevFile().uri,JSON.stringify(db));
      const loaded = (await loadDb()).db;
      expect(loaded).toEqual(expected);
      expect(loaded.plans[0].extras![0].uri).toContain(current + '/plans/');
      memory.afterRename = true;
      await saveDb(loaded);
      const disk = memory.files.get(dbFile().uri)!;
      expect(disk).not.toContain(current);
      expect(disk).toContain('slate:/plans/');
      expect((await loadDb()).db).toEqual(expected);
    } finally {
      memory.afterRename = false;
      Object.assign(ROOT,{uri:root});
    }
  });
  it('PK04 确认中断后恢复上次结果，重试在改名后报错也只发布一次', async () => {
    const f = pkFixture();
    const first = pkStart(f);
    const session = reducePk(reducePk(first,choose(first)),{type:'finish'});
    f.shot.pk = session;
    await saveDb(f.db);
    const publish = vi.fn();
    const receipt = vi.fn();
    const commit = makeCommit(() => f.db, db => { f.db = db; publish(); },vi.fn());
    const actions = pkActions(commit,{probe:()=> 'present',read:()=>true},()=>({undo:null,reviewUndo:null}),receipt);
    memory.interrupt = true;
    try {
      await expect(actions.confirmPk(session,'m2-1')).rejects.toThrow('移动中断');
    } finally { memory.interrupt = false; }
    expect(publish).not.toHaveBeenCalled();
    expect(receipt).not.toHaveBeenCalled();
    expect((await loadDb()).db).toEqual(f.db);
    expect(f.shot.pk).toEqual(session);
    memory.afterRename = true;
    try {
      await expect(actions.confirmPk(session,'m2-1')).resolves.toMatchObject({winnerId:'m2-1'});
    } finally { memory.afterRename = false; }
    await expect(actions.confirmPk(session,'m2-1')).rejects.toMatchObject({code:'stale'});
    expect(publish).toHaveBeenCalledTimes(1);
    expect(receipt).toHaveBeenCalledTimes(1);
    const loaded = (await loadDb()).db;
    expect(loaded).toEqual(f.db);
    expect(loaded.shots.find(s => s.id === f.shot.id)?.pk).toBeUndefined();
    expect(loaded.materials.find(m => m.id === 'm2-1')?.rating).toBe('preferred');
    expect(loaded.materials.find(m => m.id === 'm2-4')?.rating).toBe('backup');
  });
  it('PK04 重启保留独立进度，坏掉的一镜只作占位，不重建初筛或立即写库', async () => {
    const {db,shot} = pkFixture();
    addTake(db,5);
    const other = db.shots.find(s => s.id === 'demo-shot-5')!;
    other.pk = pkStart({db,shot:other});
    const s = pkStart({db,shot});
    shot.pk = reducePk(s,choose(s));
    createReview(db,shot.planId,null,'unseen');
    await saveDb(db);
    expect((await loadDb()).db).toEqual(db);
    shot.pk.turns[0].bottom = 'bogus';
    await saveDb(db);
    const before = memory.moves.length;
    const fixed = (await loadDb()).db;
    const blocked = fixed.shots.find(row => row.id === shot.id)!.pk!;
    expect(blocked).toMatchObject({blocked:'damaged',planId:shot.planId,shotId:shot.id,seq:0});
    expect(blocked.id).not.toBe(shot.pk.id);
    expect(fixed.plans).toEqual(db.plans);
    expect(fixed.shots.find(row => row.id === other.id)).toEqual(other);
    expect(validateDb(fixed)).toBe(true);
    expect(memory.moves.length).toBe(before);
    await saveDb(fixed);
    expect((await loadDb()).db).toEqual(fixed);
  });
  it('旧库离开主路径后落盘中断，重启两次均保留最后提交的计划，并可继续写入', async () => {
    const db = extraFixture();
    await saveDb(db);
    memory.interrupt = true;
    try {
      await expect(saveDb({...db,revision:db.revision+1})).rejects.toThrow('移动中断');
    } finally { memory.interrupt = false; }
    for (let i=0;i<2;i++) expect((await loadDb()).db).toEqual(db);
    db.revision++;
    await saveDb(db);
    expect((await loadDb()).db).toEqual(db);
  });

  it('缺主库时只恢复有效数据，已有损坏的主库不能用旧记录静默替换', async () => {
    const db = extraFixture();
    memory.files.set(dbTmpFile().uri,JSON.stringify(db));
    expect((await loadDb()).db).toEqual(db);
    await saveDb(db);
    memory.files.set(dbFile().uri,'{');
    await expect(loadDb()).rejects.toThrow();
    expect(memory.files.get(dbFile().uri)).toBe('{');
  });
  it('新装创建空 V2，重新加载不重写',async()=>{
    const result=await loadDb();
    expect(result.db.schemaVersion).toBe(2);
    const writes=memory.moves.length;
    expect(await loadDb()).toEqual(result);
    expect(memory.moves.length).toBe(writes);
  });
  it('调序、删除后追加和选择首选，连续两次启动保留进度与条次', async () => {
    const db = demoDb(10);
    const plan = db.plans[0]!;
    plan.shootOrder = [...plan.editOrder].reverse();
    const shot = db.shots[0]!;
    const old = db.materials.shift()!;
    shot.confirmedIds = [];
    const id = 'replacement';
    db.materials.push({ ...old, id, requestId: id, takeNo: ++shot.lastTakeNo });
    changeTake(db, id, 'preferred');
    plan.round = startRound(db, plan.id, { tagIds: [], statuses: [] }, 'shoot');
    db.lastRoundPlanId = plan.id;
    await saveDb(db);
    for (let restart = 0; restart < 2; restart++) {
      const loaded = await loadDb();
      expect(loaded.db).toEqual(db);
      expect(resumeRound(loaded.db, plan.id)?.id).toBe(plan.shootOrder[0]);
      expect(loaded.db.materials.find(m => m.id === id)?.takeNo).toBe(2);
    }
  });
  it('三个独立初筛断点重启后保持，损坏时只重建受影响的进度', async () => {
    const db = reviewFixture();
    const plan = db.plans[0]!;
    const s = createReview(db,plan.id,null,'unseen');
    createReview(db,plan.id,'demo-shot-2','unseen');
    createReview(db,plan.id,'demo-shot-2','replay');
    await saveDb(db);
    expect((await loadDb()).db).toEqual(db);
    expect((await loadDb()).db).toEqual(db);
    s.queue.push(s.queue[0]!);
    await saveDb(db);
    await expect(loadDb()).rejects.toThrow('初筛进度损坏');
    const fixed = (await loadDb(true)).db;
    expect(fixed.plans[0]?.reviews).toBeUndefined();
    expect(fixed.materials).toEqual(db.materials);
    expect((await loadDb()).db).toEqual(fixed);
  });
  it('R16 原首选缺片重启后恢复文件不恢复确认', async () => {
    const db = reviewFixture();
    changeTake(db,'m2-8','preferred');
    markAvailability(db,db.materials.find(m=>m.id==='m2-8')!,'missing');
    await saveDb(db);
    const loaded = (await loadDb()).db;
    markAvailability(loaded,loaded.materials.find(m=>m.id==='m2-8')!,'present');
    await saveDb(loaded);
    const restored = (await loadDb()).db;
    expect(restored.materials.find(m=>m.id==='m2-8')).toMatchObject({rating:'backup',ratingBeforeLoss:'preferred'});
    expect(restored.shots.find(s=>s.id==='demo-shot-2')?.confirmedIds).toEqual([]);
  });
  it.each(['','{','{"schemaVersion":1}','{"schemaVersion":2}','{"schemaVersion":9}'])('保留不可读或不兼容的数据 %s',async payload=>{
    memory.files.set(dbFile().uri,payload);
    await expect(loadDb()).rejects.toThrow();
    expect(memory.files.get(dbFile().uri)).toBe(payload);
  });
  it('旧版 V2 与临时加拍可连续重开，损坏加拍不能靠清初筛掩盖', async () => {
    for (const db of [demoDb(100), extraFixture()]) {
      await saveDb(db);
      for (let i = 0; i < 2; i++) expect((await loadDb()).db).toEqual(db);
    }
    const broken = extraFixture();
    broken.plans[0]!.lastExtraNo = 1;
    await saveDb(broken);
    await expect(loadDb(true)).rejects.toThrow('校验失败');
  });
  it('检测到中断写入时不以空库覆盖',async()=>{
    memory.files.set(dbTmpFile().uri,'interrupted');
    await expect(loadDb()).rejects.toThrow();
    expect(dbFile().exists).toBe(false);
  });
});
