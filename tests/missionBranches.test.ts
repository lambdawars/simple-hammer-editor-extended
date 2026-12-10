import { describe, expect, it } from 'vitest';
import { defaultMissionOptions, draftMission, missionTerritorySettings, planMission, routeRoads, type MissionArea } from '../src/gen/missionLayout.ts';
import { recipeAreas, addPoint, removePoint } from '../src/gen/missionPoints.ts';
import { needsOf, routeEdges } from '../src/gen/missionGraph.ts';
import type { MissionGraph } from '../src/lw/mission.ts';

const make = (tweak: (areas: MissionArea[]) => void) => {
  const o = { ...defaultMissionOptions(), seed: 5 };
  const areas = recipeAreas(o, 'assault');   // start, capture, compound, hold, capture, extract
  tweak(areas);
  const plan = planMission(o, areas, missionTerritorySettings(areas));
  return { o, areas, plan, graph: draftMission(o, plan) };
};

/** Every transition leads somewhere that exists, and every stage can be reached from the start. */
const sound = (g: MissionGraph) => {
  const ids = new Set(g.stages.map((s) => s.id));
  for (const s of g.stages) for (const t of s.transitions) expect(ids.has(t.to) || t.to === 'victory' || t.to === 'defeat').toBe(true);
  const seen = new Set<string>([g.start]), todo = [g.start];
  while (todo.length) { const cur = todo.pop()!; const s = g.stages.find((x) => x.id === cur)!; for (const t of s.transitions) if (ids.has(t.to) && !seen.has(t.to)) { seen.add(t.to); todo.push(t.to); } }
  // the failure stages are only entered on failure, the rest must be reachable
  const unreachable = g.stages.filter((s) => !seen.has(s.id) && !/_fail$|_help$/.test(s.id));
  expect(unreachable.map((s) => s.id)).toEqual([]);
  // every stage that is not a failure one leads on to victory by some path
  const wins = (id: string, via = new Set<string>()): boolean => {
    if (via.has(id)) return false;
    via.add(id);
    const s = g.stages.find((x) => x.id === id)!;
    return s.transitions.some((t) => t.to === 'victory' || (ids.has(t.to) && wins(t.to, via)));
  };
  expect(wins(g.start)).toBe(true);
};

describe('forks and merges in the draft flowchart', () => {
  it('a straight route builds exactly as before (a stage chain, no choice or hub)', () => {
    const { graph } = make(() => {});
    expect(graph.stages.some((s) => /choice/.test(s.id))).toBe(false);
    sound(graph);
    const xs = graph.stages.map((s) => s.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);   // left to right
  });

  it('two ways in: a choice stage goes to either branch and both lead to the join', () => {
    const { graph, areas } = make((a) => { a[2].needs = [0]; a[3].needs = [1, 2]; a[3].join = 'any'; });
    sound(graph);
    const choice = graph.stages.find((s) => /^s_choice_/.test(s.id))!;
    expect(choice).toBeTruthy();
    const reaches = choice.transitions.filter((t) => t.condition.kind === 'reach');
    expect(reaches).toHaveLength(2);
    expect(new Set(reaches.map((t) => t.to)).size).toBe(2);
    // each branch's stages end by leading to the join's first stage
    const joinFirst = graph.stages.find((s) => s.id === 's_a4r' || s.id === 's_a4')!;
    const into = graph.stages.filter((s) => s.id !== choice.id && s.transitions.some((t) => t.to === joinFirst.id));
    expect(into.length).toBeGreaterThanOrEqual(2);
    // the two branches sit on different rows of the canvas
    const rowsY = new Set(graph.stages.filter((s) => reaches.some((t) => t.to === s.id)).map((s) => s.y));
    expect(rowsY.size).toBe(2);
    expect(areas[3].join).toBe('any');
  });

  it('hub and spokes: one stage asks for all three and is done when all of them are, then the join', () => {
    const { graph } = make((a) => {
      a[3].role = 'objective'; delete a[3].goal;
      a[2].needs = [0]; a[3].needs = [0]; a[4].needs = [1, 2, 3]; a[4].join = 'all';
    });
    sound(graph);
    const hub = graph.stages.find((s) => /^Secure /.test(s.title))!;
    expect(hub).toBeTruthy();
    expect(hub.title).toMatch(/ and /);
    const done = hub.transitions.find((t) => t.condition.kind === 'all')!;
    expect(done.condition.kind === 'all' && done.condition.conditions.length).toBe(3);
    expect(hub.objectives.length).toBeGreaterThanOrEqual(3);
    // the other two areas' own stages are not separate stages any more
    expect(graph.stages.filter((s) => /^Secure /.test(s.title))).toHaveLength(1);
    expect(done.to).not.toBe('victory');
  });

  it('a bonus side area still hangs off a route with forks and the flowchart stays sound', () => {
    const { graph } = make((a) => {
      a[2].needs = [0]; a[3].needs = [1, 2]; a[3].join = 'any';
      a.push({ role: 'optional', center: [a[1].center[0] + 900, a[1].center[1] + 900], goal: { guards: 2, objectives: [{ id: 'o1', kind: 'clear' }] } });
    });
    sound(graph);
    expect(graph.stages.some((s) => /bonus/.test(s.title))).toBe(true);
  });

  it('a route that does not fit a fork and a merge still builds, as a chain', () => {
    const { graph } = make((a) => { a[2].needs = [0]; });   // a way out that never merges
    sound(graph);
  });
});

