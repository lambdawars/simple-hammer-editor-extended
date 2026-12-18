/**
 * The lie of the land. The mapper's own heights (a number of units per cell, 0 and up) are painted with the height brush;
 * out of bounds ground adds its woods, hills and cliffs on top. Ground under anything built is levelled, because the
 * buildings, walls and points of a layout stand at ground level: a hill has flat pads where something stands.
 * One place to ask for the height, so that the sheet's contours, the 3D table and Create map all agree.
 */
import { CLEAR, CELL, across, cellCentre, noise, type Beyond, type Layout } from './model.ts';
import type { Grown } from './fill.ts';

/** The highest the mapper's own ground goes. */
export const MAX_RISE = 1024;
export type HeightMode = 'raise' | 'lower' | 'smooth' | 'level';
export const HEIGHT_MODES: [HeightMode, string, string][] = [
  ['raise', '▲ Raise', 'Build the ground up under the brush'],
  ['lower', '▼ Lower', 'Take the ground down under the brush'],
  ['smooth', '≈ Smooth', 'Even out steps and bumps'],
  ['level', '▬ Level', 'Make the ground the height where you pressed'],
];

const smoothstep = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
const heightsOf = (l: Layout): number[] => (l.heights ??= new Array<number>(across(l) ** 2).fill(0));

/** Whether the mapper has made any hills. */
export const hasRelief = (l: Layout): boolean => !!l.heights?.some((v) => v > 1);

/** The height painted at a place (nearest cell). */
export function heightAtCell(l: Layout, x: number, y: number): number {
  const n = across(l), i = Math.max(0, Math.min(n - 1, Math.floor((x + l.size / 2) / CELL))), j = Math.max(0, Math.min(n - 1, Math.floor((y + l.size / 2) / CELL)));
  return l.heights?.[j * n + i] ?? 0;
}

/** One dab of the height brush: soft at its edge. `target` is the height to level to. */
export function paintHeight(l: Layout, mode: HeightMode, x: number, y: number, radius: number, target = 0): void {
  const n = across(l), hs = heightsOf(l), half = l.size / 2;
  const i0 = Math.max(0, Math.floor((x - radius + half) / CELL)), i1 = Math.min(n - 1, Math.ceil((x + radius + half) / CELL));
  const j0 = Math.max(0, Math.floor((y - radius + half) / CELL)), j1 = Math.min(n - 1, Math.ceil((y + radius + half) / CELL));
  const before = hs.slice();
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const [cx, cy] = cellCentre(l, i, j), d = Math.hypot(cx - x, cy - y);
      if (d > radius) continue;
      const w = smoothstep(1 - d / radius), k = j * n + i;
      let v = hs[k];
      if (mode === 'raise') v += 26 * w;
      else if (mode === 'lower') v -= 26 * w;
      else if (mode === 'level') v += (target - v) * 0.5 * w;
      else {
        let sum = 0, count = 0;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (i + a >= 0 && i + a < n && j + b >= 0 && j + b < n) { sum += before[(j + b) * n + i + a]; count++; }
        v += (sum / count - v) * 0.6 * w;
      }
      hs[k] = Math.max(0, Math.min(MAX_RISE, v));
    }
  }
}

/** Takes all the mapper's hills away. */
export function flatten(l: Layout): void { delete l.heights; }

/** Gentle rolling country, seeded: broad swells, higher towards the rim, nothing out of bounds. */
export function rollingHills(l: Layout, seed: number, amount = 1): void {
  const n = across(l), hs = heightsOf(l), half = l.size / 2;
  const out = new Set(l.areas.filter((a) => a.fill === 'outside').map((a) => a.id));
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const [x, y] = cellCentre(l, i, j), k = j * n + i;
      const swell = noise(x / 3400, y / 3400, seed) * 0.65 + noise(x / 1500, y / 1500, seed + 5) * 0.35;
      const edge = Math.max(Math.abs(x), Math.abs(y)) / half;
      const v = Math.max(0, swell - 0.42) * 900 * amount * (0.6 + 0.6 * edge);
      hs[k] = out.has(l.cells[k]) ? 0 : Math.min(MAX_RISE, v);
    }
  }
}

export interface Relief {
  /** The height of the ground at a place, in units. */
  at(x: number, y: number): number;
  /** Which sort of out of bounds ground lies at a place (undefined in play), and how much of it lies round it, 0 to 1. */
  beyondAt(x: number, y: number): Beyond | undefined;
  outShare(x: number, y: number): number;
  /** The height at every cell's middle, row by row from the south west. */
  field(): Float32Array;
}

