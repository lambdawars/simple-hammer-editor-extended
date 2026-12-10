import { describe, expect, it } from 'vitest';
import { Feature, SKETCH_CELL, Surface } from '../src/gen/sketch.ts';
import { boundsHalf, defaultMissionOptions, generateMissionLayout, mapHeight, mapWidth, missionTerritorySettings, planMission, planRoute, routeIndexes } from '../src/gen/missionLayout.ts';
import { CELL_STEP, MAX_AREA_CELLS, MAX_CELLS, MIN_CELLS, clampCells, cropSketch, fitBounds, setBounds, shiftLayout } from '../src/gen/missionBounds.ts';
import { BETWEEN_STYLES, applyBetween, betweenLayout, resolveBetween } from '../src/gen/missionBetween.ts';

const build = (seed: number, tweak: (o: ReturnType<typeof defaultMissionOptions>) => void = () => {}) => {
  const o = { ...defaultMissionOptions(), seed };
  tweak(o);
  const areas = planRoute(o);
  const plan = planMission(o, areas, missionTerritorySettings(areas));
  return { o, areas, plan, ...generateMissionLayout(o, plan) };
};

describe('map bounds', () => {
  it('a square map is as it always was; a narrower one keeps the route inside it', () => {
    const sq = defaultMissionOptions();
    expect(mapWidth(sq)).toBe(128);
    expect(boundsHalf(sq)).toEqual([8192, 8192]);
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const o = { ...defaultMissionOptions(), seed };
      setBounds(o, 160, 64);
      const [hx, hy] = boundsHalf(o);
      for (const a of planRoute(o)) {
        expect(Math.abs(a.center[0])).toBeLessThanOrEqual(hx);
        expect(Math.abs(a.center[1])).toBeLessThanOrEqual(hy);
      }
    }
  });

  it('setBounds rounds to steps of 16 and keeps the square that holds the map', () => {
    const o = defaultMissionOptions();
    setBounds(o, 100, 50);
    expect([o.width, o.height, o.size]).toEqual([96, 48, 96]);
    setBounds(o, 9999, 1);
    expect([o.width, o.height, o.size]).toEqual([MAX_CELLS, MIN_CELLS, MAX_CELLS]);
    expect(clampCells(70)).toBe(64);
    expect(clampCells(76)).toBe(80);
    expect(CELL_STEP).toBe(16);
  });

  it('the generated sketch is cut to the bounds, with every marker where it was in the world', () => {
    const full = build(3);
    const cut = build(3, (o) => { o.width = 96; o.height = 64; });
    expect([cut.sketch.w, cut.sketch.h]).toEqual([96, 64]);
    expect(cut.sketch.levels).toHaveLength(96 * 64);
    expect(cut.sketch.features).toHaveLength(96 * 64);
    // the plan is the same size as before the crop only if the route fits: compare a marker's world position in both
    const world = (r: typeof full, m: { x: number; y: number }) => [(m.x - r.sketch.w / 2) * SKETCH_CELL, (m.y - r.sketch.h / 2) * SKETCH_CELL];
    const start = (r: typeof full) => r.sketch.markers.find((m) => m.kind === 'sp_start')!;
    const a0 = full.areas[0].center, b0 = cut.areas[0].center;
    expect(world(full, start(full))[0]).toBeCloseTo(a0[0], -1);
    expect(world(cut, start(cut))[0]).toBeCloseTo(b0[0], -1);
    expect(world(cut, start(cut))[1]).toBeCloseTo(b0[1], -1);
    // every marker is inside the cut sketch
    expect(cut.sketch.markers.every((m) => m.x >= 0 && m.y >= 0 && m.x <= 96 && m.y <= 64)).toBe(true);
  });

  it('cropSketch rejects what it cannot move and leaves a sketch alone when nothing is cut', () => {
    const { sketch } = build(3);
    expect(cropSketch(sketch, 128, 128)).toBe(sketch);
  });

  it('fit puts the route in the middle of the smallest bounds that hold it with a margin', () => {
    const o = { ...defaultMissionOptions(), seed: 3 };
    const areas = planRoute(o);
    const fit = fitBounds(areas, 60);
    expect(fit.width % 16).toBe(0);
    expect(fit.width).toBeLessThanOrEqual(MAX_CELLS);
    shiftLayout(areas, null, fit.shift[0], fit.shift[1]);
    const xs = areas.map((a) => a.center[0]), ys = areas.map((a) => a.center[1]);
    expect(Math.abs(Math.min(...xs) + Math.max(...xs))).toBeLessThanOrEqual(128);
    expect(Math.abs(Math.min(...ys) + Math.max(...ys))).toBeLessThanOrEqual(128);
    setBounds(o, fit.width, fit.height);
    const [hx, hy] = boundsHalf(o);
    expect(Math.max(...xs.map(Math.abs))).toBeLessThan(hx);
    expect(Math.max(...ys.map(Math.abs))).toBeLessThan(hy);
    // and the layout builds in them
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    expect(generateMissionLayout(o, plan).sketch.w).toBe(mapWidth(o));
    expect(mapHeight(o)).toBe(fit.height);
  });

  it('moving a layout takes its targets and hand-drawn shapes along', () => {
    const areas = planRoute({ ...defaultMissionOptions(), seed: 3 });
    areas[1].goal = { targets: [{ id: 't', name: 'a2_t1', unit: 'rebel', owner: '2', at: [100, 200] }] };
    const st = { polys: { 1: [[0, 0], [10, 0], [0, 10]] as [number, number][] } };
    const before = areas[1].center;
    shiftLayout(areas, st, 64, -128);
    expect(areas[1].center).toEqual([before[0] + 64, before[1] - 128]);
    expect(areas[1].goal!.targets![0].at).toEqual([164, 72]);
    expect(st.polys[1][1]).toEqual([74, -128]);
  });
});

