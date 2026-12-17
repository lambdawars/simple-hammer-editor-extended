/**
 * A 3D skybox that is made and edited at full size around the map, and shrunk when the map is compiled.
 *
 * In the editor the scenery simply lies beyond the map's edge: the *line*, kept on one `info_target`
 * (`she_skybox3d`). Any brush or model whose middle is past the line is scenery, whether it was generated or made by
 * hand. `shrinkSkybox` (run by the compile, never on the saved map) scales all of it to 1/16, puts it in a sealed room
 * under the map and adds the `sky_camera`.
 *
 * The generated scenery is laid out in circular rings around the middle of the map. Every section stands on the same
 * ring of backdrop cards (bent around the map in short panels) so the horizon stays lined up where one style of
 * countryside turns into another.
 */
import { Box3, Vector2, Vector3 } from 'three';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import { VmfDocument, type MapEntity, type MapSolid, type TexAxis } from '../vmf/map.ts';
import { buildBrushFaces } from '../geom/brush.ts';
import { boxFaces, prismFaces, solidNode, worldAlignedAxes, type FaceSpec, type PrismMaterials } from '../edit/brushes.ts';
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
const FACADES = ['BUILDING_TEMPLATE/BUILDING_TEMPLATE012B', 'BUILDING_TEMPLATE/BUILDING_TEMPLATE002B', 'BUILDING_TEMPLATE/BUILDING_TEMPLATE003E'];
/** Models made for skyboxes (besides those named so): the only ones that can stand in one. */
const SKY_MODEL = /_skybox[^/]*\.mdl$|props_buildings\/(long_building|short_building|row_industrial|project_building)/i;

