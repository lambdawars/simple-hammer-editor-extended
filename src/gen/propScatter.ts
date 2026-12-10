/**
 * Prop scatter: groups of props laid on the surfaces of brushes by rule. A surface is judged for what it is — the
 * floor, the foot of a building wall, a freestanding fence, a wall above head height — and each kind takes the props
 * that belong there: clutter on the ground, things that stand against a wall, things that lean on it, fittings
 * mounted on it.
 *
 * Pure (no editor): the edit layer (src/edit/props.ts) hands in faces and a way to ask whether a box is taken, and
 * adds the entities. The layout depends only on the seed and where the faces are, never on side ids or the order
 * they were given in, so a rebuilt fence lays its props the same way again; and a bigger amount only adds props.
 */
import { Box3, Matrix4, Vector3 } from 'three';
import { MODEL_BOUNDS } from './poi/models.ts';
import { faceKey, hash01 } from './dressing.ts';
import { composition, dims, type Composition, type CoverHeight, type CoverShape, type Member } from './propCover.ts';

// --- Catalog --------------------------------------------------------------------------------------------------

/** Where a rule lays its props: the open floor, the foot of a wall, or up on a wall. */
export type PropSite = 'floor' | 'base' | 'mount';

/**
 * How a rule lays a group. `single`: one prop. `stack`: a second on top of the first. `row`: two or three along the
 * wall (or any way on the floor). `pile`: several of the (small) models heaped. `lean`: stood up against the wall.
 */
export type PropKind = 'single' | 'stack' | 'row' | 'pile' | 'lean';

export interface PropRule {
  site: PropSite;
  kind: PropKind;
  /** Models with their weights. */
  models: [string, number][];
  weight: number;
  /** Mounted props: the height range of their middle above the foot of the wall. */
  height?: [number, number];
}

/** The larger arrangements a theme lays as cover: which models play which role, and which compositions it uses. */
export interface PropCover { roles: Record<string, [string, number][]>; comps: [string, number][] }
export interface PropPreset { id: string; label: string; icon: string; hint: string; rules: PropRule[]; cover?: PropCover }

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

const crates: [string, number][] = [['props_junk/wood_crate001a_static', 3], ['props_junk/wood_crate002a_static', 2], ['pg_props/pg_obj/pg_crate', 1]];
const barrels: [string, number][] = [['props_c17/oildrum001_static', 3], ['props_borealis/bluebarrel001_static', 2], ['pg_props/pg_obj/pg_barrel', 1]];
const bins: [string, number][] = [['props_junk/trashdumpster01a_static', 1], ['props_junk/trashbin01a', 3], ['props_trainstation/trashcan_indoor001a', 1]];
const litter: [string, number][] = [['props_junk/cardboard_box001a_static', 3], ['props_junk/plasticcrate01a', 2], ['props_junk/garbage_takeoutcarton001a', 2], ['props_junk/garbage_glassbottle001a', 1], ['props_junk/garbage_glassbottle003a', 1]];
const tires: [string, number][] = [['props_vehicles/apc_tire001_static', 2], ['props_vehicles/tire001b_truck_static', 2], ['props_silo/tirestack3', 1]];
const barriers: [string, number][] = [['props_c17/concrete_barrier001a', 3], ['props_wasteland/barricade002a', 2], ['props_combine/combine_barricade_short01a', 1]];

