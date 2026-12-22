/**
 * Prop scatter: a few composed sets of props (propSets.ts) laid on the surfaces of brushes, with clear ground between
 * them. A surface is judged for what it is — the floor, the foot of a building wall, a freestanding fence, a wall above
 * head height — and takes what belongs there: sets that stand against a wall, sets out in the open, a few fittings
 * mounted on it.
 *
 * Pure (no editor): the edit layer (src/edit/props.ts) hands in faces and a way to ask whether a box is taken, and
 * adds the entities. The layout depends only on the seed and where the faces are, never on side ids or the order
 * they were given in, so a rebuilt fence lays its props the same way again; and a bigger amount only adds sets.
 */
import { Box3, Matrix4, Vector3 } from 'three';
import { MODEL_BOUNDS } from './poi/models.ts';
import { faceKey, hash01 } from './dressing.ts';
import { composition, dims, type Composition, type CoverHeight, type CoverShape, type Member } from './propCover.ts';
import { rockVariants, setRockStyle } from './rockLayout.ts';
import { SETS, type PropSet, type SetId, type SetPiece } from './propSets.ts';

// --- Catalog --------------------------------------------------------------------------------------------------

/** Where a prop was laid: the open floor, the foot of a wall, or up on a wall. */
export type PropSite = 'floor' | 'base' | 'mount';

/** The larger arrangements a theme lays as cover: which models play which role, and which compositions it uses. */
export interface PropCover { roles: Record<string, [string, number][]>; comps: [string, number][] }
export interface PropPreset {
  id: string;
  label: string;
  icon: string;
  hint: string;
  /** The sets it dresses with, and their weights. */
  sets: [SetId, number][];
  /** Fittings mounted on walls, and the height range of their middle above the foot of the wall. */
  mounts?: { models: [string, number][]; height: [number, number] };
  cover?: PropCover;
}

/**
 * Which way a model faces (the side that should be seen), where it is not +x; and how far it stands up when it leans
 * (degrees from the upright). Everything else faces +x.
 */
interface ModelNote { front?: 'x' | '-x' | 'y' | '-y'; lean?: number; tilt?: boolean }
export const MODEL_NOTES: Record<string, ModelNote> = {
  'props_forest/light_outdoor': { front: 'y' },
  'props_junk/ravenholmsign': { front: 'y' },
  'pg_props/pg_obj/pg_danger_sign_death_static': { front: 'y' },
  'props_forest/ladderwood': { lean: 14 },
  'props_junk/wood_pallet001a_static': { lean: 12 },
  'pg_props/pg_obj/pg_corrugated_metal': { lean: 12 },
};

export const PROP_PRESETS: PropPreset[] = [
  {
    id: 'arcticrocks', label: 'Arctic rocks', icon: '🪨', hint: 'One snow-dusted monolith standing out of the ground, rubble banked round its foot. Size sets the rock; rubble follows it.',
    cover: { roles: {'boulder':[['she/arctic/arctic_boulder_a',1],['she/arctic/arctic_boulder_b',1],['she/arctic/arctic_boulder_c',1],['she/arctic/arctic_spires',1],['she/arctic/arctic_ridge',1],['she/arctic/arctic_columns',1],['she/arctic/arctic_blocks',1],['she/arctic/arctic_twin',1],['she/arctic/arctic_fang',1],['she/arctic/arctic_arch',1],['she/arctic/arctic_craggy',1],['she/arctic/arctic_split',1],['she/arctic/arctic_flat',1],['she/arctic/arctic_outcrop',1],['she/arctic/arctic_crag',1],['she/arctic/arctic_pair',1]], 'rock':[['she/arctic/arctic_rock_a',1],['she/arctic/arctic_rock_b',1],['she/arctic/arctic_slab_a',1]], 'stone':[['she/arctic/arctic_stone_a',2],['she/arctic/arctic_stone_b',2],['she/arctic/arctic_stone_c',3]], 'pebble':[['she/arctic/arctic_pebble_a',1],['she/arctic/arctic_pebble_b',1]]}, comps: [['rockCraggy',1],['rockSplit',0],['rockFlat',0],['rockOutcrop',0],['rockCrag',0],['rockPair',0],['rockPillar',0],['rockRound',0],['rockBroad',0],['rockSlab',0],['rockSpires',0],['rockRidge',0],['rockColumns',0],['rockBlocks',0],['rockTwin',0],['rockFang',0],['rockArch',0],['stoneScatter',0]] },
    sets: [['arcticStones', 1]],
  },
  {
    id: 'alley', label: 'Back alley', icon: '🗑', hint: 'Bins, crate stacks, boxes, leaned pallets and a dumped couch against the walls, a sign or light above.',
    cover: { roles: {'barrier':[['props_junk/trashdumpster02',2],['props_c17/concrete_barrier001a',1]], 'low':[['props_junk/trashdumpster01a_static',2],['props_junk/wood_crate002a_static',1]], 'crate':[['props_junk/wood_crate001a_static',3],['props_junk/wood_crate002a_static',2]], 'rubbleBig':[['pg_props/pg_buildings/pg_scrap_pile_small',2],['props_pipes/concrete_pipe001a',1]], 'chunk':[['props_junk/cinderblock01a_large',2],['props_junk/plasticcrate01a',1],['props_junk/cardboard_box001a_static',2]], 'accent':[['props_c17/oildrum001_static',2],['props_junk/trashbin01a',1]]}, comps: [['crates',4],['barricadeLine',2],['nest',2],['rubble',2]] },
    sets: [['bins', 4], ['parkedCar', 1], ['crateMix', 3], ['boxes', 3], ['leanPallets', 2], ['drumTrio', 2], ['couchDump', 1], ['crateStack', 2]],
    mounts: { models: [['props_forest/light_outdoor', 2], ['props_junk/ravenholmsign', 1], ['props_trainstation/payphone001a', 1]], height: [70, 190] },
  },
  {
    id: 'warzone', label: 'Barricades & debris', icon: '🚧', hint: 'Barrier lines, tyre piles, drums, sheet metal and rubble, a warning sign.',
    cover: { roles: {'barrier':[['props_c17/concrete_barrier001a',3],['brush/barricade_concrete_256',2],['pg_props/pg_buildings/rebels/pg_rebel_barricade',1],['props_combine/combine_barricade_short01a',1]], 'low':[['props_outland/haybale_large',3],['props_silo/tirestack',1],['props_c17/concrete_barrier001a',2]], 'container':[['props_wasteland/cargo_container01',2],['props_wasteland/cargo_container01b',1],['props_wasteland/cargo_container01c',1]], 'vehicle':[['props_vehicles/car002a',2],['props_vehicles/car003a',2],['props_vehicles/car004a',1],['props_vehicles/van001a',2],['props_vehicles/truck001a',1],['props_vehicles/trailer002a',1]], 'wall':[['brush/barricade_concrete_256',2],['pg_props/pg_buildings/other/pg_old_wall_barrikade',2],['pg_props/pg_buildings/rebels/pg_rebel_barricade',1]], 'rubbleBig':[['cliffs/rocks_medium01',2],['cliffs/rocks_large01',1],['pg_props/pg_buildings/pg_scrap_pile02',2],['props_pipes/concrete_pipe001a',1]], 'chunk':[['props_junk/cinderblock01a_large',3],['props_wasteland/rockgranite03a',2],['props_junk/wood_crate001a_static',1],['props_junk/plasticcrate01a',1]], 'crate':[['props_junk/wood_crate001a_static',3],['props_junk/wood_crate002a_static',2],['pg_props/pg_obj/pg_crate',1]], 'accent':[['props_junk/trafficcone001a',2],['props_c17/oildrum001_static',2],['props_vehicles/apc_tire001_static',1],['props_silo/tirestack3',1]]}, comps: [['barricadeLine',4],['nest',3],['containers',2],['wreck',2],['rubble',3],['crates',2],['ruin',2],['checkpoint',1]] },
    sets: [['barriers', 4], ['parkedCar', 2], ['barrierBend', 3], ['tires', 2], ['drumTrio', 2], ['crateMix', 2], ['junk', 2], ['rubble', 2], ['palletStack', 1]],
    mounts: { models: [['pg_props/pg_obj/pg_danger_sign_death_static', 1], ['props_junk/ravenholmsign', 1]], height: [90, 170] },
  },
  {
    id: 'roadblock', label: 'Roadblock', icon: '⛔', hint: 'Lines of concrete barriers with cones, cars parked along the walls, a warning sign above.',
    cover: { roles: {'barrier':[['props_c17/concrete_barrier001a',3],['brush/barricade_concrete_256',2],['props_combine/combine_barricade_med01a',2],['props_combine/combine_barricade_med02a',1]], 'low':[['props_c17/concrete_barrier001a',1]], 'vehicle':[['props_vehicles/car002a',2],['props_vehicles/car003a',2],['props_vehicles/van001a',2],['props_vehicles/truck001a',1]], 'debris':[['props_vehicles/apc_tire001_static',1],['props_junk/cinderblock01a_large',1]], 'accent':[['props_junk/trafficcone001a',3],['props_c17/oildrum001_static',1]]}, comps: [['checkpoint',4],['barricadeLine',4],['wreck',2],['nest',1]] },
    sets: [['barriers', 4], ['parkedCar', 3], ['barrierBend', 4], ['cones', 3], ['tires', 1]],
    mounts: { models: [['pg_props/pg_obj/pg_danger_sign_death_static', 1]], height: [90, 180] },
  },
  {
    id: 'industrial', label: 'Industrial yard', icon: '🏭', hint: 'Drums on pallets, pallet and crate stacks, pipes, generators and shelving, floodlights above.',
    cover: { roles: {'barrier':[['props_c17/concrete_barrier001a',2],['brush/barricade_concrete_256',1]], 'container':[['props_wasteland/cargo_container01',2],['props_wasteland/cargo_container01b',1],['props_wasteland/cargo_container01c',1],['props/crates/container01',1]], 'machine':[['props_outland/generator_static01a',2],['props_mining/diesel_generator_static',2],['props_canal/generator01',1],['props_mining/oiltank01',1],['props_wasteland/horizontalcoolingtank04',1]], 'pipe':[['props_pipes/concrete_pipe001a',1],['props_pipes/concrete_pipe001b',1]], 'crate':[['props_junk/wood_crate001a_static',3],['props_junk/wood_crate002a_static',2],['props_forest/footlocker01_closed',1]], 'rubbleBig':[['props_pipes/concrete_pipe001a',2],['pg_props/pg_buildings/pg_scrap_pile02',1]], 'chunk':[['props_junk/wood_pallet001a_static',1],['props_junk/plasticcrate01a',1],['props_silo/tirestack3',1]], 'accent':[['props_c17/oildrum001_static',3],['props_borealis/bluebarrel001_static',2],['props_silo/barrelwarning',1]]}, comps: [['containers',3],['machinery',3],['crates',3],['barricadeLine',2],['rubble',1]] },
    sets: [['drumPallet', 3], ['drumTrio', 2], ['palletStack', 2], ['generator', 2], ['pipes', 2], ['shelf', 2], ['crateStack', 2], ['tires', 1]],
    mounts: { models: [['props_forest/floodlight', 2], ['props_wasteland/light_spotlight01_base', 1]], height: [140, 230] },
  },
  {
    id: 'combine', label: 'Combine outpost', icon: '⬡', hint: 'Occupation walls of tall Combine slabs, checkpoints with scanner gates and booths, guard posts and low barricades; cameras and monitors on the walls.',
    cover: { roles: {'panel':[['props_combine/combine_barricade_tall01a',3],['props_combine/combine_barricade_med01a',2]], 'gate':[['combine_gate_citizen',3],['combine_gate_vehicle',1]], 'booth':[['props_combine/combine_booth_short01a',1]], 'light':[['props_combine/combine_light002a',1]], 'vehicle':[['combine_apc_static',1]]}, comps: [['combineWall',3],['combineCheckpoint',4]] },
    sets: [['combineWall', 4], ['combineCheckpoint', 3], ['combineGate', 2], ['combinePost', 2], ['combineCover', 2]],
    mounts: { models: [['props_combine/combinecamera001', 2], ['props_combine/combine_light002a', 2], ['props_combine/combine_intmonitor001', 1]], height: [110, 220] },
  },
  {
    id: 'quarters', label: 'Sleeping quarters', icon: '🛏', hint: 'Beds side by side, mattresses on the ground, footlockers, a couch and a low table.',
    sets: [['beds', 4], ['mattresses', 2], ['lockers', 2], ['lounge', 2], ['shelf', 1]],
  },
  {
    id: 'mess', label: 'Mess & kitchen', icon: '🍲', hint: 'Tables with chairs and bottles, a cooking corner, somewhere to sit.',
    sets: [['mess', 4], ['kitchen', 2], ['lounge', 2], ['crateStack', 1], ['drumTrio', 1]],
  },
  {
    id: 'workshop', label: 'Workshop & stores', icon: '🔧', hint: 'Workbenches, a radio desk, shelving with crates, footlockers, tyres and a generator.',
    sets: [['workbench', 3], ['desk', 2], ['shelf', 3], ['lockers', 2], ['tires', 2], ['generator', 1], ['crateStack', 1]],
  },
  {
    id: 'yard', label: 'Yard & farm', icon: '🌾', hint: 'Haybales, a trough, a cart with logs, planters and shrubs.',
    cover: { roles: {'hedge':[['props_foliage/hedge_128',2],['props_foliage/hedge_256',2]], 'low':[['props_outland/haybale_large',3],['props_outland/trough_farm01',1]], 'crate':[['props_junk/wood_crate001a_static',2],['props_junk/wood_crate002a_static',1]], 'vehicle':[['props_mining/flatbed_cart01',2],['props_silo/pushcart_static',1]], 'barrier':[['props_foliage/hedge_128',1]], 'rubbleBig':[['cliffs/rocks_medium01',2],['props_foliage/forestrock_cluster01',1],['props_foliage/fallentree01',1]], 'chunk':[['props_foliage/rock_forest01',2],['props_foliage/rock_forest02',2],['props_foliage/shrub_small',1]], 'accent':[['props_foliage/tree_stump01',1],['props_foliage/shrub_small',2]]}, comps: [['hedgerow',3],['nest',3],['rubble',2],['crates',1],['wreck',1]] },
    sets: [['bales', 4], ['trough', 2], ['cart', 2], ['shrubs', 3], ['crateMix', 1], ['planters', 1]],
  },
  {
    id: 'fenceline', label: 'Along a fence', icon: '🪵', hint: 'What gathers at a fence: clumps of shrubs, leaned pallets, drums and crates.',
    sets: [['shrubs', 3], ['leanPallets', 2], ['drumTrio', 2], ['crateMix', 1], ['tires', 1], ['boxes', 1]],
  },
];

