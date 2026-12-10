/**
 * Breaking brushes by what they are made of. Masonry (blocks, bricks) breaks along its mortar joints: stepped
 * collapses, missing blocks, stepped breaches and fallen blocks, the cuts placed on the face's own texture so they meet
 * the joints. Poured concrete and plaster break jagged (`brushCut.ts`), rubble stone in chunks, wood along its planks.
 *
 * Everything is built from the cutting core in `brushCut.ts`: plane cuts through whole-unit points, every piece
 * checked. `subtractConvex` takes a convex shape out of a brush in convex pieces (the classic decomposition: piece i
 * lies outside the shape's face i and inside every earlier one).
 */
import { Vector3 } from 'three';
import type { TexAxis } from '../vmf/map.ts';
import { hullVolume } from '../geom/hull.ts';
import { hash01 } from './dressing.ts';
import {
  at, breach, checkPiece, chipped, clamp, crossCut, crumbled, cutFace, flipFace, hull2, pieceFaces, rubbleChunk, segments, wallFrame,
  MIN_THICK, type BreakOptions, type BreakResult, type CutFace, type FaceRole, type Piece, type WallFrame,
} from './brushCut.ts';

const Z = new Vector3(0, 0, 1);

// --- Materials ------------------------------------------------------------------------------------------------

export type FractureStyle = 'masonry' | 'concrete' | 'stone' | 'wood';

/**
 * How a material breaks. Masonry gives its block grid in texture pixels (measured from the textures: course height,
 * where a mortar line runs, block length, where a head joint runs and how far the next course is set over).
 */
export interface MaterialProfile {
  style: FractureStyle;
  label: string;
  course?: number; vphase?: number; block?: number; uphase?: number; offset?: number;
  /** Texture size in pixels, when it is known here. */
  w?: number; h?: number;
}

/**
 * The wall materials the editor uses, measured (the course height from the textures' rows; our own blocks exactly, as
 * they were made). Block lengths of the game's masonry follow the usual proportions (bricks 3:1, blocks 2:1).
 */
export const MATERIAL_PROFILES: Record<string, MaterialProfile> = {
  'SHE/WALLS/CONCRETEBLOCKS01': { style: 'masonry', label: 'concrete blocks', course: 51.2, vphase: 0, block: 128, uphase: 0, offset: 64, w: 1024, h: 512 },
  'BRICK/BRICKWALL001A': { style: 'masonry', label: 'brick', course: 512 / 37, vphase: 10, block: (512 / 37) * 3, uphase: 0, offset: (512 / 37) * 1.5, w: 512, h: 512 },
  'BRICK/BRICKWALL045A': { style: 'masonry', label: 'brick', course: 512 / 37, vphase: 11, block: (512 / 37) * 3, uphase: 0, offset: (512 / 37) * 1.5, w: 512, h: 512 },
  'CONCRETE/CONCRETEWALL071A': { style: 'masonry', label: 'concrete blocks', course: 51.2, vphase: 12, block: 102.4, uphase: 0, offset: 51.2, w: 512, h: 512 },
  'CONCRETE/CONCRETEWALL019A': { style: 'masonry', label: 'concrete blocks', course: 51.2, vphase: 6, block: 128, uphase: 15, offset: 64, w: 512, h: 512 },
  'STONE/STONEWALL017A': { style: 'stone', label: 'rubble stone' },
  'STONE/STONEWALL050A': { style: 'stone', label: 'stone' },
  'CONCRETE/CONCRETEWALL001A': { style: 'concrete', label: 'poured concrete' },
};

/** A material's profile: measured, or guessed from its name. */
export function materialProfile(material: string): MaterialProfile {
  const m = material.toUpperCase();
  if (MATERIAL_PROFILES[m]) return MATERIAL_PROFILES[m];
  if (/BRICK/.test(m)) return { style: 'masonry', label: 'brick', course: 16, vphase: 0, block: 48, uphase: 0, offset: 24 };
  if (/BLOCK|CINDER/.test(m)) return { style: 'masonry', label: 'blocks', course: 64, vphase: 0, block: 128, uphase: 0, offset: 64 };
  if (/STONE|ROCK|COBBLE/.test(m)) return { style: 'stone', label: 'stone' };
  if (/WOOD|PLANK|BOARD|FENCE/.test(m)) return { style: 'wood', label: 'wood' };
  return { style: 'concrete', label: /PLASTER/.test(m) ? 'plaster' : 'concrete' };
}

