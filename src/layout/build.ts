/**
 * Turns a layout into a map: displacement ground with its roads blended in, water, enterable houses, walls and fences,
 * trees, bases, capture points with their areas, lighting, sky and boundary. Everything is made with what the editor's
 * own tools make, so that it can be changed there afterwards.
 */
import { Box3, Vector2, Vector3 } from 'three';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import { VmfDocument } from '../vmf/map.ts';
import { boxFaces, prismFaces, solidNode } from '../edit/brushes.ts';
import { editorBlock } from '../edit/actions.ts';
import { addEnvironment, entity, finishDoc, terrainPatch } from '../gen/layout.ts';
import { interiorHouse } from '../gen/interiorHouse.ts';
import { designOf } from './interiors.ts';
import { HEIGHT, planBuilding } from '../workshop/design.ts';
import { addBuilding } from '../workshop/build.ts';
import { addStreets, planStreets, type StreetPlan } from './streets.ts';
import { turnEntity, turnSolidNode } from '../gen/turn.ts';
import { DEFAULT_FENCE, fencePatch, type FenceSpec } from '../gen/fences.ts';
import { FENCE_ID_KEY, addStoredFence } from '../gen/fenceStore.ts';
import { pieceNode, rubbleNode } from '../edit/breakBrush.ts';
import { brushPiece, wallFrame } from '../gen/brushCut.ts';
import { breakBrush, type BreakPresetId } from '../gen/brushBreak.ts';
import { addSkybox } from '../gen/skybox3d.ts';
import { hash01 } from '../gen/dressing.ts';
import { captureNode } from '../gen/captureStore.ts';
import { ZONE_KEY } from '../gen/captureAreas.ts';
import { trimApart } from '../gen/zoneShapes.ts';
import { standZ } from '../gen/props.ts';
import { cameraSpawnFor } from '../lw/kits.ts';
import { CELL, across, areaAt, areaById, hash, lineDistance, noise, type Beyond, type Layout, type XY } from './model.ts';
import { playOutline } from './border.ts';
import { MAX_RISE, makeRelief } from './relief.ts';
import { edgeLine, setPlayArea } from '../gen/playArea.ts';
import type { Building, Grown, Wall } from './fill.ts';

const APRON = 1024, PATCH = 512;
/** Spacing of the heights and blends worked out for the ground (that of a power 3 patch). */
const STEP = 64;
const WATER = { depth: 128, level: -24, material: 'NATURE/WATER_CANALS_WATER2' };
/** How far a capture point's area reaches (neighbouring ones are trimmed apart). */
const CAPTURE = 768;
/** How much dirt shows through the grass where each filling is (0 to 255). */
const WORN: Record<string, number> = { houses: 45, blocks: 120, sheds: 140, ruins: 160, fields: 110, square: 255 };
const TREES = ['models/props_foliage/tree_deciduous_03a.mdl', 'models/props_foliage/tree_deciduous_03b.mdl'];
const PINE = 'models/props_foliage/tree_pine06.mdl', SMALL_TREE = 'models/props_foliage/mall_tree_medium01.mdl';
const RUBBLE = 'models/props_debris/concrete_debris128pile001a.mdl', BARRIER = 'models/props_c17/concrete_barrier001a.mdl';
const STONE = 'CONCRETE/CONCRETEWALL001A';

/** How high out of bounds ground stands at most (the sky shell goes this much higher), and how thickly it is planted. */
const RISE: Record<Beyond, number> = { woods: 220, hills: 1100, cliffs: 1300 };
const PLANT: Record<Beyond, { step: number; odds: number; pine: number }> = { woods: { step: 170, odds: 0.9, pine: 0.55 }, hills: { step: 440, odds: 0.4, pine: 0.9 }, cliffs: { step: 560, odds: 0.25, pine: 0.7 } };

