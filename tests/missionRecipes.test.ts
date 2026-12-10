import { describe, expect, it } from 'vitest';
import { areaObjectives, defaultMissionOptions, generateMissionLayout, missionTerritorySettings, planMission, planRoute, routeIndexes } from '../src/gen/missionLayout.ts';
import { POINT_TEMPLATES, RECIPES, recipeAreas } from '../src/gen/missionPoints.ts';
import { layoutChecks, polygonsOverlap } from '../src/gen/missionChecks.ts';
import { setBounds } from '../src/gen/missionBounds.ts';

const opts = (seed = 3) => ({ ...defaultMissionOptions(), seed });

describe('recipes', () => {
  it('every recipe lays out a route of its points between a start and an exit, with the roles and goals its templates give', () => {
    for (const r of RECIPES) {
      const o = opts();
      const areas = recipeAreas(o, r.id);
      const route = routeIndexes(areas);
      expect(route).toHaveLength(r.points.length + 2);
      expect(o.areas).toBe(r.points.length + 2);
      expect(areas[route[0]].role).toBe('start');
      expect(areas[route[route.length - 1]].role).toBe('extract');
      r.points.forEach((t, n) => {
        const tpl = POINT_TEMPLATES.find((x) => x.id === t)!;
        expect(areas[route[n + 1]].role).toBe(tpl.role);
        expect(areas[route[n + 1]].fixedRole).toBe(true);
      });
      // and the mission it makes is complete
      const plan = planMission(o, areas, missionTerritorySettings(areas));
      const { mission } = generateMissionLayout(o, plan);
      const ids = new Set(mission.stages.map((s) => s.id));
      for (const s of mission.stages) for (const t of s.transitions) expect(t.to === 'victory' || t.to === 'defeat' || ids.has(t.to)).toBe(true);
    }
  });

  it('the rescue has a prisoner to protect, the checkpoint only asks to be reached, the blank is three points', () => {
    const rescue = recipeAreas(opts(), 'rescue');
    const prisoner = rescue.find((a) => a.goal?.targets?.length);
    expect(prisoner && areaObjectives(prisoner).map((x) => x.kind)).toEqual(['clear', 'protect']);
    const blank = recipeAreas(opts(), 'blank');
    expect(routeIndexes(blank)).toHaveLength(3);
    expect(areaObjectives(blank[1]).map((x) => x.kind)).toEqual(['reach']);
  });

  it('suggesting a layout again moves the points but keeps what the recipe chose', () => {
    const o = opts(3);
    const areas = recipeAreas(o, 'rescue');
    const roles = areas.map((a) => a.role);
    o.seed = 99;
    const again = planRoute(o, areas.map((a) => ({ ...a })));
    expect(again.map((a) => a.role)).toEqual(roles);
    expect(areaObjectives(again[2]).map((x) => x.kind)).toEqual(areaObjectives(areas[2]).map((x) => x.kind));
    expect(again[2].center).not.toEqual(areas[2].center);
  });
});

describe('layout checks', () => {
  it('finds a point outside the map, a point with no goals, points on top of each other, and a short mission', () => {
    const o = opts();
    setBounds(o, 64, 64);
    const areas = planRoute(o);
    const names = () => layoutChecks(o, areas, null);
    areas[2].center = [99999, 0];
    expect(names().some((i) => i.level === 'problem' && /outside the map/.test(i.text) && i.fix === 'fit')).toBe(true);
    areas[2].center = [0, 0];
    areas[3].goal = { objectives: [] };
    expect(names().some((i) => /has no goals/.test(i.text) && i.area === 3)).toBe(true);
    areas[3].center = [areas[2].center[0] + 64, areas[2].center[1]];
    expect(names().some((i) => i.level === 'tip' && /apart/.test(i.text))).toBe(true);
  });

  it('finds areas that overlap and areas that stick out', () => {
    const square = (x: number, y: number, r: number): [number, number][] => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]];
    expect(polygonsOverlap(square(0, 0, 100), square(150, 0, 100))).toBe(true);
    expect(polygonsOverlap(square(0, 0, 100), square(300, 0, 100))).toBe(false);
    const o = opts(), areas = planRoute(o);
    const polys = areas.map((a) => square(a.center[0], a.center[1], 200));
    polys[1] = square(areas[0].center[0] + 100, areas[0].center[1], 200);
    const issues = layoutChecks(o, areas, polys);
    expect(issues.some((i) => /overlap/.test(i.text))).toBe(true);
    polys[4] = square(8000, 0, 600);
    expect(layoutChecks(o, areas, polys).some((i) => /sticks out/.test(i.text))).toBe(true);
  });

  it('a clean layout has no problems', () => {
    const o = opts(), areas = recipeAreas(o, 'assault');
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    const issues = layoutChecks(o, areas, plan.territories.territories.map((t) => t.poly));
    expect(issues.filter((i) => i.level === 'problem' && !/overlap|sticks out/.test(i.text))).toEqual([]);
  });
});
