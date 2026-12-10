/**
 * Breaking brushes the way Source can take it: only ever cutting a convex brush with planes, so every piece is convex by
 * construction (Hammer's Carve subtracts brushes and leaves slivers and off-grid points). Every new plane is defined by
 * three whole-unit points, so the VMF stores it exactly; every piece is rebuilt from its planes and checked (four faces
 * or more, at least MIN_THICK thick across every face, a real volume) before it is used.
 *
 * Presets work in the brush's wall frame (along its widest upright face, across it, up): chipped edges, a crumbled top,
 * a breach. Pure geometry; `src/edit/breakBrush.ts` turns pieces into brushes.
 */
import { Vector3 } from 'three';
import { basePolygon, clipPolygon, planeFromPoints, type Plane } from '../geom/brush.ts';
import { hullVolume, polygonArea } from '../geom/hull.ts';
import { hash01 } from './dressing.ts';

/** What a face of a piece is: one of the brush's own sides, a broken face that shows, or one hidden against another piece. */
export type FaceRole = 'orig' | 'open' | 'inner';

export interface CutFace {
  /** Three points, clockwise seen from outside (Hammer's order): `planeFromPoints(a, b, c)` faces out. */
  a: Vector3; b: Vector3; c: Vector3;
  plane: Plane;
  role: FaceRole;
  /** For 'orig': which side of the brush it is. */
  side?: number;
}
export type Piece = CutFace[];

/** No piece thinner than this across any of its faces (vbsp and lighting trouble below a couple of units). */
export const MIN_THICK = 2;
/** No piece smaller than this. */
export const MIN_VOLUME = 64;
/** A face smaller than this is a plane that doesn't really bound the piece: it is dropped. */
const MIN_AREA = 0.5;

const Z = new Vector3(0, 0, 1);

/** A face through three points rounded to whole units, turned to face along `out`. Null when they don't make a plane. */
export function cutFace(a: Vector3, b: Vector3, c: Vector3, out: Vector3, role: FaceRole): CutFace | null {
  const [p, q, r] = [a, b, c].map((v) => v.clone().round());
  const plane = planeFromPoints(p, q, r);
  if (!plane) return null;
  if (plane.normal.dot(out) >= 0) return { a: p, b: q, c: r, plane, role };
  return { a: p, b: r, c: q, plane: { normal: plane.normal.clone().negate(), dist: -plane.dist }, role };
}

/** The same plane facing the other way (the other side of a cut). */
export function flipFace(f: CutFace, role: FaceRole): CutFace {
  return { a: f.a, b: f.c, c: f.b, plane: { normal: f.plane.normal.clone().negate(), dist: -f.plane.dist }, role };
}

/** A brush's own sides as faces (points as stored: their planes are kept exactly). */
export function brushPiece(sides: { plane: [Vector3, Vector3, Vector3] }[]): Piece {
  const out: Piece = [];
  sides.forEach((s, i) => {
    const plane = planeFromPoints(s.plane[0], s.plane[1], s.plane[2]);
    if (plane) out.push({ a: s.plane[0].clone(), b: s.plane[1].clone(), c: s.plane[2].clone(), plane, role: 'orig', side: i });
  });
  return out;
}

/** Each face's polygon (faces that don't bound the piece are left out). */
export function pieceFaces(piece: Piece): { face: CutFace; verts: Vector3[] }[] {
  const out: { face: CutFace; verts: Vector3[] }[] = [];
  piece.forEach((f, i) => {
    let poly = basePolygon(f.plane);
    for (let j = 0; j < piece.length && poly.length >= 3; j++) {
      if (j === i) continue;
      const q = piece[j].plane;
      if (q.normal.dot(f.plane.normal) > 0.9999 && Math.abs(q.dist - f.plane.dist) < 0.01) { if (j < i) poly = []; continue; }
      poly = clipPolygon(poly, q);
    }
    if (poly.length >= 3 && polygonArea(poly, f.plane.normal) >= MIN_AREA) out.push({ face: f, verts: poly });
  });
  return out;
}