export const propPreset = (id: string): PropPreset => PROP_PRESETS.find((p) => p.id === id) ?? PROP_PRESETS[0];

/** Every model the presets use (for the checks that they are measured, and the packing at compile). */
export const presetModels = (): string[] => {
  const out = new Set<string>();
  // (each set is built many times over, so every choice it can make is seen)
  for (const set of Object.values(SETS)) for (let i = 0; i < 60; i++) { let n = 0; for (const piece of set.build(() => hash01(i, n++))) out.add(piece.model); }
  for (const p of PROP_PRESETS) {
    for (const [m] of p.mounts?.models ?? []) out.add(m);
    for (const pool of Object.values(p.cover?.roles ?? {})) for (const [m] of pool) out.add(m);
  }
  for (const m of rockVariants()) out.add(m);
  return [...out];
};

// --- Surfaces -------------------------------------------------------------------------------------------------

/** A face to lay props on: what the edit layer knows about it. */
export interface SurfaceFace {
  id: number;
  verts: Vector3[];
  normal: Vector3;
  /** The brush's thickness across this face: a thin wall is a fence. */
  thick: number;
  /** The brush the face belongs to (props do not collide with their own wall). */
  owner: number;
  /** Where the ground is at the foot of a wall face, when known. */
  ground?: number;
  /** The ground is well below its foot (the wall over a window or a door): nothing stands against it. */
  raised?: boolean;
}

export interface ScatterEnv {
  /**
   * Whether a box is taken by a brush or a prop other than `owner`'s. `pts` are the eight corners of the prop as it is
   * turned, for a closer look than the box round them (along a slanted wall that box reaches into the wall).
   */
  /** `settled`: the piece sits on the terrain itself (a rock of a heap), so terrain brushes are not in its way. */
  blocked: (box: Box3, owner: number, pts?: Vector3[], settled?: boolean) => boolean;
}

export interface PropPlacement {
  face: number;
  model: string;
  origin: Vector3;
  /** Source angles: pitch, yaw, roll in degrees. */
  angles: [number, number, number];
  site: PropSite;
  box: Box3;
  /** The set it was laid as part of (its number in this run). */
  set?: number;
  /** The eight corners of the model's bounds as placed. */
  pts: Vector3[];
  /** Stands on the prop before it in its group. */
  onTop?: boolean;
  /** Part of a cover composition (its number in this run), not dressing. */
  cover?: { id: string; n: number };
}

/** A circle on the map a brush covers: only the groups whose anchor lies inside it are laid. */
export interface Region {
  center: Vector3;
  radius: number;
  /** The way a wall faces when the brush is on one: then only that wall is dressed, along its foot and up it. */
  wall?: Vector3;
}
/** The ground at a point: its height, which way it faces, and the brush (and side) it belongs to. */
export type GroundProbe = (x: number, y: number) => { z: number; normal: Vector3; owner: number; id: number } | null;
export interface ScatterOptions {
  seed: number;
  /** The dressing amount: small props at the foot of walls and on the ground. */
  amount: number;
  /** The cover amount (0: none): compositions of larger pieces on open ground. */
  cover?: number;
  /** Which compositions cover may lay. */
  only?: CoverFilter;
  /** Brush mode: only what lies inside this circle. The layout is the same wherever the circle is. */
  region?: Region;
  /** Brush mode: floors are found by asking the world (displacements and any brush) instead of from faces. */
  probe?: GroundProbe;
  /** A probe reaching far above and below, for the pieces that follow the ground. */
  tall?: GroundProbe;
  /** Brush mode: every group out in the open is turned this many degrees from where the layout puts it. */
  turn?: number;
  /** Arctic rocks: the Size and Spread sliders. */
  size?: number;
  spread?: number;
  rubble?: number;
}
export interface ScatterResult { placements: PropPlacement[]; capped: number; groups: number }

