/**
 * Capture zones as shapes. A zone is a convex polygon with a flag inside it, in world units; the lots a zone holds are the ones
 * whose middle is inside it. Everything here is pure: moving a corner, turning, scaling, merging, splitting, keeping zones
 * apart, and the checks a zone should pass. Every edit goes back through `fixZone`, so a zone is always convex, counter-clockwise
 * and has its flag inside.
 */
import type { ZoneDef } from './groundMesh.ts';
import { groupZones, type Parcel } from './lotParcels.ts';

export type Pt = [number, number];

export const polyArea = (p: Pt[]): number => p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + (q[0] * r[1] - r[0] * q[1]); }, 0) / 2;

export function centroid(p: Pt[]): Pt {
  const a = polyArea(p);
  if (Math.abs(a) < 1e-6) return [p.reduce((s, q) => s + q[0], 0) / (p.length || 1), p.reduce((s, q) => s + q[1], 0) / (p.length || 1)];
  let x = 0, y = 0;
  for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length], c = q[0] * r[1] - r[0] * q[1]; x += (q[0] + r[0]) * c; y += (q[1] + r[1]) * c; }
  return [x / (6 * a), y / (6 * a)];
}

/** The convex hull of some points, counter-clockwise (Andrew's monotone chain). */
export function hullPts(points: Pt[]): Pt[] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cr = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: Pt[] = [], up: Pt[] = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of [...pts].reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

/** Whether a point is inside a convex counter-clockwise polygon. */
export function contains(poly: Pt[], x: number, y: number): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < -1e-6) return false;
  }
  return poly.length >= 3;
}

/** The part of a convex polygon on the side of a line that its normal points to (the line passes through `origin`). */
export function clipHalfPlane(poly: Pt[], origin: Pt, normal: Pt): Pt[] {
  const side = (p: Pt) => (p[0] - origin[0]) * normal[0] + (p[1] - origin[1]) * normal[1];
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], sa = side(a), sb = side(b);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

/** The overlap of two convex counter-clockwise polygons. */
export function intersect(a: Pt[], b: Pt[]): Pt[] {
  let out = a;
  for (let i = 0; i < b.length && out.length >= 3; i++) {
    const p = b[i], q = b[(i + 1) % b.length];
    out = clipHalfPlane(out, p, [-(q[1] - p[1]), q[0] - p[0]]);
  }
  return out;
}
export const overlapArea = (a: Pt[], b: Pt[]): number => { const i = intersect(a, b); return i.length >= 3 ? Math.abs(polyArea(i)) : 0; };

/** A point inside a convex polygon: the point itself if it is inside, else the nearest boundary point pulled a little inwards. */
export function nearestInside(poly: Pt[], p: Pt): Pt {
  if (contains(poly, p[0], p[1])) return p;
  const c = centroid(poly);
  let best: Pt = c, bd = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const q: Pt = [a[0] + dx * t, a[1] + dy * t], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) { bd = d; best = q; }
  }
  return [best[0] + (c[0] - best[0]) * 0.06, best[1] + (c[1] - best[1]) * 0.06];
}

export const rectPoly = (c: Pt, w: number, h: number, deg = 0): Pt[] => {
  const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
  return ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as Pt[]).map(([x, y]) => [Math.round(c[0] + x * cs - y * sn), Math.round(c[1] + x * sn + y * cs)] as Pt);
};

const mapPts = (z: ZoneDef, f: (p: Pt) => Pt): ZoneDef => ({ ...z, flag: f(z.flag), poly: z.poly.map(f) });
export const translateZone = (z: ZoneDef, dx: number, dy: number): ZoneDef => mapPts(z, (p) => [p[0] + dx, p[1] + dy]);
export const rotateZone = (z: ZoneDef, about: Pt, deg: number): ZoneDef => {
  const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
  return mapPts(z, (p) => [about[0] + (p[0] - about[0]) * cs - (p[1] - about[1]) * sn, about[1] + (p[0] - about[0]) * sn + (p[1] - about[1]) * cs]);
};
export const scaleZone = (z: ZoneDef, about: Pt, f: number): ZoneDef => mapPts(z, (p) => [about[0] + (p[0] - about[0]) * f, about[1] + (p[1] - about[1]) * f]);