/** A face's texture: its axes as stored on the side, and the texture's size in pixels. */
export interface FaceTexture { u: TexAxis; v: TexAxis; w: number; h: number; material: string }

// --- Presets --------------------------------------------------------------------------------------------------

export type BreakPresetId =
  | 'chipped' | 'crumbled' | 'breach' | 'spalled'
  | 'stepped' | 'missing' | 'masonryBreach' | 'fallen'
  | 'planks';

export interface BreakPreset { id: BreakPresetId; label: string; icon: string; hint: string; styles: FractureStyle[] }

export const BREAK_PRESETS: BreakPreset[] = [
  { id: 'stepped', label: 'Stepped collapse', icon: '🧱', styles: ['masonry'], hint: 'The top falls away in steps along the courses, block by block, from an end or dipping in the middle.' },
  { id: 'fallen', label: 'Fallen blocks', icon: '🪨', styles: ['masonry'], hint: 'Blocks gone from the top courses here and there, lying at the foot of the wall.' },
  { id: 'missing', label: 'Missing blocks', icon: '▦', styles: ['masonry'], hint: 'Single blocks knocked out of the face, some right through, some only their front half.' },
  { id: 'masonryBreach', label: 'Breach', icon: '💥', styles: ['masonry'], hint: 'A hole through the wall with stepped sides along the courses (or a gap broken down from the top), blocks at its foot.' },
  { id: 'breach', label: 'Breach', icon: '💥', styles: ['concrete', 'stone'], hint: 'A jagged hole through the wall (or a gap broken down from the top), with rubble at its foot.' },
  { id: 'chipped', label: 'Chipped edges', icon: '🪨', styles: ['concrete', 'stone'], hint: 'Corners knocked off along the top edge and at the ends.' },
  { id: 'crumbled', label: 'Crumbled top', icon: '⛰', styles: ['concrete', 'stone'], hint: 'The top broken down into sloping chunks, from an end or dipping in the middle.' },
  { id: 'spalled', label: 'Spalling', icon: '🕳', styles: ['concrete'], hint: 'Shallow jagged pits where the face has flaked off, the wall still standing whole.' },
  { id: 'planks', label: 'Broken planks', icon: '🪵', styles: ['wood'], hint: 'Planks snapped off at different heights with splintered points, a few missing.' },
];

export const presetsFor = (style: FractureStyle): BreakPreset[] => BREAK_PRESETS.filter((p) => p.styles.includes(style));

// --- Taking a convex shape out ------------------------------------------------------------------------------

/**
 * A piece without the convex region bounded by `cutter` (faces facing out of the region): the pieces left, or the
 * piece itself when the region misses it, or null when a piece would come out too thin. The faces round the region
 * show; where a piece meets an earlier one they are hidden.
 */
export function subtractConvex(piece: Piece, cutter: CutFace[]): Piece[] | null {
  const vol = (p: Piece) => {
    const f = pieceFaces(p);
    return f.length < 4 ? 0 : hullVolume(f.map((x) => ({ normal: x.face.plane.normal, verts: x.verts })));
  };
  if (vol([...piece, ...cutter]) < 1) return [piece];
  const out: Piece[] = [];
  for (let i = 0; i < cutter.length; i++) {
    const p: Piece = [...piece, flipFace(cutter[i], 'open'), ...cutter.slice(0, i).map((c) => ({ ...c, role: 'inner' as FaceRole }))];
    if (vol(p) < 1) continue;
    const ok = checkPiece(p);
    if (!ok) return null;
    out.push(ok);
  }
  return out;
}

/** Takes several convex regions out of pieces in turn. Null when any step would leave a sliver. */
function subtractAll(pieces: Piece[], cutters: CutFace[][]): Piece[] | null {
  let cur = pieces;
  for (const c of cutters) {
    const next: Piece[] = [];
    for (const p of cur) {
      const r = subtractConvex(p, c);
      if (!r) return null;
      next.push(...r);
    }
    cur = next;
  }
  return cur;
}