/** The ground: its height (water lies in hollows) and how much dirt shows, at any place in the layout. */
function ground(l: Layout, grown: Grown, sunk: Pick<StreetPlan, 'under' | 'deep'> | null = null) {
  const n = across(l), half = l.size / 2;
  const fill = new Map(l.areas.map((a) => [a.id, a.fill]));
  const fillOf = (i: number, j: number) => (i >= 0 && j >= 0 && i < n && j < n ? fill.get(l.cells[j * n + i]) : undefined);
  /** The share of water round a place, smoothly between cells: the cells' mask is blurred first so that a shore is a curve, not steps. */
  const soft = new Float32Array(n * n);
  {
    const raw = (a: number, b: number) => (fillOf(a, b) === 'water' ? 1 : 0);
    const w1 = [1, 2, 1];
    const tmp = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      let s = 0, t = 0;
      for (let d = -1; d <= 1; d++) { const k = w1[d + 1]; const a = Math.max(0, Math.min(n - 1, i + d)); s += raw(a, j) * k; t += k; }
      tmp[j * n + i] = s / t;
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      let s = 0, t = 0;
      for (let d = -1; d <= 1; d++) { const k = w1[d + 1]; const b = Math.max(0, Math.min(n - 1, j + d)); s += tmp[b * n + i] * k; t += k; }
      soft[j * n + i] = s / t;
    }
  }
  const wet = (x: number, y: number) => {
    const u = (x + half) / CELL - 0.5, v = (y + half) / CELL - 0.5, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    const at = (a: number, b: number) => soft[Math.max(0, Math.min(n - 1, b)) * n + Math.max(0, Math.min(n - 1, a))];
    return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
  };

  // The lie of the land: the mapper's hills, levelled under what is built, and the out of bounds ground.
  const relief = makeRelief(l, grown), { beyondAt, outShare } = relief;
  // (The street generator's ground is flat, in bounds and out: the land's own hills are not made where it is used.)
  const lift = sunk ? () => 0 : relief.at;

  const m = Math.round((l.size + 2 * APRON) / STEP) + 1, low = -half - APRON;
  const road = new Float32Array(m * m), paved = new Uint8Array(m * m);
  for (const r of grown.roads) {
    if (r.kind === 'none') continue;
    const strength = r.kind === 'road' ? 255 : 170, reach = r.width / 2 + STEP * 1.5;
    for (let s = 1; s < r.pts.length; s++) {
      const [a, b] = [r.pts[s - 1], r.pts[s]];
      const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach - low) / STEP)), i1 = Math.min(m - 1, Math.ceil((Math.max(a[0], b[0]) + reach - low) / STEP));
      const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach - low) / STEP)), j1 = Math.min(m - 1, Math.ceil((Math.max(a[1], b[1]) + reach - low) / STEP));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = lineDistance([a, b], low + i * STEP, low + j * STEP);
        const share = Math.max(0, Math.min(1, (reach - d) / STEP));
        road[j * m + i] = Math.max(road[j * m + i], strength * share);
        // (A road over water is a causeway.)
        if (d < reach) paved[j * m + i] = 1;
      }
    }
  }
  /**
   * How the street ground meets the terrain: the terrain is sunk out of sight under the street's patches (a little way under their
   * edge, so that it does not show beside them, and well down inside where the road is lowered). Elsewhere it is the land's own,
   * which is at the same height as the lots beside the street, so the two meet without a step.
   */
  const streetOffset = (x: number, y: number): number | null => (!sunk ? null : sunk.deep(x, y) ? -16 : sunk.under(x, y) ? -3 : null);
  /** Bases and capture points stand on dry ground. */
  const dry = (x: number, y: number) => l.points.some((p) => Math.hypot(p.x - x, p.y - y) < 384);
  const index = (x: number, y: number) => Math.max(0, Math.min(m - 1, Math.round((y - low) / STEP))) * m + Math.max(0, Math.min(m - 1, Math.round((x - low) / STEP)));
  const terrainHeight = (x: number, y: number) => {
    const f = wet(x, y), up = lift(x, y);
    if (sunk) { const k = streetOffset(x, y); if (k !== null) return up + k; }
    if (f <= 0.5 || paved[index(x, y)] || dry(x, y)) return up;
    return -WATER.depth * Math.min(1, (f - 0.5) * 2) + up;
  };
  /** The ground's height for what stands on it: the street generator's ground is at 0 (its roads a little lower, which nothing stands on). */
  const height = (x: number, y: number) => (sunk && sunk.under(x, y) ? 0 : terrainHeight(x, y));
  const dirt = (x: number, y: number) => {
    const kind = beyondAt(x, y), worn = kind ? { woods: 70, hills: 140, cliffs: 255 }[kind] : WORN[fillOf(Math.floor((x + half) / CELL), Math.floor((y + half) / CELL)) ?? ''] ?? 0;
    return Math.round(Math.max(road[index(x, y)], worn * (0.75 + 0.5 * hash(Math.round(x / 192), Math.round(y / 192), 3))));
  };
  return { height, terrainHeight, dirt: (x: number, y: number) => Math.min(255, dirt(x, y)), fillOf, beyondAt, outShare, relief };
}

