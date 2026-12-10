import { describe, expect, it } from 'vitest';
import { emptySketch } from '../src/gen/sketch.ts';
import {
  addPlace, applyStudioToSketch, effectiveGuards, emptyStudio, mainRoute, objectiveText, removePlace, sideGoals, studioMarkers,
  studioMission, studioRoute, studioSummary, type GoalKind, type StudioPlace,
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
});
