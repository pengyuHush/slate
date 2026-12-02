// Extract design tokens (colors / typography / radii / sizes) from a .pen JSON file.
// usage: node extract-pen-tokens.mjs <input.pen> <output.json>
import { readFileSync, writeFileSync } from 'node:fs';

const [, , inPath, outPath] = process.argv;
const doc = JSON.parse(readFileSync(inPath, 'utf8'));

const colors = new Map();
const fonts = new Map();
const radii = new Map();
const shadows = new Map();
const frames = [];

const pushCount = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);

const walk = (node, depth) => {
  if (!node || typeof node !== 'object') return;
  const { type, fill, stroke, effects, cornerRadius, fontName, fontSize, fontWeight, lineHeight, letterSpacing } = node;
  if (fill) {
    const arr = Array.isArray(fill) ? fill : [fill];
    for (const f of arr) {
      if (f && f.type === 'color' && typeof f.color === 'string') pushCount(colors, f.color);
      else if (f && typeof f.value === 'string') pushCount(colors, f.value);
    }
  }
  if (stroke && typeof stroke === 'object') {
    const arr = Array.isArray(stroke) ? stroke : [stroke];
    for (const s of arr) {
      if (s && s.type === 'color' && typeof s.color === 'string') pushCount(colors, s.color);
    }
  }
  if (typeof cornerRadius === 'number') pushCount(radii, String(cornerRadius));
  if (Array.isArray(effects)) {
    for (const e of effects) {
      if (e) pushCount(shadows, JSON.stringify(e));
    }
  }
  if (type === 'text') {
    const key = [fontName ?? '-', fontSize ?? '-', fontWeight ?? '-', lineHeight ?? '-', letterSpacing ?? '-'].join(' | ');
    pushCount(fonts, key);
  }
  if (type === 'frame' && depth <= 2) {
    frames.push({ id: node.id, name: node.name, w: node.width, h: node.height, x: node.x, y: node.y });
  }
  for (const child of node.children ?? []) walk(child, depth + 1);
};

for (const page of doc.children ?? []) walk(page, 0);

const sortDesc = (map) =>
  [...map.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));

const out = {
  source: inPath,
  version: doc.version,
  colors: sortDesc(colors),
  typography: sortDesc(fonts),
  radii: sortDesc(radii),
  shadows: sortDesc(shadows).slice(0, 20),
  frames,
};

writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
console.log(`colors=${colors.size} fonts=${fonts.size} radii=${radii.size} frames=${frames.length}`);
