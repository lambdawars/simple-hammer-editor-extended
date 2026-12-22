/**
 * Brings a place in from OpenStreetMap: an .osm file (File > Export on openstreetmap.org) holds the outline of every
 * building, the road centrelines, fences and walls, and the land itself: water and coastline, woods, parks, farmland,
 * plazas, piers, single trees. Nothing is guessed from a picture.
 *
 *  - Buildings become rectangles that fit their outline (a building that is not a rectangle becomes two or three that
 *    follow it); parts and overlaps are weeded out, and what is not worth walking into is left off.
 *  - A place with more buildings than a map can hold is cut down to the middle of it, at the size it really was.
 *  - Water, woods, fields, plazas and the rest are painted as the layout's own areas, so every tool works on them.
 * Map data © OpenStreetMap contributors (ODbL).
 */
import { CELL, across, cellsInside, emptyLayout, hash, lineDistance, newArea, placePoints, type Fill, type Imported, type Layout, type Road, type RoadKind, type XY } from './model.ts';
import { defaultBorder } from './border.ts';

type LL = [number, number];
type Tags = Record<string, string>;
/** What a land cover is painted as (pier: dry ground over water). */
type Cover = 'sheds' | 'fields' | 'woods' | 'square' | 'water' | 'pier';
export interface OsmData {
  bounds: { minlat: number; minlon: number; maxlat: number; maxlon: number };
  buildings: { tags: Tags; part: boolean; rings: LL[][] }[];
  roads: { kind: RoadKind; width: number; pts: LL[] }[];
  walls: { kind: 'fence' | 'wall'; pts: LL[] }[];
  /** Areas of land cover, the outer outlines and the holes in them. */
  cover: { fill: Cover; rings: LL[][]; holes: LL[][] }[];
  piers: { width: number; pts: LL[] }[];
  /** Coastlines: the sea is on the right of the way. */
  coast: LL[][];
  trees: LL[];
  rows: LL[][];
  /** Theme parks, zoos and the like: the fences inside them are queue lines and rails, not boundaries. */
  parks: LL[][];
  /** Areas mapped as fenced: their outline is a fence. */
  fenced: LL[][];
}

/** How wide each kind of road is, in metres. The rest (footpaths, steps, crossings) are not roads for vehicles. */
const WIDTHS: Record<string, [RoadKind, number]> = {
  motorway: ['road', 12], trunk: ['road', 12], primary: ['road', 10], secondary: ['road', 9], tertiary: ['road', 8], unclassified: ['road', 6.5],
  residential: ['road', 7], living_street: ['road', 5.5], service: ['dirt', 4], track: ['dirt', 3.5],
};
const WALLS: Record<string, 'fence' | 'wall'> = { fence: 'fence', hedge: 'fence', wall: 'wall', retaining_wall: 'wall', city_wall: 'wall' };
/** Buildings that are not places to walk into. */
const NOT_ENTERABLE = new Set(['roof', 'kiosk', 'carport', 'canopy', 'greenhouse', 'toilets', 'transformer_tower', 'bunker', 'ruins', 'construction', 'static_caravan']);
const SHEDS = new Set(['industrial', 'warehouse', 'garage', 'garages', 'hangar', 'barn', 'farm_auxiliary', 'storage_tank', 'service', 'depot', 'factory', 'manufacture', 'shed', 'stable', 'cowshed', 'sty', 'silo']);
const COMPOUNDS = new Set(['retail', 'commercial', 'office', 'supermarket', 'school', 'university', 'college', 'hospital', 'civic', 'public', 'government', 'hotel', 'church', 'cathedral', 'stadium', 'train_station', 'transportation', 'kindergarten', 'dormitory']);