/** The water's cells as few rectangles as runs and their like below them give. */
function waterRects(l: Layout, fillOf: (i: number, j: number) => string | undefined): { x0: number; y0: number; x1: number; y1: number }[] {
  const n = across(l), used = new Uint8Array(n * n), out: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const free = (i: number, j: number) => fillOf(i, j) === 'water' && !used[j * n + i];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      if (!free(i, j)) continue;
      let x1 = i + 1;
      while (x1 < n && free(x1, j)) x1++;
      let y1 = j + 1;
      const row = (y: number) => { for (let x = i; x < x1; x++) if (!free(x, y)) return false; return true; };
      while (y1 < n && row(y1)) y1++;
      for (let y = j; y < y1; y++) for (let x = i; x < x1; x++) used[y * n + x] = 1;
      const h = l.size / 2;
      out.push({ x0: i * CELL - h, y0: j * CELL - h, x1: x1 * CELL - h, y1: y1 * CELL - h });
    }
  }
  return out;
}

/**
 * Playerclip floors under the hills of the playable ground, a little below the surface, so that the RTS camera rides
 * over them: runs of cells of the same height (in steps of 32) joined into as few boxes as will do.
 */
function reliefBoxes(l: Layout, relief: ReturnType<typeof makeRelief>, half: number): Box3[] {
  if (!l.heights?.some((v) => v > 1)) return [];
  const n = across(l), tops = new Int32Array(n * n);
  const bad = new Set(l.areas.filter((a) => a.fill === 'outside' || a.fill === 'water').map((a) => a.id));
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      if (bad.has(l.cells[j * n + i])) continue;
      const x0 = i * CELL - half, y0 = j * CELL - half;
      const low = Math.min(...[[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]].map(([u, v]) => relief.at(x0 + u * CELL, y0 + v * CELL)));
      tops[j * n + i] = Math.floor(low / 32) * 32;
    }
  }
  const boxes: Box3[] = [], used = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const top = tops[j * n + i];
      if (top < 32 || used[j * n + i]) continue;
      let i1 = i + 1;
      while (i1 < n && tops[j * n + i1] === top && !used[j * n + i1]) i1++;
      let j1 = j + 1;
      const row = (y: number) => { for (let x = i; x < i1; x++) if (tops[y * n + x] !== top || used[y * n + x]) return false; return true; };
      while (j1 < n && row(j1)) j1++;
      for (let y = j; y < j1; y++) for (let x = i; x < i1; x++) used[y * n + x] = 1;
      boxes.push(new Box3(new Vector3(i * CELL, j * CELL, 0), new Vector3(i1 * CELL, j1 * CELL, top)));
    }
  }
  return boxes;
}

/** The out of bounds cells as few rectangles as runs and their like below them give. */
function outsideRects(l: Layout): { x0: number; y0: number; x1: number; y1: number }[] {
  const ids = new Set(l.areas.filter((a) => a.fill === 'outside').map((a) => a.id));
  return waterRects(l, (i, j) => (i >= 0 && j >= 0 && i < across(l) && j < across(l) && ids.has(l.cells[j * across(l) + i]) ? 'water' : undefined));
}

const snap = (v: number, to: number) => Math.round(v / to) * to;

/** A func_detail of its own, so that what belongs together is picked as one. */
function detail(doc: VmfDocument, solids: KVNode[]): void {
  const e = new KVNode('entity');
  e.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'func_detail'), ...solids, editorBlock('0 180 0'));
  doc.addEntity(e);
}

const RUIN_FLOOR = 'CONCRETE/CONCRETEFLOOR030A';
/** Past this many brushes no more walls are broken (the compiler takes 8192 in all). */
const BREAK_BUDGET = 5500;
const RUIN_BREAKS = ['stepped', 'masonryBreach', 'fallen', 'missing'];

