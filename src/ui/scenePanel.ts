import type { Editor } from '../editor.ts';
import { atmosphereOf, cameraShots } from '../lw/cinematics.ts';
import { addShotFromView, atmosphereRelays } from '../lw/cinematicsAction.ts';
import { SCENE_TEMPLATES, buildTemplate, missingSlots, type SlotKind } from '../lw/sceneTemplates.ts';
import { BEATS, SPEAKERS, emptyMission, newId, sceneEntity, sceneLength, sceneSlug, type BeatKind, type Scene, type SceneBeat } from '../lw/mission.ts';
import { buildMission, missionChanged } from '../lw/missionAction.ts';
import { beatsToScript, parseScript } from '../lw/dialogue.ts';
import { audio } from '../audio/engine.ts';
import { soundPath } from '../audio/localSounds.ts';
import { playScene, scenePreviewPlaying, stopScenePreview } from '../render/scenePreview.ts';
import { h, toast } from './dom.ts';

/** Which scene is open for editing, kept across redraws; and whether its script box is open, with what is typed in it. */
let openScene = '';
let script: { scene: string; text: string; warnings: string[] } | null = null;
/** The template being filled in, and what has been entered so far. */
let tpl: { id: string; values: Record<string, string> } | null = null;

/** The things in the map a template blank of this kind can point at. */
function candidates(editor: Editor, kind: SlotKind): string[] {
  const named = (f: (cls: string, name: string, e: { get(k: string): string | undefined }) => boolean) =>
    [...new Set(editor.doc.entities.filter((e) => e.get('targetname') && f(e.classname, e.get('targetname')!, e)).map((e) => e.get('targetname')!))].sort();
  switch (kind) {
    case 'shot': return cameraShots(editor.doc).map((s) => s.camera.get('targetname') ?? '').filter(Boolean);
    case 'flyby': return named((c, n) => (c === 'func_tracktrain' && /_flyby$/.test(n)) || (c === 'logic_relay' && /_flyby_go$/.test(n)));
    case 'route': return named((c, n, e) => c === 'logic_relay' && /_go$/.test(n) && !/_flyby_go$/.test(n) && !!e.get('she_cine'));
    case 'wave': return named((c) => c === 'unit_maker');
    case 'door': return named((c) => /^(func_door|prop_door|func_movelinear)/.test(c));
    case 'atmosphere': return atmosphereRelays(editor).map((r) => r.get('targetname') ?? '').filter(Boolean);
    case 'sound': return named((c) => c === 'ambient_generic');
    default: return [];
  }
}

/** Things the Cinema panel builds that a scene can fire: a unit route, a flyby, particles, a screen, an atmosphere preset. */
export function firePresets(editor: Editor): { label: string; target: string; input: string }[] {
  const out: { label: string; target: string; input: string }[] = [];
  for (const e of editor.doc.entities) {
    const name = e.get('targetname');
    if (!name) continue;
    if (e.classname === 'logic_relay' && /_go$/.test(name) && e.get('she_cine')) out.push({ label: `Send a unit: ${name.replace(/_go$/, '')}`, target: name, input: 'Trigger' });
    else if (e.classname === 'func_tracktrain' && /_flyby$/.test(name)) out.push({ label: `Start flyby: ${name.replace(/_flyby$/, '')}`, target: name, input: 'StartForward' });
    else if (e.classname === 'info_particle_system') out.push({ label: `Start particles: ${name}`, target: name, input: 'Start' });
    else if (e.classname === 'func_brush' && /_static$/.test(name) && e.get('she_cine')?.startsWith('screen')) out.push({ label: `Screen to static: ${name.replace(/_static$/, '')}`, target: name, input: 'Enable' });
  }
  for (const r of atmosphereRelays(editor)) { const p = atmosphereOf(r); if (p) out.push({ label: `Atmosphere: ${p.label}`, target: r.get('targetname')!, input: 'Trigger' }); }
  return out;
}

const text = (value: string, placeholder: string, set: (v: string) => void, width = '100%', list?: string) => {
  const i = h('input', { type: 'text', value, placeholder, style: { width, minWidth: '0' }, list }) as HTMLInputElement;
  i.addEventListener('change', () => set(i.value));
  return i;
};
const number = (value: number, set: (v: number) => void, width = '56px') => {
  const i = h('input', { type: 'number', value: String(value), min: '0', step: '0.5', style: { width } }) as HTMLInputElement;
  i.addEventListener('change', () => set(Math.max(0, parseFloat(i.value) || 0)));
  return i;
};
const line = (...kids: (Node | null)[]) => h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center', margin: '3px 0', flexWrap: 'wrap' } }, ...kids);
const small = (t: string) => h('span', { style: { fontSize: '11px', opacity: '0.7' } }, t);

