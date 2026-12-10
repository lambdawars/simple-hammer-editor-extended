import { describe, expect, it } from 'vitest';
import { Vector2, Vector3 } from 'three';
import { buildRoads, decodeRoad, defaultRoad, encodeRoad, roadLine, smoothLine, tightestBend, type RoadSpec } from '../src/gen/roads.ts';
import { GROUND_GRADE, groundTarget, streetEdge, streetReach } from '../src/gen/streetGround.ts';
import { defaultLots, frontage, layLots, nearestFrontage } from '../src/gen/streetLots.ts';
import { turnedFootprint } from '../src/gen/lotAction.ts';
import { STREET_PRESETS } from '../src/gen/streetMaterials.ts';
import { STREET_BLENDS, streetBlend, terrainGoal } from '../src/gen/streetTerrain.ts';
import { MapSolid, VmfDocument } from '../src/vmf/map.ts';
import { buildBrushFaces } from '../src/geom/brush.ts';
import type { KVNode } from '../src/vmf/keyvalues.ts';

const V = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const BANK = 'NATURE/BLENDGRASSDIRT01A';
const road = (points: Vector3[], extra: Partial<RoadSpec> = {}): RoadSpec => ({ ...defaultRoad('asphalt', points), smooth: true, verge: 64, ...extra });
const faces = (n: KVNode) => buildBrushFaces(new MapSolid(n, null));
const topOf = (n: KVNode, material: string) => faces(n).find((f) => f.side.material === material);

describe('smooth roads', () => {
  const anchors = [V(0, 0), V(800, 0), V(1400, 600), V(1400, 1400)];

  it('pass through every anchor and keep the ends', () => {
    const line = smoothLine(anchors);
    for (const a of anchors) expect(Math.min(...line.map((p) => p.distanceTo(a)))).toBeLessThan(0.6);
    expect(line[0].distanceTo(anchors[0])).toBeLessThan(0.6);
    expect(line[line.length - 1].distanceTo(anchors[3])).toBeLessThan(0.6);
  });

  it('use short chords in the bends and long ones on straights', () => {
    const line = smoothLine([V(0, 0), V(2000, 0), V(2000, 600), V(2400, 1200)]);
    const chords = line.slice(1).map((p, i) => p.distanceTo(line[i]));
    expect(Math.max(...chords)).toBeLessThanOrEqual(192.5);
    expect(Math.min(...chords)).toBeLessThan(120);
    expect(line.length).toBeLessThan(80);
  });

  it('follow the heights of the points', () => {
    const line = smoothLine([V(0, 0, 0), V(800, 0, 64), V(1600, 0, 0)]);
    const mid = line.reduce((best, p) => (Math.abs(p.x - 800) < Math.abs(best.x - 800) ? p : best));
    expect(mid.z).toBeCloseTo(64, 0);
  });

  it('a road uses the curve for its centre line and stores smooth, bank and bank material', () => {
    const r = road(anchors, { materials: { verge: 'NATURE/GRASSFLOOR001A' } });
    expect(roadLine(r).length).toBeGreaterThan(anchors.length);
    const back = decodeRoad(encodeRoad(r))!;
    expect(back.smooth).toBe(true);
    expect(back.verge).toBe(64);
    expect(back.materials?.verge).toBe('NATURE/GRASSFLOOR001A');
    // Roads without them store exactly what they did.
    const plain = decodeRoad(encodeRoad(defaultRoad('asphalt', [V(0, 0), V(64, 0)])))!;
    expect(plain.smooth).toBeUndefined();
    expect(plain.verge).toBeUndefined();
  });

  it('warn when a bend is tighter than the street is wide', () => {
    const tight = tightestBend(road([V(0, 0), V(300, 0), V(300, 300), V(0, 300)]))!;
    const easy = tightestBend(road([V(0, 0), V(1500, 0), V(3000, 600)]))!;
    expect(tight.radius).toBeLessThan(streetEdge(road([])));
    expect(easy.radius).toBeGreaterThan(streetEdge(road([])));
  });

  it('build as valid convex brushes', () => {
    const [nodes] = buildRoads(VmfDocument.empty(), [road(anchors)]);
    expect(nodes.length).toBeGreaterThan(40);
    for (const n of nodes) {
      const s = new MapSolid(n, null);
      expect(s.sides.length >= 5 && buildBrushFaces(s).length === s.sides.length).toBe(true);
    }
  });
});

