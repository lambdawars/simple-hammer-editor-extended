/**
 * The soft stage of a map layout. The map is one sheet of ground, cut into cells, and every cell is bare paper or
 * belongs to an area that was drawn or brushed there, so areas fit together. An area carries what fills it (houses,
 * woods, fields…), how that is arranged and what stands round its edge. Bases, capture points and the roads between
 * them are placed by themselves and stay suggestions: move a point or lead a road elsewhere and it stays.
 * Everything that grows is worked out from the areas, pure and seeded (fill.ts).
 */

export type Fill = 'none' | 'houses' | 'blocks' | 'sheds' | 'ruins' | 'woods' | 'fields' | 'square' | 'water' | 'open' | 'outside';
export type Arrange = 'loose' | 'rows' | 'ring';
export type Edge = 'none' | 'fence' | 'wall' | 'barricade';

/** What an area can be filled with. `heavy`: how much a road would rather go round it. */
export const FILLS: { id: Exclude<Fill, 'none'>; label: string; heavy: number; amount: number; edge: Edge; arrange: Arrange }[] = [
  { id: 'houses', label: 'Houses', heavy: 1.5, amount: 0.7, edge: 'none', arrange: 'loose' },
  { id: 'blocks', label: 'Compound', heavy: 2, amount: 0.75, edge: 'none', arrange: 'rows' },
  { id: 'sheds', label: 'Industry', heavy: 1.6, amount: 0.7, edge: 'fence', arrange: 'rows' },
  { id: 'ruins', label: 'Ruins', heavy: 1.2, amount: 0.65, edge: 'none', arrange: 'loose' },
  { id: 'woods', label: 'Woods', heavy: 2.2, amount: 0.75, edge: 'none', arrange: 'loose' },
  { id: 'fields', label: 'Fields', heavy: 1, amount: 0.8, edge: 'fence', arrange: 'rows' },
  { id: 'square', label: 'Square', heavy: 0.4, amount: 0.6, edge: 'none', arrange: 'loose' },
  { id: 'water', label: 'Water', heavy: 9, amount: 0.7, edge: 'none', arrange: 'loose' },
  { id: 'open', label: 'Open', heavy: 0.6, amount: 0.5, edge: 'none', arrange: 'loose' },
  // Ground that is part of the map but not of the playable area: a wooded rim, a ridge, cliffs. Roads and bases keep out of it.
  { id: 'outside', label: 'Out of bounds', heavy: 40, amount: 0.8, edge: 'none', arrange: 'loose' },
];

/** What lies out of bounds: a wooded rim, hills, or cliffs. */
export type Beyond = 'woods' | 'hills' | 'cliffs';
export const BEYONDS: [Beyond, string, string][] = [
  ['woods', 'Woods', 'Dense woodland on low ground: easy on the eye, impossible to walk into'],
  ['hills', 'Hills', 'Rolling hills with a few pines'],
  ['cliffs', 'Cliffs', 'A steep rock rim'],
];

/** The outline of the playable area is made from the layout's out of bounds cells (see border.ts). */
export type Shape = 'natural' | 'oval' | 'valley' | 'corners';
export interface BorderSpec { shape: Shape; /** How far in it reaches, 0 to 1 of the way to the middle. */ depth: number; /** How ragged its edge is, 0 to 1. */ rough: number; beyond: Beyond; seed: number }
export const fillOf = (id: Fill) => FILLS.find((f) => f.id === id);
export const heavy = (id: Fill): number => fillOf(id)?.heavy ?? 0.8;

/** What a reroll changes, and so what can be gone back to. */
export interface Setup { arrange: Arrange; angle: number; seed: number; wallSeed: number }

/** The insides a building can have (see interiors.ts). */
export type Inside = 'mixed' | 'open' | 'two' | 'side' | 'detailed';

export interface Area {
  id: number;
  fill: Fill;
  arrange: Arrange;
  edge: Edge;
  /** How much of the filling there is, 0 to 1. */
  amount: number;
  /** Which way its pattern lies, in radians. */
  angle: number;
  /** How far in from its borders the area goes over into its neighbours: 0 a hard edge, 1 a long way. */
  blend: number;
  /** How much of its rim is closed off, 0 to 1: by walls, fences or barriers, or by buildings where it has none. */
  enclose: number;
  /** When its enclosure was last set by hand (0 never): where two areas meet, the later setting closes the border. */
  ruled?: number;
  /** Whether roads get a way through its walls; without one the wall runs across them. */
  gates?: boolean;
  /** How its buildings are planned inside (mixed where not set). */
  inside?: Inside;
  /** What an out of bounds area is made of (woods where not set). */
  beyond?: Beyond;
  /** Setups rolled away from, the latest last, and those gone back from. */
  back?: Setup[];
  ahead?: Setup[];
  seed: number;
  wallSeed: number;
  pinned: boolean;
  /** Where what grows here is laid out from, so that it goes along when the area is moved. */
  x: number; y: number;
}

/** A base or a capture point. `auto`: placed by the layout itself. */
export interface Point { id: number; kind: 'capture' | 'spawn'; x: number; y: number; auto: boolean }

