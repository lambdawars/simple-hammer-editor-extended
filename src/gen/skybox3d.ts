/**
 * A 3D skybox that is made and edited at full size around the map, and shrunk when the map is compiled.
 *
 * In the editor the scenery simply lies beyond the map's edge: the *line*, kept on one `info_target`
 * (`she_skybox3d`). Any brush or model whose middle is past the line is scenery, whether it was generated or made by
 * hand. `shrinkSkybox` (run by the compile, never on the saved map) scales all of it to 1/16, puts it in a sealed room
 * under the map and adds the `sky_camera`.
 */
import { Box3, Vector3 } from 'three';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import { VmfDocument, type MapEntity, type MapSolid } from '../vmf/map.ts';
import { buildBrushFaces } from '../geom/brush.ts';
import { boxFaces, solidNode } from '../edit/brushes.ts';
import { entity, shellSolids, terrainPatch } from './layout.ts';
import { encodeIds, idTest } from './buildingStore.ts';

export type Backdrop = 'none' | 'forest' | 'city' | 'coast';
export type Side = 'n' | 'e' | 's' | 'w';
export const BACKDROPS: [Backdrop, string, string][] = [
  ['none', 'None', 'Nothing on this side'],
  ['forest', 'Forest', 'Ground rising into wooded hills'],
  ['city', 'City', 'Rows of buildings, taller further out'],
  ['coast', 'Coast', 'Water to the horizon, with islands'],
];
export const SIDES: [Side, string][] = [['n', 'North'], ['e', 'East'], ['s', 'South'], ['w', 'West']];

export const MARKER = 'she_skybox3d';
const LINE_KEY = 'she_sky_line', SIDES_KEY = 'she_sky_sides', SEED_KEY = 'she_sky_seed', MADE_KEY = 'she_sky_made';
/** Key on the generated entities, so that making it again takes away only what was generated. */
const MADE_TAG = 'she_sky';

export const SCALE = 16;
/** How far the generated scenery reaches past the line, and the size of the ground patches near the map. */
const FAR = 24576, PATCH = 2048, OUTER = 6144;
const NODRAW = 'TOOLS/TOOLSNODRAW', SKY = 'TOOLS/TOOLSSKYBOX';
const WATER = 'NATURE/WATER_CANALS_WATER2';
const TREES = [
  'models/props_foliage/tree_pine_card_cluster_01_skybox.mdl',
  'models/props_foliage/tree_pine_card_cluster_02_skybox.mdl',
  'models/props_foliage/tree_deciduous_card_01_skybox.mdl',
];
const FACADES = ['BUILDING_TEMPLATE/BUILDING_TEMPLATE012B', 'BUILDING_TEMPLATE/BUILDING_TEMPLATE002B', 'BUILDING_TEMPLATE/BUILDING_TEMPLATE003E'];
/** Models made for skyboxes (besides those named so): the only ones that can stand in one. */
const SKY_MODEL = /_skybox[^/]*\.mdl$|props_buildings\/(long_building|short_building|row_industrial|row_res|row_corner|project_building)/i;

/** Texture cards laid round the map to give the skyline depth. */
interface CardTex { material: string; w: number; h: number }
const CARD = {
  mtnA: { material: 'nature/mountainrange_far_02a', w: 1024, h: 256 },
  mtnB: { material: 'nature/mountainrange_far_02b', w: 1024, h: 256 },
  mtnC: { material: 'nature/mountainrange_far_02c', w: 1024, h: 256 },
  mtnD: { material: 'nature/mountainrange_far_02d', w: 1024, h: 512 },
  treeline: { material: 'nature/treeline001a', w: 512, h: 512 },
  cliff: { material: 'nature/trees_skybox01', w: 512, h: 256 },
  ruin: { material: 'effects/building_card01', w: 512, h: 512 },
} as const satisfies Record<string, CardTex>;
const CARD_THICK = 48;
/** Skybox building models placed round a city side (x, y, z size before modelscale 16). */
const SKY_PROPS = [
  'models/props_buildings/project_building02_skybox.mdl',
  'models/props_canal/refinery_01_skybox.mdl',
  'models/props_canal/refinery_05_skybox.mdl',
  'models/props_buildings/short_building001a.mdl',
  'models/props_buildings/long_building001a.mdl',
  'models/props_buildings/row_industrial_cluster.mdl',
];
const ROW_MODEL = 'models/props_buildings/row_res_2_fullscale.mdl';
const FACTORY_MODEL = 'models/props_buildings/factory_skybox001a.mdl';
const TOWER_MODEL = 'models/props_radiostation/radio_antenna01_skybox.mdl';