/** A zone made valid after an edit: its outline convex, counter-clockwise and rounded, its flag inside. */
export function fixZone(z: ZoneDef): ZoneDef {
  const poly = hullPts(z.poly.map((p) => [Math.round(p[0]), Math.round(p[1])] as Pt));
  // An outline that has collapsed (no area to speak of) is not taken: the zone stays as it was.
  if (poly.length < 3 || Math.abs(polyArea(poly)) < 2500) return z;
  const flag = nearestInside(poly, z.flag);
  return { ...z, poly, flag: [Math.round(flag[0]), Math.round(flag[1])] };
}

export const nextZoneId = (zones: ZoneDef[]): number => Math.max(0, ...zones.map((z) => z.id)) + 1;
export const zoneName = (z: ZoneDef): string => z.name || `zone_${z.id}`;

/**
 * `a` moved clear of `b` by cutting along the one edge of `b` that costs `a` the least ground (and leaves its flag inside).
 * Null when no edge does (the flag is inside `b`).
 */
function cutOut(a: ZoneDef, b: ZoneDef): ZoneDef | null {
  let best: ZoneDef | null = null, ba = -1;
  for (let i = 0; i < b.poly.length; i++) {
    const p = b.poly[i], q = b.poly[(i + 1) % b.poly.length];
    const cut = clipHalfPlane(a.poly, p, [q[1] - p[1], -(q[0] - p[0])]);
    if (cut.length < 3 || !contains(cut, a.flag[0], a.flag[1])) continue;
    const area = Math.abs(polyArea(cut));
    if (area > ba) { ba = area; best = fixZone({ ...a, poly: cut }); }
  }
  // Only a cut that leaves most of the zone: a sliver is not a zone.
  return best && ba >= Math.abs(polyArea(a.poly)) * 0.35 ? best : null;
}

/** `a` cut back along the line half way between the two flags (the side of `a`'s flag), or null when that leaves nothing. */
function bisect(a: ZoneDef, b: ZoneDef): ZoneDef | null {
  const mid: Pt = [(a.flag[0] + b.flag[0]) / 2, (a.flag[1] + b.flag[1]) / 2];
  const n: Pt = [a.flag[0] - b.flag[0], a.flag[1] - b.flag[1]], l = Math.hypot(n[0], n[1]);
  if (l < 1) return null;
  const cut = clipHalfPlane(a.poly, mid, [n[0] / l, n[1] / l]);
  const fixed = cut.length >= 3 ? fixZone({ ...a, poly: cut }) : null;
  return fixed && Math.abs(polyArea(fixed.poly)) >= 2500 ? fixed : null;
}

/**
 * Keeps zones clear of each other. With `only` (a zone that was just edited) that zone gives way: it is cut back along the edge
 * of each zone it overlaps that costs it the least, and the others stay as they are. Without it every overlapping pair is cut
 * along the line half way between the two flags, each zone keeping its flag's side.
 */
export function trimApart(zones: ZoneDef[], only?: number): ZoneDef[] {
  const out = zones.map((z) => ({ ...z }));
  if (only !== undefined) {
    const i = out.findIndex((z) => z.id === only);
    if (i < 0) return out;
    for (const o of out) {
      if (o.id === only || overlapArea(out[i].poly, o.poly) < 1) continue;
      const cut = cutOut(out[i], o) ?? bisect(out[i], o);
      if (cut) out[i] = cut;
    }
    return out;
  }
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      if (overlapArea(a.poly, b.poly) < 1) continue;
      const mid: Pt = [(a.flag[0] + b.flag[0]) / 2, (a.flag[1] + b.flag[1]) / 2];
      const n: Pt = [a.flag[0] - b.flag[0], a.flag[1] - b.flag[1]], l = Math.hypot(n[0], n[1]) || 1;
      const na: Pt = [n[0] / l, n[1] / l];
      const ca = clipHalfPlane(a.poly, mid, na), cb = clipHalfPlane(b.poly, mid, [-na[0], -na[1]]);
      if (ca.length >= 3) out[i] = fixZone({ ...a, poly: ca });
      if (cb.length >= 3) out[j] = fixZone({ ...b, poly: cb });
    }
  }
  return out;
}

/** Two zones as one: the hull of both (so it can take in ground that was in neither), the first's id and name, the flag between the two. */
export function mergeZones(a: ZoneDef, b: ZoneDef): ZoneDef {
  const wa = Math.abs(polyArea(a.poly)), wb = Math.abs(polyArea(b.poly)), w = wa + wb || 1;
  return fixZone({ ...a, poly: hullPts([...a.poly, ...b.poly]), flag: [(a.flag[0] * wa + b.flag[0] * wb) / w, (a.flag[1] * wa + b.flag[1] * wb) / w] });
}

