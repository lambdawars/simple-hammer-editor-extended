import { describe, expect, it } from 'vitest';
import { emptySketch } from '../src/gen/sketch.ts';
import {
  addPlace, applyPresetToPlace, applyStudioToSketch, BEAT_INFO, cloneStudio, conditionFor, effectiveGuards, emptyStudio,
  fillDialogue, generateMissionDraft, loadoutSquad, loadoutSummary, mainRoute, missionFromTemplate, missionSurvey, objectiveText,
  placeRules, playerLoopText, presetOf, removePlace, rerollStory, setLoadout, sideGoals, START_UNIT_GROUPS, studioMarkers,
  studioMission, studioRoute, studioSummary, waveSource,
  type GoalKind, type StudioPlace,
} from '../src/gen/missionStudio.ts';

const place = (s: ReturnType<typeof emptyStudio>, kind: StudioPlace['kind'], x: number, y: number, goal?: GoalKind) => addPlace(s, kind, [x, y], goal);

describe('minimal mission studio', () => {
  it('builds a route in order: start, goals, exit', () => {
    const s = emptyStudio();
    const start = place(s, 'start', -4000, 0);
    const goal = place(s, 'goal', 0, 0, 'clear');
    const exit = place(s, 'exit', 4000, 0);
    expect(start.kind).toBe('start');
    expect(goal.goal).toBe('clear');
    expect(goal.guards).toBe(4);
    expect(studioRoute(s).map((p) => p.id)).toEqual([start.id, goal.id, exit.id]);
    expect(objectiveText(s, goal)).toBe('Clear Enemy post');
    expect(objectiveText(s, exit)).toBe('Reach the extraction point');
    removePlace(s, goal.id);
    expect(studioRoute(s).map((p) => p.id)).toEqual([start.id, exit.id]);
  });

  it('derives a playable flowchart from the places, without transitions in the UI', () => {
    const s = emptyStudio();
    place(s, 'start', -4000, 0);
    const a = place(s, 'goal', -1000, 0, 'clear');
    const b = place(s, 'goal', 1500, 0, 'capture');
    place(s, 'exit', 4000, 0);
    const g = studioMission(s);
    expect(g.start).toBe('s_' + a.id);
    expect(g.stages).toHaveLength(3);
    expect(g.stages[0].objectives[0].text).toBe('Clear Enemy post');
    expect(g.stages[0].transitions[0].to).toBe('s_' + b.id);
    expect(g.stages[1].transitions[0].condition).toMatchObject({ kind: 'capture', target: b.id + '_flag', owner: '2' });
    expect(g.stages[2].transitions[0].to).toBe('victory');
    expect(g.stages.every((st) => st.transitions.some((t) => t.to === 'defeat'))).toBe(true);
  });

  it('difficulty changes the derived guard count and a hold is reach plus a timer', () => {
    const s = emptyStudio();
    place(s, 'start', -4000, 0);
    const goal = place(s, 'goal', 0, 0, 'clear');
    goal.guards = 6;
    place(s, 'exit', 4000, 0);
    expect(effectiveGuards(s, goal)).toBe(6);
    s.difficulty = 'easy';
    expect(effectiveGuards(s, goal)).toBe(4);
    s.difficulty = 'hard';
    expect(effectiveGuards(s, goal)).toBe(9);
    goal.goal = 'hold';
    goal.hold = 120;
    const g = studioMission(s);
    expect(g.stages[0].transitions[0].condition).toEqual({
      kind: 'all',
      conditions: [
        { kind: 'reach', area: [goal.x - goal.radius, goal.y - goal.radius, goal.x + goal.radius, goal.y + goal.radius], z: 0, owner: '2' },
        { kind: 'survive', seconds: 120 },
      ],
    });
    expect(g.stages[0].actions[0]).toMatchObject({ target: goal.id + '_wave_1', input: 'Enable' });
  });

  it('writes markers into the sketch and leaves hand-placed markers alone', () => {
    const s = emptyStudio();
    place(s, 'start', -2000, 0);
    const goal = place(s, 'goal', 0, 0, 'capture');
    goal.stamp = 'village'; // optional dressing, not a mission type
    place(s, 'exit', 2000, 0);
    const sketch = emptySketch(64, 64, 'rural');
    sketch.markers.push({ kind: 'scrap', x: 1, y: 1 });
    const mission = applyStudioToSketch(s, sketch);
    expect(sketch.markers[0]).toMatchObject({ kind: 'scrap', x: 1, y: 1 });
    expect(sketch.markers.some((m) => m.kind === 'sp_start' && m.params?.she_studio === 1)).toBe(true);
    expect(sketch.markers.some((m) => m.kind === 'capture_point' && m.params?.name === goal.id + '_flag')).toBe(true);
    expect(sketch.missionDraft).toBe(mission);
    // the village footprint made some building cells
    expect(sketch.features.some((f) => f === 1)).toBe(true);
    // a second apply replaces the studio's markers, not the hand-placed one
    applyStudioToSketch(s, sketch);
    expect(sketch.markers.filter((m) => m.params?.she_studio === 1).length).toBe(4);
    expect(sketch.markers.some((m) => m.kind === 'scrap' && m.params?.she_studio !== 1)).toBe(true);
  });

  it('derives guard and wave markers for the map kits', () => {
    const s = emptyStudio();
    place(s, 'start', -2000, 0);
    const goal = place(s, 'goal', 0, 0, 'hold');
    goal.hold = 90;
    place(s, 'exit', 2000, 0);
    const sketch = emptySketch(64, 64, 'rural');
    const markers = studioMarkers(s, sketch);
    expect(markers.some((m) => m.kind === 'combine' && m.params?.name === goal.id + '_guards')).toBe(true);
    expect(markers.some((m) => m.kind === 'combine_wave' && m.params?.name === goal.id + '_wave_1')).toBe(true);
    expect(markers.every((m) => m.params?.she_studio === 1)).toBe(true);
  });

  it('keeps optional side objectives out of the main route and compiles them as a detour', () => {
    const s = emptyStudio();
    const start = place(s, 'start', -4000, 0);
    const main = place(s, 'goal', 0, 0, 'capture');
    const side = place(s, 'goal', 800, 800, 'destroy');
    side.optional = true;
    side.parent = main.id;
    const exit = place(s, 'exit', 4000, 0);
    expect(mainRoute(s).map((p) => p.id)).toEqual([start.id, main.id, exit.id]);
    expect(sideGoals(s).map((p) => p.id)).toEqual([side.id]);
    expect(studioSummary(s)).toContain('+ 1 optional');

    const g = studioMission(s);
    const mainStage = g.stages.find((x) => x.id === 's_' + main.id)!;
    const sideStage = g.stages.find((x) => x.id === 's_' + side.id)!;
    expect(sideStage.objectives.map((o) => o.text)).toEqual(['Capture Flag', 'Destroy Target']);
    expect(mainStage.transitions.some((t) => t.to === sideStage.id && t.condition.kind === 'destroy' && !t.completes)).toBe(true);
    expect(sideStage.transitions[0].condition.kind).toBe('capture');
    expect(g.stages).toHaveLength(3);
  });

  it('derives destroy and protect targets, and a protect failure transition', () => {
    const s = emptyStudio();
    place(s, 'start', -4000, 0);
    const destroy = place(s, 'goal', -1000, 0, 'destroy');
    const protect = place(s, 'goal', 1000, 0, 'protect');
    place(s, 'exit', 4000, 0);
    const sketch = emptySketch(64, 64, 'rural');
    const markers = studioMarkers(s, sketch);
    expect(markers.some((m) => m.params?.name === destroy.id + '_target')).toBe(true);
    expect(markers.some((m) => m.kind === 'rebels' && m.params?.name === protect.id + '_vip')).toBe(true);
    const g = studioMission(s);
    expect(g.stages[0].transitions[0].condition).toEqual({ kind: 'destroy', target: destroy.id + '_target' });
    expect(g.stages[1].transitions.some((t) => t.to === 'defeat' && t.condition.kind === 'lost' && t.condition.target === protect.id + '_vip')).toBe(true);
  });

  it('gives goals readable, unique names without location stamps', () => {
    const s = emptyStudio();
    const a = place(s, 'goal', -1000, 0, 'capture');
    const b = place(s, 'goal', 1000, 0, 'capture');
    expect(a.name).toBe('Flag');
    expect(b.name).toBe('Flag 2');
    expect(a.stamp).toBeUndefined();
    expect(objectiveText(s, a)).toBe('Capture Flag');
    expect(objectiveText(s, b)).toBe('Capture Flag 2');
  });

  it('summarises the route in one line', () => {
    const s = emptyStudio();
    expect(studioSummary(s)).toContain('0 places');
    place(s, 'start', -4000, 0);
    place(s, 'goal', 0, 0, 'clear');
    place(s, 'exit', 4000, 0);
    expect(studioSummary(s)).toContain('3 places');
    expect(studioSummary(s)).toContain('1 fight');
  });

  it('supports player-facing beat cards and generated player loops', () => {
    const s = emptyStudio();
    place(s, 'start', -4000, 0);
    const beat = addPlace(s, 'goal', [0, 0], BEAT_INFO.defend.goal, undefined, 'defend');
    expect(beat.beat).toBe('defend');
    expect(beat.goal).toBe('hold');
    expect(beat.radius).toBe(BEAT_INFO.defend.radius);
    expect(playerLoopText(s, beat)).toContain('hold');
    fillDialogue(s, beat);
    expect(beat.message).toBeTruthy();
    expect(beat.dialogue?.approach).toBeTruthy();
    const g = studioMission(s);
    expect(g.stages[0].messages.length).toBeGreaterThan(0);
  });

  it('generates a complete mission draft with brief, dialogue, optional beat and survey', () => {
    const bounds = { minX: -8192, minY: -8192, maxX: 8192, maxY: 8192 };
    const s = generateMissionDraft(bounds, { seed: 77 });
    expect(s.title).toBeTruthy();
    expect(s.premise).toBeTruthy();
    expect(s.intro).toBeTruthy();
    expect(studioRoute(s).some((p) => p.kind === 'start')).toBe(true);
    expect(studioRoute(s).some((p) => p.kind === 'exit')).toBe(true);
    expect(studioRoute(s).filter((p) => p.kind === 'goal').length).toBeGreaterThanOrEqual(3);
    expect(studioRoute(s).some((p) => p.optional)).toBe(true);
    expect(studioRoute(s).filter((p) => p.kind === 'goal').every((p) => !!p.beat && !!p.dialogue?.approach)).toBe(true);
    const sv = missionSurvey(s);
    expect(sv.minutes).toBeGreaterThan(0);
    expect(sv.beats.length).toBeGreaterThan(2);
    expect(sv.warnings.some((w) => w.includes('extraction'))).toBe(false);
  });

  it('clones drafts and rerolls story without changing unlocked beats', () => {
    const s = generateMissionDraft({ minX: -5000, minY: -5000, maxX: 5000, maxY: 5000 }, { seed: 5 });
    const copy = cloneStudio(s);
    copy.places[0].name = 'Changed';
    expect(s.places[0].name).not.toBe('Changed');
    const locked = s.places.find((p) => p.kind === 'goal');
    if (locked) { locked.locked = true; locked.message = 'Keep this line'; }
    rerollStory(s, 999);
    if (locked) expect(locked.message).toBe('Keep this line');
    expect(s.title).toBeTruthy();
  });

  it('has concrete mini-game presets and plain-language rules', () => {
    const s = emptyStudio();
    place(s, 'start', -2000, 0);
    const p = addPlace(s, 'goal', [0, 0], BEAT_INFO.scout.goal, undefined, 'scout');
    expect(BEAT_INFO.scout.presets.map((x) => x.label)).toContain('In Jeep');
    expect(p.scoutPoints?.length).toBe(3);
    applyPresetToPlace(s, p, 'scout', 'jeep');
    expect(p.requiresVehicle).toBe(true);
    expect(presetOf('scout', 'jeep').playerDoes).toContain('Jeep');
    expect(placeRules(p).winWhen).toContain('scout points');
    expect(conditionFor(s, p).kind).toBe('all');
    place(s, 'exit', 2000, 0);
    const p2 = addPlace(s, 'goal', [800, 0], BEAT_INFO.clear.goal, undefined, 'clear');
    applyPresetToPlace(s, p2, 'clear', 'target');
    expect(p2.goal).toBe('destroy');
  });

  it('supports per-objective enemy/wave rosters with real unit targets', () => {
    const s = emptyStudio();
    place(s, 'start', -2000, 0);
    const clear = addPlace(s, 'goal', [0, 0], BEAT_INFO.clear.goal, undefined, 'clear');
    expect(clear.enemyUnits?.length).toBe(2);
    expect(clear.guards).toBe(4);
    const cond = conditionFor(s, clear);
    expect(cond.kind).toBe('all');
    if (cond.kind === 'all') {
      expect(cond.conditions.map((c) => c.kind === 'destroy' ? c.target : '')).toEqual([clear.id + '_guards_0', clear.id + '_guards_1']);
    }
    const markers = studioMarkers(s, emptySketch(64, 64, 'rural'));
    expect(markers.some((m) => m.params?.name === clear.id + '_guards_0' && m.params?.unit === 'combine')).toBe(true);
    expect(markers.some((m) => m.params?.name === clear.id + '_guards_1')).toBe(true);
    clear.enemyUnits = [{ unit: 'unit_hunter', count: 1 }];
    clear.guards = 1;
    expect(effectiveGuards(s, clear)).toBe(1);
    const hold = addPlace(s, 'goal', [1000, 0], BEAT_INFO.holdout.goal, undefined, 'holdout');
    expect(hold.waveUnits?.length).toBe(2);
    place(s, 'exit', 2000, 0);
    const g = studioMission(s);
    const holdStage = g.stages.find((st) => st.id === 's_' + hold.id)!;
    expect(holdStage.actions.map((a) => a.target)).toEqual([hold.id + '_wave_1', hold.id + '_wave_2']);
    const allMarkers = studioMarkers(s, emptySketch(64, 64, 'rural'));
    expect(allMarkers.some((m) => m.params?.name === hold.id + '_wave_1' && m.params?.unit === 'combine')).toBe(true);
    expect(allMarkers.some((m) => m.params?.name === hold.id + '_wave_2')).toBe(true);
  });

  it('waves arrive when set, come from the chosen source and march to the chosen defend points', () => {
    const s = emptyStudio();
    place(s, 'start', -2000, 0);
    const hold = addPlace(s, 'goal', [1000, 0], BEAT_INFO.holdout.goal, undefined, 'holdout');
    hold.waveUnits = [{ unit: 'combine', count: 4, delay: 0 }, { unit: 'unit_hunter', count: 2, delay: 45 }, { unit: 'combine', count: 3, delay: 90 }];
    hold.waveFrom = [-500, 200];
    hold.defendPoints = [[1200, 300], [900, -400]];
    place(s, 'exit', 2000, 0);
    const stage = studioMission(s).stages.find((st) => st.id === 's_' + hold.id)!;
    expect(stage.actions.map((a) => [a.target, a.delay])).toEqual([[hold.id + '_wave_1', 0.5], [hold.id + '_wave_2', 45], [hold.id + '_wave_3', 90]]);
    const waves = studioMarkers(s, emptySketch(64, 64, 'rural')).filter((m) => m.kind === 'combine_wave');
    expect(waves).toHaveLength(3);
    // The source is the same for every wave; each goes to the next defend point in turn (offset from the source).
    const world = (m: (typeof waves)[number]) => [Number(m.params?.goal), Number(m.params?.goaly)];
    expect(world(waves[0])).toEqual([1700, 100]);
    expect(world(waves[1])).toEqual([1400, -600]);
    expect(world(waves[2])).toEqual([1700, 100]);
    // Without a source they start well to the west, and without defend points they attack the objective.
    hold.waveFrom = undefined; hold.defendPoints = undefined;
    expect(waveSource(hold)[0]).toBeLessThan(hold.x - 600);
  });

  it('Start roster uses actual game units and feeds the start marker squad', () => {
    const s = emptyStudio();
    setLoadout(s, [{ unit: 'unit_rebel_scout', count: 2 }, { unit: 'unit_jeep', count: 1 }], 150);
    expect(loadoutSummary(s)).toContain('2× Scout');
    expect(loadoutSummary(s)).toContain('1× Jeep');
    expect(loadoutSummary(s)).toContain('150 scrap');
    expect(loadoutSquad(s)).toContain('unit_jeep:1');
    const units = START_UNIT_GROUPS.flatMap((g) => g.units.map((u) => u.id));
    expect(units).toContain('unit_jeep');
    expect(units).toContain('unit_vortigaunt');
    expect(units.length).toBeGreaterThan(30);
    place(s, 'start', -2000, 0);
    const sketch = emptySketch(64, 64, 'rural');
    const start = studioMarkers(s, sketch).find((m) => m.kind === 'sp_start');
    expect(String(start?.params?.squad)).toContain('unit_jeep:1');
  });

  it('builds playable mission templates including the Coastal Scout Jeep route', () => {
    const bounds = { minX: -4096, minY: -4096, maxX: 4096, maxY: 4096 };
    const s = missionFromTemplate('coastal-scout', bounds, 123);
    expect(s.title).toBe('Coastal Scout');
    expect(s.loadout.units.some((u) => u.unit === 'unit_jeep')).toBe(true);
    expect(s.loadout.units.some((u) => u.unit === 'unit_rebel_scout')).toBe(true);
    const scout = s.places.find((p) => p.beat === 'scout');
    expect(scout?.requiresVehicle).toBe(true);
    expect(scout?.scoutPoints?.length).toBe(3);
    expect(s.places.some((p) => p.beat === 'capture')).toBe(true);
    expect(s.places.some((p) => p.beat === 'holdout')).toBe(true);
    for (const id of ['convoy-run', 'breakout', 'prisoner-rescue'] as const) {
      const t = missionFromTemplate(id, bounds, 9);
      expect(t.places.some((p) => p.kind === 'start')).toBe(true);
      expect(t.places.some((p) => p.kind === 'goal')).toBe(true);
      expect(t.places.some((p) => p.kind === 'exit')).toBe(true);
      expect(t.title).toBeTruthy();
    }
  });
});

describe('enemy group presets', () => {
  it('offers several kinds, each made only of real game units, with fresh rosters', async () => {
    const { ENEMY_PRESETS, presetRoster } = await import('../src/gen/missionStudio.ts');
    const { UNITS } = await import('../src/lw/units.ts');
    expect(ENEMY_PRESETS.length).toBeGreaterThanOrEqual(6);
    for (const p of ENEMY_PRESETS) {
      expect(p.units.length).toBeGreaterThan(0);
      for (const u of p.units) expect(UNITS.some((x) => x.id === u.unit)).toBe(true);
    }
    const roster = presetRoster(ENEMY_PRESETS[0]);
    roster[0].count = 999;
    expect(ENEMY_PRESETS[0].units[0].count).not.toBe(999);
  });
});