/** The most the amount goes to (the panel's slider): groups are laid out for it and the amount lets a share of them in. */
export const MAX_AMOUNT = 4;
/** Props one run lays at most (a map's entity budget is shared). */
export const MAX_PROPS = 400;
/** A wall at most this thick and this tall is a fence, not a building wall. */
const FENCE_THICK = 24;
const FENCE_HIGH = 160;
/** The share of places that get a set, per 1 of amount. */
const SHARE = 0.4;
/** A brush lays more of them: it was pointed at the place. */
const BRUSH_SHARE = 0.5;
/** A place for a set every this far along a wall, per this much square of floor, and for a fitting along a wall. */
const SLOT = 256;
const FLOOR_CELL = 256;
const MOUNT_SLOT = 384;
/** Clear ground kept between two sets. */
const GAP = 40;
/** A wall lower than this (the edge of a slab) has nothing stood against it. */
const MIN_WALL = 32;
const FENCE_SHARE = 0.6;
const MIN_FLOOR_SIDE = 64;
/** Faces this flat count as floor; wall faces are this steep. */
const FLAT = 0.95;
const STEEP = 0.3;

/** Measured bounds of a model: [min, max] corners, and whether it is a static prop. */
function bounds(model: string): { min: Vector3; max: Vector3; isStatic: boolean } | null {
  const b = MODEL_BOUNDS[model];
  return b ? { min: new Vector3(b[0], b[1], b[2]), max: new Vector3(b[3], b[4], b[5]), isStatic: b[6] === 1 } : null;
}

export const isMeasured = (model: string): boolean => !!MODEL_BOUNDS[model];

const FRONT_ANGLE = { x: 0, y: 90, '-x': 180, '-y': 270 } as const;

/** The matrix Source turns a model by: yaw about z after pitch about y after roll about x. */
function rotation(pitch: number, yaw: number, roll: number): Matrix4 {
  const d = Math.PI / 180;
  return new Matrix4().makeRotationZ(yaw * d).multiply(new Matrix4().makeRotationY(pitch * d)).multiply(new Matrix4().makeRotationX(roll * d));
}

/** A model's eight corners turned by `m`, relative to its origin. */
function corners(model: string, m: Matrix4): Vector3[] | null {
  const b = bounds(model);
  if (!b) return null;
  const out: Vector3[] = [];
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.push(new Vector3(x, y, z).applyMatrix4(m));
  return out;
}

// --- Layout ---------------------------------------------------------------------------------------------------

/** A wall face seen from outside: along it, up it, out of it. */
interface WallView {
  face: SurfaceFace;
  t: Vector3;
  n: Vector3;
  /** Distance of the face plane along n. */
  plane: number;
  u0: number;
  u1: number;
  base: number;
  top: number;
  fence: boolean;
  /** For a fence, whether this is the side it leans things on. */
  leanSide: boolean;
  poly: [number, number][];
}

function wallView(face: SurfaceFace): WallView | null {
  const n = new Vector3(face.normal.x, face.normal.y, 0);
  if (n.lengthSq() < 1e-6) return null;
  n.normalize();
  const t = new Vector3(-n.y, n.x, 0);
  const us = face.verts.map((v) => v.x * t.x + v.y * t.y);
  const zs = face.verts.map((v) => v.z);
  const base = face.ground ?? Math.min(...zs);
  const top = Math.max(...zs);
  const fence = face.thick <= FENCE_THICK && top - base <= FENCE_HIGH;
  const key = faceKey({ verts: face.verts, normal: new Vector3(Math.abs(n.x) > 0.5 ? Math.sign(n.x) : 0, Math.abs(n.y) > 0.5 ? Math.sign(n.y) : 0, 0) });
  return {
    face, t, n, plane: face.verts[0].x * n.x + face.verts[0].y * n.y,
    u0: Math.min(...us), u1: Math.max(...us), base, top, fence,
    leanSide: hash01(key, 3) < 0.5,
    poly: face.verts.map((_, i): [number, number] => [us[i], zs[i]]),
  };
}

/** Even-odd point in polygon. */
function inside(poly: [number, number][], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** A place a set (or a fitting) may be laid at. */
interface Group {
  p: number;
  face: SurfaceFace;
  /** For walls: the view and the position along it; for floors: the position. */
  wall?: WallView;
  u?: number;
  at?: Vector3;
  /** Seed for what the group is made of. */
  k: number;
  /** On the ground near a wall: the way the set faces, away from it (degrees). */
  facing?: number;
  /** Which of the theme's sets it starts from: neighbouring places start from different ones. */
  pick: number;
  mount?: boolean;
  /** Found by the ground probe: no face polygon to stay inside, and each piece is stood on what the probe finds. */
  terrain?: GroundProbe;
}

/** The places along a wall, on a world grid along it, so a longer or shorter piece of the same wall keeps them. */
function wallSlots(face: SurfaceFace, w: WallView, seed: number, slot: number, mount: boolean): Group[] {
  const plane = Math.round(w.plane), base = Math.round(w.base), dir = Math.round((Math.atan2(w.n.y, w.n.x) * 180) / Math.PI);
  const out: Group[] = [];
  const salt = mount ? 40 : 20;
  const short = w.u1 - w.u0 <= slot;
  for (let m = Math.floor(w.u0 / slot); m * slot < w.u1; m++) {
    const h = (k: number) => hash01(seed, dir, plane, base, m, salt + k);
    // a short stretch still has its one place, in the middle
    const u = short ? (w.u0 + w.u1) / 2 : (m + 0.3 + h(1) * 0.4) * slot;
    if (u < w.u0 + 8 || u > w.u1 - 8) continue;
    out.push({ p: h(2), face, wall: w, u, mount, k: Math.floor(h(3) * 1e9), pick: m + Math.floor(hash01(seed, dir, plane, base) * 997) });
    if (short) break;
  }
  return out;
}

/** The places a face offers, whatever the amount; each carries the priority that decides when it is let in. */
function groupsFor(face: SurfaceFace, preset: PropPreset, seed: number, floors = true): Group[] {
  const out: Group[] = [];
  const n = face.normal;
  if (n.z > FLAT) {
    if (!floors) return out;
    const xs = face.verts.map((v) => v.x), ys = face.verts.map((v) => v.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (x1 - x0 < MIN_FLOOR_SIDE || y1 - y0 < MIN_FLOOR_SIDE) return out;
    const poly = face.verts.map((v): [number, number] => [v.x, v.y]);
    const nx = Math.max(1, Math.round((x1 - x0) / FLOOR_CELL)), ny = Math.max(1, Math.round((y1 - y0) / FLOOR_CELL));
    const cw = (x1 - x0) / nx, ch = (y1 - y0) / ny;
    const key = faceKey(face);
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        const x = x0 + (i + 0.3 + hash01(seed, key, i, j, 1) * 0.4) * cw, y = y0 + (j + 0.3 + hash01(seed, key, i, j, 2) * 0.4) * ch;
        if (!inside(poly, x, y)) continue;
        const z = (n.dot(face.verts[0]) - n.x * x - n.y * y) / n.z;
        out.push({ p: hash01(seed, key, i, j, 3), face, at: new Vector3(x, y, z), k: Math.floor(hash01(seed, key, i, j, 5) * 1e9), pick: i + j * 2 });
      }
    }
    return out;
  }
  if (Math.abs(n.z) > STEEP) return out;
  const w = wallView(face);
  if (!w || w.top - w.base < MIN_WALL || w.u1 - w.u0 < 24) return out;
  if (!face.raised) out.push(...wallSlots(face, w, seed, w.fence ? SLOT / FENCE_SHARE : SLOT, false));
  if (preset.mounts && !w.fence && w.top - w.base >= 96) out.push(...wallSlots(face, w, seed, MOUNT_SLOT, true));
  return out;
}

/** A placement from the turned corners of the model, once its origin is known. */
function place(face: number, model: string, cs: Vector3[], origin: Vector3, angles: [number, number, number], site: PropSite): PropPlacement {
  const pts = cs.map((c) => c.clone().add(origin));
  return { face, model, origin, angles, site, box: new Box3().setFromPoints(pts), pts };
}

/** Where a set stands: its back line's middle, the way it faces (degrees), and the ground there. */
interface SetFrame { x: number; y: number; z: number; facing: number }

/** A model turned as it stands: its corners (from its origin) and the angles it is given. */
function turned(model: string, facing: number, yaw: number, pitch: number, roll: number): { cs: Vector3[]; angles: [number, number, number] } | null {
  const note = MODEL_NOTES[model] ?? {};
  const angle = facing - FRONT_ANGLE[note.front ?? 'x'] + yaw;
  const cs = corners(model, rotation(pitch, angle, roll));
  return cs && { cs, angles: [pitch, angle, roll] };
}