/** Brushes made square to the map about the building's middle, then turned as the building lies. */
function placed(b: Building) {
  const x = Math.round(b.x), y = Math.round(b.y), deg = (b.angle * 180) / Math.PI;
  const c = Math.cos(b.angle), s = Math.sin(b.angle);
  return {
    deg,
    box: (doc: VmfDocument, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, material: string | { top: string; bottom: string; sides: string }) => {
      const node = solidNode(doc, boxFaces(new Vector3(x + x0, y + y0, z0), new Vector3(x + x1, y + y1, z1), material));
      if (Math.abs(deg) > 0.5) turnSolidNode(node, { x, y, deg });
      return node;
    },
    at: (u: number, v: number): [number, number] => [x + u * c - v * s, y + u * s + v * c],
  };
}

const slab = (doc: VmfDocument, p: ReturnType<typeof placed>, w: number, d: number, floor: string) =>
  p.box(doc, -w / 2, -d / 2, -4, w / 2, d / 2, 4, { top: floor, bottom: 'TOOLS/TOOLSNODRAW', sides: floor });

/**
 * Breaks the walls of a stored fence as the Fence tool does when it rebuilds it (breakFence in gen/fenceAction.ts),
 * for a map that is not open in the editor yet.
 */
function breakWalls(doc: VmfDocument, uid: string, how: NonNullable<FenceSpec['break']>): void {
  const wall = doc.entities.find((e) => e.classname === 'func_detail' && e.get(FENCE_ID_KEY) === uid);
  if (!wall) return;
  for (const solid of [...wall.solids]) {
    const f = wallFrame(brushPiece(solid.sides));
    if (!f || f.u1 - f.u0 < 96 || f.z1 - f.z0 < 24) continue;
    const mid = f.along.clone().multiplyScalar((f.u0 + f.u1) / 2).addScaledVector(f.across, (f.t0 + f.t1) / 2);
    const seed = Math.floor(hash01(how.seed, Math.round(mid.x / 8), Math.round(mid.y / 8), Math.round(f.z0)) * 1e6) + 1;
    // (The face the break is laid out on, for the courses of the bricks.)
    const side = f.side !== undefined ? solid.sides[f.side] : undefined;
    const texture = side ? { u: side.uaxis, v: side.vaxis, w: 512, h: 512, material: side.material } : undefined;
    const r = breakBrush(brushPiece(solid.sides), how.preset as BreakPresetId, { seed, amount: how.amount }, 0, texture);
    if (r.pieces.length < 2 && !r.rubble.length) continue;
    const material = side?.material ?? 'BRICK/BRICKWALL001A';
    const pieces = r.pieces.map((p) => pieceNode({ doc }, p, solid)), rubble = r.rubble.map((p) => rubbleNode({ doc }, p, material));
    doc.removeSolid(solid);
    for (const node of [...pieces, ...rubble]) doc.addSolid(node, wall);
  }
}

/**
 * A ruin: its floor and rubble, and its outer walls as two brick brush fences broken by the editor's own break presets,
 * so that they can be broken again, or mended, with the Fence tool.
 */
function ruin(doc: VmfDocument, b: Building, uid: () => string): void {
  const p = placed(b), w = Math.round(b.w / 16) * 16, d = Math.round(b.d / 16) * 16;
  detail(doc, [slab(doc, p, w, d, RUIN_FLOOR)]);
  // Two corners' worth of wall each, with a way in left between them.
  const corners = [[[-0.5, 0.3], [-0.5, -0.5], [0.2, -0.5]], [[0.5, -0.3], [0.5, 0.5], [-0.2, 0.5]]];
  corners.forEach((run, i) => {
    const lot = hash(Math.round(b.x), Math.round(b.y), 60 + i);
    const id = uid(), broken = { preset: RUIN_BREAKS[Math.floor(lot * RUIN_BREAKS.length)], seed: Math.floor(lot * 1e5), amount: 1.6 };
    // (A broken wall is hundreds of brushes: once the map nears what the compiler takes, the rest stand low and whole.)
    const whole = doc.allSolids().length > BREAK_BUDGET;
    fence(doc, run.map(([u, v]) => p.at(u * w, v * d)), 'wall', id, { style: 'wallBrick', height: whole ? 96 : HEIGHT, cap: false, ...(whole ? {} : { break: broken }) });
    if (!whole) breakWalls(doc, id, broken);
  });
  for (const [u, v] of [[-0.24, 0.18], [0.28, -0.22]]) {
    const [x, y] = p.at(u * w, v * d);
    doc.addEntity(entity(doc, 'prop_static', new Vector3(Math.round(x), Math.round(y), 14), { model: RUBBLE, angles: `0 ${Math.round(hash(Math.round(x), Math.round(y)) * 359)} 0`, solid: '6' }));
  }
}