/** One zone as two, cut across its long way through its middle; the second gets `id`. Each flag goes to the middle of its half. */
export function splitZone(z: ZoneDef, id: number): [ZoneDef, ZoneDef] | null {
  let far: [Pt, Pt] = [z.poly[0], z.poly[1]], fd = -1;
  for (const p of z.poly) for (const q of z.poly) { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d > fd) { fd = d; far = [p, q]; } }
  const c = centroid(z.poly), l = fd || 1, dir: Pt = [(far[1][0] - far[0][0]) / l, (far[1][1] - far[0][1]) / l];
  const h1 = clipHalfPlane(z.poly, c, dir), h2 = clipHalfPlane(z.poly, c, [-dir[0], -dir[1]]);
  if (h1.length < 3 || h2.length < 3) return null;
  const mk = (poly: Pt[], zid: number, name?: string): ZoneDef => fixZone({ id: zid, name, flag: centroid(poly), poly });
  return [mk(h2, z.id, z.name), mk(h1, id, undefined)];
}

/** The zone that holds a lot's middle (the one with the nearer flag when they overlap). */
export function zoneOfPoint(zones: ZoneDef[], x: number, y: number): ZoneDef | null {
  let best: ZoneDef | null = null, bd = Infinity;
  for (const z of zones) {
    if (!contains(z.poly, x, y)) continue;
    const d = Math.hypot(z.flag[0] - x, z.flag[1] - y);
    if (d < bd) { bd = d; best = z; }
  }
  return best;
}
export const zoneOfLot = (zones: ZoneDef[] | undefined, p: Parcel): ZoneDef | null => zoneOfPoint(zones ?? [], p.centre.x, p.centre.y);

/** The outline that takes in some lots (their hull, a little wider). */
export function fitToLots(parcels: Parcel[], pad = 40): Pt[] {
  const pts: Pt[] = parcels.flatMap((p) => p.poly.map((q) => [q.x, q.y] as Pt));
  const h = hullPts(pts);
  if (h.length < 3) return h;
  const c = centroid(h);
  return h.map((p) => { const d = Math.hypot(p[0] - c[0], p[1] - c[1]) || 1; return [p[0] + ((p[0] - c[0]) / d) * pad, p[1] + ((p[1] - c[1]) / d) * pad] as Pt; });
}

/** `n` zones from the lots' positions (k-means), each the hull of its lots, trimmed apart. */
export function zonesFromLots(parcels: Parcel[], n: number): ZoneDef[] {
  const groups = groupZones(parcels, n);
  const by = new Map<number, Parcel[]>();
  for (const p of parcels) { const z = groups.get(p.id); if (z) (by.get(z) ?? by.set(z, []).get(z)!).push(p); }
  const zones = [...by.entries()].sort((a, b) => a[0] - b[0]).map(([id, ps]) => fixZone({ id, flag: centroid(fitToLots(ps, 0)), poly: fitToLots(ps) }));
  return trimApart(zones);
}

export interface ZoneCheck { zone: number; area: number; lots: number; problems: string[] }

/** What is wrong with each zone, and how big it is: overlaps, a flag in the road, one far bigger or smaller than the rest. */
export function checkZones(zones: ZoneDef[], parcels: Parcel[], flagInRoad: (x: number, y: number) => boolean): ZoneCheck[] {
  const areas = zones.map((z) => Math.abs(polyArea(z.poly)));
  const mean = areas.reduce((s, a) => s + a, 0) / (areas.length || 1);
  return zones.map((z, i) => {
    const problems: string[] = [];
    for (const o of zones) if (o.id !== z.id && overlapArea(z.poly, o.poly) > areas[i] * 0.04) problems.push(`overlaps ${zoneName(o)}`);
    if (!contains(z.poly, z.flag[0], z.flag[1])) problems.push('its flag is outside it');
    else if (flagInRoad(z.flag[0], z.flag[1])) problems.push('its flag is in the road');
    if (areas[i] < 600 * 600) problems.push('very small');
    if (zones.length > 2 && mean && Math.abs(areas[i] - mean) / mean > 0.5) problems.push(areas[i] > mean ? 'much bigger than the others' : 'much smaller than the others');
    return { zone: z.id, area: areas[i], lots: parcels.filter((p) => zoneOfPoint([z], p.centre.x, p.centre.y)).length, problems };
  });
}
