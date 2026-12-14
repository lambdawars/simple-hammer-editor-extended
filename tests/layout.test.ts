import { describe, expect, it } from 'vitest';
import {
  CELL, CLEAR, across, areaAt, areaById, drawArea, emptyLayout, lineDistance, moveArea, paint, pieces, placePoints, refill, removeArea, reroll, resize, rule,
  roadsOf, setRoad, stepSetup, strokeArea, surprise, tidy, type Fill, type Layout, type XY,
} from '../src/layout/model.ts';
import { blending, grow, outline, touching } from '../src/layout/fill.ts';
import { buildMap } from '../src/layout/build.ts';
import { readCaptureAreas } from '../src/gen/captureStore.ts';

type Kind = Exclude<Fill, 'none'>;
/** One stroke of the brush, as the window makes it. */
function stroke(l: Layout, fill: Kind, from: XY, to: XY = from, r = 1200): number {
  const id = strokeArea(l, fill, from[0], from[1], r, 7);
  paint(l, id, from, to, r);
  return id;
}
const circle = (x: number, y: number, r: number): XY[] => Array.from({ length: 40 }, (_, i): XY => [x + Math.cos((i / 40) * Math.PI * 2) * r, y + Math.sin((i / 40) * Math.PI * 2) * r]);

describe('drawing and brushing', () => {
  it('makes an area of the shape drawn, over what was there', () => {
    const l = emptyLayout(12288);
    const woods = drawArea(l, 'woods', circle(0, 0, 4000))!;
    const square = drawArea(l, 'square', circle(0, 0, 1500))!;
    expect(areaAt(l, 0, 0).id).toBe(square.id);
    expect(areaAt(l, 3000, 0).id).toBe(woods.id);
    expect(areaAt(l, 5500, 5500).id).toBe(0);
    expect(drawArea(l, 'houses', circle(0, 0, 100))).toBeNull();
    expect(l.areas).toHaveLength(3);
    expect(l.cells).toHaveLength(across(l) ** 2);
  });
  it('makes the area under the brush bigger, whatever is picked', () => {
    const l = emptyLayout(12288);
    const id = stroke(l, 'houses', [0, 0]);
    expect(stroke(l, 'woods', [500, 0], [4000, 0])).toBe(id);
    expect(areaAt(l, 4000, 0).id).toBe(id);
    expect(stroke(l, 'houses', [0, 2000])).toBe(id);
    expect(stroke(l, 'houses', [-4500, -4500])).not.toBe(id);
  });
  it('rubs out to bare paper and sweeps up scraps', () => {
    const l = emptyLayout(12288);
    stroke(l, 'houses', [0, 0], [0, 0], 1500);
    paint(l, 0, [0, 0], [0, 0], 600);
    expect(areaAt(l, 0, 0).id).toBe(0);
    l.cells[0] = l.areas[1].id;
    tidy(l);
    expect(l.cells[0]).toBe(0);
    expect(pieces(l).length).toBeGreaterThanOrEqual(2);
  });
  it('outlines an area with closed rings, at the sheet’s edge too', () => {
    const l = emptyLayout(12288);
    const a = drawArea(l, 'open', [[-7000, -7000], [0, -7000], [0, 0], [-7000, 0]])!;
    const [ring] = outline(l, a.id);
    expect(ring.length).toBeGreaterThan(40);
    for (let i = 0; i < ring.length; i++) expect(Math.hypot(ring[i][0] - ring[(i + 1) % ring.length][0], ring[i][1] - ring[(i + 1) % ring.length][1])).toBeLessThan(CELL * 3);
  });
});

describe('moving and resizing', () => {
  it('moves an area with its pattern, and the neighbours close up', () => {
    const l = emptyLayout(12288);
    const under = drawArea(l, 'fields', circle(0, 0, 3500))!.id;
    const top = drawArea(l, 'blocks', circle(-800, 0, 1200))!.id;
    const moved = moveArea(l, top, 16 * CELL, 0);
    expect(areaAt(moved, -1500, 0).id).toBe(under);
    expect(areaAt(moved, -800 + 16 * CELL, 0).id).toBe(top);
    expect(areaById(moved, top)!.x).toBe(areaById(l, top)!.x + 16 * CELL);
    removeArea(moved, top);
    expect(moved.cells.includes(top)).toBe(false);
  });
  it('keeps the sketch on a sheet of another size', () => {
    const l = emptyLayout(12288);
    const id = stroke(l, 'houses', [3000, 0]);
    const small = resize(l, 8192);
    expect(small.cells).toHaveLength(64 * 64);
    expect(areaAt(small, 2000, 0).id).toBe(id);
  });
});

