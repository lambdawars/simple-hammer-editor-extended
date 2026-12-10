import { describe, expect, it } from 'vitest';
import { addGoal, areaZone, defaultZone, goalChips, removeGoal, defaultMissionOptions, draftMission, generateMissionLayout, missionTerritorySettings, planMission, planRoute, routeIndexes, type MissionType } from '../src/gen/missionLayout.ts';

const make = (seed: number, tweak: Partial<ReturnType<typeof defaultMissionOptions>> = {}) => {
  const o = { ...defaultMissionOptions(), seed, ...tweak };
  const areas = planRoute(o);
  return { o, areas, plan: planMission(o, areas, missionTerritorySettings(areas)) };
};

describe('singleplayer layout', () => {
  it('starts at the first area and ends at an extraction', () => {
    const { areas } = make(3);
    expect(areas[0].role).toBe('start');
    expect(areas[routeIndexes(areas).length - 1].role).toBe('extract');
  });
  it('keeps locked areas on a reroll', () => {
    const o = defaultMissionOptions();
    const a = planRoute(o);
    a[2] = { ...a[2], center: [128, 256], locked: true };
    const b = planRoute({ ...o, seed: 99 }, a);
    expect(b[2].center).toEqual([128, 256]);
  });
  it('gives every defence two lanes and a wave marker per lane', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { o, plan } = make(seed);
      const defends = plan.areas.filter((a) => a.role === 'defend').length;
      expect(plan.lanes.length).toBe(defends * 2);
      const { sketch } = generateMissionLayout(o, plan);
      expect(sketch.markers.filter((m) => m.kind === 'combine_wave').length).toBe(defends * 2);
      expect(sketch.markers.filter((m) => m.kind === 'sp_start').length).toBe(1);
    }
  });
  it('drafts a flowchart whose targets all exist as marker names', () => {
    for (const seed of [1, 2, 5, 8]) {
      const { o, plan } = make(seed, { enemy: 'mixed' });
      const { sketch, mission } = generateMissionLayout(o, plan);
      const names = new Set(sketch.markers.map((m) => m.params?.name).filter(Boolean));
      for (const s of mission.stages) {
        for (const a of s.actions) expect(names.has(a.target)).toBe(true);
        for (const t of s.transitions) { const c = t.condition as { target?: string }; if (c.target) expect(names.has(c.target)).toBe(true); }
      }
      expect(mission.stages.some((s) => s.transitions.some((t) => t.to === 'victory'))).toBe(true);
      expect(mission.stages.some((s) => s.transitions.some((t) => t.to === 'defeat'))).toBe(true);
      expect(draftMission(o, plan).start).toBe(mission.start);
    }
  });
});

describe('mission types and upgrades', () => {
  const build = (type: MissionType, seed = 3) => {
    const opts = { ...defaultMissionOptions(), seed, type };
    const areas = planRoute(opts);
    const plan = planMission(opts, areas, missionTerritorySettings(areas));
    return { opts, plan, ...generateMissionLayout(opts, plan) };
  };
  it('raid has only compounds in the middle, hold has defences', () => {
    const roles = (t: MissionType) => build(t).plan.areas.filter((a) => a.role !== 'start' && a.role !== 'extract' && a.role !== 'optional').map((a) => a.role);
    expect(new Set(roles('raid'))).toEqual(new Set(['infiltrate']));
    expect(roles('hold').slice(1).every((r) => r === 'defend')).toBe(true);
  });
  it('escort places a named civilian and every stage fails if they die', () => {
    const { sketch, mission } = build('escort');
    expect(sketch.markers.some((m) => m.params?.name === 'vip')).toBe(true);
    expect(mission.stages.every((s) => s.transitions.some((t) => t.condition.kind === 'lost' && t.to === 'defeat'))).toBe(true);
  });
  it('timed adds a time limit that leads to defeat', () => {
    const { mission } = build('timed');
    expect(mission.stages.some((s) => s.transitions.some((t) => t.condition.kind === 'survive' && t.to === 'defeat'))).toBe(true);
  });
  it('upgrades lock in the first stage and unlock later; off means no gates', () => {
    const { mission } = build('assault');
    expect((mission.stages[0].gates ?? []).every((g) => g.op === 'lock')).toBe(true);
    expect(mission.stages.slice(1).some((s) => (s.gates ?? []).some((g) => g.op === 'unlock'))).toBe(true);
    const opts = { ...defaultMissionOptions(), unlocks: false }, areas = planRoute(opts);
    const off = generateMissionLayout(opts, planMission(opts, areas, missionTerritorySettings(areas))).mission;
    expect(off.stages.every((s) => (s.gates ?? []).length === 0)).toBe(true);
  });
});

