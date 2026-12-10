import { Vector2, Vector3 } from 'three';
import { nearestOnLine, offsetLine, roadLine, type RoadSpec } from './roads.ts';
import { streetEdge } from './streetGround.ts';

/**
 * Lots along streets. A street has a frontage on each side: the line where its pavement ends, which follows the
 * street round every bend. Lots are cut along it by width and reach back by depth, so on a curve they are wedges
 * (wider at the back round the outside of a bend, narrower on the inside) and every one faces the street. A lot
 * that would run into a street (its own or another), or into a lot already laid, is left out.
 */

export type LotKind = 'house' | 'townhouse';

export const LOT_KINDS: Record<LotKind, { label: string; width: number; depth: number }> = {
  house: { label: 'Detached houses', width: 640, depth: 768 },
  townhouse: { label: 'Townhouses', width: 384, depth: 512 },
};

export interface LotOptions {
  kind: LotKind;
  /** Along the street. */
  width: number;
  /** Back from the pavement. */
  depth: number;
  sides: 'both' | 'left' | 'right';
  /** Kept clear at the ends of each stretch (also leaves room at junctions). */
  margin: number;
}

export const defaultLots = (kind: LotKind = 'house'): LotOptions => ({ kind, ...LOT_KINDS[kind], sides: 'both', margin: 128 });

export interface Lot {
  road: number;
  /** +1: the road's left side, -1: its right. */
  side: 1 | -1;
  /** The lot's outline: its frontage, then its back. */
  poly: Vector2[];
  /** The stretch of frontage the lot has (its first and last point are the lot's front corners). */
  front: Vector2[];
  centre: Vector2;
  /** Along the street at the lot's middle, and away from the street. */
  tangent: Vector2;
  out: Vector2;
  width: number;
  depth: number;
  /** Height of the pavement's edge at the lot's middle. */
  z: number;
  /** The street in front of the lot, as a convex shape: what the buildings face. */
  street: Vector2[];
}

const v2 = (p: Vector3) => new Vector2(p.x, p.y);

/** The line along one side of a road where its pavement ends, with the centre line's height. */
export function frontage(road: RoadSpec, side: 1 | -1): Vector3[] {
  const line = roadLine(road);
  const off = offsetLine(line, side * streetEdge(road));
  return off.map((p, i) => new Vector3(p.x, p.y, line[i].z));
}

/** The direction away from the street at a point of a frontage line (index `i`). */
function outward(line: Vector3[], i: number, side: 1 | -1): Vector2 {
  const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
  const d = v2(b).sub(v2(a)).normalize();
  return new Vector2(-d.y, d.x).multiplyScalar(side);
}

/** The direction away from the street along a frontage segment (a lot's end points use it, so neighbours share their edge). */
function outwardSeg(line: Vector3[], i: number, side: 1 | -1): Vector2 {
  const d = v2(line[i + 1]).sub(v2(line[i])).normalize();
  return new Vector2(-d.y, d.x).multiplyScalar(side);
}

function area(poly: Vector2[]): number {
  let s = 0;
  poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]; s += a.x * b.y - b.x * a.y; });
  return s / 2;
}

function inside(poly: Vector2[], p: Vector2): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Points all round a polygon (corners and every `step` along its edges) and its middle. */
function samples(poly: Vector2[], step = 96): Vector2[] {
  const out: Vector2[] = [];
  const mid = poly.reduce((s, p) => s.add(p), new Vector2()).divideScalar(poly.length);
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / step));
    for (let k = 0; k < n; k++) out.push(a.clone().lerp(b, k / n));
  });
  out.push(mid);
  return out;
}

/** Position along a polyline by arc length, with the index of the segment it lies on. */
function along(line: Vector3[], cum: number[], s: number): { p: Vector3; i: number } {
  let i = 0;
  while (i + 2 < line.length && cum[i + 1] < s) i++;
  const len = cum[i + 1] - cum[i] || 1;
  return { p: line[i].clone().lerp(line[i + 1], Math.max(0, Math.min(1, (s - cum[i]) / len))), i };
}

