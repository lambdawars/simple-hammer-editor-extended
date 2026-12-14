/**
 * Reads a compiled map (`.bsp`, version 19–21, uncompressed lumps) into the same shapes as a `.vmf`: its brushes,
 * displacements, capture areas, map boundary and static props. For maps whose source is not at hand.
 */
import { finishShapes, surfaceOf, hull2, HIDDEN, isTree, type Face, type MapShapes, type RawShapes, type Solid, type Zone, type Thing } from './mapShapes.ts';

type V = [number, number, number];

/** A prop as the file places it. */
export interface BspProp { model: string; origin: V; yaw: number }
export interface BspRead { shapes: MapShapes; props: BspProp[] }

const SKY = 0x4, NODRAW = 0x80, HINT_SKIP = 0x300, TRIGGER = 0x40;
const SOLID = 0x1, WINDOW = 0x2, GRATE = 0x8, WATER = 0x20;

export function entitiesOf(text: string): Record<string, string>[] {
  return [...text.matchAll(/\{([^{}]*)\}/g)].map((m) => Object.fromEntries([...m[1].matchAll(/"([^"]*)"\s+"([^"]*)"/g)].map((k) => [k[1], k[2]])));
}

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** The polygon of one side of a brush: a large square on its plane, cut by all the other sides. */
function sidePolygon(n: V, d: number, others: { n: V; d: number }[]): V[] {
  const ref: V = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  let u = cross(ref, n);
  const len = Math.hypot(...u);
  u = [u[0] / len, u[1] / len, u[2] / len];
  const v = cross(n, u), c: V = [n[0] * d, n[1] * d, n[2] * d], R = 65536;
  const at = (a: number, b: number): V => [c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b, c[2] + u[2] * a + v[2] * b];
  let poly: V[] = [at(-R, -R), at(R, -R), at(R, R), at(-R, R)];
  for (const o of others) {
    const out: V[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const dp = dot(o.n, p) - o.d, dq = dot(o.n, q) - o.d;
      if (dp <= 0.01) out.push(p);
      if ((dp < -0.01 && dq > 0.01) || (dp > 0.01 && dq < -0.01)) out.push(lerp(p, q, dp / (dp - dq)));
    }
    poly = out;
    if (poly.length < 3) return [];
  }
  return poly;
}