export const PROP_PRESETS: PropPreset[] = [
  {
    id: 'alley', label: 'Back alley', icon: '🗑', hint: 'Bins, crates and cardboard against the walls, a pallet or ladder leaned on them, a sign or light up on the wall, litter on the ground.',
    cover: { roles: {'barrier':[['props_junk/trashdumpster02',2],['props_c17/concrete_barrier001a',1]], 'low':[['props_junk/trashdumpster01a_static',2],['props_junk/wood_crate002a_static',1]], 'crate':[['props_junk/wood_crate001a_static',3],['props_junk/wood_crate002a_static',2]], 'rubbleBig':[['pg_props/pg_buildings/pg_scrap_pile_small',2],['props_pipes/concrete_pipe001a',1]], 'chunk':[['props_junk/cinderblock01a_large',2],['props_junk/plasticcrate01a',1],['props_junk/cardboard_box001a_static',2]], 'accent':[['props_c17/oildrum001_static',2],['props_junk/trashbin01a',1]]}, comps: [['crates',4],['barricadeLine',2],['nest',2],['rubble',2]] },
    rules: [
      { site: 'base', kind: 'stack', models: crates, weight: 4 },
      { site: 'base', kind: 'single', models: bins, weight: 4 },
      { site: 'base', kind: 'row', models: [['props_junk/cardboard_box001a_static', 1]], weight: 2 },
      { site: 'base', kind: 'single', models: barrels, weight: 2 },
      { site: 'base', kind: 'lean', models: [['props_junk/wood_pallet001a_static', 2], ['props_forest/ladderwood', 1]], weight: 1.5 },
      { site: 'mount', kind: 'single', models: [['props_forest/light_outdoor', 2], ['props_junk/ravenholmsign', 1], ['props_trainstation/payphone001a', 1]], weight: 1, height: [70, 190] },
      { site: 'floor', kind: 'pile', models: litter, weight: 4 },
      { site: 'floor', kind: 'single', models: bins, weight: 1 },
      { site: 'floor', kind: 'single', models: barrels, weight: 1 },
    ],
  },
  {
    id: 'warzone', label: 'Barricades & debris', icon: '🚧', hint: 'Concrete barriers, furniture and sheet metal dragged against walls, tyres, pipes, cinder blocks and rubble on the ground, a warning sign.',
    cover: { roles: {'barrier':[['props_c17/concrete_barrier001a',3],['brush/barricade_concrete_256',2],['pg_props/pg_buildings/rebels/pg_rebel_barricade',1],['props_combine/combine_barricade_short01a',1]], 'low':[['props_outland/haybale_large',3],['props_silo/tirestack',1],['props_c17/concrete_barrier001a',2]], 'container':[['props_wasteland/cargo_container01',2],['props_wasteland/cargo_container01b',1],['props_wasteland/cargo_container01c',1]], 'vehicle':[['props_vehicles/car002a',2],['props_vehicles/car003a',2],['props_vehicles/car004a',1],['props_vehicles/van001a',2],['props_vehicles/truck001a',1],['props_vehicles/trailer002a',1]], 'wall':[['brush/barricade_concrete_256',2],['pg_props/pg_buildings/other/pg_old_wall_barrikade',2],['pg_props/pg_buildings/rebels/pg_rebel_barricade',1]], 'rubbleBig':[['cliffs/rocks_medium01',2],['cliffs/rocks_large01',1],['pg_props/pg_buildings/pg_scrap_pile02',2],['props_pipes/concrete_pipe001a',1]], 'chunk':[['props_junk/cinderblock01a_large',3],['props_wasteland/rockgranite03a',2],['props_junk/wood_crate001a_static',1],['props_junk/plasticcrate01a',1]], 'crate':[['props_junk/wood_crate001a_static',3],['props_junk/wood_crate002a_static',2],['pg_props/pg_obj/pg_crate',1]], 'accent':[['props_junk/trafficcone001a',2],['props_c17/oildrum001_static',2],['props_vehicles/apc_tire001_static',1],['props_silo/tirestack3',1]]}, comps: [['barricadeLine',4],['nest',3],['containers',2],['wreck',2],['rubble',3],['crates',2],['ruin',2],['checkpoint',1]] },
    rules: [
      { site: 'base', kind: 'row', models: barriers, weight: 4 },
      { site: 'base', kind: 'row', models: [['props_combine/combine_barricade_med01a', 2], ['props_combine/combine_barricade_med02a', 1], ['props_combine/combine_barricade_tall01a', 1]], weight: 2.5 },
      { site: 'base', kind: 'row', models: [['props_outland/haybale_large', 1]], weight: 1.5 },
      { site: 'base', kind: 'row', models: [['props_c17/furniturecouch001a_static', 2], ['props_c17/furnituremattress001a_static', 1], ['props_c17/furniturebed001a_static', 1]], weight: 1.5 },
      { site: 'base', kind: 'stack', models: crates, weight: 2 },
      { site: 'base', kind: 'single', models: [['props_silo/tirestack', 1], ['props_silo/tirestack3', 1], ['props_junk/trafficcone001a', 2]], weight: 2 },
      { site: 'base', kind: 'single', models: [['props_wasteland/dockplank01a', 1], ['props_junk/ibeam01a', 1], ['props_pipes/concrete_pipe001a', 1]], weight: 1 },
      { site: 'base', kind: 'lean', models: [['pg_props/pg_obj/pg_corrugated_metal', 1], ['props_junk/wood_pallet001a_static', 1], ['props_wasteland/dockplank01a', 1]], weight: 1 },
      { site: 'mount', kind: 'single', models: [['pg_props/pg_obj/pg_danger_sign_death_static', 1], ['props_junk/ravenholmsign', 1]], weight: 1, height: [90, 170] },
      { site: 'floor', kind: 'pile', models: [['props_junk/cinderblock01a_large', 3], ...tires, ['props_junk/trafficcone001a', 2], ['props_wasteland/barricade001a', 1], ['props_foliage/rock_forest03', 1]], weight: 4 },
      { site: 'floor', kind: 'row', models: barriers, weight: 2 },
      { site: 'floor', kind: 'row', models: [['props_junk/ibeam01a_cluster01', 1], ['props_pipes/concrete_pipe001a', 1], ['props_wasteland/dockplank01a', 1]], weight: 1.5 },
      { site: 'floor', kind: 'single', models: [['pg_props/pg_buildings/other/pg_rock_barricade', 1], ['pg_props/pg_buildings/rebels/pg_rebel_barricade', 1], ['brush/barricade_concrete_256', 1]], weight: 2 },
      { site: 'floor', kind: 'pile', models: [['props_junk/cardboard_box001a_static', 1], ['props_junk/plasticcrate01a', 1], ['props_junk/garbage_takeoutcarton001a', 1]], weight: 1 },
    ],
  },
  {
    id: 'roadblock', label: 'Roadblock', icon: '⛔', hint: 'A deliberate line of concrete and Combine barriers, cones at the ends, a warning sign above.',
    cover: { roles: {'barrier':[['props_c17/concrete_barrier001a',3],['brush/barricade_concrete_256',2],['props_combine/combine_barricade_med01a',2],['props_combine/combine_barricade_med02a',1]], 'low':[['props_c17/concrete_barrier001a',1]], 'vehicle':[['props_vehicles/car002a',2],['props_vehicles/car003a',2],['props_vehicles/van001a',2],['props_vehicles/truck001a',1]], 'debris':[['props_vehicles/apc_tire001_static',1],['props_junk/cinderblock01a_large',1]], 'accent':[['props_junk/trafficcone001a',3],['props_c17/oildrum001_static',1]]}, comps: [['checkpoint',4],['barricadeLine',4],['wreck',2],['nest',1]] },
    rules: [
      { site: 'base', kind: 'row', models: barriers, weight: 6 },
      { site: 'base', kind: 'row', models: [['props_combine/combine_barricade_med01a', 2], ['props_combine/combine_barricade_med02a', 2]], weight: 3 },
      { site: 'base', kind: 'single', models: [['props_junk/trafficcone001a', 1]], weight: 2 },
      { site: 'base', kind: 'lean', models: [['pg_props/pg_obj/pg_corrugated_metal', 1]], weight: 0.8 },
      { site: 'mount', kind: 'single', models: [['pg_props/pg_obj/pg_danger_sign_death_static', 1]], weight: 1, height: [90, 180] },
      { site: 'floor', kind: 'row', models: barriers, weight: 4 },
      { site: 'floor', kind: 'row', models: [['props_junk/trafficcone001a', 1], ['props_wasteland/barricade001a', 1]], weight: 3 },
      { site: 'floor', kind: 'pile', models: [['props_junk/cinderblock01a_large', 2], ['props_vehicles/tire001b_truck_static', 1], ['props_junk/trafficcone001a', 1]], weight: 1 },
    ],
  },
  {
    id: 'industrial', label: 'Industrial yard', icon: '🏭', hint: 'Drums, crate stacks, pallets and pipes at the foot of the walls, floodlights above, drums and crates on the ground.',
    cover: { roles: {'barrier':[['props_c17/concrete_barrier001a',2],['brush/barricade_concrete_256',1]], 'container':[['props_wasteland/cargo_container01',2],['props_wasteland/cargo_container01b',1],['props_wasteland/cargo_container01c',1],['props/crates/container01',1]], 'machine':[['props_outland/generator_static01a',2],['props_mining/diesel_generator_static',2],['props_canal/generator01',1],['props_mining/oiltank01',1],['props_wasteland/horizontalcoolingtank04',1]], 'pipe':[['props_pipes/concrete_pipe001a',1],['props_pipes/concrete_pipe001b',1]], 'crate':[['props_junk/wood_crate001a_static',3],['props_junk/wood_crate002a_static',2],['props_forest/footlocker01_closed',1]], 'rubbleBig':[['props_pipes/concrete_pipe001a',2],['pg_props/pg_buildings/pg_scrap_pile02',1]], 'chunk':[['props_junk/wood_pallet001a_static',1],['props_junk/plasticcrate01a',1],['props_silo/tirestack3',1]], 'accent':[['props_c17/oildrum001_static',3],['props_borealis/bluebarrel001_static',2],['props_silo/barrelwarning',1]]}, comps: [['containers',3],['machinery',3],['crates',3],['barricadeLine',2],['rubble',1]] },
    rules: [
      { site: 'base', kind: 'row', models: barrels, weight: 4 },
      { site: 'base', kind: 'stack', models: crates, weight: 3 },
      { site: 'base', kind: 'single', models: [['props_pipes/concrete_pipe001a', 1], ['props_junk/propane_tank001a', 1], ['props_outland/generator_static01a', 1]], weight: 1.5 },
      { site: 'base', kind: 'lean', models: [['props_junk/wood_pallet001a_static', 1]], weight: 1.5 },
      { site: 'mount', kind: 'single', models: [['props_forest/floodlight', 2], ['props_wasteland/light_spotlight01_base', 1]], weight: 1, height: [140, 230] },
      { site: 'floor', kind: 'row', models: barrels, weight: 2 },
      { site: 'floor', kind: 'stack', models: crates, weight: 2 },
      { site: 'floor', kind: 'pile', models: [['props_junk/wood_pallet001a_static', 1], ['props_junk/plasticcrate01a', 1], ['props_silo/tirestack3', 1]], weight: 2 },
    ],
  },
  {
    id: 'combine', label: 'Combine outpost', icon: '⬡', hint: 'Combine barricades and supply crates against the walls, cameras, lights and monitors on them.',
    cover: { roles: {'barrier':[['props_combine/combine_barricade_short01a',2],['props_combine/combine_barricade_short02a',2],['props_combine/combine_barricade_med01a',2],['props_combine/combine_barricade_tall01a',1]], 'low':[['props_combine/combine_barricade_short01a',2],['props_combine/combine_barricade_short02a',2]], 'crate':[['pg_props/pg_obj/ja_combine_crate',3],['pg_props/pg_obj/ja_combine_crate_big',1]], 'vehicle':[['combine_apc_static',2],['combine_apc_destroyed_gib01_static',1]], 'wall':[['props_combine/combine_barricade_med02a',2],['props_combine/combine_barricade_tall01a',1]], 'chunk':[['pg_props/pg_obj/ja_combine_crate',1]], 'accent':[['props_junk/trafficcone001a',1]]}, comps: [['barricadeLine',4],['nest',3],['crates',2],['checkpoint',1],['wreck',1]] },
    rules: [
      { site: 'base', kind: 'single', models: [['props_combine/combine_barricade_short01a', 2], ['props_combine/combine_barricade_short02a', 2], ['props_combine/combine_barricade_med01a', 1]], weight: 4 },
      { site: 'base', kind: 'stack', models: [['pg_props/pg_obj/ja_combine_crate', 3], ['pg_props/pg_obj/ja_combine_crate_big', 1]], weight: 3 },
      { site: 'mount', kind: 'single', models: [['props_combine/combinecamera001', 2], ['props_combine/combine_light002a', 2], ['props_combine/combine_intmonitor001', 1]], weight: 1.2, height: [110, 220] },
      { site: 'floor', kind: 'single', models: [['props_combine/combine_barricade_short02a', 2], ['pg_props/pg_obj/ja_combine_crate_big', 1]], weight: 2 },
      { site: 'floor', kind: 'pile', models: [['pg_props/pg_obj/ja_combine_crate', 1]], weight: 2 },
    ],
  },
  {
    id: 'yard', label: 'Yard & farm', icon: '🌾', hint: 'Haybales, troughs, planters and shrubs against walls, carts and logs on the grass.',
    cover: { roles: {'hedge':[['props_foliage/hedge_128',2],['props_foliage/hedge_256',2]], 'low':[['props_outland/haybale_large',3],['props_outland/trough_farm01',1]], 'crate':[['props_junk/wood_crate001a_static',2],['props_junk/wood_crate002a_static',1]], 'vehicle':[['props_mining/flatbed_cart01',2],['props_silo/pushcart_static',1]], 'barrier':[['props_foliage/hedge_128',1]], 'rubbleBig':[['cliffs/rocks_medium01',2],['props_foliage/forestrock_cluster01',1],['props_foliage/fallentree01',1]], 'chunk':[['props_foliage/rock_forest01',2],['props_foliage/rock_forest02',2],['props_foliage/shrub_small',1]], 'accent':[['props_foliage/tree_stump01',1],['props_foliage/shrub_small',2]]}, comps: [['hedgerow',3],['nest',3],['rubble',2],['crates',1],['wreck',1]] },
    rules: [
      { site: 'base', kind: 'row', models: [['props_outland/haybale_large', 1]], weight: 3 },
      { site: 'base', kind: 'single', models: [['props_outland/trough_farm01', 1], ['props_foliage/mall_pot_square02', 1], ['props_silo/pushcart_static', 1]], weight: 3 },
      { site: 'base', kind: 'single', models: [['props_foliage/shrub_small', 2], ['props_foliage/bush2', 2]], weight: 4 },
      { site: 'base', kind: 'stack', models: crates, weight: 1.5 },
      { site: 'base', kind: 'lean', models: [['props_forest/ladderwood', 1]], weight: 1 },
      { site: 'floor', kind: 'single', models: [['props_foliage/shrub_small', 2], ['props_foliage/bush2', 1], ['props_foliage/tree_stump01', 1]], weight: 3 },
      { site: 'floor', kind: 'pile', models: [['props_foliage/rock_forest01', 1], ['props_foliage/rock_forest02', 1], ['props_forest/log', 1]], weight: 2 },
    ],
  },
  {
    id: 'fenceline', label: 'Along a fence', icon: '🪵', hint: 'What gathers at a fence: shrubs and weeds at its foot, a pallet or ladder leaned on it, drums, crates and bins beside it.',
    rules: [
      { site: 'base', kind: 'single', models: [['props_foliage/shrub_small', 2], ['props_foliage/bush2', 2], ['props_foliage/rock_forest01', 1]], weight: 4 },
      { site: 'base', kind: 'lean', models: [['props_junk/wood_pallet001a_static', 2], ['props_forest/ladderwood', 1], ['pg_props/pg_obj/pg_corrugated_metal', 1]], weight: 2 },
      { site: 'base', kind: 'single', models: [...barrels, ...bins], weight: 2 },
      { site: 'base', kind: 'stack', models: crates, weight: 1.5 },
      { site: 'floor', kind: 'pile', models: litter, weight: 2 },
    ],
  },
];