/** The editor's own house generator: made square to the map, then turned about its middle. */
function detailedHouse(doc: VmfDocument, b: Building, i: number): void {
  const x = snap(b.x, 64), y = snap(b.y, 64), w = Math.max(256, snap(b.w, 128)) / 2, d = Math.max(256, snap(b.d, 128)) / 2;
  const footprint = [new Vector2(x - w, y - d), new Vector2(x + w, y - d), new Vector2(x + w, y + d), new Vector2(x - w, y + d)];
  const made = interiorHouse(doc, footprint, 0, {
    seed: 1 + Math.floor(hash(x, y, i) * 1e6), storeys: 1, porch: false, furnish: 'sparse', lights: false, weathering: 0.3, style: b.look === 'shed' ? 'outbuilding' : undefined, wideDoors: b.look === 'shed',
  });
  const turn = { x, y, deg: (b.angle * 180) / Math.PI };
  if (Math.abs(turn.deg) > 0.5) for (const n of [...made.world, ...made.detail]) turnSolidNode(n, turn);
  for (const n of made.world) doc.addSolid(n);
  detail(doc, made.detail);
  for (const e of made.entities) {
    const t = Math.abs(turn.deg) > 0.5 ? turnEntity(e, turn) : e;
    doc.addEntity(entity(doc, t.classname, t.origin, t.keys));
  }
}

/** A landmark as a model the game has: its origin so that it stands on the ground. */
const LANDMARKS = {
  watertower: ['models/props_buildings/watertower_001c.mdl', 202],
  tank: ['models/props_wasteland/coolingtank01.mdl', 99],
  statue: ['models/props_c17/gravestone_statue001a.mdl', 93],
} as const;

function landmark(doc: VmfDocument, what: keyof typeof LANDMARKS, x: number, y: number, z: number): void {
  const [model, up] = LANDMARKS[what];
  doc.addEntity(entity(doc, 'prop_static', new Vector3(Math.round(x), Math.round(y), z + up), { model, angles: '0 0 0', solid: '6' }));
}

function fence(doc: VmfDocument, pts: XY[], kind: Wall['kind'], uid: string, more: Partial<FenceSpec> = {}): void {
  // (Brush walls only: none of the styles with wall models.)
  const how: Partial<FenceSpec> = kind === 'fence' ? { mode: 'model', model: 'chainlink' } : { mode: 'brush', style: kind === 'wall' ? 'wallTall' : 'wallBlocksLow' };
  addStoredFence(doc, {
    ...DEFAULT_FENCE, ...fencePatch(DEFAULT_FENCE, how), ...more, uid,
    points: pts.map(([x, y]) => ({ x: Math.round(x), y: Math.round(y), z: 0 })),
    links: pts.slice(1).map((_, i) => ({ from: i, to: i + 1 })),
  });
}

/** Wall pieces that follow on from each other, as one run of points. */
function runs(walls: Wall[]): { kind: Wall['kind']; pts: XY[] }[] {
  const out: { kind: Wall['kind']; pts: XY[] }[] = [];
  for (const w of walls) {
    const last = out[out.length - 1], end = last?.pts[last.pts.length - 1];
    if (last && last.kind === w.kind && Math.hypot(end[0] - w.a[0], end[1] - w.a[1]) < 1) last.pts.push(w.b);
    else out.push({ kind: w.kind, pts: [w.a, w.b] });
  }
  // (Very short steps make no sense to build.)
  for (const r of out) r.pts = r.pts.filter((p, i) => i === 0 || Math.hypot(p[0] - r.pts[i - 1][0], p[1] - r.pts[i - 1][1]) > 48);
  return out.filter((r) => r.pts.length > 1);
}

