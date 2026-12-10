import { Vector2, Vector3 } from 'three';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import { vecStr, type VmfDocument } from '../vmf/map.ts';
import { overlayKeys, MAX_OVERLAYS } from '../edit/overlays.ts';
import type { Arm, Condition, GroundNetwork, GroundPatch, GroundResult, StreetInfo } from './groundMesh.ts';

/**
 * The paint on the streets, and a note of what each street is. Markings are objects (a polyline, a width, a kind and the
 * condition of the road under it) laid out from the street graph, because only the generator knows where the centre
 * line, the stop bars and the crosswalks go; they become `info_overlay` entities with textures of their own
 * (`content/materials/she/road/`, made by `scripts/build-road-markings.py`), fresh, worn or faded. The note
 * (`she_ground` on an `info_target` per street) says which brushes make up each street and its condition, so the
 * detailing tool can dress worn streets more heavily than new ones.
 */

export type MarkingKind = 'dash' | 'double' | 'solid' | 'edge' | 'stop' | 'crosswalk' | 'seam' | 'sidewalk';

export interface Marking {
  kind: MarkingKind;
  edge: number;
  /** The line the paint runs along (the overlay's long axis). */
  points: Vector2[];
  /** Across the line, in units. */
  width: number;
  /** The road's condition under each chord of the line. */
  conditions: Condition[];
  /** Which to keep when the map's overlay budget runs out (higher survives). */
  priority: number;
  /** A sidewalk's kerb edge beside its middle line (same number of points), so the texture's soft edge can face the lawn. */
  inner?: Vector2[];
  /** Height of the ground the paint lies on (default: the road's). */
  z?: number;
}

/** How far a sidewalk's strip reaches in under the kerb, which is also how far its long chords may stray. */
const SIDEWALK_PAD = 10;

/** Length of one repeat of each texture along the line, in units. */
const PERIOD: Record<MarkingKind, number> = { dash: 256, double: 256, solid: 256, edge: 256, stop: 256, crosswalk: 64, seam: 256, sidewalk: 256 };
const WIDTH: Record<MarkingKind, number> = { dash: 5, double: 14, solid: 5, edge: 4, stop: 14, crosswalk: 40, seam: 8, sidewalk: 64 };
const PRIORITY: Record<MarkingKind, number> = { stop: 6, crosswalk: 6, double: 5, dash: 5, solid: 5, sidewalk: 4, edge: 3, seam: 2 };
const TEXTURE: Record<MarkingKind, string> = {
  dash: 'she/road/dash_white', double: 'she/road/double_yellow', solid: 'she/road/line_white', edge: 'she/road/line_white',
  stop: 'she/road/line_white', crosswalk: 'she/road/crosswalk', seam: 'she/road/seam', sidewalk: 'she/road/sidewalk',
};

/**
 * The material of a marking for the road's condition. Sidewalks use the game's own concrete (`she/road/sidewalk*.vmt` are
 * three-line wrappers that make `concrete/concretefloor036a` / `028a` / `031a` usable as an overlay). The paint kinds name
 * materials that do not exist yet: no road paint is made until game textures are chosen for it.
 */
export function markingMaterial(kind: MarkingKind, condition: Condition): string {
  return kind === 'seam' || condition === 'new' ? TEXTURE[kind] : `${TEXTURE[kind]}_${condition}`;
}

const conditionAt = (s: StreetInfo, edgeCondition: Condition, arc: number): Condition => {
  const r = s.repaves.find((q) => arc >= q.from && arc <= q.to);
  return r ? r.condition : edgeCondition;
};

/** A polyline with `a` units cut off its start and `b` off its end (null when nothing is left). */
function trim(pts: Vector2[], a: number, b: number): Vector2[] | null {
  const len = pts.reduce((s, p, i) => (i ? s + p.distanceTo(pts[i - 1]) : 0), 0);
  if (len < a + b + 24) return null;
  const at = (d: number): Vector2 => {
    let s = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const l = pts[i].distanceTo(pts[i + 1]);
      if (s + l >= d) return pts[i].clone().lerp(pts[i + 1], (d - s) / (l || 1));
      s += l;
    }
    return pts[pts.length - 1].clone();
  };
  const out = [at(a)];
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    s += pts[i].distanceTo(pts[i + 1]);
    if (s > a + 1 && s < len - b - 1) out.push(pts[i + 1].clone());
  }
  out.push(at(len - b));
  return out;
}

