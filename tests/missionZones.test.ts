import { describe, expect, it } from 'vitest';
import { ZONE_SHAPES, ZONE_SIDES, ZONE_SIZES, isConvexCcw, reshapeZone, resizeZone, sideKinds, zonePoly, zoneSizeOf, type ZoneShape, type ZoneSize } from '../src/gen/missionZones.ts';

const METERS = 0.01905;
const long = (poly: [number, number][]) => {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
};
const shapes = Object.keys(ZONE_SHAPES) as ZoneShape[];
const sizes = Object.keys(ZONE_SIZES) as ZoneSize[];

describe('zone presets', () => {
  it('every shape at every size is a convex counter-clockwise outline on the 32-unit grid, centred on the point', () => {
    for (const shape of shapes) for (const size of sizes) {
      const c: [number, number] = [640, -320];
      const poly = zonePoly(c, shape, size);
      expect(poly.length).toBeGreaterThanOrEqual(4);
      expect(isConvexCcw(poly)).toBe(true);
      expect(poly.every((p) => p[0] % 32 === 0 && p[1] % 32 === 0)).toBe(true);
      // the point is inside: left of every side
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        expect((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).toBeGreaterThan(0);
      }
    }
  });

  it('the sizes are small < medium < large, and the long side follows the size in metres', () => {
    const l = sizes.map((s) => long(zonePoly([0, 0], 'wide', s)) * METERS);
    expect(l[0]).toBeLessThan(l[1]); expect(l[1]).toBeLessThan(l[2]);
    sizes.forEach((s, i) => expect(Math.abs(l[i] - ZONE_SIZES[s].metres)).toBeLessThan(2));
    sizes.forEach((s) => expect(zoneSizeOf(zonePoly([0, 0], 'square', s))).toBe(s));
  });

  it('wide and tall are rotations of each other, round has more corners than square', () => {
    const w = zonePoly([0, 0], 'wide', 'medium'), t = zonePoly([0, 0], 'tall', 'medium');
    const ext = (p: [number, number][], k: 0 | 1) => Math.max(...p.map((q) => q[k])) - Math.min(...p.map((q) => q[k]));
    expect(ext(w, 0)).toBeGreaterThan(ext(w, 1));
    expect(ext(t, 1)).toBeGreaterThan(ext(t, 0));
    expect(zonePoly([0, 0], 'round', 'medium').length).toBeGreaterThan(zonePoly([0, 0], 'square', 'medium').length);
  });

  it('near the edge of the playable part an outline is shrunk to fit inside it', () => {
    const bounds: [number, number] = [3000, 3000];
    const poly = zonePoly([2000, 0], 'wide', 'large', bounds);
    expect(Math.max(...poly.map((p) => p[0]))).toBeLessThanOrEqual(bounds[0]);
    expect(isConvexCcw(poly)).toBe(true);
    // far from the edge nothing is shrunk
    expect(zonePoly([0, 0], 'wide', 'large', [9000, 9000])).toEqual(zonePoly([0, 0], 'wide', 'large'));
  });

  it('resizing keeps the shape (same corners) and changing the shape keeps the size', () => {
    const c: [number, number] = [0, 0];
    const base = zonePoly(c, 'corner', 'small');
    const bigger = resizeZone(base, c, 'large');
    expect(bigger.length).toBe(base.length);
    expect(Math.abs(long(bigger) * METERS - ZONE_SIZES.large.metres)).toBeLessThan(2);
    expect(isConvexCcw(bigger)).toBe(true);
    const round = reshapeZone(bigger, c, 'round');
    expect(Math.abs(long(round) - long(bigger))).toBeLessThan(long(bigger) * 0.15);
    // a rotated or off-centre outline is scaled about the point, so the point stays inside
    const off = base.map((p) => [p[0] + 96, p[1] + 32] as [number, number]);
    const scaled = resizeZone(off, [96, 32], 'medium');
    expect(isConvexCcw(scaled)).toBe(true);
  });

  it('sides: open opens all of them; the others keep the sides where a road comes in open as gates', () => {
    const poly = zonePoly([0, 0], 'square', 'medium');
    const mid: [number, number] = [(poly[0][0] + poly[1][0]) / 2, (poly[0][1] + poly[1][1]) / 2];
    const road: [number, number][] = [[mid[0], mid[1] - 100]];   // just outside the middle of the first side
    expect(sideKinds(poly, road, 'open', 1).every((k) => k === 'open')).toBe(true);
    for (const [sd, kind] of [['walled', 'wall'], ['rubble', 'rubble'], ['buildings', 'building']] as const) {
      const kinds = sideKinds(poly, road, sd, 1);
      expect(kinds[0]).toBe('open');
      expect(kinds.slice(1).every((k) => k === kind)).toBe(true);
    }
    // no road: every side is made of the thing
    expect(sideKinds(poly, [], 'walled', 1).every((k) => k === 'wall')).toBe(true);
    expect(Object.keys(ZONE_SIDES)).toEqual(['open', 'walled', 'rubble', 'buildings']);
  });
});