/** The lowest and highest of the points along a direction. */
const span = (cs: Vector3[], dir: Vector3): [number, number] => {
  const d = cs.map((c) => c.x * dir.x + c.y * dir.y);
  return [Math.min(...d), Math.max(...d)];
};

/**
 * The pieces of a set in the world (null for one that cannot be placed). `ground` gives the floor under a point, or
 * null where there is none.
 */
function standSet(face: number, pieces: SetPiece[], f: SetFrame, mirror: boolean, site: PropSite, ground: (x: number, y: number) => number | null): (PropPlacement | null)[] {
  const n = new Vector3(Math.cos(rad(f.facing)), Math.sin(rad(f.facing)), 0), t = new Vector3(-n.y, n.x, 0);
  const side = mirror ? -1 : 1;
  const out: (PropPlacement | null)[] = [];
  for (const piece of pieces) {
    const turn = turned(piece.model, f.facing, side < 0 && piece.flip !== undefined ? piece.flip : side * (piece.yaw ?? 0), piece.pitch ?? 0, side * (piece.roll ?? 0));
    const below = piece.on === undefined ? undefined : out[piece.on];
    if (!turn || below === null) { out.push(null); continue; }
    const { cs, angles } = turn;
    const [n0, n1] = span(cs, n), [t0, t1] = span(cs, t);
    let back: number, along: number, z: number | null;
    if (below) {
      // over the middle of what it stands on
      const mid = below.box.getCenter(new Vector3());
      back = mid.x * n.x + mid.y * n.y + piece.back - (n0 + n1) / 2;
      along = mid.x * t.x + mid.y * t.y + side * piece.along - (t0 + t1) / 2;
      z = below.box.max.z + (piece.dz ?? 0);
    } else {
      back = f.x * n.x + f.y * n.y + piece.back - n0;
      along = f.x * t.x + f.y * t.y + side * piece.along - (t0 + t1) / 2;
      const cb = back + (n0 + n1) / 2, ca = along + (t0 + t1) / 2;
      z = ground(n.x * cb + t.x * ca, n.y * cb + t.y * ca);
    }
    if (z === null) { out.push(null); continue; }
    const origin = new Vector3(n.x * back + t.x * along, n.y * back + t.y * along, z - Math.min(...cs.map((c) => c.z)));
    const p = place(face, piece.model, cs, origin, angles, site);
    if (below) p.onTop = true;
    out.push(p);
  }
  return out;
}

const move = (p: PropPlacement, v: Vector3): void => { p.origin.add(v); p.box.translate(v); p.pts.forEach((q) => q.add(v)); };
const bound = (ps: PropPlacement[]): Box3 => ps.reduce((b, p) => b.union(p.box), new Box3());

/** Whether the prop stays on the face: its ends over the wall (and clear of it), or its corners inside the floor polygon. */
function onFace(g: Group, p: PropPlacement): boolean {
  const w = g.wall;
  if (w) {
    if (p.pts.some((q) => q.x * w.n.x + q.y * w.n.y < w.plane + 0.5)) return false;
    const us = p.pts.map((q) => q.x * w.t.x + q.y * w.t.y);
    const lo = Math.min(...us) + 2, hi = Math.max(...us) - 2;
    const zs = p.site === 'mount' ? [p.box.min.z + 2, p.box.max.z - 2] : [w.base + 6];
    return zs.every((z) => inside(w.poly, lo, z) && inside(w.poly, hi, z));
  }
  if (g.terrain) return true;
  const poly = g.face.verts.map((v): [number, number] => [v.x, v.y]);
  const { min, max } = p.box;
  return [[min.x, min.y], [min.x, max.y], [max.x, min.y], [max.x, max.y]].every(([x, y]) => inside(poly, x, y));
}

const shrink = (b: Box3, by: number) => b.clone().expandByScalar(-by);
/** Whether a brush or another prop is where this one would stand (a little overlap is let be). */
const hits = (env: ScatterEnv, p: PropPlacement, owner: number): boolean => {
  const mid = p.box.getCenter(new Vector3());
  return env.blocked(shrink(p.box, 1.5), owner, p.pts.map((q) => q.clone().addScaledVector(mid.clone().sub(q).normalize(), 1.5)));
};

/** How far the ground may differ under one piece, and from the ground its set is anchored on. */
const LEVEL = 16;
const DROP = 24;
/** Whether the ground holds a piece: level with it at its middle and round it (not a window sill or an edge). */
function held(probe: GroundProbe, p: PropPlacement): boolean {
  const { min, max } = p.box;
  const x = (min.x + max.x) / 2, y = (min.y + max.y) / 2;
  const hx = Math.max(20, (max.x - min.x) / 2 - 4), hy = Math.max(20, (max.y - min.y) / 2 - 4);
  return [[0, 0], [-hx, -hy], [-hx, hy], [hx, -hy], [hx, hy]].every(([dx, dy]) => {
    const hit = probe(x + dx, y + dy);
    return !!hit && Math.abs(hit.z - min.z) <= LEVEL;
  });
}

/** A fitting up on a wall. */
function mountOn(g: Group, preset: PropPreset): PropPlacement[] {
  const w = g.wall!, m = preset.mounts!;
  const model = pickModel(m.models, hash01(g.k, 1));
  const turn = turned(model, (Math.atan2(w.n.y, w.n.x) * 180) / Math.PI, 0, 0, 0);
  if (!turn) return [];
  const [n0] = span(turn.cs, w.n), [t0, t1] = span(turn.cs, w.t);
  const zs = turn.cs.map((c) => c.z);
  const back = w.plane + 0.5 - n0, along = g.u! - (t0 + t1) / 2;
  const mid = w.base + m.height[0] + hash01(g.k, 77) * (m.height[1] - m.height[0]);
  const origin = new Vector3(w.n.x * back + w.t.x * along, w.n.y * back + w.t.y * along, mid - (Math.min(...zs) + Math.max(...zs)) / 2);
  return [place(g.face.id, model, turn.cs, origin, turn.angles, 'mount')];
}

/** The theme's sets that suit a place, in the order this place tries them (neighbours start from different ones). */
function setsFor(g: Group, preset: PropPreset): PropSet[] {
  const fit = preset.sets.map(([id, w]): [PropSet, number] => [SETS[id], w]).filter(([s]) => {
    if (s.place === 'wall' && !g.wall) return false;
    if (s.place === 'open' && g.wall) return false;
    return !(s.lean && g.wall?.fence && !g.wall.leanSide);
  });
  // each set as often as its weight, spread through the cycle
  const cycle: PropSet[] = [];
  const most = Math.max(0, ...fit.map(([, w]) => w));
  for (let i = 0; i < most; i++) for (const [s, w] of fit) if (i < w) cycle.push(s);
  if (!cycle.length) return [];
  const from = ((g.pick % cycle.length) + cycle.length) % cycle.length;
  return [...new Set([...cycle.slice(from), ...cycle.slice(0, from)])];
}

/** The pieces of one set at a place, standing clear of everything; nothing when one it cannot do without does not. */
function trySet(g: Group, set: PropSet, env: ScatterEnv, taken: Box3[]): PropPlacement[] {
  let count = 0;
  const pieces = set.build(() => hash01(g.k, 500 + count++));
  const mirror = hash01(g.k, 8) < 0.5;
  const w = g.wall;
  let frame: SetFrame, ground: (x: number, y: number) => number | null;
  if (w) {
    const gap = 2 + Math.round(hash01(g.k, 78) * 3);
    frame = { x: w.n.x * (w.plane + gap) + w.t.x * g.u!, y: w.n.y * (w.plane + gap) + w.t.y * g.u!, z: w.base, facing: (Math.atan2(w.n.y, w.n.x) * 180) / Math.PI };
    ground = () => w.base;
  } else {
    const at = g.at!, up = g.face.normal;
    frame = { x: at.x, y: at.y, z: at.z, facing: (g.facing ?? Math.floor(hash01(g.k, 90) * 4) * 90) + (hash01(g.k, 91) - 0.5) * 4 };
    const probe = g.terrain;
    ground = probe
      ? (x, y) => { const h = probe(x, y); return h && Math.abs(h.z - at.z) <= DROP ? h.z : null; }
      : (x, y) => (!up.z ? at.z : at.z - (up.x * (x - at.x) + up.y * (y - at.y)) / up.z);
  }
  const stood = standSet(g.face.id, pieces, frame, mirror, w ? 'base' : 'floor', ground);
  const made = stood.filter((p): p is PropPlacement => !!p);
  if (!made.length) return [];
  // the whole set moves: out in the open so its middle is on the place, along a wall so it does not run past an end
  const box = bound(made);
  if (!w) {
    const d = new Vector3(g.at!.x - (box.min.x + box.max.x) / 2, g.at!.y - (box.min.y + box.max.y) / 2, 0);
    for (const p of made) move(p, d);
  } else {
    const [lo, hi] = span(made.flatMap((p) => p.pts), w.t);
    const d = hi - lo > w.u1 - w.u0 ? 0 : Math.max(0, w.u0 + 1 - lo) - Math.max(0, hi - w.u1 + 1);
    if (d) for (const p of made) move(p, w.t.clone().multiplyScalar(d));
  }
  const kept: (PropPlacement | null)[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = stood[i], on = pieces[i].on;
    const ok = !!p && (on === undefined || !!kept[on]) && onFace(g, p) && !hits(env, p, g.face.owner) && !taken.some((b) => b.intersectsBox(shrink(p.box, 1.5)))
      && (!g.terrain || on !== undefined || held(g.terrain, p));
    if (!ok && !pieces[i].opt) return [];
    kept.push(ok ? p : null);
  }
  return kept.filter((p): p is PropPlacement => !!p);
}