/** Indices of the points of a polyline that keep it within `tol` units of itself with chords of at most `maxLen`. */
function simplifyStrip(pts: Vector2[], tol: number, maxLen: number): number[] {
  const keep = new Set([0, pts.length - 1]);
  const rec = (a: number, b: number) => {
    if (b - a < 2) return;
    const ab = pts[b].clone().sub(pts[a]), len = ab.length();
    let worst = -1, wd = -1;
    for (let k = a + 1; k < b; k++) { const d = len > 1e-6 ? Math.abs(ab.x * (pts[k].y - pts[a].y) - ab.y * (pts[k].x - pts[a].x)) / len : pts[k].distanceTo(pts[a]); if (d > wd) { wd = d; worst = k; } }
    if (wd > tol || len > maxLen) { const k = wd > tol ? worst : Math.floor((a + b) / 2); keep.add(k); rec(a, k); rec(k, b); }
  };
  rec(0, pts.length - 1);
  return [...keep].sort((x, y) => x - y);
}

/** Distances along a polyline's chords (the start of each). */
function chordStarts(pts: Vector2[]): number[] {
  const out: number[] = [];
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) { out.push(s); s += pts[i].distanceTo(pts[i + 1]); }
  return out;
}

/** Every marking the network wants, from its streets and junctions. */
export function planMarkings(net: GroundNetwork, g: GroundResult): Marking[] {
  const out: Marking[] = [];
  const add = (kind: MarkingKind, edge: number, points: Vector2[] | null, conditions: (arc: number) => Condition, from = 0, width = WIDTH[kind]) => {
    if (!points || points.length < 2) return;
    // Overlays are scarce (512 a map): paint follows the road within a couple of units on long chords.
    if (kind !== 'sidewalk') { const t = kind === 'dash' || kind === 'double' || kind === 'solid' ? 6 : kind === 'edge' ? 4 : 2; points = simplifyStrip(points, t, 700).map((i) => points![i]); }
    const starts = chordStarts(points);
    out.push({ kind, edge, points, width, conditions: starts.map((s, i) => conditions(from + s + points[i].distanceTo(points[i + 1]) / 2)), priority: PRIORITY[kind] });
  };
  for (const s of g.streets) {
    const e = net.edges[s.edge];
    const cond = (arc: number) => conditionAt(s, s.condition, arc);
    const centre = e.centre ?? (s.half >= 96 ? 'dash' : 'none');
    // Distance along the street of each row, from its first end.
    const arcs = s.rows.map((_, i) => s.rows.slice(1, i + 1).reduce((t, r, k) => t + r.C.distanceTo(s.rows[k].C), 0));
    const total = arcs[arcs.length - 1];
    const C = s.rows.map((r) => r.C);
    // The paint stops short of the junctions' stop bars and crosswalks.
    const end = e.crosswalks ? 110 : 40;
    if (centre !== 'none') add(centre === 'dash' ? 'dash' : centre === 'double' ? 'double' : 'solid', s.edge, trim(C, end, end), cond, end);
    if (e.edgeLines) {
      const inset = (side: 'L' | 'R') => s.rows.map((r) => r[side].clone().lerp(r.C, 10 / Math.max(10, r[side].distanceTo(r.C))));
      add('edge', s.edge, trim(inset('L'), 24, 24), cond, 24);
      add('edge', s.edge, trim(inset('R'), 24, 24), cond, 24);
    }
    // A seam across the road where a resurfaced stretch begins or ends.
    for (const r of s.repaves) {
      for (const d of [r.from, r.to]) {
        if (d <= 20 || d >= total - 20) continue;
        let k = 0;
        while (k + 2 < arcs.length && arcs[k + 1] < d) k++;
        const t = (d - arcs[k]) / ((arcs[k + 1] - arcs[k]) || 1);
        const a = s.rows[k], b = s.rows[k + 1];
        const L = a.L.clone().lerp(b.L, t), R = a.R.clone().lerp(b.R, t);
        add('seam', s.edge, [R.lerp(L, 0.03), L.lerp(R, 0.03)], () => s.condition, d);
      }
    }
  }
  // The sidewalks (overlays over the lot's ground beside the kerb).
  for (const sw of g.sidewalks) {
    const s = g.streets.find((q) => q.edge === sw.edge);
    // A strip with soft edges does not need the street's fine chords (overlays are scarce: 512 a map). So that the long
    // chords still reach the kerb, the strip starts SIDEWALK_PAD units under it (where it lies on no face and draws nothing).
    const keep = simplifyStrip(sw.points, SIDEWALK_PAD - 1, 700);
    const inward = (i: number) => sw.inner[i].clone().sub(sw.points[i]).normalize();
    const pts = keep.map((i) => sw.points[i].clone().addScaledVector(inward(i), SIDEWALK_PAD / 2));
    const before = out.length;
    add('sidewalk', sw.edge, pts, () => s?.condition ?? 'worn', 0, sw.width + SIDEWALK_PAD);
    if (out.length > before) { out[out.length - 1].inner = keep.map((i) => sw.inner[i]); out[out.length - 1].z = sw.z; }
  }
  const dashed = (arm: Arm): boolean => !!net.edges[arm.edge].crosswalks;
  for (const arm of g.arms.filter(dashed)) {
    const e = net.edges[arm.edge], s = g.streets.find((q) => q.edge === arm.edge);
    const cond = () => s?.condition ?? 'worn';
    const side = (p: Vector2, q: Vector2, t: number) => p.clone().lerp(q, t);
    // The stop bar across the lane that comes into the junction, and a zebra crossing across the whole road.
    const bar = arm.dir.clone().multiplyScalar(26);
    add('stop', arm.edge, [side(arm.at, arm.left, 0.06).add(bar), side(arm.at, arm.left, 0.94).add(bar)], cond);
    const zebra = arm.dir.clone().multiplyScalar(74);
    add('crosswalk', arm.edge, [side(arm.right, arm.left, 0.04).add(zebra), side(arm.right, arm.left, 0.96).add(zebra)], cond);
    void e;
  }
  return out;
}

