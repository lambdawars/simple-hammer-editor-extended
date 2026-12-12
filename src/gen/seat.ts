/**
 * Seating props on the ground, and nudging them out of line. Pure: models are given as their vertices, the ground as a
 * function. A prop is seated by its base (the lowest part of the model as it stands), not by its middle, so on a slope
 * no edge of it is left in the air.
 */
import { Euler, Matrix4, Vector3 } from 'three';

/** `upright` keeps standing and sinks until its base is in the ground; `tilt` lies along the slope. */
export type SeatKind = 'upright' | 'tilt';

/** What grows or is planted in the ground stands upright on a slope; everything else lies on it. */
const UPRIGHT = /tree|stump|trunk|bush|shrub|hedge|oak|pine|palm|poplar|post|pole|lamp|light|sign|fence|hydrant|meter|statue|fountain|antenna|chimney|pillar|column|vending|locker|payphone/i;
export const seatKind = (model: string): SeatKind => (UPRIGHT.test(model.slice(model.lastIndexOf('/') + 1)) ? 'upright' : 'tilt');

export interface Angles { pitch: number; yaw: number; roll: number }

const DEG = Math.PI / 180;
/** Source angles (pitch, yaw, roll) as a rotation: roll about x, then pitch about y, then yaw about z. */
export const rotationOf = (a: Angles): Matrix4 => new Matrix4().makeRotationFromEuler(new Euler(a.roll * DEG, a.pitch * DEG, a.yaw * DEG, 'ZYX'));

/** The model's vertices turned as it stands, relative to its origin. */
const turned = (verts: Vector3[], a: Angles): Vector3[] => { const m = rotationOf(a); return verts.map((v) => v.clone().applyMatrix4(m)); };

/**
 * The points a prop stands on: its lowest vertices (within a band above the lowest one), one per patch of ground, so a
 * dense model is not measured at thousands of places. Also the prop's height as it stands.
 */
export function basePoints(verts: Vector3[], a: Angles): { points: Vector3[]; height: number } {
  const t = turned(verts, a);
  let lo = Infinity, hi = -Infinity, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const v of t) {
    lo = Math.min(lo, v.z); hi = Math.max(hi, v.z);
    x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
  }
  const height = hi - lo, band = lo + Math.max(3, Math.min(12, height * 0.12));
  const cell = Math.max(4, Math.max(x1 - x0, y1 - y0) / 7);
  const cells = new Map<string, Vector3>();
  for (const v of t) {
    if (v.z > band) continue;
    const k = `${Math.floor((v.x - x0) / cell)},${Math.floor((v.y - y0) / cell)}`;
    const have = cells.get(k);
    if (!have || v.z < have.z) cells.set(k, v);
  }
  return { points: [...cells.values()], height };
}

export type Ground = (x: number, y: number) => number | null;

export interface Seated {
  z: number;
  pitch: number;
  roll: number;
}

/** Furthest a prop is tilted to a slope, and the tilt it may already have and still count as lying level. */
const MAX_TILT = 40, LEVEL = 8;

interface Measure { gaps: number[]; drops: number[]; height: number }