/** Where else along its wall a place is tried. */
const SLIDE = [0, 64, -64, 128, -128];

/** What has been laid: the props, and the ground each set keeps to itself. */
interface Laid { placed: PropPlacement[]; taken: Box3[]; sets: number; capped: number }
const nothing = (): Laid => ({ placed: [], taken: [], sets: 0, capped: 0 });

/** Lays the set (or fitting) of one place, the first of the theme's that fits; says whether something went down. */
function layGroup(g: Group, preset: PropPreset, env: ScatterEnv, laid: Laid, sets?: PropSet[]): boolean {
  let made: PropPlacement[] = [];
  if (g.mount) {
    made = mountOn(g, preset).filter((p) => onFace(g, p) && !hits(env, p, g.face.owner) && !laid.placed.some((q) => q.box.intersectsBox(shrink(p.box, 1.5))));
  } else {
    // along a wall, a place that is taken moves a little before it is given up
    const spots = g.wall ? SLIDE.map((d) => ({ ...g, u: g.u! + d })).filter((s) => s.u! > g.wall!.u0 && s.u! < g.wall!.u1) : [g];
    const order = sets ?? setsFor(g, preset);
    for (const spot of spots) {
      for (const set of order) {
        made = trySet(spot, set, env, laid.taken);
        if (made.length) break;
      }
      if (made.length) break;
    }
  }
  if (!made.length) return false;
  if (laid.placed.length + made.length > MAX_PROPS) { laid.capped += made.length; return false; }
  if (!g.mount) {
    const n = laid.sets++;
    for (const p of made) p.set = n;
    laid.taken.push(bound(made).expandByScalar(GAP));
  } else {
    laid.taken.push(bound(made));
  }
  laid.placed.push(...made);
  return true;
}

const layGroups = (groups: Group[], preset: PropPreset, env: ScatterEnv, laid: Laid): void => {
  for (const g of groups) layGroup(g, preset, env, laid);
};

/** A place on ground the probe found. */
const onGround = (probe: GroundProbe, hit: { normal: Vector3; owner: number; id: number }, x: number, y: number, z: number, p: number, k: number, pick: number): Group =>
  ({ p, face: { id: hit.id, verts: [], normal: hit.normal, thick: 16, owner: hit.owner }, at: new Vector3(x, y, z), k, pick, terrain: probe });

/** Ground wide enough to put things on: a window sill or the top of a wall is not. */
const broad = (probe: GroundProbe, x: number, y: number, z: number): boolean =>
  [[-24, 0], [24, 0], [0, -24], [0, 24]].every(([dx, dy]) => { const h = probe(x + dx, y + dy); return !!h && Math.abs(h.z - z) <= LEVEL; });

/** Places inside a circle, from a grid anchored at its middle: moving the circle carries the same layout with it. */
function terrainGroups(region: Region, probe: GroundProbe, seed: number): Group[] {
  const out: Group[] = [];
  const { center: c, radius: r } = region;
  for (let i = Math.floor(-r / FLOOR_CELL); i <= Math.floor(r / FLOOR_CELL); i++) {
    for (let j = Math.floor(-r / FLOOR_CELL); j <= Math.floor(r / FLOOR_CELL); j++) {
      const x = c.x + (i + 0.3 + hash01(seed, i, j, 101) * 0.4) * FLOOR_CELL, y = c.y + (j + 0.3 + hash01(seed, i, j, 102) * 0.4) * FLOOR_CELL;
      if (Math.hypot(x - c.x, y - c.y) > r) continue;
      const hit = probe(x, y);
      if (!hit || hit.normal.z < 0.9 || !broad(probe, x, y, hit.z)) continue;
      out.push(onGround(probe, hit, x, y, hit.z, hash01(seed, i, j, 103), Math.floor(hash01(seed, i, j, 105) * 1e9), i + j * 2));
    }
  }
  return out;
}

/** Spacing of the fine grid a brush falls back on when nothing fits at the places under its circle. */
const FINE = 32;

/**
 * For a circle the layout left empty (a small brush, a thin spot): one set, at one of the layout's own places when one
 * takes it, else at the nearest spot of a finer grid that does. A click on valid ground or a wall always lays something.
 */
function fallback(places: Group[], walls: SurfaceFace[], region: Region, probe: GroundProbe | undefined, preset: PropPreset, seed: number, env: ScatterEnv, laid: Laid): void {
  const { center: c, radius: r } = region;
  // a small brush tries the narrowest sets first
  const width = (s: PropSet) => {
    let n = 0;
    const ends = s.build(() => hash01(1, n++)).filter((x) => !x.opt).flatMap((x) => {
      const b = bounds(x.model);
      const half = b ? Math.max(b.max.x - b.min.x, b.max.y - b.min.y) / 2 : 0;
      return [x.along - half, x.along + half];
    });
    return Math.max(...ends) - Math.min(...ends);
  };
  const order = (g: Group) => (r < 192 ? [...setsFor(g, preset)].sort((a, b) => width(a) - width(b)) : setsFor(g, preset));
  // (the one the amount would let in first, so a larger amount keeps it)
  const near = places.filter((g) => !g.mount).sort((a, b) => a.p - b.p);
  if (r >= 128) for (const g of near) if (layGroup(g, preset, env, laid, order(g))) return;
  const fine: Group[] = [];
  if (probe) {
    for (let i = Math.floor((c.x - r) / FINE); i <= Math.floor((c.x + r) / FINE); i++) {
      for (let j = Math.floor((c.y - r) / FINE); j <= Math.floor((c.y + r) / FINE); j++) {
        const x = (i + hash01(seed, i, j, 201)) * FINE, y = (j + hash01(seed, i, j, 202)) * FINE;
        const d = Math.hypot(x - c.x, y - c.y);
        if (d > r) continue;
        const hit = probe(x, y);
        if (hit && hit.normal.z >= 0.9 && broad(probe, x, y, hit.z)) fine.push(onGround(probe, hit, x, y, hit.z, d, Math.floor(hash01(seed, i, j, 205) * 1e9), i + j * 3));
      }
    }
  }
  for (const face of walls) {
    if (Math.abs(face.normal.z) > STEEP || face.raised) continue;
    const w = wallView(face);
    if (!w || w.top - w.base < MIN_WALL) continue;
    const key = faceKey(face);
    const uc = c.x * w.t.x + c.y * w.t.y;
    for (let m = Math.ceil(Math.max(w.u0, uc - r) / FINE); m * FINE <= Math.min(w.u1, uc + r); m++) {
      const g: Group = { p: 0, face, wall: w, u: m * FINE, k: Math.floor(hash01(seed, key, m, 207) * 1e9), pick: m };
      const d = anchorOf(g).distanceTo(c);
      if (d <= r) fine.push({ ...g, p: d });
    }
  }
  fine.sort((a, b) => a.p - b.p);
  for (const g of fine.slice(0, 60)) if (layGroup(g, preset, env, laid, order(g))) return;
}

/** Where a group is anchored, for the brush circle. */
function anchorOf(g: Group): Vector3 {
  if (g.at) return g.at;
  const w = g.wall!;
  return new Vector3(w.t.x * g.u! + w.n.x * w.plane, w.t.y * g.u! + w.n.y * w.plane, w.base + 30);
}

/**
 * Leaves out what a wall stands between: a ground brush lays on its own side only. `walled` says whether a wall is in
 * the way from one place to another. A set or a cover group goes as a whole.
 */
export function sameSide(placed: PropPlacement[], center: Vector3, walled: (from: Vector3, to: Vector3) => boolean): PropPlacement[] {
  const from = center.clone().setZ(center.z + 24);
  const behind = new Set(placed.filter((p) => walled(from, new Vector3((p.box.min.x + p.box.max.x) / 2, (p.box.min.y + p.box.max.y) / 2, from.z))));
  const groups = new Set([...behind].flatMap((p) => (p.cover ? [p.cover.n] : [])));
  const sets = new Set([...behind].flatMap((p) => (p.set === undefined ? [] : [p.set])));
  return placed.filter((p) => !behind.has(p) && !(p.cover && groups.has(p.cover.n)) && !(p.set !== undefined && sets.has(p.set)));
}

// --- A brush on a wall ------------------------------------------------------------------------------------------

/** A wall's face may be this far from the brush's plane and still be the same wall. */
const SAME_PLANE = 4;
/** Scattered props this far out from a wall belong to it (a brush on the wall replaces them). */
const WALL_REACH = 160;

/** Whether a place is one a brush on a wall covers: in front of it, within the radius along it. */
export function onBrushedWall(at: Vector3, region: Region): boolean {
  const n = new Vector3(region.wall!.x, region.wall!.y, 0).normalize(), d = at.clone().sub(region.center);
  const out = d.x * n.x + d.y * n.y, along = d.y * n.x - d.x * n.y;
  return out > -4 && out <= WALL_REACH && Math.abs(along) <= region.radius;
}