export type RoadKind = 'road' | 'dirt' | 'none';
/** What was chosen for one stretch of road (between two points); `via` is a place it has to run through. */
export interface RoadSet { kind?: RoadKind; width?: number; via?: [number, number] }
/** A stretch of road as it stands. `key`: the two points it joins. */
export interface Road { key: string; kind: RoadKind; width: number; pts: [number, number][] }

/** World units, the middle of the map at 0, y north. */
/** What the map is for. Single player maps are made in the mission studio. */
export type LayoutMode = 'annihilation' | 'overrun' | 'tugofwar' | 'mission';
export const LAYOUT_MODES: { id: LayoutMode; label: string; title: string; prefix: string }[] = [
  { id: 'annihilation', label: 'Annihilation', title: 'Two bases and capture points between them', prefix: 'hlw_' },
  { id: 'overrun', label: 'Overrun', title: 'Players hold the centre together while waves come in from the rim', prefix: 'or_' },
  { id: 'tugofwar', label: 'Tug of War', title: 'Two bases and a front line of capture points to push back and forth', prefix: 'tow_' },
  { id: 'mission', label: 'Single player', title: 'A mission: objectives, enemies and a story (opens the mission studio)', prefix: 'sp_' },
];

/** A place brought in from outside (see osm.ts): its buildings and roads stand as they were, in world units. */
export interface Imported {
  /** Where it came from, and how it was fitted, for the sheet's notes. */
  note: string;
  buildings: { x: number; y: number; w: number; d: number; angle: number; look?: 'house' | 'shed' | 'compound' }[];
  roads: Road[];
  trees?: [number, number][];
  /** The edge of the play area, a smooth closed line (counter-clockwise) a little inside it: a street runs round it, and the ground inside is the street generator's. */
  outline?: [number, number][];
  /** Half the width and height of what was exported (from the middle), where roads leave it. */
  box?: [number, number];
  walls: { a: [number, number]; b: [number, number]; kind: 'fence' | 'wall' }[];
}

export interface Layout {
  /** What was imported (see osm.ts): it stays as it is when areas are filled round it. */
  imported?: Imported;
  /** The kind of map (Annihilation where not set). */
  mode?: LayoutMode;
  /** The settings the out of bounds border was last made with. */
  border?: BorderSpec;
  /** The mapper's own ground height in units, one per cell (see relief.ts); flat where not set. */
  heights?: number[];
  /** What Create map lays round the map as its 3D skybox (none where not set). */
  sky?: 'none' | 'forest' | 'city' | 'coast';
  size: number;
  /** The area of every cell, row by row from the south west. */
  cells: number[];
  /** Area 0 is the bare paper. */
  areas: Area[];
  points: Point[];
  /** How many capture points there are to be. */
  flags: number;
  roads: Record<string, RoadSet>;
  show: { roads: boolean; points: boolean };
}

export const CELL = 128;
export const across = (l: { size: number }): number => Math.round(l.size / CELL);

const paper = (): Area => ({ id: 0, fill: 'none', arrange: 'loose', edge: 'none', amount: 0, angle: 0, blend: 0, enclose: 0, seed: 1, wallSeed: 1, pinned: false, x: 0, y: 0 });
export const emptyLayout = (size = 12288, flags = 5): Layout => ({ size, cells: new Array<number>(across({ size }) ** 2).fill(0), areas: [paper()], points: [], flags, roads: {}, show: { roads: true, points: true } });
export const cloneLayout = (l: Layout): Layout => JSON.parse(JSON.stringify(l)) as Layout;

/** Gives an area another filling, with that filling's usual arrangement, amount and edge. */
export function refill(a: Area, fill: Exclude<Fill, 'none'>): void {
  const f = fillOf(fill)!;
  Object.assign(a, { fill, amount: f.amount, edge: f.edge, arrange: f.arrange, enclose: f.edge === 'none' ? 0 : ENCLOSED });
}

/** Marks an area as the one whose enclosure was set last. */
export function rule(l: Layout, a: Area): void { a.ruled = Math.max(0, ...l.areas.map((q) => q.ruled ?? 0)) + 1; }

/** How enclosed a walled area starts out. */
export const ENCLOSED = 0.7;

const setupOf = (a: Area): Setup => ({ arrange: a.arrange, angle: a.angle, seed: a.seed, wallSeed: a.wallSeed });
function keepSetup(a: Area): void {
  a.back = [...(a.back ?? []), setupOf(a)].slice(-20);
  a.ahead = [];
}

/**
 * Another setup of the same area: its buildings arranged another way, lying another way and in other places, and other
 * stretches of its rim closed. `random` gives numbers from 0 to 1.
 */
export function reroll(a: Area, random: () => number): void {
  keepSetup(a);
  const others = (['loose', 'rows', 'ring'] as Arrange[]).filter((v) => v !== a.arrange);
  // (The lie turns by at least 30 degrees, within a half turn.)
  const turned = a.angle + (Math.PI / 6) * (1 + Math.floor(random() * 4));
  a.arrange = others[Math.floor(random() * others.length)];
  a.angle = turned > Math.PI / 2 ? turned - Math.PI : turned;
  a.seed = Math.floor(random() * 1e5);
  a.wallSeed = Math.floor(random() * 1e5);
}

/** Other stretches of the rim closed, the rest as it was. */
export function rerollWalls(a: Area, random: () => number): void {
  keepSetup(a);
  a.wallSeed = Math.floor(random() * 1e5);
}

