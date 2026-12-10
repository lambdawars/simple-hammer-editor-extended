/**
 * World style presets for the Mission Studio. These fill the existing Sketch document, so the normal
 * Sketch -> generateFromSketch pipeline builds the map. Mission goals stay a separate layer.
 */
import { Feature, SKETCH_CELL, Surface, emptySketch, streetGrid, type Sketch } from './sketch.ts';
import type { ArchitectureName } from './buildings.ts';
import { Rng } from './rng.ts';

type Pt = [number, number];

export type WorldStyleId = 'forest' | 'village' | 'city-grid' | 'landscape' | 'industrial' | 'combine' | 'ruins' | 'xen';

export interface WorldStyleInfo {
  id: WorldStyleId;
  label: string;
  hint: string;
}

export const WORLD_STYLES: WorldStyleInfo[] = [
  { id: 'forest', label: 'Forest', hint: 'Dense trees, clearings, a logging camp and a dirt track' },
  { id: 'village', label: 'Village', hint: 'Organic roads, farm plots, cottages, chapel and fields' },
  { id: 'city-grid', label: 'City grid', hint: 'Orthogonal streets, blocks, boulevards, courtyards and parks' },
  { id: 'landscape', label: 'Landscape', hint: 'Hills, dirt tracks, rocks and scattered trees' },
  { id: 'industrial', label: 'Industrial', hint: 'Yards, rail, warehouses, tanks and checkpoints' },
  { id: 'combine', label: 'Combine', hint: 'Hard checkpoints, metal, power nodes and suppression' },
  { id: 'ruins', label: 'Ruins', hint: 'Broken city blocks, rubble and overgrowth' },
  { id: 'xen', label: 'Xen (blockout)', hint: 'Rocky organic terrain and alien POIs; needs an art pass' },
];

interface StyleSketchOptions {
  width: number;
  height: number;
  seed: number;
}

const styleInfo = (id: WorldStyleId): WorldStyleInfo => WORLD_STYLES.find((s) => s.id === id) ?? WORLD_STYLES[0];

/** A cell is under a POI (the world generator leaves those cells for the POI to build). */
const underPoi = (s: Sketch, x: number, y: number): boolean =>
  (s.pois ?? []).some((p) => x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h);

const inside = (x: number, y: number, w: number, h: number): boolean => x >= 0 && y >= 0 && x < w && y < h;

const set = (s: Sketch, x: number, y: number, feature: Feature, surface?: Surface): void => {
  if (!inside(x, y, s.w, s.h)) return;
  const i = y * s.w + x;
  if (feature !== Feature.None || surface !== undefined) s.features[i] = feature;
  if (surface !== undefined) s.surface[i] = surface;
};

/** A straight or gently bent road: cells along the polyline, `width` cells wide. */
function road(s: Sketch, points: Pt[], width = 2): void {
  const half = Math.max(0, Math.floor(width / 2));
  const stamp = (cx: number, cy: number) => {
    for (let dy = -half; dy <= half; dy++) for (let dx = -half; dx <= half; dx++) {
      const x = cx + dx, y = cy + dy;
      if (inside(x, y, s.w, s.h) && !underPoi(s, x, y)) {
        s.surface[y * s.w + x] = Surface.Road;
        s.features[y * s.w + x] = Feature.None;
      }
    }
  };
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    for (let k = 0; k <= steps; k++) {
      const t = steps ? k / steps : 0;
      stamp(Math.round(ax + (bx - ax) * t), Math.round(ay + (by - ay) * t));
    }
  }
}

function addPoi(s: Sketch, type: string, x: number, y: number, w: number, h: number, seed: number): void {
  if (x < 1 || y < 1 || x + w >= s.w || y + h >= s.h) return;
  if ((s.pois ?? []).some((p) => x < p.x + p.w + 1 && x + w + 1 > p.x && y < p.y + p.h + 1 && y + h + 1 > p.y)) return;
  (s.pois ??= []).push({ type, x, y, w, h, rotation: 0, seed });
}

function randomPoi(s: Sketch, type: string, w: number, h: number, rng: Rng): void {
  for (let n = 0; n < 45; n++) {
    const x = rng.int(2, Math.max(3, s.w - w - 2));
    const y = rng.int(2, Math.max(3, s.h - h - 2));
    addPoi(s, type, x, y, w, h, rng.int(1, 999999));
    if ((s.pois ?? []).some((p) => p.x === x && p.y === y && p.type === type)) return;
  }
}

function building(s: Sketch, x: number, y: number, w: number, h: number): boolean {
  if (x < 1 || y < 1 || x + w >= s.w - 1 || y + h >= s.h - 1) return false;
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
    const i = yy * s.w + xx;
    if (s.features[i] !== Feature.None || s.surface[i] === Surface.Road || underPoi(s, xx, yy)) return false;
  }
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) s.features[yy * s.w + xx] = Feature.Building;
  return true;
}