describe('editing one area', () => {
  it('a hand-set outline is used as it is, and one that misses the area\'s middle is ignored', () => {
    const { o, areas } = make(5);
    const base = planMission(o, areas, missionTerritorySettings(areas));
    const c = areas[2].center, poly = [[c[0] - 700, c[1] - 600], [c[0] + 700, c[1] - 600], [c[0] + 500, c[1] + 700], [c[0] - 500, c[1] + 700]] as [number, number][];
    const st = { ...missionTerritorySettings(areas), polys: { 2: poly } };
    const edited = planMission(o, areas, st);
    expect(edited.territories.territories[2].poly).toEqual(poly);
    expect(edited.territories.territories[3].poly).toEqual(base.territories.territories[3].poly);
    const away = poly.map(([x, y]) => [x + 9000, y] as [number, number]);
    const ignored = planMission(o, areas, { ...missionTerritorySettings(areas), polys: { 2: away } });
    expect(ignored.territories.territories[2].poly).not.toEqual(away);
  });
  it('per-area goals reach the markers and the draft flowchart', () => {
    const { o, areas } = make(3);
    const cap = areas.findIndex((a) => a.role === 'objective'), def = areas.findIndex((a) => a.role === 'defend');
    expect(cap).toBeGreaterThan(0); expect(def).toBeGreaterThan(0);
    areas[cap].goal = { guards: 9, captureTime: 40, objective: 'Take the water tower', briefing: 'Mind the snipers.' };
    areas[def].goal = { seconds: 95, waveSize: 5, objective: 'Keep the beacon lit' };
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    const { sketch, mission } = generateMissionLayout(o, plan);
    const id = `a${cap + 1}`;
    expect(sketch.markers.find((m) => m.params?.name === `${id}_guards`)?.params?.count).toBe(9);
    expect(sketch.markers.find((m) => m.params?.name === `${id}_flag`)?.params?.time).toBe(40);
    const w = sketch.markers.filter((m) => String(m.params?.name).startsWith(`a${def + 1}_wave`));
    expect(w.length).toBeGreaterThan(0); expect(w.every((m) => m.params?.count === 5)).toBe(true);
    const stage = mission.stages.find((s) => s.id === `s_${id}`)!;
    expect(stage.objectives[0].text).toBe('Take the water tower');
    expect(stage.messages.some((m) => typeof m !== 'string' && m.text === 'Mind the snipers.')).toBe(true);
    const hold = mission.stages.find((s) => s.id === `s_a${def + 1}h`)!;
    expect(hold.transitions[0].condition).toEqual({ kind: 'survive', seconds: 95 });
  });
});