/** A piece with only the faces that bound it, if it is a brush Source takes; null otherwise. */
export function checkPiece(piece: Piece): Piece | null {
  const faces = pieceFaces(piece);
  if (faces.length < 4) return null;
  const verts = faces.flatMap((f) => f.verts);
  if (verts.some((v) => !Number.isFinite(v.x) || Math.abs(v.x) > 32768 || Math.abs(v.y) > 32768 || Math.abs(v.z) > 32768)) return null;
  if (hullVolume(faces.map((f) => ({ normal: f.face.plane.normal, verts: f.verts }))) < MIN_VOLUME) return null;
  for (const f of faces) {
    const depth = Math.max(...verts.map((v) => f.face.plane.dist - f.face.plane.normal.dot(v)));
    if (depth < MIN_THICK) return null;
  }
  return faces.map((f) => f.face);
}

/** The wall frame of a brush: along its widest upright face, across it (out of that face) and up, with its extent. */
export interface WallFrame {
  along: Vector3; across: Vector3;
  /** The brush side the frame is taken from (its widest upright face, facing +across), when it is one of the brush's own. */
  side?: number;
  u0: number; u1: number; t0: number; t1: number; z0: number; z1: number;
  /** The ground at the wall (missing: its bottom). */
  ground?: number;
}

export function wallFrame(piece: Piece): WallFrame | null {
  const faces = pieceFaces(piece);
  const upright = faces.filter((f) => Math.abs(f.face.plane.normal.z) < 0.3);
  if (!upright.length) return null;
  const best = upright.reduce((a, b) => (polygonArea(b.verts, b.face.plane.normal) > polygonArea(a.verts, a.face.plane.normal) ? b : a));
  const across = new Vector3(best.face.plane.normal.x, best.face.plane.normal.y, 0).normalize();
  const along = new Vector3(-across.y, across.x, 0);
  const vs = faces.flatMap((f) => f.verts);
  const us = vs.map((v) => v.dot(along)), ts = vs.map((v) => v.dot(across)), zs = vs.map((v) => v.z);
  return { along, across, side: best.face.side, u0: Math.min(...us), u1: Math.max(...us), t0: Math.min(...ts), t1: Math.max(...ts), z0: Math.min(...zs), z1: Math.max(...zs) };
}

/** A point of the frame: `u` along, `t` across, height `z`. */
export const at = (f: WallFrame, u: number, t: number, z: number) => f.along.clone().multiplyScalar(u).addScaledVector(f.across, t).addScaledVector(Z, z);

/** An upright cut across the wall at `u`: the piece keeps what is below `u` (`keep` 'low') or above it. */
export function crossCut(f: WallFrame, u: number, keep: 'low' | 'high', role: FaceRole): CutFace | null {
  const a = at(f, u, f.t0, f.z0), b = at(f, u, f.t1, f.z0), c = at(f, u, f.t0, f.z1);
  return cutFace(a, b, c, keep === 'low' ? f.along : f.along.clone().negate(), role);
}

export interface BreakResult { pieces: Piece[]; rubble: Piece[]; note?: string }

export interface BreakOptions { seed: number; amount: number }

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Cuts the piece into segments along the wall at `cuts` (sorted). Seam faces are 'inner' (hidden) for now. */
export function segments(base: Piece, f: WallFrame, cuts: number[]): Piece[] {
  const out: Piece[] = [];
  const bounds = [f.u0, ...cuts, f.u1];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const p = [...base];
    if (i > 0) { const c = crossCut(f, bounds[i], 'high', 'inner'); if (c) p.push(c); }
    if (i + 1 < bounds.length - 1) { const c = crossCut(f, bounds[i + 1], 'low', 'inner'); if (c) p.push(c); }
    out.push(p);
  }
  return out;
}

/**
 * Chipped edges: the wall split into segments; corners of their tops (front and back) knocked off by one plane each,
 * so a chip is a small wedge. A seam where a chip sits shows, so its faces get the wall's material.
 */
