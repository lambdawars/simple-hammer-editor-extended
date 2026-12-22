/**
 * What grows on a layout: each area filled after its kind (houses, blocks, sheds, ruins, woods, fields, a square,
 * water, open ground), arranged as asked, with what stands round its edge. Pure and seeded; view.ts draws it.
 */
import { CELL, CLEAR, ENCLOSED, ZONE, across, areaAt, cellCentre, cellIndex, hash, labelSpots, lineDistance, noise, roadsOf, type Area, type Edge, type Fill, type Layout, type Road, type XY } from './model.ts';

/** A building; every one can be entered, for now. */
export interface Building { x: number; y: number; w: number; d: number; h: number; angle: number; look: 'house' | 'shed' | 'ruin' | 'compound'; tone: number }
export interface Wall { a: XY; b: XY; kind: Exclude<Edge, 'none'> }
export interface Cover { x: number; y: number; w: number; d: number; angle: number; rubble: boolean }
export interface Tree { x: number; y: number; r: number; pine: boolean }
/** A storage tank, or the monument on a square. */
export interface Round { x: number; y: number; r: number; monument: boolean }
/** Marks on the ground that take up no room: a ploughed parcel, a paving stone, a tuft of grass, an alley. */
export type Mark =
  | { kind: 'parcel'; x: number; y: number; w: number; d: number; angle: number }
  | { kind: 'cobble' | 'tuft'; x: number; y: number };
/** `rings`: the area as drawn. `reach`: with the ground of neighbours that goes over into it. */
export interface Patch { area: Area; rings: XY[][]; reach: XY[][]; marks: Mark[] }
/** Per cell: how much of it goes over into a neighbour (0 none), and which neighbour. */
export interface Blend { share: Float32Array; from: Int32Array }
export interface Grown { roads: Road[]; patches: Patch[]; blend: Blend; buildings: Building[]; walls: Wall[]; cover: Cover[]; trees: Tree[]; rounds: Round[] }

export const nothing = (): Grown => ({ roads: [], patches: [], blend: { share: new Float32Array(0), from: new Int32Array(0) }, buildings: [], walls: [], cover: [], trees: [], rounds: [] });

/** The longest a transition gets, in cells. */
const WIDEST = 24;

/**
 * Where areas go over into each other. Only the ground of an area with its blend up changes: near a border it takes on
 * the neighbour's filling, less and less the further in. Where both sides blend they meet in between.
 */
export function blending(l: Layout): Blend {
  const n = across(l), share = new Float32Array(n * n), from = new Int32Array(n * n);
  const byId = new Map(l.areas.map((a) => [a.id, a]));
  const around = (k: number) => [k % n > 0 ? k - 1 : -1, k % n < n - 1 ? k + 1 : -1, k - n, k + n].filter((q) => q >= 0 && q < n * n);
  /** The neighbour a cell could go over to: any other filled ground but water, which keeps its shore. */
  const other = (k: number) => around(k).map((q) => byId.get(l.cells[q])).find((b) => b && b.id && b.id !== l.cells[k] && b.fill !== 'water' && b.fill !== 'outside' && b.fill !== byId.get(l.cells[k])!.fill);
  for (const a of l.areas) {
    if (!a.id || !(a.blend > 0) || a.fill === 'water' || a.fill === 'outside') continue;
    const wide = Math.max(2, a.blend * WIDEST), seen = new Set<number>();
    let ring: [number, number][] = [];
    l.cells.forEach((c, k) => {
      if (c !== a.id) return;
      const b = other(k);
      if (b) { ring.push([k, b.id]); seen.add(k); }
    });
    for (let depth = 0; ring.length && depth <= wide + 4; depth++) {
      const next: [number, number][] = [];
      for (const [k, id] of ring) {
        const [x, y] = cellCentre(l, k % n, (k / n) | 0);
        // (The front of the transition wanders.)
        const t = 1 - (depth + (noise(x / 900, y / 900, 33) - 0.5) * 7) / wide;
        // (At the border the two sides hold the same mixture, leaning to the one that is blended less.)
        if (t > 0) { share[k] = Math.min(1, t) * 0.95 * (a.blend / (a.blend + (byId.get(id)!.blend || 0))); from[k] = id; }
        for (const q of around(k)) if (l.cells[q] === a.id && !seen.has(q)) { seen.add(q); next.push([q, id]); }
      }
      ring = next;
    }
  }
  return { share, from };
}