describe('detailed objectives, events and branches', () => {
  const run = (seed: number, edit: (areas: ReturnType<typeof planRoute>) => void, tweak: Partial<ReturnType<typeof defaultMissionOptions>> = {}) => {
    const o = { ...defaultMissionOptions(), seed, ...tweak };
    const areas = planRoute(o);
    edit(areas);
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    return { o, areas, plan, ...generateMissionLayout(o, plan) };
  };
  const find = (areas: ReturnType<typeof planRoute>, role: string) => areas.findIndex((a) => a.role === role);
  const targetsOf = (g: ReturnType<typeof draftMission>) => g.stages.flatMap((s) => s.transitions.map((t) => t.to));

  it('several objectives: all of them in one condition, or any one in separate transitions', () => {
    const objs = [{ id: 'o1', kind: 'capture' as const }, { id: 'o2', kind: 'clear' as const }];
    const all = run(3, (a) => { a[find(a, 'objective')].goal = { objectives: objs }; });
    const id = `s_a${find(all.areas, 'objective') + 1}`;
    const sAll = all.mission.stages.find((s) => s.id === id)!;
    expect(sAll.objectives).toHaveLength(2);
    expect(sAll.transitions.filter((t) => t.completes)).toHaveLength(1);
    expect(sAll.transitions.find((t) => t.completes)!.condition.kind).toBe('all');
    const any = run(3, (a) => { a[find(a, 'objective')].goal = { objectives: objs, mode: 'any' }; });
    expect(any.mission.stages.find((s) => s.id === id)!.transitions.filter((t) => t.completes)).toHaveLength(2);
  });
  it('a placed target is a marker and can be destroyed or protected', () => {
    const { sketch, mission, areas } = run(3, (a) => {
      const i = find(a, 'infiltrate');
      a[i].goal = { targets: [{ id: 't1', name: 'a3_gun', unit: 'combine', owner: '1', at: [a[i].center[0], a[i].center[1]] }, { id: 't2', name: 'a3_vip', unit: 'rebel', owner: '2', at: [a[i].center[0] + 64, a[i].center[1]] }],
        objectives: [{ id: 'o1', kind: 'destroy', target: 'a3_gun' }, { id: 'o2', kind: 'protect', target: 'a3_vip' }] };
    });
    expect(sketch.markers.some((m) => m.params?.name === 'a3_gun' && m.params?.owner === '1')).toBe(true);
    const st = mission.stages.find((s) => s.id === `s_a${find(areas, 'infiltrate') + 1}`)!;
    expect(st.transitions.some((t) => t.condition.kind === 'destroy' && (t.condition as { target: string }).target === 'a3_gun')).toBe(true);
    expect(st.transitions.some((t) => t.condition.kind === 'lost' && t.to === 'defeat')).toBe(true);
  });
  it('events fire at the start or when the area is finished', () => {
    const { mission, areas } = run(3, (a) => {
      const i = find(a, 'infiltrate');
      a[i].goal = { events: [
        { id: 'e1', when: 'start', delay: 5, kind: 'enable', target: 'a4_wave_1' },
        { id: 'e2', when: 'finish', delay: 0, kind: 'input', target: 'gate1', input: 'Open' },
        { id: 'e3', when: 'start', delay: 0, kind: 'message', text: 'Watch the roofs.' },
      ] };
    });
    const i = find(areas, 'infiltrate');
    const own = mission.stages.find((s) => s.id === `s_a${i + 1}`)!;
    expect(own.actions.some((x) => x.target === 'a4_wave_1' && x.input === 'Enable' && x.delay === 5)).toBe(true);
    expect(own.messages.some((m) => typeof m !== 'string' && m.text === 'Watch the roofs.')).toBe(true);
    const next = mission.stages[mission.stages.findIndex((s) => s.id === own.id) + 1];
    expect(next.actions.some((x) => x.target === 'gate1' && x.input === 'Open')).toBe(true);
  });
  it('a failure can press on or call reinforcements instead of losing', () => {
    const press = run(3, (a) => { a[find(a, 'objective')].goal = { timeLimit: 90, failure: 'continue', failureText: 'The tower is gone.' }; });
    const id = `a${find(press.areas, 'objective') + 1}`;
    const st = press.mission.stages.find((s) => s.id === `s_${id}`)!;
    const lim = st.transitions.find((t) => t.id.endsWith('_lim'))!;
    expect(lim.to).toBe(`s_${id}_fail`);
    const fail = press.mission.stages.find((s) => s.id === `s_${id}_fail`)!;
    expect(fail.transitions[0].to).not.toBe('victory');
    const help = run(3, (a) => { a[find(a, 'objective')].goal = { timeLimit: 90, failure: 'reinforce' }; });
    expect(help.sketch.markers.some((m) => m.params?.name === `${id}_help`)).toBe(true);
    const hs = help.mission.stages.find((s) => s.id === `s_${id}_help`)!;
    expect(hs.transitions[0].to).toBe(`s_${id}`);
    expect(targetsOf(help.mission).every((t) => t === 'victory' || t === 'defeat' || help.mission.stages.some((s) => s.id === t))).toBe(true);
  });
  it('enemy mixes make several named groups, waves take a unit, growth and delay', () => {
    const { sketch, mission, areas } = run(3, (a) => {
      a[find(a, 'infiltrate')].goal = { enemies: [{ unit: 'combine', count: 3 }, { unit: 'zombie', count: 5 }] };
      a[find(a, 'defend')].goal = { waveUnit: 'zombie', waveSize: 4, waveGrowth: 50, waveDelay: 9 };
    });
    const i = find(areas, 'infiltrate'), d = find(areas, 'defend');
    expect(sketch.markers.filter((m) => String(m.params?.name).startsWith(`a${i + 1}_guards`)).map((m) => m.params?.count)).toEqual([3, 5]);
    const w = sketch.markers.filter((m) => String(m.params?.name).startsWith(`a${d + 1}_wave`));
    expect(w.map((m) => m.params?.count)).toEqual([4, 6]);
    expect(w.every((m) => m.params?.unit === 'zombie')).toBe(true);
    const hold = mission.stages.find((s) => s.id === `s_a${d + 1}h`)!;
    expect(hold.actions.map((x) => x.delay)).toEqual([3, 12]);
    const clear = mission.stages.find((s) => s.id === `s_a${i + 1}`)!;
    expect(clear.transitions.find((t) => t.completes)!.condition.kind).toBe('all');
  });
  it('a side area with objectives is an optional branch with a reward', () => {
    const { mission, areas } = run(3, (a) => { a[find(a, 'optional')].goal = { objectives: [{ id: 'o1', kind: 'clear' }], reward: { ability: 'rebel_transform_ar2', message: 'Nice work.' } }; });
    const id = `a${find(areas, 'optional') + 1}`;
    const bonus = mission.stages.find((s) => s.id === `s_${id}`)!;
    expect(bonus.objectives[0].text.startsWith('Optional')).toBe(true);
    expect(bonus.transitions.some((t) => t.to === `s_${id}_rw`)).toBe(true);
    const rw = mission.stages.find((s) => s.id === `s_${id}_rw`)!;
    expect((rw.gates ?? []).some((g) => g.op === 'unlock' && g.ability === 'rebel_transform_ar2')).toBe(true);
    expect(targetsOf(mission).every((t) => t === 'victory' || t === 'defeat' || mission.stages.some((s) => s.id === t))).toBe(true);
    // the way on does not depend on the bonus: some other stage leads past it
    expect(mission.stages.some((s) => s.transitions.some((t) => t.to === bonus.id))).toBe(true);
  });
  it('intro and outro add a message and a closing stage; upgrades can be chosen per area', () => {
    const { mission, areas } = run(3, (a) => { a[find(a, 'defend')].goal = { unlock: 'rebel_steadyposition' }; a[find(a, 'objective')].goal = { unlock: 'none' }; }, { intro: 'Radio check.', outro: 'We made it.' });
    expect(mission.stages[0].messages.some((m) => typeof m !== 'string' && m.text === 'Radio check.')).toBe(true);
    const end = mission.stages[mission.stages.length - 1];
    expect(end.id).toBe('s_end');
    expect(end.transitions[0].to).toBe('victory');
    const d = find(areas, 'defend');
    expect((mission.stages.find((s) => s.id === `s_a${d + 1}h`)!.gates ?? []).some((g) => g.ability === 'rebel_steadyposition')).toBe(true);
    const o = find(areas, 'objective');
    expect((mission.stages.find((s) => s.id === `s_a${o + 1}`)!.gates ?? []).some((g) => g.op === 'unlock')).toBe(false);
  });
});

