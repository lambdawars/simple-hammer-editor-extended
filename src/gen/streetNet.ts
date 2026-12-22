/**
 * Editing a street network as data: adding a street through points (joining existing streets at their ends or part way along
 * them, which splits the street there), removing one, finding what lies under a point. Pure.
 */
import type { CentreMarking, Condition, GroundEdge, GroundNetwork } from './groundMesh.ts';
import { groundProfile } from './streetWidths.ts';

export type XY = [number, number];

export function emptyNetwork(): GroundNetwork {
  return {
    nodes: [], edges: [], lotDepth: 840, verge: 64, lotRise: 12, riseWidth: 240, chord: 1500, tolerance: 3, cornerRadius: 400, crown: 3,
    driveways: { lotWidth: 1100, width: 144, wing: 36 },
  };
}

export interface NewStreet {
  size: string;
  condition: Condition;
  centre: CentreMarking;
  crosswalks: boolean;
  name?: string;
}

export const defaultStreet = (): NewStreet => ({ size: 'residential-parked', condition: 'worn', centre: 'dash', crosswalks: false });

/** The points a street passes through, end to end. */
export function streetLine(net: GroundNetwork, i: number): XY[] {
  const e = net.edges[i];
  return [[net.nodes[e.a][0], net.nodes[e.a][1]], ...(e.via ?? []), [net.nodes[e.b][0], net.nodes[e.b][1]]];
}

export type Snap = { kind: 'node'; node: number; at: XY } | { kind: 'edge'; edge: number; seg: number; at: XY } | { kind: 'none'; at: XY };

/** What lies under a point: a node (a street's end or a junction) within `tol`, else a street's centre line within `tol`, else nothing. */
export function snapPoint(net: GroundNetwork, p: XY, tol: number, skipEdge = -1): Snap {
  let best: { d: number; node: number } | null = null;
  net.nodes.forEach((n, i) => {
    const d = Math.hypot(n[0] - p[0], n[1] - p[1]);
    if (d <= tol && (!best || d < best.d)) best = { d, node: i };
  });
  if (best) { const n = net.nodes[(best as { node: number }).node]; return { kind: 'node', node: (best as { node: number }).node, at: [n[0], n[1]] }; }
  let hit: { d: number; edge: number; seg: number; at: XY } | null = null;
  net.edges.forEach((_, ei) => {
    if (ei === skipEdge) return;
    const line = streetLine(net, ei);
    for (let k = 0; k + 1 < line.length; k++) {
      const [ax, ay] = line[k], [bx, by] = line[k + 1];
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2));
      const q: XY = [ax + dx * t, ay + dy * t];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      // Near a segment's end the point is that end's own: leave it to the street's points (a node is handled above).
      if (d <= tol && (!hit || d < hit.d)) hit = { d, edge: ei, seg: k, at: [Math.round(q[0]), Math.round(q[1])] };
    }
  });
  const h = hit as { edge: number; seg: number; at: XY } | null;
  return h ? { kind: 'edge', edge: h.edge, seg: h.seg, at: h.at } : { kind: 'none', at: [Math.round(p[0]), Math.round(p[1])] };
}

/** Splits street `edge` at a point on its segment `seg`: two streets meeting at a new node. Returns the new node. */
export function splitEdge(net: GroundNetwork, edge: number, seg: number, at: XY): number {
  const e = net.edges[edge];
  const via = e.via ?? [];
  const node = net.nodes.length;
  net.nodes.push([at[0], at[1]]);
  // The street's points: via[0..seg-1] come before the new node, via[seg..] after (segment k runs from point k to k+1 of the line).
  // A bend at the split point itself becomes the node.
  const near = (q: XY) => Math.hypot(q[0] - at[0], q[1] - at[1]) < 10;
  const before = via.slice(0, seg).filter((q) => !near(q)), after = via.slice(seg).filter((q) => !near(q));
  const second: GroundEdge = { ...structuredClone(e), a: node, via: after.length ? after : undefined };
  e.b = node;
  e.via = before.length ? before : undefined;
  delete e.repaves;
  delete second.repaves;
  // (Lot boundaries are distances along the whole street: they do not carry over to its halves.)
  delete e.lotCuts;
  delete second.lotCuts;
  net.edges.push(second);
  return node;
}