/** The line: the rectangle of the playable map. */
export interface Line { x0: number; y0: number; x1: number; y1: number }
export interface SkyboxSpec { sides: Record<Side, Backdrop>; seed: number }

export const skyboxMarker = (doc: VmfDocument): MapEntity | null => doc.entities.find((e) => e.classname === 'info_target' && e.get(LINE_KEY) !== undefined) ?? null;

export function skyboxLine(doc: VmfDocument): Line | null {
  const n = skyboxMarker(doc)?.get(LINE_KEY)?.split(' ').map(Number);
  return n?.length === 4 && n.every(Number.isFinite) ? { x0: n[0], y0: n[1], x1: n[2], y1: n[3] } : null;
}

export function skyboxSpec(doc: VmfDocument): SkyboxSpec | null {
  const e = skyboxMarker(doc), list = e?.get(SIDES_KEY)?.split(' ') as Backdrop[] | undefined;
  return e && list?.length === 4 ? { sides: { n: list[0], e: list[1], s: list[2], w: list[3] }, seed: Number(e.get(SEED_KEY)) || 1 } : null;
}

const tool = (s: MapSolid) => s.sides.every((side) => /^tools\//i.test(side.material));
function boundsOf(s: MapSolid): Box3 {
  const box = new Box3();
  for (const f of buildBrushFaces(s)) for (const v of f.verts) box.expandByPoint(v);
  return box;
}
const past = (l: Line, x: number, y: number) => x < l.x0 || x > l.x1 || y < l.y0 || y > l.y1;

/** Whether a brush is scenery: something seen (not a tool brush) with its middle past the line. */
export function isSceneryBrush(line: Line, s: MapSolid): boolean {
  if (tool(s)) return false;
  // (Average of the plane points lies inside a convex brush and is much cheaper than building all faces.)
  const c = new Vector3();
  let n = 0;
  for (const side of s.sides) for (const p of side.plane) { c.add(p); n++; }
  if (n) c.divideScalar(n);
  return past(line, c.x, c.y);
}
export const isSceneryProp = (line: Line, e: MapEntity): boolean => !e.solids.length && /^prop_/.test(e.classname) && !!e.origin && past(line, e.origin.x, e.origin.y);

/** The playable map's rectangle: what is seen of it, without the scenery. */
export function mapLine(doc: VmfDocument): Line | null {
  const old = skyboxLine(doc);
  const box = new Box3();
  for (const s of doc.allSolids()) if (!tool(s) && !(old && isSceneryBrush(old, s))) box.union(boundsOf(s));
  return box.isEmpty() ? null : { x0: Math.round(box.min.x), y0: Math.round(box.min.y), x1: Math.round(box.max.x), y1: Math.round(box.max.y) };
}

// --- Making it --------------------------------------------------------------------------------------------------

const hash = (...n: number[]) => {
  let h = 2166136261;
  for (const v of n) h = Math.imul(h ^ (Math.round(v) | 0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
function noise(x: number, y: number, salt: number): number {
  const i = Math.floor(x), j = Math.floor(y), ease = (t: number) => t * t * (3 - 2 * t), mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const at = (a: number, b: number) => hash(a, b, salt), fx = ease(x - i), fy = ease(y - j);
  return mix(mix(at(i, j), at(i + 1, j), fx), mix(at(i, j + 1), at(i + 1, j + 1), fx), fy);
}
const smooth = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };

/** The ground's height past one side, `d` out from the line. */
function rise(kind: Backdrop, d: number, x: number, y: number, seed: number): number {
  if (kind === 'forest') {
    const big = noise(x / 5200, y / 5200, seed);
    const roll = noise(x / 2200, y / 2200, seed + 3);
    return smooth((d - 256) / (FAR - 256)) * (900 + big * 3600 + roll * 900);
  }
  if (kind === 'coast') return coastRise(d, x, y, seed);
  return 0;
}

/** Low shore falling into water, with scattered islands and headlands far out. */
function coastRise(d: number, x: number, y: number, seed: number): number {
  const shore = -260 * smooth(d / 1600);
  const island = smooth((noise(x / 6800, y / 6800, seed + 1) - 0.55) / 0.2);
  const ridge = noise(x / 3100, y / 3100, seed + 2);
  const far = smooth((d - 3000) / 5000);
  const hills = smooth((d - 9000) / 11000) * (noise(x / 8000, y / 8000, seed + 4) * 1600);
  return shore + far * island * (1350 + ridge * 2500) + hills;
}

/** One vertical card brush facing the map, with the texture mapped once across it. */
function cardSolid(doc: VmfDocument, axis: 'x' | 'y', from: number, to: number, at: number, z0: number, z1: number, tex: CardTex): KVNode {
  const min = axis === 'x' ? new Vector3(from, at - CARD_THICK / 2, z0) : new Vector3(at - CARD_THICK / 2, from, z0);
  const max = axis === 'x' ? new Vector3(to, at + CARD_THICK / 2, z1) : new Vector3(at + CARD_THICK / 2, to, z1);
  const faces = boxFaces(min, max, tex.material);
  const span = Math.max(1, to - from);
  const uScale = span / tex.w;
  const u = { axis: axis === 'x' ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0), shift: -from / uScale, scale: uScale };
  const vScale = Math.max(1, z1 - z0) / tex.h;
  const v = { axis: new Vector3(0, 0, -1), shift: z1 / vScale, scale: vScale };
  for (const f of faces) { f.u = u; f.v = v; }
  return solidNode(doc, faces, '0 180 220');
}

/** The scenery's brushes and entities for a map whose edge is `line`, not yet added to the document. */
export function sceneryOf(doc: VmfDocument, line: Line, spec: SkyboxSpec, ground: string): { solids: KVNode[]; entities: KVNode[] } {
  const { x0, y0, x1, y1 } = line, { sides, seed } = spec;
  const solids: KVNode[] = [], entities: KVNode[] = [];
  const outX = (x: number) => Math.max(x0 - x, x - x1, 0), outY = (y: number) => Math.max(y0 - y, y - y1, 0);
  const sideX = (x: number): Backdrop => (x < (x0 + x1) / 2 ? sides.w : sides.e), sideY = (y: number): Backdrop => (y < (y0 + y1) / 2 ? sides.s : sides.n);
  /** Even across the corners, and nothing at the line itself, so that it meets the map's ground. */
  const height = (x: number, y: number) => {
    const dx = outX(x), dy = outY(y);
    return dx + dy ? (rise(sideX(x), dx, x, y, seed) * dx + rise(sideY(y), dy, x, y, seed) * dy) / (dx + dy) : 0;
  };
  const at = (side: Side, along: number, d: number): [number, number] =>
    side === 'n' ? [along, y1 + d] : side === 's' ? [along, y0 - d] : side === 'e' ? [x1 + d, along] : [x0 - d, along];
  const span = (side: Side, d: number): [number, number] =>
    side === 'n' || side === 's' ? [x0 - d - 512, x1 + d + 512] : [y0 - d - 512, y1 + d + 512];
  const yawOf = (side: Side): number => (side === 'n' ? 0 : side === 's' ? 180 : side === 'e' ? -90 : 90);
  /** Lays a vertical panel along one side, `d` beyond the line. */
  const sideCard = (side: Side, from: number, to: number, d: number, z0: number, z1: number, tex: CardTex) => {
    const level = side === 'n' || side === 's';
    if (level) solids.push(cardSolid(doc, 'x', from, to, side === 'n' ? y1 + d : y0 - d, z0, z1, tex));
    else solids.push(cardSolid(doc, 'y', from, to, side === 'e' ? x1 + d : x0 - d, z0, z1, tex));
  };
  const prop = (model: string, x: number, y: number, z: number, yaw: number): void => {
    entities.push(entity(doc, 'prop_static', new Vector3(Math.round(x), Math.round(y), Math.round(z)), {
      model, angles: `0 ${Math.round(yaw)} 0`, modelscale: String(SCALE), solid: '0', [MADE_TAG]: '1',
    }));
  };

  // --- Ground: breakpoints close to the map, coarser patches far out for the mountains and hills.
  const breaks = (lo: number, hi: number) => {
    const inner = Math.max(1, Math.ceil((hi - lo) / PATCH)), ring = Math.ceil(FAR / OUTER);
    return [
      ...Array.from({ length: ring }, (_, i) => lo - FAR + i * OUTER),
      ...Array.from({ length: inner + 1 }, (_, i) => Math.round(lo + ((hi - lo) * i) / inner)),
      ...Array.from({ length: ring }, (_, i) => hi + (i + 1) * OUTER),
    ];
  };
  const xs = breaks(x0, x1), ys = breaks(y0, y1);
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < ys.length; j++) {
      const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2, dx = outX(cx), dy = outY(cy);
      if (!dx && !dy) continue;
      if (!((dx && sideX(cx) !== 'none') || (dy && sideY(cy) !== 'none'))) continue;
      solids.push(terrainPatch(doc, xs[i], ys[j], xs[i + 1] - xs[i], ground, height, () => 0, 3, 0, ys[j + 1] - ys[j]));
    }
  }

  const water = (a: number, b: number, c: number, d: number) => solids.push(solidNode(doc, boxFaces(new Vector3(a, b, -256), new Vector3(c, d, -24), { top: WATER, bottom: NODRAW, sides: NODRAW })));
  if (sides.n === 'coast') water(x0 - FAR, y1, x1 + FAR, y1 + FAR);
  if (sides.s === 'coast') water(x0 - FAR, y0 - FAR, x1 + FAR, y0);
  // (East and west take the corners the north and south strips do not.)
  for (const [kind, a, b] of [[sides.e, x1, x1 + FAR], [sides.w, x0 - FAR, x0]] as const) {
    if (kind === 'coast') water(a, sides.s === 'coast' ? y0 : y0 - FAR, b, sides.n === 'coast' ? y1 : y1 + FAR);
  }

  // --- Backdrop cards: two overlapping mountain layers round the horizon of every side.
  const mountainWall = (side: Side, n: number, texes: CardTex[], distMul: number, maxFrac: number) => {
    const d = Math.round(FAR * distMul);
    const [from, to] = span(side, d);
    const total = to - from;
    const parts = Math.max(1, Math.round(total / (FAR * 1.35)));
    const cardW = total / parts;
    for (let i = 0; i < parts; i++) {
      const tex = texes[Math.floor(hash(seed, n, i, 71) * texes.length) % texes.length];
      const ratio = tex.w / tex.h;
      const h = Math.min(FAR * maxFrac, Math.max(FAR * 0.16, cardW / ratio)) * (0.9 + hash(seed, n, i, 72) * 0.18);
      const a = from + i * cardW - (i ? 700 : 0), b = from + (i + 1) * cardW + (i < parts - 1 ? 700 : 0);
      sideCard(side, a, b, d + Math.round((hash(seed, n, i, 73) - 0.5) * 512), -512, -512 + Math.round(h), tex);
    }
  };

  /** A wall of tree-line cards following the side, buried a little into the rising ground. */
  const treeLine = (side: Side, n: number, distMul: number, panelH: number) => {
    const d = Math.round(FAR * distMul);
    const [from, to] = span(side, d);
    let along = from + hash(seed, n, 81) * panelH;
    for (let i = 0; along < to; i++) {
      const h = panelH * (0.82 + hash(seed, n, i, 82) * 0.42);
      const w = h * CARD.treeline.w / CARD.treeline.h;
      const dd = d + Math.round((hash(seed, n, i, 83) - 0.5) * 700);
      const [cx, cy] = at(side, along + w / 2, dd);
      const base = height(cx, cy);
      const z0 = base - h * 0.28;
      sideCard(side, along, along + w, dd, z0, z0 + h, CARD.treeline);
      along += w * (0.72 + hash(seed, n, i, 84) * 0.16);
    }
  };

  /** Grass-covered rock and pines running along the coast as broken headlands with open bays between. */
  const cliffLine = (side: Side, n: number, layer: number, distMul: number, panelH: number, gap: number) => {
    const d = Math.round(FAR * distMul);
    const [from, to] = span(side, d);
    let along = from + hash(seed, n, layer, 91) * panelH;
    for (let i = 0; along < to; i++) {
      const h = panelH * (0.8 + hash(seed, n, layer, i, 92) * 0.45);
      const w = h * CARD.cliff.w / CARD.cliff.h;
      if (hash(seed, n, layer, i, 93) >= gap) {
        const dd = d + Math.round((hash(seed, n, layer, i, 94) - 0.5) * 900);
        const [cx, cy] = at(side, along + w / 2, dd);
        const base = Math.max(height(cx, cy), -160);
        const z0 = base - h * 0.22;
        sideCard(side, along, along + w, dd, z0, z0 + h, CARD.cliff);
      }
      along += w * 0.72;
    }
  };
  const coastSide = (side: Side, n: number) => {
    cliffLine(side, n, 0, 0.31, 2300, 0.26);
    cliffLine(side, n, 1, 0.56, 4200, 0.44);
  };

  // --- Forest: card tree-lines up the hills, backed by real tree-card models for parallax.
  const forestSide = (side: Side, n: number) => {
    treeLine(side, n, 0.30, 2300);
    treeLine(side, n, 0.56, 3900);
    const rows = [1300, 2900, 5000, 7600, 11000];
    rows.forEach((d, row) => {
      const [from, to] = span(side, d);
      const step = 2600 + row * 520;
      for (let along = from + hash(seed, n, row, 11) * step, i = 0; along <= to; along += step, i++) {
        const lot = (k: number) => hash(seed, n, row, i, k + 10);
        const dd = d + (lot(2) - 0.5) * 600;
        const [x, y] = at(side, along + (lot(1) - 0.5) * 600, dd);
        if (height(x, y) < -60) continue;
        const level = side === 'n' || side === 's';
        // (The cards' long side lies along y, so it is turned to run along a north or south edge.)
        prop(TREES[Math.floor(lot(3) * TREES.length)], x, y, height(x, y) - 32, (level ? 90 : 0) + (lot(4) < 0.5 ? 180 : 0));
      }
    });
  };

  // --- City: tall facade rows, detailed model landmarks, a long distant terrace and ruin cards.
  const CITY_ROWS = [
    { d: 1200, step: 1950, w: [720, 1180], deep: [520, 860], h: [448, 1344] },
    { d: 3000, step: 2850, w: [1000, 1850], deep: [700, 1200], h: [1152, 3072] },
    { d: 6000, step: 4200, w: [1650, 2850], deep: [1150, 1900], h: [2304, 5504] },
    { d: 9300, step: 5700, w: [2600, 4300], deep: [1750, 2950], h: [3904, 8640] },
  ];
  const citySide = (side: Side, n: number) => {
    const level = side === 'n' || side === 's';
    CITY_ROWS.forEach((row, ri) => {
      const [from, to] = span(side, row.d);
      for (let along = from + hash(seed, n, ri, 101) * row.step, i = 0; along <= to; along += row.step, i++) {
        const lot = (k: number) => hash(seed, n, ri, i, k + 100);
        const [x, y] = at(side, along + (lot(1) - 0.5) * row.step * 0.35, row.d + (lot(2) - 0.5) * 520);
        const wide = row.w[0] + lot(3) * (row.w[1] - row.w[0]);
        const deep = row.deep[0] + lot(4) * (row.deep[1] - row.deep[0]);
        const tall = Math.round((row.h[0] + lot(5) * (row.h[1] - row.h[0])) / 64) * 64;
        const [w, h] = level ? [wide, deep] : [deep, wide];
        const top = lot(7) < 0.3 ? 'CONCRETE/CONCRETEFLOOR001A' : 'CONCRETE/CONCRETEWALL001A';
        solids.push(solidNode(doc, boxFaces(
          new Vector3(Math.round(x - w / 2), Math.round(y - h / 2), -16),
          new Vector3(Math.round(x + w / 2), Math.round(y + h / 2), tall),
          { top, bottom: NODRAW, sides: FACADES[Math.floor(lot(6) * FACADES.length)] },
        )));
      }
    });
    const sideLo = level ? x0 : y0, sideHi = level ? x1 : y1, len = sideHi - sideLo;
    const place = (model: string, frac: number, d: number, yaw = yawOf(side)) => {
      const [x, y] = at(side, sideLo + len * frac, d);
      prop(model, x, y, height(x, y), yaw);
    };
    // Detailed mid-distance landmarks between the rows.
    for (let k = 0; k < 5; k++) {
      const model = SKY_PROPS[Math.floor(hash(seed, n, k, 111) * SKY_PROPS.length) % SKY_PROPS.length];
      const frac = 0.08 + 0.84 * ((k + 0.3 + hash(seed, n, k, 112) * 0.4) / 5);
      place(model, frac, 3300 + hash(seed, n, k, 113) * 6200);
    }
    place(FACTORY_MODEL, 0.5 + (hash(seed, n, 114) - 0.5) * 0.25, 13000);
    place(ROW_MODEL, 0.5 + (hash(seed, n, 115) - 0.5) * 0.3, 15000);
    if (hash(seed, n, 116) < 0.6) place(TOWER_MODEL, 0.16 + hash(seed, n, 117) * 0.68, 11000);
    // Ruined skyline cards rising behind the blocks.
    for (let k = 0; k < 2; k++) {
      const frac = 0.22 + k * 0.38 + (hash(seed, n, k, 118) - 0.5) * 0.15;
      const d = Math.round(FAR * (0.68 + hash(seed, n, k, 119) * 0.12));
      const h = 6200 + hash(seed, n, k, 120) * 4200;
      const along = sideLo + len * frac;
      sideCard(side, along - h / 2, along + h / 2, d, -512, -512 + h, CARD.ruin);
    }
  };

  const mountainBack = [CARD.mtnC, CARD.mtnD] as const;
  const mountainMid = [CARD.mtnA, CARD.mtnB] as const;
  SIDES.forEach(([side], n) => {
    const kind = sides[side];
    if (kind === 'none') return;
    // A distant range on every built side, with a closer ridge behind forests and cities.
    mountainWall(side, n, [...mountainBack], 0.97, kind === 'forest' ? 0.58 : kind === 'city' ? 0.48 : 0.40);
    if (kind === 'forest') mountainWall(side, n, [...mountainMid], 0.80, 0.36);
    else if (kind === 'city') mountainWall(side, n, [CARD.mtnC], 0.86, 0.28);
    if (kind === 'forest') forestSide(side, n);
    else if (kind === 'city') citySide(side, n);
    else if (kind === 'coast') coastSide(side, n);
  });
  // A radio mast on a far hill/rooftop gives the horizon a landmark.
  const landmark = SIDES.find(([s]) => sides[s] === 'forest' || sides[s] === 'city');
  if (landmark) {
    const side = landmark[0], n = SIDES.findIndex(([s]) => s === side);
    const level = side === 'n' || side === 's';
    const lo = level ? x0 : y0, hi = level ? x1 : y1;
    const along = lo + (hi - lo) * (0.2 + hash(seed, n, 131) * 0.6);
    const d = 12500;
    const [x, y] = at(side, along, d);
    prop(TOWER_MODEL, x, y, height(x, y), yawOf(side));
  }
  return { solids, entities };
}