/** The outline of an area, as closed rings. `level` above a half lies a little inside it. */
export function outline(l: Layout, id: number | ((cell: number) => boolean), level = 0.5): XY[][] {
  const has = typeof id === 'number' ? (k: number) => l.cells[k] === id : id;
  const n = across(l), m = n + 2;
  // The area's share of each cell's neighbourhood, with a margin of nothing round the sheet so that the rings close.
  const share = new Float64Array(m * m);
  let any = false;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      if (!has(j * n + i)) continue;
      any = true;
      // (At the sheet's edge a cell counts for those missing beyond it too.)
      for (let v = -1; v <= 1; v++) {
        for (let u = -1; u <= 1; u++) {
          const x = i + u, y = j + v;
          if (x < 0 || y < 0 || x >= n || y >= n) continue;
          share[(y + 1) * m + x + 1] += 1 / 9;
        }
      }
    }
  }
  if (!any) return [];
  const centre = (i: number, j: number): XY => [-l.size / 2 + (i - 0.5) * CELL, -l.size / 2 + (j - 0.5) * CELL];
  const points = new Map<string, XY>(), links = new Map<string, string[]>();
  const link = (a: string, b: string) => (links.get(a) ?? links.set(a, []).get(a)!).push(b);
  for (let j = 0; j < m - 1; j++) {
    for (let i = 0; i < m - 1; i++) {
      const corners: XY[] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      const cut: string[] = [];
      for (let e = 0; e < 4; e++) {
        const p = corners[e], q = corners[(e + 1) % 4], u = share[p[1] * m + p[0]], v = share[q[1] * m + q[0]];
        if ((u > level) === (v > level)) continue;
        const key = e % 2 ? `v${p[0]},${Math.min(p[1], q[1])}` : `h${Math.min(p[0], q[0])},${p[1]}`;
        const t = (level - u) / (v - u), from = centre(...p), to = centre(...q);
        points.set(key, [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]);
        cut.push(key);
      }
      for (let c = 0; c + 1 < cut.length; c += 2) { link(cut[c], cut[c + 1]); link(cut[c + 1], cut[c]); }
    }
  }
  const rings: XY[][] = [], seen = new Set<string>();
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    let ring: XY[] = [], at: string | undefined = start;
    while (at && !seen.has(at)) {
      seen.add(at);
      ring.push(points.get(at)!);
      at = links.get(at)!.find((k) => !seen.has(k));
    }
    if (ring.length < 6) continue;
    for (let pass = 0; pass < 3; pass++) ring = ring.map((p, i): XY => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; return [(a[0] + p[0] * 2 + b[0]) / 4, (a[1] + p[1] * 2 + b[1]) / 4]; });
    rings.push(ring);
  }
  return rings;
}

/** Whether two turned rectangles come within `margin` of each other. */
export function touching(a: Building, b: Building, margin = 0): boolean {
  const corners = (r: Building): XY[] => {
    const c = Math.cos(r.angle), s = Math.sin(r.angle), w = r.w / 2 + margin / 2, d = r.d / 2 + margin / 2;
    return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([u, v]): XY => [r.x + u * c - v * s, r.y + u * s + v * c]);
  };
  const p = corners(a), q = corners(b);
  return [a.angle, a.angle + Math.PI / 2, b.angle, b.angle + Math.PI / 2].every((t) => {
    const along = (pts: XY[]) => pts.map(([x, y]) => x * Math.cos(t) + y * Math.sin(t));
    const u = along(p), v = along(q);
    return Math.max(...u) > Math.min(...v) && Math.max(...v) > Math.min(...u);
  });
}

/** Whether a place is taken by a road or lies in a point's circle. */
function cleared(l: Layout, roads: Road[], x: number, y: number, half: number): boolean {
  return (l.show.points && l.points.some((p) => Math.hypot(p.x - x, p.y - y) < CLEAR[p.kind])) || roads.some((r) => r.kind !== 'none' && lineDistance(r.pts, x, y) < r.width / 2 + half);
}

/** The way the nearest road runs, if one is close by: houses face it. */
function facing(roads: Road[], x: number, y: number): number | null {
  let best = 700, angle: number | null = null;
  for (const r of roads) {
    if (r.kind === 'none') continue;
    for (let i = 1; i < r.pts.length; i++) {
      const d = lineDistance([r.pts[i - 1], r.pts[i]], x, y);
      if (d < best) { best = d; angle = Math.atan2(r.pts[i][1] - r.pts[i - 1][1], r.pts[i][0] - r.pts[i - 1][0]); }
    }
  }
  return angle;
}

/**
 * The buildings: few of them, large, a single storey and every one to be entered. A map reads by where they are, so
 * each is placed with room round it, and a capture point has its own handful.
 */