/** Back to the setup rolled away from, or forward again. */
export function stepSetup(a: Area, way: 'back' | 'ahead'): boolean {
  const to = a[way]?.pop();
  if (!to) return false;
  (a[way === 'back' ? 'ahead' : 'back'] ??= []).push(setupOf(a));
  Object.assign(a, to);
  return true;
}

/** A number from 0 to 1 from whole numbers. */
export function hash(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) { h = Math.imul(h ^ (v | 0), 16777619); h ^= h >>> 13; }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** Smooth noise, 0 to 1, about one hump to a unit. */
export function noise(x: number, y: number, salt: number): number {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
  const a = hash(i, j, salt), b = hash(i + 1, j, salt), c = hash(i, j + 1, salt), d = hash(i + 1, j + 1, salt);
  return a + (b - a) * s + (c - a) * t + (a - b - c + d) * s * t;
}

// --- Cells and areas ---------------------------------------------------------------------------------------------

export type XY = [number, number];

export const cellCentre = (l: Layout, i: number, j: number): XY => [-l.size / 2 + (i + 0.5) * CELL, -l.size / 2 + (j + 0.5) * CELL];

export function cellIndex(l: Layout, x: number, y: number): number {
  const n = across(l), clamp = (v: number) => Math.max(0, Math.min(n - 1, v));
  return clamp(Math.floor((y + l.size / 2) / CELL)) * n + clamp(Math.floor((x + l.size / 2) / CELL));
}

export const areaById = (l: Layout, id: number): Area | undefined => l.areas.find((a) => a.id === id);
export const areaAt = (l: Layout, x: number, y: number): Area => areaById(l, l.cells[cellIndex(l, x, y)]) ?? l.areas[0];
/** Whether a place is out of bounds. */
export const outsideAt = (l: Layout, x: number, y: number): boolean => areaAt(l, x, y).fill === 'outside';

/** A new area with nothing on it yet. */
export function newArea(l: Layout, fill: Exclude<Fill, 'none'>, x: number, y: number, seed = 1): Area {
  const a: Area = { ...paper(), id: l.areas.reduce((m, q) => Math.max(m, q.id), 0) + 1, seed, wallSeed: seed + 1, x, y };
  refill(a, fill);
  // (Places run into each other; a paved square and a shore stop where they stop.)
  a.blend = fill === 'square' || fill === 'water' || fill === 'outside' ? 0 : 0.35;
  if (fill === 'outside') a.beyond = 'woods';
  l.areas.push(a);
  return a;
}

/** Areas that have no ground left are gone. */
function prune(l: Layout): void {
  const used = new Set(l.cells);
  l.areas = l.areas.filter((a) => a.id === 0 || used.has(a.id));
  if (!l.areas.some((a) => a.fill === 'outside')) delete l.border;
}

/**
 * Which area a brush stroke beginning here makes bigger: the one under it, else one of the same filling within reach of
 * the brush, else a new one.
 */
export function strokeArea(l: Layout, fill: Exclude<Fill, 'none'>, x: number, y: number, r: number, seed = 1): number {
  const under = areaAt(l, x, y);
  if (under.id) return under.id;
  const near = new Map<number, number>();
  forDisc(l, x, y, r, (k) => {
    const a = areaById(l, l.cells[k]);
    if (a && a.fill === fill) near.set(a.id, (near.get(a.id) ?? 0) + 1);
  });
  const best = [...near].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : newArea(l, fill, x, y, seed).id;
}

/** The cells inside a drawn outline. */
export function cellsInside(l: Layout, ring: XY[]): number[] {
  const n = across(l), out: number[] = [];
  for (let j = 0; j < n; j++) {
    const y = -l.size / 2 + (j + 0.5) * CELL, cross: number[] = [];
    for (let k = 0; k < ring.length; k++) {
      const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % ring.length];
      if ((ay > y) !== (by > y)) cross.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
    }
    cross.sort((a, b) => a - b);
    for (let c = 0; c + 1 < cross.length; c += 2) {
      for (let i = Math.max(0, Math.ceil((cross[c] + l.size / 2) / CELL - 0.5)); i < n && -l.size / 2 + (i + 0.5) * CELL <= cross[c + 1]; i++) out.push(j * n + i);
    }
  }
  return out;
}

/** A new area in the shape drawn, laid over whatever was there. Too small a shape is none. */
export function drawArea(l: Layout, fill: Exclude<Fill, 'none'>, ring: XY[], seed = 1, least = 24): Area | null {
  const cells = cellsInside(l, ring);
  if (cells.length < least) return null;
  const a = newArea(l, fill, ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length, seed);
  for (const k of cells) l.cells[k] = a.id;
  tidy(l);
  return a;
}

function forDisc(l: Layout, x: number, y: number, r: number, each: (cell: number) => void): void {
  const n = across(l), h = l.size / 2;
  const from = (v: number) => Math.max(0, Math.floor((v - r * 1.3 + h) / CELL)), to = (v: number) => Math.min(n - 1, Math.floor((v + r * 1.3 + h) / CELL));
  for (let j = from(y); j <= to(y); j++) {
    for (let i = from(x); i <= to(x); i++) {
      const [cx, cy] = cellCentre(l, i, j);
      // (A ragged edge, the same wherever the brush comes from, so that neighbours lock into each other.)
      if (Math.hypot(cx - x, cy - y) <= r * (0.8 + noise(cx / 600, cy / 600, 91) * 0.4)) each(j * n + i);
    }
  }
}