/** A box in the wall frame (u, t, z ranges) as cutter faces, facing out of it. */
function frameBox(f: WallFrame, u0: number, u1: number, t0: number, t1: number, z0: number, z1: number): CutFace[] {
  const al = f.along, ac = f.across;
  const faces = [
    cutFace(at(f, u1, t0, z0), at(f, u1, t1, z0), at(f, u1, t0, z1), al, 'open'),
    cutFace(at(f, u0, t0, z0), at(f, u0, t1, z0), at(f, u0, t0, z1), al.clone().negate(), 'open'),
    cutFace(at(f, u0, t1, z0), at(f, u1, t1, z0), at(f, u0, t1, z1), ac, 'open'),
    cutFace(at(f, u0, t0, z0), at(f, u1, t0, z0), at(f, u0, t0, z1), ac.clone().negate(), 'open'),
    cutFace(at(f, u0, t0, z1), at(f, u1, t0, z1), at(f, u0, t1, z1), Z, 'open'),
    cutFace(at(f, u0, t0, z0), at(f, u1, t0, z0), at(f, u0, t1, z0), Z.clone().negate(), 'open'),
  ];
  return faces.filter((x): x is CutFace => !!x);
}

// --- The masonry grid -------------------------------------------------------------------------------------------

/** A course of the wall: its bottom and top (mortar lines) and its head joints along the wall. */
export interface Course { z0: number; z1: number; joints: number[]; index: number }

/**
 * The courses of a masonry wall, from the face's texture: mortar lines where the texture's v is a whole number of
 * courses past its first line, head joints where u is a whole number of blocks past the course's first joint (every
 * other course set over by `offset`). A texture turned on the face falls back to the profile's grid at the usual scale.
 */
export function masonryCourses(f: WallFrame, profile: MaterialProfile, tex?: FaceTexture): Course[] {
  const coursePx = profile.course ?? 64, blockPx = profile.block ?? coursePx * 2, offsetPx = profile.offset ?? blockPx / 2;
  const w = profile.w ?? tex?.w ?? 512, h = profile.h ?? tex?.h ?? 512;
  void w; void h;
  const out: Course[] = [];
  const v = tex?.v, u = tex?.u;
  const vz = v ? v.axis.z / (v.scale || 0.25) : 0;
  const ua = u ? u.axis.dot(f.along) / (u.scale || 0.25) : 0;
  if (v && u && Math.abs(v.axis.z) > 0.9 && Math.abs(u.axis.dot(f.along)) > 0.9) {
    // v(z) = vz * z + vc on the front face; mortar where v = vphase + k * course
    const vc = (v.axis.dot(f.across) * f.t1) / (v.scale || 0.25) + v.shift;
    const zOf = (vt: number) => (vt - vc) / vz;
    const vAt = (z: number) => vz * z + vc;
    const ks = [vAt(f.z0), vAt(f.z1)].map((x) => (x - (profile.vphase ?? 0)) / coursePx);
    for (let k = Math.floor(Math.min(...ks)) - 1; k <= Math.ceil(Math.max(...ks)) + 1; k++) {
      const za = zOf((profile.vphase ?? 0) + k * coursePx), zb = zOf((profile.vphase ?? 0) + (k + 1) * coursePx);
      const z0 = Math.min(za, zb), z1 = Math.max(za, zb);
      if (z1 <= f.z0 || z0 >= f.z1) continue;
      // u(u_frame) = ua * uf + uc; joints where u = uphase + parity * offset + j * block
      const uc = (u.axis.dot(f.across) * f.t1 + u.axis.z * ((z0 + z1) / 2)) / (u.scale || 0.25) + u.shift;
      const first = (profile.uphase ?? 0) + (((k % 2) + 2) % 2) * offsetPx;
      const ends = [ua * f.u0 + uc, ua * f.u1 + uc].map((x) => (x - first) / blockPx);
      const joints: number[] = [];
      for (let j = Math.ceil(Math.min(...ends)); j <= Math.floor(Math.max(...ends)); j++) joints.push((first + j * blockPx - uc) / ua);
      out.push({ z0, z1, joints: joints.sort((a, b) => a - b), index: k });
    }
  } else {
    const cw = coursePx * 0.25, bw = blockPx * 0.25, ow = offsetPx * 0.25;
    for (let k = 0, z = f.z1; z > f.z0; k++, z -= cw) {
      const joints: number[] = [];
      for (let x = f.u0 + (k % 2) * ow; x < f.u1; x += bw) if (x > f.u0) joints.push(x);
      out.push({ z0: Math.max(f.z0, z - cw), z1: z, joints, index: k });
    }
  }
  return out.sort((a, b) => b.z1 - a.z1); // top course first
}

// --- Masonry presets -------------------------------------------------------------------------------------------

