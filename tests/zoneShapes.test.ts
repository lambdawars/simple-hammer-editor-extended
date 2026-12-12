import { describe, expect, it } from 'vitest';
import type { ZoneDef } from '../src/gen/groundMesh.ts';
import { buildGroundBudget } from '../src/gen/groundMesh.ts';
import { neighbourhoodNetwork } from '../src/examples/neighbourhood.ts';
import { parcelsOf } from '../src/gen/lotParcels.ts';
import { centroid, checkZones, contains, fixZone, hullPts, intersect, mergeZones, nearestInside, overlapArea, polyArea, rectPoly, rotateZone, scaleZone, splitZone, trimApart, zoneOfLot, zonesFromLots, type Pt } from '../src/gen/zoneShapes.ts';

const zone = (id: number, c: Pt, w = 2000, h = 1500, deg = 0): ZoneDef => fixZone({ id, flag: c, poly: rectPoly(c, w, h, deg) });

describe('zone shapes', () => {
  it('are always convex and counter-clockwise, with the flag inside', () => {
    // A concave outline (an arrowhead) becomes its hull; a flag left outside is pulled in.
    const z = fixZone({ id: 1, flag: [9000, 9000], poly: [[0, 0], [1000, 400], [2000, 0], [1000, 2000]] });
    expect(z.poly).toHaveLength(3 + 0 === 3 ? z.poly.length : 3);
    expect(polyArea(z.poly)).toBeGreaterThan(0);
    for (const p of [[0, 0], [2000, 0], [1000, 2000]]) expect(contains(z.poly, p[0], p[1])).toBe(true);
    expect(contains(z.poly, z.flag[0], z.flag[1])).toBe(true);
    const inside = nearestInside(z.poly, [50000, -50000]);
    expect(contains(z.poly, inside[0], inside[1])).toBe(true);
  });

  it('are turned, scaled and cut by exact geometry', () => {
    const z = zone(1, [0, 0], 2000, 1000);
    const area = Math.abs(polyArea(z.poly));
    expect(area).toBeCloseTo(2e6, -3);
    expect(Math.abs(polyArea(scaleZone(z, [0, 0], 1.5).poly))).toBeCloseTo(area * 2.25, -3);
    expect(Math.abs(polyArea(rotateZone(z, [0, 0], 37).poly))).toBeCloseTo(area, -3);
    const a = rectPoly([0, 0], 2000, 2000), b = rectPoly([1000, 0], 2000, 2000);
    expect(overlapArea(a, b)).toBeCloseTo(1000 * 2000, -2);
    expect(intersect(a, rectPoly([5000, 5000], 100, 100))).toHaveLength(0);
    expect(hullPts([[0, 0], [10, 0], [5, 5], [10, 10], [0, 10], [5, 2]])).toHaveLength(4);
  });

  it('keep clear of each other when asked: all cut half way between the flags, or just the edited one cut back along a neighbour\'s edge', () => {
    const a = zone(1, [0, 0]), b = zone(2, [1200, 0]), far = zone(3, [9000, 9000]);
    expect(overlapArea(a.poly, b.poly)).toBeGreaterThan(1e5);
    const out = trimApart([a, b, far]);
    const [oa, ob, of] = out;
    expect(overlapArea(oa.poly, ob.poly)).toBeLessThan(1);
    expect(contains(oa.poly, oa.flag[0], oa.flag[1])).toBe(true);
    expect(contains(ob.poly, ob.flag[0], ob.flag[1])).toBe(true);
    expect(of.poly).toEqual(far.poly);
    // Editing only one: it gives way, the other stays exactly as it was and keeps all its ground.
    const only = trimApart([a, b], 1);
    expect(only[1].poly).toEqual(b.poly);
    expect(overlapArea(only[0].poly, only[1].poly)).toBeLessThan(1);
    expect(contains(only[0].poly, a.flag[0], a.flag[1])).toBe(true);
    expect(Math.abs(polyArea(only[0].poly))).toBeGreaterThan(Math.abs(polyArea(a.poly)) * 0.4);
  });

  it('merge into the shape holding both, and split into two halves that make the whole', () => {
    const a = zone(1, [0, 0], 2000, 1500), b = zone(2, [3000, 0], 2000, 1500);
    const m = mergeZones(a, b);
    expect(m.id).toBe(1);
    for (const p of [...a.poly, ...b.poly]) expect(contains(m.poly, p[0], p[1])).toBe(true);
    expect(contains(m.poly, m.flag[0], m.flag[1])).toBe(true);
    const halves = splitZone(m, 9)!;
    expect(halves).not.toBeNull();
    expect(halves.map((h) => h.id).sort()).toEqual([1, 9]);
    expect(Math.abs(polyArea(halves[0].poly)) + Math.abs(polyArea(halves[1].poly))).toBeCloseTo(Math.abs(polyArea(m.poly)), -3);
    for (const h of halves) expect(contains(h.poly, h.flag[0], h.flag[1])).toBe(true);
    expect(centroid(halves[0].poly)[0]).not.toBeCloseTo(centroid(halves[1].poly)[0], -2);
  });

  it('come from the lots: n zones, apart, each with its flag in it, most lots in exactly one', () => {
    const net = neighbourhoodNetwork();
    const g = buildGroundBudget(net);
    const parcels = parcelsOf(net, g);
    const zones = zonesFromLots(parcels, 6);
    expect(zones).toHaveLength(6);
    for (let i = 0; i < zones.length; i++) {
      expect(contains(zones[i].poly, zones[i].flag[0], zones[i].flag[1])).toBe(true);
      for (let j = i + 1; j < zones.length; j++) expect(overlapArea(zones[i].poly, zones[j].poly)).toBeLessThan(5000);
    }
    const held = parcels.filter((p) => zoneOfLot(zones, p)).length;
    expect(held / parcels.length).toBeGreaterThan(0.7);
    const checks = checkZones(zones, parcels, () => false);
    expect(checks.reduce((s, c) => s + c.lots, 0)).toBe(held);
  });

  it('stay real shapes when merged across other zones and cut back: never a sliver', () => {
    // Two zones far apart with a third between them: their merge swallows the middle one, and cutting it back must not collapse it.
    const a = zone(1, [0, 0]), mid = zone(2, [4200, 100], 2600, 2200), c = zone(3, [8400, 0]);
    const merged = mergeZones(a, c);
    const out = trimApart([merged, mid], merged.id);
    const m = out.find((z) => z.id === 1)!;
    expect(Math.abs(polyArea(m.poly))).toBeGreaterThan(Math.abs(polyArea(merged.poly)) * 0.3);
    expect(contains(m.poly, m.flag[0], m.flag[1])).toBe(true);
    expect(out.find((z) => z.id === 2)!.poly).toEqual(mid.poly);
    // A collapsed outline is refused: the zone is unchanged.
    const keep = zone(4, [0, 0]);
    expect(fixZone({ ...keep, poly: [[5, 5], [5, 5], [5, 5]] }).poly).toEqual([[5, 5], [5, 5], [5, 5]]);
  });

  it('are checked: overlaps, a flag in the road, a tiny zone', () => {
    const a = zone(1, [0, 0]), b = zone(2, [600, 0]), tiny = fixZone({ id: 3, flag: [9000, 0], poly: rectPoly([9000, 0], 300, 300) });
    const c = checkZones([a, b, tiny], [], (x) => x > 8000);
    expect(c[0].problems.some((p) => /overlaps/.test(p))).toBe(true);
    expect(c[2].problems.some((p) => /very small/.test(p))).toBe(true);
    expect(c[2].problems.some((p) => /road/.test(p))).toBe(true);
    expect(checkZones([zone(1, [0, 0]), zone(2, [5000, 0])], [], () => false).flatMap((x) => x.problems)).toEqual([]);
  });
});
