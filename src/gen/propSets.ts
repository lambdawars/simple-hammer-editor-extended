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
const COMBINE_CRATE = 'pg_props/pg_obj/ja_combine_crate';
const COMBINE_BIG = 'pg_props/pg_obj/ja_combine_crate_big';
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
  combineStack: set('combineStack', 'any', (r) => [
    p(COMBINE_CRATE, 0, -45, nudge(r, 2)),
    p(COMBINE_CRATE, 0, 0, nudge(r, 2)),
    p(COMBINE_CRATE, 0, 45, nudge(r, 2)),
    top(0, COMBINE_CRATE, 0, 22, nudge(r, 3)),
    top(1, COMBINE_CRATE, 0, 22, nudge(r, 3), { opt: true }),
  ]),
  combineSupply: set('combineSupply', 'any', (r) => [
    p(COMBINE_BIG, 0, 0, nudge(r, 2)),
    p(COMBINE_CRATE, 0, 76, nudge(r, 3)),
    p(COMBINE_CRATE, 46, 76, nudge(r, 3), { opt: true }),
    top(1, COMBINE_CRATE, 0, 0, nudge(r, 8)),
  ]),
  combineCover: set('combineCover', 'any', (r) => [
    p(COMBINE_LOW, 0, -36, nudge(r, 2)),
    p(COMBINE_LOW, 0, 36, nudge(r, 2)),
    p(COMBINE_CRATE, 2, 102, nudge(r, 10), { opt: true }),
  ]),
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