/** Columns between `bounds` along the wall, each cut flat at its top height (null: as it was). Seams hidden where covered. */
function flatColumns(base: Piece, f: WallFrame, bounds: number[], tops: (number | null)[]): Piece[] | null {
  const cuts = bounds.slice(1, -1);
  const segs = segments(base, f, cuts);
  const heights: number[] = [];
  for (let i = 0; i < segs.length; i++) {
    const top = tops[i];
    if (top !== null && top < f.z1 - 1) {
      const a = bounds[i], b = bounds[i + 1];
      const face = cutFace(at(f, a, f.t1, top), at(f, b, f.t1, top), at(f, a, f.t0, top), Z, 'open');
      if (face) segs[i].push(face);
      heights.push(top);
    } else heights.push(f.z1);
  }
  segs.forEach((seg, i) => seg.forEach((face, j) => {
    if (face.role !== 'inner') return;
    const low = face.plane.normal.dot(f.along) < 0;
    const other = heights[low ? i - 1 : i + 1] ?? f.z1;
    if (other < heights[i] - 0.5) seg[j] = { ...face, role: 'open' };
  }));
  const out: Piece[] = [];
  for (const seg of segs) {
    const ok = checkPiece(seg);
    if (!ok) return null;
    out.push(ok);
  }
  return out;
}

/** Whole-unit joint positions in a course, inside the wall. */
const jointsIn = (c: Course, f: WallFrame) => c.joints.map(Math.round).filter((u) => u > f.u0 + 4 && u < f.u1 - 4);

/** Masonry rubble: a block lying at the foot of the wall, a little turned. */
function fallenBlock(f: WallFrame, u: number, t: number, ground: number, blockLen: number, courseH: number, thick: number, yaw: number, tilt: number): Piece | null {
  const size = Math.max(8, Math.min(blockLen, 48));
  const chunk = rubbleChunk(at(f, u, t, ground - 1), size, Math.atan2(f.along.y, f.along.x) + yaw, tilt);
  void courseH; void thick;
  return chunk;
}

/**
 * Stepped collapse: the top falls away in steps, one or two courses per step, each step a block (or two) long and
 * ending at a head joint of its course; from one end, or dipping in the middle.
 */
function stepped(base: Piece, f: WallFrame, o: BreakOptions, courses: Course[], profile: MaterialProfile): BreakResult {
  const r = (...k: number[]) => hash01(o.seed, 51, ...k);
  const ground = f.ground ?? f.z0;
  const usable = courses.filter((c) => c.z0 >= ground + 12);
  if (usable.length < 2) return { pieces: [base], rubble: [], note: 'Too low to step' };
  const maxDrop = clamp(Math.round(usable.length * clamp(0.25 + 0.3 * o.amount, 0.2, 0.9)), 1, usable.length - 1);
  const mode = r(1) < 0.65 ? (r(2) < 0.5 ? 'low' : 'high') : 'dip';
  /** Steps from the broken end inwards: [u where the step ends, courses dropped]. */
  const staircase = (from: number, dir: 1 | -1, drop: number): [number, number][] => {
    const steps: [number, number][] = [];
    let u = from, d = drop, i = 0;
    while (d > 0 && i < 40) {
      const course = usable[Math.min(d, usable.length - 1)];
      const js = jointsIn(course, f).filter((x) => (dir > 0 ? x > u + 8 : x < u - 8));
      if (!js.length) break;
      const take = r(3, i, dir) < 0.3 ? 2 : 1;
      u = dir > 0 ? js[Math.min(take - 1, js.length - 1)] : js[Math.max(0, js.length - take)];
      steps.push([u, d]);
      d -= r(4, i, dir) < 0.25 ? 2 : r(4, i, dir) > 0.9 ? 0 : 1;
      i++;
    }
    return steps;
  };
  // drop (courses) along the wall, as (u0, u1, drop) spans
  const spans: [number, number, number][] = [];
  if (mode === 'low' || mode === 'high') {
    const dir = mode === 'low' ? 1 : -1;
    let prev = mode === 'low' ? f.u0 : f.u1;
    for (const [u, d] of staircase(prev, dir, maxDrop)) {
      spans.push(dir > 0 ? [prev, u, d] : [u, prev, d]);
      prev = u;
    }
  } else {
    const len = f.u1 - f.u0;
    const centre = jointsIn(usable[maxDrop], f).filter((u) => u > f.u0 + len * 0.3 && u < f.u1 - len * 0.3);
    if (!centre.length) return { pieces: [base], rubble: [], note: 'Too short to step' };
    const c = centre[Math.floor(r(5) * centre.length)];
    let prev = c;
    for (const [u, d] of staircase(c, 1, maxDrop)) { spans.push([prev, u, d]); prev = u; }
    prev = c;
    for (const [u, d] of staircase(c, -1, maxDrop)) { spans.push([u, prev, d]); prev = u; }
  }
  // gaps in the top course beyond the collapse
  const top = usable[0];
  const tooth = jointsIn(top, f);
  for (let i = 0; i + 1 < tooth.length; i++) {
    const a = tooth[i], b = tooth[i + 1];
    if (spans.some(([x, y]) => a < y && b > x)) continue;
    if (r(6, i) < 0.12 * o.amount) spans.push([a, b, r(7, i) < 0.25 ? 2 : 1]);
  }
  if (!spans.length) return { pieces: [base], rubble: [], note: 'No joints to step along' };
  spans.sort((a, b) => a[0] - b[0]);
  const bounds = [f.u0];
  const tops: (number | null)[] = [];
  let cursor = f.u0;
  for (const [a, b, d] of spans) {
    if (a > cursor + 0.5) { bounds.push(a); tops.push(null); }
    bounds.push(b);
    tops.push(Math.round(usable[Math.min(d, usable.length - 1)].z1));
    cursor = b;
  }
  if (cursor < f.u1 - 0.5) { bounds.push(f.u1); tops.push(null); }
  bounds[bounds.length - 1] = f.u1;
  const pieces = flatColumns(base, f, bounds.map(Math.round), tops);
  if (!pieces) return { pieces: [base], rubble: [], note: 'A step came out too thin: left as it was' };
  // a few of the fallen blocks at the foot, on both sides
  const rubble: Piece[] = [];
  const blockLen = ((profile.block ?? 128) * 0.25), courseH = (profile.course ?? 64) * 0.25;
  const n = Math.round(spans.length * 0.8 * o.amount);
  for (let i = 0; i < n; i++) {
    const [a, b] = spans[Math.floor(r(8, i) * spans.length)];
    const front = r(9, i) < 0.5;
    const t = front ? f.t1 + 6 + r(10, i) * 20 : f.t0 - 6 - r(10, i) * 20;
    const p = fallenBlock(f, a + r(11, i) * (b - a), t, ground, blockLen, courseH, f.t1 - f.t0, (r(12, i) - 0.5) * 0.8, (r(13, i) - 0.5) * 0.3);
    if (p) rubble.push(p);
  }
  return { pieces, rubble };
}