function trees(s: Sketch, cx: number, cy: number, r: number, rng: Rng): void {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    if (Math.hypot(x, y) > r || !rng.chance(0.28)) continue;
    const xx = cx + x, yy = cy + y;
    if (!inside(xx, yy, s.w, s.h)) continue;
    const i = yy * s.w + xx;
    if (s.features[i] === Feature.None && s.surface[i] !== Surface.Road && !underPoi(s, xx, yy)) s.features[i] = Feature.Trees;
  }
}

function village(opt: StyleSketchOptions): Sketch {
  const s = emptySketch(opt.width, opt.height, 'rural');
  s.seed = opt.seed;
  s.architecture = 'village';
  s.floors = [1, 2];
  s.interiors = 'some';
  s.yards = 'green';
  s.buildingDetail = 'auto';
  s.surroundings = { style: 'hills' };
  const rng = new Rng(opt.seed * 313 + 9);
  // POIs first: the roads and houses keep their cells clear.
  randomPoi(s, 'farmstead', 8, 8, rng);
  randomPoi(s, 'graveyard', 7, 7, rng);
  randomPoi(s, 'lookout', 5, 5, rng);
  const mx = Math.floor(s.w / 2), my = Math.floor(s.h / 2);
  // A bent main road and two branches: enough to read as a village, not a grid.
  road(s, [[0, my + rng.int(-3, 3)], [Math.floor(s.w * 0.3), my + rng.int(-2, 2)], [mx, my], [Math.floor(s.w * 0.7), my + rng.int(-2, 2)], [s.w - 1, my + rng.int(-3, 3)]], 2);
  road(s, [[mx, my], [mx + rng.int(-3, 3), Math.floor(s.h * 0.25)], [mx + rng.int(-2, 2), 0]], 2);
  road(s, [[mx, my], [mx + rng.int(-3, 3), Math.floor(s.h * 0.75)], [mx + rng.int(-2, 2), s.h - 1]], 2);
  road(s, [[Math.floor(s.w * 0.3), my], [Math.floor(s.w * 0.22), Math.floor(s.h * 0.3)], [0, Math.floor(s.h * 0.25)]], 1);
  road(s, [[Math.floor(s.w * 0.7), my], [Math.floor(s.w * 0.78), Math.floor(s.h * 0.7)], [s.w - 1, Math.floor(s.h * 0.75)]], 1);
  // Farm fields with low walls on their edges.
  for (let n = 0; n < 4; n++) {
    const w = rng.int(5, 9), h = rng.int(4, 7);
    const x = rng.int(2, Math.max(3, s.w - w - 2)), y = rng.int(2, Math.max(3, s.h - h - 2));
    let clear = true;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      const i = yy * s.w + xx;
      if (s.surface[i] === Surface.Road || underPoi(s, xx, yy) || s.features[i] !== Feature.None) clear = false;
    }
    if (!clear) continue;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) s.surface[yy * s.w + xx] = Surface.Dirt;
    for (let xx = x; xx < x + w; xx++) { set(s, xx, y, Feature.Wall); set(s, xx, y + h - 1, Feature.Wall); }
    for (let yy = y; yy < y + h; yy++) { set(s, x, yy, Feature.Wall); set(s, x + w - 1, yy, Feature.Wall); }
    // a gate in the south wall
    set(s, x + Math.floor(w / 2), y + h - 1, Feature.None);
  }
  // Houses near the roads. More attempts than placements: the free-cell checks reject most random points.
  for (let n = 0; n < 260; n++) {
    const cx = rng.int(1, s.w - 2), cy = rng.int(1, s.h - 2);
    const near = [-4, -3, -2, -1, 0, 1, 2, 3, 4].some((d) => inside(cx + d, cy, s.w, s.h) && s.surface[cy * s.w + cx + d] === Surface.Road)
      || [-4, -3, -2, -1, 0, 1, 2, 3, 4].some((d) => inside(cx, cy + d, s.w, s.h) && s.surface[(cy + d) * s.w + cx] === Surface.Road);
    if (!near) continue;
    building(s, cx, cy, rng.chance(0.4) ? 3 : 2, 2);
  }
  for (let n = 0; n < 14; n++) trees(s, rng.int(2, s.w - 2), rng.int(2, s.h - 2), rng.int(2, 4), rng);
  return s;
}