/** What was generated before: its brushes and entities, and the marker. */
export function generatedScenery(doc: VmfDocument): { solids: MapSolid[]; entities: MapEntity[] } {
  const marker = skyboxMarker(doc), made = idTest(marker?.get(MADE_KEY));
  return {
    solids: marker ? doc.worldEntity.solids.filter((s) => made(s.id)) : [],
    entities: doc.entities.filter((e) => e === marker || e.get(MADE_TAG) !== undefined),
  };
}

/** The ground material most of the map's terrain has. */
function groundOf(doc: VmfDocument): string {
  const count = new Map<string, number>();
  for (const s of doc.allSolids()) {
    if (!s.isDisplacement) continue;
    const m = s.sides.find((side) => !/^tools\//i.test(side.material))?.material;
    if (m) count.set(m, (count.get(m) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'NATURE/BLENDGRASSDIRT01';
}

/**
 * Adds the scenery to the document (what was generated before must be gone already). Returns what was added, or null
 * when the map has nothing to lay it round.
 */
export function addSkybox(doc: VmfDocument, spec: SkyboxSpec, line = mapLine(doc)): { solids: MapSolid[]; entities: MapEntity[] } | null {
  if (!line) return null;
  const made = sceneryOf(doc, line, spec, groundOf(doc));
  const ids = made.solids.map((n) => { const id = doc.nextId(); n.set('id', String(id)); return id; });
  const solids = made.solids.map((n) => doc.addSolid(n));
  const marker = new KVNode('entity');
  marker.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'info_target'), new KVPair('targetname', MARKER), new KVPair('origin', '0 0 -112'),
    new KVPair(LINE_KEY, `${line.x0} ${line.y0} ${line.x1} ${line.y1}`), new KVPair(SIDES_KEY, SIDES.map(([s]) => spec.sides[s]).join(' ')), new KVPair(SEED_KEY, String(spec.seed)), new KVPair(MADE_KEY, encodeIds(ids)));
  return { solids, entities: [marker, ...made.entities].map((n) => doc.addEntity(n)) };
}

// --- Shrinking it ------------------------------------------------------------------------------------------------

const num = (v: number) => String(Math.round(v * 1e5) / 1e5);
const point = (p: Vector3) => `${num(p.x)} ${num(p.y)} ${num(p.z)}`;

/** A brush scaled to 1/16 about the map's middle and moved to the sky room, its textures with it. */
function shrinkBrush(node: KVNode, to: Vector3): void {
  const move = (x: number, y: number, z: number) => new Vector3(x / SCALE, y / SCALE, z / SCALE).add(to);
  for (const side of node.childrenNamed('side')) {
    side.set('plane', side.get('plane')!.replace(/\(([^)]+)\)/g, (_m, p: string) => {
      const [x, y, z] = p.trim().split(/\s+/).map(Number);
      return `(${point(move(x, y, z))})`;
    }));
    for (const key of ['uaxis', 'vaxis']) {
      const m = /\[([^\]]+)\]\s*(\S+)/.exec(side.get(key)!)!;
      const [ax, ay, az, shift] = m[1].trim().split(/\s+/).map(Number), scale = parseFloat(m[2]) / SCALE;
      side.set(key, `[${ax} ${ay} ${az} ${num(shift - (to.x * ax + to.y * ay + to.z * az) / scale)}] ${num(scale)}`);
    }
    const disp = side.child('dispinfo');
    if (!disp) continue;
    const start = disp.get('startposition')!.replace(/[[\]]/g, '').trim().split(/\s+/).map(Number);
    disp.set('startposition', `[${point(move(start[0], start[1], start[2]))}]`);
    disp.set('elevation', num(Number(disp.get('elevation') ?? 0) / SCALE));
    for (const name of ['distances', 'offsets']) {
      for (const row of disp.child(name)?.items ?? []) if (row instanceof KVPair) row.value = row.value.trim().split(/\s+/).map((v) => num(Number(v) / SCALE)).join(' ');
    }
  }
}

