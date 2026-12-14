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
/** How far the generated scenery reaches past the line, and the size of its ground patches. */
const FAR = 6144, PATCH = 2048;
const NODRAW = 'TOOLS/TOOLSNODRAW', SKY = 'TOOLS/TOOLSSKYBOX';
const WATER = 'NATURE/WATER_CANALS_WATER2';
const TREES = ['models/props_foliage/tree_pine_card_cluster_01_skybox.mdl', 'models/props_foliage/tree_pine_card_cluster_02_skybox.mdl'];
const FACADES = ['BUILDING_TEMPLATE/BUILDING_TEMPLATE012B', 'BUILDING_TEMPLATE/BUILDING_TEMPLATE002B', 'BUILDING_TEMPLATE/BUILDING_TEMPLATE003E'];
/** Models made for skyboxes (besides those named so): the only ones that can stand in one. */
const SKY_MODEL = /_skybox[^/]*\.mdl$|props_buildings\/(long_building|short_building|row_industrial|row_res|project_building)/i;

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
  const c = boundsOf(s).getCenter(new Vector3());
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
  if (kind === 'forest') return smooth((d - 384) / (FAR - 384)) * (350 + noise(x / 2400, y / 2400, seed) * 800);
  if (kind === 'coast') return -220 * smooth(d / 1536) + smooth((d - 2600) / 1500) * smooth((noise(x / 1700, y / 1700, seed + 1) - 0.55) / 0.45) * 420;
  return 0;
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

  const breaks = (lo: number, hi: number) => {
    const inner = Math.max(1, Math.ceil((hi - lo) / PATCH)), ring = Math.ceil(FAR / PATCH);
    return [
      ...Array.from({ length: ring }, (_, i) => lo - FAR + i * PATCH),
      ...Array.from({ length: inner + 1 }, (_, i) => Math.round(lo + ((hi - lo) * i) / inner)),
      ...Array.from({ length: ring }, (_, i) => hi + (i + 1) * PATCH),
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

  SIDES.forEach(([side], n) => {
    const kind = sides[side];
    if (kind !== 'forest' && kind !== 'city') return;
    const level = side === 'n' || side === 's';
    // North and south run the whole width, corners and all; east and west between them.
    const from = level ? x0 - FAR + 900 : y0 + 700, to = level ? x1 + FAR - 900 : y1 - 700;
    const at = (along: number, d: number): [number, number] => (side === 'n' ? [along, y1 + d] : side === 's' ? [along, y0 - d] : side === 'e' ? [x1 + d, along] : [x0 - d, along]);
    const rows = kind === 'forest' ? [1400, 3000, 4600] : [1100, 2700, 4600];
    rows.forEach((d, row) => {
      const step = kind === 'forest' ? 2700 : 1600;
      for (let along = from + hash(seed, n, row) * 500, i = 0; along <= to; along += step, i++) {
        const lot = (k: number) => hash(seed, n, row, i, k);
        const [x, y] = at(along + (lot(1) - 0.5) * 500, d + (lot(2) - 0.5) * 500);
        if (kind === 'forest') {
          // (The cards' long side lies along y, so it is turned to run along a north or south edge.)
          const e = entity(doc, 'prop_static', new Vector3(Math.round(x), Math.round(y), Math.round(height(x, y)) - 32), {
            model: TREES[Math.floor(lot(3) * TREES.length)], angles: `0 ${(level ? 90 : 0) + (lot(4) < 0.5 ? 180 : 0)} 0`, modelscale: String(SCALE), solid: '0', [MADE_TAG]: '1',
          });
          entities.push(e);
        } else {
          const wide = 768 + Math.floor(lot(3) * 4) * 128, deep = 640 + Math.floor(lot(4) * 3) * 128;
          const tall = 384 + Math.round((d * 0.16 + lot(5) * 600) / 128) * 128;
          const [w, h] = level ? [wide, deep] : [deep, wide];
          solids.push(solidNode(doc, boxFaces(new Vector3(Math.round(x - w / 2), Math.round(y - h / 2), -16), new Vector3(Math.round(x + w / 2), Math.round(y + h / 2), tall),
            { top: 'CONCRETE/CONCRETEWALL001A', bottom: NODRAW, sides: FACADES[Math.floor(lot(6) * FACADES.length)] })));
        }
      }
    });
  });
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