type Look = Building['look'];
const LOOK: Partial<Record<Fill, Look>> = { houses: 'house', blocks: 'compound', sheds: 'shed', ruins: 'ruin', fields: 'house', woods: 'house', open: 'house', square: 'house' };
/** The ground that goes to one building at the usual amount. */
const PER: Partial<Record<Fill, number>> = { houses: 8e6, ruins: 8e6, blocks: 12e6, sheds: 12e6, fields: 30e6, open: 45e6 };

/** Whether a road runs over any part of a building. */
function onRoad(roads: Road[], b: Building): boolean {
  const c = Math.cos(b.angle), s = Math.sin(b.angle);
  for (const r of roads) {
    if (r.kind === 'none' || lineDistance(r.pts, b.x, b.y) > r.width / 2 + Math.hypot(b.w, b.d) / 2) continue;
    for (let i = -3; i <= 3; i++) {
      for (let j = -2; j <= 2; j++) {
        const u = (i / 6) * b.w, v = (j / 4) * b.d;
        if (lineDistance(r.pts, b.x + u * c - v * s, b.y + u * s + v * c) < r.width / 2 + 48) return true;
      }
    }
  }
  return false;
}

/** Puts a building up if all of it stands on ground that will take it, clear of roads, bases and other buildings. */
function build(l: Layout, g: Grown, b: Building, inside: (x: number, y: number) => boolean, gap = 256): boolean {
  const c = Math.cos(b.angle), s = Math.sin(b.angle);
  const at = (u: number, v: number): XY => [b.x + u * b.w * c - v * b.d * s, b.y + u * b.w * s + v * b.d * c];
  const spots = [[0, 0], [-0.45, -0.45], [0.45, -0.45], [0.45, 0.45], [-0.45, 0.45], [0, -0.45], [0, 0.45], [-0.45, 0], [0.45, 0]].map(([u, v]) => at(u, v));
  if (!spots.every(([x, y]) => inside(x, y))) return false;
  if (l.show.points && l.points.some((p) => spots.some(([x, y]) => Math.hypot(p.x - x, p.y - y) < (p.kind === 'spawn' ? CLEAR.spawn : 260)))) return false;
  if (onRoad(g.roads, b) || g.buildings.some((o) => Math.hypot(o.x - b.x, o.y - b.y) < 2400 && touching(o, b, gap))) return false;
  g.buildings.push(b);
  return true;
}

/** One building of its kind, with what belongs to it (a wing, a yard, tanks). False if there is no room. */
function raise(l: Layout, g: Grown, look: Look, x: number, y: number, angle: number, r: (k: number) => number, inside: (x: number, y: number) => boolean): boolean {
  const size = (lo: number, more: number, k: number) => lo + r(k) * more;
  const [w, d] = look === 'shed' ? [size(1280, 320, 5), size(736, 160, 6)] : look === 'compound' ? [size(1088, 192, 5), size(576, 96, 6)]
    : look === 'ruin' ? [size(832, 256, 5), size(576, 160, 6)] : [size(800, 192, 5), size(544, 128, 6)];
  const main: Building = { x, y, w, d, h: look === 'shed' ? 224 : 192, angle: look === 'ruin' ? angle + (r(8) - 0.5) * 0.5 : angle, look, tone: r(9) };
  if (!build(l, g, main, inside)) return false;
  const c = Math.cos(main.angle), s = Math.sin(main.angle);
  const off = (u: number, v: number): XY => [x + u * c - v * s, y + u * s + v * c];
  if (look === 'compound') {
    // A second hall behind, and a wall closing the yard between them.
    const u = -(w / 2 - 288), v = d / 2 + 640, [sx, sy] = off(u, v);
    if (build(l, g, { ...main, x: sx, y: sy, w: 576, d: 480, angle: main.angle }, inside)) {
      const corner = off(w / 2, v), from = off(w / 2, d / 2 + 96), to = off(u + 320, v);
      for (const [a, b] of (enclosure(areaAt(l, x, y)) > 0 ? [[from, corner], [corner, to]] : []) as [XY, XY][]) {
        const mid: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (inside(...mid) && !cleared(l, g.roads, mid[0], mid[1], 160)) g.walls.push({ a, b, kind: 'wall' });
      }
    }
  } else if (look === 'house' && r(14) < 0.35) {
    const [wx, wy] = off(w / 2 - 208, d / 2 + 288);
    // (The wing joins the house: it is not held off from it as a building of its own would be.)
    const wing: Building = { ...main, x: wx, y: wy, w: 416, d: 384 };
    g.buildings.pop();
    const room = build(l, g, wing, inside);
    g.buildings.splice(g.buildings.length - (room ? 1 : 0), 0, main);
  } else if (look === 'shed' && r(12) < 0.35) {
    for (const side of [-1, 1]) {
      const [tx, ty] = off(side * 200, d / 2 + 320);
      if (inside(tx, ty) && !cleared(l, g.roads, tx, ty, 160)) g.rounds.push({ x: tx, y: ty, r: 160 + r(13) * 30, monument: false });
    }
  }
  return true;
}