describe('the lines follow the graph, and inserting or removing a point keeps the lists right', () => {
  it('roads are drawn per link: a fork has a road to each branch', () => {
    const { o, areas, plan } = make((a) => { a[2].needs = [0]; a[3].needs = [1, 2]; a[3].join = 'any'; });
    const edges = routeEdges(areas);
    expect(edges).toContainEqual([0, 1]); expect(edges).toContainEqual([0, 2]); expect(edges).toContainEqual([2, 3]);
    const polys = plan.territories.territories.map((t) => t.poly);
    expect(routeRoads(o, areas, polys).length).toBeGreaterThanOrEqual(edges.length - 1);
  });

  it('adding a point moves the later references up; removing one rewires whoever waited for it', () => {
    const o = { ...defaultMissionOptions(), seed: 5 };
    const areas = recipeAreas(o, 'assault');
    areas[2].needs = [0]; areas[3].needs = [1, 2]; areas[3].join = 'any';
    const mid = [(areas[0].center[0] + areas[1].center[0]) / 2, (areas[0].center[1] + areas[1].center[1]) / 2] as [number, number];
    const at = addPoint(o, areas, mid, 'checkpoint');
    expect(at).toBeGreaterThan(0);
    // whoever pointed at an area at or after the new index points one higher
    const joinNow = areas.findIndex((a) => a.join === 'any');
    expect(needsOf(areas, joinNow).every((n) => n < joinNow)).toBe(true);
    // removing a branch head: the join now waits for what that head waited for
    const headIdx = needsOf(areas, joinNow)[0];
    expect(removePoint(o, areas, headIdx)).toBeNull();
    const j2 = areas.findIndex((a) => a.join === 'any');
    expect(needsOf(areas, j2).every((n) => n < j2)).toBe(true);
  });
});

import { estimateMission } from '../src/gen/missionTime.ts';
import { stepLabels } from '../src/gen/missionGraph.ts';
import { layoutChecks } from '../src/gen/missionChecks.ts';