/** Fallen blocks: single blocks (sometimes two courses) gone from the top, lying at the foot. */
function fallen(base: Piece, f: WallFrame, o: BreakOptions, courses: Course[], profile: MaterialProfile): BreakResult {
  const r = (...k: number[]) => hash01(o.seed, 61, ...k);
  const ground = f.ground ?? f.z0;
  const usable = courses.filter((c) => c.z0 >= ground + 12);
  if (usable.length < 2) return { pieces: [base], rubble: [], note: 'Too low' };
  const top = usable[0], second = usable[1];
  const tooth = [f.u0, ...jointsIn(top, f), f.u1].map(Math.round);
  const bounds = [tooth[0]], tops: (number | null)[] = [];
  const gone: [number, number][] = [];
  for (let i = 0; i + 1 < tooth.length; i++) {
    const a = tooth[i], b = tooth[i + 1];
    const out = r(1, i) < clamp(0.18 * o.amount + 0.05, 0.05, 0.6);
    if (out) {
      // a block of the course below goes too, now and then (where its joints allow)
      const deeper = r(2, i) < 0.3 * o.amount;
      const under = deeper ? jointsIn(second, f).filter((u) => u > a && u < b) : [];
      if (deeper && under.length) {
        const cut = Math.round(under[0]);
        bounds.push(cut, b); tops.push(Math.round(second.z0), Math.round(top.z0));
      } else { bounds.push(b); tops.push(Math.round(top.z0)); }
      gone.push([a, b]);
    } else { bounds.push(b); tops.push(null); }
  }
  // merge neighbouring columns of the same height
  const mb = [bounds[0]], mt: (number | null)[] = [];
  for (let i = 0; i < tops.length; i++) {
    if (mt.length && mt[mt.length - 1] === tops[i]) mb[mb.length - 1] = bounds[i + 1];
    else { mt.push(tops[i]); mb.push(bounds[i + 1]); }
  }
  if (!gone.length) return { pieces: [base], rubble: [], note: 'No block fell at this amount' };
  const pieces = flatColumns(base, f, mb, mt);
  if (!pieces) return { pieces: [base], rubble: [], note: 'A block came out too thin: left as it was' };
  const blockLen = (profile.block ?? 128) * 0.25, courseH = (profile.course ?? 64) * 0.25;
  const rubble: Piece[] = [];
  gone.forEach(([a, b], i) => {
    const front = r(3, i) < 0.5;
    const t = front ? f.t1 + 4 + r(4, i) * 24 : f.t0 - 4 - r(4, i) * 24;
    const p = fallenBlock(f, (a + b) / 2 + (r(5, i) - 0.5) * 16, t, ground, blockLen, courseH, f.t1 - f.t0, (r(6, i) - 0.5) * 1.2, (r(7, i) - 0.5) * 0.4);
    if (p) rubble.push(p);
  });
  return { pieces, rubble };
}