/** The one to three buildings held with a capture point (now and then none). */
function zoneBuildings(l: Layout, g: Grown): void {
  if (!l.show.points) return;
  const h = l.size / 2;
  const fillAt = (x: number, y: number) => areaAt(l, x, y).fill;
  const inside = (x: number, y: number) => Math.abs(x) < h - 32 && Math.abs(y) < h - 32 && fillAt(x, y) !== 'water' && fillAt(x, y) !== 'outside' && fillAt(x, y) !== 'none';
  for (const p of l.points) {
    if (p.kind !== 'capture') continue;
    const seed = areaAt(l, p.x, p.y).seed, lot = hash(seed, p.id, 5);
    const want = lot < 0.1 ? 0 : lot < 0.4 ? 1 : lot < 0.8 ? 2 : 3;
    const tries = Array.from({ length: 36 }, (_, i) => {
      const turn = ((i % 18) / 18) * Math.PI * 2, out = i < 18 ? 660 : 860, x = p.x + Math.cos(turn) * out, y = p.y + Math.sin(turn) * out;
      // (Rolling an area moves what it holds round a point, wherever the point itself stands.)
      return { i, turn, x, y, order: hash(areaAt(l, x, y).seed, p.id, i, 7) };
    }).sort((a, b) => a.order - b.order);
    let up = 0;
    for (const { i, turn, x, y } of tries) {
      if (up >= want) break;
      if (!inside(x, y)) continue;
      const a = areaAt(l, x, y), look = LOOK[a.fill];
      // (Out in the woods and fields there are two houses at most.)
      if (!look || a.amount <= 0 || (up >= 2 && !PER[a.fill])) continue;
      if (raise(l, g, look, x, y, turn + Math.PI / 2, (k) => hash(a.seed, p.id, i, k), inside)) up++;
    }
  }
}

