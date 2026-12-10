import { SKETCH_CELL, type Sketch } from './sketch.ts';
import type { MissionArea, MissionOptions } from './missionLayout.ts';
import type { EdgeKind } from './battlefield.ts';

type Pt = [number, number];

/** The smallest and largest playable side in cells, and the step the sizes move in (keeps the crop centred on the middle of the map). */
export const MIN_CELLS = 32, MAX_CELLS = 160, CELL_STEP = 16;
export const clampCells = (v: number) => Math.max(MIN_CELLS, Math.min(MAX_CELLS, Math.round(v / CELL_STEP) * CELL_STEP));
/** Metres per cell. */
export const CELL_METRES = SKETCH_CELL * 0.01905;

/**
 * Cuts a square sketch down to w by h cells round its middle. Everything keeps its place in the world: markers move by the
 * offset, so the middle of the map is still 0, 0. w and h must leave an even number of cells to cut (they do when they are
 * multiples of 16 and the square is too).
 */
export function cropSketch(src: Sketch, w: number, h: number): Sketch {
  const n = src.w;
  if (src.h !== n) throw new Error('cropSketch: the sketch is not square');
  if (w >= n && h >= n) return src;
  if (src.pois?.length || src.shapes?.length) throw new Error('cropSketch: points of interest and shapes are not supported');
  w = Math.min(n, w - ((n - w) % 2));
  h = Math.min(n, h - ((n - h) % 2));
  const ox = (n - w) / 2, oy = (n - h) / 2;
  const take = <T>(a: T[]): T[] => Array.from({ length: w * h }, (_, i) => a[(Math.floor(i / w) + oy) * n + (i % w) + ox]);
  const out: Sketch = {
    ...src, w, h, levels: take(src.levels), ramps: take(src.ramps), surface: take(src.surface), features: take(src.features),
    ...(src.quality ? { quality: take(src.quality) } : {}),
    markers: src.markers.map((m) => ({ ...m, x: m.x - ox, y: m.y - oy })).filter((m) => m.x >= 0 && m.y >= 0 && m.x <= w && m.y <= h),
  };
  return out;
}

/**
 * The playable size that holds the route with a margin (in metres) round every area, in cells, and how far to move the layout
 * so the route sits in the middle of it. Areas count as about 900 units either side of their centre.
 */
export function fitBounds(areas: MissionArea[], marginMetres = 60): { width: number; height: number; shift: Pt } {
  const reach = 900 + marginMetres / 0.01905;
  const xs = areas.map((a) => a.center[0]), ys = areas.map((a) => a.center[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const snap = (v: number) => Math.round(v / 64) * 64;
  const shift: Pt = [snap(-(minX + maxX) / 2), snap(-(minY + maxY) / 2)];
  const cells = (span: number) => clampCells(Math.ceil((span + 2 * reach) / SKETCH_CELL / CELL_STEP) * CELL_STEP);
  return { width: cells(maxX - minX), height: cells(maxY - minY), shift };
}

interface ShiftableSettings { polys?: Record<number, Pt[]>; overrides?: Record<string, EdgeKind> }

/** Moves the whole layout by (dx, dy): the areas, their placed targets and the hand-drawn outlines. */
export function shiftLayout(areas: MissionArea[], st: ShiftableSettings | null, dx: number, dy: number): void {
  for (const a of areas) {
    a.center = [a.center[0] + dx, a.center[1] + dy];
    for (const t of a.goal?.targets ?? []) t.at = [t.at[0] + dx, t.at[1] + dy];
  }
  if (st?.polys) for (const k of Object.keys(st.polys)) st.polys[Number(k)] = st.polys[Number(k)].map((p) => [p[0] + dx, p[1] + dy] as Pt);
}

/** The playable size as the options hold it: the width and height, and the square they sit in. */
/** The engine's displacement limit (MAX_MAP_DISPINFO) was passed at 160 × 144 cells and not at 160 × 128, so a map may not be larger than this many cells. */
export const MAX_AREA_CELLS = 160 * 128;

export function setBounds(opts: MissionOptions, width: number, height: number): void {
  let w = clampCells(width), h = clampCells(height);
  // too big for the engine: shorten the shorter side until it fits
  while (w * h > MAX_AREA_CELLS) { if (h <= w) h -= CELL_STEP; else w -= CELL_STEP; }
  opts.width = w; opts.height = h; opts.size = Math.max(w, h);
}