/** Paints a stretch of a stroke. */
export function paint(l: Layout, id: number, from: XY, to: XY, r: number): void {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]), steps = Math.max(1, Math.ceil(len / (r * 0.4)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    forDisc(l, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, r, (k) => { l.cells[k] = id; });
  }
}

/** The connected pieces of the map: the cells of each, and whose they are. */
export function pieces(l: Layout): { id: number; cells: number[] }[] {
  const n = across(l), seen = new Uint8Array(n * n), out: { id: number; cells: number[] }[] = [];
  for (let start = 0; start < n * n; start++) {
    if (seen[start]) continue;
    const id = l.cells[start], cells = [start];
    seen[start] = 1;
    for (let at = 0; at < cells.length; at++) {
      for (const k of beside(n, cells[at])) if (!seen[k] && l.cells[k] === id) { seen[k] = 1; cells.push(k); }
    }
    out.push({ id, cells });
  }
  return out;
}

function beside(n: number, k: number): number[] {
  const i = k % n, j = (k / n) | 0, out: number[] = [];
  if (i > 0) out.push(k - 1);
  if (i < n - 1) out.push(k + 1);
  if (j > 0) out.push(k - n);
  if (j < n - 1) out.push(k + n);
  return out;
}

/** Scraps left over by painting go to the neighbour they touch most. */
export function tidy(l: Layout, least = 24): void {
  const n = across(l);
  for (const p of pieces(l)) {
    if (p.cells.length >= least) continue;
    const count = new Map<number, number>();
    for (const c of p.cells) for (const k of beside(n, c)) if (l.cells[k] !== p.id) count.set(l.cells[k], (count.get(l.cells[k]) ?? 0) + 1);
    const best = [...count].sort((a, b) => b[1] - a[1])[0];
    if (best) for (const c of p.cells) l.cells[c] = best[0];
  }
  prune(l);
}

/** Takes an area away: bare paper is left. */
export function removeArea(l: Layout, id: number): void {
  if (!id) return;
  l.cells = l.cells.map((c) => (c === id ? 0 : c));
  prune(l);
}

/**
 * Moves an area by a way in world units, from the layout as it was when the drag began. The neighbours close up over
 * the ground it leaves.
 */
export function moveArea(from: Layout, id: number, dx: number, dy: number): Layout {
  const l = cloneLayout(from), n = across(l), a = areaById(l, id);
  const mine = from.cells.map((c, k) => (c === id ? k : -1)).filter((k) => k >= 0);
  if (!a || !id || !mine.length) return l;
  const is = mine.map((k) => k % n), js = mine.map((k) => (k / n) | 0);
  const held = (v: number, list: number[]) => Math.max(-Math.min(...list), Math.min(n - 1 - Math.max(...list), v));
  const di = held(Math.round(dx / CELL), is), dj = held(Math.round(dy / CELL), js);
  if (!di && !dj) return l;
  const left = new Set(mine);
  let edge = mine.filter((k) => beside(n, k).some((q) => !left.has(q)));
  while (left.size && edge.length) {
    const filled: [number, number][] = [];
    for (const k of edge) {
      const q = beside(n, k).find((c) => !left.has(c));
      if (q !== undefined && left.has(k)) filled.push([k, l.cells[q]]);
    }
    if (!filled.length) break;
    for (const [k, v] of filled) { l.cells[k] = v; left.delete(k); }
    edge = [...new Set(filled.flatMap(([k]) => beside(n, k).filter((q) => left.has(q))))];
  }
  for (const k of left) l.cells[k] = 0;
  for (const k of mine) l.cells[k + dj * n + di] = id;
  a.x += di * CELL;
  a.y += dj * CELL;
  prune(l);
  return l;
}

/** The same sketch on a map of another size. */
export function resize(l: Layout, size: number): Layout {
  const next = cloneLayout(l), n = across(l), m = across({ size }), k = size / l.size;
  next.size = size;
  next.cells = Array.from({ length: m * m }, (_, c) => l.cells[Math.floor((((c / m) | 0) * n) / m) * n + Math.floor(((c % m) * n) / m)]);
  if (l.heights) next.heights = Array.from({ length: m * m }, (_, c) => l.heights![Math.floor((((c / m) | 0) * n) / m) * n + Math.floor(((c % m) * n) / m)]);
  for (const a of next.areas) { a.x *= k; a.y *= k; }
  for (const p of next.points) { p.x *= k; p.y *= k; }
  next.roads = {};
  if (next.imported) {
    const im = next.imported;
    for (const b of im.buildings) { b.x *= k; b.y *= k; b.w *= k; b.d *= k; }
    for (const r of im.roads) { r.width *= k; r.pts = r.pts.map(([x, y]) => [x * k, y * k]); }
    for (const w of im.walls) { w.a = [w.a[0] * k, w.a[1] * k]; w.b = [w.b[0] * k, w.b[1] * k]; }
    if (im.trees) im.trees = im.trees.map(([x, y]) => [x * k, y * k]);
    if (im.box) im.box = [im.box[0] * k, im.box[1] * k];
    if (im.outline) im.outline = im.outline.map(([x, y]) => [x * k, y * k]);
  }
  return next;
}