const attrs = (src: string): Tags => {
  const out: Tags = {};
  for (const m of src.matchAll(/([\w:]+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
};

/** What a way or relation with these tags covers, if it is land cover. */
function coverOf(t: Tags): Cover | null {
  if (t.natural === 'water' || t.natural === 'bay' || t.waterway === 'riverbank' || t.waterway === 'dock' || t.landuse === 'basin' || t.landuse === 'reservoir' || t.leisure === 'swimming_pool') return 'water';
  if (t.natural === 'wood' || t.landuse === 'forest') return 'woods';
  if (t.landuse === 'farmland' || t.landuse === 'orchard' || t.landuse === 'vineyard' || t.landuse === 'farmyard') return 'fields';
  if (t.landuse === 'industrial' || t.landuse === 'railway' || t.landuse === 'quarry' || t.landuse === 'construction' || t.landuse === 'garages') return 'sheds';
  if (t.man_made === 'pier') return 'pier';
  if (t.place === 'square' || t.amenity === 'parking' || ((t.highway === 'pedestrian' || t.highway === 'footway') && t.area === 'yes')) return 'square';
  return null;
}

/** Joins the ways of a multipolygon end to end into closed rings. */
function assemble(parts: string[][]): string[][] {
  const pool = parts.filter((p) => p.length > 1).map((p) => [...p]), rings: string[][] = [];
  while (pool.length) {
    let ring = pool.pop()!;
    for (let guard = 0; guard < 400 && ring[0] !== ring[ring.length - 1]; guard++) {
      const end = ring[ring.length - 1], i = pool.findIndex((p) => p[0] === end || p[p.length - 1] === end);
      if (i < 0) break;
      const next = pool.splice(i, 1)[0];
      ring = ring.concat(next[0] === end ? next.slice(1) : next.reverse().slice(1));
    }
    if (ring.length > 3 && ring[0] === ring[ring.length - 1]) rings.push(ring.slice(0, -1));
  }
  return rings;
}

/** Reads the nodes, ways and multipolygon relations of an .osm file. */
export function parseOsm(xml: string): OsmData {
  const nodes = new Map<string, LL>(), ways = new Map<string, { refs: string[]; tags: Tags }>();
  const rels: { tags: Tags; members: { type: string; ref: string; role: string }[] }[] = [];
  const data: OsmData = { bounds: { minlat: 90, minlon: 180, maxlat: -90, maxlon: -180 }, buildings: [], roads: [], walls: [], cover: [], piers: [], coast: [], trees: [], rows: [], parks: [], fenced: [] };
  let node: { ll: LL; tags: Tags } | null = null, way: { id: string; refs: string[]; tags: Tags } | null = null, rel: (typeof rels)[number] | null = null, hadBounds = false;
  for (const m of xml.matchAll(/<(\/?)(bounds|node|way|relation|nd|tag|member)\b([^>]*?)(\/?)>/g)) {
    const [, close, name, rest, self] = m;
    if (close) {
      if (name === 'node' && node) { if (node.tags.natural === 'tree') data.trees.push(node.ll); node = null; }
      else if (name === 'way' && way) { ways.set(way.id, way); way = null; }
      else if (name === 'relation' && rel) { rels.push(rel); rel = null; }
      continue;
    }
    const a = attrs(rest);
    if (name === 'bounds') { data.bounds = { minlat: +a.minlat, minlon: +a.minlon, maxlat: +a.maxlat, maxlon: +a.maxlon }; hadBounds = true; }
    else if (name === 'node') { const ll: LL = [+a.lat, +a.lon]; nodes.set(a.id, ll); node = self ? null : { ll, tags: {} }; }
    else if (name === 'way') { way = { id: a.id, refs: [], tags: {} }; if (self) { ways.set(a.id, way); way = null; } }
    else if (name === 'relation') { rel = { tags: {}, members: [] }; if (self) rel = null; }
    else if (name === 'nd' && way) way.refs.push(a.ref);
    else if (name === 'tag') { const t = way?.tags ?? rel?.tags ?? node?.tags; if (t) t[a.k] = a.v; }
    else if (name === 'member' && rel) rel.members.push({ type: a.type, ref: a.ref, role: a.role });
  }
  if (!hadBounds) {
    for (const [lat, lon] of nodes.values()) {
      data.bounds.minlat = Math.min(data.bounds.minlat, lat); data.bounds.maxlat = Math.max(data.bounds.maxlat, lat);
      data.bounds.minlon = Math.min(data.bounds.minlon, lon); data.bounds.maxlon = Math.max(data.bounds.maxlon, lon);
    }
  }
  const ll = (refs: string[]): LL[] => refs.map((r) => nodes.get(r)).filter((p): p is LL => !!p);

  /** One feature: what it is, from its tags, with its outline(s) and (for a way) its line. */
  const classify = (t: Tags, rings: LL[][], holes: LL[][], line: LL[] | null): void => {
    if (rings.length && !t.building && !t.barrier) {
      if (t.tourism === 'theme_park' || t.tourism === 'zoo' || t.leisure === 'water_park' || t.tourism === 'attraction') data.parks.push(...rings);
      if (t.fence === 'yes' || t.fenced === 'yes' || t.fence_type || t.amenity === 'prison') data.fenced.push(...rings);
    }
    if (t.building && t.building !== 'no' && rings.length) { data.buildings.push({ tags: t, part: false, rings }); return; }
    if (t['building:part'] && !t.building && rings.length) { data.buildings.push({ tags: t, part: true, rings }); return; }
    if (t.natural === 'coastline' && line && line.length > 1) { data.coast.push(line); return; }
    if (t.natural === 'tree_row' && line && line.length > 1) { data.rows.push(line); return; }
    const fill = coverOf(t);
    if (fill && rings.length && (t.area === 'yes' || fill !== 'pier' || rings.length)) { data.cover.push({ fill, rings, holes }); return; }
    if (fill === 'pier' && line && line.length > 1) { data.piers.push({ width: Math.max(3, +(t.width ?? 5) || 5), pts: line }); return; }
    if (t.highway && WIDTHS[t.highway] && t.area !== 'yes' && line) { data.roads.push({ kind: WIDTHS[t.highway][0], width: WIDTHS[t.highway][1], pts: line }); return; }
    if (t.barrier && WALLS[t.barrier] && line) data.walls.push({ kind: WALLS[t.barrier], pts: line });
  };
  for (const w of ways.values()) {
    if (!Object.keys(w.tags).length || w.refs.length < 2) continue;
    const line = ll(w.refs), closed = w.refs.length > 3 && w.refs[0] === w.refs[w.refs.length - 1];
    // (A way round a roundabout is a road, not an area.)
    const area = closed && !(w.tags.highway && w.tags.area !== 'yes') && !w.tags.barrier;
    classify(w.tags, area ? [line.slice(0, -1)] : [], [], line);
  }
  for (const r of rels) {
    if (r.tags.type !== 'multipolygon') continue;
    const side = (role: string) => assemble(r.members.filter((m) => m.type === 'way' && m.role === role).map((m) => ways.get(m.ref)?.refs ?? [])).map(ll);
    const outer = side('outer').concat(side('')), inner = side('inner');
    if (outer.length) classify(r.tags, outer, inner, null);
  }
  return data;
}

interface Rect { x: number; y: number; w: number; d: number; angle: number }

/** A rectangle with its long side along the angle, which is within a half turn. */
function normal(b: Rect): Rect {
  if (b.d > b.w) { [b.w, b.d] = [b.d, b.w]; b.angle += Math.PI / 2; }
  b.angle = ((((b.angle + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI) - Math.PI / 2;
  return b;
}

/** The smallest rectangle round a shape that is turned to lie along one of its own edges: its middle, size and angle. */
export function fitRect(pts: XY[]): Rect {
  let best: Rect | null = null, area = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length], turn = Math.atan2(by - ay, bx - ax), c = Math.cos(turn), s = Math.sin(turn);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of pts) {
      const u = x * c + y * s, v = -x * s + y * c;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const w = u1 - u0, d = v1 - v0;
    if (w * d >= area) continue;
    area = w * d;
    const mu = (u0 + u1) / 2, mv = (v0 + v1) / 2;
    best = { x: mu * c - mv * s, y: mu * s + mv * c, w, d, angle: turn };
  }
  return normal(best ?? { x: 0, y: 0, w: 1, d: 1, angle: 0 });
}

const polyArea = (r: XY[]): number => {
  let s = 0;
  for (let i = 0; i < r.length; i++) { const j = (i + 1) % r.length; s += r[i][0] * r[j][1] - r[j][0] * r[i][1]; }
  return Math.abs(s) / 2;
};
const inRing = (r: XY[], x: number, y: number): boolean => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
  return inside;
};

/** The biggest rectangle of set cells in a grid (rows of widths `w`). */
function largestRect(grid: Uint8Array, w: number, h: number): { r0: number; c0: number; r1: number; c1: number; area: number } | null {
  const up = new Int32Array(w);
  let best: { r0: number; c0: number; r1: number; c1: number; area: number } | null = null;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) up[c] = grid[r * w + c] ? up[c] + 1 : 0;
    const stack: number[] = [];
    for (let c = 0; c <= w; c++) {
      const cur = c === w ? 0 : up[c];
      while (stack.length && up[stack[stack.length - 1]] >= cur) {
        const height = up[stack.pop()!], left = stack.length ? stack[stack.length - 1] + 1 : 0, area = height * (c - left);
        if (height && (!best || area > best.area)) best = { r0: r - height + 1, c0: left, r1: r, c1: c - 1, area };
      }
      stack.push(c);
    }
  }
  return best;
}

/**
 * The rectangles that stand for an outline: one when it is nearly a rectangle, else the biggest rectangles that fit
 * inside it, laid along its longest side, until most of it is covered.
 */
export function rectsOf(ring: XY[]): Rect[] {
  const area = polyArea(ring), fit = fitRect(ring);
  if (ring.length <= 5 || area >= 0.8 * fit.w * fit.d) return [fit];
  let longest = 0, theta = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length], len = Math.hypot(bx - ax, by - ay);
    if (len > longest) { longest = len; theta = Math.atan2(by - ay, bx - ax); }
  }
  const c = Math.cos(theta), s = Math.sin(theta), turned = ring.map(([x, y]): XY => [x * c + y * s, -x * s + y * c]);
  const us = turned.map((p) => p[0]), vs = turned.map((p) => p[1]), u0 = Math.min(...us), v0 = Math.min(...vs);
  const step = Math.max(0.75, Math.max(Math.max(...us) - u0, Math.max(...vs) - v0) / 90);
  const gw = Math.ceil((Math.max(...us) - u0) / step), gh = Math.ceil((Math.max(...vs) - v0) / step), grid = new Uint8Array(gw * gh);
  for (let r = 0; r < gh; r++) for (let q = 0; q < gw; q++) grid[r * gw + q] = inRing(turned, u0 + (q + 0.5) * step, v0 + (r + 0.5) * step) ? 1 : 0;
  const out: Rect[] = [];
  for (let n = 0; n < 5; n++) {
    const r = largestRect(grid, gw, gh);
    if (!r || r.area * step * step < Math.max(14, 0.1 * area)) break;
    const ua = u0 + r.c0 * step, ub = u0 + (r.c1 + 1) * step, va = v0 + r.r0 * step, vb = v0 + (r.r1 + 1) * step, mu = (ua + ub) / 2, mv = (va + vb) / 2;
    out.push(normal({ x: mu * c - mv * s, y: mu * s + mv * c, w: ub - ua, d: vb - va, angle: theta }));
    for (let a = r.r0; a <= r.r1; a++) for (let b = r.c0; b <= r.c1; b++) grid[a * gw + b] = 0;
  }
  return out.length ? out : [fit];
}