describe('fillings', () => {
  const filled = (fill: Kind) => {
    const l = emptyLayout(12288);
    const a = drawArea(l, fill, circle(0, 0, 3000), 5)!;
    return { l, a };
  };
  it('has a few large single-storey buildings that do not run into each other', () => {
    for (const fill of ['houses', 'blocks', 'sheds', 'ruins'] as Kind[]) {
      const { l } = filled(fill);
      const g = grow(l);
      expect(g.buildings.length, fill).toBeGreaterThan(0);
      expect(g.buildings.length, fill).toBeLessThan(9);
      for (const b of g.buildings) {
        expect(Math.hypot(b.x, b.y), fill).toBeLessThan(3100);
        expect(b.h, fill).toBeLessThanOrEqual(224);
        expect(Math.min(b.w, b.d), fill).toBeGreaterThanOrEqual(320);
      }
      if (fill !== 'houses') g.buildings.forEach((b, i) => g.buildings.slice(i + 1).forEach((o) => expect(touching(b, o)).toBe(false)));
      expect(grow(l)).toEqual(g);
    }
  });
  it('gives a capture point up to three buildings of its own, by lot', () => {
    const counts = new Set<number>();
    for (let seed = 1; seed < 30; seed++) {
      const l = emptyLayout(12288);
      l.show.roads = false;
      drawArea(l, 'houses', circle(0, 0, 4000), seed)!.amount = 0.001;
      l.points = [{ id: 1, kind: 'capture', x: 0, y: 0, auto: false }];
      const near = grow(l).buildings.filter((b) => Math.hypot(b.x, b.y) < 1400 && b.w > 400);
      expect(near.length).toBeLessThanOrEqual(3);
      counts.add(near.length);
    }
    expect(counts.has(0) && counts.has(1) && counts.has(2)).toBe(true);
  });
  it('gives each filling its own marks', () => {
    expect(grow(filled('woods').l).trees.length).toBeGreaterThan(100);
    expect(grow(filled('fields').l).patches[0].marks.some((m) => m.kind === 'parcel')).toBe(true);
    expect(grow(filled('square').l).rounds.some((r) => r.monument)).toBe(true);
    expect(grow(filled('water').l).buildings).toHaveLength(0);
  });
  it('rearranges on a new seed, by arrangement, turn and amount', () => {
    const { l, a } = filled('houses');
    const first = grow(l).buildings;
    const after = (patch: Partial<typeof a>) => { const was = { ...a }; Object.assign(a, patch); const g = grow(l).buildings; Object.assign(a, was); return g; };
    expect(after({ seed: 99 })).not.toEqual(first);
    expect(after({ arrange: 'rows' })).not.toEqual(first);
    expect(after({ amount: 0.2 }).length).toBeLessThan(first.length);
    for (const b of after({ arrange: 'ring' }).filter((q) => q.w > 400)) expect(Math.hypot(b.x, b.y)).toBeGreaterThan(1500);
    refill(a, 'woods');
    expect(grow(l).buildings).toHaveLength(0);
  });
  it('puts up the edge in stretches, other stretches on another seed', () => {
    const { l, a } = filled('open');
    expect(grow(l).walls).toHaveLength(0);
    Object.assign(a, { edge: 'wall', enclose: 0.7 });
    const first = grow(l).walls;
    const length = first.reduce((s, w) => s + Math.hypot(w.a[0] - w.b[0], w.a[1] - w.b[1]), 0);
    expect(length).toBeGreaterThan(Math.PI * 2000);
    expect(length).toBeLessThan(Math.PI * 6000);
    // (Straight stretches, not a run of little bends.)
    expect(length / first.length).toBeGreaterThan(300);
    a.wallSeed = 40;
    expect(grow(l).walls).not.toEqual(first);
  });
});

