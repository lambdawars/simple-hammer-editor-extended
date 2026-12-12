/**
 * Lots of a street network, as logical parcels (no geometry of their own: the ground under them is the generator's patches).
 * A lot along a street is a slot on one side of it (the driveways' slots), as deep as the lot ground reaches; a block's middle
 * is one lot too. Each has a stable id, an outline and (when it was given something) settings kept in the network, so it can
 * be selected, edited in isolation, built on, and grouped into capture zones.
 */
import { Vector2 } from 'three';
import { defaultProfile, lotStretches, type GroundNetwork, type GroundResult, type LotSettings, type LotType } from './groundMesh.ts';
import { groundAt } from './streetDress.ts';

export interface Parcel {
  /** `edge:side:slot` for a lot along a street, `core:x:y` for a block's middle. */
  id: string;
  kind: 'frontage' | 'core';
  edge: number;
  side: 'L' | 'R' | null;
  slot: number;
  /** Counter-clockwise outline; for a frontage lot its front edge is first. */
  poly: Vector2[];
  centre: Vector2;
  /** Along the street at the lot's middle, and away from the street. */
  tangent: Vector2;
  out: Vector2;
  width: number;
  depth: number;
  area: number;
  /** A frontage lot's front edge (on the pavement's edge) and back edge, in the street's direction. */
  front?: [Vector2, Vector2];
  back?: [Vector2, Vector2];
}

export const LOT_TYPES: { id: LotType; label: string; colour: string; note: string }[] = [
  { id: 'house', label: 'House', colour: '#e8b04a', note: 'A house on the lot, with a driveway' },
  { id: 'yard', label: 'Yard', colour: '#7bc67b', note: 'Open ground: a garden or a block\'s middle' },
  { id: 'park', label: 'Park', colour: '#3fa05a', note: 'Public green: no driveway' },
  { id: 'plaza', label: 'Plaza', colour: '#9ab4d8', note: 'Paved public square: no driveway' },
  { id: 'parking', label: 'Parking', colour: '#a0a0a8', note: 'Car park: no driveway' },
  { id: 'empty', label: 'Empty', colour: '#d86060', note: 'Left empty' },
];
export const lotTypeOf = (p: Parcel, s?: LotSettings): LotType => s?.type ?? (p.kind === 'core' ? 'yard' : 'house');

/** The colours of the capture zones (zone 1 first). */
export const ZONE_COLOURS = ['#ff5a5a', '#4aa3ff', '#ffd23f', '#5be37d', '#c77dff', '#ff9a3c', '#3fe0d0', '#ff7ac8', '#a3d63f', '#8c8cff', '#e0b080', '#60c0a0'];

const area = (p: Vector2[]): number => p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + (q.x * r.y - r.x * q.y); }, 0) / 2;
const ccw = (p: Vector2[]): Vector2[] => (area(p) < 0 ? [...p].reverse() : p);