/** Fills one area. What takes up no room of its own (trees, cover) waits in `later` until everything is built. */
function fill(l: Layout, a: Area, g: Grown, patch: Patch, spot: XY | null, later: (() => void)[]): void {
  const h = l.size / 2, { share, from } = g.blend;
  // The area's ground: its own cells, and those of neighbours that go over into it.
  const inside = (x: number, y: number) => {
    if (Math.abs(x) >= h - 32 || Math.abs(y) >= h - 32) return false;
    const k = cellIndex(l, x, y);
    return l.cells[k] === a.id || from[k] === a.id;
  };
  // In a transition each thing is one side's or the other's, by lot, as the shares lie.
  const mine = (x: number, y: number) => {
    if (!inside(x, y)) return false;
    const k = cellIndex(l, x, y), lot = hash(Math.round(x), Math.round(y), 77);
    return l.cells[k] === a.id ? lot >= share[k] : lot < share[k];
  };
  const co = Math.cos(a.angle), si = Math.sin(a.angle);
  const turned = (u: number, v: number): XY => [u * co - v * si, u * si + v * co];
  // The area's extent in its pattern's own frame, so that the lattice is only walked where the area is.
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const ring of patch.reach) {
    for (const [x, y] of ring) {
      const u = (x - a.x) * co + (y - a.y) * si, v = -(x - a.x) * si + (y - a.y) * co;
      u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v);
    }
  }
  /** A lattice laid from the area's own spot along its angle. */
  const lattice = (su: number, sv: number, salt: number, jitter: number, each: (x: number, y: number, r: (k: number) => number) => void) => {
    for (let i = Math.floor(u0 / su); i <= Math.ceil(u1 / su); i++) {
      for (let j = Math.floor(v0 / sv); j <= Math.ceil(v1 / sv); j++) {
        const r = (k: number) => hash(a.seed, salt, i, j, k);
        const [dx, dy] = turned((i + (r(1) - 0.5) * jitter) * su, (j + (r(2) - 0.5) * jitter) * sv);
        if (mine(a.x + dx, a.y + dy)) each(a.x + dx, a.y + dy, r);
      }
    }
  };
  const free = (x: number, y: number, half: number) => inside(x, y) && !cleared(l, g.roads, x, y, half) && !g.buildings.some((b) => Math.hypot(b.x - x, b.y - y) < (b.w + b.d) / 4 + half);
  const scatterTrees = (step: number, often: number, size: number) => later.push(() => lattice(step, step, 23, 0.8, (x, y, r) => {
    if (r(4) < often && free(x, y, 64)) g.trees.push({ x, y, r: size * (0.75 + r(5) * 0.6), pine: r(6) < 0.55 });
  }));
  const rubble = (x: number, y: number, r: (k: number) => number) => {
    if (free(x, y, 80)) g.cover.push({ x, y, w: 80 + r(5) * 120, d: 60 + r(6) * 90, angle: r(7) * Math.PI, rubble: true });
  };

  /** As many buildings as the area's ground and amount call for, outside the capture zones. */
  const buildings = () => {
    const look = LOOK[a.fill], per = PER[a.fill];
    if (!look || !per || a.amount <= 0) return;
    let ground = 0;
    for (let k = 0; k < l.cells.length; k++) ground += l.cells[k] === a.id ? 1 - (share[k] || 0) : from[k] === a.id ? share[k] : 0;
    ground *= CELL * CELL;
    let want = Math.round((ground / per) * (a.amount / 0.7));
    if (!want && ground > 2.5e6 && per <= 12e6) want = 1;
    if (!want) return;
    const open = (x: number, y: number) => !l.show.points || l.points.every((p) => p.kind !== 'capture' || Math.hypot(p.x - x, p.y - y) > ZONE + 450);
    const tries: { x: number; y: number; angle: number; order: number; r: (k: number) => number }[] = [];
    if (a.arrange === 'ring') {
      // Round the edge, a little inside it, facing in.
      let n = 0;
      for (const ring of outline(l, a.id, 0.5)) {
        for (let k = 0; k < ring.length; k += 3) {
          const p = ring[k], q = ring[(k + 1) % ring.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
          const nx = -(q[1] - p[1]) / len, ny = (q[0] - p[0]) / len, id = n++;
          const sign = inside(p[0] + nx * 500, p[1] + ny * 500) ? 1 : -1;
          for (const back of [500, 900]) {
            const x = p[0] + nx * back * sign, y = p[1] + ny * back * sign, r = (j: number) => hash(a.seed, 2, id, back, j);
            if (mine(x, y)) tries.push({ x, y, angle: Math.atan2(q[1] - p[1], q[0] - p[0]), order: r(3), r });
          }
        }
      }
    } else if (a.arrange === 'rows') {
      const su = look === 'shed' ? 1600 : look === 'compound' ? 1500 : 1100, sv = look === 'compound' ? 1600 : look === 'shed' ? 1100 : 900;
      const mid = spot ?? [a.x, a.y], mu = (mid[0] - a.x) * co + (mid[1] - a.y) * si, mv = -(mid[0] - a.x) * si + (mid[1] - a.y) * co;
      lattice(su, sv, 1, 0, (x, y, r) => {
        const u = (x - a.x) * co + (y - a.y) * si, v = -(x - a.x) * si + (y - a.y) * co;
        // (A row is filled before the next is begun.)
        tries.push({ x, y, angle: a.angle, order: Math.round(Math.abs(v - mv) / sv) * 1e6 + Math.abs(u - mu), r });
      });
    } else {
      lattice(448, 448, 1, 0.6, (x, y, r) => tries.push({ x, y, angle: facing(g.roads, x, y) ?? a.angle + Math.floor(r(7) * 4) * (Math.PI / 2), order: r(3), r }));
    }
    let up = 0;
    for (const t of tries.sort((p, q) => p.order - q.order)) {
      if (up >= want) break;
      if (open(t.x, t.y) && raise(l, g, look, t.x, t.y, t.angle, t.r, inside)) up++;
    }
  };

  switch (a.fill) {
    case 'houses':
      buildings();
      scatterTrees(900, 0.18, 90);
      break;
    case 'blocks':
    case 'sheds':
      buildings();
      break;
    case 'ruins':
      buildings();
      later.push(() => lattice(900, 900, 31, 0.9, (x, y, r) => { if (r(4) < a.amount * 0.4) rubble(x, y, r); }));
      scatterTrees(1000, 0.2, 80);
      break;
    case 'fields':
      buildings();
      lattice(900, 700, 41, 0.08, (x, y, r) => {
        if (r(4) < a.amount) patch.marks.push({ kind: 'parcel', x, y, w: 860, d: 660, angle: a.angle + (r(5) < 0.3 ? Math.PI / 2 : 0) });
      });
      break;
    case 'woods':
      later.push(() => lattice(300, 300, 23, 0.8, (x, y, r) => {
        // (Clearings, their places by the seed.)
        if (noise(x / 1000, y / 1000, a.seed) < 0.34) return;
        if (r(4) < a.amount * 0.9 && free(x, y, 64)) g.trees.push({ x, y, r: 90 + r(5) * 70, pine: r(6) < 0.6 });
      }));
      break;
    case 'square':
      lattice(340, 340, 51, 0.15, (x, y) => { if (inside(x, y)) patch.marks.push({ kind: 'cobble', x, y }); });
      if (spot && a.amount > 0) {
        const x = spot[0] + (hash(a.seed, 91) - 0.5) * 1200, y = spot[1] + (hash(a.seed, 92) - 0.5) * 1200, at = mine(x, y) ? [x, y] : spot;
        if (!cleared(l, g.roads, at[0], at[1], 0)) g.rounds.push({ x: at[0], y: at[1], r: 260, monument: true });
      }
      break;
    case 'open':
      buildings();
      lattice(560, 560, 61, 0.9, (x, y, r) => { if (r(4) < a.amount && inside(x, y)) patch.marks.push({ kind: 'tuft', x, y }); });
      scatterTrees(1100, a.amount * 0.4, 80);
      break;
  }
}

