import { Feature, SKETCH_CELL, Surface, type Sketch } from './sketch.ts';
import { inConvex } from './battlefield.ts';
import type { ArchitectureName } from './styles.ts';

type Pt = [number, number];

/**
 * What is built in the space between the areas of a mission layout. The generator fills the areas themselves (their kits and
 * sides); this fills the rest: buildings as lots with gaps, rubble, trees and woods, and the ground between. Buildings and
 * trees stay clear of the areas, the roads and the edge of the map.
 */
export type BetweenStyle = 'open' | 'scattered' | 'neighbourhood' | 'dense' | 'ruins' | 'woodland';

export interface BetweenSettings {
  style: BetweenStyle;
  /** Share of the free ground built on, 0 to 1 (missing: the style's own). */
  density?: number;
  /** Trees on the open ground, 0 to 1 (missing: the style's own). */
  trees?: number;
  /** Floors of the buildings, lowest and highest (missing: the style's own). This is the whole map's setting, areas included. */
  floors?: [number, number];
  architecture?: ArchitectureName;
  /** The open ground between: grass, dirt or paving (missing: the style's own). */
  ground?: 'grass' | 'dirt' | 'paved';
  /**
   * How detailed the buildings between the areas are (missing: filler). Filler buildings are plain and cheap; the engine
   * takes only about 8,000 brushes and 65,000 brush sides, which a town of detailed buildings passes.
   */
  detail?: 'filler' | 'medium' | 'high';
}

export const BETWEEN_STYLES: Record<BetweenStyle, {
  label: string; hint: string; density: number; trees: number; ground: 'grass' | 'dirt' | 'paved'; floors: [number, number];
  /** Share of lots that are rubble rather than buildings. */
  rubble: number;
  /** Woods: how much of the free ground is covered by clumps of trees. */
  woods: number;
  /** Blocks of w by h cells on a grid with streets of this many cells between them, instead of scattered lots. */
  grid?: { w: number; h: number; street: number };
}> = {
  open: { label: 'Open ground', hint: 'Nothing built: fields, long sight lines, fast movement', density: 0, trees: 0.04, ground: 'grass', floors: [2, 3], rubble: 0, woods: 0 },
  scattered: { label: 'Scattered', hint: 'A few low buildings and some trees', density: 0.14, trees: 0.1, ground: 'grass', floors: [1, 2], rubble: 0, woods: 0 },
  neighbourhood: { label: 'Neighbourhood', hint: 'Blocks of buildings with streets between them', density: 0.32, trees: 0.05, ground: 'paved', floors: [2, 3], rubble: 0, woods: 0, grid: { w: 7, h: 6, street: 3 } },
  dense: { label: 'Dense city', hint: 'Big blocks, tall buildings, narrow streets: close fighting', density: 0.5, trees: 0.02, ground: 'paved', floors: [3, 5], rubble: 0, woods: 0, grid: { w: 8, h: 8, street: 2 } },
  ruins: { label: 'Ruins', hint: 'Broken buildings and rubble: cover everywhere', density: 0.26, trees: 0.05, ground: 'dirt', floors: [1, 2], rubble: 0.5, woods: 0 },
  woodland: { label: 'Woodland', hint: 'Trees in clumps with a few huts', density: 0.04, trees: 0.04, ground: 'grass', floors: [1, 2], rubble: 0, woods: 0.45 },
};

/** The settings with the style's defaults filled in. */
export function resolveBetween(s: BetweenSettings) {
  const d = BETWEEN_STYLES[s.style];
  return {
    style: s.style, density: clamp01(s.density ?? d.density), trees: clamp01(s.trees ?? d.trees), floors: s.floors ?? d.floors,
    architecture: s.architecture, ground: s.ground ?? d.ground, rubble: d.rubble, woods: d.woods, detail: s.detail ?? 'filler', grid: d.grid,
  };
}
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export interface BetweenLot { x: number; y: number; w: number; h: number; kind: 'building' | 'rubble' }
/**
 * The most building cells the filler puts between the areas. Measured on a 96 x 160 map: 1,786 cells compiled (385 s), 3,270
 * failed in vrad after ten minutes (exit 3), while the same map with nothing between the areas compiled in 219 s.
 */