export function readBsp(buffer: ArrayBuffer): BspRead {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x50534256) throw new Error('Not a compiled map (.bsp)');
  const version = dv.getInt32(4, true);
  const lump = (i: number) => ({ ofs: dv.getInt32(8 + i * 16, true), len: dv.getInt32(12 + i * 16, true), version: dv.getInt32(16 + i * 16, true) });
  const bytes = new Uint8Array(buffer);
  const need = (i: number) => {
    const l = lump(i);
    if (l.ofs < 0 || l.ofs + l.len > buffer.byteLength) throw new Error(`Unsupported .bsp layout (version ${version})`);
    if (l.len > 4 && String.fromCharCode(...bytes.subarray(l.ofs, l.ofs + 4)) === 'LZMA') throw new Error('This .bsp is compressed, which is not supported');
    return l;
  };
  const i32 = (o: number) => dv.getInt32(o, true), f32 = (o: number) => dv.getFloat32(o, true);
  const u16 = (o: number) => dv.getUint16(o, true), i16 = (o: number) => dv.getInt16(o, true);
  const vec = (o: number): V => [f32(o), f32(o + 4), f32(o + 8)];
  const text = (o: number, n: number) => { const end = bytes.subarray(o, o + n).indexOf(0); return new TextDecoder('latin1').decode(bytes.subarray(o, o + (end < 0 ? n : end))); };

  const planes = need(1), brushes = need(18), sides = need(19), texinfo = need(6), texdata = need(2), strTable = need(44), strData = need(43);
  const material = (ti: number): { name: string; flags: number } => {
    if (ti < 0) return { name: '', flags: 0 };
    const t = texinfo.ofs + ti * 72, flags = i32(t + 64), td = texdata.ofs + i32(t + 68) * 32;
    const at = strData.ofs + i32(strTable.ofs + i32(td + 12) * 4);
    return { name: text(at, 128).toLowerCase(), flags };
  };

  const entLump = need(0);
  const ents = entitiesOf(new TextDecoder('latin1').decode(bytes.subarray(entLump.ofs, entLump.ofs + entLump.len)));
  const originOf = (e: Record<string, string>): V => { const p = (e.origin ?? '').split(/\s+/).map(Number); return [p[0] || 0, p[1] || 0, p[2] || 0]; };

  // --- Which brushes belong to which model (brush entities keep theirs relative to their origin).
  const models = need(14), nodes = need(5), leaves = need(10), leafBrushes = need(17);
  const leafSize = leaves.version === 0 ? 56 : 32;
  const brushesOf = (model: number): Set<number> => {
    const out = new Set<number>();
    const stack = [i32(models.ofs + model * 48 + 36)];
    while (stack.length) {
      const k = stack.pop()!;
      if (k >= 0) { const n = nodes.ofs + k * 32; stack.push(i32(n + 4), i32(n + 8)); continue; }
      const l = leaves.ofs + (-1 - k) * leafSize, first = u16(l + 24), count = u16(l + 26);
      for (let i = 0; i < count; i++) out.add(u16(leafBrushes.ofs + (first + i) * 2));
    }
    return out;
  };

  const raw: RawShapes = { faces: [], solids: [], zones: [], things: [], boundary: null, all: [] };

  /** The polygons of a brush, and whether any side shows something. */
  const polygons = (b: number, off: V) => {
    const o = brushes.ofs + b * 12, first = i32(o), count = i32(o + 4);
    const list = Array.from({ length: count }, (_, i) => {
      const s = sides.ofs + (first + i) * 8, p = planes.ofs + u16(s) * 20;
      return { n: vec(p), d: f32(p + 12), ti: i16(s + 2), bevel: bytes[s + 6] !== 0 };
    }).filter((s) => !s.bevel);
    return list.map((s) => ({
      n: s.n, material: material(s.ti),
      pts: sidePolygon(s.n, s.d, list.filter((q) => q !== s)).map((q): V => [q[0] + off[0], q[1] + off[1], q[2] + off[2]]),
    }));
  };

  const shows = (m: { name: string; flags: number }) => !!m.name && !HIDDEN.test(m.name) && !(m.flags & (SKY | NODRAW | HINT_SKIP | TRIGGER));

  const addBrush = (b: number, off: V) => {
    const contents = i32(brushes.ofs + b * 12 + 8);
    if (!(contents & (SOLID | WINDOW | GRATE | WATER))) return;
    const built = polygons(b, off);
    if (!built.some((s) => shows(s.material))) return;
    const verts = built.flatMap((s) => s.pts);
    if (!verts.length) return;
    const water = !!(contents & WATER);
    for (const s of built) {
      if (s.n[2] < 0.3 || s.pts.length < 3 || !shows(s.material)) continue;
      const face: Face = { pts: s.pts, surface: water ? 'water' : surfaceOf(s.material.name), z: s.pts.reduce((t, q) => t + q[2], 0) / s.pts.length, up: s.n[2] };
      raw.faces.push(face);
    }
    const pts = hull2(verts.map((q) => [q[0], q[1]] as [number, number]));
    raw.all.push(...pts);
    const zs = verts.map((q) => q[2]);
    const solid: Solid = { pts, base: Math.min(...zs), top: Math.max(...zs), water };
    raw.solids.push(solid);
  };

  for (const b of brushesOf(0)) addBrush(b, [0, 0, 0]);

  const flags = new Map<string, [number, number]>();
  for (const e of ents) if (e.classname === 'control_point') { const o = originOf(e); flags.set(e.targetname ?? '', [o[0], o[1]]); }
  for (const e of ents) {
    if (!e.model?.startsWith('*')) continue;
    const model = Number(e.model.slice(1)), off = originOf(e), cls = e.classname;
    if (cls === 'func_map_boundary' || cls === 'trigger_capture_area') {
      for (const b of brushesOf(model)) {
        const v = polygons(b, off).flatMap((s) => s.pts);
        if (!v.length) continue;
        const xs = v.map((q) => q[0]), ys = v.map((q) => q[1]);
        if (cls === 'func_map_boundary') {
          const box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }, have = raw.boundary;
          raw.boundary = have ? { x0: Math.min(have.x0, box.x0), y0: Math.min(have.y0, box.y0), x1: Math.max(have.x1, box.x1), y1: Math.max(have.y1, box.y1) } : box;
        } else {
          const pts = hull2(v.map((q) => [q[0], q[1]] as [number, number])), name = e.control_point ?? '';
          const zone: Zone = { pts, name, flag: flags.get(name) ?? [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] };
          raw.zones.push(zone);
        }
      }
    } else if (/^func_(brush|wall|detail|breakable|lod|door|movelinear|physbox|water)/.test(cls)) {
      for (const b of brushesOf(model)) addBrush(b, off);
    }
  }

  // --- Displacements.
  const disp = need(26), dverts = need(33), faces = need(7), vertexes = need(3), edges = need(12), surfedges = need(13);
  for (let k = 0; k * 176 + 175 < disp.len; k++) {
    const d = disp.ofs + k * 176, start = vec(d), firstVert = i32(d + 12), power = i32(d + 20), face = faces.ofs + u16(d + 36) * 56;
    if (power < 2 || power > 4 || i16(face + 8) !== 4) continue;
    const firstEdge = i32(face + 4);
    const c = [0, 1, 2, 3].map((i) => { const se = i32(surfedges.ofs + (firstEdge + i) * 4); return vec(vertexes.ofs + u16(edges.ofs + Math.abs(se) * 4 + (se < 0 ? 2 : 0)) * 12); });
    let si = 0;
    for (let i = 1; i < 4; i++) if (Math.hypot(...sub(c[i], start)) < Math.hypot(...sub(c[si], start))) si = i;
    const r = [0, 1, 2, 3].map((i) => c[(si + i) % 4]);
    const size = (1 << power) + 1, grid: V[] = [];
    for (let row = 0; row < size; row++) {
      const e0 = lerp(r[0], r[1], row / (size - 1)), e1 = lerp(r[3], r[2], row / (size - 1));
      for (let col = 0; col < size; col++) {
        const base = lerp(e0, e1, col / (size - 1)), dv0 = dverts.ofs + (firstVert + row * size + col) * 20, along = vec(dv0), dist = f32(dv0 + 12);
        grid.push([base[0] + along[0] * dist, base[1] + along[1] * dist, base[2] + along[2] * dist]);
      }
    }
    const surface = surfaceOf(material(i16(face + 10)).name);
    const tri = (a: V, b: V, q: V) => {
      const n = cross(sub(b, a), sub(q, a)), len = Math.hypot(...n) || 1;
      raw.faces.push({ pts: [a, b, q], surface, z: (a[2] + b[2] + q[2]) / 3, up: Math.abs(n[2]) / len });
    };
    for (let row = 0; row < size - 1; row++) {
      for (let col = 0; col < size - 1; col++) {
        const a = grid[row * size + col], b = grid[row * size + col + 1], e = grid[(row + 1) * size + col], f = grid[(row + 1) * size + col + 1];
        tri(a, e, f); tri(a, f, b);
      }
    }
    for (const q of r) raw.all.push([q[0], q[1]]);
  }

  // --- Props: the static ones of the game lump, and prop entities.
  const props: BspProp[] = [];
  const game = need(35);
  for (let i = 0, n = i32(game.ofs); i < n; i++) {
    const h = game.ofs + 4 + i * 16;
    if (i32(h) !== 0x73707270) continue; // 'sprp'
    let o = i32(h + 8);
    const end = o + i32(h + 12);
    const names = Array.from({ length: i32(o) }, (_, k) => text(o + 4 + k * 128, 128).toLowerCase());
    o += 4 + names.length * 128;
    o += 4 + i32(o) * 2;
    const count = i32(o);
    o += 4;
    const stride = count ? Math.floor((end - o) / count) : 0;
    for (let k = 0; k < count; k++) {
      const p = o + k * stride;
      props.push({ model: names[u16(p + 24)] ?? '', origin: vec(p), yaw: f32(p + 16) });
    }
  }
  for (const e of ents) {
    if (!/^prop_(static|dynamic|physics)/.test(e.classname) || !e.model) continue;
    props.push({ model: e.model.toLowerCase(), origin: originOf(e), yaw: Number((e.angles ?? '').split(/\s+/)[1]) || 0 });
  }
  for (const p of props) p.model = p.model.replace(/^models\//, '').replace(/\.mdl$/, '');
  for (const p of props) {
    if (!isTree(p.model)) continue;
    const tree: Thing = { kind: 'tree', x: p.origin[0], y: p.origin[1], yaw: p.yaw, w: 128, d: 128, h: 220 };
    raw.things.push(tree);
  }

  return { shapes: finishShapes(raw), props };
}
