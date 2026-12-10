import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { VmfDocument, type MapEntity } from '../src/vmf/map.ts';
import { getConnections, validateConnections } from '../src/vmf/io.ts';
import { entity } from '../src/gen/layout.ts';
import { buildMissionInto } from '../src/lw/missionBuild.ts';
import { checkMission } from '../src/lw/missionCheck.ts';
import { parseMission, sceneLength, type MissionGraph, type Scene } from '../src/lw/mission.ts';

function map(): VmfDocument {
  const doc = VmfDocument.empty();
  const add = (cls: string, keys: Record<string, string>) => doc.addEntity(entity(doc, cls, new Vector3(), keys));
  add('point_viewcontrol', { targetname: 'shot_a', wait: '6' });
  add('point_viewcontrol', { targetname: 'shot_b', wait: '4' });
  add('logic_relay', { targetname: 'convoy_go' });
  add('func_door', { targetname: 'gate1' });
  add('info_player_start', {});
  return doc;
}

const scene: Scene = {
  id: 'briefing', name: 'Briefing', beats: [
    { id: 'b0', kind: 'shot', target: 'shot_a', seconds: 1 },
    { id: 'b1', kind: 'message', text: 'Welcome to the border.', speaker: 'Commander' },
    { id: 'b2', kind: 'fire', target: 'convoy_go', input: 'Trigger' },
    { id: 'b3', kind: 'sound', sound: 'vo/radio.wav', seconds: 5, together: true },
    { id: 'b4', kind: 'wait', seconds: 2 },
    { id: 'b5', kind: 'fire', target: 'gate1', input: 'Open' },
  ],
};
const graph = (scenes: Scene[] = [scene], actions: MissionGraph['stages'][0]['actions'] = [{ id: 'a1', target: 'mf_scene_briefing', input: 'Trigger', param: '', delay: 1 }]): MissionGraph => ({
  version: 1, start: 's', scenes,
  stages: [{ id: 's', title: 'Start', x: 0, y: 0, messages: [], objectives: [], actions, transitions: [{ id: 't', condition: { kind: 'survive', seconds: 30 }, to: 'victory', completes: true }] }],
});
const named = (doc: VmfDocument, n: string) => doc.entities.find((e) => e.get('targetname') === n)!;
const outs = (e: MapEntity) => getConnections(e).map((c) => `${c.output}>${c.target}.${c.input}${c.param ? `(${c.param})` : ''}@${c.delay}`);