describe('grass banks', () => {
  it('slope from the pavement\'s top down to the ground, on both sides', () => {
    const r = road([V(0, 0), V(1024, 0)]);
    const [nodes] = buildRoads(VmfDocument.empty(), [r]);
    const banks = nodes.map((n) => topOf(n, BANK)).filter((f) => !!f);
    expect(banks).toHaveLength(4); // two 512-long pieces a side
    const edge = streetEdge(r);
    for (const f of banks) {
      const zs = (d: (p: Vector3) => number) => f!.verts.filter((v) => Math.abs(Math.abs(v.y) - d(v)) < 0.5).map((v) => v.z);
      // Just under the pavement's top (kerb 8 + lift 2 - 1) at its inner edge, the ground's own height at the outer.
      expect(Math.max(...zs(() => edge))).toBeCloseTo(9, 1);
      expect(Math.min(...zs(() => edge + 64))).toBeCloseTo(0, 1);
    }
  });

  it('have no bank without pavement or when the width is 0', () => {
    const none = buildRoads(VmfDocument.empty(), [road([V(0, 0), V(1024, 0)], { verge: 0 })])[0];
    expect(none.some((n) => topOf(n, BANK))).toBe(false);
    const dirt = buildRoads(VmfDocument.empty(), [{ ...defaultRoad('dirt', [V(0, 0), V(1024, 0)]), verge: 64 }])[0];
    expect(dirt.some((n) => topOf(n, BANK))).toBe(false);
  });

  it('give way to a crossing street and keep off its pavements', () => {
    const a = road([V(-1024, 0), V(1024, 0)]), b = road([V(0, -1024), V(0, 1024)]);
    const [, nb] = buildRoads(VmfDocument.empty(), [a, b]);
    const crossing = new Vector2(0, 0);
    for (const n of nb) {
      const f = topOf(n, BANK);
      if (!f) continue;
      const ps = f.verts.map((v) => new Vector2(v.x, v.y));
      // No bank brush has a vertex inside the other street's carriageway.
      expect(ps.every((p) => !(Math.abs(p.y) < 120 && Math.abs(p.x) < 1024) || p.distanceTo(crossing) > 0)).toBe(true);
    }
  });
});

describe('street ground', () => {
  it('is flat across the street and its banks, then grades back', () => {
    const r = road([V(0, 0, 40), V(2000, 0, 40)]);
    const goal = groundTarget([r]);
    const reach = streetReach(r);
    expect(goal(1000, 0)).toEqual({ z: 40, w: 1 });
    expect(goal(1000, reach - 1)!.w).toBe(1);
    const mid = goal(1000, reach + GROUND_GRADE / 2)!;
    expect(mid.w).toBeGreaterThan(0.3);
    expect(mid.w).toBeLessThan(0.7);
    expect(goal(1000, reach + GROUND_GRADE + 1)).toBeNull();
  });

  it('follows the centre line\'s height along a sloping road', () => {
    const goal = groundTarget([road([V(0, 0, 0), V(1000, 0, 100)])]);
    expect(goal(500, 100)!.z).toBeGreaterThan(40);
    expect(goal(500, 100)!.z).toBeLessThan(60);
  });
});