export function buildMap(l: Layout, grown: Grown): VmfDocument {
  const half = l.size / 2;
  // An imported place's roads are streets, as the Streets tool makes them, when the generator can build them.
  const streets = l.imported ? planStreets(l) : null;
  const g = ground(l, grown, streets);
  // Ground, water, sun, sky and boundary are laid out from the corner, then moved so that the map is centred.
  const base = VmfDocument.empty();
  base.world.set('skyname', 'sky_day01_01');
  const solids: KVNode[] = [], ents: KVNode[] = [];
  const heightAt = (x: number, y: number) => g.terrainHeight(x - half, y - half), dirtAt = (x: number, y: number) => g.dirt(x - half, y - half);
  // (Where the street generator's ground lies over the whole of a patch, no terrain is made: it would only be a grid under it.)
  // (Along the very rim the ground stops at the outer street's edge, so a patch there is dropped when its middle is under the street.)
  const covered = (x: number, y: number) => !!streets && (Array.from({ length: 25 }, (_, k) => [x + (k % 5) * (PATCH / 4) - half, y + Math.floor(k / 5) * (PATCH / 4) - half]).every(([px, py]) => streets.under(px, py))
    || (Math.max(Math.abs(x + PATCH / 2 - half), Math.abs(y + PATCH / 2 - half)) > half + APRON - PATCH * 1.5 && streets.under(x + PATCH / 2 - half, y + PATCH / 2 - half))
    // (And the four corners, which lie past the rounded corner of that street.)
    || (Math.min(Math.abs(x + PATCH / 2 - half), Math.abs(y + PATCH / 2 - half)) > half + APRON - PATCH * 2.5));
  for (let y = -APRON; y < l.size + APRON; y += PATCH) for (let x = -APRON; x < l.size + APRON; x += PATCH) if (!covered(x, y)) solids.push(terrainPatch(base, x, y, PATCH, 'NATURE/BLENDGRASSDIRT01', heightAt, dirtAt));
  for (const r of waterRects(l, g.fillOf)) {
    solids.push(solidNode(base, boxFaces(new Vector3(r.x0 + half, r.y0 + half, -WATER.depth - 16), new Vector3(r.x1 + half, r.y1 + half, WATER.level),
      { top: WATER.material, bottom: 'TOOLS/TOOLSNODRAW', sides: 'TOOLS/TOOLSNODRAW' })));
  }
  const kinds = new Set(l.areas.filter((a) => a.fill === 'outside').map((a) => a.beyond ?? 'woods'));
  const rise = Math.max(0, ...[...kinds].map((k) => RISE[k]), l.heights?.some((v) => v > 1) ? MAX_RISE : 0);
  addEnvironment(base, solids, ents, { width: l.size, height: l.size, apron: APRON, maxHeight: 768 + rise, sunYaw: 45, fogColor: '185 195 205', lowest: -WATER.depth - 32,
    // (Nothing walks onto out of bounds ground: it is walled off to the top of the shell, in the boundary itself.)
    cameraGround: [
      ...(streets ? [] : reliefBoxes(l, g.relief, half)),
      ...outsideRects(l).map((r) => new Box3(new Vector3(r.x0 + half, r.y0 + half, -64), new Vector3(r.x1 + half, r.y1 + half, 768 + rise + 256))),
    ] });
  const doc = finishDoc(base, solids, ents, new Vector3(-half, -half, 0));

  // Buildings, then what closes things off: both are stored as the editor's tools store them.
  let fences = 0;
  const uid = () => `lay${String(fences++).padStart(3, '0')}`;
  grown.buildings.forEach((b, i) => {
    const inside = areaAt(l, b.x, b.y).inside ?? 'mixed';
    if (b.look === 'ruin') ruin(doc, b, uid);
    else if (inside === 'detailed') detailedHouse(doc, b, i);
    else {
      const design = designOf(b, inside);
      addBuilding(doc, planBuilding(design), design, { x: b.x, y: b.y, angle: (b.angle * 180) / Math.PI });
    }
  });
  if (streets) addStreets(doc, streets.net);
  for (const r of runs(grown.walls)) fence(doc, r.pts, r.kind, uid());

  // Tanks as a water tower and a cooling tank; a square's monument as a statue on a stone base.
  grown.rounds.forEach((t, i) => {
    if (!t.monument) { landmark(doc, i % 2 ? 'tank' : 'watertower', t.x, t.y, 0); return; }
    const ring = Array.from({ length: 8 }, (_, k) => new Vector2(Math.round(t.x + Math.cos((k / 8) * Math.PI * 2) * 96), Math.round(t.y + Math.sin((k / 8) * Math.PI * 2) * 96)));
    detail(doc, [solidNode(doc, prismFaces(ring, 0, 48, { top: STONE, bottom: STONE, sides: STONE }))]);
    landmark(doc, 'statue', t.x, t.y, 48);
  });

  const prop = (model: string, x: number, y: number, yaw: number) => doc.addEntity(entity(doc, 'prop_static',
    new Vector3(Math.round(x), Math.round(y), standZ(model, Math.round(g.height(x, y)))), { model, angles: `0 ${Math.round(yaw)} 0`, solid: '6' }));
  for (const t of grown.trees) {
    if (g.height(t.x, t.y) < 0) continue;
    const lot = hash(Math.round(t.x), Math.round(t.y), 9);
    prop(t.pine ? PINE : t.r < 126 ? SMALL_TREE : TREES[lot < 0.5 ? 0 : 1], t.x, t.y, lot * 359);
  }
  // Out of bounds ground is planted: trees thick in woods, a few pines on hills, scattered ones on cliffs.
  if (kinds.size) {
    for (const kind of kinds) {
      const cfg = PLANT[kind];
      for (let y = -half - APRON / 2; y < half + APRON / 2; y += cfg.step) {
        for (let x = -half - APRON / 2; x < half + APRON / 2; x += cfg.step) {
          const px = x + (hash(Math.round(x), Math.round(y), 71) - 0.5) * cfg.step, py = y + (hash(Math.round(x), Math.round(y), 72) - 0.5) * cfg.step;
          if (g.beyondAt(px, py) !== kind || g.outShare(px, py) < 0.7 || hash(Math.round(px), Math.round(py), 73) > cfg.odds) continue;
          // (Clearings, where the noise is low.)
          if (kind === 'woods' && noise(px / 1100, py / 1100, 47) < 0.3) continue;
          const lot = hash(Math.round(px), Math.round(py), 74);
          prop(lot < cfg.pine ? PINE : lot < 0.8 ? SMALL_TREE : TREES[lot < 0.9 ? 0 : 1], px, py, lot * 359);
        }
      }
    }
  }
  for (const v of grown.cover) {
    const yaw = (v.angle * 180) / Math.PI;
    if (v.rubble) { prop(RUBBLE, v.x, v.y, yaw); continue; }
    const count = Math.max(1, Math.round(v.w / 128));
    for (let i = 0; i < count; i++) { const d = ((i + 0.5) / count - 0.5) * v.w; prop(BARRIER, v.x + Math.cos(v.angle) * d, v.y + Math.sin(v.angle) * d, yaw + 90); }
  }

  // Bases with their scrap, and the capture points with their areas.
  const points = l.show.points ? l.points : [];
  points.filter((p) => p.kind === 'spawn').forEach((p, i) => {
    const x = Math.round(p.x), y = Math.round(p.y), yaw = Math.round((Math.atan2(-y, -x) * 180) / Math.PI);
    doc.addEntity(entity(doc, 'info_start_wars', new Vector3(x, y, 8), { angles: `0 ${yaw} 0`, ownernumber: String(2 + i), spawnflags: '0' }));
    doc.addEntity(entity(doc, 'info_player_wars', cameraSpawnFor(new Vector3(x, y, 0)), { angles: '65 135 0', ownernumber: String(2 + i) }));
    for (const turn of [-70, 0, 70]) {
      const a = ((yaw + 180 + turn) * Math.PI) / 180;
      doc.addEntity(entity(doc, 'scrap_marker_small', new Vector3(Math.round(x + Math.cos(a) * 320), Math.round(y + Math.sin(a) * 320), 0),
        { angles: `0 ${yaw} 0`, autoconstruct: '1', constructed: '2', unittype: 'scrap_marker_small' }));
    }
  });
  const zones = trimApart(points.filter((p) => p.kind === 'capture').map((p, i) => ({
    id: i + 1, name: String(i + 1), flag: [Math.round(p.x), Math.round(p.y)] as [number, number],
    poly: Array.from({ length: 16 }, (_, k): [number, number] => [
      Math.round(Math.max(-half, Math.min(half, p.x + Math.cos((k / 16) * Math.PI * 2) * CAPTURE))),
      Math.round(Math.max(-half, Math.min(half, p.y + Math.sin((k / 16) * Math.PI * 2) * CAPTURE))),
    ]),
  })));
  for (const z of zones) {
    const name = z.name!;
    doc.addEntity(entity(doc, 'control_point', new Vector3(z.flag[0], z.flag[1], 8), {
      targetname: name, angles: '0 0 0', ownernumber: '0', autoconstruct: '1', CaptureTime: '15.0', constructed: '2',
      constructprogress: '0.0', constructtime: '5.0', unittype: 'unit_unknown', [ZONE_KEY]: String(z.id),
    }));
    const trigger = new KVNode('entity'), mat = 'TOOLS/TOOLSTRIGGER';
    trigger.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'trigger_capture_area'), new KVPair('control_point', name),
      new KVPair('spawnflags', '3'), new KVPair('StartDisabled', '0'), new KVPair(ZONE_KEY, String(z.id)),
      solidNode(doc, prismFaces(z.poly.map((p) => new Vector2(p[0], p[1])), -24, 376, { top: mat, bottom: mat, sides: mat })), editorBlock());
    doc.addEntity(trigger);
  }
  if (zones.length) doc.addEntity(captureNode(doc, zones));

  // Overrun: a manager in the middle, and waves that come in from the rim, facing the middle.
  if (l.mode === 'overrun') {
    doc.addEntity(entity(doc, 'overrun_manager', new Vector3(0, -256, Math.round(g.height(0, -256)) + 64), { targetname: 'overrun_manager', angles: '0 0 0', InDoor: '0', spawnflags: '0', wavetype: 'antlions' }));
    const rim = playOutline(l) ?? [[-half * 0.8, -half * 0.8], [half * 0.8, -half * 0.8], [half * 0.8, half * 0.8], [-half * 0.8, half * 0.8]];
    const lengths = rim.map((p, i) => Math.hypot(rim[(i + 1) % rim.length][0] - p[0], rim[(i + 1) % rim.length][1] - p[1])), total = lengths.reduce((a, b) => a + b, 0);
    for (let w = 0; w < 6; w++) {
      let at = ((w + 0.5) / 6) * total, i = 0;
      while (at > lengths[i]) at -= lengths[i++];
      const a = rim[i], b = rim[(i + 1) % rim.length], t = at / (lengths[i] || 1);
      // (A little way in from the outline.)
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, len = Math.hypot(x, y) || 1, px = Math.round(x - (x / len) * 256), py = Math.round(y - (y / len) * 256);
      const yaw = (Math.round((Math.atan2(-py, -px) * 180) / Math.PI) + 360) % 360;
      doc.addEntity(entity(doc, 'overrun_wave_spawnpoint', new Vector3(px, py, Math.round(g.height(px, py)) + 16), { targetname: `wave_spawn${w + 1}`, angles: `0 ${yaw} 0`, StartDisabled: '0', Priority: '0', MaxRadius: '0' }));
    }
  }

  // The playable area, as the editor keeps it: the biggest piece that is not out of bounds, inside the whole sheet.
  const play = playOutline(l);
  if (play && kinds.size) {
    const e = half + APRON;
    setPlayArea(doc, { play, edge: [[-e, -e], [e, -e], [e, e], [-e, e]], apron: APRON });
  }
  if (l.sky && l.sky !== 'none') addSkybox(doc, { sides: { n: l.sky, e: l.sky, s: l.sky, w: l.sky }, seed: 1 }, edgeLine(doc) ?? undefined);

  // (Read again, so that everything that looks into the document sees what was added.)
  return VmfDocument.parse(doc.serialize());
}

/** Whether a filled area is there to build at all. */
export const buildable = (l: Layout): boolean => l.cells.some((id) => id && !!areaById(l, id)) || !!l.imported?.buildings.length;