function forest(opt: StyleSketchOptions): Sketch {
  const s = emptySketch(opt.width, opt.height, 'rural');
  s.seed = opt.seed;
  s.architecture = 'village';
  s.floors = [1, 1];
  s.interiors = 'none';
  s.buildingDetail = 'auto';
  s.surroundings = { style: 'hills' };
  const rng = new Rng(opt.seed * 197 + 31);
  randomPoi(s, 'logging', 10, 8, rng);
  randomPoi(s, 'lookout', 5, 5, rng);
  // A dirt track through the wood, then clearings and dense tree clusters away from it.
  road(s, [[0, rng.int(4, s.h - 4)], [Math.floor(s.w * 0.35), rng.int(4, s.h - 4)], [Math.floor(s.w * 0.7), rng.int(4, s.h - 4)], [s.w - 1, rng.int(4, s.h - 4)]], 1);
  for (let n = 0; n < 18; n++) {
    const cx = rng.int(2, s.w - 2), cy = rng.int(2, s.h - 2), r = rng.int(2, 7);
    if (rng.chance(0.25)) {
      // clearing: leave the centre open, trees only at its rim
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
        const d = Math.hypot(x, y);
        if (d < r * 0.55 || d > r || !rng.chance(0.4)) continue;
        const xx = cx + x, yy = cy + y;
        if (inside(xx, yy, s.w, s.h) && s.surface[yy * s.w + xx] !== Surface.Road && !underPoi(s, xx, yy)) s.features[yy * s.w + xx] = Feature.Trees;
      }
    } else trees(s, cx, cy, r, rng);
  }
  for (let n = 0; n < 10; n++) {
    const x = rng.int(2, s.w - 2), y = rng.int(2, s.h - 2);
    if (inside(x, y, s.w, s.h) && s.surface[y * s.w + x] !== Surface.Road && !underPoi(s, x, y)) s.features[y * s.w + x] = Feature.Rubble;
  }
  return s;
}

function landscape(opt: StyleSketchOptions): Sketch {
  const s = emptySketch(opt.width, opt.height, 'rural');
  s.seed = opt.seed;
  s.architecture = 'village';
  s.floors = [1, 1];
  s.interiors = 'none';
  s.buildingDetail = 'auto';
  s.surroundings = { style: 'hills' };
  const rng = new Rng(opt.seed * 293 + 41);
  const hills = Array.from({ length: 5 }, () => ({
    x: rng.int(4, s.w - 4), y: rng.int(4, s.h - 4), r: rng.int(5, 11), lvl: rng.chance(0.55) ? 2 : 1,
  }));
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
    const i = y * s.w + x;
    for (const p of hills) if (Math.hypot(x - p.x, y - p.y) <= p.r) s.levels[i] = Math.max(s.levels[i], p.lvl);
    if (rng.chance(0.08)) s.ramps[i] = 1;
    if (rng.chance(0.24)) s.surface[i] = Surface.Dirt;
  }
  road(s, [[0, rng.int(4, s.h - 4)], [Math.floor(s.w * 0.4), rng.int(4, s.h - 4)], [s.w - 1, rng.int(4, s.h - 4)]], 1);
  randomPoi(s, 'overlook', 6, 6, rng);
  randomPoi(s, 'pass', 9, 6, rng);
  randomPoi(s, 'quarry', 8, 8, rng);
  for (let n = 0; n < 14; n++) trees(s, rng.int(2, s.w - 2), rng.int(2, s.h - 2), rng.int(1, 4), rng);
  for (let n = 0; n < 14; n++) {
    const x = rng.int(2, s.w - 2), y = rng.int(2, s.h - 2);
    if (inside(x, y, s.w, s.h) && s.surface[y * s.w + x] !== Surface.Road) s.features[y * s.w + x] = Feature.Rubble;
  }
  return s;
}