/** Where to write the name of each piece that is big enough to carry one: the spot furthest from its edges. */
export function labelSpots(l: Layout, least = 40): { id: number; x: number; y: number; cells: number }[] {
  const n = across(l);
  return pieces(l).filter((p) => p.id && p.cells.length >= least).map((p) => {
    const own = new Set(p.cells);
    let ring = p.cells.filter((c) => beside(n, c).length < 4 || beside(n, c).some((k) => !own.has(k)));
    let deepest = ring.length ? ring : p.cells;
    const seen = new Set(ring);
    while (ring.length) {
      deepest = ring;
      ring = ring.flatMap((c) => beside(n, c).filter((k) => own.has(k) && !seen.has(k) && (seen.add(k), true)));
    }
    const mx = p.cells.reduce((s, c) => s + (c % n), 0) / p.cells.length, my = p.cells.reduce((s, c) => s + ((c / n) | 0), 0) / p.cells.length;
    const best = deepest.reduce((b, c) => (Math.hypot((c % n) - mx, ((c / n) | 0) - my) < Math.hypot((b % n) - mx, ((b / n) | 0) - my) ? c : b));
    const [x, y] = cellCentre(l, best % n, (best / n) | 0);
    return { id: p.id, x, y, cells: p.cells.length };
  });
}

/** How far a place is from a line. */
export function lineDistance(pts: XY[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const len = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len)) : 0;
    best = Math.min(best, Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t));
  }
  return best;
}

// --- Points, placed by themselves --------------------------------------------------------------------------------

const gap = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Puts the bases and capture points that are not the mapper's own where they make sense for the paint: the bases at the
 * far ends of what is painted, the capture points on the areas and between neighbours, as far from each other as they go.
 * A suggestion that still makes sense stays where it is, so that painting one corner does not shuffle the whole map.
 */