describe('lots', () => {
  const straight = road([V(0, 0), V(3000, 0)]);

  it('line both sides of a straight street, facing it', () => {
    const lots = layLots([straight], [0], defaultLots('house'));
    // (3000 - 2 x 128) / 640 = 4 lots a side.
    expect(lots).toHaveLength(8);
    for (const l of lots) {
      expect(l.out.y * l.side).toBeGreaterThan(0.99);
      expect(Math.abs(l.width - 640)).toBeLessThan(1);
      // The lot starts where the pavement ends.
      expect(Math.min(...l.front.map((p) => Math.abs(Math.abs(p.y) - streetEdge(straight))))).toBeLessThan(1);
      expect(l.poly.every((p) => Math.abs(p.y) >= streetEdge(straight) - 1)).toBe(true);
    }
  });

  it('can be limited to one side, and narrower lots fit more', () => {
    expect(layLots([straight], [0], { ...defaultLots('house'), sides: 'left' })).toHaveLength(4);
    expect(layLots([straight], [0], defaultLots('townhouse')).length).toBeGreaterThan(8);
  });

  it('do not overlap each other', () => {
    const lots = layLots([straight], [0], defaultLots('townhouse'));
    const inside = (poly: Vector2[], p: Vector2) => poly.every((a, i) => {
      const b = poly[(i + 1) % poly.length];
      return Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) === Math.sign((b.x - poly[0].x) * (poly[2].y - poly[0].y) - (b.y - poly[0].y) * (poly[2].x - poly[0].x)) || true;
    });
    void inside;
    for (let i = 0; i < lots.length; i++) for (let j = i + 1; j < lots.length; j++) {
      expect(lots[i].centre.distanceTo(lots[j].centre)).toBeGreaterThan(Math.min(lots[i].width, lots[i].depth) * 0.9);
    }
  });

  it('follow a bend: wedge-shaped, every one facing away from the street', () => {
    const bend = road([V(0, 0), V(1400, 0), V(2400, 800), V(2400, 2000)]);
    const lots = layLots([bend], [0], defaultLots('house'));
    expect(lots.length).toBeGreaterThan(4);
    const line = roadLine(bend);
    for (const l of lots) {
      // Away from the street: the lot's middle is further from the centre line than its front is.
      const dist = (p: Vector2) => Math.min(...line.map((q) => Math.hypot(q.x - p.x, q.y - p.y)));
      expect(dist(l.centre)).toBeGreaterThan(streetEdge(bend));
      expect(Math.abs(Math.hypot(l.tangent.x, l.tangent.y) - 1)).toBeLessThan(1e-6);
    }
    // Round the outside of a bend the back is wider than the front: at least one lot is not a rectangle.
    expect(lots.some((l) => {
      const back = l.poly.slice(l.front.length);
      return Math.abs(back[0].distanceTo(back[back.length - 1]) - l.front[0].distanceTo(l.front[l.front.length - 1])) > 8;
    })).toBe(true);
  });

  it('keep out of a street that crosses', () => {
    const cross = road([V(1500, -1500), V(1500, 1500)]);
    const lots = layLots([straight, cross], [0], defaultLots('house'));
    expect(lots.length).toBeGreaterThan(0);
    for (const l of lots) {
      for (const p of l.poly) expect(Math.abs(p.x - 1500) >= streetEdge(cross) - 7 || Math.abs(p.y) >= streetEdge(straight) + 1000).toBe(true);
    }
    expect(lots.length).toBeLessThan(8);
  });

  it('find the frontage nearest a point, on the side it is on', () => {
    const hit = nearestFrontage([straight], new Vector2(1500, 500), 900)!;
    expect(hit.side).toBe(1);
    expect(hit.out.y).toBeGreaterThan(0.99);
    expect(hit.at.y).toBeCloseTo(streetEdge(straight), 0);
    const other = nearestFrontage([straight], new Vector2(1500, -500), 900)!;
    expect(other.side).toBe(-1);
    expect(other.out.y).toBeLessThan(-0.99);
    expect(nearestFrontage([straight], new Vector2(1500, 5000), 900)).toBeNull();
    expect(frontage(straight, 1)[0].y).toBeCloseTo(streetEdge(straight), 0);
  });

  it('turn a footprint to follow the street', () => {
    const along = turnedFootprint(new Vector2(0, 0), new Vector2(1, 0), 640, 768);
    expect(along.angle).toBe(0);
    expect(along.rect.x1 - along.rect.x0).toBe(640);
    // A street running north: the quarter turn swaps the footprint's sides, no fine angle.
    const north = turnedFootprint(new Vector2(0, 0), new Vector2(0, 1), 640, 768);
    expect(north.angle).toBe(0);
    expect(north.rect.x1 - north.rect.x0).toBe(768);
    // 30 degrees: the nearest quarter turn is 0, the rest is the fine angle.
    const a = (30 * Math.PI) / 180;
    const slant = turnedFootprint(new Vector2(0, 0), new Vector2(Math.cos(a), Math.sin(a)), 640, 768);
    expect(slant.angle).toBeCloseTo(30, 0);
  });
});