export const BETWEEN_CELL_CAP = 2000;

/** Maps bigger than 128 x 128 cells get no filler buildings: 160 x 128 compiled with nothing between the areas (270 s) but failed in vrad with 2,183 and again with 1,159 building cells. */
export const betweenCap = (mapCells: number): number => (mapCells > 128 * 128 ? 0 : BETWEEN_CELL_CAP);

export interface BetweenLayout {
  /** Side of the square sketch in cells. */
  n: number;
  /** True when the cap on building cells cut the layout short. */
  capped: boolean;
  /** The most building cells allowed on this map size. */
  cap: number;
  lots: BetweenLot[];
  /** Cells with a tree. */
  trees: [number, number][];
  /** Street cells between the blocks of a grid style (they are painted as road). */
  streets: Uint8Array;
  /** Cells that are free ground between the areas (not an area, a road, the edge, a lot or a tree). */
  ground: Uint8Array;
}

/**
 * Works out where the lots and trees go on the square grid of `n` cells, from the areas' outlines and the roads (all in world
 * units, the middle of the map at 0, 0) and the playable half width and height. Deterministic for a seed.
 */
export function betweenLayout(plan: { polys: Pt[][]; roads: Pt[][] }, n: number, half: [number, number], settings: BetweenSettings, seed: number): BetweenLayout {
  const C = SKETCH_CELL, HALF = (n * C) / 2, set = resolveBetween(settings);
  const idx = (x: number, y: number) => y * n + x;
  const blocked = new Uint8Array(n * n);
  // outside the playable part, and three cells in from its edge
  const edge = 3;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const wx = (x + 0.5) * C - HALF, wy = (y + 0.5) * C - HALF;
    if (Math.abs(wx) > half[0] - edge * C || Math.abs(wy) > half[1] - edge * C) blocked[idx(x, y)] = 1;
  }
  // the areas, and four cells round them
  for (const poly of plan.polys) {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor((Math.min(...xs) - 4 * C + HALF) / C)), x1 = Math.min(n - 1, Math.floor((Math.max(...xs) + 4 * C + HALF) / C));
    const y0 = Math.max(0, Math.floor((Math.min(...ys) - 4 * C + HALF) / C)), y1 = Math.min(n - 1, Math.floor((Math.max(...ys) + 4 * C + HALF) / C));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inConvex([(x + 0.5) * C - HALF, (y + 0.5) * C - HALF], poly, -4 * C)) blocked[idx(x, y)] = 1;
  }
  // the roads and the enemy lanes, three cells either side
  for (const line of plan.roads) for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1], steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 64));
    for (let s = 0; s <= steps; s++) {
      const cx = Math.floor((a[0] + ((b[0] - a[0]) * s) / steps + HALF) / C), cy = Math.floor((a[1] + ((b[1] - a[1]) * s) / steps + HALF) / C);
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (cx + dx >= 0 && cy + dy >= 0 && cx + dx < n && cy + dy < n) blocked[idx(cx + dx, cy + dy)] = 1;
    }
  }

  // Placement does not draw from one running random stream: every choice is a hash of the seed and the cell, so moving a point only
  // changes what is near it and the rest stays where it was.
  const hash = (a: number, b = 0, c = 0): number => {
    let h = (seed * 374761393 + a * 668265263 + b * 2246822519 + c * 3266489917) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  const order = Array.from({ length: n * n }, (_, i) => i).sort((a, b) => hash(a, 1) - hash(b, 1));
  const used = new Uint8Array(n * n);
  const freeCells: number[] = [];
  for (let i = 0; i < n * n; i++) if (!blocked[i]) freeCells.push(i);
  const lots: BetweenLot[] = [];
  const free = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && !blocked[idx(x, y)] && !used[idx(x, y)];

  const cap = betweenCap((half[0] * 2 / C) * (half[1] * 2 / C));
  const wanted = Math.min(set.density * freeCells.length, cap);
  let built = 0;
  const streets = new Uint8Array(n * n);
  if (set.grid) {
    // blocks on a grid, in random order until the share asked for is built; the free cells round them become streets
    const { w: bw, h: bh, street } = set.grid, px = bw + street, py = bh + street;
    const ox = Math.floor(hash(0, 9, 5) * px), oy = Math.floor(hash(0, 10, 5) * py);
    const spots: [number, number][] = [];
    for (let y = oy; y + bh < n; y += py) for (let x = ox; x + bw < n; x += px) spots.push([x, y]);
    spots.sort((p, q) => hash(p[0], p[1], 2) - hash(q[0], q[1], 2));
    for (const [x, y] of spots) {
      if (built >= wanted || built + bw * bh > cap) break;
      let ok = true;
      for (let yy = y; yy < y + bh && ok; yy++) for (let xx = x; xx < x + bw; xx++) if (!free(xx, yy)) { ok = false; break; }
      if (!ok) continue;
      for (let yy = y; yy < y + bh; yy++) for (let xx = x; xx < x + bw; xx++) used[idx(xx, yy)] = 1;
      lots.push({ x, y, w: bw, h: bh, kind: 'building' });
      built += bw * bh;
    }
    for (const l of lots) for (let yy = l.y - street; yy < l.y + l.h + street; yy++) for (let xx = l.x - street; xx < l.x + l.w + street; xx++) {
      if (xx >= 0 && yy >= 0 && xx < n && yy < n && !blocked[idx(xx, yy)] && !used[idx(xx, yy)]) streets[idx(xx, yy)] = 1;
    }
  }
  // lots: rectangles of 3 to 6 by 3 to 5 cells with a cell of gap round them
  for (let tries = 0; !set.grid && built < wanted && tries < order.length; tries++) {
    const c = order[tries];
    if (blocked[c]) continue;
    const x = c % n, y = Math.floor(c / n);
    const pick = (k: number, lo: number, hi: number) => lo + Math.floor(hash(c, k, 3) * (hi - lo + 1));
    const [w, d] = hash(c, 0, 3) < 0.5 ? [pick(1, 3, 6), pick(2, 3, 5)] : [pick(1, 3, 5), pick(2, 3, 6)];
    let ok = true;
    for (let yy = y - 1; yy <= y + d && ok; yy++) for (let xx = x - 1; xx <= x + w; xx++) if (!free(xx, yy)) { ok = false; break; }
    if (!ok) continue;
    for (let yy = y - 1; yy <= y + d; yy++) for (let xx = x - 1; xx <= x + w; xx++) used[idx(xx, yy)] = 1;
    lots.push({ x, y, w, h: d, kind: hash(c, 4, 3) < set.rubble ? 'rubble' : 'building' });
    built += w * d;
  }

  // trees: single trees by the share asked for, and clumps for woodland
  const trees: [number, number][] = [];
  const addTree = (x: number, y: number) => { if (free(x, y)) { used[idx(x, y)] = 1; trees.push([x, y]); } };
  const clumps = Math.round((set.woods * freeCells.length) / 90);
  for (let i = 0; i < clumps && freeCells.length; i++) {
    const c = Math.floor(hash(i, 5, 4) * n * n), cx = c % n, cy = Math.floor(c / n), r = 3 + Math.floor(hash(i, 6, 4) * 4);
    if (blocked[c]) continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (Math.hypot(dx, dy) <= r && hash((cy + dy) * n + cx + dx, 7, 4) < 0.55) addTree(cx + dx, cy + dy);
  }
  for (const c of freeCells) if (!used[c] && hash(c, 8, 4) < set.trees * 0.25) addTree(c % n, Math.floor(c / n));

  // trees stay off the streets
  for (let i = trees.length - 1; i >= 0; i--) if (streets[idx(trees[i][0], trees[i][1])]) trees.splice(i, 1);
  const ground = new Uint8Array(n * n);
  for (const c of freeCells) ground[c] = streets[c] ? 0 : 1;
  for (const l of lots) for (let y = l.y; y < l.y + l.h; y++) for (let x = l.x; x < l.x + l.w; x++) ground[idx(x, y)] = 0;
  return { n, cap, capped: set.density * freeCells.length > cap, lots, trees, streets, ground };
}