export function placePoints(l: Layout): void {
  // (A suggestion that ends up out of bounds is made again.)
  const before = l.points.filter((p) => p.auto && !outsideAt(l, p.x, p.y));
  const own = l.points.filter((p) => !p.auto);
  const n = across(l), half = l.size / 2 - 700, edge = ([x, y]: XY): XY => [Math.max(-half, Math.min(half, x)), Math.max(-half, Math.min(half, y))];
  const painted: XY[] = [];
  const out = new Set(l.areas.filter((a) => a.fill === 'outside').map((a) => a.id));
  for (let k = 0; k < n * n; k++) if (l.cells[k] && !out.has(l.cells[k])) painted.push(cellCentre(l, k % n, (k / n) | 0));
  if (!painted.length) { l.points = own; return; }
  const mid: XY = painted.length ? [painted.reduce((s, c) => s + c[0], 0) / painted.length, painted.reduce((s, c) => s + c[1], 0) / painted.length] : [0, 0];

  // (Nothing is put out of bounds: a spot there moves towards the middle of what is playable until it stands on it.)
  const clamp = (p: XY): XY => {
    let q = edge(p);
    for (let i = 0; i < 40 && outsideAt(l, q[0], q[1]); i++) q = [q[0] + (mid[0] - q[0]) * 0.1, q[1] + (mid[1] - q[1]) * 0.1];
    return q;
  };

  // Bases: at the two ends of the longest direction through the paint.
  let xx = 0, yy = 0, xy = 0;
  for (const [x, y] of painted) { xx += (x - mid[0]) ** 2; yy += (y - mid[1]) ** 2; xy += (x - mid[0]) * (y - mid[1]); }
  // (Paint as wide as it is tall has no long direction: then west to east.)
  const axis = Math.hypot(xx - yy, 2 * xy) > 0.1 * (xx + yy) ? 0.5 * Math.atan2(2 * xy, xx - yy) : 0, ax = Math.cos(axis), ay = Math.sin(axis);
  const ends = [-1, 1].map((sign): XY => {
    const d = painted.length ? Math.max(...painted.map(([x, y]) => ((x - mid[0]) * ax + (y - mid[1]) * ay) * sign)) : half;
    return clamp([mid[0] + ax * sign * d, mid[1] + ay * sign * d]);
  });
  const bases: XY[] = own.filter((p) => p.kind === 'spawn').map((p) => [p.x, p.y]);
  const stays: Point[] = [];
  // A base stays while it is still near an end and the other is well away.
  for (const p of before.filter((q) => q.kind === 'spawn')) {
    const at: XY = [p.x, p.y];
    if (bases.length >= 2 || !ends.some((e) => gap(e, at) < l.size * 0.25) || bases.some((b) => gap(b, at) < l.size * 0.35)) continue;
    bases.push(at);
    stays.push(p);
  }
  for (const end of ends) {
    if (bases.length >= 2) break;
    if (bases.length && gap(bases[0], end) < l.size * 0.3) continue;
    // The emptiest ground near the end.
    let best = end, score = Infinity;
    for (let i = -3; i <= 3; i++) {
      for (let j = -3; j <= 3; j++) {
        const q = clamp([end[0] + i * 384, end[1] + j * 384]), s = heavy(areaAt(l, ...q).fill) / 2 + gap(q, end) / 3000;
        if (s < score) { score = s; best = q; }
      }
    }
    bases.push(best);
  }
  // (Both ends may be taken or too near: then the far side of the map.)
  while (bases.length < 2) bases.push(clamp(bases[0] ? [-bases[0][0] || half, -bases[0][1]] : [-half, 0]));

  // Capture points: from the areas and the places between neighbours, spread out.
  const centres = labelSpots(l).map((s): XY => [s.x, s.y]);
  const places: XY[] = [mid, ...centres];
  for (let i = 0; i < centres.length; i++) for (let j = i + 1; j < centres.length; j++) if (gap(centres[i], centres[j]) < l.size * 0.45) places.push([(centres[i][0] + centres[j][0]) / 2, (centres[i][1] + centres[j][1]) / 2]);
  if (places.length < l.flags + 6) for (let i = 0; i < 40; i++) places.push([(hash(i, 1) - 0.5) * l.size * 0.8, (hash(i, 2) - 0.5) * l.size * 0.8]);
  const flags: XY[] = own.filter((p) => p.kind === 'capture').map((p) => [p.x, p.y]);
  const middle: XY = [(bases[0][0] + bases[1][0]) / 2, (bases[0][1] + bases[1][1]) / 2];
  for (const p of before.filter((q) => q.kind === 'capture')) {
    const at: XY = [p.x, p.y];
    if (flags.length >= l.flags || bases.some((b) => gap(b, at) < 900) || flags.some((f) => gap(f, at) < 700)) continue;
    flags.push(at);
    stays.push(p);
  }
  // (Closer together only if there is no room otherwise.)
  for (const [apart, off] of [[2300, 2200], [1400, 1500], [700, 900]]) {
    while (flags.length < l.flags) {
      let best: XY | null = null, score = -Infinity;
      for (const raw of places) {
        const q = clamp(raw);
        const near = Math.min(Infinity, ...flags.map((f) => gap(f, q))), base = Math.min(...bases.map((b) => gap(b, q)));
        if (near < apart || base < off) continue;
        // The first in the middle of the map, then each as far from the others and the bases as it can be.
        const value = flags.length ? Math.min(near, base * 1.2) - gap(q, middle) * 0.15 : -gap(q, middle);
        if (value > score) { score = value; best = q; }
      }
      if (!best) break;
      flags.push(best);
    }
  }

  // Keep the ids of what only moved a little, so that what was set on its roads stays with it.
  const held = [...own, ...stays];
  const count = (kind: Point['kind']) => held.filter((p) => p.kind === kind).length;
  const wanted = [
    ...bases.slice(count('spawn')).map((at) => ({ kind: 'spawn' as const, at })),
    ...flags.slice(count('capture')).map((at) => ({ kind: 'capture' as const, at })),
  ];
  const free = before.filter((p) => !stays.includes(p));
  const taken = new Set(held.map((p) => p.id));
  const made: Point[] = wanted.map((w) => {
    let k = -1, best = Infinity;
    free.forEach((p, i) => { const d = gap([p.x, p.y], w.at); if (p.kind === w.kind && d < best) { best = d; k = i; } });
    let id = k >= 0 ? free.splice(k, 1)[0].id : 0;
    if (!id || taken.has(id)) { id = 1; while (taken.has(id) || before.some((p) => p.id === id)) id++; }
    taken.add(id);
    return { id, kind: w.kind, x: w.at[0], y: w.at[1], auto: true };
  });
  l.points = [...held, ...made].sort((a, b) => (a.kind === b.kind ? a.id - b.id : a.kind === 'spawn' ? -1 : 1));
  shapeForMode(l, mid);
}

/**
 * What the kind of map asks of the suggested points. Overrun: both starts together in the middle and no capture points.
 * Tug of war: the capture points in a line between the two bases, evenly spaced. A point the mapper moved stays where it is.
 */
function shapeForMode(l: Layout, mid: XY): void {
  const bases = l.points.filter((p) => p.kind === 'spawn');
  if (l.mode === 'overrun') {
    l.points = l.points.filter((p) => p.kind === 'spawn' || !p.auto);
    bases.forEach((p, i) => { if (p.auto) { p.x = mid[0] + (i % 2 ? 320 : -320); p.y = mid[1]; } });
  } else if (l.mode === 'tugofwar' && bases.length >= 2) {
    const caps = l.points.filter((p) => p.kind === 'capture' && p.auto), [a, b] = bases;
    caps.forEach((p, i) => {
      const t = (i + 1) / (caps.length + 1);
      let x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      // (Out of bounds ground is no place for a flag: it moves towards the middle.)
      for (let k = 0; k < 40 && outsideAt(l, x, y); k++) { x += (mid[0] - x) * 0.1; y += (mid[1] - y) * 0.1; }
      p.x = x; p.y = y;
    });
  }
}

// --- Roads ---------------------------------------------------------------------------------------------------------

export const ROAD_WIDTH = 320;