export const propPreset = (id: string): PropPreset => PROP_PRESETS.find((p) => p.id === id) ?? PROP_PRESETS[0];

/** Every model the presets use (for the checks that they are measured, and the packing at compile). */
export const presetModels = (): string[] => [...new Set(PROP_PRESETS.flatMap((p) => [...p.rules.flatMap((r) => r.models.map(([m]) => m)), ...Object.values(p.cover?.roles ?? {}).flatMap((pool) => pool.map(([m]) => m))]))];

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
}

export interface ScatterEnv {
  /** Whether a box is taken by a brush or a prop other than `owner`'s. */
  blocked: (box: Box3, owner: number) => boolean;
}

export interface PropPlacement {
  face: number;
  model: string;
  origin: Vector3;
  /** Source angles: pitch, yaw, roll in degrees. */
  angles: [number, number, number];
  site: PropSite;
  box: Box3;
  /** The eight corners of the model's bounds as placed. */
  pts: Vector3[];
  /** Stands on the prop before it in its group. */
  onTop?: boolean;
  /** Part of a cover composition (its number in this run), not dressing. */
  cover?: { id: string; n: number };
}

/** A circle on the map a brush covers: only the groups whose anchor lies inside it are laid. */
export interface Region { center: Vector3; radius: number }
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
}
export interface ScatterResult { placements: PropPlacement[]; capped: number; groups: number }

