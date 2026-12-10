import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { VmfDocument } from '../src/vmf/map.ts';
import { validateConnections } from '../src/vmf/io.ts';
import { entity } from '../src/gen/layout.ts';
import { buildMissionInto } from '../src/lw/missionBuild.ts';
import { checkMission } from '../src/lw/missionCheck.ts';
import { SCENE_TEMPLATES, buildTemplate, inputFor, missingSlots } from '../src/lw/sceneTemplates.ts';
import type { MissionGraph } from '../src/lw/mission.ts';

const tpl = (id: string) => SCENE_TEMPLATES.find((t) => t.id === id)!;
const kinds = (id: string, v: Record<string, string> = {}) => buildTemplate(tpl(id), v).map((b) => `${b.together ? '&' : ''}${b.kind}`);

describe('scene templates', () => {
  it('the briefing puts the message alongside the shot, and is just a message without one', () => {
    expect(kinds('briefing', { shot: 'shot_a' })).toEqual(['shot', '&message']);
    expect(kinds('briefing')).toEqual(['message']);
    const b = buildTemplate(tpl('briefing'), { shot: 'shot_a', text: 'Go.', hint: 'Quietly' });
    expect(b[1]).toMatchObject({ speaker: 'Commander', text: 'Go.', hint: 'Quietly' });
  });

  it('reinforcements: a call, the flyby watched by a camera, then the wave', () => {
    expect(kinds('reinforcements', { flyby: 'drop_flyby', shot: 'shot_b', wave: 'allies' })).toEqual(['message', 'fire', '&shot', 'fire']);
    const b = buildTemplate(tpl('reinforcements'), { flyby: 'drop_flyby', wave: 'allies' });
    expect(b.map((x) => x.kind)).toEqual(['message', 'fire', 'wait', 'fire']);
    expect(b[1]).toMatchObject({ target: 'drop_flyby', input: 'StartForward' });
    expect(b[3]).toMatchObject({ target: 'allies', input: 'Enable' });
    expect(b[0]).toMatchObject({ speaker: 'Dispatch', seconds: 3 });
  });

  it('the gate opens while the camera watches, then a line', () => {
    expect(kinds('gate', { shot: 'shot_a', door: 'gate1' })).toEqual(['shot', '&fire', 'message']);
    expect(buildTemplate(tpl('gate'), { door: 'gate1' })[0]).toMatchObject({ kind: 'fire', target: 'gate1', input: 'Open' });
    expect(missingSlots(tpl('gate'), {}).map((s) => s.id)).toEqual(['door']);
  });

  it('the ambush takes a sound file or an ambient_generic and one or two waves', () => {
    const file = buildTemplate(tpl('ambush'), { sound: 'vo/alarm.wav', wave: 'w1', wave2: 'w2' });
    expect(file.map((b) => `${b.together ? '&' : ''}${b.kind}`)).toEqual(['message', '&sound', 'fire', '&fire']);
    expect(file[1]).toMatchObject({ sound: 'vo/alarm.wav' });
    expect(buildTemplate(tpl('ambush'), { sound: '@alarm' })[1]).toMatchObject({ target: 'alarm' });
    expect(buildTemplate(tpl('ambush'), { sound: 'alarm' })[1]).toMatchObject({ target: 'alarm' });
  });

  it('the radio exchange is a script, and the ending chains atmosphere, shot and line', () => {
    expect(buildTemplate(tpl('radio'), { script: 'A: One.\nB: Two.' }).map((b) => b.speaker)).toEqual(['A', 'B']);
    expect(kinds('ending', { atmosphere: 'dusk', shot: 'shot_z' })).toEqual(['fire', '&shot', 'message']);
    expect(kinds('ending')).toEqual(['message']);
  });

  it('inputs follow the kind of thing', () => {
    expect(inputFor('flyby', 'x_flyby')).toBe('StartForward');
    expect(inputFor('flyby', 'x_flyby_go')).toBe('Trigger');
    expect(inputFor('wave', 'w')).toBe('Enable');
    expect(inputFor('door', 'd')).toBe('Open');
  });

  it('every template builds into a scene the mission build and checker accept', () => {
    const doc = VmfDocument.empty();
    const add = (cls: string, keys: Record<string, string>) => doc.addEntity(entity(doc, cls, new Vector3(), keys));
    add('point_viewcontrol', { targetname: 'shot_a', wait: '6' });
    add('func_tracktrain', { targetname: 'drop_flyby' });
    add('unit_maker', { targetname: 'allies' });
    add('func_door', { targetname: 'gate1' });
    add('ambient_generic', { targetname: 'alarm', message: 'ambient/alarms/alarm1.wav' });
    add('logic_relay', { targetname: 'dusk' });
    const values: Record<string, Record<string, string>> = {
      briefing: { shot: 'shot_a' }, reinforcements: { flyby: 'drop_flyby', shot: 'shot_a', wave: 'allies' }, gate: { shot: 'shot_a', door: 'gate1' },
      ambush: { sound: 'alarm', wave: 'allies' }, radio: {}, ending: { atmosphere: 'dusk', shot: 'shot_a' },
    };
    const scenes = SCENE_TEMPLATES.map((t) => ({ id: t.id, name: t.label, beats: buildTemplate(t, values[t.id]) }));
    const g: MissionGraph = {
      version: 1, start: 's', scenes,
      stages: [{ id: 's', title: 'S', x: 0, y: 0, messages: [], objectives: [], actions: [], transitions: [{ id: 't', condition: { kind: 'survive', seconds: 9 }, to: 'victory', completes: true }] }],
    };
    const r = buildMissionInto(doc, g, new Vector3());
    expect(validateConnections(doc).filter((p) => p.severity === 'error')).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(checkMission(g, doc).filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('gate template start delay', () => {
  it('opens the door into the shot, and not at all delayed without a shot', () => {
    const b = buildTemplate(tpl('gate'), { shot: 'shot_a', door: 'gate1' });
    expect(b[1]).toMatchObject({ kind: 'fire', together: true, delay: 2 });
    expect(buildTemplate(tpl('gate'), { shot: 'shot_a', door: 'gate1', delay: '4' })[1].delay).toBe(4);
    expect(buildTemplate(tpl('gate'), { door: 'gate1' })[0].delay).toBeUndefined();
  });
});
