import { describe, expect, it } from 'vitest';
import { MAX_AREAS, MIN_AREAS, addGoal, areaObjectives, defaultMissionOptions, generateMissionLayout, missionTerritorySettings, planMission, planRoute, routeIndexes } from '../src/gen/missionLayout.ts';
import { MAX_SIDE, POINT_TEMPLATES, addPoint, cannotAdd, insertionLeg, removePoint, shiftAreaRefs, shiftTerritorySettings } from '../src/gen/missionPoints.ts';

const fresh = (seed = 3) => { const o = { ...defaultMissionOptions(), seed }; return { o, areas: planRoute(o) }; };
type Pt = [number, number];
const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

describe('placing points by hand', () => {
  it('goes into the leg it is closest to, keeping the start first and the exit last', () => {
    const { o, areas } = fresh();
    const route = routeIndexes(areas);
    // a point halfway along the third leg lands between route points 3 and 4
    const p = mid(areas[route[2]].center, areas[route[3]].center);
    expect(insertionLeg(areas, p)).toMatchObject({ k: 3, onLeg: true });
    const i = addPoint(o, areas, p, 'capture');
    const after = routeIndexes(areas);
    expect(after).toHaveLength(7);
    expect(after[3]).toBe(i);
    expect(areas[after[0]].role).toBe('start');
    expect(areas[after[after.length - 1]].role).toBe('extract');
    expect(areas[i]).toMatchObject({ role: 'objective', locked: true });
    // the counts the Areas box shows follow, so a reroll keeps what was placed
    expect(o.areas).toBe(7);
    expect(o.side).toBe(1);
  });

  it('a click away from every leg uses the cheapest leg, a side area goes at the end', () => {
    const { o, areas } = fresh();
    const route = routeIndexes(areas);
    const far: Pt = [areas[route[1]].center[0] + 3000, areas[route[1]].center[1] + 3000];
    const leg = insertionLeg(areas, far);
    expect(leg.onLeg).toBe(false);
    expect(leg.k).toBeGreaterThanOrEqual(1);
    const sideCount = areas.filter((a) => a.role === 'optional').length;
    const i = addPoint(o, areas, far, 'side');
    expect(i).toBe(areas.length - 1);
    expect(areas[i].role).toBe('optional');
    expect(o.side).toBe(sideCount + 1);
    expect(routeIndexes(areas)).toHaveLength(6);
  });

  it('templates give a point its role and goals', () => {
    const { o, areas } = fresh();
    const p = mid(areas[0].center, areas[1].center);
    const goals = (id: string) => { const a = fresh(); const i = addPoint(a.o, a.areas, p, id); return { i, a: a.areas, list: areaObjectives(a.areas[i]).map((x) => x.kind) }; };
    expect(goals('capture').list).toEqual(['capture']);
    expect(goals('compound').list).toEqual(['clear']);
    expect(goals('hold').list).toEqual(['survive']);
    expect(goals('checkpoint').list).toEqual(['reach']);
    const rescue = goals('rescue');
    expect(rescue.list).toEqual(['clear', 'protect']);
    expect(rescue.a[rescue.i].goal!.targets).toHaveLength(1);
    expect(goals('destroy').list).toEqual(['clear', 'destroy']);
    // a checkpoint has no guards
    const cp = goals('checkpoint');
    expect(cp.a[cp.i].goal!.guards).toBe(0);
    expect(o.areas).toBe(6);
    expect(POINT_TEMPLATES.map((t) => t.id)).toContain('side');
  });

  it('respects the limits, and says why', () => {
    const { o, areas } = fresh();
    while (routeIndexes(areas).length < MAX_AREAS) expect(addPoint(o, areas, mid(areas[0].center, areas[1].center), 'capture')).toBeGreaterThan(0);
    expect(cannotAdd(areas, 'capture')).toMatch(/at most 10/);
    expect(addPoint(o, areas, [0, 0], 'capture')).toBe(-1);
    for (let n = areas.filter((a) => a.role === 'optional').length; n < MAX_SIDE; n++) addPoint(o, areas, [0, 0], 'side');
    expect(cannotAdd(areas, 'side')).toMatch(/at most 3/);
  });
});