/** The most the amount goes to (the panel's slider): groups are laid out for it and the amount lets a share of them in. */
export const MAX_AMOUNT = 4;
/** Props one run lays at most (a map's entity budget is shared). */
export const MAX_PROPS = 400;
/** A wall at most this thick and this tall is a fence, not a building wall. */
const FENCE_THICK = 24;
const FENCE_HIGH = 160;
/** Groups per 100 units of wall foot, per 100 units of wall for mounts, per 100 × 100 of floor, at amount 1. */
const DENSITY = { base: 0.6, mount: 0.25, floor: 0.06 };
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

const pick = (models: [string, number][], r: number): string => {
  const total = models.reduce((s, [, w]) => s + w, 0);
  let at = r * total;
  for (const [m, w] of models) { if ((at -= w) < 0) return m; }
  return models[models.length - 1][0];
};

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

interface Group {
  p: number;
  face: SurfaceFace;
  rule: PropRule;
  /** For walls: the view and the position along it; for floors: the position. */
  wall?: WallView;
  u?: number;
  at?: Vector3;
  /** Seed for what the group is made of. */
  k: number;
  /** Found by the ground probe: no face polygon to stay inside. */
  terrain?: boolean;
}

const ruleWeights = (rules: PropRule[]) => rules.reduce((s, r) => s + r.weight, 0);
function pickRule(rules: PropRule[], r: number): PropRule {
  let at = r * ruleWeights(rules);
  for (const rule of rules) { if ((at -= rule.weight) < 0) return rule; }
  return rules[rules.length - 1];
}

/** The groups a face asks for, laid out for the largest amount; each carries the priority that decides when it is let in. */
function groupsFor(face: SurfaceFace, preset: PropPreset, seed: number, floors = true): Group[] {
  const key = faceKey(face);
  const out: Group[] = [];
  const n = face.normal;
  if (n.z > FLAT) {
    if (!floors) return out;
    const xs = face.verts.map((v) => v.x), ys = face.verts.map((v) => v.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (x1 - x0 < MIN_FLOOR_SIDE || y1 - y0 < MIN_FLOOR_SIDE) return out;
    const rules = preset.rules.filter((r) => r.site === 'floor');
    if (!rules.length) return out;
    const poly = face.verts.map((v): [number, number] => [v.x, v.y]);
    let area = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) area += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
    area = Math.abs(area) / 2;
    const count = Math.ceil((DENSITY.floor * MAX_AMOUNT * area) / 10000);
    for (let i = 0; i < count; i++) {
      const x = x0 + hash01(seed, key, i, 1) * (x1 - x0), y = y0 + hash01(seed, key, i, 2) * (y1 - y0);
      if (!inside(poly, x, y)) continue;
      const z = (n.dot(face.verts[0]) - n.x * x - n.y * y) / n.z;
      out.push({ p: hash01(seed, key, i, 3), face, rule: pickRule(rules, hash01(seed, key, i, 4)), at: new Vector3(x, y, z), k: Math.floor(hash01(seed, key, i, 5) * 1e9) });
    }
    return out;
  }
  if (Math.abs(n.z) > STEEP) return out;
  const w = wallView(face);
  if (!w) return out;
  const length = w.u1 - w.u0;
  const share = w.fence ? FENCE_SHARE : 1;
  for (const site of ['base', 'mount'] as const) {
    if (w.top - w.base < MIN_WALL || (site === 'mount' && (w.fence || w.top - w.base < 96))) continue;
    // a fence leans things on one side only
    const rules = preset.rules.filter((r) => r.site === site && !(w.fence && r.kind === 'lean' && !w.leanSide));
    if (!rules.length || length < 24) continue;
    const count = Math.ceil((DENSITY[site] * MAX_AMOUNT * share * length) / 100);
    for (let i = 0; i < count; i++) {
      const s = site === 'base' ? 10 : 20;
      const u = w.u0 + ((i + 0.15 + hash01(seed, key, i, s + 1) * 0.7) / count) * length;
      out.push({ p: hash01(seed, key, i, s + 2), face, rule: pickRule(rules, hash01(seed, key, i, s + 3)), wall: w, u, k: Math.floor(hash01(seed, key, i, s + 4) * 1e9) });
    }
  }
  return out;
}

/** An item to be laid: a model and how it is turned, relative to the group's anchor. */
interface Item { model: string; yaw: number; pitch: number; roll: number; along: number; out: number; onTop?: boolean }