/** What it costs a road to cross each cell: it winds, keeps out of packed ground and likes to run between areas. */
function roadCosts(l: Layout): Float64Array {
  const n = across(l), full = new Map(l.areas.map((a) => [a.id, heavy(a.fill)]));
  // The ground along a closed rim: a road goes through it, not along it, or there would be no wall left to stand.
  const closed = new Set(l.areas.filter((a) => a.id && a.enclose > 0).map((a) => a.id)), rim = new Uint8Array(n * n);
  for (let k = 0; k < n * n; k++) {
    for (const q of beside(n, k)) {
      if (l.cells[q] === l.cells[k] || !(closed.has(l.cells[k]) || closed.has(l.cells[q]))) continue;
      const i = k % n, j = (k / n) | 0;
      for (let v = Math.max(0, j - 3); v <= Math.min(n - 1, j + 3); v++) for (let u = Math.max(0, i - 3); u <= Math.min(n - 1, i + 3); u++) rim[v * n + u] = 1;
    }
  }
  return Float64Array.from({ length: n * n }, (_, k) => {
    const [x, y] = cellCentre(l, k % n, (k / n) | 0);
    const edge = beside(n, k).some((q) => l.cells[q] !== l.cells[k]);
    return ((full.get(l.cells[k]) ?? 0.8) + noise(x / 1400, y / 1400, 7) * 3) * (rim[k] ? 3.5 : edge ? 0.8 : 1);
  });
}

/** The cheapest way over the cells from one to another. */
function route(n: number, cost: Float64Array, from: number, to: number): number[] {
  const best = new Float64Array(n * n).fill(Infinity), came = new Int32Array(n * n).fill(-1), open: [number, number][] = [];
  const push = (p: number, k: number) => {
    let i = open.push([p, k]) - 1;
    while (i && open[(i - 1) >> 1][0] > p) { open[i] = open[(i - 1) >> 1]; i = (i - 1) >> 1; }
    open[i] = [p, k];
  };
  const pop = (): number => {
    const top = open[0][1], last = open.pop()!;
    if (open.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= open.length) break;
        if (c + 1 < open.length && open[c + 1][0] < open[c][0]) c++;
        if (open[c][0] >= last[0]) break;
        open[i] = open[c];
        i = c;
      }
      open[i] = last;
    }
    return top;
  };
  const ti = to % n, tj = (to / n) | 0;
  best[from] = 0;
  push(0, from);
  while (open.length) {
    const k = pop();
    if (k === to) break;
    const i = k % n, j = (k / n) | 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const x = i + di, y = j + dj;
        if ((!di && !dj) || x < 0 || y < 0 || x >= n || y >= n) continue;
        const q = y * n + x, g = best[k] + (di && dj ? Math.SQRT2 : 1) * cost[q];
        if (g >= best[q]) continue;
        best[q] = g;
        came[q] = k;
        push(g + Math.hypot(x - ti, y - tj) * 0.8, q);
      }
    }
  }
  const path = [to];
  while (path[0] !== from && came[path[0]] >= 0) path.unshift(came[path[0]]);
  return path;
}

/** Rounds a way off into a flowing line. */
function flow(l: Layout, path: XY[]): XY[] {
  let pts = path;
  for (let pass = 0; pass < 24; pass++) pts = pts.map((p, i): XY => (i && i < pts.length - 1 ? [(pts[i - 1][0] + p[0] * 2 + pts[i + 1][0]) / 4, (pts[i - 1][1] + p[1] * 2 + pts[i + 1][1]) / 4] : p));
  // A slow sway that depends on the place alone, so that two roads along the same way stay on top of each other.
  const h = l.size / 2 - 200;
  pts = pts.map(([x, y], i): XY => {
    const ease = Math.min(1, Math.min(i, pts.length - 1 - i) / 8);
    return [Math.max(-h, Math.min(h, x + (noise(x / 1700, y / 1700, 11) - 0.5) * 700 * ease)), Math.max(-h, Math.min(h, y + (noise(x / 1700, y / 1700, 12) - 0.5) * 700 * ease))];
  });
  return pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1);
}

/** The roads: a network that joins every base and capture point, and a second way out of the dead ends. */
export function roadsOf(l: Layout): Road[] {
  if (l.imported) return l.show.roads ? l.imported.roads : [];
  const pts = l.points;
  if (pts.length < 2 || !l.show.roads) return [];
  const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const joined = [pts[0]], pairs: [Point, Point][] = [];
  while (joined.length < pts.length) {
    let best: [Point, Point] | null = null;
    for (const a of joined) for (const b of pts) if (!joined.includes(b) && (!best || far(a, b) < far(...best))) best = [a, b];
    pairs.push(best!);
    joined.push(best![1]);
  }
  const has = (a: Point, b: Point) => pairs.some(([p, q]) => (p === a && q === b) || (p === b && q === a));
  for (const p of pts) {
    if (p.kind !== 'capture' || pairs.filter(([a, b]) => a === p || b === p).length > 1) continue;
    const other = pts.filter((q) => q !== p && !has(p, q) && q.kind === 'capture').sort((a, b) => far(p, a) - far(p, b))[0];
    if (other) pairs.push([p, other]);
  }
  const n = across(l), cost = roadCosts(l), worn = new Uint8Array(n * n);
  return pairs.map(([a, b]) => {
    const [p, q] = a.id < b.id ? [a, b] : [b, a], key = `${p.id}-${q.id}`, set = l.roads[key] ?? {};
    const stops: XY[] = [[p.x, p.y], ...(set.via ? [set.via] : []), [q.x, q.y]];
    const cells: number[] = [];
    let avoid = cost;
    for (let i = 1; i < stops.length; i++) {
      const leg = route(n, avoid, cellIndex(l, ...stops[i - 1]), cellIndex(l, ...stops[i]));
      cells.push(...leg.slice(i > 1 ? 1 : 0));
      // (A road led aside comes back another way, not along itself.)
      if (i < stops.length - 1) { avoid = cost.slice(); for (const k of leg) for (const q of [k, ...beside(n, k)]) avoid[q] = cost[q] * 4; }
    }
    // A way that is there already is taken again, so that the roads branch off each other.
    if (set.kind !== 'none') for (const k of cells) if (!worn[k]) { worn[k] = 1; cost[k] *= 0.35; }
    const path = cells.map((k) => cellCentre(l, k % n, (k / n) | 0));
    path[0] = stops[0];
    path[path.length - 1] = stops[stops.length - 1];
    return { key, kind: set.kind ?? 'road', width: set.width ?? ROAD_WIDTH, pts: flow(l, path.length > 1 ? path : stops) };
  });
}