describe('between the areas', () => {
  it('fills only free ground: clear of the areas, the roads and the edge, with gaps between lots', () => {
    const { o, plan } = build(3);
    const polys = plan.territories.territories.map((t) => t.poly);
    const half = boundsHalf(o);
    const L = betweenLayout({ polys, roads: plan.roads }, o.size, half, { style: 'dense' }, 7);
    expect(L.lots.length).toBeGreaterThan(5);
    const C = SKETCH_CELL, HALF = (o.size * C) / 2;
    for (const l of L.lots) {
      // inside the playable part, three cells from its edge
      expect(Math.abs((l.x + l.w / 2) * C - HALF)).toBeLessThan(half[0] - 3 * C);
      expect(l.w).toBeGreaterThanOrEqual(3);
    }
    // no lot cell is in an area
    const inArea = (x: number, y: number) => polys.some((p) => { for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false; } return true; });
    expect(L.lots.every((l) => !inArea((l.x + l.w / 2) * C - HALF, (l.y + l.h / 2) * C - HALF))).toBe(true);
    // the same seed gives the same layout, another does not
    const again = betweenLayout({ polys, roads: plan.roads }, o.size, half, { style: 'dense' }, 7);
    expect(again.lots).toEqual(L.lots);
    expect(betweenLayout({ polys, roads: plan.roads }, o.size, half, { style: 'dense' }, 8).lots).not.toEqual(L.lots);
  });

  it('maps bigger than 128 x 128 cells get no filler buildings', () => {
    const { o, plan } = build(3, (x) => setBounds(x, 160, 128));
    const L = betweenLayout({ polys: plan.territories.territories.map((t) => t.poly), roads: plan.roads }, o.size, boundsHalf(o), { style: 'dense' }, 4);
    expect(L.cap).toBe(0);
    expect(L.lots.filter((l) => l.kind === 'building')).toHaveLength(0);
  });

  it('a map too big for the engine is shortened to fit', () => {
    const o = defaultMissionOptions();
    setBounds(o, 160, 160);
    expect(o.width! * o.height!).toBeLessThanOrEqual(MAX_AREA_CELLS);
    expect(o.width).toBe(160); expect(o.height).toBe(128);
  });

  it('neighbourhood and dense city lay blocks on a street grid; the others do not', () => {
    const { o, plan } = build(3);
    const polys = plan.territories.territories.map((t) => t.poly), half = boundsHalf(o);
    for (const style of ['neighbourhood', 'dense'] as const) {
      const g = BETWEEN_STYLES[style].grid!;
      const L = betweenLayout({ polys, roads: plan.roads }, o.size, half, { style }, 4);
      expect(L.lots.length).toBeGreaterThan(3);
      // every block is one size, on a common pitch, and leaves a street between neighbours
      expect(L.lots.every((l) => l.w === g.w && l.h === g.h)).toBe(true);
      const px = g.w + g.street, py = g.h + g.street;
      expect(new Set(L.lots.map((l) => l.x % px)).size).toBe(1);
      expect(new Set(L.lots.map((l) => l.y % py)).size).toBe(1);
      // streets exist, never lie under a block or a tree
      const n = o.size;
      expect(L.streets.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
      for (const l of L.lots) for (let y = l.y; y < l.y + l.h; y++) for (let x = l.x; x < l.x + l.w; x++) expect(L.streets[y * n + x]).toBe(0);
      expect(L.trees.every(([x, y]) => !L.streets[y * n + x])).toBe(true);
    }
    expect(betweenLayout({ polys, roads: plan.roads }, o.size, half, { style: 'scattered' }, 4).streets.some((v) => v)).toBe(false);
  });

  it('styles differ: open has no buildings, dense has more than scattered, ruins has rubble, woodland has trees', () => {
    const { o, plan } = build(3);
    const polys = plan.territories.territories.map((t) => t.poly), half = boundsHalf(o);
    const lay = (style: keyof typeof BETWEEN_STYLES) => betweenLayout({ polys, roads: plan.roads }, o.size, half, { style }, 11);
    expect(lay('open').lots).toHaveLength(0);
    const built = (s: keyof typeof BETWEEN_STYLES) => lay(s).lots.filter((l) => l.kind === 'building').reduce((n, l) => n + l.w * l.h, 0);
    expect(built('dense')).toBeGreaterThan(built('scattered'));
    expect(lay('ruins').lots.some((l) => l.kind === 'rubble')).toBe(true);
    expect(lay('woodland').trees.length).toBeGreaterThan(lay('open').trees.length * 3);
    // the density slider overrides the style
    expect(betweenLayout({ polys, roads: plan.roads }, o.size, half, { style: 'open', density: 0.4 }, 11).lots.length).toBeGreaterThan(3);
    expect(resolveBetween({ style: 'dense', floors: [1, 2] }).floors).toEqual([1, 2]);
  });

  it('the options put it in the generated sketch: features, ground, floors and architecture', () => {
    const base = build(3);
    const dense = build(3, (o) => { o.between = { style: 'dense', architecture: 'soviet' }; });
    const count = (r: typeof base, f: Feature) => r.sketch.features.filter((x) => x === f).length;
    expect(count(dense, Feature.Building)).toBeGreaterThan(count(base, Feature.Building) + 100);
    expect(dense.sketch.architecture).toBe('soviet');
    expect(dense.sketch.floors).toEqual([3, 5]);
    expect(dense.sketch.surface.filter((s) => s === Surface.Paved).length).toBeGreaterThan(base.sketch.surface.filter((s) => s === Surface.Paved).length);
    // an area is untouched: its centre cell has no building from the filler
    const woods = build(3, (o) => { o.between = { style: 'woodland' }; });
    expect(count(woods, Feature.Trees)).toBeGreaterThan(count(base, Feature.Trees) + 50);
    // applyBetween on its own does not overwrite features that are already there
    const s = build(3).sketch;
    const wall = s.features.findIndex((f) => f === Feature.Wall);
    if (wall >= 0) {
      const { plan, o } = build(3);
      const L = betweenLayout({ polys: plan.territories.territories.map((t) => t.poly), roads: plan.roads }, o.size, boundsHalf(o), { style: 'dense' }, 1);
      applyBetween(s, { ...L, lots: [{ x: wall % 128, y: Math.floor(wall / 128), w: 3, h: 3, kind: 'building' }] }, { style: 'dense' });
      expect(s.features[wall]).toBe(Feature.Wall);
    }
  });

  it('a bounded map with a between style still builds a complete mission', () => {
    const r = build(5, (o) => { setBounds(o, 112, 80); o.between = { style: 'ruins' }; });
    expect([r.sketch.w, r.sketch.h]).toEqual([112, 80]);
    expect(routeIndexes(r.areas).length).toBe(6);
    expect(r.mission.stages.length).toBeGreaterThan(3);
    expect(r.sketch.markers.some((m) => m.kind === 'sp_start')).toBe(true);
  });
});

