/**
 * The ground of an imported place, as the Streets tool makes it: a network of streets (carriageway, kerb and pavement as
 * displacements, rounded corners at junctions, lane paint) with the lots and blocks between them, every displacement sharing its
 * edges with the next. A street runs round the edge of the play area so that all the blocks are closed and the whole inside is one
 * connected surface; beyond it lies the layout's own terrain.
 */
import { addGround } from '../gen/groundMap.ts';
import { buildGroundBudget, type GroundNetwork, type GroundPatch } from '../gen/groundMesh.ts';
import { addStreet, defaultStreet, emptyNetwork, mergeNodes, removeStreet, splitEdge, streetLine } from '../gen/streetNet.ts';
import type { VmfDocument } from '../vmf/map.ts';
import { CELL, across, lineDistance, type Layout, type XY } from './model.ts';

/** A street's ground by the width of the road it is made from: half the carriageway, and the kerb and pavement beside it. */
export const profileFor = (width: number) => ({ half: Math.max(88, width / 2), kerb: 8, kerbH: 8, pave: Math.max(64, Math.min(96, width * 0.3)) });
/** How far from its centre line a street's ground reaches. */
export const footprint = (width: number): number => { const p = profileFor(width); return p.half + p.kerb + p.pave; };
/** The width of the street round the edge. */
/** The ground past the sheet (as in build.ts). */
const APRON = 1024;
export const RING_WIDTH = 240;
/** How much the generator's ground is lowered: its pavement stands at the kerb's height, and the layout's ground is at 0. */
export const LOWER = 8;

export const inPolygon = (poly: XY[], x: number, y: number): boolean => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if ((poly[i][1] > y) !== (poly[j][1] > y) && x < ((poly[j][0] - poly[i][0]) * (y - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) inside = !inside;
  return inside;
};

/** The parts of a line inside a polygon, each ending exactly on the polygon where the line leaves it. */
function within(pts: XY[], poly: XY[]): XY[][] {
  const out: XY[][] = [];
  let run: XY[] = [];
  const edge = (a: XY, b: XY): XY => {
    // a is inside, b is not (or the other way round): the point on the line between them where the polygon is crossed.
    let lo = a, hi = b;
    for (let i = 0; i < 12; i++) { const m: XY = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2]; if (inPolygon(poly, m[0], m[1]) === inPolygon(poly, a[0], a[1])) lo = m; else hi = m; }
    return lo;
  };
  let prev: XY | null = null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 48));
    for (let s = i === 1 ? 0 : 1; s <= steps; s++) {
      const p: XY = [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps];
      const inside = inPolygon(poly, p[0], p[1]);
      if (inside) {
        if (!run.length && prev) run.push(edge(p, prev));
        run.push(p);
      } else if (run.length) {
        run.push(edge(prev!, p));
        out.push(run);
        run = [];
      }
      prev = p;
    }
  }
  if (run.length) out.push(run);
  return out.filter((r) => r.length > 1);
}

/** Whether any water lies inside the outline (the street ground would cover it: such a place keeps its painted roads). */
function wetInside(l: Layout, poly: XY[]): boolean {
  const n = across(l), water = new Set(l.areas.filter((a) => a.fill === 'water').map((a) => a.id));
  if (!water.size) return false;
  for (let c = 0; c < n * n; c++) {
    if (!water.has(l.cells[c])) continue;
    if (inPolygon(poly, -l.size / 2 + ((c % n) + 0.5) * CELL, -l.size / 2 + (((c / n) | 0) + 0.5) * CELL)) return true;
  }
  return false;
}