describe('removing points and keeping names straight', () => {
  it('the start and the exit stay, and a route keeps its minimum', () => {
    const { o, areas } = fresh();
    expect(removePoint(o, areas, 0)).toMatch(/stay/);
    expect(removePoint(o, areas, routeIndexes(areas).slice(-1)[0])).toMatch(/stay/);
    while (routeIndexes(areas).length > MIN_AREAS) expect(removePoint(o, areas, routeIndexes(areas)[1])).toBeNull();
    expect(removePoint(o, areas, routeIndexes(areas)[1])).toMatch(/at least 3/);
    // a side area can always go
    const side = areas.findIndex((a) => a.role === 'optional');
    expect(removePoint(o, areas, side)).toBeNull();
    expect(o.side).toBe(0);
  });

  it('names that carry an area number follow an insertion and a removal', () => {
    const { o, areas } = fresh();
    const c = areas.findIndex((a) => a.role === 'objective');
    addGoal(o, areas, c, 'protect');
    const name = areas[c].goal!.targets![0].name;                 // a<c+1>_t1
    areas[c].goal!.events = [{ id: 'e', when: 'start', delay: 0, kind: 'enable', target: `a${c + 1}_wave_1` }];
    // a point inserted before it pushes it, its target, the objective that points at it and its events up by one
    const before = c - 1 >= 1 ? areas[c - 1].center : areas[0].center;
    addPoint(o, areas, mid(before, areas[c].center), 'capture');
    const moved = areas.findIndex((a) => a.goal?.targets?.some((t) => t.name.endsWith('_t1')));
    expect(moved).toBe(c + 1);
    expect(areas[moved].goal!.targets![0].name).toBe(`a${c + 2}_t1`);
    expect(areas[moved].goal!.objectives!.find((x) => x.kind === 'protect')!.target).toBe(`a${c + 2}_t1`);
    expect(areas[moved].goal!.events![0].target).toBe(`a${c + 2}_wave_1`);
    expect(name).toBe(`a${c + 1}_t1`);
    // taking the new point away puts the numbers back
    expect(removePoint(o, areas, c)).toBeNull();
    const back = areas.findIndex((a) => a.goal?.targets?.some((t) => t.name.endsWith('_t1')));
    expect(areas[back].goal!.targets![0].name).toBe(`a${back + 1}_t1`);
    // names that do not start with an area number are left alone
    const other = [{ role: 'objective' as const, center: [0, 0] as Pt, goal: { targets: [{ id: 't', name: 'vip', unit: 'rebel', owner: '2' as const, at: [0, 0] as Pt }] } }];
    shiftAreaRefs(other, 0, 1);
    expect(other[0].goal.targets[0].name).toBe('vip');
  });

  it('territory settings shift with the areas, so hand-drawn shapes stay on theirs', () => {
    const base = { enclosure: 0.7, seeds: [1, 2, 3], scales: [0.8, 0.9, 1], overrides: { '0:1': 'wall', '2:0': 'open' } as Record<string, 'wall' | 'open'>, polys: { 2: [[0, 0], [1, 0], [0, 1]] as Pt[] } };
    const ins = shiftTerritorySettings(base, 1, 1);
    expect(ins.seeds).toEqual([1, 4, 2, 3]);
    expect(ins.scales).toEqual([0.8, 0.8, 0.9, 1]);
    expect(Object.keys(ins.overrides).sort()).toEqual(['0:1', '3:0']);
    expect(Object.keys(ins.polys!)).toEqual(['3']);
    const del = shiftTerritorySettings(ins, 1, -1);
    expect(del.seeds).toEqual([1, 2, 3]);
    expect(Object.keys(del.overrides).sort()).toEqual(['0:1', '2:0']);
    expect(Object.keys(del.polys!)).toEqual(['2']);
    // removing the area that owned a setting drops it
    expect(Object.keys(shiftTerritorySettings(base, 2, -1).polys!)).toEqual([]);
  });

  it('a route with placed points still plans and builds a mission', () => {
    const { o, areas } = fresh();
    const route = routeIndexes(areas);
    addPoint(o, areas, mid(areas[route[1]].center, areas[route[2]].center), 'rescue');
    addPoint(o, areas, mid(areas[route[3]].center, areas[route[4]].center), 'checkpoint');
    addPoint(o, areas, [2000, 2000], 'side');
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    const { sketch, mission } = generateMissionLayout(o, plan);
    expect(mission.stages.length).toBeGreaterThanOrEqual(7);
    expect(sketch.markers.some((m) => m.kind === 'sp_start')).toBe(true);
    const ids = new Set(mission.stages.map((s) => s.id));
    for (const s of mission.stages) for (const t of s.transitions) expect(t.to === 'victory' || t.to === 'defeat' || ids.has(t.to)).toBe(true);
  });
});
