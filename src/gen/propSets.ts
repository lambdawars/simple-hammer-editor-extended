import { MODEL_BOUNDS } from './poi/models.ts';
/**
 * Prop sets: small arrangements put together by hand, the way the Lambda Wars maps dress their walls and yards (a row
 * of crates with one stacked on it, two drums and a third lying, beds side by side, a table with its chairs). The
 * scatter lays a few of these whole, with clear ground between them, instead of single props here and there.
 *
 * Pure data. A piece is placed in the set's own frame: `back` is how far its back edge stands out from the set's back
 * line (the wall, when there is one), `along` is where its middle sits along that line, `yaw` turns it (0: its front,
 * +x, faces away from the wall). A piece `on` another stands on it, and `back` / `along` are then measured from that
 * one's middle.
 */
import { reach, rockStyle, step } from './rockLayout.ts';

export interface SetPiece {
  model: string;
  back: number;
  along: number;
  yaw?: number;
  pitch?: number;
  roll?: number;
  /** Stands on the piece at this index. */
  on?: number;
  /** Sinks into (or lifts off) what it stands on: a mattress lies inside its bed frame. */
  dz?: number;
  /** Left out when there is no room, without the set failing. */
  opt?: boolean;
  /** The yaw to use when the set is mirrored, where turning it the other way would not keep its front on the same side (a gate). */
  flip?: number;
}

/** A number in [0, 1), a new one each call, the same sequence for the same group. */
export type Rand = () => number;

export interface PropSet {
  id: string;
  /** Where it belongs: against a wall, out in the open, or either. */
  place: 'wall' | 'open' | 'any';
  /** Leans things on the wall (a fence does that on one side only). */
  lean?: boolean;
  build: (r: Rand) => SetPiece[];
}

const CRATE = 'props_junk/wood_crate001a_static';
const WIDE_CRATE = 'props_junk/wood_crate002a_static';
const PG_CRATE = 'pg_props/pg_obj/pg_crate';
const DRUM = 'props_c17/oildrum001_static';
const BLUE_DRUM = 'props_borealis/bluebarrel001_static';
const PALLET = 'props_junk/wood_pallet001a_static';
const BOX = 'props_junk/cardboard_box001a_static';
const BOX2 = 'props_junk/cardboard_box002a_static';
const BOTTLE = 'props_junk/garbage_glassbottle001a';
const BOTTLE2 = 'props_junk/garbage_glassbottle003a';
const CARTON = 'props_junk/garbage_takeoutcarton001a';
const LOCKER = 'props_forest/footlocker01_closed';
const SHELF = 'props_forest/shelves_wood';
const CHAIR = 'props_c17/furniturechair001a';
const BED = 'props_c17/furniturebed001a_static';
const MATTRESS = 'props_c17/furnituremattress001a_static';
const COUCH = 'props_c17/furniturecouch001a_static';
const TABLE = 'props_c17/furnituretable002a';
const LONG_TABLE = 'props_wasteland/cafeteria_table001a_static';
const WORK_TABLE = 'brush/table_wood01';
const DESK = 'props_wasteland/controlroom_desk001a_static';
const SCREEN = 'props_c17/tv_monitor01';
const CANISTER = 'props_c17/canister_propane01a';
const BARRIER = 'props_c17/concrete_barrier001a';
const COMBINE_LOW = 'props_combine/combine_barricade_short01a';
const COMBINE_BOOTH = 'props_combine/combine_booth_short01a';
const COMBINE_GATE = 'combine_gate_citizen';
const COMBINE_VEHICLE_GATE = 'combine_gate_vehicle';
const COMBINE_LIGHT = 'props_combine/combine_light002a';
const COMBINE_GENERATOR = 'props_combine/combine_generator01';
/**
 * The straight Combine slabs (the other slab models are angled or chevron pieces that do not stand in a row), 64 wide.
 * Measured from the meshes: a slab's wall is on its +x side with a grate shelf reaching back to -x (94 deep in all), so at
 * yaw 0 its front is away from the line and its wall stands 80 in from its back edge.
 */