/** The network of an imported place: the street round the edge and the roads inside it. Null when there is nothing to make it of. */
export function streetsOf(l: Layout): GroundNetwork | null {
  const ring = l.imported?.outline;
  if (!l.show.roads || !ring || ring.length < 8 || wetInside(l, ring)) return null;
  const roads = l.imported!.roads.filter((r) => r.kind === 'road' && r.pts.length > 1);
  if (!roads.length) return null;
  const net = emptyNetwork();
  net.cornerRadius = 200;
  net.lotDepth = 480;
  net.lotRise = 0;
  net.driveways = undefined;
  net.crown = 2;
  const make = (pts: XY[], width: number, name: string, centre: 'dash' | 'none') => {
    try {
      if (addStreet(net, pts, { ...defaultStreet(), size: 'residential', condition: 'worn', centre, name }, 110) < 0) return;
    } catch { return; }
    // (A street that is split later passes its profile on, so each is given its own as it goes in.)
    for (const e of net.edges) if (e.name === name) e.profile = profileFor(width);
  };
  // The street round the edge goes in first, as four quarters joined at their ends; the roads then join it where they reach it.
  const q = ring.length >> 2;
  for (let k = 0; k < 4; k++) make([...ring.slice(k * q, k === 3 ? ring.length : (k + 1) * q + 1), ...(k === 3 ? [ring[0]] : [])], RING_WIDTH, `ring-${k}`, 'none');
  // A second street runs round the edge of the sheet, joined to the first by four streets across the out of bounds ground between
  // them: all of that ground is made by the generator too, so the whole of the ground is one surface with its vertices shared.
  // (A rounded square out to the edge of the ground the map has, the apron included: no terrain is left to meet it, so there is
  // no seam anywhere but the very rim.)
  const e = l.size / 2 + APRON - 200, corner = 1200, b0 = e - corner, N = 96, outer: XY[] = [];
  const sdf = (x: number, y: number) => Math.hypot(Math.max(Math.abs(x) - b0, 0), Math.max(Math.abs(y) - b0, 0)) + Math.min(Math.max(Math.abs(x) - b0, Math.abs(y) - b0), 0) - corner;
  for (let k = 0; k < N; k++) {
    const t = (k / N) * Math.PI * 2, c = Math.cos(t), sn = Math.sin(t);
    let lo = 0, hi = e * 1.5;
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (sdf(c * mid, sn * mid) < 0) lo = mid; else hi = mid; }
    outer.push([c * lo, sn * lo]);
  }
  const o = outer.length >> 2;
  for (let k = 0; k < 4; k++) make(Array.from({ length: o + 1 }, (_, i) => outer[(k * o + i) % outer.length]), RING_WIDTH, `outer-${k}`, 'none');
  for (let k = 0; k < 4; k++) make([ring[k * q], outer[k * o]], RING_WIDTH, `cross-${k}`, 'none');
  // A road that ran to the edge of what was exported goes on to the street round the edge (as it would have, past the box).
  const [bx, by] = l.imported!.box ?? [Infinity, Infinity];
  const toRing = (pts: XY[], at: 0 | 1): XY[] => {
    const e = at ? pts[pts.length - 1] : pts[0], f = at ? pts[pts.length - 2] : pts[1];
    if (Math.abs(e[0]) < bx - 60 && Math.abs(e[1]) < by - 60) return pts;
    const len = Math.hypot(e[0] - f[0], e[1] - f[1]) || 1, dx = (e[0] - f[0]) / len, dy = (e[1] - f[1]) / len;
    let p: XY = e;
    for (let d = 48; d <= 4000; d += 48) { const n: XY = [e[0] + dx * d, e[1] + dy * d]; if (!inPolygon(ring, n[0], n[1])) { p = n; break; } p = n; }
    return at ? [...pts, p] : [p, ...pts];
  };
  const closed = [...ring, ring[0]];
  // The runs of road inside the edge, before they are made into streets.
  const runs: { pts: XY[]; width: number; name: string }[] = [];
  roads.forEach((r, i) => within(r.pts, ring).forEach((run, j) => {
    // A road that only runs alongside the street round the edge, close to it, leaves a sliver of a block that no lots fit in.
    const near = run.filter((q) => lineDistance(closed, q[0], q[1]) < footprint(RING_WIDTH) + footprint(r.width) + 220).length;
    if (run.length > 2 && near > run.length * 0.5) return;
    runs.push({ pts: run, width: r.width, name: `osm${i}_${j}` });
  }));
  // A road that meets the street round the edge at a shallow angle would run alongside it for a stretch, their ground on top of each
  // other: its end is cut back until it is clear of it (it ends there instead), unless it comes to the street at a steep angle.
  for (const r of runs) {
    for (const at of [0, 1] as const) {
      for (let guard = 0; guard < 50 && r.pts.length >= 2; guard++) {
        const e = at ? r.pts[r.pts.length - 1] : r.pts[0], f = at ? r.pts[r.pts.length - 2] : r.pts[1];
        const clear = footprint(RING_WIDTH) + footprint(r.width) + 260;
        if (lineDistance(closed, e[0], e[1]) >= clear) break;
        // Steep: the road's direction against the street's, at the nearest point of the street.
        let tangent = 0, bestD = Infinity;
        for (let m = 0; m < ring.length; m++) {
          const a = ring[m], b = ring[(m + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((e[0] - a[0]) * dx + (e[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
          const d = Math.hypot(a[0] + dx * t - e[0], a[1] + dy * t - e[1]);
          if (d < bestD) { bestD = d; tangent = Math.atan2(dy, dx); }
        }
        const dir = Math.atan2(e[1] - f[1], e[0] - f[0]), across = Math.abs(Math.sin(dir - tangent));
        if (across > 0.8) break;
        if (at) r.pts.pop(); else r.pts.shift();
      }
    }
  }
  // Thinned (the curve is smooth through what is left), but a point where another road touches or crosses is kept: that is a junction.
  const others = (self: number) => runs.filter((_, k) => k !== self);
  runs.forEach((r, k) => {
    const rest = others(k);
    const junction = (q: XY) => rest.some((o) => lineDistance(o.pts, q[0], q[1]) < 36);
    const out: XY[] = [r.pts[0]];
    for (let m = 1; m < r.pts.length - 1; m++) if (junction(r.pts[m]) || Math.hypot(r.pts[m][0] - out[out.length - 1][0], r.pts[m][1] - out[out.length - 1][1]) >= 320) out.push(r.pts[m]);
    out.push(r.pts[r.pts.length - 1]);
    r.pts = out;
  });
  // A road's end that comes to another road is put exactly on it, so that the two meet in a junction.
  runs.forEach((r, k) => {
    for (const at of [0, 1] as const) {
      const e = at ? r.pts[r.pts.length - 1] : r.pts[0];
      let best: { d: number; q: XY } | null = null;
      for (const o of others(k)) {
        for (let m = 1; m < o.pts.length; m++) {
          const [ax, ay] = o.pts[m - 1], [bx, by] = o.pts[m], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((e[0] - ax) * dx + (e[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
          const q: XY = [ax + dx * t, ay + dy * t], d = Math.hypot(q[0] - e[0], q[1] - e[1]);
          if (d < 220 && (!best || d < best.d)) best = { d, q };
        }
      }
      if (best && best.d > 1) { if (at) r.pts[r.pts.length - 1] = best.q; else r.pts[0] = best.q; }
    }
  });
  for (const r of runs) {
    let pts = r.pts;
    if (pts.length < 2) continue;
    pts = toRing(toRing(pts, 0), 1);
    if (Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) >= 500) make(pts, r.width, r.name, r.width >= 300 ? 'dash' : 'none');
  }
  joinEnds(net);
  // A street that touches none of the others, nor the street round the edge, lies in the middle of a block and would be covered by
  // the block's ground: it is left out.
  {
    const first = net.edges.find((e) => e.name === 'ring-0');
    const seen = new Set<number>(first ? [first.a] : []);
    for (let grew = true; grew;) { grew = false; for (const e of net.edges) if (seen.has(e.a) !== seen.has(e.b)) { seen.add(e.a); seen.add(e.b); grew = true; } }
    for (let i = net.edges.length - 1; i >= 0; i--) if (!seen.has(net.edges[i].a)) removeStreet(net, i);
  }
  return net.edges.length > 2 ? net : null;
}

/**
 * A street's end that lies on another street (that other was put in after it, passing through its end) is made a junction:
 * the other is split there and the end joins the new node. Repeated, since each join changes the streets.
 */
function joinEnds(net: GroundNetwork): void {
  for (let guard = 0; guard < 200; guard++) {
    const degree = new Map<number, number>();
    for (const e of net.edges) { degree.set(e.a, (degree.get(e.a) ?? 0) + 1); degree.set(e.b, (degree.get(e.b) ?? 0) + 1); }
    let done = true;
    for (const [node, d] of degree) {
      if (d !== 1) continue;
      const own = net.edges.findIndex((e) => e.a === node || e.b === node), p = net.nodes[node];
      let best: { d: number; edge: number; seg: number; at: XY } | null = null, nearNode: { d: number; node: number } | null = null;
      net.nodes.forEach((n, k) => { const dd = Math.hypot(n[0] - p[0], n[1] - p[1]); if (k !== node && dd < 200 && (degree.get(k) ?? 0) >= 2 && (!nearNode || dd < nearNode.d)) nearNode = { d: dd, node: k }; });
      net.edges.forEach((_, ei) => {
        if (ei === own) return;
        const line = streetLine(net, ei);
        for (let m = 0; m + 1 < line.length; m++) {
          const [ax, ay] = line[m], [bx, by] = line[m + 1], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
          const q: XY = [Math.round(ax + dx * t), Math.round(ay + dy * t)], dd = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (dd < 200 && (!best || dd < best.d)) best = { d: dd, edge: ei, seg: m, at: q };
        }
      });
      const near = nearNode as { d: number; node: number } | null, onEdge = best as { d: number; edge: number; seg: number; at: XY } | null;
      if (near && (!onEdge || near.d <= onEdge.d + 60)) mergeNodes(net, node, near.node);
      else if (onEdge) mergeNodes(net, node, splitEdge(net, onEdge.edge, onEdge.seg, onEdge.at));
      else continue;
      done = false;
      break;
    }
    if (done) return;
  }
}

/** The patches that are kept: all of them, so that the whole ground is one connected surface. */
export const keep = (_p: GroundPatch): boolean => true;

/** What the street ground covers, for sinking the terrain under it. */
export interface StreetPlan {
  net: GroundNetwork;
  /** Whether a point lies under a street patch; and whether it lies well under them (further than `DEEP` from their edge). */
  under: (x: number, y: number) => boolean;
  deep: (x: number, y: number) => boolean;
}
const GRID = 32, DEEP = 64;

/** The network and what it covers, or null when there is none or the generator cannot build it. */
export function planStreets(l: Layout): StreetPlan | null {
  const net = streetsOf(l);
  if (!net) return null;
  let patches: GroundPatch[];
  try { patches = buildGroundBudget(net, 3000).patches.filter(keep); } catch { return null; }
  if (!patches.length) return null;
  const half = l.size / 2 + APRON + 512, n = Math.ceil((half * 2) / GRID), mask = new Uint8Array(n * n);
  for (const p of patches) {
    const xs = p.corners.map((c) => c.x), ys = p.corners.map((c) => c.y);
    const i0 = Math.max(0, Math.floor((Math.min(...xs) + half) / GRID)), i1 = Math.min(n - 1, Math.ceil((Math.max(...xs) + half) / GRID));
    const j0 = Math.max(0, Math.floor((Math.min(...ys) + half) / GRID)), j1 = Math.min(n - 1, Math.ceil((Math.max(...ys) + half) / GRID));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = -half + (i + 0.5) * GRID, y = -half + (j + 0.5) * GRID;
      let sign = 0, inside = true;
      for (let k = 0; k < 4 && inside; k++) {
        const a = p.corners[k], b = p.corners[(k + 1) % 4], c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
        if (Math.abs(c) < 1e-6) continue;
        const t = c > 0 ? 1 : -1;
        if (sign && t !== sign) inside = false;
        sign = t;
      }
      if (inside) mask[j * n + i] = 1;
    }
  }
  const under = (x: number, y: number): boolean => {
    const i = Math.floor((x + half) / GRID), j = Math.floor((y + half) / GRID);
    return i >= 0 && j >= 0 && i < n && j < n && mask[j * n + i] === 1;
  };
  const deep = (x: number, y: number): boolean => under(x, y) && [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].every(([dx, dy]) => under(x + dx * DEEP, y + dy * DEEP));
  return { net, under, deep };
}

/** The ground's displacements and paint, in a map's own frame (the middle at 0), with lamps and the like along the streets. */
export function addStreets(doc: VmfDocument, net: GroundNetwork): number {
  return addGround(doc, net, { dress: true, budget: 3000, lower: LOWER, keep }).brushes;
}