/**
 * The wall under a brush: its faces (`facing`), and the stretches of it that reach the ground (`runs`). A wall is often
 * several brushes (around windows and doors); pieces that follow on are one stretch, so that large things fit, and a
 * doorway stays a gap.
 */
function brushedWall(faces: SurfaceFace[], region: Region): { facing: SurfaceFace[]; runs: SurfaceFace[] } {
  const n = new Vector3(region.wall!.x, region.wall!.y, 0).normalize(), t = new Vector3(-n.y, n.x, 0);
  const plane = region.center.dot(n);
  const facing = faces.filter((f) => Math.abs(f.normal.z) <= STEEP && f.normal.dot(n) > 0.95 && Math.abs(f.verts[0].x * n.x + f.verts[0].y * n.y - plane) < SAME_PLANE
    // (The edge of a floor slab is no wall.)
    && Math.max(...f.verts.map((v) => v.z)) - Math.min(...f.verts.map((v) => v.z)) >= MIN_WALL);
  if (!facing.length) return { facing, runs: [] };
  const lowest = (f: SurfaceFace) => Math.min(...f.verts.map((v) => v.z));
  const base = Math.min(...facing.map((f) => f.ground ?? lowest(f)));
  const pieces = facing.filter((f) => lowest(f) <= base + 8).map((f) => {
    const us = f.verts.map((v) => v.x * t.x + v.y * t.y);
    return { f, u0: Math.min(...us), u1: Math.max(...us), top: Math.max(...f.verts.map((v) => v.z)) };
  }).sort((a, b) => a.u0 - b.u0);
  const joined: typeof pieces = [];
  for (const p of pieces) {
    const last = joined[joined.length - 1];
    if (last && p.u0 <= last.u1 + 2) { last.u1 = Math.max(last.u1, p.u1); last.top = Math.max(last.top, p.top); }
    else joined.push({ ...p });
  }
  const at = facing[0].verts[0].x * n.x + facing[0].verts[0].y * n.y;
  const corner = (u: number, z: number) => new Vector3(t.x * u + n.x * at, t.y * u + n.y * at, z);
  const runs = joined.map(({ f, u0, u1, top }): SurfaceFace => ({ id: f.id, verts: [corner(u0, base), corner(u1, base), corner(u1, top), corner(u0, top)], normal: n, thick: f.thick, owner: f.owner, ground: base }));
  return { facing, runs };
}

/** A brush on a wall: the dressing of that wall only, against its foot and up on it; nothing out on open ground. */
function scatterWall(faces: SurfaceFace[], preset: PropPreset, o: ScatterOptions, env: ScatterEnv): ScatterResult {
  const region = o.region!, { facing, runs } = brushedWall(faces, region);
  const share = Math.min(1, Math.max(0, o.amount * BRUSH_SHARE));
  const places = (of: SurfaceFace[], mount: boolean) => of.flatMap((f) => groupsFor(f, preset, o.seed, false)).filter((g) => !!g.mount === mount && onBrushedWall(anchorOf(g), region)).sort((a, b) => a.p - b.p);
  const laid = nothing();
  layGroups(places(facing, true).filter((g) => g.p < share), preset, env, laid);
  const along = places(runs, false);
  layGroups(along.filter((g) => g.p < share), preset, env, laid);
  // A short stretch or a thin spot still gets something.
  if (!laid.sets && runs.length) {
    const centre = region.center.clone().setZ(runs[0].ground! + 30);
    fallback(along, runs, { center: centre, radius: region.radius }, undefined, preset, o.seed, env, laid);
  }
  return { placements: laid.placed, capped: laid.capped, groups: laid.sets };
}

// --- Cover ----------------------------------------------------------------------------------------------------

/** Cell of the world grid cover groups are anchored in: about one group per cell at the largest cover amount. */
const COVER_CELL = 352;
/** Fine grid a brush falls back on for cover when its circle has none. */
const COVER_FINE = 64;
/** Room kept clear between groups, and (half of it) round each piece for walls. */
const LANE = 96;
/** The ground under a group may differ this much in height from the ground at its anchor. */
const COVER_FLAT = 40;
/** A piece that follows the ground: how far above or below the group's middle it may stand, and how steep the ground may be. */
const FOLLOW_REACH = 480, FOLLOW_UP = 0.45;
/** Walls this near turn a group to run along them. */
const WALL_NEAR = 450;

type GroundAt = (x: number, y: number) => { z: number; owner: number; id: number } | null;

interface CoverGroup { p: number; at: Vector3; face: SurfaceFace; k: number; ground: GroundAt }

const wallsOf = (faces: SurfaceFace[]): WallView[] =>
  faces.filter((f) => Math.abs(f.normal.z) <= STEEP).map(wallView).filter((w): w is WallView => !!w && w.top - w.base >= MIN_WALL);

/** The turn that runs a group along the nearest wall (in degrees), if one is near. */
function wallYaw(at: Vector3, walls: WallView[]): number | null {
  let best: WallView | null = null, bd = WALL_NEAR;
  for (const w of walls) {
    const d = at.x * w.n.x + at.y * w.n.y - w.plane;
    const u = at.x * w.t.x + at.y * w.t.y;
    if (d < 0 || d > bd || u < w.u0 - 100 || u > w.u1 + 100) continue;
    best = w;
    bd = d;
  }
  return best ? (Math.atan2(best.t.y, best.t.x) * 180) / Math.PI : null;
}