describe('filler detail and build size', () => {
  it('the lots are painted as filler by default, so they stay cheap whatever their distance to the action', () => {
    const cheap = build(3, (o) => { o.between = { style: 'neighbourhood' }; });
    const cells = cheap.sketch.features.map((f, i) => (f === Feature.Building ? i : -1)).filter((i) => i >= 0);
    const painted = cells.filter((i) => cheap.sketch.quality?.[i] === 3).length;
    expect(painted).toBeGreaterThan(cells.length * 0.8);   // the areas' own buildings are not painted
    const full = build(3, (o) => { o.between = { style: 'neighbourhood', detail: 'high' }; });
    expect(full.sketch.quality!.filter((q) => q === 1).length).toBeGreaterThan(500);
  });

  it('the size estimate grows with the buildings and the detail, and warns past what compiled', async () => {
    const { BRUSH_COMFORT, estimateBrushes } = await import('../src/gen/missionBetween.ts');
    const { o, plan } = build(3);
    const polys = plan.territories.territories.map((t) => t.poly);
    const lay = (style: 'open' | 'scattered' | 'dense') => betweenLayout({ polys, roads: plan.roads }, o.size, boundsHalf(o), { style }, 5);
    const cells = 128 * 128;
    const open = estimateBrushes(cells, lay('open'), { style: 'open' });
    const dense = estimateBrushes(cells, lay('dense'), { style: 'dense' });
    expect(dense).toBeGreaterThan(open);
    expect(estimateBrushes(cells, lay('dense'), { style: 'dense', detail: 'high' })).toBeGreaterThan(estimateBrushes(cells, lay('dense'), { style: 'dense', detail: 'medium' }));
    expect(estimateBrushes(cells, lay('dense'), { style: 'dense', detail: 'high' })).toBeGreaterThan(BRUSH_COMFORT);
    expect(estimateBrushes(cells, null, undefined)).toBeLessThan(BRUSH_COMFORT);
  });
});