describe('area events can play a scene', () => {
  it('a play-scene event becomes a Trigger action on the scene entry', () => {
    const o = { ...defaultMissionOptions(), seed: 3 };
    const areas = planRoute(o);
    const i = areas.findIndex((a) => a.role === 'infiltrate');
    areas[i].goal = { events: [{ id: 'e1', when: 'start', delay: 2, kind: 'scene', target: 'briefing' }] };
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    const { mission } = generateMissionLayout(o, plan);
    const st = mission.stages.find((s) => s.id === `s_a${i + 1}`)!;
    expect(st.actions.some((a) => a.target === 'mf_scene_briefing' && a.input === 'Trigger' && a.delay === 2)).toBe(true);
  });
});

describe('objective zones and one-click goals', () => {
  const build = (seed: number, edit: (areas: ReturnType<typeof planRoute>, o: ReturnType<typeof defaultMissionOptions>) => void) => {
    const o = { ...defaultMissionOptions(), seed };
    const areas = planRoute(o);
    edit(areas, o);
    const plan = planMission(o, areas, missionTerritorySettings(areas));
    return { o, areas, plan, ...generateMissionLayout(o, plan) };
  };
  const find = (areas: ReturnType<typeof planRoute>, role: string) => areas.findIndex((a) => a.role === role);

  it('a zone sets the capture radius and the arrival box; without one nothing changes', () => {
    const base = build(3, () => {});
    const c = find(base.areas, 'objective');
    const flag = (r: typeof base) => r.sketch.markers.find((m) => m.params?.name === `a${c + 1}_flag`)!;
    expect(flag(base).params?.radius).toBe(defaultZone(base.plan.territories.territories[c].poly));
    const zoned = build(3, (a) => { a[c].goal = { zone: 640 }; });
    expect(flag(zoned).params?.radius).toBe(640);
    expect(areaZone(zoned.areas[c])).toBe(640);
    const d = find(zoned.areas, 'defend'), z2 = build(3, (a) => { a[d].goal = { zone: 400 }; });
    const reach = z2.mission.stages.find((s) => s.id === `s_a${d + 1}r`)!.transitions[0].condition as { area: number[] };
    const cx = z2.areas[d].center;
    expect(reach.area).toEqual([cx[0] - 400, cx[1] - 400, cx[0] + 400, cx[1] + 400]);
    expect(areaZone({ role: 'objective', center: [0, 0], goal: { zone: 99999 } })).toBe(1600);
  });

  it('goal presets add to what the role already has, and make targets where they need one', () => {
    const { areas, o, sketch, mission } = build(3, (a, opts) => {
      const i = find(a, 'infiltrate');
      addGoal(opts, a, i, 'capture');
      addGoal(opts, a, i, 'protect');
      addGoal(opts, a, i, 'hold');
    });
    const i = find(areas, 'infiltrate'), id = `a${i + 1}`;
    expect(goalChips(o, areas[i], 'Compound').map((c) => c.kind)).toEqual(['clear', 'capture', 'protect', 'survive']);
    expect(areas[i].goal!.targets).toHaveLength(1);
    // the compound had no flag; a capture goal makes one, and the stage waits for all of it
    expect(sketch.markers.some((m) => m.kind === 'capture_point' && m.params?.name === `${id}_flag`)).toBe(true);
    expect(sketch.markers.some((m) => m.params?.name === areas[i].goal!.targets![0].name && m.params?.owner === '2')).toBe(true);
    const st = mission.stages.find((s) => s.id === `s_${id}`)!;
    expect(st.transitions.find((t) => t.completes)!.condition.kind).toBe('all');
    expect(st.transitions.some((t) => t.condition.kind === 'lost' && t.to === 'defeat')).toBe(true);
  });

  it('clear on an area with no guards gives it some, and removing a goal takes its target with it', () => {
    const o = defaultMissionOptions();
    const areas = planRoute({ ...o, seed: 3 });
    const e = areas.findIndex((a) => a.role === 'extract');
    addGoal(o, areas, e, 'clear');
    expect(areas[e].goal!.guards).toBe(4);
    addGoal(o, areas, e, 'destroy');
    const obj = areas[e].goal!.objectives!;
    expect(areas[e].goal!.targets).toHaveLength(1);
    removeGoal(areas, e, obj[obj.length - 1].id);
    expect(areas[e].goal!.targets).toHaveLength(0);
    // removing a default goal starts the area's own list from the defaults
    const c = areas.findIndex((a) => a.role === 'objective');
    removeGoal(areas, c, 'o1');
    expect(areas[c].goal!.objectives).toEqual([]);
  });
});

describe('walking times', () => {
  it('use the rebel infantry speed with a detour, and read well', async () => {
    const m = await import('../src/gen/missionLayout.ts');
    expect(m.INFANTRY_SPEED).toBe(224);
    // 47 m is about 2467 units: at 224 u/s with a 15% detour, about 13 s
    expect(m.walkSeconds(2467)).toBe(13);
    expect(m.walkSeconds(0)).toBe(0);
    expect(m.formatWalk(12)).toBe('12 s');
    expect(m.formatWalk(89)).toBe('89 s');
    expect(m.formatWalk(90)).toBe('1 min 30 s');
    expect(m.formatWalk(125)).toBe('2 min 05 s');
  });
});