/** A few lines of sandbags by the doors, and rubble round what is broken. */
function doorsteps(l: Layout, g: Grown): void {
  for (const b of g.buildings) {
    const r = (k: number) => hash(Math.round(b.x), Math.round(b.y), k);
    const c = Math.cos(b.angle), s = Math.sin(b.angle);
    const off = (u: number, v: number): XY => [b.x + u * c - v * s, b.y + u * s + v * c];
    const room = ([x, y]: XY) => !cleared(l, g.roads, x, y, 60) && !g.buildings.some((o) => Math.hypot(o.x - x, o.y - y) < (o.w + o.d) / 4);
    if (b.look === 'ruin') {
      for (let i = 0; i < 4; i++) {
        const at = off((r(i) - 0.5) * (b.w + 300), (i % 2 ? 1 : -1) * (b.d / 2 + 90));
        if (room(at)) g.cover.push({ x: at[0], y: at[1], w: 80 + r(i + 4) * 100, d: 60 + r(i + 8) * 70, angle: r(i + 12) * Math.PI, rubble: true });
      }
    } else if (r(20) < 0.4) {
      const at = off((r(21) - 0.5) * b.w * 0.6, (r(22) < 0.5 ? -1 : 1) * (b.d / 2 + 170));
      if (room(at)) g.cover.push({ x: at[0], y: at[1], w: 192, d: 56, angle: b.angle, rubble: false });
    }
  }
}

/** A line with its small bends taken out: walls are built in straight stretches. */
function straight(pts: XY[], within: number): XY[] {
  if (pts.length < 3) return pts;
  const ends: XY[] = [pts[0], pts[pts.length - 1]];
  let far = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = lineDistance(ends, pts[i][0], pts[i][1]);
    if (d > far) { far = d; at = i; }
  }
  return far <= within ? ends : [...straight(pts.slice(0, at + 1), within).slice(0, -1), ...straight(pts.slice(at), within)];
}

/** The shortest stretch of wall worth putting up. */
const SHORTEST = 640;

/** How enclosed an area is asked to be. */
const enclosure = (a: Area): number => (a.fill === 'water' || a.fill === 'outside' ? 0 : a.enclose ?? (a.edge === 'none' ? 0 : ENCLOSED));

/**
 * Whether a stretch of an area's rim is its own to close. Two areas share their border, so that one wall stands there
 * and not two: the one set by hand last has it, and of those never set, the more enclosed.
 */
function owns(l: Layout, a: Area, p: XY, q: XY): boolean {
  const x = (p[0] + q[0]) / 2, y = (p[1] + q[1]) / 2, len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  const nx = (-(q[1] - p[1]) / len) * 200, ny = ((q[0] - p[0]) / len) * 200;
  const one = areaAt(l, x + nx, y + ny), two = areaAt(l, x - nx, y - ny), b = one.id === a.id ? two : one;
  if (b.id === a.id || !b.id) return true;
  return ((a.ruled ?? 0) - (b.ruled ?? 0) || enclosure(a) - enclosure(b) || a.id - b.id) > 0;
}