/** What a group is made of: the models and how they stand relative to one another. */
function itemsOf(g: Group, wall: boolean): Item[] {
  const { rule: r, k } = g;
  const r01 = (s: number) => hash01(k, s);
  // A small brush face should pick small props and keep the group compact; a barrier does not fit a 64-unit dab.
  const small = wall
    ? (g.wall!.u1 - g.wall!.u0 < 192 || g.wall!.top - g.wall!.base < 96)
    : (() => {
      const xs = g.face.verts.map((v) => v.x), ys = g.face.verts.map((v) => v.y);
      return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 192;
    })();
  const fits = ([m]: [string, number]) => {
    const b = bounds(m);
    return !!b && Math.max(b.max.x - b.min.x, b.max.y - b.min.y) <= (small ? 140 : Infinity);
  };
  const chosen = small ? r.models.filter(fits) : r.models;
  const models = chosen.length ? chosen : r.models;
  const m1 = pick(models, r01(1));
  const compact = small ? 0.45 : 1;
  const yawJitter = (s: number, spread = 8) => (r01(s) - 0.5) * 2 * spread;
  // Floors use a few cardinal directions so groups read as deliberate sets, not a random scatter.
  const floorYaw = Math.round(r01(90) * 4) * 90 + yawJitter(93, 7);
  const one = (model: string, extra: Partial<Item> = {}): Item => ({ model, yaw: wall ? yawJitter(91) : floorYaw, pitch: 0, roll: 0, along: 0, out: 0, ...extra });
  switch (g.rule.kind) {
    case 'single': return [one(m1)];
    case 'stack': {
      const top = pick(models, r01(2));
      return r01(3) < 0.55 ? [one(m1), one(top, { onTop: true, yaw: wall ? yawJitter(92, 14) : floorYaw + yawJitter(92, 6) })] : [one(m1)];
    }
    case 'row': {
      const n = 2 + (r01(5) < 0.4 ? 1 : 0);
      return Array.from({ length: n }, (_, i) => one(pick(small ? models : r.models, r01(6 + i)), { yaw: wall ? yawJitter(91 + i, 5) : floorYaw + yawJitter(91 + i, 3) }));
    }
    case 'pile': {
      const n = (3 + Math.floor(r01(6) * 3)) - (small ? 1 : 0);
      return Array.from({ length: n }, (_, i) => one(pick(models, r01(10 + i)), {
        yaw: Math.round(r01(20 + i) * 4) * 90 + yawJitter(21 + i, 12),
        along: (r01(30 + i) - 0.5) * 70 * compact,
        out: (r01(40 + i) - 0.5) * 40 * compact,
      }));
    }
    case 'lean': {
      const lean = MODEL_NOTES[m1]?.lean ?? 12;
      // a flat model stood up on its edge, its top on the wall
      const b = bounds(m1);
      const thin = b ? b.max.z - b.min.z < Math.min(b.max.x - b.min.x, b.max.y - b.min.y) : false;
      return [one(m1, { yaw: yawJitter(91, 6), pitch: thin ? 90 - lean : 0 })];
    }
  }
}

/** A placement from the turned corners of the model, once its origin is known. */
function place(face: number, model: string, cs: Vector3[], origin: Vector3, angles: [number, number, number], site: PropSite): PropPlacement {
  const pts = cs.map((c) => c.clone().add(origin));
  return { face, model, origin, angles, site, box: new Box3().setFromPoints(pts), pts };
}

/** Fits an item to a wall: its back to the wall (a gap clear), the foot on the ground or the middle at a height. */
function atWall(w: WallView, item: Item, u: number, gap: number, z: { foot: number } | { mid: number }, site: PropSite): PropPlacement | null {
  const note = MODEL_NOTES[item.model] ?? {};
  const yaw = (Math.atan2(w.n.y, w.n.x) * 180) / Math.PI - FRONT_ANGLE[note.front ?? 'x'] + item.yaw;
  const cs = corners(item.model, rotation(item.pitch, yaw, item.roll));
  if (!cs) return null;
  // the corner nearest the wall stands `gap` clear of it
  const minN = Math.min(...cs.map((c) => c.x * w.n.x + c.y * w.n.y));
  const zs = cs.map((c) => c.z);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const off = w.plane + gap + Math.abs(item.out) - minN;
  const oz = 'foot' in z ? z.foot - minZ : z.mid - (minZ + maxZ) / 2;
  return place(w.face.id, item.model, cs, new Vector3(w.t.x * (u + item.along) + w.n.x * off, w.t.y * (u + item.along) + w.n.y * off, oz), [item.pitch, yaw, item.roll], site);
}

function onFloor(face: SurfaceFace, item: Item, at: Vector3): PropPlacement | null {
  const cs = corners(item.model, rotation(item.pitch, item.yaw, item.roll));
  if (!cs) return null;
  const minZ = Math.min(...cs.map((c) => c.z));
  return place(face.id, item.model, cs, new Vector3(at.x + item.along, at.y + item.out, at.z - minZ), [item.pitch, item.yaw, item.roll], 'floor');
}

const move = (p: PropPlacement, v: Vector3): void => { p.origin.add(v); p.box.translate(v); p.pts.forEach((q) => q.add(v)); };
/** How far a placed prop reaches along a horizontal direction. */
const reach = (p: PropPlacement, d: Vector3): number => Math.abs(d.x) * (p.box.max.x - p.box.min.x) + Math.abs(d.y) * (p.box.max.y - p.box.min.y);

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

/** The props of one group, each placed against the wall or on the floor and against the one before it. */
function layGroup(g: Group): PropPlacement[] {
  const items = itemsOf(g, !!g.wall);
  const out: PropPlacement[] = [];
  const dir = g.wall ? g.wall.t : new Vector3(1, 0, 0);
  const gap = 2 + Math.round(hash01(g.k, 78) * 3);
  let cursor = 0;
  for (const item of items) {
    const below = out[out.length - 1];
    let p: PropPlacement | null;
    if (g.wall) {
      const w = g.wall;
      if (g.rule.site === 'mount') {
        const [lo, hi] = g.rule.height ?? [80, 160];
        p = atWall(w, item, g.u!, 0.5, { mid: w.base + lo + hash01(g.k, 77) * (hi - lo) }, 'mount');
      } else if (item.onTop && below) {
        p = atWall(w, item, g.u!, gap, { foot: below.box.max.z }, 'base');
        // over the one below it, a little off centre
        if (p) move(p, new Vector3((below.box.min.x + below.box.max.x - p.box.min.x - p.box.max.x) / 2 + (hash01(g.k, 79) - 0.5) * 4, (below.box.min.y + below.box.max.y - p.box.min.y - p.box.max.y) / 2 + (hash01(g.k, 80) - 0.5) * 4, 0));
      } else {
        p = atWall(w, item, g.u!, gap, { foot: w.base }, 'base');
        if (p && p.box.max.z - w.base > w.top - w.base + 24) p = null;
      }
    } else {
      p = onFloor(g.face, item, g.at!);
      if (p && item.onTop && below) move(p, new Vector3((below.box.min.x + below.box.max.x - p.box.min.x - p.box.max.x) / 2, (below.box.min.y + below.box.max.y - p.box.min.y - p.box.max.y) / 2, below.box.max.z - p.box.min.z));
    }
    if (!p) continue;
    if (item.onTop) p.onTop = true;
    // a row stands side by side
    if (g.rule.kind === 'row') { move(p, dir.clone().multiplyScalar(cursor)); cursor += reach(p, dir) + 3; }
    out.push(p);
  }
  return out;
}