/** Cover anchors on open ground. A brush's grid is anchored at the middle of its circle, so the same seed gives the same layout wherever it is moved. */
function coverGroups(faces: SurfaceFace[], region: Region | undefined, probe: GroundProbe | undefined, seed: number, cell: number): CoverGroup[] {
  const out: CoverGroup[] = [];
  const add = (i: number, j: number, m: number, ground: GroundAt, face: (x: number, y: number) => SurfaceFace | null, keep: (x: number, y: number) => boolean, from?: Vector3) => {
    const x = (from?.x ?? 0) + (i + hash01(seed, i, j, m, 301)) * cell, y = (from?.y ?? 0) + (j + hash01(seed, i, j, m, 302)) * cell;
    if (!keep(x, y)) return;
    const g = ground(x, y);
    const f = g && face(x, y);
    if (!g || !f) return;
    out.push({ p: hash01(seed, i, j, m, 303), at: new Vector3(x, y, g.z), face: f, k: Math.floor(hash01(seed, i, j, m, 304) * 1e9), ground });
  };
  if (probe && region) {
    const { center: c, radius: r } = region;
    const ground: GroundAt = (x, y) => { const h = probe(x, y); return h && h.normal.z >= 0.9 ? h : null; };
    for (let i = Math.floor(-r / cell); i <= Math.floor(r / cell); i++) {
      for (let j = Math.floor(-r / cell); j <= Math.floor(r / cell); j++) {
        add(i, j, 0, ground, (x, y) => { const h = probe(x, y); return h ? { id: h.id, verts: [], normal: h.normal, thick: 16, owner: h.owner } : null; }, (x, y) => Math.hypot(x - c.x, y - c.y) <= r, c);
      }
    }
    return out;
  }
  for (const face of faces) {
    if (face.normal.z <= FLAT || face.verts.length < 3) continue;
    const xs = face.verts.map((v) => v.x), ys = face.verts.map((v) => v.y);
    const poly = face.verts.map((v): [number, number] => [v.x, v.y]);
    const n = face.normal;
    const ground: GroundAt = (x, y) => (inside(poly, x, y) ? { z: (n.dot(face.verts[0]) - n.x * x - n.y * y) / n.z, owner: face.owner, id: face.id } : null);
    for (let i = Math.floor(Math.min(...xs) / cell); i <= Math.floor(Math.max(...xs) / cell); i++) {
      for (let j = Math.floor(Math.min(...ys) / cell); j <= Math.floor(Math.max(...ys) / cell); j++) {
        add(i, j, 0, ground, () => face, () => true);
      }
    }
  }
  return out;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Which compositions a brush may lay: the shape they suit, or one of them by name. */
export interface CoverFilter { shape?: CoverShape | 'any'; comp?: string }

/** The compositions a theme offers that pass a filter (and have models for their main role), with their weights. */
export function coverChoices(preset: PropPreset, filter: CoverFilter = {}, need?: CoverShape): [Composition, number][] {
  const cover = preset.cover;
  if (!cover) return [];
  const out: [Composition, number][] = [];
  for (const [id, w] of cover.comps) {
    const comp = composition(id);
    if (!comp || !cover.roles[comp.roles[0]]) continue;
    if (need && comp.shape !== need) continue;
    if (filter.shape && filter.shape !== 'any' && comp.shape !== filter.shape) continue;
    if (filter.comp && filter.comp !== comp.id) continue;
    out.push([comp, w]);
  }
  return out;
}

/** What a composition is made of in a theme, and how far it reaches. */
function buildCover(k: number, preset: PropPreset, filter: CoverFilter, length?: number): { id: string; height: CoverHeight; members: Member[]; reach: number; oriented: boolean } | null {
  const cover = preset.cover;
  const choices = coverChoices(preset, filter, length === undefined ? undefined : 'linear');
  if (!cover || !choices.length) return null;
  const r = (slot: number) => hash01(k, slot);
  const total = choices.reduce((a, [, w]) => a + w, 0);
  let at = r(900) * total;
  let comp = choices[choices.length - 1][0];
  for (const [c, w] of choices) { if ((at -= w) < 0) { comp = c; break; } }
  const pick = (role: string, slot: number): string | null => {
    const pool = cover.roles[role] ?? (role === 'debris' ? (cover.roles.chunk ?? cover.roles.accent) : undefined);
    return pool?.length ? pickModel(pool, r(slot + 500)) : null;
  };
  const ctx = { r, pick };
  const members = length !== undefined ? comp.line?.(ctx, length) : comp.build(ctx);
  if (!members?.length) return null;
  const extent = (m: Member) => Math.hypot(m.x, m.y) + Math.hypot(dims(m.model).len, dims(m.model).dep) / 2;
  return { id: comp.id, height: comp.height, members, reach: Math.max(...members.map(extent)), oriented: !!comp.oriented };
}

const pickModel = (models: [string, number][], r: number): string => {
  const total = models.reduce((s, [, w]) => s + w, 0);
  let at = r * total;
  for (const [m, w] of models) { if ((at -= w) < 0) return m; }
  return models[models.length - 1][0];
};

/** Where a member stands in the world and which way it turns. */
type Frame = (m: Member) => { x: number; y: number; yaw: number };

/**
 * One try at laying a composition: every required member must fit, the rest may drop out. `frame` says where each member
 * stands; `flat` limits how far the ground may differ from the anchor's (not for a line, which follows the ground).
 */
function tryCover(anchorZ: number | null, members: Member[], frame: Frame, ground: GroundAt, n: number, id: string, env: ScatterEnv, taken: PropPlacement[], lenient = false, tall?: GroundAt): PropPlacement[] | null {
  const mine: (PropPlacement | null)[] = [];
  const owners: number[] = [];
  // the rubble laid so far, as domes another rock of the heap can rest on (the middle rock is not one)
  const domes: { x: number; y: number; r: number; base: number; h: number }[] = [];
  for (const m of members) {
    const base = m.onTop !== undefined ? mine[m.onTop] : undefined;
    const skip = () => (m.optional || lenient ? (mine.push(null), owners.push(0), true) : false);
    if (m.onTop !== undefined && !base) { if (skip()) continue; return null; }
    const f = frame(m);
    const follow = !!m.follow && !base;
    const g = base ? null : (follow && tall ? tall : ground)(f.x, f.y);
    if (!base && (!g || (anchorZ !== null && Math.abs(g.z - anchorZ) > (follow ? FOLLOW_REACH : COVER_FLAT)))) { if (skip()) continue; return null; }
    const cs = corners(m.model, rotation(m.pitch ?? 0, f.yaw, m.roll ?? 0));
    if (!cs) { if (skip()) continue; return null; }
    const xs = cs.map((c) => c.x), ys = cs.map((c) => c.y), zs = cs.map((c) => c.z);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    let floorZ = base ? base.box.max.z : g!.z;
    if (follow) {
      // on a slope it settles to the low side, but never buries more than a third of itself on the high one
      let low = floorZ;
      for (const c of cs) { const h = (tall ?? ground)(f.x + (c.x - cx) * 0.8, f.y + (c.y - cy) * 0.8); if (h) low = Math.min(low, h.z); }
      // (but not down a cliff)
      floorZ = Math.max(low, floorZ - (Math.max(...zs) - Math.min(...zs)) * 0.7);
    }
    const origin = new Vector3(f.x - cx, f.y - cy, floorZ - Math.min(...zs) + (m.lift ?? 0));
    let raised = (m.lift ?? 0) > 2;
    if (follow) {
      // Seated by its flat base (the model's origin), deep enough that no edge of the base is off the ground however it
      // is tilted; raised only as far as there is rock under its middle to carry it.
      const b = bounds(m.model)!, high = b.max.z - b.min.z, across = Math.max(b.max.x - b.min.x, b.max.y - b.min.y) / 2;
      const tip = Math.hypot(Math.sin(rad(m.pitch ?? 0)), Math.sin(rad(m.roll ?? 0)));
      let under = floorZ;
      for (const d of domes) { const k = Math.hypot(f.x - d.x, f.y - d.y) / d.r; if (k < 1) under = Math.max(under, d.base + d.h * Math.sqrt(1 - k * k)); }
      const up = Math.min(Math.max(0, m.lift ?? 0), under - floorZ), sunk = Math.min(0, m.lift ?? 0);
      raised = up > 2;
      origin.set(f.x, f.y, floorZ + up + sunk - high * (raised ? 0.25 : 0.12) - across * tip);
      if (mine.length) domes.push({ x: f.x, y: f.y, r: across * 0.85, base: origin.z, h: high * 0.85 });
    }
    const p = place(g?.id ?? base!.face, m.model, cs, origin, [m.pitch ?? 0, f.yaw, m.roll ?? 0], 'floor');
    p.cover = { id, n };
    if (base || raised) p.onTop = true;
    if (!base && !follow && p.pts.some((q) => { const h = ground(f.x + (q.x - f.x) * 0.85, f.y + (q.y - f.y) * 0.85); return !h || Math.abs(h.z - floorZ) > Math.max(DROP + 8, Math.max(p.box.max.x - p.box.min.x, p.box.max.y - p.box.min.y) * 0.1); })) { if (skip()) continue; return null; }
    // room: clear of brushes by a little over a third of a lane, of props by a little, never inside a neighbour in the group
    const test = p.box.clone();
    test.min.z += 1.5;
    test.max.z -= 1.5;
    const wide = test.clone();
    wide.min.x -= LANE / 3; wide.min.y -= LANE / 3; wide.max.x += LANE / 3; wide.max.y += LANE / 3;
    const owner = g?.owner ?? owners[m.onTop!] ?? 0;
    // (the pieces of one group are laid out to touch, so they are not tested against each other)
    const hit = env.blocked(wide, owner, undefined, follow) || taken.some((q) => q.box.intersectsBox(test));
    if (hit) { if (skip()) continue; return null; }
    mine.push(p);
    owners.push(owner);
  }
  const out = mine.filter((q): q is PropPlacement => !!q);
  // one lone piece is not a group
  return out.length >= Math.min(2, members.length) ? out : null;
}

/** The frame of a group anchored at a point, turned (and mirrored). */
function anchoredFrame(at: Vector3, yaw: number, mirror: boolean): Frame {
  const co = Math.cos(rad(yaw)), si = Math.sin(rad(yaw));
  return (m) => {
    const ly = mirror ? -m.y : m.y;
    return { x: at.x + m.x * co - ly * si, y: at.y + m.x * si + ly * co, yaw: yaw + (mirror ? (m.flipYaw ?? -m.yaw) : m.yaw) };
  };
}

/**
 * A hand-drawn stroke wobbles by a few units at every mouse sample, which turns each piece a different way. This resamples
 * it evenly and averages each point with its neighbours a few pieces either side, keeping the ends and the real bends.
 */
export function smoothPath(path: Vector3[]): Vector3[] {
  if (path.length < 3) return path;
  const STEP = 16, REACH = 6;
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  const total = cum[cum.length - 1];
  if (total < STEP * 2) return path;
  const n = Math.max(2, Math.round(total / STEP));
  const pts: Vector3[] = [];
  let seg = 1;
  for (let k = 0; k <= n; k++) {
    const d = (k / n) * total;
    while (seg < cum.length - 1 && cum[seg] < d) seg++;
    const span = cum[seg] - cum[seg - 1] || 1, t = Math.min(1, Math.max(0, (d - cum[seg - 1]) / span));
    pts.push(new Vector3(path[seg - 1].x + (path[seg].x - path[seg - 1].x) * t, path[seg - 1].y + (path[seg].y - path[seg - 1].y) * t, path[seg - 1].z + (path[seg].z - path[seg - 1].z) * t));
  }
  return pts.map((p, k) => {
    if (k === 0 || k === n) return p;
    // (a narrower window near the ends, so they stay where they were drawn)
    const w = Math.min(REACH, k, n - k);
    let x = 0, y = 0;
    for (let j = k - w; j <= k + w; j++) { x += pts[j].x; y += pts[j].y; }
    return new Vector3(x / (2 * w + 1), y / (2 * w + 1), p.z);
  });
}

/** The frame of a group laid along a path: x is the distance along it, y the distance to the side. */
function pathFrame(rough: Vector3[], mirror: boolean): { frame: Frame; length: number } {
  const path = smoothPath(rough);
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  const length = cum[cum.length - 1];
  const at = (s: number) => {
    const d = Math.min(Math.max(s, 0), length);
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const seg = cum[i] - cum[i - 1] || 1, t = (d - cum[i - 1]) / seg;
    const a = path[i - 1], b = path[i];
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, tx: (b.x - a.x) / seg, ty: (b.y - a.y) / seg };
  };
  return {
    length,
    frame: (m) => {
      const ly = mirror ? -m.y : m.y;
      let p = at(m.x);
      if (m.span) {
        // along the chord of the stretch it covers: one straight piece of wall, its ends on the path
        const a = at(m.x - m.span / 2), b = at(m.x + m.span / 2);
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d > 1) p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, tx: (b.x - a.x) / d, ty: (b.y - a.y) / d };
      }
      return { x: p.x - p.ty * ly, y: p.y + p.tx * ly, yaw: (Math.atan2(p.ty, p.tx) * 180) / Math.PI + (mirror ? (m.flipYaw ?? -m.yaw) : m.yaw) };
    },
  };
}