/**
 * About how many brushes a map comes to: the map itself (about 0.16 a cell), the buildings of the areas (about 200 cells), and
 * the lots between (a cell of filler building is about 0.55 brushes, medium 1.7, high 4). Measured on generated missions: a
 * 96 x 160 map came to 2,300 with nothing between the areas, 4,300 with a neighbourhood of filler, 7,500 with medium
 * detail and 14,700 with detailed buildings (which vbsp refused: too many brush sides). The garden district, at 4,700,
 * compiles; the engine takes about 8,000.
 */
export const BRUSH_COMFORT = 6000;
export function estimateBrushes(mapCells: number, layout: BetweenLayout | null, settings: BetweenSettings | undefined): number {
  const per = { filler: 0.55, medium: 1.7, high: 4 }[settings ? resolveBetween(settings).detail : 'filler'];
  const built = layout ? layout.lots.filter((l) => l.kind === 'building').reduce((n, l) => n + l.w * l.h, 0) : 0;
  const rubble = layout ? layout.lots.filter((l) => l.kind === 'rubble').reduce((n, l) => n + l.w * l.h, 0) : 0;
  return Math.round(mapCells * 0.16 + 200 * 0.55 + built * per + rubble * 0.2);
}

/** Writes a layout into the square sketch: buildings and rubble as features, trees, the ground, and the map's floors and architecture. */
export function applyBetween(sketch: Sketch, layout: BetweenLayout, settings: BetweenSettings): void {
  const set = resolveBetween(settings), n = layout.n;
  const surface = set.ground === 'paved' ? Surface.Paved : set.ground === 'dirt' ? Surface.Dirt : Surface.Grass;
  for (let i = 0; i < n * n; i++) if (layout.ground[i] && sketch.features[i] === Feature.None) sketch.surface[i] = surface;
  // the lots' detail is painted, so it holds whatever their distance to the action
  const paint = set.detail === 'filler' ? 3 : set.detail === 'medium' ? 2 : 1;
  if (layout.lots.some((l) => l.kind === 'building') && !sketch.quality) sketch.quality = new Array(sketch.w * sketch.h).fill(0);
  for (const l of layout.lots) {
    for (let y = l.y; y < l.y + l.h; y++) for (let x = l.x; x < l.x + l.w; x++) {
      if (sketch.features[y * n + x] === Feature.None) {
        sketch.features[y * n + x] = l.kind === 'rubble' ? Feature.Rubble : Feature.Building;
        if (l.kind === 'building' && sketch.quality) sketch.quality[y * n + x] = paint;
      }
      sketch.surface[y * n + x] = l.kind === 'rubble' ? Surface.Rubble : Surface.Paved;
    }
  }
  for (const [x, y] of layout.trees) if (sketch.features[y * n + x] === Feature.None && !layout.streets[y * n + x]) sketch.features[y * n + x] = Feature.Trees;
  for (let i = 0; i < n * n; i++) if (layout.streets[i] && sketch.features[i] === Feature.None) sketch.surface[i] = Surface.Road;
  sketch.floors = [set.floors[0], Math.max(set.floors[0], set.floors[1])];
  if (set.architecture) sketch.architecture = set.architecture;
}