/** Cell size of the ground grid a brush lays its floor groups on (world-aligned, so the layout never depends on the cursor). */
const CELL = 96;

/** Floor groups inside a circle, from a world grid and the ground probe: the same cells give the same groups wherever the circle is. */
function terrainGroups(region: Region, probe: GroundProbe, preset: PropPreset, seed: number): Group[] {
  const rules = preset.rules.filter((r) => r.site === 'floor');
  if (!rules.length) return [];
  const out: Group[] = [];
  const { center: c, radius: r } = region;
  const per = (DENSITY.floor * MAX_AMOUNT * CELL * CELL) / 10000;
  for (let i = Math.floor((c.x - r) / CELL); i <= Math.floor((c.x + r) / CELL); i++) {
    for (let j = Math.floor((c.y - r) / CELL); j <= Math.floor((c.y + r) / CELL); j++) {
      const n = Math.floor(per + hash01(seed, i, j, 100));
      for (let m = 0; m < n; m++) {
        const x = (i + hash01(seed, i, j, m, 101)) * CELL, y = (j + hash01(seed, i, j, m, 102)) * CELL;
        if (Math.hypot(x - c.x, y - c.y) > r) continue;
        const hit = probe(x, y);
        if (!hit || hit.normal.z < 0.9) continue;
        const face: SurfaceFace = { id: hit.id, verts: [], normal: hit.normal, thick: 16, owner: hit.owner };
        out.push({ p: hash01(seed, i, j, m, 103), face, rule: pickRule(rules, hash01(seed, i, j, m, 104)), at: new Vector3(x, y, hit.z), k: Math.floor(hash01(seed, i, j, m, 105) * 1e9), terrain: true });
      }
    }
  }
  return out;
}

/** Spacing of the fine grid a brush falls back on when the layout has nothing under its circle. */
const FINE = 32;

/**
 * Groups for a circle the layout left empty (a small brush, a thin spot): the same kinds of group on a finer world
 * grid, nearest the middle first, whatever the amount. A click on valid ground or a wall always has something to lay.
 */
function fallbackGroups(faces: SurfaceFace[], region: Region, probe: GroundProbe | undefined, preset: PropPreset, seed: number): Group[] {
  const { center: c, radius: r } = region;
  const out: Group[] = [];
  const floorRules = preset.rules.filter((x) => x.site === 'floor');
  if (probe && floorRules.length) {
    for (let i = Math.floor((c.x - r) / FINE); i <= Math.floor((c.x + r) / FINE); i++) {
      for (let j = Math.floor((c.y - r) / FINE); j <= Math.floor((c.y + r) / FINE); j++) {
        const x = (i + hash01(seed, i, j, 201)) * FINE, y = (j + hash01(seed, i, j, 202)) * FINE;
        const d = Math.hypot(x - c.x, y - c.y);
        if (d > r) continue;
        const hit = probe(x, y);
        if (!hit || hit.normal.z < 0.9) continue;
        const face: SurfaceFace = { id: hit.id, verts: [], normal: hit.normal, thick: 16, owner: hit.owner };
        out.push({ p: d, face, rule: pickRule(floorRules, hash01(seed, i, j, 204)), at: new Vector3(x, y, hit.z), k: Math.floor(hash01(seed, i, j, 205) * 1e9), terrain: true });
      }
    }
  }
  for (const face of faces) {
    if (Math.abs(face.normal.z) > STEEP) continue;
    const w = wallView(face);
    if (!w || w.top - w.base < MIN_WALL) continue;
    const rules = preset.rules.filter((x) => x.site === 'base' && !(w.fence && x.kind === 'lean' && !w.leanSide));
    if (!rules.length) continue;
    const key = faceKey(face);
    const uc = c.x * w.t.x + c.y * w.t.y;
    for (let m = Math.ceil((Math.max(w.u0, uc - r)) / FINE); m * FINE <= Math.min(w.u1, uc + r); m++) {
      const u = m * FINE;
      const g: Group = { p: 0, face, rule: pickRule(rules, hash01(seed, key, m, 206)), wall: w, u, k: Math.floor(hash01(seed, key, m, 207) * 1e9) };
      const d = anchorOf(g).distanceTo(c);
      if (d <= r) out.push({ ...g, p: d });
    }
  }
  return out.sort((a, b) => a.p - b.p);
}