/** Missing blocks: single blocks knocked out of the face, right through or only their front half. */
function missing(base: Piece, f: WallFrame, o: BreakOptions, courses: Course[]): BreakResult {
  const r = (...k: number[]) => hash01(o.seed, 71, ...k);
  const ground = f.ground ?? f.z0;
  const usable = courses.filter((c) => c.z0 >= ground + 8 && c.z1 <= f.z1 - 1);
  const cands: { c: Course; a: number; b: number }[] = [];
  for (const c of usable) {
    const js = [f.u0, ...jointsIn(c, f), f.u1];
    for (let i = 0; i + 1 < js.length; i++) if (js[i] > f.u0 && js[i + 1] < f.u1) cands.push({ c, a: js[i], b: js[i + 1] });
  }
  if (!cands.length) return { pieces: [base], rubble: [], note: 'No whole blocks to take out' };
  const want = clamp(Math.round(cands.length * 0.05 * o.amount + o.amount), 1, 12);
  const chosen = cands.map((x, i) => ({ x, k: r(1, i) })).sort((a, b) => a.k - b.k).map((x) => x.x);
  const thick = f.t1 - f.t0;
  let pieces: Piece[] = [base];
  const taken: { c: Course; a: number; b: number }[] = [];
  for (const cand of chosen) {
    if (taken.length >= want) break;
    // not next to another missing block (keeps the pieces few and the wall standing)
    if (taken.some((t) => Math.abs(t.c.index - cand.c.index) <= 1 && cand.a < t.b + 4 && cand.b > t.a - 4)) continue;
    const through = r(2, taken.length) < 0.5 || thick < MIN_THICK * 2 + 8;
    const back = through ? f.t0 - 8 : Math.round(f.t1 - Math.max(6, Math.round(thick / 2)));
    // a block that would leave a sliver is left in
    const next = subtractAll(pieces, [frameBox(f, Math.round(cand.a), Math.round(cand.b), back, f.t1 + 8, Math.round(cand.c.z0), Math.round(cand.c.z1))]);
    if (!next) continue;
    pieces = next;
    taken.push(cand);
  }
  if (!taken.length) return { pieces: [base], rubble: [], note: 'No block comes out without a sliver' };
  return { pieces, rubble: [] };
}

/** Masonry breach: a hole (or a gap from the top) whose sides step along the courses, its ends on head joints. */
function masonryBreach(base: Piece, f: WallFrame, o: BreakOptions, courses: Course[], profile: MaterialProfile): BreakResult {
  const r = (...k: number[]) => hash01(o.seed, 81, ...k);
  const ground = f.ground ?? f.z0;
  const tall = f.z1 - ground, len = f.u1 - f.u0;
  const gap = r(1) < 0.4;
  const R = Math.min(len * 0.3, tall * (0.22 + 0.14 * clamp(o.amount, 0.25, 2)));
  if (R < 16) return { pieces: [base], rubble: [], note: 'Too small for a breach' };
  const cu = f.u0 + len * (0.3 + r(2) * 0.4);
  const cz = gap ? f.z1 : ground + tall * (0.4 + r(3) * 0.2);
  const ry = gap ? R * 1.4 : R;
  const cutters: CutFace[][] = [];
  const spans: [number, number][] = [];
  for (const c of courses) {
    const mid = (c.z0 + c.z1) / 2;
    const dz = (mid - cz) / ry;
    if (Math.abs(dz) >= 1 || c.z0 < ground + 4) continue;
    const half = R * Math.sqrt(1 - dz * dz) * (0.8 + r(4, c.index) * 0.4);
    const js = [f.u0, ...jointsIn(c, f), f.u1];
    // the joints nearest the wanted ends, the opening at least a block wide
    const a = js.reduce((best, x) => (Math.abs(x - (cu - half)) < Math.abs(best - (cu - half)) ? x : best), js[0]);
    const b = js.reduce((best, x) => (Math.abs(x - (cu + half)) < Math.abs(best - (cu + half)) ? x : best), js[js.length - 1]);
    if (b - a < 8) continue;
    const z1 = gap && c === courses[0] ? f.z1 + 8 : c.z1;
    cutters.push(frameBox(f, Math.round(a), Math.round(b), f.t0 - 8, f.t1 + 8, Math.round(c.z0), Math.round(z1)));
    spans.push([a, b]);
  }
  if (!cutters.length) return { pieces: [base], rubble: [], note: 'No courses to break through here' };
  const pieces = subtractAll([base], cutters);
  if (!pieces) return { pieces: [base], rubble: [], note: 'A piece came out too thin: left as it was' };
  const rubble: Piece[] = [];
  const blockLen = (profile.block ?? 128) * 0.25, courseH = (profile.course ?? 64) * 0.25;
  const n = Math.round(cutters.length * 0.9 * clamp(o.amount, 0.5, 2));
  const lo = Math.min(...spans.map((s) => s[0])), hi = Math.max(...spans.map((s) => s[1]));
  for (let i = 0; i < n; i++) {
    const front = i % 2 === 0;
    const t = front ? f.t1 + 6 + r(5, i) * 24 : f.t0 - 6 - r(5, i) * 24;
    const p = fallenBlock(f, lo + r(6, i) * (hi - lo), t, ground, blockLen, courseH, f.t1 - f.t0, (r(7, i) - 0.5) * 1.4, (r(8, i) - 0.5) * 0.5);
    if (p) rubble.push(p);
  }
  return { pieces, rubble };
}

