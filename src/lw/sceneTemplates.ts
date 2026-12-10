import { newId, type SceneBeat } from './mission.ts';
import { parseScript } from './dialogue.ts';

/**
 * Starting points for scenes: each template is a short list of beats with a few blanks (a camera shot, a flyby, a wave, a
 * door, some lines of text) that the author fills from what the map has. The result is an ordinary scene to edit further.
 */

/** What a blank takes: the picker offers the matching things in the map. */
export type SlotKind = 'shot' | 'flyby' | 'route' | 'wave' | 'door' | 'atmosphere' | 'sound' | 'text' | 'script';

export interface TemplateSlot {
  id: string;
  label: string;
  kind: SlotKind;
  /** Left empty, the beats that use it are left out. */
  optional?: boolean;
  /** Pre-filled text. */
  value?: string;
  hint?: string;
}

export interface SceneTemplate {
  id: string;
  label: string;
  icon: string;
  hint: string;
  slots: TemplateSlot[];
  /** The beats, from the slot values (entity names or text). */
  build(v: Record<string, string>): SceneBeat[];
}

/** The input a thing in each kind of slot is sent: a flyby train starts, a wave enables, a door opens. */
export function inputFor(kind: SlotKind, name: string): string {
  switch (kind) {
    case 'flyby': return /_go$/i.test(name) ? 'Trigger' : 'StartForward';
    case 'wave': return 'Enable';
    case 'door': return 'Open';
    default: return 'Trigger';
  }
}

const has = (v: Record<string, string>, k: string) => !!v[k]?.trim();
const beat = (b: Omit<SceneBeat, 'id'>): SceneBeat => ({ id: newId('b'), ...b });
const message = (v: Record<string, string>, text: string, extra: Partial<SceneBeat> = {}) =>
  beat({ kind: 'message', speaker: v.speaker?.trim() || 'Commander', text: text.trim(), ...(v.hint?.trim() ? { hint: v.hint.trim() } : {}), ...extra });
const fire = (kind: SlotKind, name: string, extra: Partial<SceneBeat> = {}) => beat({ kind: 'fire', target: name.trim(), input: inputFor(kind, name.trim()), ...extra });
const shot = (name: string, extra: Partial<SceneBeat> = {}) => beat({ kind: 'shot', target: name.trim(), ...extra });
/** Marks every beat but the first of the list as together with the one before it (the first one stays a start). */
const together = (b: SceneBeat): SceneBeat => ({ ...b, together: true });
/** Puts a beat after the others, together with the last one when `with` is set; the very first beat is never together. */
function push(list: SceneBeat[], b: SceneBeat, withPrevious = false): void {
  list.push(withPrevious && list.length ? together(b) : b);
}

