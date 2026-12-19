/**
 * The free-form side of the Mission creator: what a place needs beyond its beat. Any condition the flowchart knows can
 * complete it, it can have branches to other places or to the end, inputs fired at entities when it starts, and any
 * kit placed at it. These are the same data the flowchart edits (conditions, transitions, actions), written onto the
 * place so that the route, the sheet and the flowchart stay one mission.
 */
import { KITS, type ParamValue } from '../lw/kits.ts';
import { CONDITIONS, allNeeded, defaultCondition, describeCondition, newId, type Condition, type ConditionKind } from '../lw/mission.ts';
import { mainRoute, studioMission, type StudioPlace, type StudioState } from '../gen/missionStudio.ts';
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

const capitalise = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** A condition in everyday words, with the names the mapper gave things (never the entity ids behind them). */
export function plainCondition(c: Condition, s: StudioState): string {
  const who = (o: string) => (o === '2' ? 'you' : o === '1' ? 'the enemy' : o === '0' ? 'neutral units' : `player ${Number(o) - 2}`);
  const place = (t: string) => s.places.find((p) => t.startsWith(p.id + '_'));
  const named = (t: string): string => {
    const p = place(t);
    if (!p) return `“${t}”`;
    const n = p.name || 'the objective';
    if (/_flag$/.test(t)) return n;
    if (/_guards(_\d+)?$/.test(t)) return `the guards at ${n}`;
    if (/_target$/.test(t)) return `the target at ${n}`;
    if (/_vip$/.test(t)) return 'the escorted unit';
    const w = t.match(/_wave_(\d+)$/);
    if (w) return `wave ${w[1]} at ${n}`;
    return `“${t}”`;
  };
  const time = (sec: number) => sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : `${sec} s`;
  switch (c.kind) {
    case 'reach': return c.area ? `${who(c.owner)} reach the area` : `${who(c.owner)} reach the area (none drawn)`;
    case 'destroy': return c.target ? `${named(c.target)} destroyed` : 'something is destroyed (not chosen)';
    case 'destroy_faction': return c.owner === '2' ? 'all your units are lost' : c.owner === '1' ? 'every enemy is defeated' : `${who(c.owner)} are wiped out`;
    case 'survive': return `hold out for ${time(c.seconds)}`;
    case 'lost': return c.target ? `${named(c.target)} is lost` : 'a unit is lost (not chosen)';
    case 'capture': return c.target ? `${who(c.owner)} capture ${named(c.target)}` : 'a point is captured (not chosen)';
    case 'all': return c.conditions.length
      ? `${allNeeded(c) < c.conditions.length ? `at least ${allNeeded(c)} of: ` : ''}${c.conditions.map((x) => plainCondition(x, s)).join(allNeeded(c) < c.conditions.length ? ', ' : ' and ')}`
      : 'all of the conditions (none set)';
    default: return describeCondition(c);
  }
}

interface Hooks {
  state: StudioState;
  /** Everything a place can lead to. */
  places: () => StudioPlace[];
  /** After a change: redraw the inspector (true) or only update the strip and sheet (false). */
  changed: (redraw: boolean) => void;
  /** Choose another place (its card or marker). */
  select?: (id: string) => void;
}

/** Objectives whose Add menu, own finish rule or exact position are open. */
const addOpen = new Set<string>();
const condOpen = new Set<string>();
const posShown = new Set<string>();
const addButton = (label: string, run: () => void) => h('button', { onclick: run }, label);

/** A visible card for one thing added to an objective, with its own remove button. */
const box = (title: string, remove: (() => void) | null, ...rows: (HTMLElement | null)[]) =>
  h('div.ms-card', {}, h('div.ms-card-head', {}, h('b', {}, title), remove ? h('button.ms-x', { title: 'Remove', onclick: remove }, '✕') : null),
    ...rows.filter((x): x is HTMLElement => !!x));

/**
 * What an objective does, as it reads: when it starts, what finishes it, where it leads (the strip), then a card for
 * everything added to it (branches, switches, kits, exact position) and one Add menu. Nothing hidden behind folds.
 */
