import { GAME_ABILITIES } from '../lw/gameAbilities.ts';
import { UNITS } from '../lw/units.ts';
import {
  EVENT_KINDS, FAILURE_KINDS, OBJECTIVE_KINDS, areaObjectives, areaSettings, objectiveText,
  type AreaEvent, type AreaGoal, type AreaObjective, type AreaTarget, type EventKind, type FailureKind, type MissionArea, type MissionOptions, type ObjectiveKind,
} from '../gen/missionLayout.ts';
import { h } from './dom.ts';

/** What the panel needs from the dialog it sits in. */
export interface AreaPanelCtx {
  opts: MissionOptions;
  areas: MissionArea[];
  index: number;
  name: string;
  /** Names of everything the map will contain (flags, guard groups, waves, targets): offered when picking a target. */
  names: string[];
  /** Draw the side panel again (a row was added or removed). */
  refresh(): void;
  /** Something changed that other views show (the plan preview, the targets on the plan). */
  changed(): void;
  /** The scenes of the open mission (from the Cinema panel), for the "play scene" event. */
  scenes?: { id: string; name: string }[];
  /** Open the area's stage in Mission flow, when the map has been generated. */
  openFlow?: () => void;
}

/** Sections the user has open, kept between redraws of the side panel. */
const open = new Set<string>(['objectives']);
let nextId = 1;
const uid = (p: string) => p + (nextId++).toString(36);

/** The shared pick lists, rebuilt when the panel is drawn so new target names show up. */
function lists(names: string[]) {
  let units = document.getElementById('mll-units');
  if (!units) {
    units = h('datalist', { id: 'mll-units' }, ...UNITS.map((u) => h('option', { value: u.id }, `${u.label} (${u.faction})`)));
    document.body.append(units);
  }
  let n = document.getElementById('mll-names');
  if (!n) { n = h('datalist', { id: 'mll-names' }); document.body.append(n); }
  n.replaceChildren(...names.map((x) => h('option', { value: x })));
}
const ABILITIES = GAME_ABILITIES.filter((a) => a.faction === 'rebels' && a.kind === 'ability' && a.label).map((a) => ({ name: a.name, label: a.label }));