/**
 * The scene sequencer: scenes are lists of beats (camera shots, messages, sounds, waits, inputs) saved with the mission
 * flowchart and built with it as `mf_scene_<id>`; fire Trigger on that from a stage action or an area event.
 */
export function sceneSection(editor: Editor): HTMLElement {
  const root = h('div.section');
  const scenes = () => editor.mission?.scenes ?? [];
  const redraw = () => root.replaceChildren(...draw());
  const changed = () => { missionChanged(editor); };

  const shotLength = (target: string) => {
    const cam = cameraShots(editor.doc).find((s) => s.camera.get('targetname')?.toLowerCase() === target.trim().toLowerCase());
    return cam?.duration ?? 5;
  };

  const newBeat = (kind: BeatKind, preset?: { target: string; input: string }): SceneBeat => {
    const shots = cameraShots(editor.doc);
    return {
      id: newId('b'), kind,
      ...(kind === 'shot' ? { target: shots[0]?.camera.get('targetname') ?? '' } : {}),
      ...(kind === 'message' ? { text: '', speaker: 'Commander' } : {}),
      ...(kind === 'sound' ? { sound: '', seconds: 4 } : {}),
      ...(kind === 'wait' ? { seconds: 2 } : {}),
      ...(kind === 'fire' ? { target: preset?.target ?? '', input: preset?.input ?? 'Trigger' } : {}),
    };
  };

  /** The template picker: choose one, fill its blanks from what the map has, and make a scene (or add the beats to the open one). */
  const templateBox = (open: Scene | undefined): HTMLElement => {
    const t = SCENE_TEMPLATES.find((x) => x.id === tpl?.id);
    const kids: (Node | null)[] = [
      h('div.seg', {}, ...SCENE_TEMPLATES.map((x) => h((tpl?.id === x.id ? 'button.active' : 'button') as 'button', { title: x.hint, onclick: () => { tpl = { id: x.id, values: tpl?.id === x.id ? tpl.values : {} }; redraw(); } }, `${x.icon} ${x.label}`))),
    ];
    if (t) {
      kids.push(h('p.hint', {}, t.hint));
      for (const s of t.slots) {
        const cur = tpl!.values[s.id] ?? s.value ?? '';
        const set = (v: string) => { tpl!.values[s.id] = v; };
        let control: HTMLElement;
        if (s.kind === 'script') {
          const ta = h('textarea', { rows: 5, spellcheck: false, style: { width: '100%', font: '12px/1.4 monospace', boxSizing: 'border-box' } }) as HTMLTextAreaElement;
          ta.value = cur;
          ta.addEventListener('input', () => set(ta.value));
          control = ta;
        } else {
          const listId = `tpl-${s.kind}-${s.id}`;
          const i = h('input', { type: 'text', value: cur, placeholder: s.optional ? '(none)' : '', style: { width: '100%', minWidth: '0' }, list: s.kind === 'text' ? undefined : listId }) as HTMLInputElement;
          i.addEventListener('input', () => set(i.value));
          control = h('div', { style: { display: 'flex', gap: '4px' } }, i,
            s.kind === 'text' ? null : h('datalist', { id: listId }, ...candidates(editor, s.kind).map((n) => h('option', { value: n }))),
            s.kind === 'shot' ? h('button', { title: 'Make a camera shot from the current view and use it', onclick: () => { const cam = addShotFromView(editor, 6); set(cam.get('targetname') ?? ''); redraw(); } }, 'New from view') : null);
        }
        kids.push(h('div', { style: { margin: '4px 0' } }, h('label', { style: { display: 'block', fontSize: '11px', opacity: '0.7' } }, `${s.label}${s.optional ? ' (optional)' : ''}`), control,
          s.hint ? h('div', { style: { fontSize: '10px', opacity: '0.55' } }, s.hint) : null));
      }
      const make = (into: Scene | null) => {
        const miss = missingSlots(t, tpl!.values);
        if (miss.length) return toast(editor.container, `Fill in: ${miss.map((m) => m.label).join(', ')}`);
        const beats = buildTemplate(t, tpl!.values);
        if (!beats.length) return toast(editor.container, 'Nothing to add: fill in at least one blank');
        const g = (editor.mission ??= emptyMission());
        const list = (g.scenes ??= []);
        if (into) into.beats.push(...beats.map((b, n) => (n === 0 && into.beats.length === 0 ? { ...b, together: undefined } : b)));
        else {
          let name = t.label, k = 2;
          while (list.some((x) => x.name === name)) name = `${t.label} ${k++}`;
          let id = sceneSlug(name);
          while (list.some((x) => x.id === id)) id += '_';
          list.push({ id, name, beats });
          openScene = id;
        }
        tpl = null;
        changed(); redraw();
        toast(editor.container, `${into ? 'Added' : 'Made a scene with'} ${beats.length} beat${beats.length > 1 ? 's' : ''}: edit them below`);
      };
      kids.push(line(h('button.primary', { onclick: () => make(null) }, 'Create scene'), open ? h('button', { onclick: () => make(open) }, `Add to "${open.name}"`) : null, h('button', { onclick: () => { tpl = null; redraw(); } }, 'Close')));
    }
    return h('div', { style: { margin: '6px 0', padding: '6px', border: '1px solid #ffffff22', borderRadius: '4px' } }, ...kids);
  };

  /** Sets a sound beat's seconds from the length of its file (or its ambient_generic's file). */
  const useFileLength = async (b: SceneBeat) => {
    const path = b.sound?.trim() ? soundPath(b.sound) : soundPath(editor.doc.entities.find((e) => e.get('targetname')?.toLowerCase() === (b.target ?? '').trim().toLowerCase())?.get('message'));
    if (!path) return toast(editor.container, 'Give a sound file (wav or mp3) first');
    const buf = await audio.buffer(path);
    if (!buf) return toast(editor.container, `Couldn't read ${path} from the game files`);
    b.seconds = Math.ceil(buf.duration * 10) / 10;
    changed(); redraw();
    toast(editor.container, `${path.replace(/^sound\//, '')} is ${buf.duration.toFixed(1)} s`);
  };

  const beatRow = (sc: Scene, b: SceneBeat, n: number): HTMLElement => {
    const info = BEATS[b.kind];
    const names = [...new Set(editor.doc.entities.map((e) => e.get('targetname')).filter(Boolean))].sort() as string[];
    const listId = `scene-names-${b.id}`;
    const dl = h('datalist', { id: listId }, ...names.map((x) => h('option', { value: x })));
    const speakers = h('datalist', { id: 'scene-speakers' }, ...SPEAKERS.map((x) => h('option', { value: x })));
    const move = (d: number) => { const j = n + d; if (j < 0 || j >= sc.beats.length) return; [sc.beats[n], sc.beats[j]] = [sc.beats[j], sc.beats[n]]; changed(); redraw(); };
    const fields: (Node | null)[] = [];
    if (b.kind === 'shot') {
      const sel = h('select', {}, h('option', { value: '' }, 'choose a shot…'), ...cameraShots(editor.doc).map((s) => h('option', { value: s.camera.get('targetname') ?? '' }, `${s.camera.get('targetname')} (${s.duration}s)`))) as HTMLSelectElement;
      sel.value = b.target ?? '';
      sel.addEventListener('change', () => { b.target = sel.value; changed(); redraw(); });
      fields.push(line(sel, small('then pause'), number(b.seconds ?? 0, (v) => { b.seconds = v; changed(); redraw(); }), small('s')));
    } else if (b.kind === 'message') {
      fields.push(line(text(b.speaker ?? '', 'speaker', (v) => { b.speaker = v; changed(); }, '110px', 'scene-speakers'), speakers,
        small('closes itself after'), number(b.seconds ?? 0, (v) => { b.seconds = v; changed(); redraw(); }), small('s (0 = Continue)')),
      line(text(b.text ?? '', 'what is said', (v) => { b.text = v; changed(); })),
      line(text(b.hint ?? '', 'hint line (optional)', (v) => { b.hint = v; changed(); })));
    } else if (b.kind === 'sound') {
      fields.push(line(text(b.sound ?? '', 'sound file, e.g. vo/briefing.wav', (v) => { b.sound = v.trim(); changed(); })),
        line(small('or an ambient_generic'), text(b.target ?? '', 'targetname', (v) => { b.target = v.trim(); changed(); }, '120px', listId), dl,
          small('lasts'), number(b.seconds ?? 3, (v) => { b.seconds = v; changed(); redraw(); }), small('s'),
          h('button', { title: 'Read the length of the sound file and use it', onclick: () => void useFileLength(b) }, 'Use file length')));
    } else if (b.kind === 'wait') {
      fields.push(line(number(b.seconds ?? 1, (v) => { b.seconds = v; changed(); redraw(); }), small('seconds')));
    } else {
      fields.push(line(text(b.target ?? '', 'entity name', (v) => { b.target = v.trim(); changed(); }, '130px', listId), dl,
        text(b.input ?? '', 'input (Trigger)', (v) => { b.input = v.trim(); changed(); }, '100px'), text(b.param ?? '', 'value', (v) => { b.param = v; changed(); }, '70px')),
      line(small('then pause'), number(b.seconds ?? 0, (v) => { b.seconds = v; changed(); redraw(); }), small('s')));
    }
    const together = h('input', { type: 'checkbox', checked: !!b.together, disabled: n === 0 || undefined }) as HTMLInputElement;
    together.addEventListener('change', () => { b.together = together.checked; changed(); redraw(); });
    return h('div', { style: { borderTop: '1px solid #ffffff14', padding: '4px 0' } },
      line(h('b', {}, `${n + 1}. ${info.icon} ${info.label}`), h('span', { style: { flex: '1' } }),
        h('label', { title: 'Wait this long before this beat starts: after the previous beat ends, or after the group starts if it is together', style: { fontSize: '11px' } }, 'delay ', number(b.delay ?? 0, (v) => { b.delay = v || undefined; changed(); redraw(); }, '44px')),
        n > 0 ? h('label', { title: 'Starts at the same time as the previous beat', style: { fontSize: '11px' } }, together, ' together') : null,
        h('button', { title: 'Up', onclick: () => move(-1) }, '↑'), h('button', { title: 'Down', onclick: () => move(1) }, '↓'),
        h('button', { title: 'Remove', onclick: () => { sc.beats.splice(n, 1); changed(); redraw(); } }, '×')),
      ...fields);
  };

  /** The scene as text: edit it, or paste a dialogue, then replace the beats or add to them. */
  const scriptBox = (sc: Scene): HTMLElement => {
    const area = h('textarea', { rows: 10, spellcheck: false, placeholder: 'Commander: Welcome to the border.\n(a hint line)\nTeo: Radio check.\n[shot shot_intro]\n[wait 2]', style: { width: '100%', font: '12px/1.4 monospace', boxSizing: 'border-box' } }) as HTMLTextAreaElement;
    area.value = script!.text;
    area.addEventListener('input', () => { script!.text = area.value; });
    const apply = (mode: 'replace' | 'append') => {
      const r = parseScript(area.value);
      if (!r.beats.length) { script!.warnings = r.warnings.length ? r.warnings : ['Nothing to add: write some lines first']; return redraw(); }
      sc.beats = mode === 'replace' ? r.beats : [...sc.beats, ...r.beats];
      script = { scene: sc.id, text: mode === 'replace' ? beatsToScript(sc.beats) : '', warnings: r.warnings };
      changed(); redraw();
      toast(editor.container, `${mode === 'replace' ? 'Replaced with' : 'Added'} ${r.beats.length} beat${r.beats.length > 1 ? 's' : ''}${r.warnings.length ? ` · ${r.warnings.length} line${r.warnings.length > 1 ? 's' : ''} skipped` : ''}`);
    };
    return h('div', { style: { margin: '6px 0' } },
      h('p.hint', {}, '"Speaker: text" makes a message; the line after a message in (brackets) is its hint; a line with no speaker continues the one above; {4} at the end closes it after 4 s. [shot name], [wait 2], [sound file.wav 5], [fire entity Input value]; start a line with & to run it together with the one before, and @2 before a line delays its start by 2 s. // comments.'),
      area,
      line(h('button.primary', { onclick: () => apply('replace') }, 'Replace beats'), h('button', { onclick: () => apply('append') }, 'Add to the end'),
        h('button', { onclick: () => { area.value = script!.text = beatsToScript(sc.beats); } }, 'Reload from scene'), h('button', { onclick: () => { script = null; redraw(); } }, 'Close')),
      ...script!.warnings.map((w) => h('div', { style: { color: '#ffb070', fontSize: '12px' } }, w)));
  };

  const draw = (): HTMLElement[] => {
    const sc = scenes().find((s) => s.id === openScene);
    const kids: HTMLElement[] = [
      h('h3', {}, '🎞 Scenes'),
      h('p.hint', {}, 'A scene plays camera shots, messages, sounds and inputs in order. Fire Trigger on its name from a stage action (Mission flow) or an area event.'),
    ];
    for (const s of scenes()) {
      const len = sceneLength(s, shotLength);
      kids.push(h('div.sound-row', {},
        h('span', { style: { fontWeight: s.id === openScene ? '700' : '400', cursor: 'pointer' }, onclick: () => { openScene = s.id === openScene ? '' : s.id; redraw(); } },
          s.name, ' ', h('span.muted', {}, `${s.beats.length} beats · ${Math.round(len.seconds)}s${len.waits ? ` + ${len.waits} Continue` : ''}`))));
    }
    kids.push(line(h('button', { title: 'Start from a template: briefing, reinforcements, gate, ambush, radio exchange, ending', onclick: () => { tpl = tpl ? null : { id: SCENE_TEMPLATES[0].id, values: {} }; redraw(); } }, '📋 From template…')));
    if (tpl) kids.push(templateBox(sc));
    kids.push(h('button', { onclick: () => {
      const g = (editor.mission ??= emptyMission());
      const list = (g.scenes ??= []);
      const name = `Scene ${list.length + 1}`;
      let id = sceneSlug(name);
      while (list.some((x) => x.id === id)) id += '_';
      list.push({ id, name, beats: [] });
      openScene = id;
      changed(); redraw();
    } }, '+ Scene'));
    if (sc) {
      const nameIn = text(sc.name, 'scene name', (v) => { sc.name = v.trim() || sc.name; changed(); redraw(); });
      const fire = h('select', {}, h('option', { value: '' }, '+ Fire…'), ...firePresets(editor).map((p, i) => h('option', { value: String(i) }, p.label)), h('option', { value: 'other' }, 'Other input…')) as HTMLSelectElement;
      const presets = firePresets(editor);
      fire.addEventListener('change', () => {
        if (!fire.value) return;
        sc.beats.push(newBeat('fire', fire.value === 'other' ? undefined : presets[Number(fire.value)]));
        changed(); redraw();
      });
      const add = (kind: BeatKind) => h('button', { title: BEATS[kind].hint, onclick: () => { sc.beats.push(newBeat(kind)); changed(); redraw(); } }, `+ ${BEATS[kind].icon} ${BEATS[kind].label.split(' ')[0]}`);
      kids.push(h('div', { style: { borderTop: '1px solid #ffffff22', marginTop: '8px', paddingTop: '6px' } },
        line(nameIn, h('button', { title: 'Delete this scene', onclick: () => { if (!confirm(`Delete "${sc.name}"?`)) return; editor.mission!.scenes = scenes().filter((x) => x !== sc); openScene = ''; changed(); redraw(); } }, '🗑')),
        h('p.hint', {}, 'Fire ', h('b', {}, `${sceneEntity(sc.id)} → Trigger`), '. Beats run in order; "together" starts one with the one before it, and the next beat waits for the whole group.'),
        ...sc.beats.map((b, n) => beatRow(sc, b, n)),
        line(add('shot'), add('message'), add('sound'), add('wait'), fire),
        line(h('button.primary', { disabled: !sc.beats.length || undefined, title: 'Play the scene in the viewport: camera moves, messages, sounds. Inputs are listed, not run.', onclick: () => {
          if (scenePreviewPlaying()) return stopScenePreview();
          playScene(editor, sc, { onEnd: redraw });
          redraw();
        } }, scenePreviewPlaying() ? '■ Stop preview' : '▶ Preview scene'),
        h('button', { title: 'Write or paste the scene as a script', onclick: () => { script = script?.scene === sc.id ? null : { scene: sc.id, text: beatsToScript(sc.beats), warnings: [] }; redraw(); } }, '📝 Script')),
        ...(script?.scene === sc.id ? [scriptBox(sc)] : []),
        line(h('button.primary', { onclick: () => { if (!editor.mission) return; const r = buildMission(editor, editor.mission); toast(editor.container, `Built ${r.entities} entities${r.warnings.length ? ` · ${r.warnings.length} warning${r.warnings.length > 1 ? 's' : ''}: ${r.warnings[0]}` : ''}`, 5000); } }, 'Build into map'),
          small('Compile & test builds it too')),
      ));
    }
    return kids;
  };
  redraw();
  return root;
}
