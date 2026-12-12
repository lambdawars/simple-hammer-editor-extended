import { Vector2, Vector3 } from 'three';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import { vecStr, type VmfDocument } from '../vmf/map.ts';
import { overlayKeys, MAX_OVERLAYS } from '../edit/overlays.ts';
import type { Condition, GroundNetwork, GroundPatch, GroundResult, StreetInfo } from './groundMesh.ts';
import { rnd } from './streetDress.ts';

/**
 * The paint on the streets, and a note of what each street is. Markings are objects (a polyline, a width, a kind and the
 * condition of the road under it) laid out from the street graph, because only the generator knows where the centre
 * line, the crosswalks, the drains and the worn patches go; they become `info_overlay` entities that use the game's own
 * textures (a yellow stripe, zebra bars, a manhole cover, a storm drain, road dirt, cracks), more of them the worse the street's
 * condition. The note
 * (`she_ground` on an `info_target` per street) says which brushes make up each street and its condition, so the
 * detailing tool can dress worn streets more heavily than new ones.
 */

export type MarkingKind = 'dash' | 'double' | 'solid' | 'edge' | 'stop' | 'crosswalk' | 'seam' | 'sidewalk' | 'manhole' | 'drain' | 'dirt' | 'crack' | 'stain' | 'scuff';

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
  /** Which of the kind's textures (the game has a few of some). */
  variant?: number;
}

const WIDTH: Record<MarkingKind, number> = { dash: 20, double: 20, solid: 20, edge: 4, stop: 14, crosswalk: 150, seam: 8, sidewalk: 64, manhole: 48, drain: 40, dirt: 44, crack: 300, stain: 400, scuff: 140 };
const PRIORITY: Record<MarkingKind, number> = { stop: 6, crosswalk: 6, double: 5, dash: 5, solid: 5, manhole: 4, drain: 4, sidewalk: 4, edge: 3, dirt: 3, stain: 3, scuff: 2, crack: 2, seam: 2 };
/**
 * The game's own textures for each kind (materials/overlays and materials/decals): a yellow stripe for the centre lines, zebra
 * bars for crossings, a manhole cover, and large soft marks for the wear (grime, debris, tyre scuffs). The game has no white lane
 * line, so there are no edge lines or stop bars, and no overlay is made by the editor.
 */
const MATERIALS: Partial<Record<MarkingKind, string[]>> = {
  dash: ['overlays/garagegroundmarking01g'], double: ['overlays/garagegroundmarking01g'], solid: ['overlays/garagegroundmarking01g'],
  crosswalk: ['decals/decalstreet008a'],
  manhole: ['overlays/utility_holecover01'],
  crack: ['overlays/dirtartifacts01a', 'overlays/dirtartifacts02a', 'overlays/concreteartifacts01a'],
  stain: ['overlays/stains_05b', 'overlays/stains_05c', 'overlays/stain_04'],
  scuff: ['overlays/dirt01a', 'decals/decaltiremark001a', 'decals/decal_skidmark02'],
};

/** The material of a marking (`variant` picks among the kind's textures). */
export function markingMaterial(kind: MarkingKind, variant = 0): string {
  const list = MATERIALS[kind] ?? ['overlays/garagegroundmarking01g'];
  return list[variant % list.length];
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

/** The part of a polyline between two distances from its start. */
function cut(pts: Vector2[], from: number, to: number): Vector2[] | null {
  const len = pts.reduce((t, p, i) => (i ? t + p.distanceTo(pts[i - 1]) : 0), 0);
  from = Math.max(0, from); to = Math.min(len, to);
  if (to - from < 6) return null;
  return trim(pts, from, len - to) ?? null;
}

/** A polyline moved sideways by `d` (to the left of its direction when positive). */
function sideways(pts: Vector2[], d: number): Vector2[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dir = b.clone().sub(a).normalize();
    return p.clone().add(new Vector2(-dir.y, dir.x).multiplyScalar(d));
  });
}

/** The point at a distance along a polyline, and the direction there. */
function along(pts: Vector2[], d: number): { at: Vector2; dir: Vector2 } {
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const l = pts[i].distanceTo(pts[i + 1]);
    if (s + l >= d || i + 2 === pts.length) return { at: pts[i].clone().lerp(pts[i + 1], Math.max(0, Math.min(1, (d - s) / (l || 1)))), dir: pts[i + 1].clone().sub(pts[i]).normalize() };
    s += l;
  }
  return { at: pts[0].clone(), dir: new Vector2(1, 0) };
}