/** Where a group is anchored, for the brush circle. */
function anchorOf(g: Group): Vector3 {
  if (g.at) return g.at;
  const w = g.wall!;
  return new Vector3(w.t.x * g.u! + w.n.x * w.plane, w.t.y * g.u! + w.n.y * w.plane, w.base + 30);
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

/** Cover anchors on open ground: a world grid, so the same seed gives the same places however a brush is moved. */
function coverGroups(faces: SurfaceFace[], region: Region | undefined, probe: GroundProbe | undefined, seed: number, cell: number): CoverGroup[] {
  const out: CoverGroup[] = [];
  const add = (i: number, j: number, m: number, ground: GroundAt, face: (x: number, y: number) => SurfaceFace | null, keep: (x: number, y: number) => boolean) => {
    const x = (i + hash01(seed, i, j, m, 301)) * cell, y = (j + hash01(seed, i, j, m, 302)) * cell;
    if (!keep(x, y)) return;
    const g = ground(x, y);
    const f = g && face(x, y);
    if (!g || !f) return;
    out.push({ p: hash01(seed, i, j, m, 303), at: new Vector3(x, y, g.z), face: f, k: Math.floor(hash01(seed, i, j, m, 304) * 1e9), ground });
  };
  if (probe && region) {
    const { center: c, radius: r } = region;
    const ground: GroundAt = (x, y) => { const h = probe(x, y); return h && h.normal.z >= 0.9 ? h : null; };
    for (let i = Math.floor((c.x - r) / cell); i <= Math.floor((c.x + r) / cell); i++) {
      for (let j = Math.floor((c.y - r) / cell); j <= Math.floor((c.y + r) / cell); j++) {
        add(i, j, 0, ground, (x, y) => { const h = probe(x, y); return h ? { id: h.id, verts: [], normal: h.normal, thick: 16, owner: h.owner } : null; }, (x, y) => Math.hypot(x - c.x, y - c.y) <= r);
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

/** What a composition is made of in a theme: the members, with the halo of debris, and how far it reaches. */
function buildCover(k: number, preset: PropPreset, detail: number, filter: CoverFilter, length?: number): { id: string; height: CoverHeight; members: Member[]; reach: number } | null {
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
  const ctx = { r, pick, detail };
  const members = length !== undefined ? comp.line?.(ctx, length) : comp.build(ctx);
  if (!members?.length) return null;
  const extent = (m: Member) => Math.hypot(m.x, m.y) + Math.hypot(dims(m.model).len, dims(m.model).dep) / 2;
  const inner = Math.max(...members.map(extent));
  // small debris round the group (along a line: beside it), as much as the dressing amount asks for
  const halo = Math.round(detail * (length === undefined ? 5 : Math.max(2, length / 120)));
  for (let i = 0; i < halo; i++) {
    const model = pick('debris', 600 + i);
    if (!model) break;
    if (length === undefined) {
      const a2 = r(700 + i) * Math.PI * 2, d = inner * (0.8 + r(710 + i) * 0.4) + 30;
      members.push({ model, x: Math.cos(a2) * d, y: Math.sin(a2) * d, yaw: r(720 + i) * 360, optional: true, halo: true });
    } else {
      members.push({ model, x: r(700 + i) * length, y: (r(710 + i) < 0.5 ? -1 : 1) * (70 + r(730 + i) * 50), yaw: r(720 + i) * 360, optional: true, halo: true });
    }
  }
  return { id: comp.id, height: comp.height, members, reach: Math.max(...members.map(extent)) };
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
function tryCover(anchorZ: number | null, members: Member[], frame: Frame, ground: GroundAt, n: number, id: string, env: ScatterEnv, taken: PropPlacement[], lenient = false): PropPlacement[] | null {
  const mine: (PropPlacement | null)[] = [];
  const owners: number[] = [];
  for (const m of members) {
    const base = m.onTop !== undefined ? mine[m.onTop] : undefined;
    const skip = () => (m.optional || lenient ? (mine.push(null), owners.push(0), true) : false);
    if (m.onTop !== undefined && !base) { if (skip()) continue; return null; }
    const f = frame(m);
    const g = base ? null : ground(f.x, f.y);
    if (!base && (!g || (anchorZ !== null && Math.abs(g.z - anchorZ) > COVER_FLAT))) { if (skip()) continue; return null; }
    const cs = corners(m.model, rotation(m.pitch ?? 0, f.yaw, m.roll ?? 0));
    if (!cs) { if (skip()) continue; return null; }
    const xs = cs.map((c) => c.x), ys = cs.map((c) => c.y), zs = cs.map((c) => c.z);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const floorZ = base ? base.box.max.z : g!.z;
    const origin = new Vector3(f.x - cx, f.y - cy, floorZ - Math.min(...zs));
    const p = place(g?.id ?? base!.face, m.model, cs, origin, [m.pitch ?? 0, f.yaw, m.roll ?? 0], 'floor');
    p.cover = { id, n };
    if (base) p.onTop = true;
    // room: clear of brushes by a little over a third of a lane, of props by a little, never inside a neighbour in the group
    const test = p.box.clone();
    test.min.z += 1.5;
    test.max.z -= 1.5;
    const wide = test.clone();
    wide.min.x -= LANE / 3; wide.min.y -= LANE / 3; wide.max.x += LANE / 3; wide.max.y += LANE / 3;
    const owner = g?.owner ?? owners[m.onTop!] ?? 0;
    // pieces of one group may touch and slightly overlap (their boxes are of turned pieces): only a real overlap is a clash
    const inner = p.box.clone().expandByScalar(-10);
    const hit = env.blocked(wide, owner) || taken.some((q) => q.box.intersectsBox(test)) || mine.some((q) => q && q !== base && q.box.clone().expandByScalar(-10).intersectsBox(inner));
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
    return { x: at.x + m.x * co - ly * si, y: at.y + m.x * si + ly * co, yaw: yaw + (mirror ? -m.yaw : m.yaw) };
  };
}

/** The frame of a group laid along a path: x is the distance along it, y the distance to the side. */
function pathFrame(path: Vector3[], mirror: boolean): { frame: Frame; length: number } {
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
      const p = at(m.x);
      const ly = mirror ? -m.y : m.y;
      return { x: p.x - p.ty * ly, y: p.y + p.tx * ly, yaw: (Math.atan2(p.ty, p.tx) * 180) / Math.PI + (mirror ? -m.yaw : m.yaw) };
    },
  };
}

/** Lays the cover groups the amount lets in (and, for a brush with none, the nearest of a finer grid), keeping a lane between them. */
function layCover(groups: CoverGroup[], preset: PropPreset, o: ScatterOptions, walls: WallView[], env: ScatterEnv, placed: PropPlacement[], seq: { n: number }, limit: number): number {
  const detail = Math.min(1, Math.max(0, o.amount / MAX_AMOUNT));
  const sites: { c: Vector3; r: number }[] = [];
  let laid = 0;
  for (const g of groups) {
    if (laid >= limit || placed.length > MAX_PROPS - 24) break;
    const b = buildCover(g.k, preset, detail, o.only ?? {});
    if (!b) continue;
    if (sites.some((s) => s.c.distanceTo(g.at) < s.r + b.reach + LANE)) continue;
    const along = wallYaw(g.at, walls);
    const free = Math.floor(hash01(g.k, 910) * 24) * 15;
    const turns = [...(along !== null ? [along, along + 180] : [free, free + 180]), free + 90, free + 270];
    let made: PropPlacement[] | null = null;
    for (let v = 0; v < turns.length * 2 && !made; v++) {
      const mirror = (v & 1) === 1;
      made = tryCover(g.at.z, b.members, anchoredFrame(g.at, turns[v >> 1], mirror), g.ground, seq.n, b.id, env, placed);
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
const probeGround = (probe: GroundProbe): GroundAt => (x, y) => { const h = probe(x, y); return h && h.normal.z >= 0.9 ? h : null; };

export interface StampOptions {
  seed: number;
  /** The dressing amount: how much debris gathers. */
  amount: number;
  at: Vector3;
  /** Degrees. */
  yaw: number;
  mirror: boolean;
  only?: CoverFilter;
}

export interface StampResult { placements: PropPlacement[]; id?: string; reason?: string }

/**
 * One composition laid where the user puts it, turned the way they say. Its content depends only on the seed (not on the
 * place), so turning it or moving it shows the same group; a new seed is a new group.
 */
export function layStamp(preset: PropPreset, o: StampOptions, probe: GroundProbe, env: ScatterEnv): StampResult {
  if (!preset.cover) return { placements: [], reason: 'This theme has no cover.' };
  const b = buildCover(Math.floor(hash01(o.seed, 7777) * 1e9), preset, Math.min(1, Math.max(0, o.amount / MAX_AMOUNT)), o.only ?? {});
  if (!b) return { placements: [], reason: 'This theme has no cover of that kind.' };
  const g = probeGround(probe)(o.at.x, o.at.y);
  if (!g) return { placements: [], reason: 'No flat ground here.' };
  const made = tryCover(g.z, b.members, anchoredFrame(new Vector3(o.at.x, o.at.y, g.z), o.yaw, o.mirror), probeGround(probe), 0, b.id, env, []);
  return made ? { placements: made, id: b.id } : { placements: [], id: b.id, reason: 'No room for it here: try turning it, mirroring it, or another place.' };
}

export interface LineOptions {
  seed: number;
  amount: number;
  /** Where the line runs (the ground is found under each point). */
  path: Vector3[];
  mirror: boolean;
  only?: CoverFilter;
}

/** The longest line one stroke lays. */
export const MAX_LINE = 4000;

/** A linear composition laid along a path: as many pieces as its length takes, lanes through it, following bends. */
export function layLine(preset: PropPreset, o: LineOptions, probe: GroundProbe, env: ScatterEnv): StampResult {
  if (!preset.cover) return { placements: [], reason: 'This theme has no cover.' };
  const { frame, length } = pathFrame(o.path, o.mirror);
  if (length < 48) return { placements: [], reason: 'Drag a little further.' };
  const len = Math.min(length, MAX_LINE);
  const b = buildCover(Math.floor(hash01(o.seed, 8888) * 1e9), preset, Math.min(1, Math.max(0, o.amount / MAX_AMOUNT)), o.only ?? {}, len);
  if (!b) return { placements: [], reason: 'This theme has no line cover.' };
  // a blocked stretch leaves a gap in the line rather than stopping it
  const made = tryCover(null, b.members, frame, probeGround(probe), 0, b.id, env, [], true);
  return made ? { placements: made, id: b.id } : { placements: [], id: b.id, reason: 'No room along that line.' };
}

/** The turn (degrees) that runs a group along the nearest wall of these faces, or null when none is near. */
export function alignYaw(at: Vector3, faces: SurfaceFace[]): number | null {
  return wallYaw(at, wallsOf(faces));
}

/**
 * Lays props: first the cover compositions (larger arrangements on open ground, a lane between them), then the dressing
 * (the groups each face asks for), those the amount lets in, in priority order (so a bigger amount keeps everything a
 * smaller one placed), each prop only where nothing else is, up to MAX_PROPS. With a region (a brush) only the groups
 * inside the circle are laid, out of a layout that is the same wherever the circle is.
 */
export function scatterProps(faces: SurfaceFace[], preset: PropPreset, o: ScatterOptions, env: ScatterEnv): ScatterResult {
  const share = Math.min(1, Math.max(0, o.amount / MAX_AMOUNT));
  const placed: PropPlacement[] = [];
  const seq = { n: 0 };
  // cover: the largest pieces go down first, so the dressing works round them
  const coverShare = Math.min(1, Math.max(0, (o.cover ?? 0) / MAX_AMOUNT));
  if (coverShare > 0 && preset.cover) {
    const walls = wallsOf(faces);
    const grid = coverGroups(faces, o.region, o.probe, o.seed, COVER_CELL).filter((g) => g.p < coverShare).sort((a, b) => a.p - b.p);
    const laid = layCover(grid, preset, o, walls, env, placed, seq, o.region ? 40 : Infinity);
    // a brush with no cover under it still lays one: the nearest of a finer grid
    if (!laid && o.region && o.probe) {
      const { center } = o.region;
      const fine = coverGroups(faces, o.region, o.probe, o.seed, COVER_FINE).map((g) => ({ ...g, p: g.at.distanceTo(center) })).sort((a, b) => a.p - b.p).slice(0, 90);
      layCover(fine, preset, o, walls, env, placed, seq, 1);
    }
  }
  const floorsFromFaces = !o.probe;
  let all = faces.flatMap((f) => groupsFor(f, preset, o.seed, floorsFromFaces));
  if (o.region && o.probe) all.push(...terrainGroups(o.region, o.probe, preset, o.seed));
  if (o.region) { const { center, radius } = o.region; all = all.filter((g) => g.terrain || anchorOf(g).distanceTo(center) <= radius); }
  const groups = all.filter((g) => g.p < share).sort((a, b) => a.p - b.p);
  let capped = 0;
  for (const g of groups) {
    const made: PropPlacement[] = [];
    let lastOk = true;
    for (const p of layGroup(g)) {
      if (p.onTop && !lastOk) continue;
      lastOk = false;
      if (placed.length + made.length >= MAX_PROPS) { capped++; continue; }
      if (!onFace(g, p)) continue;
      const test = shrink(p.box, 1.5);
      if (env.blocked(test, g.face.owner) || placed.some((q) => q.box.intersectsBox(test)) || made.some((q) => q.box.intersectsBox(test))) continue;
      made.push(p);
      lastOk = true;
    }
    placed.push(...made);
  }
  // a circle the layout left empty still gets something: the nearest groups of a finer layout, until one fits
  if (!placed.length && o.region) {
    for (const g of fallbackGroups(faces, o.region, o.probe, preset, o.seed).slice(0, 40)) {
      const made: PropPlacement[] = [];
      let lastOk = true;
      for (const p of layGroup(g)) {
        if (p.onTop && !lastOk) continue;
        lastOk = false;
        if (!onFace(g, p)) continue;
        if (env.blocked(shrink(p.box, 1.5), g.face.owner) || made.some((q) => q.box.intersectsBox(shrink(p.box, 1.5)))) continue;
        made.push(p);
        lastOk = true;
      }
      if (made.length) { placed.push(...made); break; }
    }
  }
  return { placements: placed, capped, groups: groups.length + seq.n };
}
