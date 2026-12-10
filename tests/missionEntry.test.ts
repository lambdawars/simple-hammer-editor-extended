import { describe, expect, it } from 'vitest';
import { SKETCH_CELL, emptySketch } from '../src/gen/sketch.ts';
import { areaNames, defaultMissionOptions, draftMission, generateMissionLayout, missionMarkers, missionTerritorySettings, planMission, routeIndexes } from '../src/gen/missionLayout.ts';
import { recipeAreas } from '../src/gen/missionPoints.ts';
import { decompose } from '../src/gen/missionGraph.ts';
import { proveMission } from '../src/gen/missionGuide.ts';
import { OBJECTIVE_KINDS, areasFromObjectives, planObjectives, starterObjectives, type ObjectiveList } from '../src/gen/missionObjectives.ts';
import { applyFrame, applyMissionToSketch, frameFromExtent, frameFromSketch, mapShift, markersForSketch, translateMission } from '../src/gen/missionEntry.ts';

const build = (list: ObjectiveList, seed = 5) => {
  const o = { ...defaultMissionOptions(), seed };
  const { areas, problems } = areasFromObjectives(o, list);
  const plan = planMission(o, areas, missionTerritorySettings(areas));
  return { o, areas, problems, plan, graph: draftMission(o, plan), polys: plan.territories.territories.map((t) => t.poly) };
};

describe('objectives first', () => {
  it('a list becomes the route in the order written, named as written, with every objective a place of its kind', () => {
    const { areas, problems } = build({ items: [{ kind: 'capture', title: 'Old Mill', text: 'Take the mill before dark.' }, { kind: 'clear', title: 'Barracks' }, { kind: 'hold', title: 'Bridge' }] });
    expect(problems).toEqual([]);
    expect(areas.map((a) => a.role)).toEqual(['start', 'objective', 'infiltrate', 'defend', 'extract']);
    expect(areaNames(areas).slice(1, 4)).toEqual(['Old Mill', 'Barracks', 'Bridge']);
    expect(areas[1].goal?.briefing).toBe('Take the mill before dark.');
  });

  it('the starter list builds, and a map from it plays through', () => {
    const { o, areas, plan, graph, polys } = build(starterObjectives());
    expect(routeIndexes(areas)).toHaveLength(5);
    expect(proveMission(o, areas, polys, graph).items.slice(0, 3).every((i) => i.ok)).toBe(true);
    expect(generateMissionLayout(o, plan).mission.stages.length).toBeGreaterThan(3);
  });

  it('objectives that share a group number can be done in any order: all of them, any one, or a number', () => {
    const items = (): ObjectiveList['items'] => [{ kind: 'capture', group: 1 }, { kind: 'clear', group: 1 }, { kind: 'destroy', group: 1 }, { kind: 'hold' }];
    for (const [rule, need] of [['all', 3], ['any', 1], [2, 2]] as const) {
      const { areas, problems } = build({ items: items(), rules: { 1: rule } });
      expect(problems).toEqual([]);
      const par = decompose(areas).segments.find((s) => s.kind === 'parallel');
      expect(par).toMatchObject({ branches: [[1], [2], [3]], join: 4, need });
      expect(decompose(areas).problems).toEqual([]);
    }
  });

  it('a group, then an ordinary objective, then the exit: the lead-in and the finale stay straight', () => {
    const { areas } = build({ items: [{ kind: 'reach' }, { kind: 'capture', group: 1 }, { kind: 'clear', group: 1 }, { kind: 'hold' }] });
    const segs = decompose(areas).segments;
    expect(segs.filter((s) => s.kind === 'one').map((s) => s.kind === 'one' && s.area)).toEqual([0, 1, 4, 5]);
    expect(segs.find((s) => s.kind === 'parallel')).toMatchObject({ from: 1, branches: [[2], [3]], join: 4 });
  });

  it('what does not fit is reported and still builds', () => {
    expect(planObjectives({ items: [] }).problems[0]).toMatch(/at least one/i);
    expect(planObjectives({ items: [{ kind: 'capture', group: 1 }, { kind: 'hold' }] }).problems.join(' ')).toMatch(/Group 1 needs two/);
    expect(planObjectives({ items: [{ kind: 'capture', group: 1 }, { kind: 'hold' }, { kind: 'clear', group: 1 }] }).problems.join(' ')).toMatch(/next to each other/);
    const adjacent = planObjectives({ items: [{ kind: 'capture', group: 1 }, { kind: 'clear', group: 1 }, { kind: 'destroy', group: 2 }, { kind: 'hold', group: 2 }] });
    expect(adjacent.problems.join(' ')).toMatch(/follows another group directly/);
    const many = planObjectives({ items: Array.from({ length: 12 }, () => ({ kind: 'capture' as const })) });
    expect(many.problems.join(' ')).toMatch(/at most 8/);
    expect(many.recipe.points).toHaveLength(8);
    const built = build({ items: Array.from({ length: 12 }, () => ({ kind: 'capture' as const })) });
    expect(routeIndexes(built.areas)).toHaveLength(10);
  });

  it('side jobs hang off the route as optional areas with a goal, named and briefed as written', () => {
    const { areas } = build({ items: [{ kind: 'capture' }, { kind: 'side', title: 'Hay Barn', text: 'Someone is hiding in the barn.' }, { kind: 'hold' }, { kind: 'side' }] });
    const sides = areas.filter((a) => a.role === 'optional');
    expect(sides).toHaveLength(2);
    expect(sides[0].name).toBe('Hay Barn'); expect(sides[0].goal?.briefing).toBe('Someone is hiding in the barn.');
    expect(sides.every((a) => (a.goal?.objectives ?? []).length > 0)).toBe(true);
    expect(planObjectives({ items: Array.from({ length: 5 }, () => ({ kind: 'side' as const })) }).problems.join(' ')).toMatch(/At most 3 side/);
  });

  it('every kind of objective names a point type that exists', () => {
    for (const k of Object.values(OBJECTIVE_KINDS)) expect(k.template).toBeTruthy();
  });
});

