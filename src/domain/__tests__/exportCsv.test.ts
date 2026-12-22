import { expect, it } from 'vitest';
import { csvHeader, packageRow } from '../exportCsv';

const file = { takeNo: 8, rating: 'backup' as const, relativePath: '02_原名/备选_第08条.mp4', size: 150 };
const row = (shotName: string) => new TextDecoder().decode(packageRow({ shotName, shotNo: '02' }, file));

it('UTF-8 BOM、CRLF、固定编号和原名转义', () => {
  expect([...csvHeader.slice(0, 3)]).toEqual([239, 187, 191]);
  expect(row('原,"名，\n')).toBe('"02","原,""名，\n","08","备选","02_原名/备选_第08条.mp4","150"\r\n');
});

it.each([' =', '+', '-','@', '\t', '\r', '\n  ='])('防公式前缀 %j', prefix => {
  expect(row(prefix + '1')).toContain(',"\'' + prefix + '1",');
});