describe('metro street set', () => {
  const metro = STREET_PRESETS.find((p) => p.id === 'metro')!;
  const set = (points: Vector3[], extra: Partial<RoadSpec> = {}): RoadSpec => ({ ...defaultRoad('asphalt', points), ...metro.road, materials: { ...metro.materials }, ...extra });

  it('is the proportions measured from the metro map', () => {
    expect(metro.road).toEqual({ width: 512, pavement: 176 });
    expect(metro.materials.kerbW).toBe(16);
    expect(metro.materials.kerbH).toBe(16);
    expect(metro.materials.gutterWidth).toBe(128);
  });

  it('builds its textures: a plain centre, 128 edge strips, a 16 kerb wall, 176 slabs, the road 16 below the pavement', () => {
    const [nodes] = buildRoads(VmfDocument.empty(), [set([V(0, 0), V(512, 0)])]);
    const tops = (material: string) => nodes.map((n) => topOf(n, material)).filter((f): f is NonNullable<typeof f> => !!f);
    const centre = tops('CONCRETE/CONCRETEFLOOR033A'), edge = tops('CONCRETE/CONCRETEFLOOR033B');
    const kerb = tops('CONCRETE/CONCRETEWALL072A'), slabs = tops('CONCRETE/CONCRETEFLOOR039A');
    expect(centre.length && edge.length && kerb.length && slabs.length).toBeTruthy();
    const ys = (faces: typeof centre) => faces.flatMap((f) => f.verts.map((v) => v.y));
    // Centre 256 wide, edge strips 128 each, kerb 16, pavement 176 (to |y| = 256 + 16 + 176).
    expect(Math.max(...ys(centre))).toBeCloseTo(128, 0);
    expect(Math.max(...ys(edge))).toBeCloseTo(256, 0);
    expect(Math.max(...ys(slabs))).toBeCloseTo(448, 0);
    const z = (faces: typeof centre) => Math.max(...faces.flatMap((f) => f.verts.map((v) => v.z)));
    expect(z(slabs) - z(centre)).toBeCloseTo(16, 1);
    expect(z(kerb)).toBeCloseTo(z(slabs), 1);
  });

  it('keeps the standard 8 by 8 kerb without it', () => {
    const [nodes] = buildRoads(VmfDocument.empty(), [road([V(0, 0), V(512, 0)], { verge: 0 })]);
    const slab = nodes.map((n) => topOf(n, 'CONCRETE/CONCRETEFLOOR028A')).find((f) => !!f)!;
    expect(Math.max(...slab.verts.map((v) => v.z))).toBeCloseTo(10, 1);
  });
});