describe('enclosure', () => {
  const run = (w: { a: XY; b: XY }) => Math.hypot(w.a[0] - w.b[0], w.a[1] - w.b[1]);
  const alone = (edge: 'none' | 'wall', enclose: number) => {
    const l = emptyLayout(12288);
    l.show = { roads: false, points: false };
    const a = drawArea(l, 'open', circle(0, 0, 3000), 5)!;
    Object.assign(a, { edge, enclose, amount: 0 });
    return grow(l);
  };
  it('closes as much of the rim with walls as is asked', () => {
    const at = (v: number) => alone('wall', v).walls.reduce((s, w) => s + run(w), 0);
    expect(at(0)).toBe(0);
    expect(at(1)).toBeGreaterThan(Math.PI * 6000 * 0.9);
    expect(at(0.5)).toBeGreaterThan(at(1) * 0.35);
    expect(at(0.5)).toBeLessThan(at(1) * 0.65);
  });
  it('closes it with buildings where there are no walls', () => {
    expect(alone('none', 0).buildings).toHaveLength(0);
    const half = alone('none', 0.5).buildings, full = alone('none', 1).buildings;
    expect(full.length).toBeGreaterThan(half.length + 4);
    for (const b of full) expect(Math.hypot(b.x, b.y)).toBeGreaterThan(2200);
    expect(alone('none', 1).walls).toHaveLength(0);
  });
});

describe('shared borders', () => {
  const run = (w: { a: XY; b: XY }) => Math.hypot(w.a[0] - w.b[0], w.a[1] - w.b[1]);
  const pair = () => {
    const l = emptyLayout(12288);
    l.show = { roads: false, points: false };
    const box = (x0: number, x1: number): XY[] => [[x0, -3000], [x1, -3000], [x1, 3000], [x0, 3000]];
    const west = drawArea(l, 'open', box(-4000, 0), 3)!, east = drawArea(l, 'open', box(0, 4000), 4)!;
    for (const a of [west, east]) Object.assign(a, { edge: 'wall', enclose: 1, amount: 0 });
    const onBorder = () => grow(l).walls.filter((w) => Math.abs((w.a[0] + w.b[0]) / 2) < 400 && Math.abs(w.a[1] - w.b[1]) > 100).reduce((s, w) => s + run(w), 0);
    return { l, west, east, onBorder };
  };
  it('puts one wall on a border both sides close, not two', () => {
    const { onBorder } = pair();
    expect(onBorder()).toBeGreaterThan(4500);
    expect(onBorder()).toBeLessThan(6600);
  });
  it('lets the setting made last open or close it', () => {
    const { l, west, east, onBorder } = pair();
    west.enclose = 0;
    rule(l, west);
    expect(onBorder()).toBe(0);
    rule(l, east);
    expect(onBorder()).toBeGreaterThan(4500);
  });
  it('leaves a gate for a road, unless told not to', () => {
    const { l, west, east } = pair();
    l.show = { roads: true, points: true };
    l.points = [{ id: 1, kind: 'spawn', x: -5000, y: 0, auto: false }, { id: 2, kind: 'spawn', x: 5000, y: 0, auto: false }];
    const total = () => grow(l).walls.reduce((s, w) => s + run(w), 0);
    const open = total();
    west.gates = east.gates = false;
    expect(total()).toBeGreaterThan(open + 500);
  });
});

describe('walls and buildings', () => {
  it('stops every wall at a building, never running it through one', () => {
    let walls = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const l = surprise(12288, { seed, points: 5 });
      for (const a of l.areas) if (a.id) Object.assign(a, { edge: 'wall', enclose: 1, gates: false });
      const g = grow(l);
      walls += g.walls.length;
      for (const w of g.walls) {
        for (let i = 0; i <= 20; i++) {
          const x = w.a[0] + ((w.b[0] - w.a[0]) * i) / 20, y = w.a[1] + ((w.b[1] - w.a[1]) * i) / 20;
          for (const b of g.buildings) {
            const u = (x - b.x) * Math.cos(b.angle) + (y - b.y) * Math.sin(b.angle), v = -(x - b.x) * Math.sin(b.angle) + (y - b.y) * Math.cos(b.angle);
            expect(Math.abs(u) < b.w / 2 && Math.abs(v) < b.d / 2).toBe(false);
          }
        }
      }
    }
    expect(walls).toBeGreaterThan(100);
  });
});

