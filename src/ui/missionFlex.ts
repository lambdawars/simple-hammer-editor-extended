/**
 * The free-form side of the Mission creator: what a place needs beyond its beat. Any condition the flowchart knows can
 * complete it, it can have branches to other places or to the end, inputs fired at entities when it starts, and any
 * kit placed at it. These are the same data the flowchart edits (conditions, transitions, actions), written onto the
 * place so that the route, the sheet and the flowchart stay one mission.
 */
import { KITS, type ParamValue } from '../lw/kits.ts';
import { CONDITIONS, defaultCondition, describeCondition, newId, type Condition, type ConditionKind } from '../lw/mission.ts';
import type { PlaceExit, PlaceExtra, StudioPlace, StudioState } from '../gen/missionStudio.ts';
import { unitPicker } from './missionPanel.ts';
import { h } from './dom.ts';

const OWNERS: [string, string][] = [['2', 'You'], ['1', 'Enemy (1)'], ['3', 'Combine'], ['0', 'Neutral']];
/** The kinds the form edits; the rest (all of several, research) are edited in the flowchart. */
const FORM_KINDS: ConditionKind[] = ['reach', 'destroy', 'destroy_faction', 'troops', 'survive', 'lost', 'capture', 'building'];

/** Names that mean something on this map: the entities the Mission creator makes for each place. */
export function targetNames(s: StudioState): string[] {
  const out: string[] = [];
  for (const p of s.places) {
    out.push(p.id + '_flag', p.id + '_guards', p.id + '_target', p.id + '_vip', p.id + '_wave_1');
    (p.enemyUnits ?? []).forEach((_, i) => out.push(`${p.id}_guards_${i}`));
    for (const x of p.extras ?? []) if (typeof x.params.name === 'string' && x.params.name) out.push(x.params.name);
  }
  return out;
}