// --- Concrete and wood ----------------------------------------------------------------------------------------

/** Spalling: shallow jagged pits in the face (the wall stays whole behind them). */
function spalled(base: Piece, f: WallFrame, o: BreakOptions): BreakResult {
  const r = (...k: number[]) => hash01(o.seed, 91, ...k);
  const ground = f.ground ?? f.z0;
  const thick = f.t1 - f.t0, len = f.u1 - f.u0, tall = f.z1 - ground;
  const maxDepth = thick - MIN_THICK - 2;
  if (maxDepth < 2 || tall < 32) return { pieces: [base], rubble: [], note: 'Too thin to spall' };
  const n = clamp(Math.round((len / 256) * o.amount), 1, 6);
  let pieces: Piece[] = [base];
  const placed: [number, number, number][] = [];
  // one pit at a time; a pit that would leave a sliver is tried somewhere else
  for (let i = 0, tries = 0; placed.length < n && tries < n * 6; tries++, i++) {
    const R = 10 + r(1, i) * 18 * clamp(o.amount, 0.5, 2);
    const margin = R * 1.2 + 12;
    if (len < margin * 2 || tall < margin * 2) continue;
    const cu = f.u0 + margin + r(2, i) * (len - 2 * margin);
    const cz = ground + margin + r(3, i) * (tall - 2 * margin);
    if (placed.some(([u, z, rr]) => Math.hypot(u - cu, z - cz) < (rr + R) * 1.3 + 12)) continue;
    const depth = Math.round(Math.min(maxDepth, 2 + r(4, i) * 4 * clamp(o.amount, 0.5, 2)));
    const pts: [number, number][] = [];
    const k = 6 + Math.floor(r(5, i) * 3);
    for (let j = 0; j < k; j++) {
      const ang = ((j + (r(6, i, j) - 0.5) * 0.5) / k) * Math.PI * 2, rad = R * (0.65 + r(7, i, j) * 0.45);
      pts.push([Math.round(cu + Math.cos(ang) * rad), Math.round(cz + Math.sin(ang) * rad)]);
    }
    const poly = hull2(pts);
    if (poly.length < 3) continue;
    const faces: CutFace[] = [];
    for (let j = 0; j < poly.length; j++) {
      const [ua, za] = poly[j], [ub, zb] = poly[(j + 1) % poly.length];
      const ex = ub - ua, ez = zb - za, el = Math.hypot(ex, ez) || 1;
      const nu = ez / el, nz = -ex / el;
      // the pit's sides lean outwards: narrower at its bottom
      const lean = 0.6 * depth;
      const out = new Vector3().addScaledVector(f.along, nu).addScaledVector(Z, nz);
      const face = cutFace(at(f, ua, f.t1 + 8, za), at(f, ub, f.t1 + 8, zb), at(f, ua - nu * lean, f.t1 - depth, za - nz * lean), out, 'open');
      if (face) faces.push(face);
    }
    const bottom = cutFace(at(f, cu, f.t1 - depth, cz), at(f, cu + 8, f.t1 - depth, cz), at(f, cu, f.t1 - depth, cz + 8), f.across.clone().negate(), 'open');
    if (bottom) faces.push(bottom);
    const next = subtractAll(pieces, [faces]);
    if (!next) continue;
    pieces = next;
    placed.push([cu, cz, R]);
  }
  if (!placed.length) return { pieces: [base], rubble: [], note: 'No pit fits this wall without slivers' };
  return { pieces, rubble: [] };
}

