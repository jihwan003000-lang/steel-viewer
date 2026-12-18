// 3D 현황(index.html)에 들어 있는 모형에서 철골 부재 목록(부호·종류·규격·중량·평면 도형)을 뽑아
// 철골 반입 관리 화면(steelin.html)이 쓰는 steelin-data.js 를 만든다.
// 쓰는 법: node tools/build-steelin.mjs   (저장소 맨 위에서 실행. 모형이 바뀌면 다시 실행)
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const html = readFileSync('index.html', 'utf8');
function readJson(text, start) {
  let depth = 0, inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) { if (ch === '\\') i++; else if (ch === '"') inString = false; }
    else if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') { depth--; if (depth === 0) return JSON.parse(text.slice(start, i + 1)); }
  }
  throw new Error('모형 정보를 읽지 못했습니다.');
}
const META = 'window.__META__=';
const meta = readJson(html, html.indexOf(META) + META.length);
const BIN = '<script type="application/octet-stream" id="bin">';
const from = html.indexOf(BIN) + BIN.length;
const bin = gunzipSync(Buffer.from(html.slice(from, html.indexOf('</script>', from)).trim(), 'base64'));

/** 점들을 감싸는 볼록한 테두리 */
function hull(points) {
  const pts = [...new Map(points.map((p) => [p.join(','), p])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop(); lower.push(p); }
  for (const p of pts.slice().reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop(); upper.push(p); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}
const round = (n) => Math.round(n * 100) / 100;

/** 도형 넓이 */
function area(poly) { let sum = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; sum += p[0] * q[1] - q[0] * p[1]; } return Math.abs(sum) / 2; }

const BAR = 0.3;  // 평면도에 그리는 부재 굵기(m) — 모든 부재 같음
const POST = 0.5; // 기둥 네모 한 변(m)
const floors = [];
let grid = null;
for (const floor of meta.floors) {
  if (floor.kind !== 'steel') continue;
  grid ??= floor.grid;
  const base = bin.byteOffset + floor.off;
  const pos = new Uint16Array(bin.buffer.slice(base, base + floor.posBytes));
  const Index = floor.ib === 2 ? Uint16Array : Uint32Array;
  const idx = new Index(bin.buffer.slice(base + floor.idxOff, base + floor.idxOff + floor.I * floor.ib));
  const items = [];
  for (const a of floor.asm) {
    const ex = a[9] || {};
    if (ex.w || ex.nd) continue; // 3D 현황의 집계에서 빼는 것(용접 등)은 여기서도 뺀다
    // 부재 한 묶음(보 + 브라켓·플레이트)을 통째로 감싸면 모양이 뭉개진다.
    // 면이 이어진 덩어리 = 부품 하나이므로, 부품마다 따로 테두리를 만든다(샵 도면처럼 보 몸체·플레이트가 각각 보임).
    const parent = Array.from({ length: a[6] }, (_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let i = a[7]; i < a[7] + a[8]; i += 3) { const r = find(idx[i]); parent[find(idx[i + 1])] = r; parent[find(idx[i + 2])] = r; }
    const parts = new Map();
    for (let v = 0; v < a[6]; v++) {
      const g = a[5] + v, r = find(v);
      if (!parts.has(r)) parts.set(r, []);
      parts.get(r).push([round(floor.min[0] + (pos[g * 3] / 65535) * floor.ext[0]), round(floor.min[2] + (pos[g * 3 + 2] / 65535) * floor.ext[2])]);
    }
    // 평면도에서는 모든 부재를 같은 굵기의 곧은 막대로 그린다(실제 플랜지 폭·접합부 모양대로 그리면 굵기가 들쭉날쭉해 보임).
    // 가장 큰 부품 = 몸체. 몸체를 가장 꼭 맞게 감싸는 직사각형의 긴 방향이 부재의 축이다. 기둥처럼 짧은 것은 같은 크기의 네모.
    const body = [...parts.values()].map(hull).filter((h) => h.length >= 3).map((h) => [h, area(h)]).sort((x, y) => y[1] - x[1])[0];
    const polys = [];
    if (body) {
      const h = body[0];
      let best = null;
      for (let i = 0; i < h.length; i++) {
        const p = h[i], q = h[(i + 1) % h.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (len < 1e-6) continue;
        const ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len;
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (const v of h) { const s = v[0] * ux + v[1] * uz, t = -v[0] * uz + v[1] * ux; a0 = Math.min(a0, s); a1 = Math.max(a1, s); b0 = Math.min(b0, t); b1 = Math.max(b1, t); }
        const size = (a1 - a0) * (b1 - b0);
        if (!best || size < best.size) best = { size, ux, uz, a0, a1, b0, b1 };
      }
      if (best) {
        let { ux, uz, a0, a1, b0, b1 } = best;
        if (b1 - b0 > a1 - a0) { [ux, uz] = [-uz, ux]; [a0, a1, b0, b1] = [b0, b1, -a1, -a0]; } // 긴 쪽이 축
        const mid = (b0 + b1) / 2, long = a1 - a0;
        const at = (s, t) => [round(s * ux - t * uz), round(s * uz + t * ux)];
        if (/COLUMN/i.test(a[2]) || long < 0.8) {
          const c = at((a0 + a1) / 2, mid), k = POST / 2;
          polys.push([c[0] - k, c[1] - k, c[0] + k, c[1] - k, c[0] + k, c[1] + k, c[0] - k, c[1] + k].map(round));
        } else {
          polys.push([at(a0, mid - BAR / 2), at(a1, mid - BAR / 2), at(a1, mid + BAR / 2), at(a0, mid + BAR / 2)].flat());
        }
      }
    }
    // [고유번호, 부호, 종류, 규격, 중량(kg), 평면 도형, 묶음(0 영구부재·1 순레이커·2 역레이커)]
    items.push([a[0], a[1], a[2], a[3], a[4], polys, ex.g || 0]);
  }
  floors.push({ label: floor.label, items });
}
const out = `window.__STEEL__=${JSON.stringify({ built: meta.built, grid, floors })};\n`;
writeFileSync('steelin-data.js', out);
console.log(floors.map((f) => `${f.label} ${f.items.length}개`).join(', '), `· ${(out.length / 1024).toFixed(0)}KB`);
