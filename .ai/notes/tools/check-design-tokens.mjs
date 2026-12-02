// 设计 token 一致性检查：把 .pen 的 design variables 与 src/theme/design.ts 逐项比对。
// 只校验「可以被机器证明」的部分（颜色、圆角刻度），布局与交互仍由人工视觉验收。
//
// usage: node check-design-tokens.mjs <repo-root>
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? '.');
const penPath = path.join(
  root,
  '.ai/spec-assets/FEAT-2026-12-01-shooting-plan-assistant/ui-design/shooting-plan.pen',
);
const tokenPath = path.join(root, 'src/theme/design.ts');

const pen = JSON.parse(readFileSync(penPath, 'utf8'));
const tokensText = readFileSync(tokenPath, 'utf8');

/** 设计稿变量名 → 实现 token 名（实现用 camelCase） */
const NAME_MAP = {
  bg: 'bg',
  surface: 'surface',
  'surface-2': 'surface2',
  border: 'border',
  'text-primary': 'textPrimary',
  'text-secondary': 'textSecondary',
  'text-tertiary': 'textTertiary',
  accent: 'accent',
  'accent-soft': 'accentSoft',
  'on-accent': 'onAccent',
};

const hexToRgba = (hex8) => {
  const r = parseInt(hex8.slice(1, 3), 16);
  const g = parseInt(hex8.slice(3, 5), 16);
  const b = parseInt(hex8.slice(5, 7), 16);
  const a = Math.round((parseInt(hex8.slice(7, 9), 16) / 255) * 1000) / 1000;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};

const colorBlock = /export const colors = \{([\s\S]*?)\} as const;/.exec(tokensText)?.[1] ?? '';
const actualColors = new Map();
for (const [, key, value] of colorBlock.matchAll(/(\w+):\s*'(#[0-9A-Fa-f]{6})'/g)) {
  actualColors.set(key, value.toUpperCase());
}
for (const [, key, rgb, a] of colorBlock.matchAll(/(\w+):\s*'rgba\((\d+,\s*\d+,\s*\d+),\s*([\d.]+)\)'/g)) {
  actualColors.set(key, `rgba(${rgb.replace(/\s+/g, ' ')}, ${Number(a)})`);
}

/** rgba 允许 0.01 的 alpha 舍入误差（#RRGGBBAA 的 A 只有 256 级） */
function nearlyEqualColor(actual, expected) {
  const parse = (value) => {
    const hex = /^#([0-9A-Fa-f]{6})$/.exec(value);
    if (hex) {
      const int = parseInt(hex[1], 16);
      return [(int >> 16) & 255, (int >> 8) & 255, int & 255, 1];
    }
    const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/i.exec(value);
    if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
    return null;
  };
  const a = parse(actual);
  const b = parse(expected);
  if (!a || !b) return String(actual).toUpperCase() === String(expected).toUpperCase();
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && Math.abs(a[3] - b[3]) <= 0.01;
}

const rows = [];
let failed = 0;
for (const [penName, variable] of Object.entries(pen.variables ?? {})) {
  if (variable.type !== 'color') continue;
  const tokenName = NAME_MAP[penName];
  if (!tokenName) continue;
  const raw = String(variable.value);
  const expected = /^#[0-9A-Fa-f]{8}$/.test(raw) ? hexToRgba(raw.toUpperCase()) : raw.toUpperCase();
  const actual = actualColors.get(tokenName);
  const ok = actual !== undefined && nearlyEqualColor(actual, expected);
  if (!ok) failed += 1;
  rows.push({ penName, tokenName, expected, actual: actual ?? '(missing)', ok });
}

console.log('## 颜色 token 对照（.pen design variables → src/theme/design.ts）\n');
console.log('| 设计变量 | 实现 token | 设计值 | 实现值 | 结果 |');
console.log('| --- | --- | --- | --- | --- |');
for (const row of rows) {
  console.log(`| ${row.penName} | ${row.tokenName} | ${row.expected} | ${row.actual} | ${row.ok ? 'PASS' : 'FAIL'} |`);
}
console.log(`\n颜色：${rows.length - failed}/${rows.length} 匹配`);

// 圆角：只比较 radius 对象，避免误抓 spacing / fontSize
const radiusBlock = /export const radius = \{([\s\S]*?)\} as const;/.exec(tokensText)?.[1] ?? '';
const radiusValues = new Set(
  [...radiusBlock.matchAll(/(\w+):\s*(\d+)/g)].map(([, , value]) => Number(value)),
);

const radiiInPen = new Set();
(function walk(node) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item);
    return;
  }
  if (typeof node.cornerRadius === 'number') radiiInPen.add(node.cornerRadius);
  for (const child of node.children ?? []) walk(child);
})(pen.children);

const missing = [...radiiInPen].filter((value) => !radiusValues.has(value)).sort((a, b) => a - b);
console.log('\n## 圆角刻度覆盖\n');
console.log(`设计稿出现的圆角值：${[...radiiInPen].sort((a, b) => a - b).join(', ') || '(none)'}`);
console.log(`radius token：${[...radiusValues].sort((a, b) => a - b).join(', ')}`);
console.log(`未纳入 token 的设计值（需按需内联，不算失败）：${missing.length ? missing.join(', ') : '无'}`);

console.log(`\n结论：${failed === 0 ? 'COLOR TOKENS PASS' : `COLOR TOKENS FAIL (${failed})`}`);
process.exit(failed === 0 ? 0 : 1);