describe('rerolling', () => {
  it('sets an area up another way, and goes back and forward again', () => {
    const l = emptyLayout(12288);
    const a = drawArea(l, 'houses', circle(0, 0, 3500), 5)!;
    let n = 0;
    const random = () => ((n = (n + 0.37) % 1), n);
    const first = grow(l), was = a.arrange;
    reroll(a, random);
    expect(a.arrange).not.toBe(was);
    const second = grow(l);
    expect(second.buildings).not.toEqual(first.buildings);
    expect(stepSetup(a, 'back')).toBe(true);
    expect(grow(l).buildings).toEqual(first.buildings);
    expect(stepSetup(a, 'back')).toBe(false);
    expect(stepSetup(a, 'ahead')).toBe(true);
    expect(grow(l).buildings).toEqual(second.buildings);
  });
});

describe('transitions', () => {
  /** Woods to the west, houses to the east, meeting down the middle. */
  const meeting = (blend: number, both = 0) => {
    const l = emptyLayout(12288);
    l.show = { roads: false, points: false };
    const west = drawArea(l, 'woods', [[-6000, -6000], [0, -6000], [0, 6000], [-6000, 6000]], 3)!;
    const east = drawArea(l, 'houses', [[0, -6000], [6000, -6000], [6000, 6000], [0, 6000]], 4)!;
    west.blend = both;
    east.blend = blend;
    return { l, west, east };
  };
  it('has a hard edge at nothing', () => {
    const g = grow(meeting(0).l);
    expect(g.trees.filter((t) => t.x > 200 && t.r > 125)).toHaveLength(0);
    expect(g.buildings.filter((b) => b.x < 0)).toHaveLength(0);
  });
  it('lets the neighbour into the blended area only, thinning the further in', () => {
    const { l } = meeting(0.8);
    const g = grow(l);
    // (Woods trees are the large ones: a house's garden trees are smaller.)
    const woods = g.trees.filter((t) => t.x > 100 && t.r > 125);
    const near = woods.filter((t) => t.x < 1200).length, far = woods.filter((t) => t.x > 3000 && t.x < 4100).length;
    expect(near).toBeGreaterThan(20);
    expect(far).toBeLessThan(near / 3);
    expect(g.buildings.filter((b) => b.x < -200)).toHaveLength(0);
  });
  it('moves buildings out of the blended ground', () => {
    const { l, east } = meeting(0);
    refill(east, 'sheds');
    const near = (blend: number) => {
      let n = 0;
      for (let seed = 1; seed <= 12; seed++) { east.seed = seed; east.blend = blend; n += grow(l).buildings.filter((b) => b.x > 0 && b.x < 1500).length; }
      return n;
    };
    expect(near(0.9)).toBeLessThan(near(0));
  });
  it('meets in between where both sides blend', () => {
    const { l, west, east } = meeting(0.5, 0.5);
    const { share, from } = blending(l);
    expect(Math.max(...share)).toBeLessThanOrEqual(0.5);
    expect(from.includes(west.id) && from.includes(east.id)).toBe(true);
  });
});