describe('length, labels and checks for a route with forks', () => {
  it('a straight route has no fastest figure and the old numbers', () => {
    const { o, areas } = make(() => {});
    const t = estimateMission(o, areas);
    expect(t.fastest).toBeUndefined();
    expect(t.total).toBe(t.walk + t.goals);
    expect([...stepLabels(areas).values()]).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('a choice counts the longest way and reports the fastest; an all-of walks them one after the other', () => {
    const { o, areas } = make((a) => { a[2].needs = [0]; a[3].needs = [1, 2]; a[3].join = 'any'; });
    const t = estimateMission(o, areas);
    expect(t.fastest).toBeDefined();
    expect(t.fastest!).toBeLessThanOrEqual(t.total);
    expect(t.fastest!).toBeGreaterThan(0);
    const all = make((a) => { a[3].role = 'objective'; delete a[3].goal; a[2].needs = [0]; a[3].needs = [0]; a[4].needs = [1, 2, 3]; });
    const ta = estimateMission(all.o, all.areas);
    expect(ta.fastest).toBe(ta.total);   // nothing to choose: every way is the same way
    // all three areas' goals are in the total
    expect(ta.segments.filter((s) => s.kind === 'goal').map((s) => s.area)).toEqual(expect.arrayContaining([1, 2, 3]));
  });

  it('plan labels: steps with letters for the ways of a fork, the join one step after the longest way', () => {
    const { areas } = make((a) => { a[2].needs = [0]; a[3].needs = [1, 2]; a[3].join = 'any'; });
    const l = stepLabels(areas);
    expect(l.get(0)).toBe('1');
    expect(l.get(1)).toBe('2A'); expect(l.get(2)).toBe('2B');
    expect(l.get(3)).toBe('3'); expect(l.get(5)).toBe('5');
  });

  it('checks report a way that never merges and a hold inside a do-all part, and nothing for a clean fork', () => {
    const clean = make((a) => { a[2].needs = [0]; a[3].needs = [1, 2]; a[3].join = 'any'; });
    expect(layoutChecks(clean.o, clean.areas, null).filter((i) => /fit a fork|never merges|nowhere/.test(i.text))).toEqual([]);
    const dead = make((a) => { a[2].needs = [0]; });
    expect(layoutChecks(dead.o, dead.areas, null).some((i) => i.level === 'problem' && /never merges|nowhere|does not fit/.test(i.text))).toBe(true);
    const hold = make((a) => { a[2].needs = [0]; a[3].needs = [0]; a[4].needs = [1, 2, 3]; });   // area 3 is a hold
    expect(layoutChecks(hold.o, hold.areas, null).some((i) => i.level === 'tip' && /hold or a chain/.test(i.text))).toBe(true);
  });
});

import { generateMissionLayout } from '../src/gen/missionLayout.ts';

describe('a whole map from a route with forks', () => {
  it('generates the sketch, markers and flowchart for a fork and for a hub', () => {
    for (const tweak of [
      (a: MissionArea[]) => { a[2].needs = [0]; a[3].needs = [1, 2]; a[3].join = 'any' as const; },
      (a: MissionArea[]) => { a[3].role = 'objective'; delete a[3].goal; a[2].needs = [0]; a[3].needs = [0]; a[4].needs = [1, 2, 3]; },
    ]) {
      const { o, plan } = make(tweak);
      const { sketch, mission } = generateMissionLayout(o, plan);
      expect(sketch.w).toBeGreaterThan(0);
      expect(mission.stages.length).toBeGreaterThanOrEqual(3);
      sound(mission);
    }
  });
});

import { RECIPES } from '../src/gen/missionPoints.ts';
import { boundsHalf, planRoute, routeIndexes } from '../src/gen/missionLayout.ts';
import { decompose } from '../src/gen/missionGraph.ts';

describe('the recipes with choices', () => {
  const build = (id: string, seed = 5) => {
    const o = { ...defaultMissionOptions(), seed };
    const areas = recipeAreas(o, id);
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    return { o, areas, plan };
  };

  it('are listed with the others', () => {
    expect(RECIPES.map((r) => r.id)).toEqual(expect.arrayContaining(['twoways', 'hub', 'open']));
  });

  it('Two ways in is a choice of two ways that join; Three targets and Open district are do-all parts', () => {
    const two = decompose(build('twoways').areas);
    expect(two.problems).toEqual([]);
    expect(two.segments.find((s) => s.kind === 'parallel')).toMatchObject({ rule: 'any' });
    const hub = decompose(build('hub').areas);
    expect(hub.problems).toEqual([]);
    expect(hub.segments.find((s) => s.kind === 'parallel')).toMatchObject({ rule: 'all', branches: [[1], [2], [3]] });
    const open = build('open').areas;
    expect(decompose(open).problems).toEqual([]);
    const par = decompose(open).segments.find((s) => s.kind === 'parallel');
    expect(par).toMatchObject({ rule: 'all', from: 1, branches: [[2], [3], [4]], join: 5 });
    // the lead-in and the finale are straight: start, capture, [three], hold, exit
    expect(decompose(open).segments.filter((s) => s.kind === 'one').map((s) => s.kind === 'one' && s.area)).toEqual([0, 1, 5, 6]);
  });

  it('the ways of a fork are spread out: at least 40 m apart, inside the map', () => {
    for (const id of ['twoways', 'hub', 'open']) for (const seed of [1, 5, 9]) {
      const { o, areas } = build(id, seed);
      const [hx, hy] = boundsHalf(o);
      const par = decompose(areas).segments.find((s) => s.kind === 'parallel')!;
      if (par.kind !== 'parallel') throw new Error('no fork');
      const heads = par.branches.map((b) => areas[b[0]].center);
      for (let i = 0; i < heads.length; i++) {
        expect(Math.abs(heads[i][0])).toBeLessThanOrEqual(hx); expect(Math.abs(heads[i][1])).toBeLessThanOrEqual(hy);
        for (let j = i + 1; j < heads.length; j++) expect(Math.hypot(heads[i][0] - heads[j][0], heads[i][1] - heads[j][1]) * 0.01905).toBeGreaterThan(40);
      }
    }
  });

  it('build a flowchart and a whole map, and a suggested layout keeps the structure', () => {
    for (const id of ['twoways', 'hub', 'open']) {
      const { o, areas, plan } = build(id);
      const { mission } = generateMissionLayout(o, plan);
      sound(mission);
      const before = JSON.stringify(areas.map((a) => [a.needs, a.join]));
      const again = planRoute({ ...o, seed: o.seed + 3 }, areas.map((a) => ({ ...a, locked: false })));
      expect(JSON.stringify(again.map((a) => [a.needs, a.join]))).toBe(before);
      expect(routeIndexes(again)).toHaveLength(routeIndexes(areas).length);
      expect(decompose(again).problems).toEqual([]);
    }
  });
});

import { addExtraRoad, linkNeeds, shiftExtraRoads, unlinkNeeds, type ExtraLinks } from '../src/gen/missionGraph.ts';

describe('the link tool', () => {
  const chain = () => [A6('start'), A6('objective'), A6('infiltrate'), A6('defend'), A6('objective'), A6('extract')];
  function A6(role: string): { role: string; needs?: number[]; join?: 'all' | 'any' } { return { role }; }

  it('a link from an area to a later one moves it to follow that area (a fork); a second one adds to it (a merge)', () => {
    const a = chain();
    expect(linkNeeds(a, 0, 2)).toEqual({ ok: true });
    expect(needsOf(a, 2)).toEqual([0]);                       // it followed 1, now follows the start
    expect(decompose(a).segments.some((s) => s.kind === 'parallel')).toBe(false);   // a dead end until something merges
    expect(linkNeeds(a, 2, 3).ok).toBe(false);                // 3 already follows 2 by default
    // two ways that meet again: 3 waits for 1 and 2
    const b = chain();
    linkNeeds(b, 0, 2);
    const r = linkNeeds(b, 1, 3);
    expect(r).toEqual({ ok: true });
    expect(needsOf(b, 3)).toEqual([1]);                       // 3 was following 2; now it follows 1
    expect(linkNeeds(b, 2, 3)).toEqual({ ok: true });         // and a second link makes it wait for both
    expect(needsOf(b, 3)).toEqual([1, 2]);
    expect(decompose(b).problems).toEqual([]);
    expect(decompose(b).segments.some((s) => s.kind === 'parallel')).toBe(true);
  });

  it('dragging either way gives the same link, the same one twice and a side area are refused', () => {
    const a = chain(); a.push({ role: 'optional' });
    expect(linkNeeds(a, 3, 1)).toEqual({ ok: true });
    expect(needsOf(a, 3)).toEqual([1]);
    expect(linkNeeds(a, 1, 3)).toEqual({ ok: false, why: 'Those two are already linked' });
    expect(linkNeeds(a, 2, 2).ok).toBe(false);
    expect(linkNeeds(a, 1, 6).ok).toBe(false);                // the side area
  });

  it('removing a link needs another one left; linking back to the previous area is the plain chain again', () => {
    const a = chain();
    expect(unlinkNeeds(a, 1, 2).ok).toBe(false);              // 2 only follows 1
    linkNeeds(a, 0, 2); linkNeeds(a, 1, 2);
    expect(needsOf(a, 2)).toEqual([0, 1]);
    expect(unlinkNeeds(a, 0, 2)).toEqual({ ok: true });
    expect(a[2].needs).toBeUndefined();                       // back to following the one before
    expect(unlinkNeeds(a, 0, 2).ok).toBe(false);
  });

  it('extra roads: stored low to high, never twice, never where a link already is, and they follow inserted and removed areas', () => {
    const a = chain(); const links: ExtraLinks = [];
    expect(addExtraRoad(links, a, 4, 1)).toEqual({ ok: true });
    expect(links).toEqual([[1, 4]]);
    expect(addExtraRoad(links, a, 1, 4).ok).toBe(false);
    expect(addExtraRoad(links, a, 1, 2).ok).toBe(false);      // the route runs there
    expect(shiftExtraRoads([[1, 4]], 2, 1)).toEqual([[1, 5]]);
    expect(shiftExtraRoads([[1, 4]], 1, 1)).toEqual([[2, 5]]);
    expect(shiftExtraRoads([[1, 4], [2, 5]], 1, -1)).toEqual([[1, 4]]);   // the road at 1 goes; the other moves down
    expect(shiftExtraRoads([[1, 4]], 4, -1)).toBeUndefined();
  });

  it('extra roads are drawn as roads, and survive adding and removing points in the right places', () => {
    const { o, areas, plan } = make(() => {});
    o.extraLinks = [[1, 4]];
    const polys = plan.territories.territories.map((t) => t.poly);
    const without = routeRoads({ ...o, extraLinks: undefined }, areas, polys).length;
    expect(routeRoads(o, areas, polys).length).toBe(without + 1);
    const mid: [number, number] = [(areas[0].center[0] + areas[1].center[0]) / 2, (areas[0].center[1] + areas[1].center[1]) / 2];
    const at = addPoint(o, areas, mid, 'checkpoint');
    expect(at).toBeGreaterThan(0);
    expect(o.extraLinks![0][0]).toBeGreaterThanOrEqual(1);
    expect(o.extraLinks![0][1]).toBe(at <= 4 ? 5 : 4);
    // removing an end of the road takes the road with it
    const end = o.extraLinks![0][1];
    expect(removePoint(o, areas, end)).toBeNull();
    expect(o.extraLinks).toBeUndefined();
  });

  it('a recipe starts without extra roads', () => {
    const o = { ...defaultMissionOptions(), extraLinks: [[1, 3]] as [number, number][] };
    recipeAreas(o, 'assault');
    expect(o.extraLinks).toBeUndefined();
  });

  it('a choice where one way is far easier than the other gets a tip; similar ways do not', () => {
    const lopsided = make((a) => { a[1].role = 'objective'; a[1].goal = { objectives: [{ id: 'o1', kind: 'reach' }], guards: 0 }; a[2].needs = [0]; a[3].needs = [1, 2]; a[3].join = 'any'; a[2].goal = { guards: 12 }; });
    expect(layoutChecks(lopsided.o, lopsided.areas, null).some((i) => i.level === 'tip' && /far easier/.test(i.text))).toBe(true);
    const even = make((a) => { a[2].needs = [0]; a[3].needs = [1, 2]; a[3].join = 'any'; });
    expect(layoutChecks(even.o, even.areas, null).some((i) => /far easier/.test(i.text))).toBe(false);
  });
});

import { describeStructure, joinNeed } from '../src/gen/missionGraph.ts';
import { lastHold, setWeakensFinale, weakensFinale } from '../src/gen/missionPoints.ts';
import { missionMarkers } from '../src/gen/missionLayout.ts';

describe('at least N of M, and a key branch', () => {
  const three = (tweak: (a: MissionArea[]) => void = () => {}) => make((a) => { a[3].role = 'objective'; delete a[3].goal; a[2].needs = [0]; a[3].needs = [0]; a[4].needs = [1, 2, 3]; tweak(a); });

  it('joinNeed: any is one, a count is that many (kept between 1 and the ways), nothing is all of them', () => {
    expect(joinNeed({}, 3)).toBe(3);
    expect(joinNeed({ join: 'any' }, 3)).toBe(1);
    expect(joinNeed({ count: 2 }, 3)).toBe(2);
    expect(joinNeed({ count: 9 }, 3)).toBe(3);
    expect(joinNeed({ count: 0 }, 3)).toBe(1);
    expect(joinNeed({ count: 2 }, 1)).toBe(1);
  });

  it('a count makes a hub with an "at least" condition and says so; the structure line and the estimate follow', () => {
    const { o, areas, graph } = three((a) => { a[4].count = 2; });
    sound(graph);
    const dec = decompose(areas);
    expect(dec.segments.find((s) => s.kind === 'parallel')).toMatchObject({ rule: 'all', need: 2 });
    const hub = graph.stages.find((s) => /^Secure any 2 of/.test(s.title))!;
    expect(hub).toBeTruthy();
    const done = hub.transitions.find((t) => t.condition.kind === 'all')!;
    expect(done.condition.kind === 'all' && done.condition.count).toBe(2);
    expect(JSON.stringify(hub.messages)).toMatch(/Any 2 of these 3/);
    expect(describeStructure(areas, ['S', 'A', 'B', 'C', 'J', 'X'])).toMatch(/any 2/);
    // two of three: more than one way and less than all three
    const all = three(), part = three((a) => { a[4].count = 2; });
    const tAll = estimateMission(all.o, all.areas), tPart = estimateMission(part.o, part.areas);
    expect(tPart.total).toBeLessThanOrEqual(tAll.total);
    expect(tPart.fastest!).toBeLessThanOrEqual(tPart.total);
    expect(tPart.segments.filter((s) => s.kind === 'goal').length).toBeLessThan(tAll.segments.filter((s) => s.kind === 'goal').length + 1);
    void o;
  });

  it('Two of three, Gate and key and Optional help are recipes and build', () => {
    for (const id of ['twoofthree', 'key', 'help']) {
      const o = { ...defaultMissionOptions(), seed: 5 };
      const areas = recipeAreas(o, id);
      const plan = planMission(o, areas, missionTerritorySettings(areas));
      expect(decompose(areas).problems).toEqual([]);
      const { mission } = generateMissionLayout(o, plan);
      sound(mission);
    }
    const two = recipeAreas({ ...defaultMissionOptions(), seed: 5 }, 'twoofthree');
    expect(decompose(two).segments.find((s) => s.kind === 'parallel')).toMatchObject({ rule: 'all', need: 2 });
    const key = recipeAreas({ ...defaultMissionOptions(), seed: 5 }, 'key');
    expect(decompose(key).segments.find((s) => s.kind === 'parallel')).toMatchObject({ rule: 'all', need: 2, branches: [[2], [3]] });
    expect(key[2].goal?.briefing).toMatch(/guards the gate/);
  });

  it('a side area can weaken the finale: its finish event switches off a wave of the last hold, and it fires as the bonus is finished', () => {
    const o = { ...defaultMissionOptions(), seed: 5 };
    const areas = recipeAreas(o, 'help');
    const side = areas.findIndex((a) => a.role === 'optional');
    expect(side).toBeGreaterThan(0);
    expect(weakensFinale(areas, side)).toBe(true);
    const hold = lastHold(areas);
    expect(areas[side].goal!.events![0]).toMatchObject({ kind: 'disable', when: 'finish', target: 'a' + (hold + 1) + '_wave_2' });
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    // the wave maker it switches off exists in the map
    expect(missionMarkers(o, plan).some((m) => m.params?.name === 'a' + (hold + 1) + '_wave_2')).toBe(true);
    const { mission } = generateMissionLayout(o, plan);
    const reward = mission.stages.find((s) => /_rw$/.test(s.id))!;
    expect(reward).toBeTruthy();
    expect(reward.actions.some((x) => x.input === 'Disable' && x.target === 'a' + (hold + 1) + '_wave_2')).toBe(true);
    // turning it off takes the event away, and a side area without a hold refuses
    expect(setWeakensFinale(o, areas, side, false)).toBeNull();
    expect(weakensFinale(areas, side)).toBe(false);
    const noHold = recipeAreas({ ...defaultMissionOptions(), seed: 5 }, 'blank');
    noHold.push({ role: 'optional', center: [0, 0] });
    expect(setWeakensFinale(o, noHold, noHold.length - 1, true)).toMatch(/no hold/);
    expect(setWeakensFinale(o, areas, 1, true)).toMatch(/side area/);
  });
});
