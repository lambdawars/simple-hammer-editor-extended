/**
 * The out of bounds border of a layout: ground that belongs to the map but not to the playable area. It is made as one
 * area of 'outside' cells, so every tool that works on areas (draw, brush, erase, move) works on it too, and it can be
 * generated: a ragged rim whose shape is warped by noise, so that it reads as land and not as a frame.
 */
import { Mask, type Pt } from '../gen/polygon.ts';
import { CELL, across, hash, newArea, noise, placePoints, tidy, type BorderSpec, type Layout, type Shape } from './model.ts';

export const SHAPES: [Shape, string, string][] = [
  ['natural', 'Natural', 'A ragged rim all round, deeper in some places than others'],
  ['oval', 'Oval', 'A rounded play area with the corners cut off'],
  ['valley', 'Valley', 'Long and narrow: high ground on two opposite sides'],
  ['corners', 'Corners', 'The corners cut away, the middle of each side left open'],
];

export const defaultBorder = (): BorderSpec => ({ shape: 'natural', depth: 0.3, rough: 0.6, beyond: 'woods', seed: 1 });

/** Fractal noise 0 to 1: broad bays and headlands with smaller wobbles on them. */
const fbm = (x: number, y: number, seed: number) => noise(x / 2600, y / 2600, seed) * 0.55 + noise(x / 1100, y / 1100, seed + 7) * 0.3 + noise(x / 450, y / 450, seed + 13) * 0.15;

/** Whether the cell at a place (x, y; the sheet is size across) is out of bounds, for a shape. */
function outsideCell(spec: BorderSpec, size: number, x: number, y: number, depth: number): boolean {
  const half = size / 2, u = x / half, v = y / half;
  const warp = (fbm(x, y, spec.seed) - 0.5) * 2, wobble = 1 + spec.rough * 1.7 * warp;
  switch (spec.shape) {
    case 'oval': return 1 - Math.hypot(u, v) < depth * 1.1 * wobble - 0.08;
    case 'valley': {
      // The valley runs one way over the sheet, turned by the seed in steps.
      const a = Math.floor(hash(spec.seed, 5) * 6) * (Math.PI / 6), across_ = -u * Math.sin(a) + v * Math.cos(a), along = u * Math.cos(a) + v * Math.sin(a);
      return 1 - Math.abs(across_) < depth * 2.2 * wobble || 1 - Math.abs(along) < depth * 0.5 * wobble || 1 - Math.max(Math.abs(u), Math.abs(v)) < depth * 0.3;
    }
    case 'corners': return 2 - (Math.abs(u) + Math.abs(v)) < depth * 3 * wobble - 0.1;
    default: return 1 - Math.max(Math.abs(u), Math.abs(v)) < depth * wobble;
  }
}

/** The cells that are out of bounds for a spec. Some play area always remains, in one piece. */
export function borderCells(l: Layout, spec: BorderSpec): Uint8Array {
  const n = across(l), half = l.size / 2;
  for (let depth = spec.depth; ; depth *= 0.85) {
    const out = new Uint8Array(n * n);
    for (let k = 0; k < n * n; k++) out[k] = outsideCell(spec, l.size, -half + ((k % n) + 0.5) * CELL, -half + (((k / n) | 0) + 0.5) * CELL, depth) ? 1 : 0;
    // Only the biggest piece of play area stays play area: islands of it are out of bounds too.
    const play = new Mask(0, 0, 1, n, n);
    for (let k = 0; k < n * n; k++) play.cells[k] = out[k] ? 0 : 1;
    play.keepLargest();
    let share = 0;
    for (let k = 0; k < n * n; k++) { out[k] = play.cells[k] ? 0 : 1; share += play.cells[k]; }
    if (share >= n * n * 0.4 || depth < 0.02) return out;
  }
}

/** Takes the border away: its cells go back to bare paper. */
export function clearBorder(l: Layout): void {
  const ids = new Set(l.areas.filter((a) => a.fill === 'outside').map((a) => a.id));
  if (!ids.size) return;
  l.cells = l.cells.map((c) => (ids.has(c) ? 0 : c));
  l.areas = l.areas.filter((a) => !ids.has(a.id));
  delete l.border;
}

/** Makes the border from a spec, laid over whatever the sheet held there. */
export function makeBorder(l: Layout, spec: BorderSpec): void {
  clearBorder(l);
  const out = borderCells(l, spec);
  if (!out.some((v) => v)) return;
  const a = newArea(l, 'outside', 0, 0, spec.seed);
  a.beyond = spec.beyond;
  for (let k = 0; k < out.length; k++) if (out[k]) l.cells[k] = a.id;
  l.border = { ...spec };
  tidy(l);
  placePoints(l);
}

/** The cells that are out of bounds, as flags. */
export function outsideCells(l: Layout): Uint8Array {
  const ids = new Set(l.areas.filter((a) => a.fill === 'outside').map((a) => a.id)), out = new Uint8Array(l.cells.length);
  l.cells.forEach((c, k) => { out[k] = ids.has(c) ? 1 : 0; });
  return out;
}

/** The outline of the playable area (the biggest piece of ground that is not out of bounds), or null when all of it is. */
export function playOutline(l: Layout): Pt[] | null {
  const n = across(l), out = outsideCells(l);
  const mask = new Mask(-l.size / 2, -l.size / 2, CELL, n, n);
  for (let k = 0; k < n * n; k++) mask.cells[k] = out[k] ? 0 : 1;
  mask.keepLargest();
  const loop = mask.outline(CELL * 0.9);
  return loop.length >= 3 ? loop : null;
}

/** A border of a kind picked by the seed, for a sheet that is generated. */
export function randomBorder(seed: number): BorderSpec {
  const shapes: Shape[] = ['natural', 'natural', 'oval', 'valley', 'corners'], kinds = ['woods', 'woods', 'hills', 'cliffs'] as const;
  return { shape: shapes[Math.floor(hash(seed, 1) * shapes.length)], depth: 0.24 + hash(seed, 2) * 0.14, rough: 0.5 + hash(seed, 3) * 0.2, beyond: kinds[Math.floor(hash(seed, 4) * kinds.length)], seed };
}