/** Broken planks: planks across the wall, some snapped off at a splintered point, a few gone. */
function planks(base: Piece, f: WallFrame, o: BreakOptions): BreakResult {
  const r = (...k: number[]) => hash01(o.seed, 101, ...k);
  const ground = f.ground ?? f.z0;
  const len = f.u1 - f.u0, tall = f.z1 - ground;
  const plank = 16;
  const n = Math.max(1, Math.round(len / plank));
  const bounds: number[] = [];
  for (let i = 0; i <= n; i++) bounds.push(Math.round(f.u0 + (len * i) / n));
  const segs = segments(base, f, bounds.slice(1, -1));
  const pieces: Piece[] = [];
  const broken = clamp(0.2 + 0.25 * o.amount, 0.1, 0.85);
  segs.forEach((seg, i) => {
    const a = bounds[i], b = bounds[i + 1];
    const x = r(1, i);
    if (x < broken * 0.15) return; // gone
    let piece: Piece = seg.map((face) => (face.role === 'inner' ? { ...face, role: 'open' as FaceRole } : face));
    if (x < broken) {
      const h = Math.round(ground + 16 + r(2, i) * (tall - 24));
      const peak = Math.round(a + (0.2 + r(3, i) * 0.6) * (b - a));
      const ph = Math.min(f.z1 - 1, h + 6 + Math.round(r(4, i) * 14));
      // two sloping planes meeting at the splinter's point
      const left = cutFace(at(f, a, f.t1, h), at(f, peak, f.t1, ph), at(f, a, f.t0, h), Z.clone().addScaledVector(f.along, -0.5), 'open');
      const right = cutFace(at(f, peak, f.t1, ph), at(f, b, f.t1, h + Math.round((r(5, i) - 0.5) * 8)), at(f, peak, f.t0, ph), Z.clone().addScaledVector(f.along, 0.5), 'open');
      if (left && right) piece = [...piece, left, right];
    }
    const ok = checkPiece(piece);
    if (ok) pieces.push(ok);
  });
  if (!pieces.length) return { pieces: [base], rubble: [], note: 'Nothing left of the planks' };
  return { pieces, rubble: [] };
}

// --- Breaking ---------------------------------------------------------------------------------------------------

/**
 * Breaks a brush (its own sides as a piece) with a preset. `tex` is the texture of its widest upright face, which
 * places masonry breaks on its joints. Pieces replace the brush; rubble is extra. A preset that can't do anything safe
 * leaves the brush as it was and says why.
 */
export function breakBrush(base: Piece, preset: BreakPresetId, o: BreakOptions, ground?: number, tex?: FaceTexture): BreakResult {
  const f = wallFrame(base);
  if (!f) return { pieces: [base], rubble: [], note: 'No upright face to break' };
  if (ground !== undefined) f.ground = Math.max(f.z0, Math.min(f.z1 - 16, ground));
  const profile = materialProfile(tex?.material ?? '');
  const courses = () => masonryCourses(f, profile.style === 'masonry' ? profile : { ...profile, course: 64, block: 128, offset: 64 }, tex);
  let r: BreakResult;
  switch (preset) {
    case 'chipped': r = chipped(base, f, o); break;
    case 'crumbled': r = crumbled(base, f, o); break;
    case 'breach': r = breach(base, f, o); break;
    case 'spalled': r = spalled(base, f, o); break;
    case 'stepped': r = stepped(base, f, o, courses(), profile); break;
    case 'fallen': r = fallen(base, f, o, courses(), profile); break;
    case 'missing': r = missing(base, f, o, courses()); break;
    case 'masonryBreach': r = masonryBreach(base, f, o, courses(), profile); break;
    case 'planks': r = planks(base, f, o); break;
  }
  const pieces = r.pieces.map((p) => checkPiece(p)).filter((p): p is Piece => !!p);
  if (pieces.length !== r.pieces.length) return { pieces: [base], rubble: [], note: 'A piece came out too thin: left as it was' };
  return { ...r, pieces };
}

export { crossCut };