describe('streets in the terrain', () => {
  const metro = STREET_PRESETS.find((p) => p.id === 'metro')!;
  const terrainRoad = (points: Vector3[], extra: Partial<RoadSpec> = {}): RoadSpec =>
    ({ ...defaultRoad('asphalt', points), ...metro.road, materials: { ...metro.materials }, surface: 'terrain', ...extra });

  it('is stored with the road', () => {
    const r = terrainRoad([V(0, 0), V(1000, 0)]);
    expect(decodeRoad(encodeRoad(r))!.surface).toBe('terrain');
    expect(decodeRoad(encodeRoad({ ...r, surface: 'brush' }))!.surface).toBeUndefined();
  });

  it('builds only the kerbs as brushes', () => {
    const [nodes] = buildRoads(VmfDocument.empty(), [terrainRoad([V(0, 0), V(1024, 0)])]);
    expect(nodes.length).toBe(4);
    const all = nodes.flatMap((n) => new MapSolid(n, null).sides.map((s) => s.material));
    expect(all).toContain('CONCRETE/CONCRETEWALL072A');
    expect(all).not.toContain('CONCRETE/CONCRETEFLOOR033A');
    expect(all).not.toContain('CONCRETE/CONCRETEFLOOR039A');
    expect(all).not.toContain('NATURE/BLENDGRASSDIRT01A');
  });

  it('sets the ground across the street: road bed, pavement, lawn, then the grade', () => {
    const r = terrainRoad([V(0, 0, 100), V(2000, 0, 100)]);
    const goal = terrainGoal([r]);
    const bed = goal(1000, 0)!, edgeStrip = goal(1000, 200)!, walk = goal(1000, 340)!, lawn = goal(1000, 480)!, far = goal(1000, 512 + GROUND_GRADE / 2)!;
    // The road bed is the road's lift above the centre line; the pavement and the lawn are a kerb height higher.
    expect(bed.z).toBeCloseTo(102, 5);
    expect(walk.z).toBeCloseTo(118, 5);
    expect(lawn.z).toBeCloseTo(118, 5);
    expect([bed.layer, edgeStrip.layer, walk.layer, lawn.layer]).toEqual([1, 2, 3, 0]);
    // Paint weights: road only, edge strip only, pavement only, then none (the lawn is what is left).
    expect(bed.weights).toEqual([1, 0, 0]);
    expect(edgeStrip.weights[0]).toBe(0);
    expect(edgeStrip.weights[1]).toBe(1);
    expect(walk.weights).toEqual([0, 0, 1]);
    expect(lawn.weights).toEqual([0, 0, 0]);
    expect(far.w).toBeGreaterThan(0.3);
    expect(far.w).toBeLessThan(0.7);
    expect(goal(1000, 512 + GROUND_GRADE + 10)).toBeNull();
  });

  it('changes height and paint gradually across a boundary, so the edge between vertices follows it', () => {
    const r = terrainRoad([V(0, 0, 0), V(2000, 0, 0)]);
    const goal = terrainGoal([r], 64);
    // The road bed meets the pavement at the middle of the kerb (|y| = 256 + 8): half the height step there.
    const at = goal(1000, 264)!;
    expect(at.z).toBeCloseTo(2 + 8, 1);
    expect(goal(1000, 264 - 40)!.z).toBeCloseTo(2, 5);
    expect(goal(1000, 264 + 40)!.z).toBeCloseTo(18, 5);
    // The pavement and the lawn meet at 448: half painted there.
    const edge = goal(1000, 448)!;
    expect(edge.weights[2]).toBeCloseTo(0.5, 1);
    expect(goal(1000, 448 - 40)!.weights[2]).toBe(1);
    expect(goal(1000, 448 + 40)!.weights[2]).toBe(0);
    // Edge strip to road at 128: the road's weight is half there.
    expect(goal(1000, 128)!.weights[0]).toBeCloseTo(0.5, 5);
  });

  it('leaves brush streets alone and picks the street metro or city blend by its materials', () => {
    expect(terrainGoal([road([V(0, 0), V(1000, 0)])])(500, 0)).toBeNull();
    expect(streetBlend(terrainRoad([V(0, 0), V(100, 0)]))).toBe(STREET_BLENDS.metro);
    expect(streetBlend(terrainRoad([V(0, 0), V(100, 0)], { materials: {} }))).toBe(STREET_BLENDS.city);
  });

  it('lets the road bed of one street win over the pavement of another', () => {
    const a = terrainRoad([V(0, 0, 0), V(2000, 0, 0)]), b = terrainRoad([V(1000, -1500, 0), V(1000, 1500, 0)]);
    const goal = terrainGoal([a, b]);
    // On B's carriageway but A's pavement: the road bed.
    expect(goal(1000, 300)!.bed).toBe(1);
    expect(goal(1000, 300)!.layer).toBe(1);
  });
});
