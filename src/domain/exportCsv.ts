import { strToU8 } from 'fflate';
import { labels, type ExportDir, type ExportFile } from './exportTree';
import type { Part } from './exportParts';

function line(cells: (string | number)[]) {
  return cells.map(value => {
    const text = String(value);
    const guard = /^(?:\s*[=+@-]|[\t\r])/.test(text) ? "'" : '';
    return '"' + guard + text.replace(/"/g, '""') + '"';
  }).join(',') + '\r\n';
}

const columns = ['镜头号', '镜头名', '固定条次', '评级'];
export const csvHeader = strToU8('\ufeff' + line([...columns, '包内相对路径', '字节数']));
type Shot = Pick<ExportDir, 'shotNo' | 'shotName'>;
type Video = Pick<ExportFile, 'takeNo' | 'rating' | 'relativePath' | 'size'>;

function fields(dir: Shot, file: Video) {
  return [dir.shotNo, dir.shotName, String(file.takeNo).padStart(2, '0'), labels[file.rating]];
}

export function packageRow(dir: Shot, file: Video) {
  return strToU8(line([...fields(dir, file), file.relativePath, file.size]));
}

export function batchCsv(dirs: ExportDir[], parts: Part[], names: string[]) {
  const shots = new Map<string, Shot>();
  for (const dir of dirs) for (const file of dir.files) shots.set(file.id, dir);
  const rows = ['\ufeff', line([...columns, '包号', '去向', '实际分享名', '包内相对路径', '字节数'])];
  parts.forEach((part, i) => {
    for (const file of part.files) {
      const zip = part.kind === 'zip';
      rows.push(line([...fields(shots.get(file.id)!, file), String(i + 1).padStart(2, '0'),
        zip ? 'ZIP' : '直传', names[i], zip ? file.relativePath : '', file.size]));
    }
  });
  return strToU8(rows.join(''));
}