export function chipped(base: Piece, f: WallFrame, o: BreakOptions): BreakResult {
  const len = f.u1 - f.u0, thick = f.t1 - f.t0;
  const r = (...k: number[]) => hash01(o.seed, 11, ...k);
  const n = clamp(Math.round(len / (176 / clamp(o.amount, 0.25, 2))), 1, 8);
  const cuts: number[] = [];
  for (let i = 1; i < n; i++) cuts.push(Math.round(f.u0 + (len * i) / n + (r(1, i) - 0.5) * (len / n) * 0.4));
  const segs = segments(base, f, cuts);
  const bounds = [f.u0, ...cuts, f.u1];
  const chance = clamp(0.35 * o.amount + 0.2, 0.15, 0.95);
  const seamOpen = new Set<number>();
  segs.forEach((seg, i) => {
    const a = bounds[i], b = bounds[i + 1];
    for (const [side, u] of [[0, a], [1, b]] as const) for (const [face, t] of [[0, f.t1], [1, f.t0]] as const) {
      if (r(2, i, side, face) > chance) continue;
      const inU = side === 0 ? 1 : -1, inT = face === 0 ? -1 : 1;
      const da = Math.min((b - a) * 0.45, 8 + r(3, i, side, face) * 22 * o.amount);
      const db = 8 + r(4, i, side, face) * 28 * o.amount;
      const dc = Math.min(thick - MIN_THICK - 2, 6 + r(5, i, side, face) * 14 * o.amount);
      if (da < 4 || dc < 3) continue;
      const k = at(f, u, t, f.z1);
      const x = k.clone().addScaledVector(f.along, inU * da), y = k.clone().addScaledVector(Z, -Math.min(db, (f.z1 - f.z0) * 0.4));
      const w = k.clone().addScaledVector(f.across, inT * dc);
      const out = new Vector3().addScaledVector(f.along, -inU).addScaledVector(f.across, -inT).addScaledVector(Z, 1);
      const chip = cutFace(x, y, w, out, 'open');
      if (!chip || !checkPiece([...seg, chip])) continue;
      seg.push(chip);
      if ((side === 0 && i > 0) || (side === 1 && i < segs.length - 1)) seamOpen.add(side === 0 ? i - 1 : i);
    }
  });
  // seams with a chip show part of the neighbour's face
  segs.forEach((seg, i) => seg.forEach((face, j) => {
    if (face.role !== 'inner') return;
    const atLow = face.plane.normal.dot(f.along) < 0; // the cut at the segment's low end
    const seam = atLow ? i - 1 : i;
    if (seamOpen.has(seam)) seg[j] = { ...face, role: 'open' };
  }));
  return { pieces: segs, rubble: [] };
}