const inRect = (b: Rect, x: number, y: number): boolean => {
  const c = Math.cos(b.angle), s = Math.sin(b.angle), u = (x - b.x) * c + (y - b.y) * s, v = -(x - b.x) * s + (y - b.y) * c;
  return Math.abs(u) <= b.w / 2 && Math.abs(v) <= b.d / 2;
};
/** How much of `a` lies inside `b`, 0 to 1. */
function covered(a: Rect, b: Rect): number {
  if (Math.hypot(a.x - b.x, a.y - b.y) > (a.w + a.d + b.w + b.d) / 2) return 0;
  const c = Math.cos(a.angle), s = Math.sin(a.angle);
  let hit = 0;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    const u = ((i + 0.5) / 6 - 0.5) * a.w, v = ((j + 0.5) / 6 - 0.5) * a.d;
    if (inRect(b, a.x + u * c - v * s, a.y + u * s + v * c)) hit++;
  }
  return hit / 36;
}

/** Whether two rectangles cross each other, each taken a little smaller (`slack`, metres) so that walls that meet do not count. */
function crosses(a: Rect, b: Rect, slack = 0.5): boolean {
  const axes = [a.angle, a.angle + Math.PI / 2, b.angle, b.angle + Math.PI / 2];
  const span = (r: Rect, ax: number): [number, number] => {
    const ux = Math.cos(ax), uy = Math.sin(ax), c = r.x * ux + r.y * uy;
    const cr = Math.cos(r.angle), sr = Math.sin(r.angle), hw = Math.max(0, r.w / 2 - slack), hd = Math.max(0, r.d / 2 - slack);
    const reach = hw * Math.abs(cr * ux + sr * uy) + hd * Math.abs(-sr * ux + cr * uy);
    return [c - reach, c + reach];
  };
  return axes.every((ax) => { const p = span(a, ax), q = span(b, ax); return p[0] < q[1] && q[0] < p[1]; });
}