export function areaGoalPanel(c: AreaPanelCtx): HTMLElement {
  lists(c.names);
  const a = c.areas[c.index];
  const goal = (): AreaGoal => (a.goal ??= {});
  const as = areaSettings(c.opts, a);
  const side = a.role === 'optional';

  const text = (value: string, placeholder: string, set: (v: string) => void, width = '100%', list?: string) => {
    const i = h('input', { type: 'text', value, placeholder, style: { width, minWidth: '0' }, list }) as HTMLInputElement;
    i.addEventListener('change', () => set(i.value));
    return i;
  };
  const number = (value: number, min: number, max: number, set: (v: number) => void, width = '64px') => {
    const i = h('input', { type: 'number', min, max, value, style: { width } }) as HTMLInputElement;
    i.addEventListener('change', () => { const v = Math.max(min, Math.min(max, parseInt(i.value, 10) || 0)); i.value = String(v); set(v); });
    return i;
  };
  const select = <T extends string>(options: [T, string][], value: T, set: (v: T) => void) => {
    const s = h('select', {}, ...options.map(([v, label]) => h('option', { value: v }, label))) as HTMLSelectElement;
    s.value = value;
    s.addEventListener('change', () => set(s.value as T));
    return s;
  };
  const row = (...kids: (Node | null)[]) => h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center', margin: '4px 0', flexWrap: 'wrap' } }, ...kids);
  const x = (onclick: () => void) => h('button', { title: 'Remove', onclick }, '×');
  const label = (t: string) => h('span', { style: { fontSize: '11px', opacity: '0.7' } }, t);
  const section = (key: string, title: string, count: number, ...body: (Node | null)[]) => {
    const d = h('details', { open: open.has(key) || undefined }, h('summary', { style: { cursor: 'pointer', margin: '8px 0 2px', fontWeight: '600' } }, count ? `${title} (${count})` : title), ...body);
    d.addEventListener('toggle', () => { if ((d as HTMLDetailsElement).open) open.add(key); else open.delete(key); });
    return d;
  };

  // --- Objectives --------------------------------------------------------------------------------------------
  const objs = areaObjectives(a);
  const editObjs = (fn: (list: AreaObjective[]) => void) => { const list = objs.map((o) => ({ ...o })); fn(list); goal().objectives = list; c.changed(); c.refresh(); };
  const objectiveRows = objs.map((o, n) => row(
    select(Object.entries(OBJECTIVE_KINDS).map(([k, v]) => [k as ObjectiveKind, v.label] as [ObjectiveKind, string]), o.kind, (v) => editObjs((l) => (l[n].kind = v))),
    OBJECTIVE_KINDS[o.kind].target ? text(o.target ?? '', 'target name', (v) => editObjs((l) => (l[n].target = v.trim().toLowerCase())), '110px', 'mll-names') : null,
    OBJECTIVE_KINDS[o.kind].seconds ? number(o.seconds ?? as.seconds, 5, 3600, (v) => editObjs((l) => (l[n].seconds = v))) : null,
    text(o.text ?? '', objectiveText({ ...o, text: '' }, a, c.name, as), (v) => editObjs((l) => (l[n].text = v)), '100%'),
    x(() => editObjs((l) => l.splice(n, 1)))));
  const objectives = section('objectives', side ? 'Bonus objectives' : 'Objectives', objs.length,
    side ? h('p.hint', {}, 'Optional: the mission goes on without them. Finishing them gives the reward below.') : null,
    ...objectiveRows,
    row(h('button', { onclick: () => editObjs((l) => l.push({ id: uid('o'), kind: side ? 'clear' : 'reach' })) }, '+ Objective'),
      objs.length > 1 ? select([['all', 'All of them'], ['any', 'Any one of them']] as ['all' | 'any', string][], a.goal?.mode ?? 'all', (v) => { goal().mode = v; c.changed(); }) : null,
      a.goal?.objectives ? h('button', { onclick: () => { delete goal().objectives; c.changed(); c.refresh(); } }, 'Back to default') : null),
    objs.some((o) => o.kind === 'protect') ? h('p.hint', {}, 'If a protected target dies, the area fails (see Limits and failure).') : null);

  // --- Events ------------------------------------------------------------------------------------------------
  const events = a.goal?.events ?? [];
  const editEvents = (fn: (list: AreaEvent[]) => void) => { const list = events.map((e) => ({ ...e })); fn(list); goal().events = list; c.changed(); c.refresh(); };
  const eventRows = events.map((e, n) => row(
    select([['start', 'When it starts'], ...(side ? [] : [['finish', 'When it is done']])] as ['start' | 'finish', string][], e.when, (v) => editEvents((l) => (l[n].when = v))),
    e.kind === 'enable' || e.kind === 'disable' || e.kind === 'input' || e.kind === 'scene' ? number(e.delay, 0, 600, (v) => editEvents((l) => (l[n].delay = v)), '52px') : null,
    e.kind === 'enable' || e.kind === 'disable' || e.kind === 'input' || e.kind === 'scene' ? label('s') : null,
    select(Object.entries(EVENT_KINDS).map(([k, v]) => [k as EventKind, v] as [EventKind, string]), e.kind, (v) => editEvents((l) => (l[n].kind = v))),
    e.kind === 'enable' || e.kind === 'disable' || e.kind === 'input' ? text(e.target ?? '', 'entity name', (v) => editEvents((l) => (l[n].target = v.trim().toLowerCase())), '110px', 'mll-names') : null,
    e.kind === 'input' ? text(e.input ?? '', 'input (Open)', (v) => editEvents((l) => (l[n].input = v.trim())), '90px') : null,
    e.kind === 'input' ? text(e.param ?? '', 'value', (v) => editEvents((l) => (l[n].param = v)), '70px') : null,
    e.kind === 'message' ? text(e.text ?? '', 'what the radio says', (v) => editEvents((l) => (l[n].text = v)), '100%') : null,
    e.kind === 'scene' ? (c.scenes?.length
      ? select([['', 'choose a scene…'], ...c.scenes.map((sc) => [sc.id, sc.name] as [string, string])], e.target ?? '', (v) => editEvents((l) => (l[n].target = v)))
      : text(e.target ?? '', 'scene id (make scenes in the Cinema panel)', (v) => editEvents((l) => (l[n].target = v.trim().toLowerCase())), '180px')) : null,
    e.kind === 'unlock' ? select([['', 'choose…'], ...ABILITIES.map((ab) => [ab.name, ab.label] as [string, string])], e.ability ?? '', (v) => editEvents((l) => (l[n].ability = v))) : null,
    x(() => editEvents((l) => l.splice(n, 1)))));
  const eventSection = section('events', 'Events', events.length,
    h('p.hint', {}, 'Enable or disable a wave or guard group, send an input to anything named in the map (a door: Open), show a message or unlock an upgrade. "When it is done" fires as the next area starts. Messages show as the stage starts.'),
    ...eventRows,
    row(h('button', { onclick: () => editEvents((l) => l.push({ id: uid('e'), when: 'start', delay: 5, kind: 'enable', target: '' })) }, '+ Event')));

  // --- Enemies and waves ---------------------------------------------------------------------------------------
  const groups = a.goal?.enemies ?? [];
  const editGroups = (fn: (list: NonNullable<AreaGoal['enemies']>) => void) => { const list = groups.map((g) => ({ ...g })); fn(list); goal().enemies = list; c.changed(); c.refresh(); };
  const hasGuards = a.role === 'objective' || a.role === 'infiltrate' || side;
  const enemies = a.role === 'start' ? null : section('enemies', a.role === 'defend' ? 'Waves' : 'Enemies', groups.length,
    hasGuards ? h('p.hint', {}, groups.length ? 'Each row is a guard group with its own name; "clear the guards" needs them all.' : `Default: ${as.guards} of the map's enemy. Add rows to choose unit types.`) : null,
    ...(hasGuards ? groups.map((g, n) => row(text(g.unit ?? '', 'unit (combine)', (v) => editGroups((l) => (l[n].unit = v.trim())), '130px', 'mll-units'), number(g.count, 1, 30, (v) => editGroups((l) => (l[n].count = v))), x(() => editGroups((l) => l.splice(n, 1))))) : []),
    hasGuards ? row(h('button', { onclick: () => editGroups((l) => l.push({ unit: '', count: 4 })) }, '+ Group')) : null,
    a.role === 'defend' ? h('div', {},
      row(label('Unit'), text(a.goal?.waveUnit ?? '', 'map enemy', (v) => { goal().waveUnit = v.trim(); c.changed(); }, '130px', 'mll-units')),
      row(label('Later lanes bigger by'), number(as.waveGrowth, 0, 300, (v) => { goal().waveGrowth = v; c.changed(); }), label('%')),
      row(label('Seconds between lanes'), number(as.waveDelay, 1, 120, (v) => { goal().waveDelay = v; c.changed(); }))) : null);

  // --- Targets -----------------------------------------------------------------------------------------------
  const targets = a.goal?.targets ?? [];
  const editTargets = (fn: (list: AreaTarget[]) => void) => { const list = targets.map((t) => ({ ...t, at: [...t.at] as [number, number] })); fn(list); goal().targets = list; c.changed(); c.refresh(); };
  const targetSection = a.role === 'start' ? null : section('targets', 'Targets', targets.length,
    h('p.hint', {}, 'Units you place so objectives can point at them: a prisoner to protect, a gun to destroy. Drag the diamond on the plan to move it.'),
    ...targets.map((t, n) => row(
      text(t.name, 'name', (v) => editTargets((l) => (l[n].name = v.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_') || l[n].name)), '90px'),
      text(t.unit, 'unit', (v) => editTargets((l) => (l[n].unit = v.trim())), '110px', 'mll-units'),
      select([['1', 'Enemy'], ['2', 'Friendly']] as ['1' | '2', string][], t.owner, (v) => editTargets((l) => (l[n].owner = v))),
      x(() => editTargets((l) => l.splice(n, 1))))),
    row(h('button', { onclick: () => editTargets((l) => {
      const k = l.length + 1, id = `a${c.index + 1}_t${k}`;
      l.push({ id: uid('t'), name: id, unit: 'combine', owner: '1', at: [a.center[0] + 160 * k, a.center[1] + 96] });
    }) }, '+ Target')));

  // --- Limits and failure ----------------------------------------------------------------------------------------
  const failure = a.role === 'start' ? null : section('failure', 'Limits and failure', as.timeLimit || as.failure !== 'defeat' ? 1 : 0,
    row(label('Time limit (s, 0 = none)'), number(as.timeLimit, 0, 3600, (v) => { goal().timeLimit = v; c.changed(); }, '72px')),
    row(label('If the limit runs out or a protected target dies'), select(Object.entries(FAILURE_KINDS).map(([k, v]) => [k as FailureKind, v.label] as [FailureKind, string]), as.failure, (v) => { goal().failure = v; c.changed(); c.refresh(); })),
    h('p.hint', {}, FAILURE_KINDS[as.failure].hint + '. Losing every unit always ends the mission.'),
    as.failure !== 'defeat' ? row(text(a.goal?.failureText ?? '', 'message when it happens', (v) => { goal().failureText = v; c.changed(); })) : null);

  // --- Upgrade / reward -----------------------------------------------------------------------------------------
  const abilityOptions = ABILITIES.map((ab) => [ab.name, ab.label] as [string, string]);
  const upgrade = a.role === 'start' ? null : section('upgrade', side ? 'Reward' : 'Upgrade', 0,
    side
      ? h('div', {},
        row(label('Unlocks'), select([['', 'nothing'], ...abilityOptions], a.goal?.reward?.ability ?? '', (v) => { goal().reward = { ...(goal().reward ?? {}), ability: v || undefined }; c.changed(); })),
        row(text(a.goal?.reward?.message ?? '', 'message when it is done', (v) => { goal().reward = { ...(goal().reward ?? {}), message: v }; c.changed(); })))
      : h('div', {},
        h('p.hint', {}, 'The squad starts without its upgrades; this is the one unlocked as this area starts.'),
        row(select([['', 'Next in the default order'], ['none', 'None'], ...abilityOptions], a.goal?.unlock ?? '', (v) => { if (v) goal().unlock = v; else delete goal().unlock; c.changed(); }))));

  const flow = h('button', { disabled: !c.openFlow || undefined, title: c.openFlow ? 'Open this area\'s stage in Mission flow' : 'Generate the map first: the flowchart exists once the sketch is built', onclick: () => c.openFlow?.() }, 'Open this stage in Mission flow');
  return h('div', {}, objectives, eventSection, enemies, targetSection, failure, upgrade, row(flow));
}