/** Whether two convex polygons overlap (separating axis test). */
function overlaps(a: Vector2[], b: Vector2[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const ax = -(q.y - p.y), ay = q.x - p.x;
      const proj = (pts: Vector2[]) => { let lo = Infinity, hi = -Infinity; for (const v of pts) { const d = v.x * ax + v.y * ay; lo = Math.min(lo, d); hi = Math.max(hi, d); } return [lo, hi]; };
      const [a0, a1] = proj(a), [b0, b1] = proj(b);
      if (a1 < b0 + 1e-6 || b1 < a0 + 1e-6) return false;
    }
  }
  return true;
}

export interface OverlaySet { nodes: KVNode[]; made: number; dropped: number }

/**
 * The `info_overlay` entities for markings: one per chord of each line, tiled along it, on the road patches it crosses
 * (`faces[i]` is the displacement face id of `patches[i]`, or 0). At most `limit` overlays are made, the most
 * important first.
 */
export function markingOverlays(doc: VmfDocument, markings: Marking[], patches: GroundPatch[], faces: number[], crown = 2, limit = MAX_OVERLAYS - 60): OverlaySet {
  interface Chord { m: Marking; i: number; corners: Vector2[]; centre: Vector2; dir: Vector2; len: number; flip: boolean }
  const chords: Chord[] = [];
  for (const m of markings) {
    for (let i = 0; i + 1 < m.points.length; i++) {
      const a = m.points[i], b = m.points[i + 1];
      const len = a.distanceTo(b);
      if (len < 6) continue;
      const dir = b.clone().sub(a).normalize(), n = new Vector2(-dir.y, dir.x).multiplyScalar(m.width / 2);
      // Paint runs on a little past each chord; a sidewalk, whose strip is wide, overlaps the next chord to cover the wedge on a bend.
      const ext = dir.clone().multiplyScalar(m.kind === 'sidewalk' ? m.width * 0.3 : 0.5);
      const a2 = a.clone().sub(ext), b2 = b.clone().add(ext);
      let flip = false;
      if (m.inner) {
        const out = a.clone().add(b).sub(m.inner[i]).sub(m.inner[i + 1]);
        flip = out.dot(new Vector2(-dir.y, dir.x)) < 0;
      }
      chords.push({ m, i, corners: [a2.clone().sub(n), b2.clone().sub(n), b2.clone().add(n), a2.clone().add(n)], centre: a.clone().lerp(b, 0.5), dir, len: len + ext.length() * 2, flip });
    }
  }
  const boxes = patches.map((p) => ({ x0: Math.min(...p.corners.map((c) => c.x)), x1: Math.max(...p.corners.map((c) => c.x)), y0: Math.min(...p.corners.map((c) => c.y)), y1: Math.max(...p.corners.map((c) => c.y)) }));
  // The faces each chord lies on; chords on no face are dropped, then the most important are kept up to the limit.
  const placed: { c: Chord; sides: number[] }[] = [];
  for (const c of chords) {
    const x0 = Math.min(...c.corners.map((q) => q.x)), x1 = Math.max(...c.corners.map((q) => q.x)), y0 = Math.min(...c.corners.map((q) => q.y)), y1 = Math.max(...c.corners.map((q) => q.y));
    const sides: number[] = [];
    // Paint on the road lies on the road; a sidewalk on the lot's ground beside it; a seam goes across the road and its kerbs.
    const onto = c.m.kind === 'sidewalk' ? ['lot', 'verge', 'core', 'pavement'] : c.m.kind === 'seam' ? ['road', 'kerb', 'pavement'] : ['road'];
    patches.forEach((p, k) => {
      if (!faces[k] || !onto.includes(p.kind)) return;
      const b = boxes[k];
      if (b.x1 < x0 || b.x0 > x1 || b.y1 < y0 || b.y0 > y1) return;
      if (overlaps(c.corners, p.corners)) sides.push(faces[k]);
    });
    if (sides.length) placed.push({ c, sides });
  }
  placed.sort((p, q) => q.c.m.priority - p.c.m.priority);
  const nodes: KVNode[] = [];
  for (const { c, sides } of placed.slice(0, limit)) {
    const condition = c.m.conditions[c.i] ?? 'worn';
    const z = c.m.z !== undefined ? c.m.z + 0.5 : c.m.kind === 'dash' || c.m.kind === 'double' || c.m.kind === 'solid' ? crown : crown * 0.5;
    const origin = new Vector3(c.centre.x, c.centre.y, z);
    const keys = overlayKeys(origin, new Vector3(0, 0, 1), c.m.width, c.len, 0, sides);
    // The texture's height runs along the line, its width across it.
    const u = new Vector3(-c.dir.y, c.dir.x, 0), v = new Vector3(c.dir.x, c.dir.y, 0);
    keys.BasisU = vecStr(u);
    keys.BasisV = vecStr(v);
    keys.StartV = '0';
    keys.EndV = String(Math.round((c.len / PERIOD[c.m.kind]) * 1000) / 1000);
    // A sidewalk's soft edge is its far side: turn the texture over when the lawn is on the other.
    if (c.flip) { keys.StartU = '1'; keys.EndU = '0'; }
    const e = new KVNode('entity');
    e.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'info_overlay'), new KVPair('material', markingMaterial(c.m.kind, condition)));
    for (const [k, val] of Object.entries(keys)) e.items.push(new KVPair(k, val));
    e.items.push(new KVPair('origin', vecStr(origin)), new KVPair('she_marking', c.m.kind));
    nodes.push(e);
  }
  return { nodes, made: nodes.length, dropped: chords.length - nodes.length };
}