/** The ground of a layout. `grown` tells what stands on it, so that those places are levelled. */
export function makeRelief(l: Layout, grown?: Grown): Relief {
  const n = across(l), half = l.size / 2;
  const beyondOf = new Map(l.areas.filter((a) => a.fill === 'outside').map((a) => [a.id, a.beyond ?? 'woods'] as [number, Beyond]));
  const water = new Set(l.areas.filter((a) => a.fill === 'water').map((a) => a.id));
  const kindAt = (i: number, j: number) => beyondOf.get(l.cells[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))]);
  const lerp2 = (get: (i: number, j: number) => number, x: number, y: number) => {
    const u = (x + half) / CELL - 0.5, v = (y + half) / CELL - 0.5, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    return (get(i, j) * (1 - fu) + get(i + 1, j) * fu) * (1 - fv) + (get(i, j + 1) * (1 - fu) + get(i + 1, j + 1) * fu) * fv;
  };
  const outShare = (x: number, y: number) => lerp2((a, b) => (kindAt(a, b) ? 1 : 0), x, y);
  const beyondAt = (x: number, y: number) => kindAt(Math.floor((x + half) / CELL), Math.floor((y + half) / CELL));
  const lift = (x: number, y: number) => {
    if (!beyondOf.size) return 0;
    // (The share is read round the place, wider for hills than for cliffs, so a hillside is a slope and a cliff is a wall.)
    const kind = beyondAt(x, y) ?? ([[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => beyondAt(x + dx * CELL, y + dy * CELL)).find(Boolean));
    if (!kind) return 0;
    const reach = kind === 'hills' ? 300 : kind === 'cliffs' ? 40 : 160;
    let share = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) share += outShare(x + dx * reach, y + dy * reach) / 9;
    const t = kind === 'cliffs' ? smoothstep((share - 0.3) / 0.4) : smoothstep(share);
    const big = noise(x / 2200, y / 2200, 41), roll = noise(x / 700, y / 700, 43);
    const top = kind === 'woods' ? 50 + big * 100 + roll * 40 : kind === 'hills' ? 380 + big * 560 + roll * 130 : 760 + big * 400 + roll * 120;
    return t * top;
  };

  // The mapper's heights, with the cells of anything built (and water) levelled and eased back to the hills round them.
  let hand: Float32Array | null = null;
  if (hasRelief(l)) {
    const flat = new Float32Array(n * n);
    const mark = (x: number, y: number, r: number) => {
      const i0 = Math.max(0, Math.floor((x - r + half) / CELL)), i1 = Math.min(n - 1, Math.floor((x + r + half) / CELL));
      const j0 = Math.max(0, Math.floor((y - r + half) / CELL)), j1 = Math.min(n - 1, Math.floor((y + r + half) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const [cx, cy] = cellCentre(l, i, j); if (Math.hypot(cx - x, cy - y) <= r + CELL * 0.5) flat[j * n + i] = 1; }
    };
    for (let k = 0; k < n * n; k++) if (water.has(l.cells[k])) flat[k] = 1;
    for (const b of grown?.buildings ?? []) mark(b.x, b.y, Math.hypot(b.w, b.d) / 2 + 220);
    for (const t of grown?.rounds ?? []) mark(t.x, t.y, t.r + 200);
    for (const w of grown?.walls ?? []) mark((w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2, Math.hypot(w.a[0] - w.b[0], w.a[1] - w.b[1]) / 2 + 100);
    if (l.show.points) for (const p of l.points) mark(p.x, p.y, p.kind === 'spawn' ? CLEAR.spawn : CLEAR.capture);
    // Ease the pads into the slope: three passes of a box blur on the mask.
    let soft = flat;
    for (let pass = 0; pass < 2; pass++) {
      const next = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        let sum = 0, count = 0;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (i + a >= 0 && i + a < n && j + b >= 0 && j + b < n) { sum += soft[(j + b) * n + i + a]; count++; }
        next[j * n + i] = Math.max(flat[j * n + i], sum / count);
      }
      soft = next;
    }
    hand = Float32Array.from(l.heights!, (v, k) => v * (1 - soft[k]));
  }
  const handAt = (x: number, y: number) => (hand ? lerp2((i, j) => hand![Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))], x, y) : 0);
  const at = (x: number, y: number) => handAt(x, y) + lift(x, y);

  let cached: Float32Array | null = null;
  const field = () => {
    if (!cached) {
      cached = new Float32Array(n * n);
      for (let k = 0; k < n * n; k++) { const [x, y] = cellCentre(l, k % n, (k / n) | 0); cached[k] = at(x, y); }
    }
    return cached;
  };
  return { at, beyondAt, outShare, field };
}
