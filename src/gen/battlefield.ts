/**
 * Battlefield layout generator: organic, non-grid layouts for capture-point maps (two teams, twelve capture areas),
 * modelled on the hlw_* annihilation maps. It plans in world units (spawns, balanced flags, capture areas, roads) and
 * rasterises the plan into a Sketch, so the normal sketch pipeline builds the terrain, buildings and markers.
 * Optionally the middle of the map becomes a pit with causeways across it (Combine hall style).
 */
import { Rng } from './rng.ts';
import { Feature, SKETCH_CELL, Surface, emptySketch, type Sketch, type SketchMarker } from './sketch.ts';

/** Source units are 16 to the foot, so one unit is 19.05 mm. */
export const METERS_PER_UNIT = 0.01905;
/** A length in units as people read it: metres below a kilometre of 500 m, otherwise both. */
export function describeLength(units: number): string {
  const m = units * METERS_PER_UNIT;
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m (${(m / 1000).toFixed(2)} km)`;
}
/** Footprints (x, y in units) of the two factions' headquarters, from their model bounds. */
export const HQ_FOOTPRINTS: [number, number][] = [[452, 418], [268, 573]];

export type BattlefieldPreset = 'village' | 'woodland' | 'waste';
type Pt = [number, number];
type Kit = 'compound' | 'cluster' | 'hall' | 'yard' | 'ruin' | 'depot';

interface Preset {
  spawn: 'block' | 'row'; angle: [number, number]; radius: [number, number]; spread: number; ring: boolean;
  kits: Partial<Record<Kit, number>>;
}

export const BATTLEFIELD_PRESETS: Record<BattlefieldPreset, Preset> = {
  village: { spawn: 'block', angle: [130, 150], radius: [5800, 6600], spread: 1.0, ring: true, kits: { compound: 3, hall: 2, cluster: 3, yard: 3, ruin: 1 } },
  woodland: { spawn: 'block', angle: [80, 100], radius: [5200, 5900], spread: 0.9, ring: false, kits: { compound: 2, hall: 1, cluster: 3, yard: 4, ruin: 2 } },
  waste: { spawn: 'row', angle: [130, 140], radius: [7400, 8000], spread: 1.15, ring: true, kits: { depot: 4, yard: 3, ruin: 3, compound: 1, hall: 1 } },
};

/** How the flags are spread: evenly, towards the middle or the edge, or along a wide or a narrow map. */
export type FlagPattern = 'balanced' | 'center' | 'perimeter' | 'wide' | 'narrow';
export const FLAG_PATTERNS: Record<FlagPattern, { label: string; hint: string }> = {
  balanced: { label: 'Even', hint: 'Flags spread evenly over the map' },
  center: { label: 'Middle-heavy', hint: 'Most flags near the centre, spawns look at a crowded middle' },
  perimeter: { label: 'Perimeter-heavy', hint: 'Flags round the edge, an empty middle to cross' },
  wide: { label: 'Wide', hint: 'A broad front: spawns close together top and bottom, flags spread far side to side' },
  narrow: { label: 'Narrow', hint: 'A lane: spawns at the two ends of a long, thin strip of flags' },
};
export const MIN_FLAGS = 4, MAX_FLAGS = 20, DEFAULT_FLAGS = 12;

export interface BattlefieldOptions {
  /** How many capture points (default 12). */
  flagCount?: number;
  pattern?: FlagPattern;
  preset: BattlefieldPreset;
  seed: number;
  /** Map size in cells (square). 128 cells = 16384 units, the size of the shipped maps. */
  size: number;
  /** Turn the middle of the map into a pit crossed by causeways. */
  pit?: boolean;
}

export interface BattlefieldPlan {
  teams: { center: Pt; slots: Pt[] }[];
  flags: Pt[];
  areas: Pt[][];
  roads: Pt[][];
  /** Mismatch between the two teams' flag distance profiles (0 = perfectly balanced). */
  balance: number;
}

export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const mul = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const rot = (p: Pt, a: number): Pt => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
const norm = (a: Pt): Pt => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const snap = (v: number, g: number) => Math.round(v / g) * g;

function ccw(h: Pt[]): Pt[] {
  let s = 0;
  for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s > 0 ? h : [...h].reverse();
}

export function inConvex(p: Pt, poly: Pt[], margin = 0): boolean {
  const h = ccw(poly);
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length], e = norm(sub(b, a));
    if (e[0] * (p[1] - a[1]) - e[1] * (p[0] - a[0]) < margin) return false;
  }
  return true;
}

export function inPolygon(p: Pt, poly: Pt[]): boolean {
  let ins = false;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % n];
    if ((y1 > p[1]) !== (y2 > p[1]) && p[0] < ((x2 - x1) * (p[1] - y1)) / (y2 - y1) + x1) ins = !ins;
  }
  return ins;
}

/** True when two convex polygons are closer than `gap` (separating axis test). */
function satOverlap(a: Pt[], b: Pt[], gap: number): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const e = sub(poly[(i + 1) % poly.length], poly[i]), n = norm([-e[1], e[0]]);
      const pa = a.map((p) => p[0] * n[0] + p[1] * n[1]), pb = b.map((p) => p[0] * n[0] + p[1] * n[1]);
      if (Math.max(...pa) + gap < Math.min(...pb) || Math.max(...pb) + gap < Math.min(...pa)) return false;
    }
  }
  return true;
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const ab = sub(b, a), l2 = ab[0] ** 2 + ab[1] ** 2;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2));
  return dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]);
}

function hull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: Pt[] = [], up: Pt[] = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

function rectPoly(w: number, d: number): Pt[] {
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
}

/** How unevenly the two teams' flag distances compare (0 = identical profiles, 0.1 = ten per cent apart on average). */
export function captureBalance(teams: BattlefieldPlan['teams'], flags: Pt[]): number {
  const d1 = flags.map((p) => dist(p, teams[0].center)).sort((a, b) => a - b), d2 = flags.map((p) => dist(p, teams[1].center)).sort((a, b) => a - b);
  return d1.reduce((sum, a, i) => sum + Math.abs(a - d2[i]) / ((a + d2[i]) / 2), 0) / (d1.length || 1);
}

export interface CapturePlan {
  teams: BattlefieldPlan['teams'];
  flags: Pt[];
  balance: number;
}

/**
 * Stage one: spawns and the twelve flags. `keep` holds what a reroll must leave alone: the teams, and any flags the
 * user placed or locked (the rest are drawn around them). World units around the origin; `k` scales the 16384-unit
 * reference layout.
 */
export function planCapturePoints(opts: BattlefieldOptions, keep: { teams?: BattlefieldPlan['teams']; flags?: Pt[] } = {}): CapturePlan {
  const rng = new Rng(opts.seed * 7919 + 13);
  const P = BATTLEFIELD_PRESETS[opts.preset];
  const k = (opts.size * SKETCH_CELL) / 16384;
  const limit = 6600 * k;

  // spawns
  const pattern = opts.pattern ?? 'balanced';
  const n = Math.max(MIN_FLAGS, Math.min(MAX_FLAGS, Math.round(opts.flagCount ?? DEFAULT_FLAGS)));
  const spawnAngle: [number, number] = pattern === 'wide' || pattern === 'narrow' ? [82, 98] : P.angle;
  const a0 = (rng.range(spawnAngle[0], spawnAngle[1]) * Math.PI) / 180, r0 = rng.range(P.radius[0], P.radius[1]) * k * (pattern === 'wide' ? 0.58 : 1);
  let c1: Pt = [r0 * Math.cos(a0), r0 * Math.sin(a0)];
  c1 = [Math.max(-7200 * k, Math.min(7200 * k, c1[0])), Math.max(-7200 * k, Math.min(7200 * k, c1[1]))];
  const c2: Pt = [-c1[0] + rng.range(-500, 500) * k, -c1[1] + rng.range(-500, 500) * k];
  const axis = Math.round(((Math.atan2(c1[1], c1[0]) * 180) / Math.PI) / 45) * 45;
  const generatedTeams = [c1, c2].map((c, i) => {
    const facing = ((axis + (i === 0 ? 0 : 180)) * Math.PI) / 180;
    const slots: Pt[] = P.spawn === 'block'
      ? ([[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as Pt[]).map((s) => add(c, rot(mul(s, 877 * k), facing + Math.PI / 2)))
      : [0, 1, 2, 3].map((j) => add(c, rot([(j - 1.5) * 512 * k, 0], facing + Math.PI / 2)));
    return { center: c, slots };
  });
  const teams = keep.teams ?? generatedTeams;

  // flags: many random draws, keep the best balanced one
  const profile = (pts: Pt[]) => {
    const d1 = pts.map((p) => dist(p, teams[0].center)).sort((a, b) => a - b), d2 = pts.map((p) => dist(p, teams[1].center)).sort((a, b) => a - b);
    const rel = d1.map((a, i) => Math.abs(a - d2[i]) / ((a + d2[i]) / 2));
    return { mean: rel.reduce((s, v) => s + v, 0) / rel.length, max: Math.max(...rel), d1, d2 };
  };
  let flags: Pt[] = [], bestScore = Infinity, bestMean = 1;
  const sp = Math.sqrt(P.spread);
  const spacing = 2250 * k * (n > 16 ? 0.7 : n > 12 ? 0.85 : 1);
  const clampL = (v: number) => Math.max(-limit, Math.min(limit, v));
  const drawFlag = (): Pt => {
    if (pattern === 'center' || pattern === 'perimeter') {
      const u = rng.next(), a = rng.range(0, 2 * Math.PI);
      const r = limit * (pattern === 'center' ? 0.78 * Math.pow(u, 0.85) : 0.6 + 0.4 * Math.sqrt(u));
      return [clampL(Math.cos(a) * r), clampL(Math.sin(a) * r)];
    }
    const sx = pattern === 'narrow' ? 0.5 : 1, sy = pattern === 'wide' ? 0.55 : 1;
    return [clampL(rng.range(-limit, limit) * sp * sx), clampL(rng.range(-limit, limit) * sp * sy)];
  };
  for (let attempt = 0; attempt < 4000; attempt++) {
    const pts: Pt[] = [...(keep.flags ?? [])];
    let ok = true;
    for (let i = pts.length; i < n && ok; i++) {
      let placed = false;
      for (let t = 0; t < 60 && !placed; t++) {
        const p = drawFlag();
        if (pts.every((q) => dist(p, q) >= spacing) && teams.every((tm) => dist(p, tm.center) >= 1500 * k)) { pts.push(p); placed = true; }
      }
      ok = placed;
    }
    if (!ok) continue;
    const nn = pts.map((p) => Math.min(...pts.filter((q) => q !== p).map((q) => dist(p, q))));
    const { mean, max, d1, d2 } = profile(pts);
    let pen = nn.reduce((s, n) => s + Math.max(0, n - 3900 * k) / (1000 * k), 0);
    for (const d of [d1, d2]) pen += Math.max(0, 1700 * k - d[0]) / (500 * k) + Math.max(0, d[0] - 3300 * k) / (500 * k) + Math.max(0, d[1] - 5600 * k) / (1000 * k);
    const q = [0, 0, 0, 0];
    for (const p of pts) q[(p[0] > 0 ? 2 : 0) + (p[1] > 0 ? 1 : 0)]++;
    pen += pattern === 'wide' || pattern === 'narrow' ? 0 : q.reduce((s, c) => s + Math.max(0, Math.min(2, Math.floor(n / 4)) - c), 0) * 0.4;
    const score = mean * 6 + max + pen;
    if (score < bestScore) { bestScore = score; flags = pts; bestMean = mean; }
  }
  if (!flags.length) throw new Error('Battlefield: could not place that many flags; try another seed or a bigger map.');

  return { teams, flags, balance: bestMean };
}

/** Stage two and three: capture areas and roads around the chosen spawns and flags. */
export function completeLayout(opts: BattlefieldOptions, cp: CapturePlan, fixedAreas?: Pt[][]): BattlefieldPlan {
  const rng = new Rng(opts.seed * 15485863 + 5);
  const P = BATTLEFIELD_PRESETS[opts.preset];
  const k = (opts.size * SKETCH_CELL) / 16384;
  const gauss = () => Math.sqrt(-2 * Math.log(rng.next() || 1e-9)) * Math.cos(2 * Math.PI * rng.next());
  const { teams, flags } = cp;

  // capture areas: convex rotated rectangles, sometimes with a cut corner, never overlapping
  const sizes = flags.map(() => Math.max(0.9, Math.min(7, Math.exp(Math.log(2.7) + 0.5 * gauss())))).sort((a, b) => a - b);
  for (let i = sizes.length - 1; i > 0; i--) { const j = Math.floor(rng.next() * (i + 1)); [sizes[i], sizes[j]] = [sizes[j], sizes[i]]; }
  const base = rng.chance(0.5) ? 0 : Math.PI / 2;
  const placed = new Map<number, Pt[]>();
  const makeArea = (center: Pt, mu2: number): Pt[] => {
    const A = mu2 * 1e6 * k * k, aspect = rng.range(1, 1.9);
    let w = Math.sqrt(A * aspect), d = A / w;
    const ang = rng.chance(0.6) ? base : base + (Math.PI / 180) * rng.pick([15, 20, 30, 45]) * rng.pick([-1, 1]);
    if (rng.chance(0.5)) [w, d] = [d, w];
    let poly = rectPoly(w, d);
    if (rng.chance(0.55)) {
      const i = rng.int(0, 3), a = poly[i], b = poly[(i + 1) % 4], f = rng.range(0.22, 0.4);
      const p = [...poly];
      p[i] = add(a, mul(sub(b, a), f));
      p.splice(i, 0, add(a, mul(sub(poly[(i + 3) % 4], a), f)));
      poly = p;
    }
    return poly.map((q) => { const v = add(center, rot(q, ang)); return [snap(v[0], 32), snap(v[1], 32)] as Pt; });
  };
  for (const i of flags.map((_, n) => n).sort((a, b) => sizes[b] - sizes[a])) {
    let s = sizes[i], poly = makeArea(flags[i], s);
    for (let attempt = 0; attempt < 40; attempt++) {
      poly = makeArea(flags[i], s);
      const fits = poly.every(([x, y]) => Math.abs(x) < 7400 * k && Math.abs(y) < 7400 * k)
        && ![...placed.values()].some((o) => satOverlap(poly, o, 160 * k)) && !teams.some((tm) => inConvex(tm.center, poly));
      if (fits) break;
      s *= 0.93;
      if (attempt === 39) poly = rectPoly(900 * k, 900 * k).map((q) => add(flags[i], q));
    }
    placed.set(i, poly);
  }
  const areas = fixedAreas ?? flags.map((_, i) => placed.get(i)!);

  // roads: MST over the flags, spawn ties, then Gabriel-graph edges to close loops
  const nodes: Pt[] = [...flags, teams[0].center, teams[1].center];
  const edges = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const inT = new Set([0]);
  while (inT.size < flags.length) {
    let best: [number, number, number] = [Infinity, 0, 0];
    for (const a of inT) for (let b = 0; b < flags.length; b++) if (!inT.has(b)) { const d = dist(flags[a], flags[b]); if (d < best[0]) best = [d, a, b]; }
    edges.add(key(best[1], best[2])); inT.add(best[2]);
  }
  for (let t = 0; t < 2; t++) {
    const order = flags.map((_, i) => i).sort((a, b) => dist(flags[a], teams[t].center) - dist(flags[b], teams[t].center));
    for (const i of order.slice(0, 2)) edges.add(key(flags.length + t, i));
  }
  const gabriel = (a: number, b: number) => {
    const m = mul(add(flags[a], flags[b]), 0.5), r = dist(flags[a], flags[b]) / 2;
    return flags.every((f, c) => c === a || c === b || dist(f, m) >= r * 0.98);
  };
  const cand: [number, number, number][] = [];
  for (let a = 0; a < flags.length; a++) for (let b = a + 1; b < flags.length; b++) if (!edges.has(key(a, b)) && gabriel(a, b)) cand.push([dist(flags[a], flags[b]), a, b]);
  cand.sort((x, y) => x[0] - y[0]);
  let extra = P.ring ? 8 : 11;
  for (const [d, a, b] of cand) {
    if (extra === 0 || d > 4400 * k) break;
    if (flags.some((f, c) => c !== a && c !== b && segDist(f, flags[a], flags[b]) < 700 * k)) continue;
    edges.add(key(a, b)); extra--;
  }
  const roads: Pt[][] = [];
  for (const e of edges) {
    const [a, b] = e.split(',').map(Number);
    const p0 = nodes[a], p1 = nodes[b], n = norm(sub(p1, p0)), L = dist(p0, p1);
    const mid = add(mul(add(p0, p1), 0.5), mul([-n[1], n[0]], rng.range(-0.12, 0.12) * L));
    const steps = Math.max(3, Math.floor(L / (100 * k)));
    let line: Pt[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      line.push(add(add(mul(p0, (1 - t) ** 2), mul(mid, 2 * t * (1 - t))), mul(p1, t * t)));
    }
    if (a < flags.length) while (line.length > 2 && inConvex(line[0], areas[a], -90 * k)) line = line.slice(1);
    if (b < flags.length) while (line.length > 2 && inConvex(line[line.length - 1], areas[b], -90 * k)) line = line.slice(0, -1);
    if (dist(line[0], line[line.length - 1]) > 400 * k) roads.push(line);
  }
  return { teams, flags, areas, roads, balance: cp.balance };
}

/** What marks one side of a territory: a wall, a line of buildings, low rubble, or nothing (open). */
export type EdgeKind = 'wall' | 'building' | 'rubble' | 'open';
export const EDGE_KINDS: EdgeKind[] = ['wall', 'building', 'rubble', 'open'];
export const EDGE_INFO: Record<EdgeKind, { label: string; color: string }> = {
  wall: { label: 'Wall', color: '#e8e2d4' },
  building: { label: 'Buildings', color: '#c0663f' },
  rubble: { label: 'Rubble (low cover)', color: '#9a8c7a' },
  open: { label: 'Open', color: '#5fd16a' },
};

export interface Territory {
  poly: Pt[];
  edges: EdgeKind[];
}
export interface TerritoryPlan {
  territories: Territory[];
  roads: Pt[][];
}
export interface TerritorySettings {
  /** 0 = every side open, 1 = fully enclosed apart from the gates where roads come in. */
  enclosure: number;
  /** Per territory: seed of its shape, size factor, and edges the user set by hand ("<territory>:<edge>"). */
  seeds: number[];
  scales: number[];
  overrides: Record<string, EdgeKind>;
  /** Optional enclosure per territory, replacing the overall one (mission areas: a compound is closed, a defence open). */
  enclosures?: number[];
  /** Outlines set by hand per territory (convex, counter-clockwise): used as they are instead of the generated shape. */
  polys?: Record<number, Pt[]>;
  /** Half the width and height an outline must stay within (default: 7400 scaled to the map, on both axes). */
  bounds?: [number, number];
}

export function defaultTerritorySettings(count: number): TerritorySettings {
  return { enclosure: 0.75, seeds: Array.from({ length: count }, (_, i) => i + 1), scales: Array(count).fill(1), overrides: {} };
}

/** A convex territory outline with its own character: rectangle, cut corners, trapezoid, pentagon or octagon. */
function territoryShape(rng: Rng, center: Pt, mu2: number, k: number): Pt[] {
  const A = mu2 * 1e6 * k * k, aspect = rng.range(1, 1.8);
  let w = Math.sqrt(A * aspect), d = A / w;
  if (rng.chance(0.5)) [w, d] = [d, w];
  const [hw, hd] = [w / 2, d / 2];
  let poly: Pt[] = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
  const cut = (pts: Pt[], i: number, f: number): Pt[] => {
    const a = pts[i], b = pts[(i + 1) % pts.length], c = pts[(i + pts.length - 1) % pts.length];
    const out = [...pts];
    out.splice(i, 1, add(a, mul(sub(c, a), f)), add(a, mul(sub(b, a), f)));
    return out;
  };
  const kind = rng.pick(['rect', 'cut1', 'cut1', 'cut2', 'trap', 'pent', 'oct']);
  if (kind === 'cut1') poly = cut(poly, rng.int(0, 3), rng.range(0.22, 0.4));
  else if (kind === 'pent') poly = cut(poly, rng.int(0, 3), rng.range(0.4, 0.5));
  else if (kind === 'cut2') { const i = rng.int(0, 3); poly = cut(poly, i, rng.range(0.2, 0.35)); const j = (i + 2) % 4; poly = cut(poly, j > i ? j + 1 : j, rng.range(0.2, 0.35)); }
  else if (kind === 'oct') for (let i = 3; i >= 0; i--) poly = cut(poly, i, 0.2);
  else if (kind === 'trap') { const shrink = rng.range(0.55, 0.8); poly = poly.map(([x, y]) => [y > 0 ? x * shrink : x, y] as Pt); }
  const ang = rng.chance(0.55) ? 0 : (Math.PI / 180) * rng.pick([12, 20, 30, 45]) * rng.pick([-1, 1]);
  const flip = rng.chance(0.5) ? Math.PI / 2 : 0;
  return ccw(poly.map((q) => { const v = add(center, rot(q, ang + flip)); return [snap(v[0], 32), snap(v[1], 32)] as Pt; }));
}

/**
 * Stage two: a territory around every flag, each with its own shape, and what marks each side. Flags stay where they
 * are. Gates (open sides) sit where the roads come in; the other sides are walls, buildings, rubble or open at random
 * by the enclosure setting, unless the user set them.
 */
export function planTerritories(opts: BattlefieldOptions, cp: CapturePlan, st: TerritorySettings, roadsFor?: (polys: Pt[][]) => Pt[][]): TerritoryPlan {
  const k = (opts.size * SKETCH_CELL) / 16384;
  const { flags, teams } = cp;
  const sizes = flags.map((_, i) => {
    const r = new Rng(st.seeds[i] * 2654435761 + i * 97);
    const g = Math.sqrt(-2 * Math.log(r.next() || 1e-9)) * Math.cos(2 * Math.PI * r.next());
    return Math.max(0.9, Math.min(7, Math.exp(Math.log(2.7) + 0.5 * g))) * (st.scales[i] ?? 1);
  });
  const placed = new Map<number, Pt[]>();
  for (const [key, p] of Object.entries(st.polys ?? {})) if (flags[Number(key)] && p.length >= 3 && inConvex(flags[Number(key)], p)) placed.set(Number(key), p);
  for (const i of flags.map((_, n) => n).sort((a, b) => sizes[b] - sizes[a])) {
    if (placed.has(i)) continue;
    const rng = new Rng(st.seeds[i] * 40503 + i * 131 + 7);
    let mu2 = sizes[i], poly: Pt[] = [];
    for (let attempt = 0; attempt < 40; attempt++) {
      poly = territoryShape(rng, flags[i], mu2, k);
      const fits = poly.every(([x, y]) => Math.abs(x) < (st.bounds?.[0] ?? 7400 * k) && Math.abs(y) < (st.bounds?.[1] ?? 7400 * k))
        && ![...placed.values()].some((o) => satOverlap(poly, o, 160 * k)) && !teams.some((tm) => inConvex(tm.center, poly)) && inConvex(flags[i], poly, 150 * k);
      if (fits) break;
      mu2 *= 0.93;
      if (attempt === 39) poly = ccw(rectPoly(900 * k, 900 * k).map((q) => add(flags[i], q)));
    }
    placed.set(i, poly);
  }
  const polys = flags.map((_, i) => placed.get(i)!);
  const roads = roadsFor ? roadsFor(polys) : completeLayout(opts, cp, polys).roads;
  const ends = roads.flatMap((l) => [l[0], l[l.length - 1]]);
  const territories = polys.map((poly, i): Territory => {
    const rng = new Rng(st.seeds[i] * 69069 + i * 31 + 3);
    const edges: EdgeKind[] = poly.map((a, j) => {
      const b = poly[(j + 1) % poly.length];
      const forced = st.overrides[`${i}:${j}`];
      if (forced) return forced;
      if (ends.some((e) => segDist(e, a, b) < 260 * k && inConvex(e, poly, -260 * k))) return 'open';
      if (dist(a, b) < 200 * k) return (st.enclosures?.[i] ?? st.enclosure) > 0.3 ? 'wall' : 'open';
      if (rng.next() >= (st.enclosures?.[i] ?? st.enclosure)) return 'open';
      const u = rng.next();
      return u < 0.55 ? 'wall' : u < 0.8 ? 'building' : 'rubble';
    });
    if ((st.enclosures?.[i] ?? st.enclosure) > 0 && !edges.some((e) => e !== 'open')) {
      let best = 0;
      poly.forEach((a, j) => { if (dist(a, poly[(j + 1) % poly.length]) > dist(poly[best], poly[(best + 1) % poly.length])) best = j; });
      edges[best] = 'wall';
    }
    return { poly, edges };
  });
  return { territories, roads };
}

/** Plan a whole battlefield in one go. */
export function planBattlefield(opts: BattlefieldOptions): BattlefieldPlan {
  return completeLayout(opts, planCapturePoints(opts));
}

const KIT_FEATURE: Record<Kit, [Feature, number, number, number]> = {
  compound: [Feature.Building, 3, 5, 3], cluster: [Feature.Building, 4, 3, 2], hall: [Feature.Building, 3, 6, 3],
  depot: [Feature.Building, 4, 4, 2], yard: [Feature.Trees, 5, 4, 3], ruin: [Feature.Rubble, 5, 3, 2],
};

/** Plan a battlefield and rasterise it into a Sketch (markers included, positions in cells). */
export function generateBattlefield(opts: BattlefieldOptions, chosen?: CapturePlan, territories?: TerritoryPlan, roadsOverride?: Pt[][]): { sketch: Sketch; plan: BattlefieldPlan } {
  const plan = chosen ? completeLayout(opts, chosen, territories?.territories.map((t) => t.poly)) : planBattlefield(opts);
  if (roadsOverride) plan.roads = roadsOverride;
  const N = opts.size, C = SKETCH_CELL, HALF = (N * C) / 2, k = (N * C) / 16384;
  const rng = new Rng(opts.seed * 104729 + 7);
  const sketch = emptySketch(N, N, 'rural');
  sketch.seed = opts.seed;
  sketch.levelHeight = 640;
  sketch.floors = [1, 2];
  sketch.architecture = 'mixed';
  sketch.blockSize = 6;
  sketch.surroundings = { style: opts.pit ? 'wall' : 'hills' };
  const idx = (x: number, y: number) => y * N + x;
  const cellOf = (p: Pt): [number, number] => [Math.floor((p[0] + HALF) / C), Math.floor((p[1] + HALF) / C)];
  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;
  sketch.levels.fill(opts.pit ? 1 : 0);
  const pit = new Set<number>();
  const bridge = new Set<number>();
  const cellsAlong = (a: Pt, b: Pt, half: number) => {
    const out = new Set<number>(), n = Math.max(2, Math.floor(dist(a, b) / 32));
    for (let i = 0; i <= n; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / n, y = a[1] + ((b[1] - a[1]) * i) / n;
      for (let dx = -half; dx <= half; dx += 64) for (let dy = -half; dy <= half; dy += 64) {
        const [cx, cy] = cellOf([x + dx, y + dy]);
        if (inb(cx, cy)) out.add(idx(cx, cy));
      }
    }
    return out;
  };

  // pit: inside the hull of the five flags nearest the centre, clear of every area and spawn
  if (opts.pit) {
    const core = plan.flags.map((_, i) => i).sort((a, b) => dist(plan.flags[a], [0, 0]) - dist(plan.flags[b], [0, 0])).slice(0, 5);
    const H = hull(core.flatMap((i) => plan.areas[i]));
    for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
      const p: Pt = [(cx + 0.5) * C - HALF, (cy + 0.5) * C - HALF];
      if (inConvex(p, H, 140 * k) && plan.areas.every((a) => !inConvex(p, a, -230 * k)) && plan.teams.every((t) => dist(p, t.center) > 1800 * k)) {
        sketch.levels[idx(cx, cy)] = 0; pit.add(idx(cx, cy));
      }
    }
    // causeways: road cells that cross the pit stay at ground level, two cells wide
    for (const line of plan.roads) for (let i = 0; i + 1 < line.length; i++) {
      for (const c of cellsAlong(line[i], line[i + 1], 128)) if (pit.has(c)) { sketch.levels[c] = 1; sketch.surface[c] = Surface.Paved; bridge.add(c); }
    }
  }

  for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
    const p: Pt = [(cx + 0.5) * C - HALF, (cy + 0.5) * C - HALF];
    if (plan.areas.some((a) => inPolygon(p, a))) sketch.surface[idx(cx, cy)] = Surface.Dirt;
  }
  for (const line of plan.roads) for (let i = 0; i + 1 < line.length; i++) {
    for (const c of cellsAlong(line[i], line[i + 1], 64)) if (!pit.has(c) && !bridge.has(c)) sketch.surface[c] = Surface.Road;
  }

  // the sides of the territories: walls, rows of buildings and rubble stay out of the roads, which makes the gates
  if (territories) {
    const clearOfFlags = (x: number, y: number) => plan.flags.every((f) => { const [fx, fy] = cellOf(f); return Math.hypot(x - fx, y - fy) >= 3; });
    const okCell = (x: number, y: number) => inb(x, y) && !pit.has(idx(x, y)) && !bridge.has(idx(x, y)) && sketch.surface[idx(x, y)] !== Surface.Road;
    /** Cells along a segment, 4-connected so a wall has no diagonal gaps. */
    const lineCells = (a: Pt, b: Pt): [number, number][] => {
      const out: [number, number][] = [], n = Math.max(2, Math.floor(dist(a, b) / 32));
      let prev: [number, number] | null = null;
      for (let i = 0; i <= n; i++) {
        const c = cellOf([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
        if (prev && c[0] !== prev[0] && c[1] !== prev[1]) out.push([c[0], prev[1]]);
        if (!prev || c[0] !== prev[0] || c[1] !== prev[1]) out.push(c);
        prev = c;
      }
      return out;
    };
    for (const kind of ['building', 'rubble', 'wall'] as EdgeKind[]) {
      for (const t of territories.territories) {
        const mid = [t.poly.reduce((s2, p) => s2 + p[0], 0) / t.poly.length, t.poly.reduce((s2, p) => s2 + p[1], 0) / t.poly.length] as Pt;
        t.poly.forEach((a, j) => {
          if (t.edges[j] !== kind) return;
          const b = t.poly[(j + 1) % t.poly.length];
          if (kind === 'building') {
            // a band two cells deep just inside the side
            const inward = norm(sub(mid, mul(add(a, b), 0.5)));
            const a2 = add(a, mul(inward, 160)), b2 = add(b, mul(inward, 160));
            for (const [cx, cy] of lineCells(a2, b2)) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1]]) {
              const x = cx + dx, y = cy + dy;
              if (okCell(x, y) && clearOfFlags(x, y) && sketch.features[idx(x, y)] === Feature.None && inPolygon([(x + 0.5) * C - HALF, (y + 0.5) * C - HALF], t.poly)) sketch.features[idx(x, y)] = Feature.Building;
            }
          } else {
            for (const [cx, cy] of lineCells(a, b)) if (okCell(cx, cy) && clearOfFlags(cx, cy)) sketch.features[idx(cx, cy)] = kind === 'wall' ? Feature.Wall : Feature.Rubble;
          }
        });
      }
    }
  }

  // features by kit, clear of pit, bridges and roads
  const free = (x: number, y: number) => inb(x, y) && !pit.has(idx(x, y)) && !bridge.has(idx(x, y)) && sketch.surface[idx(x, y)] !== Surface.Road && sketch.features[idx(x, y)] === Feature.None;
  const kitPool: Kit[] = Object.entries(BATTLEFIELD_PRESETS[opts.preset].kits).flatMap(([kit, n]) => Array<Kit>(n as number).fill(kit as Kit));
  plan.areas.forEach((poly, i) => {
    const kit = kitPool[Math.floor(rng.next() * kitPool.length)] ?? 'cluster';
    const [feat, count, w0, h0] = KIT_FEATURE[kit];
    const [fx, fy] = cellOf(plan.flags[i]);
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    let placed = 0;
    for (let tries = 0; placed < count && tries < 200; tries++) {
      const p: Pt = [rng.range(Math.min(...xs), Math.max(...xs)), rng.range(Math.min(...ys), Math.max(...ys))];
      if (!inPolygon(p, poly)) continue;
      const [cx, cy] = cellOf(p);
      if (Math.hypot(cx - fx, cy - fy) < 3) continue;
      const [w, h] = rng.chance(0.3) ? [h0, w0] : [w0, h0];
      let ok = true;
      for (let y = cy; y < cy + h && ok; y++) for (let x = cx; x < cx + w; x++) if (!free(x, y)) { ok = false; break; }
      if (!ok) continue;
      for (let y = cy; y < cy + h; y++) for (let x = cx; x < cx + w; x++) sketch.features[idx(x, y)] = feat;
      placed++;
    }
  });

  // markers
  const mk = (kind: SketchMarker['kind'], p: Pt, params?: SketchMarker['params']) => {
    const m: SketchMarker = { kind, x: Math.round(((p[0] + HALF) / C) * 100) / 100, y: Math.round(((p[1] + HALF) / C) * 100) / 100 };
    if (params) m.params = params;
    sketch.markers.push(m);
  };
  plan.flags.forEach((f, i) => {
    const area = plan.areas[i];
    const xs = area.map((p) => p[0]), ys = area.map((p) => p[1]);
    const mu2 = ((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))) / 1e6;
    mk('capture_point', f, { name: `Flag ${i + 1}`, radius: Math.min(1400, Math.max(256, Math.round(Math.sqrt((mu2 * 1e6) / Math.PI) * 0.8))), owner: '0', time: 15 });
  });
  plan.teams.forEach((t, i) => t.slots.forEach((s) => mk('mp_start', s, { team: `Team ${i + 1}` })));
  return { sketch, plan };
}
