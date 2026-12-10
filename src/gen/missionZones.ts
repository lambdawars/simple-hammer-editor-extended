/**
 * Size and shape presets for a mission area (a "zone"): a click gives the area one of a few ready shapes at one of three sizes, instead of
 * dragging corners. All shapes are convex and counter-clockwise, snapped to the 32-unit grid, and centred on the area's point, so the
 * territory planner takes them as hand-drawn outlines. Nothing here touches the generated shapes: "Auto" simply drops the preset.
 */
import type { EdgeKind } from './battlefield.ts';

type Pt = [number, number];

const METERS = 0.01905;
const SNAP = 32;

export type ZoneShape = 'square' | 'wide' | 'tall' | 'round' | 'corner' | 'wedge';
export type ZoneSize = 'small' | 'medium' | 'large';

export const ZONE_SHAPES: Record<ZoneShape, { label: string; icon: string; hint: string }> = {
  square: { label: 'Square', icon: '▢', hint: 'A square plot' },
  wide: { label: 'Wide', icon: '▭', hint: 'Wider than deep, a front the enemy has to cross' },
  tall: { label: 'Tall', icon: '▯', hint: 'Deeper than wide, a corridor' },
  round: { label: 'Round', icon: '⬡', hint: 'An octagon: no corners to hide in' },
  corner: { label: 'Cut corner', icon: '◤', hint: 'A square with one corner cut off' },
  wedge: { label: 'Wedge', icon: '⏢', hint: 'Narrower at one end, a funnel' },
};

/** Half the long side, in metres, and the label shown on the chip. */
export const ZONE_SIZES: Record<ZoneSize, { label: string; metres: number; hint: string }> = {
  small: { label: 'Small', metres: 14, hint: 'About 28 m across: a house or a checkpoint' },
  medium: { label: 'Medium', metres: 24, hint: 'About 48 m across: a compound or a square' },
  large: { label: 'Large', metres: 38, hint: 'About 76 m across: a defended position' },
};

/** What the sides of an area are made of. */
export type ZoneSides = 'open' | 'walled' | 'rubble' | 'buildings';
export const ZONE_SIDES: Record<ZoneSides, { label: string; icon: string; hint: string }> = {
  open: { label: 'Open', icon: '⋯', hint: 'No walls: the enemy and the squad come in from anywhere' },
  walled: { label: 'Walled', icon: '▮', hint: 'Walls round the area, with gates where the roads come in' },
  rubble: { label: 'Rubble', icon: '▒', hint: 'Low rubble instead of walls: cover you can shoot over' },
  buildings: { label: 'Buildings', icon: '▦', hint: 'A ring of buildings round the area' },
};

const snap = (v: number) => Math.round(v / SNAP) * SNAP;

/** The outline of a shape at a size: `half` is half the long side in map units. */
function outline(shape: ZoneShape, half: number): Pt[] {
  const h = half;
  switch (shape) {
    case 'square': { const s = h * 0.85; return [[-s, -s], [s, -s], [s, s], [-s, s]]; }
    case 'wide': return [[-h, -h * 0.6], [h, -h * 0.6], [h, h * 0.6], [-h, h * 0.6]];
    case 'tall': return [[-h * 0.6, -h], [h * 0.6, -h], [h * 0.6, h], [-h * 0.6, h]];
    case 'round': { const s = h * 0.9, c = s * 0.42; return [[-c, -s], [c, -s], [s, -c], [s, c], [c, s], [-c, s], [-s, c], [-s, -c]]; }
    case 'corner': { const s = h * 0.85, c = s * 0.8; return [[-s, -s], [s, -s], [s, c], [c, s], [-s, s]]; }
    case 'wedge': { const s = h * 0.85; return [[-s, -s], [s, -s], [s * 0.45, s], [-s * 0.45, s]]; }
  }
}

/** Counter-clockwise outline of `shape` at `size`, centred on `center`, kept within the playable half-extents `bounds` (a margin in). */
export function zonePoly(center: Pt, shape: ZoneShape, size: ZoneSize, bounds?: [number, number]): Pt[] {
  return fitZone(center, outline(shape, ZONE_SIZES[size].metres / METERS), bounds);
}

/** Snaps an outline (relative to the centre) to the grid and pulls it inside the playable part by shrinking it about the centre. */
function fitZone(center: Pt, rel: Pt[], bounds?: [number, number]): Pt[] {
  let f = 1;
  if (bounds) {
    const margin = 128;
    for (const [x, y] of rel) {
      if (Math.abs(x) > 1e-6) f = Math.min(f, Math.max(0.2, (bounds[0] - margin - Math.abs(center[0])) / Math.abs(x)));
      if (Math.abs(y) > 1e-6) f = Math.min(f, Math.max(0.2, (bounds[1] - margin - Math.abs(center[1])) / Math.abs(y)));
    }
  }
  const pts = rel.map(([x, y]) => [snap(center[0] + x * f), snap(center[1] + y * f)] as Pt);
  // drop points that snapping made identical, so the outline stays a clean convex polygon
  return pts.filter((p, i) => { const q = pts[(i + 1) % pts.length]; return p[0] !== q[0] || p[1] !== q[1]; });
}

/** The same outline scaled so its long side is that of `size`, keeping its shape (works on generated and hand-drawn outlines alike). */
export function resizeZone(poly: Pt[], center: Pt, size: ZoneSize, bounds?: [number, number]): Pt[] {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const long = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
  const f = long > 0 ? ZONE_SIZES[size].metres / METERS / long : 1;
  return fitZone(center, poly.map(([x, y]) => [(x - center[0]) * f, (y - center[1]) * f] as Pt), bounds);
}

/** The outline of `shape` at the size of `poly` (its long half-side), for changing the shape without changing the size. */
export function reshapeZone(poly: Pt[], center: Pt, shape: ZoneShape, bounds?: [number, number]): Pt[] {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const long = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
  return fitZone(center, outline(shape, Math.max(long, 8 * SNAP)), bounds);
}

/** Which size chip an outline is closest to, for highlighting. */
export function zoneSizeOf(poly: Pt[]): ZoneSize {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const m = (Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2) * METERS;
  return (Object.keys(ZONE_SIZES) as ZoneSize[]).reduce((best, s) => (Math.abs(ZONE_SIZES[s].metres - m) < Math.abs(ZONE_SIZES[best].metres - m) ? s : best), 'medium' as ZoneSize);
}

/** True if the polygon is convex and counter-clockwise. */
export function isConvexCcw(poly: Pt[]): boolean {
  if (poly.length < 3) return false;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], c = poly[(i + 2) % poly.length];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < 0) return false;
  }
  return true;
}


const segDist = (p: Pt, a: Pt, b: Pt): number => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
};

/**
 * The side kinds for an area given what its sides should be made of. Sides where a road comes in stay open as gates (so the squad and the
 * enemy can get in), except for "open", which opens all of them. `k` is the map scale (size x cell / 16384).
 */
export function sideKinds(poly: Pt[], roadEnds: Pt[], sides: ZoneSides, k: number): EdgeKind[] {
  const want: EdgeKind = sides === 'walled' ? 'wall' : sides === 'rubble' ? 'rubble' : sides === 'buildings' ? 'building' : 'open';
  return poly.map((a, j) => {
    if (want === 'open') return 'open';
    const b = poly[(j + 1) % poly.length];
    return roadEnds.some((e) => segDist(e, a, b) < 260 * k) ? 'open' : want;
  });
}