/** Lays the cover groups the amount lets in (and, for a brush with none, the nearest of a finer grid), keeping a lane between them. */
function layCover(groups: CoverGroup[], preset: PropPreset, o: ScatterOptions, walls: WallView[], env: ScatterEnv, placed: PropPlacement[], seq: { n: number }, limit: number): number {
  const sites: { c: Vector3; r: number }[] = [];
  let laid = 0;
  for (const g of groups) {
    if (laid >= limit || placed.length > MAX_PROPS - 24) break;
    const b = buildCover(g.k, preset, o.only ?? {});
    if (!b) continue;
    if (sites.some((s) => s.c.distanceTo(g.at) < s.r + b.reach + LANE)) continue;
    const along = wallYaw(g.at, walls);
    // away from walls every group of one layout faces the same way (the Rotate setting turns them all)
    const free = Math.floor(hash01(o.seed, 910) * 2) * 90;
    const base = (along ?? free) + (o.turn ?? 0);
    // (a group with a front is never turned about or mirrored to make it fit: it is left out instead)
    const turns = b.oriented ? [base] : [base, base + 180, base + 90, base + 270];
    let made: PropPlacement[] | null = null;
    for (let v = 0; v < turns.length * (b.oriented ? 1 : 2) && !made; v++) {
      const mirror = (v & 1) === 1;
      made = tryCover(g.at.z, b.members, anchoredFrame(g.at, turns[v >> 1], mirror), g.ground, seq.n, b.id, env, placed, false, o.tall && probeGround(o.tall, FOLLOW_UP));
    }
    if (!made) continue;
    seq.n++;
    laid++;
    placed.push(...made);
    sites.push({ c: g.at, r: b.reach });
  }
  return laid;
}

/** Ground from a probe, flat enough to stand on. */
const probeGround = (probe: GroundProbe, up = 0.9): GroundAt => (x, y) => { const h = probe(x, y); return h && h.normal.z >= up ? h : null; };

export interface StampOptions {
  size?: number;
  spread?: number;
  rubble?: number;
  seed: number;
  /** The dressing amount: how much debris gathers. */
  amount: number;
  at: Vector3;
  /** Degrees. */
  yaw: number;
  mirror: boolean;
  only?: CoverFilter;
  /** A probe reaching far above and below, for the pieces that follow the ground. */
  tall?: GroundProbe;
}

export interface StampResult { placements: PropPlacement[]; id?: string; reason?: string }

/**
 * One composition laid where the user puts it, turned the way they say. Its content depends only on the seed (not on the
 * place), so turning it or moving it shows the same group; a new seed is a new group.
 */
export function layStamp(preset: PropPreset, o: StampOptions, probe: GroundProbe, env: ScatterEnv): StampResult {
  setRockStyle(o.size, o.spread, o.rubble);
  if (!preset.cover) return { placements: [], reason: 'This theme has no cover.' };
  const b = buildCover(Math.floor(hash01(o.seed, 7777) * 1e9), preset, o.only ?? {});
  if (!b) return { placements: [], reason: 'This theme has no cover of that kind.' };
  const tall = o.tall && probeGround(o.tall, FOLLOW_UP);
  const g = (tall && b.members[0].follow ? tall : probeGround(probe))(o.at.x, o.at.y);
  if (!g) return { placements: [], reason: 'No flat ground here.' };
  const made = tryCover(g.z, b.members, anchoredFrame(new Vector3(o.at.x, o.at.y, g.z), o.yaw, o.mirror), probeGround(probe), 0, b.id, env, [], false, tall);
  return made ? { placements: made, id: b.id } : { placements: [], id: b.id, reason: 'No room for it here: try turning it, mirroring it, or another place.' };
}

export interface LineOptions {
  size?: number;
  spread?: number;
  rubble?: number;
  seed: number;
  amount: number;
  /** Where the line runs (the ground is found under each point). */
  path: Vector3[];
  mirror: boolean;
  only?: CoverFilter;
  tall?: GroundProbe;
}

/** The longest line one stroke lays. */
export const MAX_LINE = 4000;

/** A linear composition laid along a path: as many pieces as its length takes, lanes through it, following bends. */
export function layLine(preset: PropPreset, o: LineOptions, probe: GroundProbe, env: ScatterEnv): StampResult {
  setRockStyle(o.size, o.spread, o.rubble);
  if (!preset.cover) return { placements: [], reason: 'This theme has no cover.' };
  const { frame, length } = pathFrame(o.path, o.mirror);
  if (length < 48) return { placements: [], reason: 'Drag a little further.' };
  const len = Math.min(length, MAX_LINE);
  const b = buildCover(Math.floor(hash01(o.seed, 8888) * 1e9), preset, o.only ?? {}, len);
  if (!b) return { placements: [], reason: 'This theme has no line cover.' };
  // a blocked stretch leaves a gap in the line rather than stopping it
  const made = tryCover(null, b.members, frame, probeGround(probe), 0, b.id, env, [], true, o.tall && probeGround(o.tall, FOLLOW_UP));
  return made ? { placements: made, id: b.id } : { placements: [], id: b.id, reason: 'No room along that line.' };
}

/** The turn (degrees) that runs a group along the nearest wall of these faces, or null when none is near. */
export function alignYaw(at: Vector3, faces: SurfaceFace[]): number | null {
  return wallYaw(at, wallsOf(faces));
}

/**
 * Lays props: first the cover compositions (larger arrangements on open ground, a lane between them), then the
 * dressing: whole sets at the places the faces offer, those the amount lets in, in priority order (so a bigger amount
 * keeps what a smaller one placed), clear ground between them, up to MAX_PROPS. With a region (a brush) only the places
 * inside the circle are used, out of a layout that is the same wherever the circle is.
 */
export function scatterProps(faces: SurfaceFace[], preset: PropPreset, o: ScatterOptions, env: ScatterEnv): ScatterResult {
  setRockStyle(o.size, o.spread, o.rubble);
  if (o.region?.wall) return scatterWall(faces, preset, o, env);
  const share = Math.min(1, Math.max(0, o.amount * (o.region ? BRUSH_SHARE : SHARE)));
  const laid = nothing();
  const placed = laid.placed;
  const seq = { n: 0 };
  // cover: the largest pieces go down first, so the dressing works round them
  const coverShare = Math.min(1, Math.max(0, (o.cover ?? 0) / MAX_AMOUNT));
  if (coverShare > 0 && preset.cover) {
    const walls = wallsOf(faces);
    const grid = coverGroups(faces, o.region, (preset.id === 'arcticrocks' && o.tall) || o.probe, o.seed, COVER_CELL).filter((g) => g.p < coverShare).sort((a, b) => a.p - b.p);
    const count = layCover(grid, preset, o, walls, env, placed, seq, o.region ? 40 : Infinity);
    // a brush with no cover under it still lays one: the nearest of a finer grid
    if (!count && o.region && o.probe) {
      const { center } = o.region;
      const fine = coverGroups(faces, o.region, (preset.id === 'arcticrocks' && o.tall) || o.probe, o.seed, COVER_FINE).map((g) => ({ ...g, p: g.at.distanceTo(center) })).sort((a, b) => a.p - b.p).slice(0, 90);
      layCover(fine, preset, o, walls, env, placed, seq, 1);
    }
    // the sets keep off the cover
    laid.taken.push(...placed.map((p) => p.box.clone().expandByScalar(GAP)));
  }
  const floorsFromFaces = !o.probe;
  let all = faces.flatMap((f) => groupsFor(f, preset, o.seed, floorsFromFaces));
  if (o.region && o.probe) all.push(...terrainGroups(o.region, o.probe, o.seed));
  if (o.region) { const { center, radius } = o.region; all = all.filter((g) => g.terrain || anchorOf(g).distanceTo(center) <= radius); }
  const walls = wallsOf(faces);
  const turn = o.turn ?? 0;
  for (const g of all) {
    if (!g.at) continue;
    const along = wallYaw(g.at, walls);
    // (away from walls every set of one layout faces the same way as the cover groups do, so a brush lays a coherent area)
    g.facing = (along ?? Math.floor(hash01(o.seed, 910) * 2) * 90) - 90 + turn;
  }
  // fittings first: the sets keep clear of them
  layGroups(all.filter((g) => g.p < share).sort((a, b) => Number(!!b.mount) - Number(!!a.mount) || a.p - b.p), preset, env, laid);
  // a circle the layout left empty still gets something
  if (!placed.length && o.region) fallback(all, faces, o.region, o.probe, preset, o.seed, env, laid);
  return { placements: placed, capped: laid.capped, groups: laid.sets + seq.n };
}