function city(opt: StyleSketchOptions, style: 'city-grid' | 'industrial' | 'combine' | 'ruins'): Sketch {
  const s = emptySketch(opt.width, opt.height, 'city');
  s.seed = opt.seed;
  s.buildingDetail = 'auto';
  s.surroundings = { style: style === 'combine' ? 'wall' : style === 'ruins' ? 'hills' : 'city' };
  const rng = new Rng(opt.seed * 577 + 13);
  if (style === 'city-grid') {
    s.architecture = 'mixed'; s.floors = [2, 6]; s.interiors = 'none'; s.yards = 'green';
    randomPoi(s, 'market', 8, 7, rng);
    randomPoi(s, 'playground', 6, 6, rng);
    randomPoi(s, 'parking', 8, 6, rng);
    streetGrid(s, { block: 10, street: 3, boulevard: 6, every: 3, parks: 0.15, seed: opt.seed });
  } else if (style === 'industrial') {
    s.architecture = 'sheds'; s.floors = [1, 3]; s.interiors = 'none'; s.yards = 'sheds';
    randomPoi(s, 'tankfarm', 9, 8, rng);
    randomPoi(s, 'railyard', 10, 7, rng);
    randomPoi(s, 'checkpoint', 8, 5, rng);
    randomPoi(s, 'powernode', 6, 6, rng);
    randomPoi(s, 'junkyard', 7, 7, rng);
    streetGrid(s, { block: 12, street: 5, boulevard: 0, every: 0, parks: 0.04, seed: opt.seed });
  } else if (style === 'combine') {
    s.architecture = 'soviet'; s.floors = [1, 4]; s.interiors = 'none'; s.yards = 'sheds';
    randomPoi(s, 'checkpoint', 8, 5, rng);
    randomPoi(s, 'powernode', 6, 6, rng);
    randomPoi(s, 'bunker', 8, 8, rng);
    randomPoi(s, 'barricade', 7, 4, rng);
    randomPoi(s, 'tankfarm', 9, 8, rng);
    streetGrid(s, { block: 12, street: 5, boulevard: 0, every: 0, parks: 0.03, seed: opt.seed });
  } else {
    s.architecture = 'soviet'; s.floors = [1, 3]; s.interiors = 'none'; s.yards = 'sheds';
    streetGrid(s, { block: 12, street: 5, boulevard: 0, every: 0, parks: 0.12, seed: opt.seed });
    for (let i = 0; i < s.features.length; i++) {
      if (s.features[i] !== Feature.Building) continue;
      if (rng.chance(0.55)) s.features[i] = rng.chance(0.65) ? Feature.Rubble : Feature.None;
    }
    for (let n = 0; n < 24; n++) trees(s, rng.int(2, s.w - 2), rng.int(2, s.h - 2), rng.int(1, 4), rng);
  }
  return s;
}

function xen(opt: StyleSketchOptions): Sketch {
  const s = emptySketch(opt.width, opt.height, 'rural');
  s.seed = opt.seed;
  s.architecture = 'village';
  s.floors = [1, 1];
  s.interiors = 'none';
  s.buildingDetail = 'auto';
  s.surroundings = { style: 'hills' };
  const rng = new Rng(opt.seed * 811 + 3);
  // Alien-looking rocky plateaus made from the normal height levels.
  const levels = Array.from({ length: 8 }, () => ({
    x: rng.int(4, s.w - 4), y: rng.int(4, s.h - 4), r: rng.int(6, 14), lvl: rng.chance(0.4) ? 3 : 2,
  }));
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
    const i = y * s.w + x;
    for (const p of levels) if (Math.hypot(x - p.x, y - p.y) <= p.r) s.levels[i] = Math.max(s.levels[i], p.lvl);
    if (rng.chance(0.1)) s.ramps[i] = 1;
    if (rng.chance(0.28)) s.surface[i] = Surface.Dirt;
    if (rng.chance(0.16)) s.features[i] = Feature.Rubble;
  }
  // Broken rocky shelves and spore-forest patches.
  for (let n = 0; n < 12; n++) {
    const cx = rng.int(2, s.w - 2), cy = rng.int(2, s.h - 2), r = rng.int(2, 5);
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      if (Math.hypot(x, y) > r || !rng.chance(0.45)) continue;
      const xx = cx + x, yy = cy + y;
      if (inside(xx, yy, s.w, s.h)) s.features[yy * s.w + xx] = Feature.Rubble;
    }
  }
  randomPoi(s, 'quarry', 10, 10, rng);
  randomPoi(s, 'overlook', 6, 6, rng);
  randomPoi(s, 'pass', 9, 6, rng);
  randomPoi(s, 'mine', 8, 8, rng);
  randomPoi(s, 'crashsite', 7, 7, rng);
  randomPoi(s, 'relay', 6, 6, rng);
  for (let n = 0; n < 34; n++) trees(s, rng.int(2, s.w - 2), rng.int(2, s.h - 2), rng.int(1, 4), rng);
  return s;
}

/** Builds a world-style Sketch. The caller generates it with generateFromSketch (and placePois). */
export function worldStyleSketch(id: WorldStyleId, opt: StyleSketchOptions): Sketch {
  switch (id) {
    case 'forest': return forest(opt);
    case 'village': return village(opt);
    case 'city-grid': return city(opt, id);
    case 'landscape': return landscape(opt);
    case 'industrial': return city(opt, id);
    case 'combine': return city(opt, id);
    case 'ruins': return city(opt, id);
    case 'xen': return xen(opt);
  }
}

/** One-line description for the UI. */
export const worldStyleHint = (id: WorldStyleId): string => styleInfo(id).hint;

/** The playable cell size a generated world should have. */
export const worldCells = (bounds: { minX: number; minY: number; maxX: number; maxY: number }): { width: number; height: number } => ({
  width: Math.max(16, Math.min(160, Math.round((bounds.maxX - bounds.minX) / SKETCH_CELL))),
  height: Math.max(16, Math.min(160, Math.round((bounds.maxY - bounds.minY) / SKETCH_CELL))),
});

export type { ArchitectureName };