const SLABS: [string, number][] = [
  ['props_combine/combine_barricade_tall01a', 64],
  ['props_combine/combine_barricade_tall01a', 64],
  ['props_combine/combine_barricade_med01a', 64],
];
const SLAB_WIDE = 64;
/** The scanner gate and the vehicle gate are wide along their x, their wall on their -y side and their arms to +y: turned +90 the arms point to the wall and the gate faces out as the slabs' backs do. */
const GATE_WIDE = 234;
const VEHICLE_GATE_WIDE = 300;
/** How far out from the back line each piece stands so that all their walls lie on the slab's (gate: wall 12 in from its back edge; booth: front 74 out). */
const SLAB_BACK = 20;
const GATE_BACK = 6;
const VEHICLE_GATE_BACK = 3;
const BOOTH_BACK = 26;
const CONE = 'props_junk/trafficcone001a';
const TIRE = 'props_vehicles/tire001b_truck_static';
const TIRES = 'props_silo/tirestack';
const TIRES_LOW = 'props_silo/tirestack3';
const BALE = 'props_outland/haybale_large';
const SHRUB = 'props_foliage/shrub_small';
const BUSH = 'props_foliage/bush2';
const CINDER = 'props_junk/cinderblock01a_large';
const PIPE = 'props_pipes/concrete_pipe001a';
/** Cars and their lengths. */
const CARS: [string, number][] = [['props_vehicles/car002a', 152], ['props_vehicles/car003a', 181], ['props_vehicles/car004a', 202], ['props_vehicles/van001a', 227]];

const one = <T>(r: Rand, list: T[]): T => list[Math.floor(r() * list.length)];
const p = (model: string, back: number, along: number, yaw = 0, extra: Partial<SetPiece> = {}): SetPiece => ({ model, back, along, yaw, ...extra });
/** A piece standing on piece `on`, off its middle by `back` and `along`. */
const top = (on: number, model: string, back = 0, along = 0, yaw = 0, extra: Partial<SetPiece> = {}): SetPiece => ({ model, back, along, yaw, on, ...extra });
/** Slightly off square, as things put down by hand are. */
const nudge = (r: Rand, by = 5): number => (r() - 0.5) * 2 * by;

const set = (id: string, place: PropSet['place'], build: PropSet['build'], lean = false): PropSet => ({ id, place, build, ...(lean ? { lean } : {}) });

