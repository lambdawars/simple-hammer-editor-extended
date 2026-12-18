/**
 * The building workshop's planner, apart from the editor's own generators. A building is a few simple blocks joined
 * into a shape, with one or a few large rooms, wide ways through and a ceiling, after the buildings in the game's own
 * maps (village, woodland, abandoned, metro). Data only: build.ts makes brushes of it, and the pictures draw it.
 */

export type Shape = 'rect' | 'l' | 't' | 'u';
export type RoomPlan = 'open' | 'two' | 'side' | 'bays';
export type Purpose = 'home' | 'store' | 'workshop' | 'barracks';
export type Finish = 'plaster' | 'wood' | 'brick' | 'concrete' | 'metal';

export interface Design { shape: Shape; plan: RoomPlan; purpose: Purpose; finish: Finish; w: number; d: number; porch: boolean; seed: number }

export const SHAPES: [Shape, string][] = [['rect', 'Block'], ['l', 'L'], ['t', 'T'], ['u', 'Courtyard']];
export const PLANS: [RoomPlan, string][] = [['open', 'Open hall'], ['two', 'Two rooms'], ['side', 'Side rooms'], ['bays', 'Row of bays']];
export const PURPOSES: [Purpose, string][] = [['home', 'Home'], ['store', 'Store'], ['workshop', 'Workshop'], ['barracks', 'Barracks']];
export const FINISHES: [Finish, string][] = [['plaster', 'Plaster'], ['wood', 'Wood'], ['brick', 'Brick'], ['concrete', 'Concrete'], ['metal', 'Metal']];
export const SIZES: [string, string, number, number][] = [['small', 'Small', 512, 384], ['medium', 'Medium', 768, 576], ['large', 'Large', 1152, 768]];

export const WALL = 16;
/** As high as the walls in the game's maps; the ceiling lies on them. */
/** A storey: the height of the game's own village and abandoned buildings, and of one tile of a 512 pixel wall texture at the usual 0.25 scale. */
export const HEIGHT = 128;
const DOOR = 128, THROUGH = 192, DOOR_HEIGHT = 112, WINDOW = 96, SILL = 48, HEAD = 112;

/** A rectangle: x0, y0, x1, y1, about the middle of the building (its front faces -y). */
export type Rect = [number, number, number, number];
export interface Opening { from: number; to: number; z0: number; z1: number }
/** A wall along one of the building's axes, openings measured from `a`. `outer`: which side of a→b is outdoors (1 the right, -1 the left). */
export interface PlanWall { a: [number, number]; b: [number, number]; openings: Opening[]; outer: -1 | 0 | 1 }
export interface PlanProp { model: string; x: number; y: number; z: number; yaw: number }
export interface Plan {
  w: number; d: number;
  /** The blocks the shape is made of (floor and ceiling), and the rooms within them. */
  blocks: Rect[]; rooms: Rect[];
  walls: PlanWall[]; posts: [number, number][]; props: PlanProp[]; lamps: [number, number][];
  porch: Rect | null;
}