/** The lots along the given roads (in the order of the roads, each side from the road's start to its end). */
export function layLots(roads: RoadSpec[], only: number[], o: LotOptions): Lot[] {
  const lots: Lot[] = [];
  // Every street's flat edge: lots keep out of it.
  const lines = roads.map((r) => (r.points.length >= 2 ? { line: roadLine(r), edge: streetEdge(r) } : null));
  const clear = (p: Vector2) => lines.every((l) => !l || (nearestOnLine(l.line, new Vector3(p.x, p.y, 0))?.d ?? Infinity) >= l.edge - 6);
  for (const index of only) {
    const road = roads[index];
    if (!road || road.points.length < 2) continue;
    for (const side of (o.sides === 'both' ? [1, -1] : o.sides === 'left' ? [1] : [-1]) as (1 | -1)[]) {
      const line = frontage(road, side);
      if (line.length < 2) continue;
      const cum = [0];
      for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + v2(line[i]).distanceTo(v2(line[i - 1])));
      const total = cum[cum.length - 1];
      for (let s0 = o.margin; s0 + o.width <= total - o.margin + 1e-6; s0 += o.width) {
        const a = along(line, cum, s0), b = along(line, cum, s0 + o.width);
        const pts = [a.p, ...line.slice(a.i + 1, b.i + 1), b.p];
        // Point k of the stretch is the frontage's vertex a.i + k (the ends lie on the segments a.i and b.i).
        const outs = pts.map((_, k) => (k === 0 ? outwardSeg(line, a.i, side) : k === pts.length - 1 ? outwardSeg(line, b.i, side) : outward(line, a.i + k, side)));
        const front = pts.map(v2);
        const back = front.map((p, k) => p.clone().addScaledVector(outs[k], o.depth));
        const poly = [...front, ...back.reverse()];
        // A lot must keep roughly its size (the inside of a tight bend squeezes it), stay off every street and clear
        // of the lots before it.
        if (Math.abs(area(poly)) < 0.7 * o.width * o.depth) continue;
        const mine = samples(poly);
        if (!mine.every(clear)) continue;
        const centreP = mine[mine.length - 1];
        if (lots.some((l) => inside(l.poly, centreP) || inside(poly, l.centre) || mine.some((p) => inside(l.poly, p.clone().lerp(centreP, 0.1))))) continue;
        const tangent = front[front.length - 1].clone().sub(front[0]).normalize();
        const out = new Vector2(-tangent.y, tangent.x).multiplyScalar(side);
        const f0 = front[0], f1 = front[front.length - 1];
        // The street in front: a strip from the frontage back towards the road's middle.
        const reach = streetEdge(road) + 64;
        const street = [f0.clone(), f1.clone(), f1.clone().addScaledVector(out, -reach), f0.clone().addScaledVector(out, -reach)];
        const mid = f0.clone().lerp(f1, 0.5);
        lots.push({
          road: index, side, poly, front, centre: mid.clone().addScaledVector(out, o.depth / 2), tangent, out,
          width: f0.distanceTo(f1), depth: o.depth, z: (a.p.z + b.p.z) / 2, street,
        });
      }
    }
  }
  return lots;
}

export interface FrontageHit {
  road: number;
  side: 1 | -1;
  /** The point on the frontage nearest the query, its height, the way along the street there and away from it. */
  at: Vector3;
  tangent: Vector2;
  out: Vector2;
  /** How far the query is from the frontage line. */
  d: number;
}

/**
 * The frontage nearest a point within `max` units, on the side the point is on (the side of the street it lies
 * outside of), or null. Used to turn a house to face the street and sit on its lot.
 */
export function nearestFrontage(roads: RoadSpec[], p: Vector2, max: number): FrontageHit | null {
  let best: FrontageHit | null = null;
  roads.forEach((road, index) => {
    if (road.points.length < 2) return;
    for (const side of [1, -1] as const) {
      const line = frontage(road, side);
      const near = nearestOnLine(line, new Vector3(p.x, p.y, 0));
      if (!near || near.d > max) continue;
      // Only the side the point is on: it must lie outwards from the frontage there.
      let seg = 0, bestD = Infinity;
      for (let i = 0; i + 1 < line.length; i++) {
        const d = nearestOnLine([line[i], line[i + 1]], new Vector3(p.x, p.y, 0))?.d ?? Infinity;
        if (d < bestD) { bestD = d; seg = i; }
      }
      const tangent = v2(line[seg + 1]).sub(v2(line[seg])).normalize();
      const out = new Vector2(-tangent.y, tangent.x).multiplyScalar(side);
      if (new Vector2(p.x - near.at.x, p.y - near.at.y).dot(out) < -8) continue;
      if (!best || near.d < best.d) best = { road: index, side, at: near.at, tangent, out, d: near.d };
    }
  });
  return best;
}
