// Reads the brushes, materials and static props of a BSP (v19/20) so a region can be rebuilt as a VMF.
// Usage as a module: import { readBsp } from './bspBrushes.mjs'
import fs from 'node:fs';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

/** Clips a convex polygon to the half space n·x <= d. */
function clip(poly, n, d) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = dot(n, a) - d, db = dot(n, b) - d;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return out;
}

/** A big square on the plane n·x = d. */
function baseWinding(n, d) {
  let up = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = cross(up, n); const ul = len(u); u[0] /= ul; u[1] /= ul; u[2] /= ul;
  const v = cross(n, u);
  const c = [n[0] * d, n[1] * d, n[2] * d], R = 65536;
  const p = (a, b) => [c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b, c[2] + u[2] * a + v[2] * b];
  return [p(-R, -R), p(R, -R), p(R, R), p(-R, R)];
}

export function readBsp(file) {
  const buf = fs.readFileSync(file);
  const lump = (i) => ({ ofs: buf.readInt32LE(8 + i * 16), len: buf.readInt32LE(12 + i * 16), ver: buf.readInt32LE(16 + i * 16) });
  const L = (i, size) => { const l = lump(i); return { l, n: Math.floor(l.len / size) }; };
  const entities = buf.toString('latin1', lump(0).ofs, lump(0).ofs + lump(0).len);

  const planes = []; { const { l, n } = L(1, 20); for (let i = 0; i < n; i++) { const o = l.ofs + i * 20; planes.push({ n: [buf.readFloatLE(o), buf.readFloatLE(o + 4), buf.readFloatLE(o + 8)], d: buf.readFloatLE(o + 12) }); } }
  const strTab = []; { const { l, n } = L(44, 4); for (let i = 0; i < n; i++) strTab.push(buf.readInt32LE(l.ofs + i * 4)); }
  const strData = lump(43);
  const str = (o) => { let e = strData.ofs + o; let s = ''; while (buf[e]) s += String.fromCharCode(buf[e++]); return s; };
  const texdata = []; { const { l, n } = L(2, 32); for (let i = 0; i < n; i++) texdata.push({ name: str(strTab[buf.readInt32LE(l.ofs + i * 32 + 12)]) }); }
  const texinfo = []; { const { l, n } = L(6, 72); for (let i = 0; i < n; i++) { const o = l.ofs + i * 72; const f = (k) => buf.readFloatLE(o + k * 4); texinfo.push({ u: [f(0), f(1), f(2), f(3)], v: [f(4), f(5), f(6), f(7)], flags: buf.readInt32LE(o + 64), name: texdata[buf.readInt32LE(o + 68)]?.name ?? '' }); } }
  const sides = []; { const { l, n } = L(19, 8); for (let i = 0; i < n; i++) { const o = l.ofs + i * 8; sides.push({ plane: buf.readUInt16LE(o), texinfo: buf.readInt16LE(o + 2), disp: buf.readInt16LE(o + 4), bevel: buf.readInt16LE(o + 6) }); } }
  const brushes = []; { const { l, n } = L(18, 12); for (let i = 0; i < n; i++) { const o = l.ofs + i * 12; brushes.push({ first: buf.readInt32LE(o), num: buf.readInt32LE(o + 4), contents: buf.readInt32LE(o + 8) }); } }

  // Rebuild every brush's faces from its planes.
  for (const b of brushes) {
    const real = []; for (let k = 0; k < b.num; k++) { const s = sides[b.first + k]; if (!s.bevel) real.push(s); }
    b.faces = []; let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (const s of real) {
      const p = planes[s.plane]; let w = baseWinding(p.n, p.d);
      for (const o of real) { if (o === s) continue; const q = planes[o.plane]; w = clip(w, q.n, q.d); if (w.length < 3) break; }
      if (w.length < 3) continue;
      b.faces.push({ side: s, plane: p, w, info: texinfo[s.texinfo] });
      for (const v of w) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], v[a]); mx[a] = Math.max(mx[a], v[a]); }
    }
    b.min = mn; b.max = mx;
  }

  // Static props (game lump 'prps').
  const props = [];
  { const gl = lump(35); const n = buf.readInt32LE(gl.ofs);
    for (let i = 0; i < n; i++) {
      const o = gl.ofs + 4 + i * 16; const id = buf.toString('latin1', o, o + 4);
      const ver = buf.readUInt16LE(o + 6), fo = buf.readInt32LE(o + 8), fl = buf.readInt32LE(o + 12);
      if (id !== 'prps' && id !== 'sprp') continue;
      let p = fo; const nd = buf.readInt32LE(p); p += 4; const names = []; for (let k = 0; k < nd; k++) { names.push(buf.toString('latin1', p, p + 128).replace(/\0.*$/, '')); p += 128; }
      const nl = buf.readInt32LE(p); p += 4 + nl * 2; const np = buf.readInt32LE(p); p += 4;
      const size = Math.floor((fo + fl - p) / np);
      for (let k = 0; k < np; k++) { const q = p + k * size; props.push({ origin: [buf.readFloatLE(q), buf.readFloatLE(q + 4), buf.readFloatLE(q + 8)], angles: [buf.readFloatLE(q + 12), buf.readFloatLE(q + 16), buf.readFloatLE(q + 20)], model: names[buf.readUInt16LE(q + 24)], solid: buf[q + 30], skin: buf.readInt32LE(q + 32), version: ver, size }); }
    } }
  return { buf, entities, planes, texinfo, brushes, props };
}

export function parseEntities(text) {
  const out = [];
  for (const m of text.matchAll(/\{([^}]*)\}/g)) { const kv = {}; const order = []; for (const l of m[1].matchAll(/"([^"]*)"\s+"([^"]*)"/g)) { kv[l[1]] = l[2]; order.push([l[1], l[2]]); } out.push({ kv, order }); }
  return out;
}