/** The parts of a line that lie inside a square of half-width `half`. */
function clipLine(pts: XY[], half: number, halfY = half): XY[][] {
  const out: XY[][] = [];
  let run: XY[] = [];
  const flush = () => { if (run.length > 1) out.push(run); run = []; };
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1;
    for (const [p, q] of [[-dx, ax + half], [dx, half - ax], [-dy, ay + halfY], [dy, halfY - ay]] as [number, number][]) {
      if (p === 0) { if (q < 0) t1 = -1; continue; }
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    }
    if (t0 > t1) { flush(); continue; }
    const from: XY = [ax + dx * t0, ay + dy * t0], to: XY = [ax + dx * t1, ay + dy * t1];
    if (t0 > 0 && run.length) flush();
    if (!run.length) run.push(from);
    run.push(to);
    if (t1 < 1) flush();
  }
  flush();
  return out;
}

/** The parts of a line that lie within `radius` of the middle (the line is followed every 4 m). */
function clipDisc(pts: XY[], radius: number): XY[][] {
  const out: XY[][] = [];
  let run: XY[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
    for (let s = i === 1 ? 0 : 1; s <= steps; s++) {
      const p: XY = [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps];
      if (Math.hypot(p[0], p[1]) <= radius) run.push(p);
      else if (run.length) { out.push(run); run = []; }
    }
  }
  if (run.length) out.push(run);
  return out.filter((r) => r.length > 1);
}

/** The outline that holds all the points (Andrew's monotone chain), counter-clockwise. */
function convexHull(points: XY[]): XY[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const build = (list: XY[]): XY[] => {
    const out: XY[] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...build(p), ...build(p.reverse())];
}

/** How far a place is outside a convex outline (0 inside it). */
function distanceToHull(hull: XY[], x: number, y: number): number {
  let inside = true, best = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const [ax, ay] = hull[i], [bx, by] = hull[(i + 1) % hull.length], dx = bx - ax, dy = by - ay;
    if (dx * (y - ay) - dy * (x - ax) < 0) inside = false;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - (ax + dx * t), y - (ay + dy * t)));
  }
  return inside ? 0 : best;
}

/** What is brought in, and how much (see the import panel). */
export interface OsmOptions {
  /** Fences and walls: none, only those that make sense (long ones, loops, those by buildings and roads), or all of them. */
  fences?: 'none' | 'long' | 'all';
  /** The most buildings that are kept (the middle of the place is kept first). */
  cap?: number;
  /** Only what lies within this many metres of the middle (none: as much as the cap allows). */
  crop?: number;
}

/** A line with its small bends taken out (Douglas and Peucker), for a closed outline given without its first point repeated. */
function simplify(ring: XY[], tol: number): XY[] {
  const sub = (pts: XY[]): XY[] => {
    if (pts.length < 3) return pts;
    const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1], dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    let far = 0, at = 0;
    for (let i = 1; i < pts.length - 1; i++) { const d = Math.abs(dx * (pts[i][1] - ay) - dy * (pts[i][0] - ax)) / len; if (d > far) { far = d; at = i; } }
    return far <= tol ? [pts[0], pts[pts.length - 1]] : [...sub(pts.slice(0, at + 1)).slice(0, -1), ...sub(pts.slice(at))];
  };
  // (Split at the points furthest apart, so that the outline's own start is not a fixed corner.)
  let i0 = 0, i1 = 0, best = 0;
  for (let i = 0; i < ring.length; i += Math.max(1, ring.length >> 5)) for (let j = i + 1; j < ring.length; j += Math.max(1, ring.length >> 5)) { const d = Math.hypot(ring[i][0] - ring[j][0], ring[i][1] - ring[j][1]); if (d > best) { best = d; i0 = i; i1 = j; } }
  const a = ring.slice(i0, i1 + 1), b = [...ring.slice(i1), ...ring.slice(0, i0 + 1)];
  return [...sub(a).slice(0, -1), ...sub(b).slice(0, -1)];
}

/** Ways of the same kind that meet end to end (they share a node) are joined into single lines. */
function chain(ways: { kind: 'fence' | 'wall'; pts: LL[] }[]): { kind: 'fence' | 'wall'; pts: LL[]; closed: boolean }[] {
  const key = (p: LL) => `${p[0]},${p[1]}`;
  const ends = new Map<string, { way: number; end: 0 | 1 }[]>();
  ways.forEach((w, i) => { if (w.pts.length < 2) return; for (const end of [0, 1] as const) { const k = key(end ? w.pts[w.pts.length - 1] : w.pts[0]); (ends.get(k) ?? ends.set(k, []).get(k)!).push({ way: i, end }); } });
  const used = new Set<number>(), out: { kind: 'fence' | 'wall'; pts: LL[]; closed: boolean }[] = [];
  /** Adds on, at one end of the line, every way that carries on from it. */
  const extend = (pts: LL[], kind: string, atEnd: boolean): void => {
    for (;;) {
      const tip = atEnd ? pts[pts.length - 1] : pts[0];
      const next = (ends.get(key(tip)) ?? []).find((e) => !used.has(e.way) && ways[e.way].kind === kind);
      if (!next) return;
      used.add(next.way);
      let add = ways[next.way].pts;
      // (Turned round when it meets the tip with its other end.)
      if (atEnd ? next.end === 1 : next.end === 0) add = [...add].reverse();
      if (atEnd) pts.push(...add.slice(1)); else pts.unshift(...add.slice(0, -1));
      if (key(pts[0]) === key(pts[pts.length - 1])) return;
    }
  };
  ways.forEach((w, i) => {
    if (used.has(i) || w.pts.length < 2) return;
    used.add(i);
    const pts = [...w.pts];
    if (key(pts[0]) !== key(pts[pts.length - 1])) { extend(pts, w.kind, true); if (key(pts[0]) !== key(pts[pts.length - 1])) extend(pts, w.kind, false); }
    const closed = pts.length > 3 && key(pts[0]) === key(pts[pts.length - 1]);
    out.push({ kind: w.kind, pts: closed ? pts.slice(0, -1) : pts, closed });
  });
  return out;
}