describe('points and roads that place themselves', () => {
  const drawn = () => {
    const l = emptyLayout(12288, 5);
    drawArea(l, 'houses', circle(-3500, 0, 2000));
    drawArea(l, 'woods', circle(0, 2000, 2000));
    drawArea(l, 'blocks', circle(3500, 0, 2000));
    placePoints(l);
    return l;
  };
  it('leaves a blank sheet blank', () => {
    const l = emptyLayout(12288);
    placePoints(l);
    expect(l.points).toHaveLength(0);
    expect(grow(l).roads).toHaveLength(0);
  });
  it('puts two bases apart and the capture points asked for between them', () => {
    const l = drawn();
    const bases = l.points.filter((p) => p.kind === 'spawn');
    expect(bases).toHaveLength(2);
    expect(Math.abs(bases[0].x - bases[1].x)).toBeGreaterThan(6000);
    expect(l.points.filter((p) => p.kind === 'capture')).toHaveLength(5);
  });
  it('keeps what was moved by hand, and the suggestions when a little is added elsewhere', () => {
    const l = drawn();
    Object.assign(l.points.find((p) => p.kind === 'capture')!, { x: 100, y: -4000, auto: false });
    placePoints(l);
    const was = JSON.stringify(l.points);
    stroke(l, 'fields', [0, -5000], [0, -5000], 600);
    placePoints(l);
    expect(JSON.stringify(l.points)).toBe(was);
  });
  it('joins every point by a winding road, keeps it clear, and obeys what was chosen', () => {
    const l = drawn();
    const roads = roadsOf(l);
    expect(new Set(roads.flatMap((r) => r.key.split('-').map(Number))).size).toBe(l.points.length);
    const g = grow(l);
    for (const b of g.buildings) {
      for (const r of g.roads) expect(lineDistance(r.pts, b.x, b.y)).toBeGreaterThan(r.width / 2);
      for (const p of l.points) expect(Math.hypot(p.x - b.x, p.y - b.y)).toBeGreaterThan(CLEAR[p.kind] - 300);
    }
    setRoad(l, roads[0].key, { kind: 'none' });
    setRoad(l, roads[1].key, { width: 544, via: [0, -4500] });
    const after = roadsOf(l);
    expect(after[0].kind).toBe('none');
    expect(after[1].width).toBe(544);
    expect(lineDistance(after[1].pts, 0, -4500)).toBeLessThan(700);
    l.show.roads = false;
    expect(roadsOf(l)).toHaveLength(0);
  });
});

describe('surprise me', () => {
  it('fills the sheet with areas, two spawns and the points asked for, and keeps what is kept', () => {
    const l = surprise(12288, { seed: 4, points: 5 });
    expect(l.cells.filter((c) => !c)).toHaveLength(0);
    expect(l.points.filter((p) => p.kind === 'spawn')).toHaveLength(2);
    expect(l.points.filter((p) => p.kind === 'capture')).toHaveLength(5);
    const keep = l.areas[1];
    keep.pinned = true;
    const next = surprise(12288, { seed: 9, points: 5 }, l);
    expect(next.cells[l.cells.indexOf(keep.id)]).toBe(next.areas.find((a) => a.pinned)!.id);
  });
});

describe('creating the map', () => {
  it('builds ground, buildings, walls, bases and capture areas the editor can change', () => {
    const l = surprise(12288, { seed: 4, points: 5 });
    drawArea(l, 'water', [[-4000, -4000], [-500, -4000], [-500, -500], [-4000, -500]], 3);
    placePoints(l);
    const g = grow(l), doc = buildMap(l, g);
    const of = (name: string) => doc.entities.filter((e) => e.classname === name);
    expect(of('info_start_wars')).toHaveLength(2);
    expect(of('control_point')).toHaveLength(5);
    expect(of('trigger_capture_area')).toHaveLength(5);
    expect(readCaptureAreas(doc)).toHaveLength(5);
    expect(of('func_map_boundary')).toHaveLength(1);
    expect(of('she_fence_handle').length).toBeGreaterThan(0);
    expect(doc.allSolids().some((s) => s.sides.some((f) => /WATER/i.test(f.node.get('material') ?? '')))).toBe(true);
    // Within what the compiler takes.
    expect(doc.allSolids().length).toBeLessThan(8192);
  }, 30000);
});

describe('ruins', () => {
  it('are walls broken by the break presets', () => {
    const l = emptyLayout(8192, 1);
    drawArea(l, 'ruins', [[-3000, -3000], [3000, -3000], [3000, 3000], [-3000, 3000]], 9);
    placePoints(l);
    const g = grow(l), doc = buildMap(l, g);
    const walls = doc.entities.filter((e) => e.classname === 'func_detail' && e.get('she_fence'));
    expect(walls.length).toBeGreaterThan(0);
    // Broken into pieces of different heights, not left whole at 192.
    const tops = new Set(walls.flatMap((e) => e.solids.map((s) => Math.max(...s.sides.flatMap((f) => f.plane.map((v) => v.z))))));
    expect(tops.size).toBeGreaterThan(3);
  }, 30000);
});

describe('a large map of ruins', () => {
  it('stays within what the compiler takes', () => {
    const l = emptyLayout(16384, 6);
    drawArea(l, 'ruins', [[-7800, -7800], [7800, -7800], [7800, 7800], [-7800, 7800]], 9);
    placePoints(l);
    expect(buildMap(l, grow(l)).allSolids().length).toBeLessThan(8192);
  }, 120000);
});