/** The convex hull of some points (counter-clockwise). */
export function hull(points: Vector2[]): Vector2[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cr = (o: Vector2, a: Vector2, b: Vector2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Vector2[] = [], up: Vector2[] = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of [...pts].reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

export function inPolygon(poly: Vector2[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Every lot of a built network: the slots along each street side that the lot ground reaches, and each block's middle. */
export function parcelsOf(net: GroundNetwork, g: GroundResult): Parcel[] {
  const out: Parcel[] = [];
  const lotW = net.lotWidth ?? net.driveways?.lotWidth ?? 1100, lotDepth = net.lotDepth ?? 480;
  for (const s of g.streets) {
    const rows = s.rows;
    if (rows.length < 2) continue;
    const prof = net.edges[s.edge].profile ?? defaultProfile();
    const cum = [0];
    for (let k = 1; k < rows.length; k++) cum.push(cum[k - 1] + rows[k].C.distanceTo(rows[k - 1].C));
    const total = cum[cum.length - 1];
    for (const side of ['L', 'R'] as const) {
      const sideProf = side === 'L' ? prof.left : prof.right;
      const kerb = Math.max(6, sideProf?.kerb ?? prof.kerb), pave = Math.max(10, sideProf?.pave ?? prof.pave);
      /** The pavement's outer edge at a distance along the street, and the way out from the street there. */
      const frontAt = (arc: number) => {
        let k = 0;
        while (k + 2 < cum.length && cum[k + 1] < arc) k++;
        const t = Math.max(0, Math.min(1, (arc - cum[k]) / ((cum[k + 1] - cum[k]) || 1)));
        const edge = rows[k][side].clone().lerp(rows[k + 1][side], t), c = rows[k].C.clone().lerp(rows[k + 1].C, t);
        const outDir = edge.clone().sub(c).normalize();
        return { p: edge.addScaledVector(outDir, kerb + pave), out: outDir, tangent: rows[k + 1].C.clone().sub(rows[k].C).normalize() };
      };
      // The same stretches the driveways use.
      for (const { n, a0, a1, mid: sc } of lotStretches(net.edges[s.edge].lotCuts?.[side], side, lotW, total)) {
        const own = net.lots?.[`${s.edge}:${side}:${n}`]?.depth;
        const f0 = frontAt(a0), f1 = frontAt(a1), fm = frontAt(sc);
        // How deep the lot ground goes: probe in from three places along the front while it is lawn or lot.
        let depth = Infinity;
        for (const t of [0.15, 0.5, 0.85]) {
          const p = f0.p.clone().lerp(f1.p, t), o = f0.out.clone().lerp(f1.out, t).normalize();
          let d = 0;
          // (A lot given its own depth may reach into the open ground in the block's middle.)
          const limit = own ?? lotDepth + 60;
          for (let r = 14; r <= limit; r += 30) {
            const hit = groundAt(g.patches, p.x + o.x * r, p.y + o.y * r);
            if (!hit || (hit.patch.kind !== 'verge' && hit.patch.kind !== 'lot' && !(own && hit.patch.kind === 'core'))) break;
            d = own && r + 30 > limit ? limit : r;
          }
          depth = Math.min(depth, d);
        }
        if (!isFinite(depth) || depth < 120) continue;
        const b0 = f0.p.clone().addScaledVector(f0.out, depth), b1 = f1.p.clone().addScaledVector(f1.out, depth);
        const poly = ccw([f0.p, f1.p, b1, b0]);
        const centre = poly.reduce((q, v) => q.add(v), new Vector2()).divideScalar(4);
        out.push({ id: `${s.edge}:${side}:${n}`, kind: 'frontage', edge: s.edge, side, slot: n, poly, centre, tangent: fm.tangent, out: fm.out, width: f0.p.distanceTo(f1.p), depth, area: Math.abs(area(poly)), front: [f0.p, f1.p], back: [b0, b1] });
      }
    }
  }
  // A block's middle: the core patches that touch, as one lot (outlined by their hull).
  const cores = g.patches.map((p, i) => ({ p, i })).filter((q) => q.p.kind === 'core');
  const parent = cores.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const at = new Map<string, number>();
  cores.forEach(({ p }, ci) => {
    for (const c of p.corners) {
      const key = `${Math.round(c.x)},${Math.round(c.y)}`;
      const other = at.get(key);
      if (other === undefined) at.set(key, ci); else parent[find(ci)] = find(other);
    }
  });
  const groups = new Map<number, Vector2[]>();
  cores.forEach(({ p }, ci) => { const r = find(ci); (groups.get(r) ?? groups.set(r, []).get(r)!).push(...p.corners); });
  for (const pts of groups.values()) {
    const poly = hull(pts);
    if (poly.length < 3) continue;
    const centre = poly.reduce((q, v) => q.add(v), new Vector2()).divideScalar(poly.length);
    const a = Math.abs(area(poly));
    out.push({ id: `core:${Math.round(centre.x / 256)}:${Math.round(centre.y / 256)}`, kind: 'core', edge: -1, side: null, slot: 0, poly, centre, tangent: new Vector2(1, 0), out: new Vector2(0, 1), width: Math.sqrt(a), depth: Math.sqrt(a), area: a });
  }
  return out;
}

// --- Changing lot boundaries --------------------------------------------------------------------------------

type Side = 'L' | 'R';
/** A street's length, as built. */
export function streetLength(g: GroundResult, edge: number): number {
  const rows = g.streets.find((s) => s.edge === edge)?.rows ?? [];
  let t = 0;
  for (let k = 1; k < rows.length; k++) t += rows[k].C.distanceTo(rows[k - 1].C);
  return t;
}

/** Renumbers the settings of one street side's lots (`to` gives the new number, or null to drop); returns the dropped ones. */
function renumber(net: GroundNetwork, edge: number, side: Side, to: (n: number) => number | null): LotSettings[] {
  const out: Record<string, LotSettings> = {}, dropped: LotSettings[] = [];
  for (const [id, s] of Object.entries(net.lots ?? {})) {
    const [e, d, n] = id.split(':');
    if (e !== String(edge) || d !== side) { out[id] = s; continue; }
    const m = to(Number(n));
    if (m === null) dropped.push(s); else out[`${edge}:${side}:${m}`] = s;
  }
  if (net.lots) net.lots = Object.keys(out).length ? out : undefined;
  return dropped;
}

/** A side's lot boundaries, set from its even slots the first time one is changed (lot `n` is then between cuts n and n+1). */
export function sideCuts(net: GroundNetwork, g: GroundResult, edge: number, side: Side): number[] {
  const e = net.edges[edge], have = e.lotCuts?.[side];
  if (have) return have;
  const slots = lotStretches(undefined, side, net.lotWidth ?? net.driveways?.lotWidth ?? 1100, streetLength(g, edge));
  if (!slots.length) return [];
  const cuts = [Math.round(slots[0].a0), ...slots.map((q) => Math.round(q.a1))];
  renumber(net, edge, side, (n) => (n >= slots[0].n ? n - slots[0].n : null));
  e.lotCuts = { ...e.lotCuts, [side]: cuts };
  return cuts;
}

/** The number a lot has once its side has boundaries of its own (see `sideCuts`). */
export function cutIndex(net: GroundNetwork, g: GroundResult, p: Parcel): number {
  if (net.edges[p.edge].lotCuts?.[p.side!]) return p.slot;
  const first = lotStretches(undefined, p.side!, net.lotWidth ?? net.driveways?.lotWidth ?? 1100, streetLength(g, p.edge))[0];
  return p.slot - (first?.n ?? 0);
}

export const MIN_LOT_WIDTH = 240;

/** Moves boundary `k` of a side, keeping the lots beside it at least `MIN_LOT_WIDTH` wide and off the junctions. */
export function moveCut(cuts: number[], k: number, to: number, total: number): void {
  const lo = k > 0 ? cuts[k - 1] + MIN_LOT_WIDTH : 300, hi = k + 1 < cuts.length ? cuts[k + 1] - MIN_LOT_WIDTH : total - 300;
  if (hi >= lo) cuts[k] = Math.round(Math.max(lo, Math.min(hi, to)));
}

/** Joins lots `from`..`to` of a side into one, which keeps the first one's settings; returns the settings the others had. */
export function mergeCuts(net: GroundNetwork, edge: number, side: Side, from: number, to: number): LotSettings[] {
  net.edges[edge].lotCuts![side]!.splice(from + 1, to - from);
  return renumber(net, edge, side, (n) => (n <= from ? n : n <= to ? null : n - (to - from)));
}

/** Halves lot `n` of a side; false when it is too narrow. */
export function splitCut(net: GroundNetwork, edge: number, side: Side, n: number): boolean {
  const cuts = net.edges[edge].lotCuts![side]!;
  if (cuts[n + 1] - cuts[n] < MIN_LOT_WIDTH * 2) return false;
  cuts.splice(n + 1, 0, Math.round((cuts[n] + cuts[n + 1]) / 2));
  renumber(net, edge, side, (m) => (m <= n ? m : m + 1));
  return true;
}

/**
 * Moves the settings given to lots over to the lots of a rebuilt network: by id when the lot is still about where it was, else to
 * the nearest lot of the same kind within 350 units. Settings with no lot left to hold them are dropped (their count is returned).
 */
export function reconcileLots(lots: Record<string, LotSettings> | undefined, parcels: Parcel[]): { lots: Record<string, LotSettings>; dropped: number } {
  const out: Record<string, LotSettings> = {};
  let dropped = 0;
  if (!lots) return { lots: out, dropped };
  const byId = new Map(parcels.map((p) => [p.id, p]));
  const left: [string, LotSettings][] = [];
  for (const [id, s] of Object.entries(lots)) {
    const p = byId.get(id);
    if (p && (Math.hypot(p.centre.x - s.at[0], p.centre.y - s.at[1]) < 500 || inPolygon(p.poly, s.at[0], s.at[1]))) out[id] = { ...s, at: [Math.round(p.centre.x), Math.round(p.centre.y)] };
    else left.push([id, s]);
  }
  const kind = (id: string) => (id.startsWith('core:') ? 'core' : 'frontage');
  for (const [id, s] of left) {
    let best: Parcel | null = null, bd = 350;
    for (const p of parcels) {
      if (out[p.id] || p.kind !== kind(id)) continue;
      const d = Math.hypot(p.centre.x - s.at[0], p.centre.y - s.at[1]);
      if (d < bd) { bd = d; best = p; }
    }
    if (best) out[best.id] = { ...s, at: [Math.round(best.centre.x), Math.round(best.centre.y)] }; else dropped++;
  }
  return { lots: out, dropped };
}

/** Groups lots into `n` zones by where they are (k-means over the lots' middles, weighted by their area): zone numbers by position, west to east. */
export function groupZones(parcels: Parcel[], n: number): Map<string, number> {
  const out = new Map<string, number>();
  if (!parcels.length || n < 1) return out;
  n = Math.min(n, parcels.length);
  // Seeds: farthest-point, from the lot nearest the middle.
  const mid = parcels.reduce((q, p) => q.add(p.centre), new Vector2()).divideScalar(parcels.length);
  const seeds: Vector2[] = [parcels.reduce((b, p) => (p.centre.distanceTo(mid) < b.centre.distanceTo(mid) ? p : b)).centre.clone()];
  while (seeds.length < n) {
    let far = parcels[0], fd = -1;
    for (const p of parcels) { const d = Math.min(...seeds.map((s) => s.distanceTo(p.centre))); if (d > fd) { fd = d; far = p; } }
    seeds.push(far.centre.clone());
  }
  let assign = parcels.map(() => 0);
  for (let it = 0; it < 25; it++) {
    assign = parcels.map((p) => { let best = 0, bd = Infinity; seeds.forEach((s, k) => { const d = s.distanceToSquared(p.centre); if (d < bd) { bd = d; best = k; } }); return best; });
    seeds.forEach((s, k) => {
      let w = 0, x = 0, y = 0;
      parcels.forEach((p, i) => { if (assign[i] === k) { w += p.area; x += p.centre.x * p.area; y += p.centre.y * p.area; } });
      if (w > 0) s.set(x / w, y / w);
    });
  }
  const order = seeds.map((s, k) => ({ k, s })).sort((a, b) => a.s.x - b.s.x || a.s.y - b.s.y).map((q) => q.k);
  parcels.forEach((p, i) => out.set(p.id, order.indexOf(assign[i]) + 1));
  return out;
}