const owner = (value: string, set: (v: string) => void) => {
  const sel = h('select', {}, ...OWNERS.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
  if (!OWNERS.some(([v]) => v === value)) sel.append(h('option', { value }, `Player ${value}`));
  sel.value = value;
  sel.onchange = () => set(sel.value);
  return sel;
};
const num = (value: number, set: (v: number) => void, min = 0) => {
  const i = h('input', { type: 'number', min: String(min), value: String(value) }) as HTMLInputElement;
  i.onchange = () => set(Math.max(min, Number(i.value) || 0));
  return i;
};
const text = (value: string, set: (v: string) => void, list?: string, placeholder = '') => {
  const i = h('input', { value, placeholder, ...(list ? { list } : {}) }) as HTMLInputElement;
  i.onchange = () => set(i.value.trim());
  return i;
};

/** A condition's kind and settings; `replace` is given the new condition whenever anything changes. */
export function conditionEditor(c: Condition, replace: (next: Condition) => void, place: StudioPlace, listId: string): HTMLElement {
  const kind = h('select', {}, ...FORM_KINDS.map((k) => h('option', { value: k, title: CONDITIONS[k].hint }, `${CONDITIONS[k].icon} ${CONDITIONS[k].label}`))) as HTMLSelectElement;
  if (!FORM_KINDS.includes(c.kind)) kind.append(h('option', { value: c.kind }, `${CONDITIONS[c.kind].icon} ${CONDITIONS[c.kind].label}`));
  kind.value = c.kind;
  kind.onchange = () => {
    const next = defaultCondition(kind.value as ConditionKind);
    // (A reach starts as this place's own ground.)
    if (next.kind === 'reach') { const r = Math.round(place.radius); next.area = [place.x - r, place.y - r, place.x + r, place.y + r]; }
    replace(next);
  };
  const rows: HTMLElement[] = [kind];
  const row = (label: string, control: HTMLElement) => h('label.ms-mini', {}, h('span', {}, label), control);
  switch (c.kind) {
    case 'reach': rows.push(row('Who', owner(c.owner, (v) => replace({ ...c, owner: v }))), h('span.hint', {}, c.area ? 'The ground of this place.' : 'Draw the area in the flowchart.')); break;
    case 'destroy': rows.push(row('Name', text(c.target, (v) => replace({ ...c, target: v }), listId, 'a unit group or wave'))); break;
    case 'lost': rows.push(row('Name', text(c.target, (v) => replace({ ...c, target: v }), listId, 'a unit or object'))); break;
    case 'destroy_faction': rows.push(row('Who', owner(c.owner, (v) => replace({ ...c, owner: v })))); break;
    case 'troops': {
      const cmp = h('select', {}, h('option', { value: 'atleast' }, 'at least'), h('option', { value: 'atmost' }, 'at most')) as HTMLSelectElement;
      cmp.value = c.compare; cmp.onchange = () => replace({ ...c, compare: cmp.value as 'atleast' | 'atmost' });
      rows.push(row('Who', owner(c.owner, (v) => replace({ ...c, owner: v }))), row('Population', cmp), row('Count', num(c.count, (v) => replace({ ...c, count: v }))));
      break;
    }
    case 'survive': rows.push(row('Seconds', num(c.seconds, (v) => replace({ ...c, seconds: Math.max(1, v) }), 1))); break;
    case 'capture': rows.push(row('Point', text(c.target, (v) => replace({ ...c, target: v }), listId, 'control point name')), row('By', owner(c.owner, (v) => replace({ ...c, owner: v })))); break;
    case 'building': {
      const when = h('select', {}, h('option', { value: 'finished' }, 'finished'), h('option', { value: 'started' }, 'started')) as HTMLSelectElement;
      when.value = c.when; when.onchange = () => replace({ ...c, when: when.value as 'finished' | 'started' });
      rows.push(row('Building', text(c.building, (v) => replace({ ...c, building: v }), undefined, 'build_comb_garrison')), row('Who', owner(c.owner, (v) => replace({ ...c, owner: v }))),
        row('Count', num(c.count, (v) => replace({ ...c, count: Math.max(1, v) }), 1)), row('When', when));
      break;
    }
    default: rows.push(h('span.hint', {}, 'This one is set up in the flowchart.'));
  }
  return h('div.ms-cond', {}, ...rows);
}

interface Hooks {
  state: StudioState;
  /** Everything a place can lead to. */
  places: () => StudioPlace[];
  /** After a change: redraw the inspector (true) or only update the strip and sheet (false). */
  changed: (redraw: boolean) => void;
}

const card = (title: string, hint: string, ...rows: (HTMLElement | null)[]) =>
  h('div.layout-section', {}, h('b', {}, title), h('p.hint', {}, hint), ...rows.filter((x): x is HTMLElement => !!x));
const addButton = (label: string, run: () => void) => h('button', { onclick: run }, label);

/** The free-form sections for a place: completes when, branches, actions and extras. */
export function flexSections(p: StudioPlace, k: Hooks): HTMLElement[] {
  const listId = 'ms-names-' + p.id;
  const names = h('datalist', { id: listId }, ...targetNames(k.state).map((n) => h('option', { value: n })));
  const out: HTMLElement[] = [names];

  // --- Completes when ---
  if (p.kind === 'goal') {
    const body = h('div.ms-flex-body');
    if (!p.condition) {
      body.replaceChildren(h('p.hint', {}, 'The beat decides (see Win above).'),
        addButton('Use my own condition', () => { p.condition = defaultCondition('destroy'); k.changed(true); }));
    } else {
      body.replaceChildren(conditionEditor(p.condition, (next) => { p.condition = next; k.changed(true); }, p, listId),
        h('p.hint', {}, describeCondition(p.condition)),
        addButton('Back to the beat’s rule', () => { p.condition = undefined; k.changed(true); }));
    }
    out.push(card('Completes when', 'Any condition the flowchart knows, in place of the beat’s own rule.', body));
  }

  // --- Branches ---
  if (p.kind === 'goal' || p.kind === 'exit') {
    const body = h('div.ms-flex-body');
    const targets: [string, string][] = [['victory', '🏆 Victory'], ['defeat', '💀 Defeat'],
      ...k.places().filter((q) => q.id !== p.id && (q.kind === 'goal' || q.kind === 'exit')).map((q): [string, string] => [q.id, q.name || 'Objective'])];
    const rows = (p.exits ?? []).map((x: PlaceExit) => {
      const to = h('select', {}, ...targets.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
      to.value = x.to; to.onchange = () => { x.to = to.value; k.changed(false); };
      return h('div.ms-branch', {},
        h('div.ms-row', {}, h('b', {}, 'If'), h('span.hint', {}, describeCondition(x.condition))),
        conditionEditor(x.condition, (next) => { x.condition = next; k.changed(true); }, p, listId),
        h('div.ms-row', {}, h('b', {}, 'go to'), to,
          h('button', { title: 'Remove this branch', onclick: () => { p.exits = (p.exits ?? []).filter((y) => y !== x); if (!p.exits.length) p.exits = undefined; k.changed(true); } }, '✕')));
    });
    body.replaceChildren(...rows, addButton('+ Add a branch', () => {
      (p.exits ??= []).push({ id: newId('x'), condition: defaultCondition('survive'), to: 'defeat' });
      k.changed(true);
    }));
    out.push(card('Branches', 'Other ways out. They are checked before the next place on the route: “if this unit is lost, go to Defeat”.', body));
  }

  // --- Actions ---
  if (p.kind === 'goal' || p.kind === 'exit') {
    const body = h('div.ms-flex-body');
    const rows = (p.actions ?? []).map((a) => h('div.ms-row.ms-action', {},
      text(a.target, (v) => { a.target = v; k.changed(false); }, listId, 'entity name'),
      text(a.input, (v) => { a.input = v; k.changed(false); }, undefined, 'Enable'),
      text(a.param, (v) => { a.param = v; k.changed(false); }, undefined, 'value'),
      num(a.delay, (v) => { a.delay = v; k.changed(false); }),
      h('button', { title: 'Remove', onclick: () => { p.actions = (p.actions ?? []).filter((y) => y !== a); if (!p.actions.length) p.actions = undefined; k.changed(true); } }, '✕')));
    body.replaceChildren(...rows, addButton('+ Fire an input', () => {
      (p.actions ??= []).push({ id: newId('a'), target: '', input: 'Enable', param: '', delay: 0 });
      k.changed(true);
    }));
    out.push(card('When it starts', 'Inputs fired at named entities as this place begins: target, input, value, delay in seconds.', body));
  }

  // --- Extras ---
  if (p.kind !== 'start') {
    const body = h('div.ms-flex-body');
    const pick = h('select', {}, ...KITS.map((kit) => h('option', { value: kit.id, title: kit.hint }, `${kit.icon} ${kit.label}`))) as HTMLSelectElement;
    const rows = (p.extras ?? []).map((x: PlaceExtra) => {
      const kit = KITS.find((y) => y.id === x.kit);
      if (!kit) return h('div', {}, `Unknown kit ${x.kit}`);
      const fields = kit.params.map((param) => {
        const set = (v: ParamValue) => { x.params[param.key] = v; k.changed(false); };
        const cur = x.params[param.key] ?? param.default;
        let control: HTMLElement;
        if (param.type === 'unit') control = unitPicker(String(cur), (v) => set(v));
        else if (param.type === 'select') {
          const sel = h('select', {}, ...(param.options ?? []).map((o) => h('option', { value: o.value }, o.label))) as HTMLSelectElement;
          sel.value = String(cur); sel.onchange = () => set(sel.value); control = sel;
        } else if (param.type === 'check') {
          const c = h('input', { type: 'checkbox', checked: !!cur }) as HTMLInputElement; c.onchange = () => set(c.checked); control = c;
        } else {
          const i = h('input', { type: param.type === 'number' ? 'number' : 'text', value: String(cur) }) as HTMLInputElement;
          i.onchange = () => set(param.type === 'number' ? Number(i.value) || 0 : i.value); control = i;
        }
        return h('label.ms-mini', { title: param.hint ?? '' }, h('span', {}, param.label), control);
      });
      return h('details.ms-extra', {}, h('summary', {}, `${kit.icon} ${kit.label}`,
        h('button', { title: 'Remove', onclick: (e: Event) => { e.preventDefault(); p.extras = (p.extras ?? []).filter((y) => y !== x); if (!p.extras.length) p.extras = undefined; k.changed(true); } }, '✕')), ...fields);
    });
    body.replaceChildren(...rows, h('div.ms-row', {}, pick, addButton('+ Add here', () => {
      const kit = KITS.find((y) => y.id === pick.value)!;
      const params: Record<string, ParamValue> = Object.fromEntries(kit.params.map((q) => [q.key, q.default]));
      // (Named after the place, so a condition or an action can point at it.)
      if ('name' in params) params.name = `${p.id}_${kit.id}_${(p.extras?.length ?? 0) + 1}`;
      (p.extras ??= []).push({ id: newId('k'), kit: kit.id, params });
      k.changed(true);
    })));
    out.push(card('Also placed here', 'Units, waves, messages, capture points: any kit, built at this place when the mission is applied.', body));
  }
  return out;
}