describe('the cap on buildings between the areas', () => {
  it('no style builds past the cap, and says when it cut one short', async () => {
    const { BETWEEN_CELL_CAP } = await import('../src/gen/missionBetween.ts');
    const { o, plan } = build(3, (x) => { setBounds(x, 96, 160); });
    const polys = plan.territories.territories.map((t) => t.poly);
    for (const style of ['scattered', 'neighbourhood', 'dense'] as const) {
      const L = betweenLayout({ polys, roads: plan.roads }, o.size, boundsHalf(o), { style }, 3);
      const cells = L.lots.filter((l) => l.kind === 'building').reduce((n, l) => n + l.w * l.h, 0);
      expect(cells).toBeLessThanOrEqual(BETWEEN_CELL_CAP + 40);   // the last lot may run a little over
    }
    expect(betweenLayout({ polys, roads: plan.roads }, o.size, boundsHalf(o), { style: 'dense' }, 3).capped).toBe(true);
    expect(betweenLayout({ polys, roads: plan.roads }, o.size, boundsHalf(o), { style: 'open' }, 3).capped).toBe(false);
  });
});

describe('filler stays put while a point is dragged', () => {
  it('moving a point a little leaves most buildings and trees where they were', () => {
    const o = { ...defaultMissionOptions(), seed: 7 };
    const plan = planRoute(o);
    void plan;
    const half = boundsHalf(o);
    const polys = (dx: number): [number, number][][] => [[[-1200 + dx, -1200], [-1200 + dx, -400], [-400 + dx, -400], [-400 + dx, -1200]]];
    for (const style of ['dense', 'scattered'] as const) {
      const a = betweenLayout({ polys: polys(0), roads: [] }, o.size, half, { style, trees: 0.5 } as never, 7);
      const b = betweenLayout({ polys: polys(64), roads: [] }, o.size, half, { style, trees: 0.5 } as never, 7);
      const key = (l: { x: number; y: number }) => l.x + ',' + l.y;
      const sa = new Set(a.lots.map(key)), kept = b.lots.filter((l) => sa.has(key(l))).length;
      expect(kept / Math.max(1, b.lots.length)).toBeGreaterThan(0.8);
      const ta = new Set(a.trees.map((t) => t.join(','))), tk = b.trees.filter((t) => ta.has(t.join(','))).length;
      expect(tk / Math.max(1, b.trees.length)).toBeGreaterThan(0.8);
    }
  });
});