/** Where segment p→q crosses segment a→b (both ends excluded within `margin` of the ends), as distances along p→q, or null. */
function cross(p: XY, q: XY, a: XY, b: XY): { t: number; at: XY } | null {
  const rx = q[0] - p[0], ry = q[1] - p[1], sx = b[0] - a[0], sy = b[1] - a[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((a[0] - p[0]) * sy - (a[1] - p[1]) * sx) / den;
  const u = ((a[0] - p[0]) * ry - (a[1] - p[1]) * rx) / den;
  // The street's own ends are not crossings; a crossing exactly at an existing bend counts once (the segment that starts there).
  if (t <= 0 || t >= 1 || u < 0 || u >= 1) return null;
  return { t, at: [Math.round(p[0] + rx * t), Math.round(p[1] + ry * t)] };
}

/**
 * Adds a street through the points (two at least). The first and last join a street's end, or a point part way along a
 * street (which is split there), or become new ends. Points between them bend the street. Where the street crosses another it
 * is cut into streets that meet at the crossing (and the one it crosses is split there too). Returns the first new street's
 * index, or -1 when the points are too few or the same.
 */
export function addStreet(net: GroundNetwork, points: XY[], street: NewStreet, snapTol = 120): number {
  const pts: XY[] = [];
  for (const p of points) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 8) pts.push([Math.round(p[0]), Math.round(p[1])]);
  if (pts.length < 2) return -1;
  // The crossings with the streets there are now, along the new street's own points (ends that join a street are not crossings).
  const first = pts[0], last = pts[pts.length - 1];
  const crossings: { seg: number; t: number; at: XY }[] = [];
  for (let k = 0; k + 1 < pts.length; k++) {
    for (let ei = 0; ei < net.edges.length; ei++) {
      const line = streetLine(net, ei);
      for (let m = 0; m + 1 < line.length; m++) {
        const c = cross(pts[k], pts[k + 1], line[m], line[m + 1]);
        if (!c) continue;
        if (Math.hypot(c.at[0] - first[0], c.at[1] - first[1]) < snapTol || Math.hypot(c.at[0] - last[0], c.at[1] - last[1]) < snapTol) continue;
        crossings.push({ seg: k, ...c });
      }
    }
  }
  crossings.sort((x, y) => x.seg - y.seg || x.t - y.t);
  // Nodes along the new street, in order, with the points between them.
  const end = (p: XY, tol: number): number => {
    const s = snapPoint(net, p, tol);
    if (s.kind === 'node') return s.node;
    if (s.kind === 'edge') return splitEdge(net, s.edge, s.seg, s.at);
    net.nodes.push([p[0], p[1]]);
    return net.nodes.length - 1;
  };
  const stops: { node: number; at: XY; seg: number }[] = [];
  // The ends first (their splits do not move the crossings, which are already worked out), then each crossing by its point on the street.
  const startNode = end(first, snapTol), endNode = end(last, snapTol);
  stops.push({ node: startNode, at: first, seg: -1 });
  for (const c of crossings) {
    const node = end(c.at, 6);
    if (stops.some((x) => x.node === node)) continue;
    stops.push({ node, at: c.at, seg: c.seg });
  }
  stops.push({ node: endNode, at: last, seg: pts.length });
  if (stops.length === 2 && startNode === endNode && pts.length < 4) return -1;
  // A piece of street between two stops passes through the points that lie between them.
  const firstIndex = net.edges.length;
  const pieces = stops.length - 1;
  for (let i = 0; i < pieces; i++) {
    const from = stops[i], to = stops[i + 1];
    const via = pts.filter((_, k) => k > from.seg && k <= to.seg && k > 0 && k < pts.length - 1);
    const n = net.edges.length + 1;
    net.edges.push({
      a: from.node, b: to.node, via: via.length ? via : undefined, profile: groundProfile(street.size), size: street.size,
      name: street.name ?? (pieces > 1 ? `Street ${firstIndex + 1}${String.fromCharCode(97 + i)}` : `Street ${n}`), condition: street.condition, centre: street.centre, crosswalks: street.crosswalks,
    });
  }
  return firstIndex;
}

/** Moves a node (every street at it follows). */
export function moveNode(net: GroundNetwork, node: number, at: XY): void {
  const n = net.nodes[node];
  net.nodes[node] = n.length > 2 ? [at[0], at[1], n[2]] as GroundNetwork['nodes'][number] : [at[0], at[1]];
}

/** Moves one of a street's points between its ends. */
export function moveVia(net: GroundNetwork, edge: number, k: number, at: XY): void {
  const via = net.edges[edge].via;
  if (via?.[k]) via[k] = [at[0], at[1]];
}

/** Adds a point to a street on its segment `seg` (segment k runs from point k to k+1 of the street's line). */
export function insertVia(net: GroundNetwork, edge: number, seg: number, at: XY): number {
  const e = net.edges[edge];
  const via = e.via ?? (e.via = []);
  via.splice(seg, 0, [Math.round(at[0]), Math.round(at[1])]);
  return seg;
}

export function removeVia(net: GroundNetwork, edge: number, k: number): void {
  const e = net.edges[edge];
  e.via?.splice(k, 1);
  if (e.via && !e.via.length) delete e.via;
}

/**
 * Joins node `from` into node `into` (a street end dropped on another): the streets at `from` now meet at `into`. A street
 * that would start and end at the same node with no bend is dropped. The node numbers above `from` shift down.
 */
export function mergeNodes(net: GroundNetwork, from: number, into: number): void {
  if (from === into) return;
  for (const e of net.edges) { if (e.a === from) e.a = into; if (e.b === from) e.b = into; }
  net.edges = net.edges.filter((e) => !(e.a === e.b && (e.via?.length ?? 0) < 2));
  net.nodes.splice(from, 1);
  for (const e of net.edges) { if (e.a > from) e.a--; if (e.b > from) e.b--; }
}

/** Removes a street, and the nodes only it used. */
export function removeStreet(net: GroundNetwork, i: number): void {
  net.edges.splice(i, 1);
  const used = new Set<number>();
  for (const e of net.edges) { used.add(e.a); used.add(e.b); }
  const remap = new Map<number, number>();
  const nodes: GroundNetwork['nodes'] = [];
  net.nodes.forEach((n, k) => { if (used.has(k)) { remap.set(k, nodes.length); nodes.push(n); } });
  net.nodes = nodes;
  for (const e of net.edges) { e.a = remap.get(e.a)!; e.b = remap.get(e.b)!; }
}

/** Changes a street's size (its profile follows, keeping a side's own pavement override). */
export function setStreetSize(net: GroundNetwork, i: number, size: string): void {
  const e = net.edges[i];
  const old = e.profile;
  e.size = size;
  e.profile = { ...groundProfile(size), ...(old?.left ? { left: old.left } : {}), ...(old?.right ? { right: old.right } : {}) };
}

/** Counts each node's streets; a node with one street is an end, with three or more a junction. */
export function nodeDegrees(net: GroundNetwork): number[] {
  const d = net.nodes.map(() => 0);
  for (const e of net.edges) { d[e.a]++; d[e.b]++; }
  return d;
}
