import { describe, expect, it } from 'vitest';
import { addGoal, defaultMissionOptions, planRoute, walkSeconds } from '../src/gen/missionLayout.ts';
import { DESTROY_SECONDS, GUARD_SECONDS, MAX_HOLD, MIN_HOLD, estimateMission, fitHolds, holdGoals } from '../src/gen/missionTime.ts';

const route = (seed = 3) => { const o = { ...defaultMissionOptions(), seed }; return { o, areas: planRoute(o) }; };

describe('mission time estimate', () => {
  it('walks every leg, then adds what each goal takes', () => {
    const { o, areas } = route();
    const t = estimateMission(o, areas);
    const legs = t.segments.filter((s) => s.kind === 'walk');
    expect(legs).toHaveLength(5);                       // six areas on the route, five legs
    expect(t.walk).toBe(legs.reduce((n, s) => n + s.seconds, 0));
    expect(t.total).toBe(t.walk + t.goals);
    // the defence holds for the map's hold time, a capture takes its capture time, guards are a guess per guard
    const d = areas.findIndex((a) => a.role === 'defend'), c = areas.findIndex((a) => a.role === 'objective'), i = areas.findIndex((a) => a.role === 'infiltrate');
    expect(t.segments.find((s) => s.area === d && s.kind === 'goal')).toMatchObject({ seconds: o.defendSeconds });
    expect(t.segments.find((s) => s.area === c && s.label.startsWith('capture'))).toMatchObject({ seconds: 15 });
    expect(t.segments.find((s) => s.area === i && s.label.startsWith('clear'))).toMatchObject({ seconds: 6 * GUARD_SECONDS, guess: true });
  });

  it('counts a destroy goal and the legs by the walking formula', () => {
    const { o, areas } = route();
    const c = areas.findIndex((a) => a.role === 'objective');
    const before = estimateMission(o, areas).goals;
    addGoal(o, areas, c, 'destroy');
    expect(estimateMission(o, areas).goals).toBe(before + DESTROY_SECONDS);
    const p = areas[c - 1 > 0 ? c - 1 : 0].center, q = areas[c].center;
    expect(walkSeconds(Math.hypot(q[0] - p[0], q[1] - p[1]))).toBeGreaterThan(0);
  });

  it('fit stretches the holds to a target, shares the difference, and says what is left', () => {
    const { o, areas } = route();
    const base = estimateMission(o, areas).total;
    expect(holdGoals(o, areas)).toHaveLength(1);
    const left = fitHolds(o, areas, base + 120);
    expect(left).toBe(0);
    expect(estimateMission(o, areas).total).toBe(base + 120);
    // a second hold shares the next change
    addGoal(o, areas, areas.findIndex((a) => a.role === 'objective'), 'hold');
    const base2 = estimateMission(o, areas).total;
    fitHolds(o, areas, base2 + 100);
    expect(Math.abs(estimateMission(o, areas).total - (base2 + 100))).toBeLessThanOrEqual(1);
    // shortening stops at the minimum, and the remainder is reported
    const short = fitHolds(o, areas, 10);
    expect(short).toBeLessThan(0);
    expect(holdGoals(o, areas).every((h) => h.seconds === MIN_HOLD)).toBe(true);
  });

  it('with no hold goal there is nothing to fit, and the whole gap is reported', () => {
    const { o, areas } = route();
    for (const a of areas) a.goal = { objectives: (a.goal?.objectives ?? []).filter((x) => x.kind !== 'survive') };
    // give every area an explicit objective list without a hold so none is left
    areas.forEach((a) => { if (!a.goal?.objectives?.length) a.goal = { objectives: [] }; });
    expect(holdGoals(o, areas)).toHaveLength(0);
    const total = estimateMission(o, areas).total;
    expect(fitHolds(o, areas, total + 90)).toBe(90);
    expect(MAX_HOLD).toBeGreaterThan(MIN_HOLD);
  });
});