describe('scenes', () => {
  it('chain beats: a shot waits for its own length, a message for Continue, together starts alongside', () => {
    const doc = map();
    const r = buildMissionInto(doc, graph(), new Vector3());
    expect(validateConnections(doc).filter((p) => p.severity === 'error')).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(outs(named(doc, 'mf_scene_briefing'))).toEqual(['OnTrigger>mf_scene_briefing_b0.Trigger@0']);
    // the shot is enabled, and the message follows once its 6 s plus 1 s pause are over
    expect(outs(named(doc, 'mf_scene_briefing_b0')).sort()).toEqual(['OnTrigger>mf_scene_briefing_b1.Trigger@7', 'OnTrigger>shot_a.Enable@0'].sort());
    // the message shows its box, and Continue starts the next beat
    expect(outs(named(doc, 'mf_scene_briefing_b1'))).toEqual(['OnTrigger>mf_scene_briefing_m1_0.Display@0.2']);
    expect(outs(named(doc, 'mf_scene_briefing_m1_0'))).toEqual(['OnPressContinue>mf_scene_briefing_b2.Trigger@0.3']);
    expect(named(doc, 'mf_scene_briefing_m1_0').get('Text')).toContain('Commander');
    // the unit route fires; the sound (together) is started at the same moment as its predecessor
    expect(outs(named(doc, 'mf_scene_briefing_b2'))).toEqual(expect.arrayContaining(['OnTrigger>convoy_go.Trigger@0', 'OnTrigger>mf_scene_briefing_b3.Trigger@0', 'OnTrigger>mf_scene_briefing_g2.Add(1)@0']));
    // the sound plays from an ambient_generic made for it; the wait follows the sound's length
    const snd = named(doc, 'mf_scene_briefing_snd3');
    expect(snd.classname).toBe('ambient_generic');
    expect(snd.get('message')).toBe('vo/radio.wav');
    expect(snd.get('spawnflags')).toBe('49');
    // the group of the route and the sound is over when both are: each adds one to a counter, which starts the wait
    expect(outs(named(doc, 'mf_scene_briefing_b3'))).toEqual(expect.arrayContaining(['OnTrigger>mf_scene_briefing_snd3.PlaySound@0', 'OnTrigger>mf_scene_briefing_g2.Add(1)@5']));
    const counter = named(doc, 'mf_scene_briefing_g2');
    expect(counter.classname).toBe('math_counter');
    expect(counter.get('max')).toBe('2');
    expect(outs(counter)).toEqual(['OnHitMax>mf_scene_briefing_b4.Trigger@0']);
    expect(outs(named(doc, 'mf_scene_briefing_b4'))).toEqual(['OnTrigger>mf_scene_briefing_b5.Trigger@2']);
    expect(outs(named(doc, 'mf_scene_briefing_b5'))).toEqual(['OnTrigger>gate1.Open@0']);
    // the stage plays the scene
    expect(outs(named(doc, 'mf_s_enter'))).toContain('OnTrigger>mf_scene_briefing.Trigger@1');
  });

  it('a message can close itself, and a long one splits into boxes', () => {
    const doc = map();
    const long = 'word '.repeat(80);
    buildMissionInto(doc, graph([{ id: 'x', name: 'X', beats: [{ id: 'm', kind: 'message', text: long, seconds: 3 }, { id: 'w', kind: 'wait', seconds: 1 }] }], []), new Vector3());
    const boxes = doc.entities.filter((e) => e.classname === 'wars_messagebox');
    expect(boxes.length).toBeGreaterThan(1);
    const b0 = outs(named(doc, 'mf_scene_x_b0'));
    expect(b0).toContain('OnTrigger>mf_scene_x_m0_0.Display@0.2');
    expect(b0).toContain('OnTrigger>mf_scene_x_m0_0.Close@3.2');
    expect(b0).toContain(`OnTrigger>mf_scene_x_b1.Trigger@${Math.round((0.4 + boxes.length * 3) * 100) / 100}`);
  });

  it('rebuilding replaces the scene entities, and missing things are reported', () => {
    const doc = map();
    buildMissionInto(doc, graph(), new Vector3());
    const count = doc.entities.length;
    buildMissionInto(doc, graph(), new Vector3());
    expect(doc.entities.length).toBe(count);
    const bad = buildMissionInto(map(), graph([{ id: 'y', name: 'Y', beats: [{ id: 'a', kind: 'shot', target: 'nope' }, { id: 'b', kind: 'fire', target: 'ghost', input: 'Open' }] }], []), new Vector3());
    expect(bad.warnings.length).toBe(2);
  });

  it('the checker knows scene entries and flags missing shots, sounds and targets', () => {
    expect(checkMission(graph(), map()).filter((i) => i.severity === 'error')).toEqual([]);
    const issues = checkMission(graph([{ id: 'y', name: 'Y', beats: [{ id: 'a', kind: 'shot', target: 'nope' }, { id: 'b', kind: 'fire', target: 'ghost' }, { id: 'c', kind: 'sound' }] }], []), map());
    expect(issues.filter((i) => i.severity === 'error')).toHaveLength(3);
    // an action that plays a scene that does not exist is still an error
    expect(checkMission(graph([], [{ id: 'a1', target: 'mf_scene_gone', input: 'Trigger', param: '', delay: 0 }]), map()).some((i) => i.severity === 'error')).toBe(true);
  });

  it('length adds timed beats, runs together beats alongside and counts Continue waits', () => {
    expect(sceneLength(scene, (t) => (t === 'shot_a' ? 6 : 4))).toEqual({ seconds: 14, waits: 1 });
  });

  it('scenes are saved with the flowchart', () => {
    const back = parseMission(JSON.stringify(graph()))!;
    expect(back.scenes?.[0].beats).toHaveLength(6);
    expect(parseMission(JSON.stringify({ ...graph(), scenes: [] }))!.scenes).toBeUndefined();
  });
});

describe('start delays', () => {
  it('are added to the output that starts the beat, whatever starts it', () => {
    const doc = map();
    buildMissionInto(doc, graph([{
      id: 'd', name: 'D', beats: [
        { id: 'a', kind: 'wait', seconds: 1, delay: 5 },
        { id: 'b', kind: 'shot', target: 'shot_a' },
        { id: 'c', kind: 'fire', target: 'gate1', input: 'Open', together: true, delay: 2 },
        { id: 'e', kind: 'fire', target: 'convoy_go', delay: 3 },
      ],
    }], []), new Vector3());
    // the scene entry starts the first beat after its own delay
    expect(outs(named(doc, 'mf_scene_d'))).toEqual(['OnTrigger>mf_scene_d_b0.Trigger@5']);
    // the first beat's wait leads on to the shot
    expect(outs(named(doc, 'mf_scene_d_b0'))).toEqual(['OnTrigger>mf_scene_d_b1.Trigger@1']);
    // the together beat is started by the shot's relay, 2 s late
    expect(outs(named(doc, 'mf_scene_d_b1'))).toEqual(expect.arrayContaining(['OnTrigger>mf_scene_d_b2.Trigger@2', 'OnTrigger>mf_scene_d_g1.Add(1)@6']));
    // the group's counter starts the last beat with its own 3 s delay
    expect(outs(named(doc, 'mf_scene_d_g1'))).toEqual(['OnHitMax>mf_scene_d_b3.Trigger@3']);
    // the delayed together beat counts itself in when it is done
    expect(outs(named(doc, 'mf_scene_d_b2'))).toEqual(expect.arrayContaining(['OnTrigger>gate1.Open@0', 'OnTrigger>mf_scene_d_g1.Add(1)@0']));
  });
  it('the scene length includes them', () => {
    expect(sceneLength({ id: 'x', name: 'X', beats: [{ id: '1', kind: 'wait', seconds: 1, delay: 5 }, { id: '2', kind: 'fire', target: 'g', delay: 3 }] }, () => 5)).toEqual({ seconds: 9, waits: 0 });
  });
});