/** Units to the metre in the game (1024 U = 20 M on the sheet). */
export const UNITS_PER_METRE = 51.2;
const SIZES = [8192, 12288, 16384];
/** How many buildings a map holds: the compiler takes 8192 brushes in all, and a building is some fifty. */
export const BUILDING_BUDGET = 130;
const TREE_BUDGET = 400;

/** What each cell of the sheet is painted as. */
const CODE: Record<Cover, number> = { sheds: 1, fields: 2, woods: 3, square: 4, water: 5, pier: 6 };
const WATER = CODE.water, PIER = CODE.pier;
const ORDER: Cover[] = ['sheds', 'fields', 'woods', 'square', 'water'];
const FILL_OF: Record<number, Exclude<Fill, 'none'>> = { 0: 'open', 1: 'sheds', 2: 'fields', 3: 'woods', 4: 'square', 5: 'water', 6: 'square' };

/**
 * A layout made of a place. The sheet is the smallest of the usual sizes that holds it at close to its real size (else
 * the biggest, with the place made smaller). A place with more buildings than a map holds is cut to the middle of it.
 * Land cover is painted as areas, buildings and roads stand as they were, and bases and capture points are put on it
 * as on any sketch.
 */
export function layoutFromOsm(data: OsmData, from: Layout, source = 'OpenStreetMap', opts: OsmOptions = {}): Layout {
  const cap = opts.cap ?? BUILDING_BUDGET, fences = opts.fences ?? 'long';
  const { minlat, minlon, maxlat, maxlon } = data.bounds;
  const lat0 = (minlat + maxlat) / 2, lon0 = (minlon + maxlon) / 2;
  const mLat = 110574, mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const m = ([lat, lon]: LL): XY => [(lon - lon0) * mLon, (lat - lat0) * mLat];

  const hx = ((maxlon - minlon) * mLon) / 2, hy = ((maxlat - minlat) * mLat) / 2;
  // --- Buildings, in metres: rectangles, weeded --------------------------------------------------------------------
  type Cand = Rect & { look: 'house' | 'shed' | 'compound'; part: boolean; size: number };
  const cands: Cand[] = [], courtyards: XY[][] = [];
  for (const b of data.buildings) {
    const kind = b.tags.building ?? '';
    if (NOT_ENTERABLE.has(kind) || b.tags.attraction || b.tags.tourism === 'attraction' || b.tags.man_made) continue;
    for (const ring of b.rings) {
      const pts = ring.map(m);
      if (pts.length < 3) continue;
      const area = polyArea(pts);
      let parts = rectsOf(pts);
      // A big building that is far from a rectangle (a hotel, a stadium, a ride building) is a courtyard: its outline is a wall and
      // one building stands in it, rather than several rectangles that cut each other up.
      if (parts.length > 1 && area > 2500 && area < 0.7 * fitRect(pts).w * fitRect(pts).d) {
        courtyards.push(simplify(pts, 2));
        parts = [{ ...parts[0], w: parts[0].w * 0.55, d: parts[0].d * 0.55 }];
      }
      for (const r of parts) {
        if (Math.min(r.w, r.d) < 3 || r.w * r.d < 14 || Math.abs(r.x) > hx || Math.abs(r.y) > hy) continue;
        cands.push({ ...r, part: b.part, size: r.w * r.d, look: SHEDS.has(kind) ? 'shed' : COMPOUNDS.has(kind) || area > 1500 ? 'compound' : 'house' });
      }
    }
  }
  // (Outlines before parts, the bigger first; whatever mostly lies over something kept is left out.)
  cands.sort((a, b) => Number(a.part) - Number(b.part) || b.size - a.size);
  const kept: Cand[] = [];
  for (const c of cands) if (!kept.some((k) => covered(c, k) > 0.3 || crosses(c, k))) kept.push(c);
  const found = kept.length;
  // Only what lies within the crop, then too many for a map: the middle of the place, at the size it was.
  let rects = kept, crop = opts.crop && opts.crop > 0 ? opts.crop : Infinity;
  if (crop < Infinity) rects = rects.filter((r) => Math.hypot(r.x, r.y) <= crop);
  if (rects.length > cap) {
    rects = [...rects].sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)).slice(0, cap);
    crop = Math.min(crop, Math.max(...rects.map((r) => Math.hypot(r.x, r.y) + Math.hypot(r.w, r.d) / 2)) + 12);
  }

  // --- Roads, walls and trees, in metres, within the crop ---------------------------------------------------------
  // (What was exported runs on past its box where a road or a building touches it: only what is inside the box is kept.)
  const clipM = (pts: XY[]): XY[][] => clipLine(pts, hx, hy).flatMap((q) => (crop < Infinity ? clipDisc(q, crop * 1.1) : [q]));
  const lines = <T extends { pts: LL[] }>(list: T[]): (Omit<T, 'pts'> & { pts: XY[] })[] => list.flatMap((l) => clipM(l.pts.map(m)).map((p) => ({ ...l, pts: p })));
  const roadsM = lines(data.roads);
  // Fences and walls: ways that meet end to end are one line; a line is kept when it makes sense (a loop, a long run, or one that
  // belongs to a building or a road), the fences inside theme parks (queue rails) are not, and there is a limit to how many.
  const wallsM: { kind: 'fence' | 'wall'; pts: XY[] }[] = [];
  if (fences !== 'none') {
    const chains = chain(data.walls).map((c) => ({ kind: c.kind, pts: c.pts.map(m), closed: c.closed }));
    for (const ring of data.fenced) chains.push({ kind: 'fence', pts: [...ring.map(m)], closed: true });
    for (const ring of courtyards) chains.push({ kind: 'wall', pts: ring, closed: true });
    const parkRings = data.parks.map((r) => r.map(m));
    const lengthOf = (pts: XY[]) => pts.reduce((t, p, i) => t + (i ? Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
    const near = (pts: XY[]) => pts.some(([x, y]) => rects.some((r) => Math.hypot(r.x - x, r.y - y) < (r.w + r.d) / 2 + 6 && inRect({ ...r, w: r.w + 10, d: r.d + 10 }, x, y)) || roadsM.some((r) => lineDistance(r.pts, x, y) < r.width / 2 + 6));
    const scored: { kind: 'fence' | 'wall'; pts: XY[]; len: number }[] = [];
    for (const c of chains) {
      const pieces = (c.closed ? [c.pts.concat([c.pts[0]])] : [c.pts]).flatMap((q) => clipM(q));
      for (const piece of pieces) {
        const len = lengthOf(piece), closed = c.closed && piece.length === c.pts.length + 1;
        if (len < 2) continue;
        if (fences === 'long') {
          const mid = piece[piece.length >> 1];
          if (parkRings.some((r) => inRing(r, mid[0], mid[1]))) continue;
          if (!(closed ? len >= 12 : len >= 25 || (len >= 8 && near(piece)))) continue;
        }
        scored.push({ kind: c.kind, pts: piece, len });
      }
    }
    // (The longest first, up to a length in metres.)
    let budget = fences === 'all' ? 4000 : 1200;
    for (const c of scored.sort((a, b) => b.len - a.len)) { if (budget <= 0) break; wallsM.push(c); budget -= c.len; }
  }
  const treesM: XY[] = data.trees.map(m).filter((p) => Math.abs(p[0]) <= hx && Math.abs(p[1]) <= hy && Math.hypot(p[0], p[1]) <= (crop < Infinity ? crop * 1.1 : 1e9));
  for (const row of data.rows) for (const run of crop < Infinity ? clipDisc(row.map(m), crop * 1.1) : [row.map(m)]) {
    for (let i = 1; i < run.length; i++) {
      const len = Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]), n = Math.max(1, Math.round(len / 8));
      for (let k = 0; k < n; k++) treesM.push([run[i - 1][0] + ((run[i][0] - run[i - 1][0]) * k) / n, run[i - 1][1] + ((run[i][1] - run[i - 1][1]) * k) / n]);
    }
  }

  // --- How big the sheet is, and how much of the place goes on it ---------------------------------------------------
  const corners = (b: Rect): XY[] => {
    const c = Math.cos(b.angle), s = Math.sin(b.angle);
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([u, v]): XY => [b.x + ((u * b.w) / 2) * c - ((v * b.d) / 2) * s, b.y + ((u * b.w) / 2) * s + ((v * b.d) / 2) * c]);
  };
  const reach = [...rects.flatMap(corners), ...roadsM.flatMap((r) => r.pts)];
  const far = Math.max(1, ...reach.map(([x, y]) => Math.hypot(x, y)));
  // The minimap is a circle, so the play area lies within the circle that fits the sheet (47% of its width across), with
  // room inside it for the out of bounds rim: the place is scaled to fit that.
  const rimMax = 1600, within = (size: number) => size * 0.47 - rimMax;
  const fit = (size: number) => Math.min(UNITS_PER_METRE, within(size) / far);
  const size = SIZES.find((s) => fit(s) >= UNITS_PER_METRE * 0.75) ?? SIZES[SIZES.length - 1], k = fit(size), half = size / 2 - 48;

  const l = emptyLayout(size, from.flags);
  l.show = { ...from.show };
  if (from.mode) l.mode = from.mode;
  const n = across(l);
  const up = (r: XY[]): XY[] => r.map(([x, y]): XY => [x * k, y * k]);

  // --- The land: what covers each cell of the sheet ------------------------------------------------------------------
  const land = new Uint8Array(n * n);
  const at = (x: number, y: number): number => {
    const i = Math.floor((x + size / 2) / CELL), j = Math.floor((y + size / 2) / CELL);
    return i < 0 || j < 0 || i >= n || j >= n ? -1 : j * n + i;
  };
  const paint = (rings: LL[][], holes: LL[][], code: number) => {
    for (const ring of rings) for (const c of cellsInside(l, up(ring.map(m)))) land[c] = code;
    for (const ring of holes) for (const c of cellsInside(l, up(ring.map(m)))) land[c] = 0;
  };
  const covers = data.cover.filter((c) => c.fill !== 'pier').map((c) => ({ c, area: Math.max(...c.rings.map((r) => polyArea(r.map(m)))) })).filter((c) => c.area > 40);
  for (const fill of ORDER) for (const { c } of covers.filter((x) => x.c.fill === fill).sort((a, b) => b.area - a.area)) paint(c.rings, c.holes, CODE[fill]);
  // The sea: a coastline has water on its right; the sheet's cells are cut by the coastlines and each piece is either.
  if (data.coast.length) {
    const wall = new Uint8Array(n * n);
    const lineCells = (pts: XY[], radius: number, each: (c: number) => void) => {
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i], steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 3)));
        for (let s = 0; s <= steps; s++) {
          const x = ax + ((bx - ax) * s) / steps, y = ay + ((by - ay) * s) / steps;
          for (let dy = -radius; dy <= radius; dy += CELL) for (let dx = -radius; dx <= radius; dx += CELL) { const c = at(x + dx, y + dy); if (c >= 0) each(c); }
        }
      }
    };
    // (A coastline goes on past the edge of what was exported: it is run on in the way it was heading, so that it cuts the sheet.)
    const coast = data.coast.map((c) => {
      const line = up(c.map(m)), reachOn = size * 2, ends = (p: XY, q: XY): XY => { const len = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1; return [p[0] + ((p[0] - q[0]) / len) * reachOn, p[1] + ((p[1] - q[1]) / len) * reachOn]; };
      return [ends(line[0], line[1]), ...line, ends(line[line.length - 1], line[line.length - 2])];
    });
    for (const line of coast) lineCells(line, 0, (c) => { wall[c] = 1; });
    const label = new Int32Array(n * n).fill(-1);
    let pieces = 0;
    for (let s = 0; s < n * n; s++) {
      if (wall[s] || label[s] >= 0) continue;
      const queue = [s];
      label[s] = pieces;
      for (let h = 0; h < queue.length; h++) {
        const c = queue[h], i = c % n, j = (c / n) | 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = i + di, y = j + dj;
          if (x < 0 || y < 0 || x >= n || y >= n || wall[y * n + x] || label[y * n + x] >= 0) continue;
          label[y * n + x] = pieces;
          queue.push(y * n + x);
        }
      }
      pieces++;
    }
    const sea = new Int32Array(pieces), shore = new Int32Array(pieces);
    for (const line of coast) {
      for (let i = 1; i < line.length; i++) {
        const [ax, ay] = line[i - 1], [bx, by] = line[i], len = Math.hypot(bx - ax, by - ay) || 1, steps = Math.max(1, Math.ceil(len / CELL));
        for (let s = 0; s < steps; s++) {
          const x = ax + ((bx - ax) * (s + 0.5)) / steps, y = ay + ((by - ay) * (s + 0.5)) / steps, rx = (by - ay) / len, ry = -(bx - ax) / len;
          const wet = at(x + rx * CELL * 1.6, y + ry * CELL * 1.6), dry = at(x - rx * CELL * 1.6, y - ry * CELL * 1.6);
          if (wet >= 0 && label[wet] >= 0) sea[label[wet]]++;
          if (dry >= 0 && label[dry] >= 0) shore[label[dry]]++;
        }
      }
    }
    for (let c = 0; c < n * n; c++) if (label[c] >= 0 && sea[label[c]] > shore[label[c]]) land[c] = WATER;
    // (The cells the coastline itself runs through are water where water is beside them.)
    for (let c = 0; c < n * n; c++) {
      if (!wall[c]) continue;
      const i = c % n, j = (c / n) | 0;
      if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dj]) => i + di >= 0 && j + dj >= 0 && i + di < n && j + dj < n && land[(j + dj) * n + i + di] === WATER)) land[c] = WATER;
    }
  }
  // Piers and boardwalks are dry ground over the water.
  for (const c of data.cover.filter((x) => x.fill === 'pier')) paint(c.rings, c.holes, PIER);
  for (const p of data.piers) {
    const pts = up(p.pts.map(m)), radius = (p.width * k) / 2 + CELL * 0.3;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], len = Math.hypot(bx - ax, by - ay), steps = Math.max(1, Math.ceil(len / (CELL / 3)));
      for (let s = 0; s <= steps; s++) {
        const x = ax + ((bx - ax) * s) / steps, y = ay + ((by - ay) * s) / steps;
        for (let dy = -radius; dy <= radius; dy += CELL / 2) for (let dx = -radius; dx <= radius; dx += CELL / 2) { if (Math.hypot(dx, dy) > radius) continue; const c = at(x + dx, y + dy); if (c >= 0) land[c] = PIER; }
      }
    }
  }

  // --- What stands there, in units ------------------------------------------------------------------------------------
  const imported: Imported = { note: '', buildings: [], roads: [], walls: [], trees: [] };
  for (const r of rects) {
    // (Too small to build in at this scale is left out, not blown up: that is how buildings come to lie across each other.)
    const x = r.x * k, y = r.y * k, w = r.w * k, d = r.d * k, reachOut = Math.hypot(w, d) / 2;
    if (Math.min(w, d) < 160 || Math.abs(x) + reachOut > half || Math.abs(y) + reachOut > half || land[at(x, y)] === WATER) continue;
    if (imported.buildings.some((o) => crosses({ ...o }, { x, y, w, d, angle: r.angle }, 24))) continue;
    imported.buildings.push({ x, y, w, d, angle: r.angle, look: r.look });
  }
  roadsM.forEach((r, i) => {
    clipLine(up(r.pts), half).forEach((pts, j): void => { imported.roads.push({ key: `osm${i}_${j}`, kind: r.kind, width: Math.max(160, r.width * k), pts } as Road); });
  });
  // (Cut into short pieces, so that a road can run through a wall and a wall does not run through a building or into water.)
  for (const w of wallsM) for (const pts of clipLine(up(w.pts), half)) for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (6 * k)));
    for (let t = 0; t < n; t++) {
      const a0: XY = [ax + ((bx - ax) * t) / n, ay + ((by - ay) * t) / n], b0: XY = [ax + ((bx - ax) * (t + 1)) / n, ay + ((by - ay) * (t + 1)) / n], mid: XY = [(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2];
      if (land[at(mid[0], mid[1])] === WATER || imported.buildings.some((o) => inRect({ ...o, w: o.w + 48, d: o.d + 48 }, mid[0], mid[1])) || imported.roads.some((r) => r.kind === 'road' && lineDistance(r.pts, mid[0], mid[1]) < r.width / 2 + 90)) continue;
      imported.walls.push({ a: a0, b: b0, kind: w.kind });
    }
  }
  for (const [tx, ty] of treesM.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1])).slice(0, TREE_BUDGET)) {
    const x = tx * k, y = ty * k;
    if (Math.abs(x) < half && Math.abs(y) < half && land[at(x, y)] !== WATER) imported.trees!.push([x, y]);
  }
  const real = Math.round((k / UNITS_PER_METRE) * 100);
  imported.note = `${source}: ${imported.buildings.length}${found > imported.buildings.length ? ` of ${found}` : ''} buildings, ${imported.roads.length} roads` +
    `${imported.trees!.length ? `, ${imported.trees!.length} trees` : ''}${imported.walls.length ? `, ${imported.walls.length} fence pieces` : ''}, at ${real}% of real size` +
    `${found > 1500 || data.walls.length > 4000 ? '. A very dense place: crop it to a smaller area for a cleaner map' : ''}`;
  l.imported = imported;

  // --- Areas: the ground, the land cover and the out of bounds woods round it ---------------------------------------
  const pts: XY[] = [];
  for (const b of imported.buildings) pts.push(...corners({ x: b.x, y: b.y, w: b.w, d: b.d, angle: b.angle }));
  for (const r of imported.roads) pts.push(...r.pts);
  // (A pier leads out over the water: the water at its end is part of the place.)
  for (const p of data.piers) pts.push(...up(p.pts.map(m)).filter(([x, y]) => Math.abs(x) < half && Math.abs(y) < half));
  // The play area is one smooth, near convex shape round the place (a rounded hull of what stands there, a little fuller
  // in some directions than in others), inside the circle of the minimap: an RTS camera is held in by it, and must
  // glide along its edge rather than run into dead ends. Out of bounds ground fills the rest of the sheet, all round.
  const hull = convexHull(pts), circle = size * 0.47;
  const centre: XY = [hull.reduce((q, p) => q + p[0], 0) / (hull.length || 1), hull.reduce((q, p) => q + p[1], 0) / (hull.length || 1)];
  const phase = [hash(1, 71) * 6.28, hash(1, 72) * 6.28];
  const rim = (x: number, y: number): number => {
    const t = Math.atan2(y - centre[1], x - centre[0]);
    return 900 + 700 * (0.5 + 0.25 * Math.sin(2 * t + phase[0]) + 0.25 * Math.sin(3 * t + phase[1]));
  };
  const play = new Uint8Array(n * n);
  for (let c = 0; c < n * n; c++) {
    const x = -size / 2 + ((c % n) + 0.5) * CELL, y = -size / 2 + (((c / n) | 0) + 0.5) * CELL;
    play[c] = hull.length >= 3 && Math.hypot(x, y) <= circle && distanceToHull(hull, x, y) <= rim(x, y) ? 1 : 0;
  }
  // The play area's edge, as a line to run a street round: along rays from the middle to where the play area ends, a little inside.
  {
    const inPlay = (x: number, y: number) => { const c = at(x, y); return c >= 0 && play[c] === 1; };
    const ring: XY[] = [];
    for (let i = 0; i < 40; i++) {
      const t = (i / 40) * Math.PI * 2, dx = Math.cos(t), dy = Math.sin(t);
      let r = 0;
      while (r < size && inPlay(centre[0] + dx * (r + 32), centre[1] + dy * (r + 32))) r += 32;
      ring.push([centre[0] + dx * Math.max(300, r - 720), centre[1] + dy * Math.max(300, r - 720)]);
    }
    // (Smoothed twice along the line, so a ray that ran a little short does not make a dent.)
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < ring.length; i++) {
      const p = ring[(i + ring.length - 1) % ring.length], q = ring[i], r = ring[(i + 1) % ring.length];
      ring[i] = [(p[0] + 2 * q[0] + r[0]) / 4, (p[1] + 2 * q[1] + r[1]) / 4];
    }
    imported.outline = ring;
    imported.box = [hx * k, hy * k];
  }
  const area = new Map<number, number>();
  const areaFor = (code: number): number => {
    let id = area.get(code);
    if (id === undefined) {
      const a = newArea(l, FILL_OF[code], 0, 0, 1);
      // Nothing is grown on imported ground but woods and some crop marks: what stands there was brought in.
      a.amount = code === 3 ? 0.75 : code === 2 ? 0.6 : 0;
      a.blend = 0; a.enclose = 0; a.edge = 'none';
      area.set(code, id = a.id);
    }
    return id;
  };
  const wood = newArea(l, 'outside', 0, 0, 1);
  wood.beyond = 'woods';
  for (let c = 0; c < n * n; c++) l.cells[c] = play[c] ? areaFor(land[c] === PIER ? 4 : land[c]) : wood.id;
  l.border = { ...defaultBorder() };
  placePoints(l);
  return l;
}