/** A ring measured off: the place at any distance along it, and its length. */
function measured(ring: XY[]): { length: number; at: (s: number) => XY } {
  const upTo = [0];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    upTo.push(upTo[i] + Math.hypot(q[0] - p[0], q[1] - p[1]));
  }
  const length = upTo[ring.length];
  return {
    length,
    at: (s) => {
      const d = ((s % length) + length) % length;
      let i = 0;
      while (i < ring.length - 1 && upTo[i + 1] < d) i++;
      const p = ring[i], q = ring[(i + 1) % ring.length], t = (d - upTo[i]) / (upTo[i + 1] - upTo[i] || 1);
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    },
  };
}

/** Where an area has no walls of any sort, buildings stand round its rim to close as much of it as is asked. */
function frontage(l: Layout, a: Area, g: Grown): void {
  const share = enclosure(a);
  if (share <= 0) return;
  const h = l.size / 2;
  const inside = (x: number, y: number) => Math.abs(x) < h - 32 && Math.abs(y) < h - 32 && l.cells[cellIndex(l, x, y)] === a.id;
  outline(l, a.id, 0.5).forEach((ring, which) => {
    const { length, at } = measured(ring), count = Math.floor(length / 1150);
    if (!count) return;
    const step = length / count, want = Math.round(count * share);
    let up = 0;
    for (const slot of Array.from({ length: count }, (_, i) => i).sort((p, q) => hash(a.wallSeed, which, p, 3) - hash(a.wallSeed, which, q, 3))) {
      if (up >= want) break;
      const from = at(slot * step), to = at((slot + 1) * step), mid = at((slot + 0.5) * step);
      if (!owns(l, a, from, to)) continue;
      const dx = to[0] - from[0], dy = to[1] - from[1], len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
      const sign = inside(mid[0] + nx * 400, mid[1] + ny * 400) ? 1 : -1;
      // (Full length if there is room, else a shorter one; set back further where a road runs along the edge.)
      const placed = [[1024, 280], [720, 280], [1024, 640], [720, 640]].some(([w, back]) => build(l, g, {
        x: mid[0] + nx * sign * back, y: mid[1] + ny * sign * back, w, d: 448, h: 192, angle: Math.atan2(dy, dx),
        look: LOOK[a.fill] ?? 'house', tone: hash(a.wallSeed, slot, 9),
      }, inside, 32));
      if (placed) up++;
    }
  });
}

/** The walls, fences or barricades round an area, over as much of its rim as is asked. */
function edging(l: Layout, a: Area, roads: Road[], out: Wall[]): void {
  const share = enclosure(a);
  if (a.edge === 'none' || share <= 0) return;
  const h = l.size / 2;
  outline(l, a.id, 0.5).forEach((ring, which) => {
    // The rim in stretches, the ones to stand picked by lot.
    const { length } = measured(ring), count = Math.max(1, Math.round(length / 1000));
    const up = new Set(Array.from({ length: count }, (_, i) => i).sort((p, q) => hash(a.wallSeed, which, p, 3) - hash(a.wallSeed, which, q, 3)).slice(0, Math.round(count * share)));
    let walked = 0;
    const stands = ring.map((p, k) => {
      const q = ring[(k + 1) % ring.length], x = (p[0] + q[0]) / 2, y = (p[1] + q[1]) / 2;
      const slot = Math.min(count - 1, Math.floor((walked / length) * count));
      walked += Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!up.has(slot) || Math.abs(x) > h - 220 || Math.abs(y) > h - 220 || !owns(l, a, p, q)) return false;
      if (l.show.points && l.points.some((o) => Math.hypot(o.x - x, o.y - y) < 320)) return false;
      return a.gates === false || !roads.some((r) => r.kind !== 'none' && lineDistance(r.pts, x, y) < r.width / 2 + 160);
    });
    // Each unbroken run of them, starting from a gap so that none is cut in two where the ring begins.
    const first = stands.indexOf(false);
    const runs: XY[][] = [[]];
    for (let i = 0; i < ring.length; i++) {
      const k = (Math.max(0, first) + i) % ring.length;
      if (!stands[k]) { runs.push([]); continue; }
      const run = runs[runs.length - 1];
      if (!run.length) run.push(ring[k]);
      run.push(ring[(k + 1) % ring.length]);
    }
    for (const run of runs) {
      if (run.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - run[i - 1][0], p[1] - run[i - 1][1]) : 0), 0) < SHORTEST) continue;
      // (A ring that stands all the way round ends where it starts, and is halved to be straightened.)
      const half = first < 0 ? run.length >> 1 : run.length - 1;
      const line = half < run.length - 1 ? [...straight(run.slice(0, half + 1), 150).slice(0, -1), ...straight(run.slice(half), 150)] : straight(run, 150);
      for (let i = 1; i < line.length; i++) out.push({ a: line[i - 1], b: line[i], kind: a.edge as Wall['kind'] });
    }
  });
}