/** A number from 0 to 1 that depends only on what is put in. */
export function roll(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) h = Math.imul(h ^ (Math.round(v) | 0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const snap = (v: number) => Math.round(v / 16) * 16;

/** The blocks of a shape within its footprint. Too small a footprint for wings stays one block. */
function blocksOf(shape: Shape, w: number, d: number, seed: number): Rect[] {
  const hw = w / 2, hd = d / 2;
  if (shape === 'rect' || w < 640 || d < 512) return [[-hw, -hd, hw, hd]];
  const flip = roll(seed, 3) < 0.5 ? -1 : 1;
  const mirrored = (r: Rect): Rect => (flip < 0 ? [-r[2], r[1], -r[0], r[3]] : r);
  if (shape === 'l') {
    const back = snap(hd - d * 0.55), wing = snap(-hw + w * (0.45 + roll(seed, 4) * 0.1));
    return [mirrored([-hw, back, hw, hd]), mirrored([-hw, -hd, wing, back])];
  }
  if (shape === 't') {
    const back = snap(hd - d * 0.5), half = snap(w * (0.2 + roll(seed, 5) * 0.06)), at = snap((roll(seed, 6) - 0.5) * w * 0.2);
    return [[-hw, back, hw, hd], [at - half, -hd, at + half, back]];
  }
  const back = snap(hd - d * 0.45), wing = snap(Math.max(256, w * 0.3));
  return [[-hw, back, hw, hd], [-hw, -hd, -hw + wing, back], [hw - wing, -hd, hw, back]];
}

/** Rooms: the blocks split as the plan asks, and which of them are one space. */
function roomsOf(blocks: Rect[], plan: RoomPlan, seed: number): { rooms: Rect[]; group: number[] } {
  const area = (r: Rect) => (r[2] - r[0]) * (r[3] - r[1]);
  if (plan === 'open') return { rooms: [...blocks], group: blocks.map(() => 0) };
  const rooms = [...blocks];
  const largest = () => rooms.reduce((best, r, i) => (area(r) > area(rooms[best]) ? i : best), 0);
  /** Splits room `i` across its long side at `share`, if both halves are roomy. */
  const split = (i: number, share: number, across?: boolean): boolean => {
    const [x0, y0, x1, y1] = rooms[i], wide = across ?? x1 - x0 >= y1 - y0;
    const at = snap(wide ? x0 + (x1 - x0) * share : y0 + (y1 - y0) * share);
    if (Math.min(at - (wide ? x0 : y0), (wide ? x1 : y1) - at) < 256) return false;
    rooms.splice(i, 1, wide ? [x0, y0, at, y1] : [x0, y0, x1, at], wide ? [at, y0, x1, y1] : [x0, at, x1, y1]);
    return true;
  };
  const wanted = plan === 'two' ? 2 : plan === 'side' ? 3 : 4;
  if (plan === 'bays') {
    // Equal bays along the longest block.
    const i = largest(), [x0, y0, x1, y1] = rooms[i], wide = x1 - x0 >= y1 - y0, length = wide ? x1 - x0 : y1 - y0;
    const n = Math.max(1, Math.min(wanted, Math.floor(length / 256)));
    const bays = Array.from({ length: n }, (_, k): Rect => {
      const a = snap((wide ? x0 : y0) + (length * k) / n), b = snap((wide ? x0 : y0) + (length * (k + 1)) / n);
      return wide ? [a, y0, b, y1] : [x0, a, x1, b];
    });
    rooms.splice(i, 1, ...bays);
  } else {
    if (rooms.length < 2) split(largest(), plan === 'side' ? 0.62 + roll(seed, 7) * 0.06 : 0.42 + roll(seed, 8) * 0.16);
    if (plan === 'side' && rooms.length === 2) {
      // The smaller part is split again, the other way.
      const i = area(rooms[0]) < area(rooms[1]) ? 0 : 1, [x0, y0, x1, y1] = rooms[i];
      split(i, 0.5, x1 - x0 >= y1 - y0);
    }
  }
  // More blocks than rooms asked for: the last ones are one space with the first.
  const group = rooms.map((_, i) => (i < wanted ? i : 0));
  return { rooms, group };
}

/** Where rooms meet each other or the outdoors, as walls; no wall inside one space. */
function wallsOf(rooms: Rect[], group: number[]): PlanWall[] {
  const walls: PlanWall[] = [];
  const at = (x: number, y: number) => { const i = rooms.findIndex((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]); return i < 0 ? -1 : group[i]; };
  for (const along of [0, 1]) {
    const across = 1 - along;
    const lines = [...new Set(rooms.flatMap((r) => [r[across], r[across + 2]]))].sort((a, b) => a - b);
    const stops = [...new Set(rooms.flatMap((r) => [r[along], r[along + 2]]))].sort((a, b) => a - b);
    for (const line of lines) {
      let run: { from: number; to: number; low: number; high: number } | null = null;
      const close = () => {
        if (!run) return;
        const p = (s: number): [number, number] => (along === 0 ? [s, line] : [line, s]);
        // (Seen from a to b, the higher side of a wall along x is on the left; of one along y, on the right.)
        const outer = run.low < 0 ? (along === 0 ? 1 : -1) : run.high < 0 ? (along === 0 ? -1 : 1) : 0;
        walls.push({ a: p(run.from), b: p(run.to), openings: [], outer });
        run = null;
      };
      for (let i = 0; i + 1 < stops.length; i++) {
        const mid = (stops[i] + stops[i + 1]) / 2;
        const low = along === 0 ? at(mid, line - 4) : at(line - 4, mid), high = along === 0 ? at(mid, line + 4) : at(line + 4, mid);
        if (low === high) { close(); continue; }
        if (run && run.low === low && run.high === high && run.to === stops[i]) run.to = stops[i + 1];
        else { close(); run = { from: stops[i], to: stops[i + 1], low, high }; }
      }
      close();
    }
  }
  return walls;
}

const lengthOf = (w: PlanWall) => Math.abs(w.b[0] - w.a[0]) + Math.abs(w.b[1] - w.a[1]);

function opening(w: PlanWall, share: number, width: number, z0: number, z1: number): boolean {
  const len = lengthOf(w);
  if (len < width + 64) return false;
  const from = snap(Math.max(32, Math.min(len - width - 32, len * share - width / 2)));
  if (w.openings.some((o) => from < o.to + 48 && from + width > o.from - 48)) return false;
  w.openings.push({ from, to: from + width, z0, z1 });
  return true;
}

/** Doors and windows: a wide way through every inner wall, at least two ways in, windows along the rest. */
function open(walls: PlanWall[], seed: number): PlanWall | null {
  walls.forEach((w, i) => {
    if (w.outer) return;
    opening(w, 0.3 + roll(seed, i, 20) * 0.4, Math.min(THROUGH, lengthOf(w) - 96), 0, DOOR_HEIGHT);
  });
  const outer = walls.filter((w) => w.outer);
  const facing = (w: PlanWall) => (w.a[1] === w.b[1] ? (w.outer === 1 ? 'front' : 'back') : w.outer === 1 ? 'right' : 'left');
  const longest = (side: string) => outer.filter((w) => facing(w) === side).sort((a, b) => lengthOf(b) - lengthOf(a))[0];
  // In at the front and out at the back; every room along the front has its own door too.
  const front = longest('front'), back = longest('back');
  for (const w of [front, back]) if (w) opening(w, 0.35 + roll(seed, 30) * 0.3, DOOR, 0, DOOR_HEIGHT);
  for (const w of outer) if (w !== front && facing(w) === 'front' && lengthOf(w) >= 320 && roll(seed, w.a[0], 31) < 0.6) opening(w, 0.5, DOOR, 0, DOOR_HEIGHT);
  for (const w of outer) {
    const n = Math.floor(lengthOf(w) / 256);
    for (let i = 0; i < n; i++) opening(w, (i + 0.5) / n, WINDOW, SILL, HEAD);
  }
  return front ?? null;
}

/** Furnishings, all static models: how far each stands above its origin, and how deep it is from a wall. */
const THINGS = {
  crate: ['models/props_junk/wood_crate001a_static.mdl', 20, 40],
  box: ['models/props_junk/cardboard_box002a_static.mdl', 12, 40],
  barrel: ['models/props_c17/oildrum001_static.mdl', 0, 30],
  shelf: ['models/props_wasteland/kitchen_shelf001a_static.mdl', 0, 34],
  bed: ['models/props_wasteland/prison_bedframe001b_static.mdl', 15, 42],
  table: ['models/props_wasteland/cafeteria_table001a_static.mdl', 16, 42],
  desk: ['models/props_wasteland/controlroom_desk001a_static.mdl', 17, 44],
  couch: ['models/props_interiors/furniture_couch01a_static.mdl', 22, 42],
  stove: ['models/props_wasteland/kitchen_stove001a.mdl', 0, 40],
} as const;
type Thing = keyof typeof THINGS;
const STOCK: Record<Purpose, Thing[]> = {
  home: ['couch', 'table', 'stove', 'shelf', 'bed', 'box'],
  store: ['crate', 'crate', 'barrel', 'shelf', 'box', 'crate'],
  workshop: ['desk', 'barrel', 'shelf', 'crate', 'table', 'barrel'],
  barracks: ['bed', 'bed', 'bed', 'shelf', 'crate', 'table'],
};
/** The yaw that lays a long model along a wall that runs along x (most have their long side along y at 0). */
const ALONG: Partial<Record<Thing, number>> = { table: 90, desk: 90, couch: 90 };

/** Things against each room's walls, clear of the doors. */
function furnish(rooms: Rect[], walls: PlanWall[], purpose: Purpose, seed: number): PlanProp[] {
  const props: PlanProp[] = [];
  const doors = walls.flatMap((w) => w.openings.filter((o) => o.z0 === 0).map((o): [number, number] => {
    const s = (o.from + o.to) / 2;
    return w.a[1] === w.b[1] ? [w.a[0] + Math.sign(w.b[0] - w.a[0]) * s, w.a[1]] : [w.a[0], w.a[1] + Math.sign(w.b[1] - w.a[1]) * s];
  }));
  rooms.forEach(([x0, y0, x1, y1], r) => {
    const places: { x: number; y: number; side: number }[] = [];
    for (let x = x0 + 80; x <= x1 - 80; x += 112) places.push({ x, y: y0, side: 0 }, { x, y: y1, side: 2 });
    for (let y = y0 + 144; y <= y1 - 144; y += 112) places.push({ x: x0, y, side: 3 }, { x: x1, y, side: 1 });
    const free = places.filter((p) => doors.every(([dx, dy]) => Math.hypot(p.x - dx, p.y - dy) > 144));
    free.sort((a, b) => roll(seed, r, a.x, a.y) - roll(seed, r, b.x, b.y));
    const count = Math.max(2, Math.min(9, Math.round(((x1 - x0) * (y1 - y0)) / 70000)));
    const used: { x: number; y: number }[] = [];
    for (const p of free) {
      if (used.length >= count) break;
      if (used.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 150)) continue;
      const thing = STOCK[purpose][Math.floor(roll(seed, r, used.length, 40) * STOCK[purpose].length)];
      const [model, z, deep] = THINGS[thing], off = WALL / 2 + deep / 2 + 4;
      const [x, y] = p.side === 0 ? [p.x, p.y + off] : p.side === 2 ? [p.x, p.y - off] : p.side === 3 ? [p.x + off, p.y] : [p.x - off, p.y];
      const yaw = (ALONG[thing] ?? (thing === 'bed' ? 0 : 90)) + (p.side % 2 ? 90 : 0) + (p.side === 0 ? 0 : p.side === 2 ? 180 : 0);
      used.push(p);
      props.push({ model, x, y, z, yaw: yaw % 360 });
    }
  });
  return props;
}

export function planBuilding(design: Design): Plan {
  const w = snap(design.w), d = snap(design.d), seed = design.seed;
  const blocks = blocksOf(design.shape, w, d, seed);
  const { rooms, group } = roomsOf(blocks, design.plan, seed);
  const walls = wallsOf(rooms, group);
  const front = open(walls, seed);

  // Posts hold up the ceiling of a wide hall.
  const posts: [number, number][] = [];
  for (const [x0, y0, x1, y1] of rooms) {
    if (x1 - x0 < 896 || y1 - y0 < 384) continue;
    const n = Math.floor((x1 - x0) / 384);
    for (let i = 1; i < n; i++) posts.push([snap(x0 + ((x1 - x0) * i) / n), snap((y0 + y1) / 2)]);
  }
  const lamps: [number, number][] = rooms.flatMap(([x0, y0, x1, y1]): [number, number][] => {
    const n = Math.max(1, Math.round((x1 - x0) / 576));
    return Array.from({ length: n }, (_, i): [number, number] => [snap(x0 + ((x1 - x0) * (i + 0.5)) / n), snap((y0 + y1) / 2)]);
  });
  let porch: Rect | null = null;
  if (design.porch && front) porch = [Math.min(front.a[0], front.b[0]), front.a[1] - 96, Math.max(front.a[0], front.b[0]), front.a[1] - WALL / 2];
  return { w, d, blocks, rooms, walls, posts, props: furnish(rooms, walls, design.purpose, seed), lamps, porch };
}