/**
 * Turns the full-size scenery into a real 3D skybox, changing the document: for the copy that is compiled. Returns
 * null for a map without one.
 */
export function shrinkSkybox(doc: VmfDocument): { brushes: number; models: number; left: number } | null {
  const line = skyboxLine(doc);
  if (!line) return null;
  const marker = skyboxMarker(doc)!;
  const fog = doc.entities.find((e) => e.classname === 'env_fog_controller');
  const scenery = doc.allSolids().filter((s) => isSceneryBrush(line, s));
  const inScenery = new Set(scenery);
  const props = doc.entities.filter((e) => isSceneryProp(line, e));
  let lowest = 0;
  for (const s of doc.allSolids()) if (!inScenery.has(s)) lowest = Math.min(lowest, boundsOf(s).min.z);
  // The room lies under everything else, its camera where the map's middle shrinks to.
  const to = new Vector3(0, 0, Math.floor((lowest - 1600) / 64) * 64);
  const room = new Box3(new Vector3(-64, -64, to.z - 64), new Vector3(64, 64, to.z + 1024));
  for (const s of scenery) {
    const b = boundsOf(s);
    room.expandByPoint(b.min.divideScalar(SCALE).add(to));
    room.expandByPoint(b.max.divideScalar(SCALE).add(to));
    shrinkBrush(s.node, to);
  }
  let models = 0, left = 0;
  for (const e of props) {
    // (A model cannot be scaled in game: only those made for skyboxes are the right size in one.)
    if (!SKY_MODEL.test(e.get('model') ?? '')) { doc.removeEntity(e); left++; continue; }
    const o = e.origin!.clone().divideScalar(SCALE).add(to);
    room.expandByPoint(o);
    e.node.set('origin', point(o));
    e.node.set('classname', 'prop_static');
    e.node.delete('modelscale');
    e.node.delete(MADE_TAG);
    models++;
  }
  room.expandByVector(new Vector3(96, 96, 0));
  room.min.floor();
  room.max.ceil();
  for (const node of shellSolids(doc, room, SKY, 16)) doc.addSolid(node);
  doc.removeEntity(marker);
  const camera: Record<string, string> = { angles: '0 0 0', scale: String(SCALE), fogenable: fog?.get('fogenable') ?? '0', fogblend: '0', use_angles: '0', fogdir: '1 0 0' };
  for (const k of ['fogcolor', 'fogcolor2', 'fogstart', 'fogend', 'fogmaxdensity']) { const v = fog?.get(k); if (v !== undefined) camera[k] = v; }
  doc.addEntity(entity(doc, 'sky_camera', to, camera));
  return { brushes: scenery.length, models, left };
}

/** The same, on a map's text: what the compile does before it hands it to the tools. */
export function compiledSkybox(vmf: string): { vmf: string; note: string } | null {
  if (!vmf.includes(LINE_KEY)) return null;
  const doc = VmfDocument.parse(vmf), r = shrinkSkybox(doc);
  if (!r) return null;
  return { vmf: doc.serialize(), note: `3D skybox: ${r.brushes} brushes and ${r.models} models shrunk${r.left ? `; ${r.left} ordinary props past the map's edge left out (only skybox models can be shrunk)` : ''}` };
}
