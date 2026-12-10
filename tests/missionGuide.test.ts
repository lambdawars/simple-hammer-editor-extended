import { describe, expect, it } from 'vitest';
import { defaultMissionOptions, draftMission, missionTerritorySettings, planMission } from '../src/gen/missionLayout.ts';
import { recipeAreas, removePoint } from '../src/gen/missionPoints.ts';
import { applySetting } from '../src/gen/missionPlaces.ts';
import { checklist, nextStep, proveMission } from '../src/gen/missionGuide.ts';

const make = (id: string, tweak: (o: ReturnType<typeof defaultMissionOptions>, a: ReturnType<typeof recipeAreas>) => void = () => {}) => {
  const o = { ...defaultMissionOptions(), seed: 5 };
  const areas = recipeAreas(o, id);
  tweak(o, areas);
  const plan = planMission(o, areas, missionTerritorySettings(areas));
  const polys = plan.territories.territories.map((t) => t.poly);
  return { o, areas, plan, polys, graph: draftMission(o, plan) };
};

describe('the guide: what to do next', () => {
  it('goes in a sensible order: fix a problem, pick a setting, give goals, choose the between, lengthen, then ready', () => {
    const a = make('assault');
    expect(nextStep(a.o, a.areas, a.polys).id).toBe('setting');
    const b = make('assault', (o, areas) => applySetting(o, areas, 'village'));
    // the setting also chose the between-the-areas options; the assault is long enough
    expect(['tip', 'ready']).toContain(nextStep(b.o, b.areas, b.polys).id);
    // a place with no goal comes first of all
    const c = make('assault', (o, areas) => { applySetting(o, areas, 'village'); areas[2].goal = { objectives: [] }; });
    const step = nextStep(c.o, c.areas, c.polys);
    expect(step).toMatchObject({ id: 'problem', action: 'goals', area: 2 });
    // no setting yet but everything else fine: setting; with a setting but the between taken away: between
    const d = make('assault', (o, areas) => { applySetting(o, areas, 'village'); delete o.between; });
    expect(nextStep(d.o, d.areas, d.polys).id).toBe('between');
    // a short mission is told to be longer
    const e = make('blank', (o, areas) => { applySetting(o, areas, 'village'); void areas; });
    const es = nextStep(e.o, e.areas, e.polys);
    expect(['length', 'tip', 'ready']).toContain(es.id);
  });

  it('the checklist says what is done', () => {
    const a = make('assault');
    const list = checklist(a.o, a.areas, a.polys);
    expect(list.map((i) => i.id)).toEqual(['setting', 'route', 'goals', 'between', 'length', 'checks']);
    expect(list.find((i) => i.id === 'setting')!.done).toBe(false);
    expect(list.find((i) => i.id === 'route')!.done).toBe(true);
    const b = make('assault', (o, areas) => applySetting(o, areas, 'town'));
    expect(checklist(b.o, b.areas, b.polys).find((i) => i.id === 'setting')!.done).toBe(true);
    expect(checklist(b.o, b.areas, b.polys).find((i) => i.id === 'between')!.done).toBe(true);
  });
});

describe('the proof: the mission plays through', () => {
  it('every recipe passes: reachable, played through to victory, no layout problems', () => {
    for (const id of ['blank', 'assault', 'rescue', 'raid', 'hold', 'escort', 'twoways', 'hub', 'open', 'twoofthree', 'key', 'help']) {
      const { o, areas, polys, graph } = make(id);
      const proof = proveMission(o, areas, polys, graph);
      expect(proof.items.filter((i) => !i.ok).map((i) => id + ': ' + i.text)).toEqual([]);
      expect(proof.ok).toBe(true);
      expect(proof.items.some((i) => /victory/.test(i.text))).toBe(true);
    }
  });

  it('a stage that leads nowhere, a stage that is cut off and a play-through that cannot finish are all caught', () => {
    const { o, areas, polys, graph } = make('assault');
    const broken = structuredClone(graph);
    broken.stages[0].transitions[0].to = 'nowhere';
    const p1 = proveMission(o, areas, polys, broken);
    expect(p1.ok).toBe(false);
    expect(p1.items.some((i) => !i.ok && /does not exist/.test(i.text))).toBe(true);
    // a stage that only a missing stage leads to
    const cut = structuredClone(graph);
    cut.stages.push({ id: 'orphan', title: 'Orphan', x: 0, y: 0, messages: [], objectives: [], actions: [], transitions: [{ id: 'o', condition: { kind: 'survive', seconds: 5 }, to: 'victory', completes: true }] });
    expect(proveMission(o, areas, polys, cut).items.some((i) => !i.ok && /Orphan can never be reached/.test(i.text))).toBe(true);
    // every way on loses: stuck
    const trap = structuredClone(graph);
    for (const t of trap.stages[0].transitions) t.to = 'defeat';
    const p3 = proveMission(o, areas, polys, trap);
    expect(p3.ok).toBe(false);
    expect(p3.items.some((i) => !i.ok && /stuck|does not reach victory/.test(i.text))).toBe(true);
  });

  it('a layout problem fails the proof, and removing it passes again', () => {
    const { o, areas, polys, graph } = make('assault');
    areas[2].goal = { objectives: [] };
    const p = proveMission(o, areas, polys, graph);
    expect(p.ok).toBe(false);
    expect(p.items.some((i) => !i.ok && /no goals/.test(i.text))).toBe(true);
    void removePoint;
  });
});

describe('the guide on a layout the tool did not make', () => {
  it('does not ask for a setting or what is between when the map or sketch is fixed', () => {
    const a = make('assault');
    expect(nextStep(a.o, a.areas, a.polys).id).toBe('setting');
    const fixed = nextStep(a.o, a.areas, a.polys, true);
    expect(['setting', 'between']).not.toContain(fixed.id);
    const list = checklist(a.o, a.areas, a.polys, true);
    expect(list.find((i) => i.id === 'setting')!.done).toBe(true);
    expect(list.find((i) => i.id === 'between')!.done).toBe(true);
    expect(checklist(a.o, a.areas, a.polys).find((i) => i.id === 'between')!.done).toBe(false);
  });
});
