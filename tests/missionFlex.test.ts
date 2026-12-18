import { describe, expect, it } from 'vitest';
import { addPlace, emptyStudio, reconcileFlow, studioMission, deriveMission, cloneStudio } from '../src/gen/missionStudio.ts';
import { newId } from '../src/lw/mission.ts';

function mission() {
  const s = emptyStudio();
  addPlace(s, 'start', [0, 0]);
  const a = addPlace(s, 'goal', [800, 0], 'capture');
  const b = addPlace(s, 'goal', [1600, 0], 'clear');
  addPlace(s, 'exit', [2400, 0]);
  return { s, a, b };
}

describe('free-form mission places', () => {
  it('a place with its own condition completes on that instead of the beat rule', () => {
    const { s, a } = mission();
    a.condition = { kind: 'survive', seconds: 90 };
    const stage = studioMission(s).stages.find((x) => x.id === 's_' + a.id)!;
    expect(stage.transitions[0].condition).toEqual({ kind: 'survive', seconds: 90 });
    expect(stage.objectives[0].text).toMatch(/./);
  });

  it('branches become transitions before the lose rule, to a place or to the end', () => {
    const { s, a, b } = mission();
    a.exits = [
      { id: 'x1', condition: { kind: 'lost', target: 'convoy' }, to: 'defeat' },
      { id: 'x2', condition: { kind: 'survive', seconds: 30 }, to: b.id },
      { id: 'x3', condition: { kind: 'survive', seconds: 5 }, to: 'nowhere' },
    ];
    const stage = studioMission(s).stages.find((x) => x.id === 's_' + a.id)!;
    const to = stage.transitions.map((t) => t.to);
    expect(to).toContain('defeat');
    expect(to).toContain('s_' + b.id);
    expect(stage.transitions.filter((t) => t.id.includes('_x_'))).toHaveLength(2);
    // (The way to a place that is not there is left out.)
    expect(stage.transitions.every((t) => t.to !== 's_nowhere')).toBe(true);
    expect(stage.transitions[stage.transitions.length - 1].id).toMatch(/_lose$/);
  });

  it('inputs fired when the place starts are the stage actions', () => {
    const { s, a } = mission();
    a.actions = [{ id: 'a1', target: 'gate', input: 'Open', param: '', delay: 2 }];
    expect(studioMission(s).stages.find((x) => x.id === 's_' + a.id)!.actions.some((x) => x.target === 'gate' && x.input === 'Open')).toBe(true);
  });
});

describe('flowchart edits stay with the mission', () => {
  it('a changed stage field, a stage of its own and a removed stage survive a rebuild', () => {
    const { s, a, b } = mission();
    const g = studioMission(s);
    g.stages.find((x) => x.id === 's_' + a.id)!.title = 'Renamed in the flowchart';
    g.stages.push({ id: newId('s'), title: 'Twist', x: 10, y: 10, messages: [], objectives: [], actions: [], transitions: [{ id: 't', condition: { kind: 'survive', seconds: 10 }, to: 'victory', completes: true }] });
    g.stages = g.stages.filter((x) => x.id !== 's_' + b.id);
    reconcileFlow(s, g);
    expect(s.flow?.removed).toContain('s_' + b.id);
    const again = studioMission(cloneStudio(s));
    expect(again.stages.find((x) => x.id === 's_' + a.id)!.title).toBe('Renamed in the flowchart');
    expect(again.stages.some((x) => x.title === 'Twist')).toBe(true);
    expect(again.stages.some((x) => x.id === 's_' + b.id)).toBe(false);
    // (Nothing leads to the stage that is gone.)
    expect(again.stages.every((x) => x.transitions.every((t) => t.to !== 's_' + b.id))).toBe(true);
  });

  it('an untouched mission records no edits, and a change in the sheet still reaches unedited stages', () => {
    const { s, a } = mission();
    reconcileFlow(s, studioMission(s));
    expect(s.flow).toBeUndefined();
    a.name = 'Moved';
    expect(deriveMission(s).stages.find((x) => x.id === 's_' + a.id)!.title).toBe('Moved');
  });
});

describe('a blank mission', () => {
  it('is only a Start and still gives a graph', () => {
    const s = emptyStudio();
    addPlace(s, 'start', [0, 0]);
    expect(studioMission(s).stages.length).toBeGreaterThan(0);
  });
});