/** For each base point: how far it is above the ground (`gaps`), and the origin height that would put it on it (`drops`). */
function measure(verts: Vector3[], origin: Vector3, a: Angles, ground: Ground): Measure {
  const { points, height } = basePoints(verts, a);
  const gaps: number[] = [], drops: number[] = [];
  const centre = ground(origin.x, origin.y);
  for (const p of points) {
    const g = ground(origin.x + p.x, origin.y + p.y);
    // (A point out over a ledge does not drag the prop down after it.)
    if (g === null || (centre !== null && centre - g > 96)) continue;
    gaps.push(origin.z + p.z - g);
    drops.push(g - p.z);
  }
  return { gaps, drops, height };
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/** The slope under a footprint: the plane that best fits the ground at its base points, as an upward normal. */
function slopeUnder(verts: Vector3[], origin: Vector3, a: Angles, ground: Ground): Vector3 | null {
  const { points } = basePoints(verts, { ...a, pitch: 0, roll: 0 });
  const xs: [number, number, number][] = [];
  for (const p of points) { const g = ground(origin.x + p.x, origin.y + p.y); if (g !== null) xs.push([p.x, p.y, g]); }
  if (xs.length < 3) return null;
  const n = xs.length, mx = xs.reduce((s, q) => s + q[0], 0) / n, my = xs.reduce((s, q) => s + q[1], 0) / n, mz = xs.reduce((s, q) => s + q[2], 0) / n;
  let xx = 0, yy = 0, xy = 0, xz = 0, yz = 0;
  for (const [x, y, z] of xs) { const dx = x - mx, dy = y - my, dz = z - mz; xx += dx * dx; yy += dy * dy; xy += dx * dy; xz += dx * dz; yz += dy * dz; }
  const det = xx * yy - xy * xy;
  if (Math.abs(det) < 1e-6) return null;
  const sx = (xz * yy - yz * xy) / det, sy = (yz * xx - xz * xy) / det;
  return new Vector3(-sx, -sy, 1).normalize();
}

/** The pitch and roll that turn a model's up to `up`, keeping its yaw. */
export function tiltTo(up: Vector3, yaw: number): { pitch: number; roll: number } {
  const c = Math.cos(yaw * DEG), s = Math.sin(yaw * DEG);
  const x = up.x * c + up.y * s, y = -up.x * s + up.y * c;
  return { pitch: Math.atan2(x, up.z) / DEG, roll: Math.asin(Math.max(-1, Math.min(1, -y))) / DEG };
}

/**
 * Where a prop should be to sit on the ground: its height, and for one that lies on slopes its pitch and roll. A prop
 * already tipped or leaning (more than a few degrees) keeps its angles and only moves up or down. `sink` pushes it that
 * much further in. Null when there is no ground under it.
 */
export function seat(verts: Vector3[], origin: Vector3, a: Angles, kind: SeatKind, ground: Ground, sink = 0): Seated | null {
  let angles = a;
  if (kind === 'tilt' && Math.abs(a.pitch) <= LEVEL && Math.abs(a.roll) <= LEVEL) {
    const up = slopeUnder(verts, origin, a, ground);
    // (Too steep to lie on: it stays as it is and is bedded in instead.)
    if (up && up.z > Math.cos(MAX_TILT * DEG)) angles = { ...a, ...tiltTo(up, a.yaw) };
  }
  const m = measure(verts, origin, angles, ground);
  if (!m.drops.length) return null;
  // The lowest of the heights leaves nothing in the air; a single hole under one corner may not swallow the prop.
  const bury = kind === 'upright' ? Math.max(12, m.height * 0.35) : Math.max(6, m.height * 0.2);
  const z = Math.max(Math.min(...m.drops), median(m.drops) - bury) - sink;
  return { z, pitch: angles.pitch, roll: angles.roll };
}

/** What is wrong with where a prop stands: part of its base in the air (by how much), sunk too far, or nothing. */
export function seatFault(verts: Vector3[], origin: Vector3, a: Angles, ground: Ground): { kind: 'floating' | 'buried'; by: number } | null {
  const m = measure(verts, origin, a, ground);
  if (!m.gaps.length) return null;
  const high = Math.max(...m.gaps);
  if (high > 2.5) return { kind: 'floating', by: Math.round(high) };
  const deep = -median(m.gaps);
  if (deep > Math.max(10, m.height * 0.4)) return { kind: 'buried', by: Math.round(deep) };
  return null;
}

// --- Nudging ----------------------------------------------------------------------------------------------------

/** How much a nudge may change each thing (0: not at all). */
export interface NudgeAmounts { turn: number; move: number; tilt: number; sink: number; skin: boolean }

export interface Nudge { dx: number; dy: number; dyaw: number; dpitch: number; droll: number; sink: number }

/** One random nudge within the amounts; `reach` (0–1) scales the movement, for a second try in a tight spot. */
export function nudge(o: NudgeAmounts, rng: () => number, reach = 1): Nudge {
  const either = (r: number) => (rng() * 2 - 1) * r;
  const d = Math.sqrt(rng()) * o.move * reach, dir = rng() * Math.PI * 2;
  return { dx: Math.cos(dir) * d, dy: Math.sin(dir) * d, dyaw: either(o.turn), dpitch: either(o.tilt), droll: either(o.tilt), sink: rng() * o.sink };
}