/** `1-4 7 9-12`: ids as ranges. */
export function encodeRanges(ids: number[]): string {
  const s = [...ids].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > i ? `${s[i]}-${s[j]}` : String(s[i]));
    i = j + 1;
  }
  return out.join(' ');
}

export function decodeRanges(text: string): number[] {
  return text.split(/\s+/).filter(Boolean).flatMap((t) => {
    const [a, b] = t.split('-').map(Number);
    return b === undefined ? [a] : Array.from({ length: b - a + 1 }, (_, i) => a + i);
  });
}

export interface StreetNote { name: string; condition: Condition; road: number[]; kerb: number[]; pavement: number[]; lot: number[]; repaves: { from: number; to: number }[] }

/** `she_ground` for each street: its name, its condition and the brushes of each band (ids of the world solids). */
export function streetNotes(net: GroundNetwork, g: GroundResult, solidIds: number[]): StreetNote[] {
  return g.streets.map((s) => {
    const note: StreetNote = { name: s.name, condition: s.condition, road: [], kerb: [], pavement: [], lot: [], repaves: s.repaves.map(({ from, to }) => ({ from, to })) };
    g.patches.forEach((p, i) => {
      if (p.edge !== s.edge || !solidIds[i]) return;
      if (p.kind === 'road' || p.kind === 'kerb' || p.kind === 'pavement') note[p.kind].push(solidIds[i]);
      else if (p.kind === 'lot' || p.kind === 'verge') note.lot.push(solidIds[i]);
    });
    void net;
    return note;
  });
}

export function noteNodes(doc: VmfDocument, notes: StreetNote[]): KVNode[] {
  return notes.map((n, i) => {
    const e = new KVNode('entity');
    const value = [n.name, n.condition, encodeRanges(n.road), encodeRanges(n.kerb), encodeRanges(n.pavement), encodeRanges(n.lot), n.repaves.map((r) => `${Math.round(r.from)}-${Math.round(r.to)}`).join(' ')].join('|');
    e.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'info_target'), new KVPair('targetname', `she_ground_${i}`), new KVPair('she_ground', value), new KVPair('origin', '0 0 -64'));
    return e;
  });
}

export function parseNote(value: string): StreetNote | null {
  const [name, condition, road, kerb, pavement, lot, repaves] = value.split('|');
  if (!name || !['new', 'worn', 'poor'].includes(condition)) return null;
  return {
    name, condition: condition as Condition, road: decodeRanges(road ?? ''), kerb: decodeRanges(kerb ?? ''), pavement: decodeRanges(pavement ?? ''), lot: decodeRanges(lot ?? ''),
    repaves: (repaves ?? '').split(/\s+/).filter(Boolean).map((r) => { const [from, to] = r.split('-').map(Number); return { from, to }; }),
  };
}