/** The pieces of a wall that lie outside every building: it runs up to a house and stops at it, never through. */
function outsideBuildings(w: Wall, buildings: Building[]): Wall[] {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], length = Math.hypot(dx, dy);
  if (!length) return [];
  let left: [number, number][] = [[0, 1]];
  for (const b of buildings) {
    // The stretch of the wall inside this building, as shares of its length, found in the building's own frame.
    const c = Math.cos(b.angle), s = Math.sin(b.angle), rx = w.a[0] - b.x, ry = w.a[1] - b.y;
    let from = 0, to = 1;
    for (const [at, way, half] of [[rx * c + ry * s, dx * c + dy * s, b.w / 2 + 24], [-rx * s + ry * c, -dx * s + dy * c, b.d / 2 + 24]]) {
      if (Math.abs(way) < 1e-6) { if (Math.abs(at) >= half) to = -1; continue; }
      const p = (-half - at) / way, q = (half - at) / way;
      from = Math.max(from, Math.min(p, q));
      to = Math.min(to, Math.max(p, q));
    }
    if (to <= from) continue;
    left = left.flatMap(([p, q]): [number, number][] => (to <= p || from >= q ? [[p, q]] : ([[p, from], [to, q]] as [number, number][]).filter(([i, j]) => j > i)));
  }
  const at = (t: number): XY => [w.a[0] + dx * t, w.a[1] + dy * t];
  // (A stub too short to read as wall is left off.)
  return left.filter(([p, q]) => (q - p) * length > 96 || (p === 0 && q === 1)).map(([p, q]) => ({ a: p ? at(p) : w.a, b: q < 1 ? at(q) : w.b, kind: w.kind }));
}

export function grow(l: Layout): Grown {
  const g = nothing();
  g.roads = roadsOf(l);
  g.blend = blending(l);
  // What was brought in stands as it was; the areas fill in round it.
  for (const b of l.imported?.buildings ?? []) g.buildings.push({ ...b, h: b.look === 'shed' ? 224 : 192, look: b.look ?? 'house', tone: hash(Math.round(b.x), Math.round(b.y), 5) });
  for (const [x, y] of l.imported?.trees ?? []) g.trees.push({ x, y, r: 100 + hash(Math.round(x), Math.round(y), 6) * 50, pine: false });
  for (const w of l.imported?.walls ?? []) g.walls.push({ ...w });
  const later: (() => void)[] = [];
  const spots = new Map<number, XY>();
  for (const s of labelSpots(l, 1).sort((a, b) => a.cells - b.cells)) spots.set(s.id, [s.x, s.y]);
  // What closes the rims first, then the capture points' own buildings: the areas fill in round them.
  for (const a of l.areas) if (a.id && a.edge === 'none') frontage(l, a, g);
  zoneBuildings(l, g);
  for (const a of l.areas) {
    if (!a.id) continue;
    const rings = outline(l, a.id), gains = g.blend.from.includes(a.id);
    const patch: Patch = { area: a, rings, reach: gains ? outline(l, (k) => l.cells[k] === a.id || g.blend.from[k] === a.id) : rings, marks: [] };
    g.patches.push(patch);
    fill(l, a, g, patch, spots.get(a.id) ?? null, later);
  }
  doorsteps(l, g);
  for (const run of later) run();
  // (Where a field comes among houses, the parcels a house stands on are not ploughed.)
  for (const patch of g.patches) patch.marks = patch.marks.filter((m) => m.kind !== 'parcel' || g.buildings.filter((b) => Math.hypot(b.x - m.x, b.y - m.y) < 450).length < 2);
  for (const a of l.areas) if (a.id) edging(l, a, g.roads, g.walls);
  g.walls = g.walls.flatMap((w) => outsideBuildings(w, g.buildings));
  g.trees = g.trees.filter((t) => g.walls.every((w) => lineDistance([w.a, w.b], t.x, t.y) > t.r * 0.7 + 48));
  return g;
}

/** Every cell of an area, for tests and the 3D view. */
export const cellsOf = (l: Layout, id: number): XY[] => {
  const n = across(l), out: XY[] = [];
  l.cells.forEach((c, k) => { if (c === id) out.push(cellCentre(l, k % n, (k / n) | 0)); });
  return out;
};