describe('a mission on a sketch or a map', () => {
  const frameOpts = (f: ReturnType<typeof frameFromSketch>) => {
    const o = { ...defaultMissionOptions(), seed: 5 };
    applyFrame(o, f);
    const areas = recipeAreas(o, 'blank');
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    return { o, areas, plan };
  };

  it('frames: a sketch keeps its size, a map is the built extent with a margin, even cell counts, a snapped middle', () => {
    const s = frameFromSketch({ w: 96, h: 64 });
    expect(s).toMatchObject({ kind: 'sketch', w: 96, h: 64, center: [0, 0] });
    const m = frameFromExtent(-3000, 200, 5000, 4000, 512);
    expect(m.kind).toBe('map');
    expect(m.w % 2).toBe(0); expect(m.h % 2).toBe(0);
    expect(m.w * SKETCH_CELL).toBeGreaterThanOrEqual(8000 + 1024); expect(m.h * SKETCH_CELL).toBeGreaterThanOrEqual(3800 + 1024);
    expect(m.center).toEqual([1024, 2112]);   // (1000, 2100) snapped to 64
    const o = defaultMissionOptions(); applyFrame(o, s);
    expect(o).toMatchObject({ width: 96, height: 64, size: 96 });
  });

  it('markers land in the cells of the sketch they are for, also when it is not square', () => {
    const f = frameFromSketch({ w: 96, h: 64 });
    const { o, areas, plan } = frameOpts(f);
    const markers = markersForSketch(o, plan, f);
    const start = markers.find((m) => m.kind === 'sp_start')!;
    // plan coordinates are centred; the sketch's origin is its south-west corner
    expect(start.x).toBeCloseTo((areas[0].center[0] + (96 * SKETCH_CELL) / 2) / SKETCH_CELL, 1);
    expect(start.y).toBeCloseTo((areas[0].center[1] + (64 * SKETCH_CELL) / 2) / SKETCH_CELL, 1);
    expect(start.x).toBeGreaterThan(0); expect(start.x).toBeLessThan(96);
    expect(start.y).toBeGreaterThan(0); expect(start.y).toBeLessThan(64);
  });

  it('applying the mission to a sketch adds its markers and draft once, whatever the number of times, and keeps the sketch\'s own markers', () => {
    const f = frameFromSketch({ w: 96, h: 64 });
    const { o, plan } = frameOpts(f);
    const sketch = emptySketch(96, 64, 'rural');
    sketch.markers.push({ kind: 'scrap', x: 5, y: 5 });
    const mission = draftMission(o, plan), markers = markersForSketch(o, plan, f);
    const once = applyMissionToSketch(sketch, markers, mission);
    expect(once.markers.length).toBe(1 + markers.length);
    expect(once.markers[0]).toEqual({ kind: 'scrap', x: 5, y: 5 });
    expect(once.missionFrom).toBe(1);
    expect(once.missionDraft).toBeTruthy();
    const twice = applyMissionToSketch(once, markers, mission);
    expect(twice.markers.length).toBe(once.markers.length);
    expect(sketch.markers).toHaveLength(1);   // the original is untouched
  });

  it('a map: the world position of a plan point is its plan position plus the frame centre, through the virtual sketch\'s shift', () => {
    const f = frameFromExtent(1000, -2000, 6000, 2000);
    const { o, areas, plan } = frameOpts(f);
    const [sx, sy] = mapShift(o, f);
    const start = missionMarkers(o, plan).find((m) => m.kind === 'sp_start')!;
    expect(start.x * SKETCH_CELL + sx).toBeCloseTo(areas[0].center[0] + f.center[0], 0);
    expect(start.y * SKETCH_CELL + sy).toBeCloseTo(areas[0].center[1] + f.center[1], 0);
  });

  it('translating the flowchart moves every arrival box, also inside an all-of, and leaves the original alone', () => {
    const { o, plan } = frameOpts(frameFromSketch({ w: 96, h: 96 }));
    const g = draftMission(o, plan);
    const moved = translateMission(g, 1000, -500);
    const boxes = (graph: typeof g) => graph.stages.flatMap((s) => s.transitions.flatMap((t) => (t.condition.kind === 'reach' ? [t.condition.area] : t.condition.kind === 'all' ? t.condition.conditions.flatMap((c) => (c.kind === 'reach' ? [c.area] : [])) : [])));
    const before = boxes(g), after = boxes(moved);
    expect(before.length).toBeGreaterThan(0);
    expect(after).toHaveLength(before.length);
    before.forEach((b, i) => { if (b) expect(after[i]).toEqual([b[0] + 1000, b[1] - 500, b[2] + 1000, b[3] - 500]); });
    expect(boxes(g)).toEqual(before);
  });
});