/** How likely each kind of wear is in each slot of a street, by its condition. */
const WEAR: Record<Condition, { stain: number; debris: number; scuff: number; dash: number }> = {
  new: { stain: 0, debris: 0, scuff: 0, dash: 1 },
  worn: { stain: 0.3, debris: 0.25, scuff: 0.3, dash: 0.85 },
  poor: { stain: 0.75, debris: 0.65, scuff: 0.5, dash: 0.6 },
};

/** Every marking the network wants, from its streets and junctions. */
export function planMarkings(net: GroundNetwork, g: GroundResult): Marking[] {
  const out: Marking[] = [];
  const seed = net.detail?.seed ?? 1;
  const wear = Math.max(0, net.detail?.wear ?? 1);
  const add = (kind: MarkingKind, edge: number, points: Vector2[] | null, conditions: (arc: number) => Condition, from = 0, width = WIDTH[kind], extra: Partial<Marking> = {}) => {
    if (!points || points.length < 2) return;
    // Overlays are scarce (512 a map): paint follows the road within a couple of units on long chords.
    if (kind === 'dash' || kind === 'double' || kind === 'solid') points = simplifyStrip(points, 6, 700).map((i) => points![i]);
    const starts = chordStarts(points);
    out.push({ kind, edge, points, width, conditions: starts.map((s, i) => conditions(from + s + points[i].distanceTo(points[i + 1]) / 2)), priority: PRIORITY[kind], ...extra });
  };
  g.streets.forEach((s) => {
    const e = net.edges[s.edge];
    const cond = (arc: number) => conditionAt(s, s.condition, arc);
    const centre = e.centre ?? (s.half >= 96 ? 'dash' : 'none');
    // Distance along the street of each row, from its first end.
    const arcs = s.rows.map((_, i) => s.rows.slice(1, i + 1).reduce((t, r, k) => t + r.C.distanceTo(s.rows[k].C), 0));
    const total = arcs[arcs.length - 1];
    const C = s.rows.map((r) => r.C);
    // The paint stops short of the junctions' crosswalks.
    const end = e.crosswalks ? 150 : 60;
    if (net.detail?.paint !== false && centre !== 'none') {
      const line = trim(C, end, end);
      if (line) {
        if (centre === 'dash') {
          // Dashes 130 long every 400 (the worse the road, the more are worn away).
          const len = line.reduce((t, p, i) => (i ? t + p.distanceTo(line[i - 1]) : 0), 0);
          for (let n = 0, d = 0; d + 100 < len; n++, d += 400) {
            if (rnd(seed, s.edge, 1, n) > WEAR[cond(end + d + 65)].dash) continue;
            add('dash', s.edge, cut(line, d, d + 130), cond, end + d);
          }
        } else if (centre === 'double') {
          add('double', s.edge, sideways(line, 12), cond, end);
          add('double', s.edge, sideways(line, -12), cond, end);
        } else add('solid', s.edge, line, cond, end);
      }
    }
    // Manholes in the lanes.
    if (net.detail?.manholes !== false) {
      const gap = (c: Condition) => (c === 'new' ? 2800 : c === 'worn' ? 2200 : 1700);
      for (let n = 0, d = 520 + rnd(seed, s.edge, 2, 0) * 400; d < total - 520; n++, d += gap(cond(d)) * (0.85 + rnd(seed, s.edge, 3, n) * 0.3)) {
        const p = along(C, d), lane = (n % 2 ? -1 : 1) * Math.min(120, s.half * 0.5);
        const at = p.at.clone().add(new Vector2(-p.dir.y, p.dir.x).multiplyScalar(lane));
        add('manhole', s.edge, [at.clone().addScaledVector(p.dir, -24), at.clone().addScaledVector(p.dir, 24)], cond, d, WIDTH.manhole);
      }
    }
    // Wear: big soft marks over the road (grime, debris, tyre scuffs), not fine detail: more of them the worse the street, none on
    // resurfaced stretches.
    if (wear > 0) {
      const lateralAt = (n: number, k: number, reach: number) => (rnd(seed, s.edge, 30 + k, n) - 0.5) * 2 * s.half * reach;
      const place = (kind: 'stain' | 'crack' | 'scuff', slot: number, key: keyof typeof WEAR.new, k: number, sizeMin: number, sizeMax: number, aligned: boolean) => {
        for (let n = 0; n * slot < total; n++) {
          const d = (n + rnd(seed, s.edge, 40 + k, n)) * slot;
          if (d < 160 || d > total - 160) continue;
          if (rnd(seed, s.edge, 50 + k, n) > WEAR[cond(d)][key] * wear) continue;
          const p = along(C, d);
          const at = p.at.clone().add(new Vector2(-p.dir.y, p.dir.x).multiplyScalar(lateralAt(n, k, aligned ? 0.55 : 0.75)));
          const ang = aligned ? Math.atan2(p.dir.y, p.dir.x) + (rnd(seed, s.edge, 60 + k, n) - 0.5) * 0.25 : rnd(seed, s.edge, 60 + k, n) * Math.PI * 2;
          const dir = new Vector2(Math.cos(ang), Math.sin(ang));
          const size = sizeMin + rnd(seed, s.edge, 70 + k, n) * (sizeMax - sizeMin);
          add(kind, s.edge, [at.clone().addScaledVector(dir, -size / 2), at.clone().addScaledVector(dir, size / 2)], cond, d, aligned ? size * 0.45 : size * (0.75 + rnd(seed, s.edge, 80 + k, n) * 0.3), { variant: Math.floor(rnd(seed, s.edge, 90 + k, n) * 3) });
        }
      };
      place('stain', 520, 'stain', 0, 320, 620, false);
      place('crack', 600, 'debris', 1, 220, 420, false);
      place('scuff', 700, 'scuff', 2, 280, 440, true);
    }
  });
  // A zebra crossing across the mouth of each crosswalk street: tiles of the game's zebra decal side by side, laid square to the
  // street (not along the junction's edge, which is skewed where streets meet at an angle), with the bars running along the traffic.
  if (net.detail?.paint !== false) {
    for (const arm of g.arms.filter((a) => net.edges[a.edge].crosswalks)) {
      const s = g.streets.find((q) => q.edge === arm.edge);
      if (!s) continue;
      const cond = () => s.condition;
      const dir = arm.dir.clone().normalize();
      const side = new Vector2(-dir.y, dir.x);
      const mid = arm.left.clone().add(arm.right).multiplyScalar(0.5).addScaledVector(dir, 90);
      const half = s.half * 0.94;
      const n = Math.max(1, Math.round((half * 2) / 270));
      const a = mid.clone().addScaledVector(side, -half), b = mid.clone().addScaledVector(side, half);
      for (let k = 0; k < n; k++) add('crosswalk', arm.edge, [a.clone().lerp(b, k / n), a.clone().lerp(b, (k + 1) / n)], cond, 0, WIDTH.crosswalk);
    }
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
    const onto = ['road'];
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
    const z = c.m.z !== undefined ? c.m.z + 0.5 : c.m.kind === 'dash' || c.m.kind === 'double' || c.m.kind === 'solid' || c.m.kind === 'manhole' ? crown : crown * 0.5;
    const origin = new Vector3(c.centre.x, c.centre.y, z);
    const keys = overlayKeys(origin, new Vector3(0, 0, 1), c.m.width, c.len, 0, sides);
    // The texture's height runs along the line, its width across it.
    const u = new Vector3(-c.dir.y, c.dir.x, 0), v = new Vector3(c.dir.x, c.dir.y, 0);
    keys.BasisU = vecStr(u);
    keys.BasisV = vecStr(v);
    // The yellow stripe's texture has a crossbar at its top and its ends worn: only its plain middle is used, so segments join without marks.
    const stripe = c.m.kind === 'dash' || c.m.kind === 'double' || c.m.kind === 'solid';
    keys.StartV = stripe ? '0.3' : '0';
    keys.EndV = stripe ? '0.9' : '1';
    // A sidewalk's soft edge is its far side: turn the texture over when the lawn is on the other.
    if (c.flip) { keys.StartU = '1'; keys.EndU = '0'; }
    const e = new KVNode('entity');
    e.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'info_overlay'), new KVPair('material', markingMaterial(c.m.kind, c.m.variant)));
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