export const SCENE_TEMPLATES: SceneTemplate[] = [
  {
    id: 'briefing', label: 'Briefing', icon: '📋', hint: 'A camera shot over the objective while the commander talks; the scene waits for Continue',
    slots: [
      { id: 'shot', label: 'Camera shot over the objective', kind: 'shot', optional: true },
      { id: 'speaker', label: 'Speaker', kind: 'text', value: 'Commander' },
      { id: 'text', label: 'What is said', kind: 'text', value: 'Command has marked the objective ahead. Move out when you are ready.' },
      { id: 'hint', label: 'Hint line', kind: 'text', optional: true },
    ],
    build(v) {
      const out: SceneBeat[] = [];
      if (has(v, 'shot')) push(out, shot(v.shot));
      push(out, message(v, v.text ?? ''), has(v, 'shot'));
      return out;
    },
  },
  {
    id: 'reinforcements', label: 'Reinforcements arrive', icon: '🚁', hint: 'A radio call, a flyby watched by a camera, then the friendly wave is enabled',
    slots: [
      { id: 'speaker', label: 'Speaker', kind: 'text', value: 'Dispatch' },
      { id: 'text', label: 'What is said', kind: 'text', value: 'Reinforcements are inbound. Hold on.' },
      { id: 'flyby', label: 'Flyby', kind: 'flyby', optional: true, hint: 'A func_tracktrain named …_flyby, made in the Cinema tool' },
      { id: 'shot', label: 'Camera shot of the arrival', kind: 'shot', optional: true },
      { id: 'wave', label: 'Wave to enable on arrival', kind: 'wave', optional: true, hint: 'A unit_maker that starts disabled' },
    ],
    build(v) {
      const out: SceneBeat[] = [message(v, v.text ?? '', { seconds: 3 })];
      if (has(v, 'flyby')) push(out, fire('flyby', v.flyby));
      if (has(v, 'shot')) push(out, shot(v.shot), has(v, 'flyby'));
      else if (has(v, 'flyby')) out.push(beat({ kind: 'wait', seconds: 4 }));
      if (has(v, 'wave')) push(out, fire('wave', v.wave));
      return out;
    },
  },
  {
    id: 'gate', label: 'Gate opens on camera', icon: '🚪', hint: 'The camera looks at a gate as it opens, then a line of text',
    slots: [
      { id: 'shot', label: 'Camera shot of the gate', kind: 'shot', optional: true },
      { id: 'door', label: 'Door or gate', kind: 'door', hint: 'A func_door, prop_door or func_movelinear with a name' },
      { id: 'delay', label: 'Door opens after (seconds)', kind: 'text', value: '2', hint: 'Into the shot, so the camera is already on the gate' },
      { id: 'speaker', label: 'Speaker', kind: 'text', value: 'Commander' },
      { id: 'text', label: 'What is said', kind: 'text', value: 'The way is open.', optional: true },
    ],
    build(v) {
      const out: SceneBeat[] = [];
      if (has(v, 'shot')) push(out, shot(v.shot));
      if (has(v, 'door')) push(out, fire('door', v.door, has(v, 'shot') && Number(v.delay) > 0 ? { delay: Number(v.delay) } : {}), has(v, 'shot'));
      if (has(v, 'text')) out.push(message(v, v.text ?? '', { seconds: 3 }));
      return out;
    },
  },
  {
    id: 'ambush', label: 'Ambush', icon: '⚠', hint: 'A shout, an alarm and the enemy waves switched on',
    slots: [
      { id: 'speaker', label: 'Speaker', kind: 'text', value: 'Commander' },
      { id: 'text', label: 'What is said', kind: 'text', value: 'Contact! They are coming from every side!' },
      { id: 'sound', label: 'Alarm or sting', kind: 'sound', optional: true, hint: 'A sound file (vo/alarm.wav) or the name of an ambient_generic' },
      { id: 'wave', label: 'First wave', kind: 'wave', optional: true },
      { id: 'wave2', label: 'Second wave', kind: 'wave', optional: true },
    ],
    build(v) {
      const out: SceneBeat[] = [message(v, v.text ?? '', { seconds: 2 })];
      if (has(v, 'sound')) {
        const s = v.sound.trim();
        push(out, /\.(wav|mp3)$/i.test(s) ? beat({ kind: 'sound', sound: s, seconds: 3 }) : beat({ kind: 'sound', target: s.replace(/^@/, ''), seconds: 3 }), true);
      }
      if (has(v, 'wave')) out.push(fire('wave', v.wave));
      if (has(v, 'wave2')) push(out, fire('wave', v.wave2), has(v, 'wave'));
      return out;
    },
  },
  {
    id: 'radio', label: 'Radio exchange', icon: '📻', hint: 'A short back and forth, written as a script',
    slots: [{ id: 'script', label: 'Dialogue', kind: 'script', value: 'Commander: Radio check, one two.\nTeo: Loud and clear. You are three clicks out.\nCommander: Copy. Moving in.' }],
    build: (v) => parseScript(v.script ?? '').beats,
  },
  {
    id: 'ending', label: 'Ending', icon: '🏁', hint: 'A change of atmosphere, a last shot and the closing line; fire it from the last stage',
    slots: [
      { id: 'atmosphere', label: 'Atmosphere change', kind: 'atmosphere', optional: true },
      { id: 'shot', label: 'Last camera shot', kind: 'shot', optional: true },
      { id: 'speaker', label: 'Speaker', kind: 'text', value: 'Commander' },
      { id: 'text', label: 'Closing line', kind: 'text', value: 'We made it. For now.' },
      { id: 'hint', label: 'Hint line', kind: 'text', optional: true },
    ],
    build(v) {
      const out: SceneBeat[] = [];
      if (has(v, 'atmosphere')) push(out, fire('atmosphere', v.atmosphere));
      if (has(v, 'shot')) push(out, shot(v.shot), has(v, 'atmosphere'));
      push(out, message(v, v.text ?? ''));
      return out;
    },
  },
];

/** Beats for a template: the slot values given, the defaults for the rest. */
export function buildTemplate(t: SceneTemplate, values: Record<string, string>): SceneBeat[] {
  const v: Record<string, string> = {};
  for (const s of t.slots) v[s.id] = values[s.id] ?? s.value ?? '';
  return t.build(v);
}

/** Required slots (not optional, with no value and no default) that are still empty. */
export function missingSlots(t: SceneTemplate, values: Record<string, string>): TemplateSlot[] {
  return t.slots.filter((s) => !s.optional && !(values[s.id] ?? s.value ?? '').trim());
}