/** Crumbled top: columns over part of the wall, each topped by its own sloping plane, lower towards the break. */
export function crumbled(base: Piece, f: WallFrame, o: BreakOptions): BreakResult {
  const len = f.u1 - f.u0;
  const r = (...k: number[]) => hash01(o.seed, 23, ...k);
  const ground = f.ground ?? f.z0;
  const keep = Math.max(ground + 20, f.z0 + 12);
  const depth = (f.z1 - keep) * clamp(0.25 + 0.3 * o.amount, 0.2, 0.9);
  if (depth < 8) return { pieces: [base], rubble: [], note: 'Too low to crumble' };
  const region = len * clamp(0.3 + 0.25 * o.amount, 0.25, 0.95);
  const mode = r(1) < 0.6 ? (r(2) < 0.5 ? 'low' : 'high') : 'dip';
  const start = mode === 'low' ? f.u0 : mode === 'high' ? f.u1 - region : f.u0 + (len - region) * (0.25 + r(3) * 0.5);
  const end = start + region;
  // how far down at a point of the region (0..1)
  const fall = (u: number) => {
    const x = clamp((u - start) / region, 0, 1);
    const shape = mode === 'low' ? 1 - x : mode === 'high' ? x : Math.sin(Math.PI * x);
    return clamp(Math.pow(shape, 0.8) + (r(4, Math.round(u)) - 0.5) * 0.35, 0, 1);
  };
  const cols: number[] = [Math.round(start)];
  for (let i = 0, u = start; u < end - 12; i++) {
    u += 16 + r(5, i) * 28;
    cols.push(Math.round(Math.min(end, u)));
  }
  cols[cols.length - 1] = Math.round(end);
  const cuts = [...new Set(cols.filter((u) => u > f.u0 + 4 && u < f.u1 - 4))].sort((a, b) => a - b);
  const segs = segments(base, f, cuts);
  const bounds = [f.u0, ...cuts, f.u1];
  const tops: ({ l: number; r: number } | null)[] = [];
  segs.forEach((seg, i) => {
    const a = bounds[i], b = bounds[i + 1], mid = (a + b) / 2;
    if (mid < start || mid > end) { tops.push(null); return; }
    const hl = Math.round(clamp(f.z1 - depth * fall(a + 1) - r(6, i) * 6, keep, f.z1 - 2));
    const hr = Math.round(clamp(f.z1 - depth * fall(b - 1) - r(7, i) * 6, keep, f.z1 - 2));
    const back = Math.round((r(8, i) - 0.5) * 10);
    const top = cutFace(at(f, a, f.t1, hl), at(f, b, f.t1, hr), at(f, a, f.t0, hl + back), Z, 'open');
    if (top && checkPiece([...seg, top])) { seg.push(top); tops.push({ l: Math.max(hl, hl + back), r: Math.max(hr, hr + back) }); }
    else tops.push(null);
  });
  // a seam is hidden only where the neighbour stands at least as high on both sides of it
  const height = (i: number, end: 'l' | 'r') => tops[i]?.[end] ?? f.z1;
  segs.forEach((seg, i) => seg.forEach((face, j) => {
    if (face.role !== 'inner') return;
    const low = face.plane.normal.dot(f.along) < 0;
    const mine = height(i, low ? 'l' : 'r'), theirs = height(low ? i - 1 : i + 1, low ? 'r' : 'l');
    if (theirs < mine - 0.5) seg[j] = { ...face, role: 'open' };
  }));
  return { pieces: segs, rubble: [] };
}