/** Changes what was chosen for a stretch of road. */
export const setRoad = (l: Layout, key: string, patch: RoadSet): void => { l.roads[key] = { ...l.roads[key], ...patch }; };

/** The circle kept clear round each point. */
export const CLEAR = { spawn: 700, capture: 420 };
/** How far a capture point's zone reaches: what is held with it stands inside. */
export const ZONE = 1150;

// --- Surprise me ---------------------------------------------------------------------------------------------------

export interface SurpriseOptions { seed: number; points: number }

function pickFrom<T>(list: [T, number][], r: number): T {
  let at = r * list.reduce((s, [, w]) => s + w, 0);
  for (const [v, w] of list) if ((at -= w) < 0) return v;
  return list[0][0];
}

/** A whole layout at once: areas that fit together over the sheet, then bases, points and roads. Pinned areas stay. */
export function surprise(size: number, o: SurpriseOptions, keep?: Layout): Layout {
  const r = (...k: number[]) => hash(o.seed, ...k);
  const l = emptyLayout(size, o.points), n = across(l), third = size / 3;
  const fills: [Exclude<Fill, 'none'>, number][] = [['houses', 22], ['blocks', 13], ['sheds', 11], ['ruins', 14], ['woods', 14], ['fields', 12], ['open', 8], ['water', 6]];
  const seeds: { x: number; y: number; id: number }[] = [];
  const used = new Map<Fill, number>();
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const x = (i - 1) * third + (r(7, i, j) - 0.5) * third * 0.7, y = (j - 1) * third + (r(8, i, j) - 0.5) * third * 0.7;
      let fill = pickFrom(fills, r(10, i, j));
      // Often a square in the middle; water only once, and no filling more than three times.
      if (i === 1 && j === 1 && r(16) < 0.5) fill = 'square';
      if ((used.get(fill) ?? 0) >= (fill === 'water' ? 1 : 3)) fill = pickFrom(fills.slice(0, 4), r(15, i, j));
      used.set(fill, (used.get(fill) ?? 0) + 1);
      const a = newArea(l, fill, x, y, Math.floor(r(13, i, j) * 1e5));
      a.angle = (Math.floor(r(12, i, j) * 7) - 3) * (Math.PI / 12);
      if (a.arrange === 'loose' && (fill === 'houses' || fill === 'ruins') && r(14, i, j) < 0.25) a.arrange = 'ring';
      if ((fill === 'houses' || fill === 'blocks' || fill === 'sheds') && r(17, i, j) < 0.25) a.edge = 'wall';
      if (fill === 'ruins' && r(18, i, j) < 0.5) a.edge = 'barricade';
      if (a.edge !== 'none') a.enclose = ENCLOSED;
      else if ((fill === 'houses' || fill === 'blocks') && r(19, i, j) < 0.2) a.enclose = 0.45;
      seeds.push({ x, y, id: a.id });
    }
  }
  // Each cell goes to the nearest seed, with the ground pulled about so that the borders wander.
  for (let k = 0; k < n * n; k++) {
    const [x, y] = cellCentre(l, k % n, (k / n) | 0);
    const u = x + (noise(x / 1500, y / 1500, o.seed + 1) - 0.5) * 2400, v = y + (noise(x / 1500, y / 1500, o.seed + 2) - 0.5) * 2400;
    l.cells[k] = seeds.reduce((a, b) => (Math.hypot(a.x - u, a.y - v) <= Math.hypot(b.x - u, b.y - v) ? a : b)).id;
  }
  // Pinned areas are kept just as they were.
  if (keep?.size === size) {
    for (const old of keep.areas.filter((a) => a.id && a.pinned)) {
      const id = l.areas.reduce((m, q) => Math.max(m, q.id), 0) + 1;
      l.areas.push({ ...old, id });
      keep.cells.forEach((c, k) => { if (c === old.id) l.cells[k] = id; });
    }
  }
  if (keep) l.show = { ...keep.show };
  tidy(l);
  placePoints(l);
  return l;
}
