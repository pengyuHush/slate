import { expect, it } from 'vitest';
import { planParts } from '../exportParts';
import { buildManifest, type Manifest, type ExportFile } from '../exportTree';
import { emptyDb } from '../types';
import { batchCsv } from '../exportCsv';

const file: ExportFile = { id: 'a', takeNo: 8, rating: 'backup', relativePath: '02_原名/a.mp4', name: 'a.mp4', size: 150, uri: 'file:///a' };
const tree: Manifest = {
  rootName: '计划', planId: 'p', scope: 'default', needsVerification: false,
  counts: { unshot: 0, removed: 0, noPreferred: 0, pendingReview: 0, excluded: 0 },
  fileCount: 1, totalBytes: 150, missingCount: 0,
  dirs: [{ id: 's', dirName: '02_原名', shotName: '原名', shotNo: '02', files: [file], missing: [], note: '' }],
};

it('计入清单与目录预算，临界字节和条目直接传原片', () => {
  const [part] = planParts(tree);
  expect(part.entries).toHaveLength(5);
  expect(planParts(tree, part.bytes, 5)).toEqual([part]);
  expect(planParts(tree, part.bytes - 1)[0].kind).toBe('original');
  expect(planParts(tree, part.bytes, 4)[0].kind).toBe('original');
  const big = { ...file, id: 'b', name: 'b.mp4', relativePath: '02_原名/b.mp4', size: part.bytes };
  const parts = planParts({
    ...tree, fileCount: 2, totalBytes: file.size + big.size, dirs: [{ ...tree.dirs[0], files: [file, big] }],
  }, part.bytes);
  expect(parts.map(p => p.kind)).toEqual(['zip', 'original']);
  expect(parts[0]).toEqual(part);
});

it('临时目录与两份 CSV 共用空镜号、固定条次、实际去向，差一字节改为直传', () => {
  const db = emptyDb(0);
  db.plans.push({ id: 'p', title: '夜景', createdAt: 0, updatedAt: 0, editOrder: [], shootOrder: null, round: null,
    lastExtraNo: 12, extras: [{ id: 'e', requestId: 'x', uri: 'file:///x.mov', thumbUri: null, extraNo: 12,
      durationMs: 0, sizeBytes: 150, createdAt: 1, availability: 'present' }] });
  const preview = buildManifest(db, 'p', 'default', m => ({ size: m.sizeBytes }));
  const [part] = planParts(preview);
  expect(part?.kind).toBe('zip');
  expect(planParts(preview, part.bytes, 5)).toEqual([part]);
  const direct = planParts(preview, part.bytes - 1);
  expect(direct[0].kind).toBe('original');
  const prefix = '"","临时加拍","12","待筛选",';
  const csv = part.entries.find(entry => entry.name.endsWith('/清单.csv'));
  expect(new TextDecoder().decode(csv?.data)).toContain(prefix + '"临时加拍/加拍_第12条.mov","150"');
  expect(new TextDecoder().decode(batchCsv(preview.dirs, direct, ['x.mov'])))
    .toContain(prefix + '"01","直传","x.mov","","150"');
});