/** Convex hull of 2D points (counter-clockwise). */
export function hull2(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * Breach: a convex, jagged hole through the wall (or a gap broken down from the top). The wall around a convex hole
 * splits into convex pieces, one per edge of the hole: piece i lies outside edge i and inside every earlier edge. The
 * faces round the hole show; where a piece meets an earlier one they are hidden. Rubble lies at the foot.
 */
export function breach(base: Piece, f: WallFrame, o: BreakOptions): BreakResult {
  const len = f.u1 - f.u0, thick = f.t1 - f.t0;
  const ground = f.ground ?? f.z0;
  const tall = f.z1 - ground;
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = (...k: number[]) => hash01(o.seed, 37, attempt, ...k);
    const shrink = 1 - attempt * 0.07;
    const gap = r(1) < 0.4;
    const R = Math.min(len * 0.3, tall * (0.2 + 0.12 * clamp(o.amount, 0.25, 2))) * shrink;
    if (R < 12) return { pieces: [base], rubble: [], note: 'Too small for a breach' };
    const cu = f.u0 + len * (0.3 + r(2) * 0.4);
    const cz = gap ? f.z1 + R * 0.2 : ground + tall * (0.35 + r(3) * 0.2);
    const ry = gap ? R * 1.5 : R;
    const k = 7 + Math.floor(r(4) * 4);
    const pts: [number, number][] = [];
    for (let i = 0; i < k; i++) {
      const ang = ((i + (r(5, i) - 0.5) * 0.6) / k) * Math.PI * 2;
      const rad = 0.72 + r(6, i) * 0.45;
      pts.push([Math.round(cu + Math.cos(ang) * R * rad), Math.round(cz + Math.sin(ang) * ry * rad)]);
    }
    const hole = hull2(pts);
    if (hole.length < 4) continue;
    // the hole's faces, each leaning a little (wider at the front or at the back)
    const edges: CutFace[] = [];
    for (let i = 0; i < hole.length; i++) {
      const [ua, za] = hole[i], [ub, zb] = hole[(i + 1) % hole.length];
      const lean = Math.round((r(7, i) - 0.5) * 10);
      const ex = ub - ua, ez = zb - za, el = Math.hypot(ex, ez) || 1;
      // the outward normal of a counter-clockwise hole edge in (u, z), pointing away from the hole's middle
      const nu = ez / el, nz = -ex / el;
      const front0 = at(f, ua, f.t1, za), front1 = at(f, ub, f.t1, zb);
      const back0 = at(f, ua + nu * lean, f.t0, za + nz * lean);
      // the face of the piece outside this edge looks into the hole
      const into = new Vector3().addScaledVector(f.along, -nu).addScaledVector(Z, -nz);
      const e = cutFace(front0, front1, back0, into, 'open');
      if (e) edges.push(e);
    }
    if (edges.length < 4) continue;
    const pieces: Piece[] = [];
    let ok = true;
    edges.forEach((e, i) => {
      if (!ok) return;
      const piece: Piece = [...base, e, ...edges.slice(0, i).map((x) => flipFace(x, 'inner'))];
      const faces = pieceFaces(piece);
      if (faces.length < 4 || hullVolume(faces.map((x) => ({ normal: x.face.plane.normal, verts: x.verts }))) < 1) return; // nothing there
      const checked = checkPiece(piece);
      if (!checked) { ok = false; return; }
      pieces.push(checked);
    });
    if (!ok || pieces.length < 2) continue;
    // rubble at the foot, on both sides
    const rubble: Piece[] = [];
    const span = [Math.min(...hole.map((p) => p[0])), Math.max(...hole.map((p) => p[0]))];
    const count = Math.round(2 + 2 * clamp(o.amount, 0.25, 2));
    for (let i = 0; i < count * 2; i++) {
      const front = i % 2 === 0;
      const s = Math.round(8 + r(10, i) * 12);
      const u = span[0] + r(11, i) * (span[1] - span[0]);
      const t = front ? f.t1 + 4 + r(12, i) * 18 + s / 2 : f.t0 - 4 - r(12, i) * 18 - s / 2;
      const chunk = rubbleChunk(at(f, u, t, ground - 2), s, r(13, i) * Math.PI * 2, (r(14, i) - 0.5) * 0.5);
      if (chunk) rubble.push(chunk);
    }
    void thick;
    return { pieces, rubble };
  }
  return { pieces: [base], rubble: [], note: 'No breach fits this brush without slivers' };
}

/** A broken block lying on the ground at `foot`: a box of about `s` units, turned `yaw` and tipped `tilt` radians. */
export function rubbleChunk(foot: Vector3, s: number, yaw: number, tilt: number): Piece | null {
  const hx = s / 2, hy = s * 0.4, hz = s * 0.35;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
  const P = (x: number, y: number, z: number) => {
    const y2 = y * ct - z * st, z2 = y * st + z * ct;
    return new Vector3(foot.x + x * cy - y2 * sy, foot.y + x * sy + y2 * cy, foot.z + hz + z2);
  };
  const c = new Vector3(foot.x, foot.y, foot.z + hz);
  const faces: [[number, number, number], [number, number, number], [number, number, number]][] = [
    [[hx, -hy, -hz], [hx, hy, -hz], [hx, -hy, hz]], [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, -hz]],
    [[-hx, hy, -hz], [-hx, hy, hz], [hx, hy, -hz]], [[-hx, -hy, -hz], [hx, -hy, -hz], [-hx, -hy, hz]],
    [[-hx, -hy, hz], [hx, -hy, hz], [-hx, hy, hz]], [[-hx, -hy, -hz], [-hx, hy, -hz], [hx, -hy, -hz]],
  ];
  const piece: Piece = [];
  for (const [p, q, w] of faces) {
    const a = P(...p), b = P(...q), d = P(...w);
    const mid = a.clone().add(b).add(d).divideScalar(3);
    const face = cutFace(a, b, d, mid.sub(c), 'open');
    if (!face) return null;
    piece.push(face);
  }
  return checkPiece(piece);
}