export const SETS = {
  // arctic rocks: boulders with the rocks and stones round their feet, each piece its own model, laid in the open
  arcticStones: set('arcticStones', 'any', (r) => {
    const placed: { x: number; y: number; r: number }[] = [], out: SetPiece[] = [];
    const n = 8 + Math.floor(r() * 8), base = r() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const name = one(r, ['stone_a', 'stone_b', 'stone_c', 'pebble_a', 'pebble_b', 'pebble_a']), m = step(name, Math.floor(r() * 3) - 1), y = r() * 360;
      const size = reach(m, y), rad = Math.min(size.hx, size.hy), a = base + i * 2.4 + r();
      let d = 0;
      while (placed.some((q) => Math.hypot(q.x - Math.cos(a) * d, q.y - Math.sin(a) * d) < (q.r + rad) * (0.6 + 0.6 * rockStyle.spread))) d += 4;
      const at = { x: Math.cos(a) * d, y: Math.sin(a) * d, r: rad };
      placed.push(at);
      out.push({ model: m, back: at.x - size.hx, along: at.y, yaw: y, dz: -(MODEL_BOUNDS[m]?.[5] ?? 20) * (0.2 + r() * 0.15), opt: i > 0 });
    }
    const min = Math.min(...out.map((o) => o.back));
    return out.map((o) => ({ ...o, back: o.back - min }));
  }),
  crateStack: set('crateStack', 'any', (r) => {
    const m = r() < 0.8 ? CRATE : PG_CRATE;
    const three = r() < 0.6;
    const out = [p(m, 0, -47, nudge(r)), p(m, 0, 1, nudge(r))];
    if (three) out.push(p(m, 0, 49, nudge(r)));
    out.push(top(0, m, 0, 24, nudge(r, 4)));
    if (three && r() < 0.6) out.push(top(1, m, 0, 24, nudge(r, 4), { opt: true }));
    return out;
  }),
  crateMix: set('crateMix', 'any', (r) => [
    p(WIDE_CRATE, 0, 0, nudge(r, 4)),
    p(CRATE, 0, 58, nudge(r, 8)),
    top(0, CRATE, 0, nudge(r, 10), nudge(r, 12)),
    ...(r() < 0.5 ? [p(r() < 0.5 ? DRUM : BLUE_DRUM, 2, -54, nudge(r, 12), { opt: true })] : []),
  ]),
  boxes: set('boxes', 'wall', (r) => [
    p(BOX, 0, -46, nudge(r)),
    p(BOX2, 0, 6, nudge(r)),
    top(0, BOX2, 0, -2, nudge(r, 7)),
    top(1, BOX, 0, 2, nudge(r, 7), { opt: true }),
    p(BOX, 3, 58, nudge(r, 16), { opt: true }),
  ]),
  drumTrio: set('drumTrio', 'any', (r) => {
    const m = r() < 0.65 ? DRUM : BLUE_DRUM;
    return [
      p(m, 0, -16, nudge(r, 12)),
      p(m, 0, 17, nudge(r, 12)),
      p(r() < 0.3 ? BLUE_DRUM : m, 38, 0, nudge(r, 12)),
      // the fourth has been knocked over
      p(DRUM, 4, 66, nudge(r, 25), { roll: 90, opt: true }),
    ];
  }),
  drumPallet: set('drumPallet', 'any', (r) => [
    p(PALLET, 0, 0, nudge(r, 3)),
    top(0, DRUM, -17, -18, nudge(r, 12)),
    top(0, DRUM, -17, 18, nudge(r, 12)),
    top(0, DRUM, 17, -18, nudge(r, 12)),
    top(0, r() < 0.4 ? BLUE_DRUM : DRUM, 17, 18, nudge(r, 12), { opt: r() < 0.5 }),
    p(PALLET, 0, 86, nudge(r, 6), { opt: true }),
  ]),
  palletStack: set('palletStack', 'any', (r) => [
    p(PALLET, 0, 0, nudge(r, 3)),
    top(0, PALLET, 0, 0, nudge(r, 8)),
    top(1, PALLET, 0, 0, nudge(r, 8)),
    top(2, CRATE, nudge(r, 8), nudge(r, 12), nudge(r, 20), { opt: true }),
    p(PALLET, 2, 92, nudge(r, 10), { opt: true }),
  ]),
  leanPallets: set('leanPallets', 'wall', (r) => [
    p(PALLET, 0, -40, nudge(r, 3), { pitch: 78 }),
    p(PALLET, 0, 40, nudge(r, 3), { pitch: 78 }),
    p(r() < 0.5 ? CRATE : WIDE_CRATE, 0, 118, nudge(r), { opt: true }),
  ], true),
  bins: set('bins', 'wall', (r) => [
    p('props_junk/trashdumpster01a_static', 0, 0, nudge(r, 3)),
    p('props_junk/trashbin01a', 2, 55, nudge(r, 12)),
    p('props_junk/trashbin01a', 3, 83, nudge(r, 12), { opt: true }),
    p(BOX, 2, -62, nudge(r, 20), { opt: true }),
    p(BOX2, 4, -112, nudge(r, 25), { opt: true }),
  ]),
  couchDump: set('couchDump', 'wall', (r) => [
    p(COUCH, 0, 0, nudge(r, 4)),
    p(MATTRESS, 0, 82, 90 + nudge(r, 6)),
    p(BOX, 2, -62, nudge(r, 8), { opt: true }),
  ]),
  tires: set('tires', 'any', (r) => [
    p(r() < 0.5 ? TIRES : TIRES_LOW, 0, 0, nudge(r, 10)),
    p(TIRE, 0, 68, nudge(r, 8), { pitch: 90 }),
    top(1, TIRE, nudge(r, 4), nudge(r, 4), nudge(r, 12), { pitch: 90 }),
    p(TIRE, 2, -62, 90 + nudge(r, 12), { opt: true }),
  ]),
  junk: set('junk', 'wall', (r) => [
    p('pg_props/pg_obj/pg_corrugated_metal', 0, 0, nudge(r, 3), { pitch: -12 }),
    p(TIRES_LOW, 0, 90, nudge(r, 30)),
    p(DRUM, 3, -66, nudge(r, 12)),
    p(PALLET, 0, -122, nudge(r, 3), { pitch: 78, opt: true }),
  ], true),
  rubble: set('rubble', 'any', (r) => [
    p('props_wasteland/rockgranite02a', 0, 0, r() * 360),
    p(CINDER, 2, 88, r() * 360, { roll: 90 }),
    p(CINDER, 30, -88, r() * 360, { roll: 90 }),
    p('props_wasteland/rockgranite03a', 4, -138, r() * 360, { opt: true }),
    p(CINDER, 0, 136, r() * 360, { opt: true }),
  ]),
  barriers: set('barriers', 'any', (r) => [
    p(BARRIER, 0, -57),
    p(BARRIER, 0, 57),
    p(one(r, [DRUM, BLUE_DRUM]), 0, 134, 0, { opt: true }),
  ]),
  // a corner: one along, one turned out from its end
  barrierBend: set('barrierBend', 'open', () => [
    p(BARRIER, 0, 0),
    p(BARRIER, 20, 47, 90),
    p(DRUM, 22, 18, 0, { opt: true }),
  ]),
  cones: set('cones', 'any', () => [
    p(BARRIER, 0, 0),
    p(CONE, 2, 76),
    p(CONE, 2, 112, 0, { opt: true }),
    p(CONE, 2, -76, 0, { opt: true }),
  ]),
  parkedCar: set('parkedCar', 'any', (r) => {
    const [model, len] = one(r, CARS);
    const turn = r() < 0.5 ? 90 : -90;
    return [
      p(model, 0, 0, turn + nudge(r, 2)),
      p(CONE, 4, len / 2 + 22, 0, { opt: true }),
      p(CONE, 4, -len / 2 - 22, 0, { opt: true }),
    ];
  }),
  beds: set('beds', 'wall', (r) => {
    const out = [p(BED, 0, -42, nudge(r, 2)), top(0, MATTRESS, 0, 0, nudge(r, 3), { dz: -27 }), p(BED, 0, 42, nudge(r, 2)), top(2, MATTRESS, 0, 0, nudge(r, 3), { dz: -27 })];
    if (r() < 0.7) out.push(p(LOCKER, 0, 90, nudge(r, 6), { opt: true }));
    if (r() < 0.5) out.push(p(BOTTLE, 6, 0, 0, { opt: true }));
    return out;
  }),
  mattresses: set('mattresses', 'any', (r) => [
    p(MATTRESS, 0, -26, nudge(r, 5)),
    p(MATTRESS, 4, 26, nudge(r, 10)),
    p(BOX2, 0, 84, nudge(r, 8), { opt: true }),
  ]),
  lockers: set('lockers', 'wall', (r) => [
    p(LOCKER, 0, -51, nudge(r)),
    p(LOCKER, 0, 0, nudge(r)),
    p(LOCKER, 0, 51, nudge(r)),
    top(r() < 0.5 ? 0 : 1, LOCKER, 0, nudge(r, 8), nudge(r, 14)),
  ]),
  lounge: set('lounge', 'any', (r) => [
    p(COUCH, 0, 0, nudge(r, 4)),
    p(TABLE, 62, 0, nudge(r, 8)),
    top(1, BOTTLE, nudge(r, 8), -14),
    top(1, CARTON, nudge(r, 8), 12, r() * 360),
    p(CHAIR, 30, 68, -125 + nudge(r, 15), { opt: true }),
  ]),
  mess: set('mess', 'any', (r) => [
    p(LONG_TABLE, 24, 0, nudge(r, 2)),
    p(CHAIR, 2, -32, nudge(r, 12)),
    p(CHAIR, 2, 32, nudge(r, 12)),
    p(CHAIR, 66, -32, 180 + nudge(r, 12)),
    p(CHAIR, 66, 32, 180 + nudge(r, 18), { opt: true }),
    top(0, BOTTLE, nudge(r, 8), -38),
    top(0, BOTTLE2, nudge(r, 8), -22, 0, { opt: true }),
    top(0, CARTON, nudge(r, 8), 30, r() * 360),
  ]),
  kitchen: set('kitchen', 'wall', (r) => [
    p('props_c17/furniturestove001a', 0, -52, nudge(r, 2)),
    p('props_c17/furnituresink001a', 0, -4, nudge(r, 2)),
    p(TABLE, 0, 50, nudge(r, 3)),
    top(2, CARTON, 0, -18, r() * 360),
    top(2, BOTTLE, 0, 14),
    p(CANISTER, 2, -100, r() * 360, { opt: true }),
  ]),
  workbench: set('workbench', 'wall', (r) => [
    p(WORK_TABLE, 0, 0, 90),
    top(0, BOTTLE, nudge(r, 20), -36),
    top(0, BOX, nudge(r, 10), 28, nudge(r, 25)),
    p(one(r, [CRATE, PG_CRATE]), 0, -92, nudge(r, 8)),
    p(DRUM, 4, 88, nudge(r, 12), { opt: true }),
    p(CHAIR, 88, nudge(r, 30), 180 + nudge(r, 25), { opt: true }),
  ]),
  desk: set('desk', 'wall', (r) => [
    p(DESK, 0, 0, nudge(r, 1)),
    top(0, SCREEN, -6, -34, nudge(r, 12)),
    top(0, SCREEN, -6, -8, nudge(r, 12), { opt: true }),
    top(0, BOTTLE2, 4, 46),
    p(CHAIR, 48, -22, 180 + nudge(r, 20)),
    p(LOCKER, 0, 98, nudge(r, 6), { opt: true }),
  ]),
  shelf: set('shelf', 'wall', (r) => [
    p(SHELF, 0, 0, 0),
    p(one(r, [CRATE, PG_CRATE]), 0, 92, nudge(r)),
    top(1, BOX2, 0, 0, nudge(r, 15), { opt: true }),
    p(r() < 0.5 ? DRUM : BLUE_DRUM, 2, -86, nudge(r, 12), { opt: true }),
    p(LOCKER, 46, 96, 90 + nudge(r, 10), { opt: true }),
  ]),
  generator: set('generator', 'wall', (r) => [
    p('props_outland/generator_static01a', 0, 0, 90 + nudge(r, 2)),
    p(CANISTER, 0, 86, nudge(r, 12)),
    p(CANISTER, 2, 128, nudge(r, 12), { opt: true }),
    p(DRUM, 4, -86, nudge(r, 12), { opt: true }),
  ]),
  pipes: set('pipes', 'any', (r) => [
    p(PIPE, 0, -44, nudge(r, 1)),
    p(PIPE, 0, 44, nudge(r, 1)),
    ...(r() < 0.7 ? [top(0, PIPE, 0, 44, 0, { dz: -11 })] : []),
  ]),
  // a Combine wall: slabs shoulder to shoulder in a straight face, a lamp up on one
  combineWall: set('combineWall', 'any', (r) => {
    const n = 4 + Math.floor(r() * 3);
    const out: SetPiece[] = [];
    for (let i = 0; i < n; i++) out.push(p(one(r, SLABS)[0], SLAB_BACK, (i - (n - 1) / 2) * (SLAB_WIDE + 1), 0));
    out.push(top(Math.floor(r() * n), COMBINE_LIGHT, 0, 0, nudge(r, 10), { opt: true }));
    return out;
  }),
  // a checkpoint: the scanner gate in a wall of slabs (its wall on the slabs' line), a booth at one end
  combineCheckpoint: set('combineCheckpoint', 'any', (r) => {
    const reach = GATE_WIDE / 2 + 1;
    const model = one(r, SLABS)[0];
    const side = (sign: number, k: number) => Array.from({ length: k }, (_, i) => p(model, SLAB_BACK, sign * (reach + SLAB_WIDE / 2 + i * (SLAB_WIDE + 1)), 0, i > 1 ? { opt: true } : {}));
    return [
      p(COMBINE_GATE, GATE_BACK, 0, 90, { flip: 90 }),
      ...side(-1, 3),
      ...side(1, 3),
      p(COMBINE_BOOTH, BOOTH_BACK, reach + 3 * (SLAB_WIDE + 1) + 67, 0, { opt: true }),
    ];
  }),
  // the vehicle gate in a wall of slabs
  combineGate: set('combineGate', 'any', (r) => {
    const reach = VEHICLE_GATE_WIDE / 2 + 1;
    const model = one(r, SLABS)[0];
    const side = (sign: number) => Array.from({ length: 3 }, (_, i) => p(model, SLAB_BACK, sign * (reach + SLAB_WIDE / 2 + i * (SLAB_WIDE + 1)), 0, i ? { opt: true } : {}));
    return [
      p(COMBINE_VEHICLE_GATE, VEHICLE_GATE_BACK, 0, 90, { flip: 90 }),
      ...side(-1),
      ...side(1),
      top(0, COMBINE_LIGHT, 0, 0, nudge(r, 10), { opt: true }),
    ];
  }),
  // a guard post: the booth, a generator beside it, a straight row of low barricades in front
  combinePost: set('combinePost', 'any', () => {
    const low = COMBINE_LOW;
    return [
      p(COMBINE_BOOTH, 0, 0, 0),
      p(COMBINE_GENERATOR, 0, 118, 0, { opt: true }),
      p(low, 100, -35, 0),
      p(low, 100, 35, 0),
    ];
  }),
  // low barricades in one straight row
  combineCover: set('combineCover', 'any', () => {
    const low = COMBINE_LOW;
    return [p(low, 0, -70), p(low, 0, 0), p(low, 0, 70), p(low, 0, 140, 0, { opt: true })];
  }),
  bales: set('bales', 'any', (r) => [
    p(BALE, 0, -52, nudge(r, 3)),
    p(BALE, 0, 52, nudge(r, 3)),
    top(0, BALE, 0, 52, nudge(r, 6)),
    ...(r() < 0.6 ? [p(BALE, 40, 74, 90 + nudge(r, 8), { opt: true })] : []),
  ]),
  trough: set('trough', 'any', (r) => [
    p('props_outland/trough_farm01', 0, 0, nudge(r, 3)),
    p(BALE, 0, 108, nudge(r, 6)),
    p(one(r, [CRATE, DRUM]), 2, -80, nudge(r, 20), { opt: true }),
  ]),
  cart: set('cart', 'any', (r) => [
    p('props_silo/pushcart_static', 0, 0, 90 + nudge(r, 12)),
    p('props_forest/log', 4, 130, 90 + nudge(r, 3)),
    p('props_forest/log', 28, 130, 90 + nudge(r, 3)),
    top(1, 'props_forest/log', 12, nudge(r, 10), 0, { dz: -3, opt: true }),
  ]),
  shrubs: set('shrubs', 'any', (r) => [
    p(SHRUB, 0, 0, r() * 360),
    p(BUSH, 2, 72, r() * 360),
    p(BUSH, 0, -72, r() * 360, { opt: true }),
    p('props_foliage/rock_forest01', 74, 18, r() * 360, { opt: true }),
  ]),
  planters: set('planters', 'any', (r) => [
    p('props_foliage/mall_pot_square02', 0, -44, nudge(r, 2)),
    p('props_foliage/mall_pot_square02', 0, 44, nudge(r, 2)),
    top(0, BUSH, 0, 0, r() * 360, { opt: true, dz: -8 }),
  ]),
} satisfies Record<string, PropSet>;

export type SetId = keyof typeof SETS;