export function flexSections(p: StudioPlace, k: Hooks): HTMLElement[] {
  const listId = 'ms-names-' + p.id;
  const names = h('datalist', { id: listId }, ...targetNames(k.state).map((n) => h('option', { value: n })));
  const out: HTMLElement[] = [names];
  const goalish = p.kind === 'goal' || p.kind === 'exit';

  // --- The strip: starts / done / then ---
  const stage = goalish ? studioMission(k.state).stages.find((st) => st.id === 's_' + p.id) : undefined;
  if (stage) {
    const title = (id: string) => studioMission(k.state).stages.find((x) => x.id === id)?.title ?? id;
    const rows: HTMLElement[] = [];
    // When it starts: the objective before it on the route is what switches it on.
    const route = mainRoute(k.state);
    const prev = p.optional ? k.state.places.find((q) => q.id === p.parent) : route[route.findIndex((q) => q.id === p.id) - 1];
    const startsRow = h('div.ms-goal-row.start', {}, h('span.ms-goal-tag', {}, '▶ Starts'),
      prev && prev.kind !== 'start'
        ? h('span.ms-goal-text', {}, 'when ', h('button.ms-link', { title: 'Open that objective', onclick: () => k.select?.(prev.id) }, prev.name || 'the objective before'), ' is done')
        : h('span.ms-goal-text', {}, 'when the mission begins'));
    rows.push(startsRow);
    for (const t of stage.transitions) {
      const lose = t.to === 'defeat', win = t.to === 'victory';
      // (Losing when every unit of yours is dead holds everywhere: it is said once, in the mission settings.)
      if (lose && t.condition.kind === 'destroy_faction' && t.condition.owner === '2') continue;
      const row = h('div.ms-goal-row', {},
        h('span.ms-goal-tag', {}, win ? '🏆 Win' : lose ? '💀 Lose' : '✓ Done'),
        h('span.ms-goal-text', {}, capitalise(plainCondition(t.condition, k.state)) + (win || lose ? '' : ` → ${title(t.to)}`)));
      row.classList.add(win ? 'win' : lose ? 'lose' : 'next');
      rows.push(row);
    }
    if (p.kind === 'goal' && (p.condition || condOpen.has(p.id))) {
      if (!p.condition) p.condition = defaultCondition('destroy');
      rows.push(h('div.ms-flex-body.ms-ownrule', {},
        h('b', {}, 'Finishes when'),
        conditionEditor(p.condition, (next) => { p.condition = next; k.changed(true); }, p, listId),
        addButton('Back to the default rule', () => { p.condition = undefined; condOpen.delete(p.id); k.changed(true); })));
    }
    out.push(h('div.ms-flowline.ms-goal', {}, ...rows));
  }

  // --- Branches: each one a card ---
  if (goalish) {
    const targets: [string, string][] = [['victory', '🏆 Victory'], ['defeat', '💀 Defeat'],
      ...k.places().filter((q) => q.id !== p.id && (q.kind === 'goal' || q.kind === 'exit')).map((q): [string, string] => [q.id, q.name || 'Objective'])];
    for (const x of p.exits ?? []) {
      const to = h('select', {}, ...targets.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
      to.value = x.to; to.onchange = () => { x.to = to.value; k.changed(true); };
      out.push(box('↪ Branch', () => { p.exits = (p.exits ?? []).filter((y) => y !== x); if (!p.exits.length) p.exits = undefined; k.changed(true); },
        h('div.ms-row', {}, h('b', {}, 'If'), h('span.hint', {}, plainCondition(x.condition, k.state))),
        conditionEditor(x.condition, (next) => { x.condition = next; k.changed(true); }, p, listId),
        h('div.ms-row', {}, h('b', {}, 'then go to'), to)));
    }
    // --- Switches: inputs fired at named entities as it starts ---
    for (const a of p.actions ?? []) {
      out.push(box('⚙ Switch something', () => { p.actions = (p.actions ?? []).filter((y) => y !== a); if (!p.actions.length) p.actions = undefined; k.changed(true); },
        h('p.hint', {}, 'Fires an input at a named entity when this objective starts.'),
        h('div.ms-row.ms-action', {},
          text(a.target, (v) => { a.target = v; k.changed(false); }, listId, 'entity name'),
          text(a.input, (v) => { a.input = v; k.changed(false); }, undefined, 'Enable'),
          text(a.param, (v) => { a.param = v; k.changed(false); }, undefined, 'value'),
          num(a.delay, (v) => { a.delay = v; k.changed(false); }))));
    }
  }

  // --- Kits placed here ---
  for (const x of p.extras ?? []) {
    const kit = KITS.find((y) => y.id === x.kit);
    if (!kit) { out.push(h('div', {}, `Unknown kit ${x.kit}`)); continue; }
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
    out.push(box(`${kit.icon} ${kit.label}`, () => { p.extras = (p.extras ?? []).filter((y) => y !== x); if (!p.extras.length) p.extras = undefined; k.changed(true); }, ...fields));
  }

  // --- Exact position, only when asked for ---
  if (posShown.has(p.id)) {
    const axis = (label: string, v: number, set: (n: number) => void) => h('label.ms-mini', {}, h('span', {}, label), num(Math.round(v), set, -99999));
    const rad = h('input', { type: 'range', min: '80', max: '900', step: '10', value: String(Math.round(p.radius)) }) as HTMLInputElement;
    rad.oninput = () => { p.radius = Number(rad.value); k.changed(false); };
    out.push(box('📐 Position and size', () => { posShown.delete(p.id); k.changed(true); },
      h('p.hint', {}, 'Drag the objective and its handle on the map; these are the exact numbers.'),
      h('div.ms-row', {}, axis('X', p.x, (n) => { p.x = n; k.changed(false); }), axis('Y', p.y, (n) => { p.y = n; k.changed(false); })),
      p.kind === 'start' ? null : h('label.ms-mini', {}, h('span', {}, 'Radius'), rad)));
  }

  // --- One Add menu ---
  const isOpen = addOpen.has(p.id);
  const done = (run: () => void) => () => { addOpen.delete(p.id); run(); k.changed(true); };
  const item = (label: string, hint: string, run: () => void) => h('button.ms-additem', { onclick: done(run) }, h('b', {}, label), h('span', {}, hint));
  const items: HTMLElement[] = [];
  if (p.kind === 'goal' && !p.condition) items.push(item('Another way to finish', 'Replace the default rule with your own: a unit lost, a timer, a count', () => { condOpen.add(p.id); p.condition = defaultCondition('destroy'); }));
  if (goalish) {
    items.push(item('A branch', 'Another way out: if something happens, go to Defeat, Victory or another objective', () => { (p.exits ??= []).push({ id: newId('x'), condition: defaultCondition('survive'), to: 'defeat' }); }));
    items.push(item('Switch something on or off', 'Fire an input at a named entity when this starts, after a delay', () => { (p.actions ??= []).push({ id: newId('a'), target: '', input: 'Enable', param: '', delay: 0 }); }));
  }
  if (p.kind === 'goal' && !p.optional) items.push(item('Make it a side objective', 'A bonus the player may skip; it does not block the route', () => {
    p.optional = true;
    p.parent = p.parent ?? k.state.places.filter((q) => q.kind === 'goal' && !q.optional && q.id !== p.id).pop()?.id;
  }));
  if (!posShown.has(p.id)) items.push(item('Exact position and size', 'Type the numbers instead of dragging', () => { posShown.add(p.id); }));
  const pick = h('select', {}, ...KITS.map((kit) => h('option', { value: kit.id, title: kit.hint }, `${kit.icon} ${kit.label}`))) as HTMLSelectElement;
  const placeRow = h('div.ms-row.ms-additem-row', {}, h('b', {}, 'Place something'), pick, h('button', { onclick: done(() => {
    const kit = KITS.find((y) => y.id === pick.value)!;
    const params: Record<string, ParamValue> = Object.fromEntries(kit.params.map((q) => [q.key, q.default]));
    // (Named after the place, so a condition or an action can point at it.)
    if ('name' in params) params.name = `${p.id}_${kit.id}_${(p.extras?.length ?? 0) + 1}`;
    (p.extras ??= []).push({ id: newId('k'), kit: kit.id, params });
  }) }, '＋'));
  out.push(h('div.ms-add', {},
    h('button.ms-add-btn', { onclick: () => { if (isOpen) addOpen.delete(p.id); else addOpen.add(p.id); k.changed(true); } }, isOpen ? '－ Close' : p.kind === 'start' ? '＋ Add to Start' : p.kind === 'enemy' ? '＋ Add to this group' : '＋ Add to this objective'),
    isOpen ? h('div.ms-addlist', {}, ...items, placeRow) : null));
  return out;
}