/** Texture cards laid round the map to give the skyline depth. */
interface CardTex { material: string; w: number; h: number }
const CARD = {
  mtnA: { material: 'nature/mountainrange_far_02a', w: 1024, h: 256 },
  mtnB: { material: 'nature/mountainrange_far_02b', w: 1024, h: 256 },
  mtnC: { material: 'nature/mountainrange_far_02c', w: 1024, h: 256 },
  mtnD: { material: 'nature/mountainrange_far_02d', w: 1024, h: 512 },
  forest: { material: 'pg_tex/pg_forest/pg_bg_forest', w: 1024, h: 512 },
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

const TAU = Math.PI * 2;
const SIDE_ORDER: Side[] = ['e', 'n', 'w', 's'];
/** Where each side's quarter of the circle lies (East 0, North 90, West 180, South 270 degrees). */
const SIDE_ANGLE: Record<Side, number> = { e: 0, n: Math.PI / 2, w: Math.PI, s: (Math.PI * 3) / 2 };
const normAngle = (a: number) => ((a % TAU) + TAU) % TAU;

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

/** The ground's height `d` out from the map's edge, for one side's style. */
function rise(kind: Backdrop, d: number, x: number, y: number, seed: number): number {
  if (kind === 'forest') {
    const big = noise(x / 5200, y / 5200, seed);
    const roll = noise(x / 2200, y / 2200, seed + 3);
    return smooth((d - 256) / (FAR - 256)) * (700 + big * 1700 + roll * 500);
  }
  if (kind === 'coast') return coastRise(d, x, y, seed);
  return 0;
}

/** Low shore falling into water, with scattered low islands and headlands far out. */
function coastRise(d: number, x: number, y: number, seed: number): number {
  const shore = -260 * smooth(d / 1600);
  const island = smooth((noise(x / 6800, y / 6800, seed + 1) - 0.54) / 0.34);
  const ridge = noise(x / 3100, y / 3100, seed + 2);
  const far = smooth((d - 3200) / 6200);
  const hills = smooth((d - 9000) / 11000) * noise(x / 8000, y / 8000, seed + 4) * 700;
  return shore + far * island * (360 + ridge * 780) + hills;
}

/** Which side's quarter of the circle a direction falls in. */
function sideAt(angle: number): Side {
  const a = normAngle(angle), q = Math.PI / 4;
  if (a < q || a >= TAU - q) return 'e';
  if (a < 3 * q) return 'n';
  if (a < 5 * q) return 'w';
  return 's';
}

/** The sides whose styles meet at an angle, blended with a smooth seam over a few degrees either side. */
function sideWeights(angle: number): [Side, number][] {
  const q = Math.PI / 4, fade = 0.14, out: [Side, number][] = [];
  for (const side of SIDE_ORDER) {
    const diff = Math.abs(Math.atan2(Math.sin(angle - SIDE_ANGLE[side]), Math.cos(angle - SIDE_ANGLE[side])));
    if (diff >= q + fade) continue;
    const w = diff <= q - fade ? 1 : smooth((q + fade - diff) / (2 * fade));
    if (w > 0) out.push([side, w]);
  }
  return out;
}

/** An axis-aligned box turned by `yaw` around its middle, keeping its textures straight on the turned walls. */
function placedBoxFaces(cx: number, cy: number, yaw: number, wide: number, deep: number, z0: number, z1: number, mats: PrismMaterials): FaceSpec[] {
  const raw = boxFaces(new Vector3(-wide / 2, -deep / 2, z0), new Vector3(wide / 2, deep / 2, z1), mats);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const turn = (v: Vector3) => new Vector3(v.x * c - v.y * s + cx, v.x * s + v.y * c + cy, v.z);
  const turnAxis = (t: TexAxis): TexAxis => ({ axis: new Vector3(t.axis.x * c - t.axis.y * s, t.axis.x * s + t.axis.y * c, t.axis.z), shift: t.shift, scale: t.scale });
  return raw.map((f) => {
    const [a, b, d] = f.points;
    const n = new Vector3().subVectors(d, a).cross(new Vector3().subVectors(b, a)).normalize();
    const axes = worldAlignedAxes(n, 0.25);
    return { points: [turn(a), turn(b), turn(d)] as [Vector3, Vector3, Vector3], material: f.material, u: turnAxis(axes.u), v: turnAxis(axes.v) };
  });
}

/** The scenery's brushes and entities for a map whose edge is `line`, not yet added to the document. */
export function sceneryOf(doc: VmfDocument, line: Line, spec: SkyboxSpec, ground: string): { solids: KVNode[]; entities: KVNode[] } {
  const { x0, y0, x1, y1 } = line, { sides, seed } = spec;
  const solids: KVNode[] = [], entities: KVNode[] = [];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hw = Math.max(1, (x1 - x0) / 2), hh = Math.max(1, (y1 - y0) / 2);
  /** Distance from the map's middle to its edge along a ray. */
  const rEdge = (angle: number) => 1 / Math.max(Math.abs(Math.cos(angle)) / hw, Math.abs(Math.sin(angle)) / hh);
  /** A point `d` past the map's edge along a ray from its middle. */
  const ringPoint = (angle: number, d: number): [number, number] => {
    const r = rEdge(angle) + d;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  };
  /** How far outside the line a point is along its ray from the map's middle. */
  const outDist = (x: number, y: number) => {
    const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy);
    return r ? r - rEdge(Math.atan2(dy, dx)) : 0;
  };
  const inLine = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const kindAt = (angle: number) => sides[sideAt(angle)];
  /** Height at a point: each side's ground style rises from the map's edge, blending smoothly round the corners. */
  const height = (x: number, y: number): number => {
    const d = outDist(x, y);
    if (d <= 0) return 0;
    const angle = Math.atan2(y - cy, x - cx);
    let z = 0, sum = 0;
    for (const [side, w] of sideWeights(angle)) { z += w * rise(sides[side], d, x, y, seed); sum += w; }
    return sum ? z / sum : 0;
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
  const active = (x: number, y: number) => {
    const angle = Math.atan2(y - cy, x - cx);
    return sideWeights(angle).some(([side]) => sides[side] !== 'none');
  };
  const xs = breaks(x0, x1), ys = breaks(y0, y1);
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < ys.length; j++) {
      const px0 = xs[i], px1 = xs[i + 1], py0 = ys[j], py1 = ys[j + 1];
      const mx = (px0 + px1) / 2, my = (py0 + py1) / 2;
      if (inLine(mx, my)) continue;
      // Include a patch touching a styled quarter even if its middle is over a "none" quarter.
      const near = [[mx, my], [px0 + 1, py0 + 1], [px1 - 1, py0 + 1], [px1 - 1, py1 - 1], [px0 + 1, py1 - 1]];
      if (!near.some(([x, y]) => active(x, y))) continue;
      solids.push(terrainPatch(doc, px0, py0, px1 - px0, ground, height, () => 0, 3, 0, py1 - py0));
    }
  }

  // --- A round card bent around the map in short straight panels. Cards face the map; top/ends are nodraw so they
  // never show up as black slivers from above. The texture is cropped (not stretched) to the panel's shape.
  const card = (from: number, to: number, d: number, z0: number, z1: number, tex: CardTex, variant: number) => {
    const t = CARD_THICK / 2;
    const [aix, aiy] = ringPoint(from, d - t), [aox, aoy] = ringPoint(from, d + t);
    const [box, boy] = ringPoint(to, d + t), [bix, biy] = ringPoint(to, d - t);
    const footprint = [new Vector2(aix, aiy), new Vector2(aox, aoy), new Vector2(box, boy), new Vector2(bix, biy)];
    // Footprint edges: 3 is the broad face looking at the map, 1 the outer back.
    const faces = prismFaces(footprint, z0, z1, { top: NODRAW, bottom: NODRAW, sides: [NODRAW, tex.material, NODRAW, tex.material] });
    const left = footprint[3], right = footprint[0];
    const dx = right.x - left.x, dy = right.y - left.y, w = Math.max(1, Math.hypot(dx, dy));
    const dir = new Vector3(dx / w, dy / w, 0);
    const h = Math.max(1, z1 - z0), scale = h / tex.h, uUsed = w / scale;
    // A small random horizontal crop varies big backdrop cards; when the card is a whole texture tile, keep its
    // edges lined up with its neighbours so the row reads as one continuous panorama.
    const uStart = tex.w - uUsed > tex.w * 0.12 ? hash(seed, variant, 811) * (tex.w - uUsed) : 0;
    const u: TexAxis = { axis: dir, shift: uStart - (left.x * dir.x + left.y * dir.y) / scale, scale };
    const v: TexAxis = { axis: new Vector3(0, 0, -1), shift: z1 / scale, scale };
    for (const f of faces) { f.u = u; f.v = v; }
    solids.push(solidNode(doc, faces, '0 180 220'));
  };
  /** A card centred on `angle`, spanning `span` radians, `d` past the map's edge. */
  const ringCard = (angle: number, span: number, d: number, z0: number, z1: number, tex: CardTex, variant: number) =>
    card(angle - span / 2, angle + span / 2, d, z0, z1, tex, variant);
  const chord = (angle: number, d: number, span: number) => 2 * (rEdge(angle) + d) * Math.sin(span / 2);

  // --- Water: flat panels in the coast quarters (and a few degrees into their neighbours, where the shore blends).
  // Other quarters' ground sits above the water, so it never shows through there.
  const SLICES = 48, sliceStep = TAU / SLICES;
  for (let i = 0; i < SLICES; i++) {
    const from = i * sliceStep, to = from + sliceStep;
    const touchesCoast = [from + 0.01, (from + to) / 2, to - 0.01].some((a) => {
      if (kindAt(a) === 'none') return false;
      return sideWeights(a).some(([side, w]) => sides[side] === 'coast' && w > 0);
    });
    if (!touchesCoast) continue;
    const wet = [ringPoint(from, 0), ringPoint(from, FAR), ringPoint(to, FAR), ringPoint(to, 0)].map(([x, y]) => new Vector2(x, y));
    solids.push(solidNode(doc, prismFaces(wet, -256, -24, { top: WATER, bottom: NODRAW, sides: NODRAW })));
  }

  // --- Backdrop mountain rings: every quarter shares the same slot grid and distance, so the range lines up where
  // styles meet. (Panel counts are multiples of eight, putting the quarter joins on panel joints.)
  const mountainRing = (layer: number, d: number, n: number, targetH: number, capFrac: number) => {
    const step = TAU / n;
    for (let i = 0; i < n; i++) {
      const angle = (i + 0.5) * step, kind = kindAt(angle);
      if (kind === 'none') continue;
      const texes = layer === 0
        ? (kind === 'coast' ? [CARD.mtnD, CARD.mtnC] : [CARD.mtnC, CARD.mtnD])
        : kind === 'forest' ? [CARD.mtnA, CARD.mtnB] : [CARD.mtnC];
      const tex = texes[Math.floor(hash(seed, layer, i, 71) * texes.length) % texes.length];
      const span = step * 1.05;
      const minH = chord(angle, d, span) * tex.h / tex.w;
      const h = Math.round(Math.min(FAR * capFrac, Math.max(minH, targetH * (0.88 + hash(seed, layer, i, 72) * 0.24))));
      const dd = d + Math.round((hash(seed, layer, i, 73) - 0.5) * 256);
      ringCard(angle, span, dd, -512, -512 + h, tex, layer * 100 + i);
    }
  };
  mountainRing(0, FAR * 0.97, 16, FAR * 0.22, 0.27);
  mountainRing(1, FAR * 0.82, 24, FAR * 0.14, 0.18);

  // --- Forest: bright green tree-line cards in overlapping layers up the hills. (The old tree-card models use
  // near-black silhouette textures, which read as black walls in daylight, so the painted forest cards replace them.)
  const treeLine = (layer: number, d: number, n: number, targetH: number) => {
    const step = TAU / n;
    for (let i = 0; i < n; i++) {
      const angle = (i + 0.5) * step;
      if (kindAt(angle) !== 'forest') continue;
      const span = step * 1.12, dd = d + Math.round((hash(seed, 200 + layer, i, 83) - 0.5) * 400);
      const minH = chord(angle, dd, span) * CARD.forest.h / CARD.forest.w;
      const h = Math.round(Math.max(minH, targetH * (0.88 + hash(seed, 200 + layer, i, 82) * 0.24)));
      const [x, y] = ringPoint(angle, dd);
      const z0 = Math.round(height(x, y) - h * 0.28);
      ringCard(angle, span, dd, z0, z0 + h, CARD.forest, 200 + layer * 50 + i);
    }
  };
  treeLine(0, FAR * 0.18, 32, 1500);
  treeLine(1, FAR * 0.30, 32, 1950);
  treeLine(2, FAR * 0.44, 32, 2400);

  // --- City: modest street-scale blocks turned to face the middle, a few industrial landmarks and ruined skyline.
  const CITY_ROWS = [
    { d: 1100, n: 24, w: [480, 860], deep: [400, 680], h: [320, 896] },
    { d: 2600, n: 24, w: [680, 1250], deep: [500, 950], h: [576, 1792] },
    { d: 5200, n: 16, w: [1000, 1900], deep: [750, 1400], h: [960, 2880] },
    { d: 9000, n: 16, w: [1500, 2800], deep: [1000, 2000], h: [1400, 3840] },
  ];
  CITY_ROWS.forEach((row, ri) => {
    const step = TAU / row.n;
    for (let i = 0; i < row.n; i++) {
      const angle = (i + 0.5) * step;
      if (kindAt(angle) !== 'city') continue;
      const lot = (k: number) => hash(seed, 500 + ri, i, k);
      const dd = row.d + (lot(2) - 0.5) * 520;
      const [x, y] = ringPoint(angle + (lot(1) - 0.5) * step * 0.2, dd);
      const wide = row.w[0] + lot(3) * (row.w[1] - row.w[0]);
      const deep = row.deep[0] + lot(4) * (row.deep[1] - row.deep[0]);
      const tall = Math.round((row.h[0] + lot(5) * (row.h[1] - row.h[0])) / 64) * 64;
      const top = lot(7) < 0.3 ? 'CONCRETE/CONCRETEFLOOR001A' : 'CONCRETE/CONCRETEWALL001A';
      const base = height(x, y);
      solids.push(solidNode(doc, placedBoxFaces(x, y, angle + Math.PI / 2, wide, deep, -16, Math.round(base + tall), {
        top, bottom: NODRAW, sides: FACADES[Math.floor(lot(6) * FACADES.length) % FACADES.length],
      })));
    }
  });

  const ruinSlots = 40, ruinStep = TAU / ruinSlots;
  for (let i = 0; i < ruinSlots; i++) {
    const angle = (i + 0.5) * ruinStep;
    if (kindAt(angle) !== 'city') continue;
    if (hash(seed, 600, i, 118) >= 0.35) continue;
    const d = Math.round(FAR * (0.74 + hash(seed, 600, i, 119) * 0.12));
    const span = ruinStep * 1.05;
    const minH = chord(angle, d, span) * CARD.ruin.h / CARD.ruin.w;
    const h = Math.round(Math.max(minH, 3900 + hash(seed, 600, i, 120) * 1000));
    ringCard(angle, span, d, -512, -512 + h, CARD.ruin, 600 + i);
  }

  SIDE_ORDER.forEach((side, n) => {
    if (sides[side] !== 'city') return;
    const center = SIDE_ANGLE[side];
    for (let k = 0; k < 4; k++) {
      const model = SKY_PROPS[Math.floor(hash(seed, n, k, 111) * SKY_PROPS.length) % SKY_PROPS.length];
      const frac = 0.08 + 0.84 * ((k + 0.3 + hash(seed, n, k, 112) * 0.4) / 4);
      const angle = center - Math.PI / 4 + frac * (Math.PI / 2);
      const d = 3600 + hash(seed, n, k, 113) * 6200;
      const [x, y] = ringPoint(angle, d);
      prop(model, x, y, height(x, y), (angle * 180) / Math.PI - 90);
    }
    if (hash(seed, n, 116) < 0.55) {
      const angle = center - Math.PI / 4 + (0.16 + hash(seed, n, 117) * 0.68) * (Math.PI / 2);
      const [x, y] = ringPoint(angle, 11500);
      prop(TOWER_MODEL, x, y, height(x, y), (angle * 180) / Math.PI - 90);
    }
  });

  // --- Coast: rock-and-pine cliff cards along two rings. The farther ring is a continuous shoreline; the nearer
  // ring is broken into headlands with open bays in front of it. Cards map one whole texture tile so neighbours
  // meet cleanly, and every card in a ring shares one low base below the waterline so no block hangs in the air.
  const cliffRing = (layer: number, d: number, n: number, gap: number, baseZ: number) => {
    const step = TAU / n;
    for (let i = 0; i < n; i++) {
      const angle = (i + 0.5) * step;
      if (kindAt(angle) !== 'coast') continue;
      if (gap > 0 && hash(seed, 700 + layer, i, 93) < gap) continue;
      const dd = d + Math.round((hash(seed, 700 + layer, i, 94) - 0.5) * 160);
      const span = step;
      const h = Math.round(chord(angle, dd, span) * CARD.cliff.h / CARD.cliff.w);
      ringCard(angle, span, dd, baseZ, baseZ + h, CARD.cliff, 700 + layer * 50 + i);
    }
  };
  cliffRing(1, FAR * 0.52, 24, 0, -640);
  cliffRing(0, FAR * 0.30, 32, 0.16, -360);

  // A radio mast on a far hill gives the horizon a landmark.
  const landmarkSide = SIDE_ORDER.find((s) => sides[s] === 'forest' || sides[s] === 'city');
  if (landmarkSide) {
    const angle = SIDE_ANGLE[landmarkSide] + (hash(seed, 900, 131) - 0.5) * (Math.PI / 2) * 0.7;
    const [x, y] = ringPoint(angle, 12500);
    prop(TOWER_MODEL, x, y, height(x, y), (angle * 180) / Math.PI - 90);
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
