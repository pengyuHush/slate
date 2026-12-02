// Approximate renderer: .pen (pen.dev JSON) -> HTML (one file per top-level frame).
// Purpose: produce reference screenshots for KDD visual handoff when the design
// source is node JSON only. NOT pixel-perfect; it is a layout/typography/color proxy.
//
// usage: node pen-render.mjs <input.pen> <outDir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const [, , inPath, outDir] = process.argv;
const doc = JSON.parse(readFileSync(inPath, 'utf8'));
const vars = doc.variables ?? {};

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function color(value) {
  if (!value || typeof value !== 'string') return null;
  let v = value.trim();
  if (v.startsWith('$')) v = vars[v.slice(1)]?.value ?? '';
  if (!v) return null;
  if (/^#[0-9a-fA-F]{8}$/.test(v)) {
    const a = parseInt(v.slice(7, 9), 16) / 255;
    return `rgba(${parseInt(v.slice(1, 3), 16)},${parseInt(v.slice(3, 5), 16)},${parseInt(v.slice(5, 7), 16)},${a.toFixed(3)})`;
  }
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v;
  if (/^#[0-9a-fA-F]{3}$/.test(v)) return v;
  return v;
}

// index every node by id so `ref` instances can be resolved
const byId = new Map();
(function index(node) {
  if (!node || typeof node !== 'object') return;
  if (node.id) byId.set(node.id, node);
  for (const c of node.children ?? []) index(c);
})(doc);

function resolveRef(node) {
  const target = byId.get(node.ref);
  if (!target) return null;
  const clone = JSON.parse(JSON.stringify(target));
  const descendants = node.descendants ?? {};
  (function apply(n) {
    const ov = descendants[n.id];
    if (ov) Object.assign(n, ov);
    for (const c of n.children ?? []) apply(c);
  })(clone);
  // instance-level sizing / naming
  for (const k of ['width', 'height', 'fill', 'cornerRadius', 'name', 'layoutPosition', 'x', 'y', 'stroke', 'strokeWidth', 'variant']) {
    if (node[k] !== undefined && node[k] !== '') clone[k] = node[k];
  }
  if (clone.type === 'variants') {
    const wanted = node.variant;
    const picked = (clone.children ?? []).find((c) => c.reusable?.state === wanted) ?? clone.children?.[0];
    if (picked) return { ...picked, name: node.name ?? picked.name };
  }
  return clone;
}

const ICON_CDN = 'https://unpkg.com/lucide@latest/dist/umd/lucide.js';

function dimension(value, axis, parentLayout) {
  if (value === undefined || value === null) return '';
  const parentIsRow = parentLayout !== 'vertical';
  if (typeof value === 'number') return `${axis === 'w' ? 'width' : 'height'}:${value}px;`;
  if (value === 'fill_container') {
    if (axis === 'w') {
      return parentIsRow ? 'flex:1 1 0;min-width:0;' : 'align-self:stretch;width:100%;min-width:0;';
    }
    return parentIsRow ? 'align-self:stretch;height:100%;min-height:0;' : 'flex:1 1 0;min-height:0;';
  }
  if (value === 'fit_content' || value === 'hug') return axis === 'w' ? 'width:fit-content;' : 'height:fit-content;';
  return '';
}

function padding(p) {
  if (p === undefined) return '';
  if (typeof p === 'number') return `padding:${p}px;`;
  if (Array.isArray(p)) {
    const [t, r = t, b = t, l = r] = p;
    return `padding:${t}px ${r}px ${b}px ${l}px;`;
  }
  return '';
}

const JUSTIFY = { start: 'flex-start', center: 'center', end: 'flex-end', space_between: 'space-between', space_around: 'space-around', space_evenly: 'space-evenly' };
const ALIGN = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' };

function shadow(effect) {
  if (!effect || effect.type !== 'shadow') return '';
  const c = color(effect.color) ?? 'rgba(0,0,0,0.4)';
  const x = effect.offset?.x ?? 0;
  const y = effect.offset?.y ?? 0;
  const blur = effect.blur ?? 0;
  return `box-shadow:${x}px ${y}px ${blur}px ${c};`;
}

function styleOf(n) {
  const s = [];
  const bg = color(n.fill);
  if (bg) s.push(`background:${bg};`);
  if (n.stroke) s.push(`border:${n.strokeWidth ?? 1}px ${n.strokeDash?.length ? 'dashed' : 'solid'} ${color(n.stroke) ?? 'transparent'};`);
  if (typeof n.cornerRadius === 'number') s.push(`border-radius:${n.cornerRadius}px;`);
  if (n.clip) s.push('overflow:hidden;');
  if (typeof n.opacity === 'number') s.push(`opacity:${n.opacity};`);
  if (n.layoutPosition === 'absolute') s.push(`position:absolute;left:${n.x ?? 0}px;top:${n.y ?? 0}px;`);
  s.push(shadow(n.effect));
  return s.join('');
}

function renderNode(node, depth = 0, parentLayout = undefined) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'ref') {
    const resolved = resolveRef(node);
    return resolved ? renderNode(resolved, depth, parentLayout) : `<!-- unresolved ref ${node.ref} -->`;
  }

  if (node.type === 'text') {
    const s = [];
    const fg = color(node.fill);
    if (fg) s.push(`color:${fg};`);
    s.push(`font-size:${node.fontSize ?? 13}px;`);
    s.push(`font-weight:${node.fontWeight === 'normal' || node.fontWeight === undefined ? 400 : node.fontWeight};`);
    s.push(`font-family:${node.fontFamily === '$font-num' || node.fontFamily === 'Inter' ? '"Inter","Segoe UI",sans-serif' : '"Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif'};`);
    if (node.lineHeight) s.push(`line-height:${node.lineHeight};`);
    if (node.letterSpacing) s.push(`letter-spacing:${node.letterSpacing}px;`);
    if (node.textAlign) s.push(`text-align:${node.textAlign};`);
    if (node.layoutPosition === 'absolute') s.push(`position:absolute;left:${node.x ?? 0}px;top:${node.y ?? 0}px;`);
    s.push(dimension(node.width, 'w', parentLayout), dimension(node.height, 'h', parentLayout));
    return `<div style="${s.filter(Boolean).join('')}">${esc(node.content)}</div>`;
  }

  if (node.type === 'icon') {
    const c = color(node.fill) ?? '#fff';
    const size = node.width ?? 16;
    return `<i data-lucide="${esc(node.icon ?? 'square')}" style="width:${size}px;height:${size}px;color:${c};display:block;flex:none"></i>`;
  }

  if (node.type === 'ellipse' || node.type === 'rectangle') {
    const s = [styleOf(node)];
    s.push(dimension(node.width, 'w', parentLayout), dimension(node.height, 'h', parentLayout));
    if (node.type === 'ellipse') s.push('border-radius:50%;');
    return `<div style="${s.filter(Boolean).join('')}"></div>`;
  }

  if (node.type === 'variants') {
    return (node.children ?? []).map((c) => renderNode(c, depth + 1, parentLayout)).join('');
  }

  // frame (and page)
  const s = [styleOf(node)];
  s.push('display:flex;flex-direction:' + (node.layout === 'vertical' ? 'column' : 'row') + ';');
  if (node.gap) s.push(`gap:${node.gap}px;`);
  s.push(padding(node.padding));
  if (node.justifyContent) s.push(`justify-content:${JUSTIFY[node.justifyContent] ?? 'flex-start'};`);
  if (node.alignItems) s.push(`align-items:${ALIGN[node.alignItems] ?? 'stretch'};`);
  s.push(dimension(node.width, 'w', parentLayout), dimension(node.height, 'h', parentLayout));
  if (!node.width && node.type === 'frame') s.push('align-self:stretch;');
  if (depth === 0 && !node.height) s.push('height:844px;');
  const kids = (node.children ?? []).map((c) => renderNode(c, depth + 1, node.layout)).join('');
  return `<div style="${s.filter(Boolean).join('')}">${kids}</div>`;
}

mkdirSync(outDir, { recursive: true });
const frames = (doc.children ?? []).flatMap((page) => (page.children ?? []).filter((n) => n.type === 'frame'));
const manifest = [];
let n = 0;
for (const frame of frames) {
  n += 1;
  const slug = String(n).padStart(2, '0') + '-' + frame.id;
  const body = renderNode(frame);
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<style>html,body{margin:0;padding:0;background:#0C0C0E;}*{box-sizing:border-box;}
body{width:390px;height:844px;overflow:hidden;}</style>
</head><body>${body}
<script src="${ICON_CDN}"></script>
<script>try{lucide.createIcons();}catch(e){console.warn('lucide failed',e);}</script>
</body></html>`;
  const file = path.join(outDir, `${slug}.html`);
  writeFileSync(file, html, 'utf8');
  manifest.push({ slug, id: frame.id, name: frame.name, file });
}
writeFileSync(path.join(outDir, 'frames.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log(JSON.stringify(manifest.map((m) => `${m.slug} [${m.id}] ${m.name}`), null, 2));
