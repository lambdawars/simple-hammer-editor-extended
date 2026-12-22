import type { Editor } from '../editor.ts';
import { h, toast } from './dom.ts';
import { faceKind } from '../gen/dressing.ts';
import { MAX_AMOUNT, MAX_PROPS, PROP_PRESETS, coverChoices, propPreset, type CoverFilter } from '../gen/propScatter.ts';
import { Box3, Vector3 } from 'three';
import type { NudgeAmounts } from '../gen/seat.ts';
import { findPropFaults, isProp, lockProps, nudgeProps, settleProps, type PropFault } from '../edit/seating.ts';
import { PROPS_KEY, propsOn, removeScatter, scatterNow, scatteredCount, type PropResult, type PropSettings } from '../edit/props.ts';
import type { DressTarget } from '../edit/dress.ts';

/** Settings kept while the selection changes, shared by the tool options, the inspector and fences. */
/** How the Scatter props tool works: a circle over an area, one group stamped and turned, or a line along a stroke. */
export type ScatterMode = 'scatter' | 'stamp' | 'line' | 'seat' | 'nudge';
const state = { preset: 'alley', amount: 1, cover: 2, seed: 1, radius: 384, lock: false, preview: true, synced: '', mode: 'scatter' as ScatterMode, shape: 'any' as 'any' | 'linear' | 'round', comp: '', mirror: false,
  /** Brush: turn of the groups laid on open ground (degrees). */
  turn: 0,
  /** Arctic rocks: the rocks' size and how far apart they lie. */
  size: 1, spread: 1, rubble: 1,
  /** Settle: how much further than touching props are pushed into the ground. */
  sink: 0,
  nudge: { turn: 25, move: 8, tilt: 3, sink: 2, skin: false } as NudgeAmounts,
  /** What the last check of the whole map found (null: not checked). */
  faults: null as PropFault[] | null };
export const scatterState = state;
export const scatterSettings = (): PropSettings => ({ preset: state.preset, seed: state.seed, amount: state.amount, cover: state.cover, size: state.size, spread: state.spread, rubble: state.rubble });
/** Which compositions the tool may lay (a line is always linear). */
export const scatterFilter = (): CoverFilter => ({ shape: state.preset === 'arcticrocks' ? 'any' : state.mode === 'line' ? 'linear' : state.shape, ...(state.comp ? { comp: state.comp } : {}) });
export const scatterPreview = {
  get enabled(): boolean { return state.preview; },
  set enabled(v: boolean) { state.preview = v; },
};

/** A drag of the Amount slider: laying again as it moves, merged into one undo step when it lets go. */
const drag = { busy: false, depth: 0 };

/** While the Amount slider is dragged the panels must not rebuild (it would take the slider away). */
export const propPanelBusy = (): boolean => drag.busy;

/** Lays the current settings on these faces (one undo step) and reports what happened. */
export function applyScatter(editor: Editor, targets: DressTarget[], quiet = false): PropResult {
  const r = scatterNow(editor, targets, scatterSettings());
  if (!quiet) toast(editor.container, r.placed
    ? `${r.placed} prop${r.placed === 1 ? '' : 's'} placed${r.removed ? `, ${r.removed} replaced` : ''}${r.capped ? `; ${r.capped} left out: at most ${MAX_PROPS} at a time` : ''}`
    : 'Nothing fits these faces with this preset: they may be too small, covered, or full');
  editor.emit('selection');
  return r;
}

/** A new layout, and reapply it on `targets` when there are any. */
export function rerollScatter(editor: Editor, targets: DressTarget[] = []): PropResult | null {
  if (state.lock) return null;
  state.seed = Math.floor(Math.random() * 1e6) + 1;
  if (targets.length) return applyScatter(editor, targets);
  editor.emit('selection');
  return null;
}

/** The controls of the two modes that change props already there. */
function adjustControls(editor: Editor, mode: 'seat' | 'nudge', changed: () => void): HTMLElement[] {
  const rows: HTMLElement[] = [];
  const slider = (label: string, value: number, max: number, step: number, unit: string, title: string, set: (v: number) => void) => {
    const input = h('input', { type: 'range', min: '0', max: String(max), step: String(step), value: String(value) }) as HTMLInputElement;
    const shown = h('span.muted', {}, `${value}${unit}`);
    input.oninput = () => { set(Number(input.value)); shown.textContent = `${input.value}${unit}`; };
    return h('div.row', { title }, h('span', {}, label), input, shown);
  };
  const selected = () => [...editor.selection.entities].filter(isProp);
  const count = (n: number) => `${n} prop${n === 1 ? '' : 's'}`;
  rows.push(h('p.hint', {}, mode === 'seat'
    ? 'Drag over props to seat them: trees, stumps and posts stand upright and sink in; crates and debris lie along the slope. Props on a wall stay.'
    : 'Drag over props: each turns and shifts a little once per stroke, stays out of walls and other props, and is seated again.'));
  rows.push(slider('Radius', state.radius, 1024, 32, '', 'Brush radius in Hammer units', (v) => { state.radius = Math.max(64, v); editor.emit('scatterpreview'); }));
  if (mode === 'seat') rows.push(slider('Extra sink', state.sink, 16, 1, '', 'Push props this much further into the ground', (v) => { state.sink = v; }));
  else {
    const n = state.nudge;
    rows.push(slider('Turn', n.turn, 180, 5, '°', 'Most a prop turns, either way', (v) => { n.turn = v; }));
    rows.push(slider('Move', n.move, 48, 1, '', 'Most a prop shifts, in units', (v) => { n.move = v; }));
    rows.push(slider('Lean', n.tilt, 12, 1, '°', 'Most a prop leans off the ground\'s own angle', (v) => { n.tilt = v; }));
    rows.push(slider('Sink', n.sink, 8, 1, '', 'Most a prop is pushed into the ground', (v) => { n.sink = v; }));
    const skin = h('input', { type: 'checkbox', checked: n.skin }) as HTMLInputElement;
    skin.onchange = () => { n.skin = skin.checked; };
    rows.push(h('label.row', { title: 'Pick a random skin on models that have several' }, h('span', {}, 'Vary skins'), skin));
  }
  const apply = () => {
    const ents = selected();
    if (!ents.length) { toast(editor.container, 'Select some props first'); return; }
    if (mode === 'seat') void settleProps(editor, ents, state.sink).then((r) => toast(editor.container, `Settled ${count(r.moved)}${r.hung ? `; ${r.hung} on walls left` : ''}${r.locked ? `; ${r.locked} locked` : ''}`));
    else void nudgeProps(editor, ents, state.nudge).then((r) => toast(editor.container, `Nudged ${count(r.moved)}${r.skipped ? `; ${r.skipped} left as they are` : ''}`));
  };
  const lock = (on: boolean) => { const n = lockProps(editor, selected(), on); toast(editor.container, n ? `${on ? 'Locked' : 'Unlocked'} ${count(n)}` : 'Select some props first'); };
  rows.push(h('div.row', {}, h('button', { title: 'The same, on the selected props', onclick: apply }, mode === 'seat' ? 'Settle selection' : 'Nudge selection')));
  rows.push(h('div.row', {}, h('button', { title: 'Settle and Nudge leave locked props alone', onclick: () => lock(true) }, 'Lock selection'), h('button', { onclick: () => lock(false) }, 'Unlock')));
  if (mode === 'seat') {
    const check = () => void findPropFaults(editor).then((f) => { state.faults = f; changed(); });
    rows.push(h('div.row', {}, h('button.primary', { title: 'Find every prop with part of its base in the air, or sunk far in', onclick: check }, 'Check all props')));
    const f = state.faults?.filter((x) => editor.doc.entities.includes(x.entity));
    if (f) {
      rows.push(h('p.hint', {}, f.length ? `${count(f.length)} floating or buried${f.length > 12 ? ' (the worst 12 are listed)' : ''}. Click one to go to it.` : 'No floating or buried props.'));
      for (const x of f.slice(0, 12)) rows.push(h('button.prop-fault', { onclick: () => {
        editor.selection.set([], [x.entity]);
        const o = x.entity.origin!;
        editor.frameBox(new Box3().setFromCenterAndSize(o, new Vector3(192, 192, 128)));
        editor.emit('selection');
      } }, `${x.model.slice(x.model.lastIndexOf('/') + 1)}: ${x.kind} ${x.by}`));
      if (f.length) rows.push(h('div.row', {}, h('button', { onclick: () => void settleProps(editor, f.map((x) => x.entity), state.sink).then((r) => { toast(editor.container, `Settled ${count(r.moved)}`); check(); }) }, 'Settle all of these')));
    }
  }
  return rows;
}

/** Preset cards, amount, layout and preview: the controls shared by the tool options and the inspector. */
export function scatterControls(editor: Editor, targets: DressTarget[], run: () => void, changed: () => void, opts: { compact?: boolean; modes?: boolean; noCover?: boolean; summaryEl?: HTMLElement; live?: boolean; has?: boolean; count?: number; onSelect?: () => number; reroll?: () => void } = {}): HTMLElement[] {
  const preset = propPreset(state.preset);
  const live = opts.live ?? propsOn(editor, targets).length > 0;
  const has = opts.has ?? propsOn(editor, targets).length > 0;
  const rows: HTMLElement[] = [];

  const mode = opts.modes ? state.mode : 'scatter';
  if (opts.modes) {
    const MODES: [ScatterMode, string, string][] = [
      ['scatter', '◌ Scatter', 'Drag a circle over an area: groups are laid inside it (Space rerolls under it)'],
      ['stamp', '✚ Stamp', 'Click to place one group; drag to turn it; , and . turn it 15°; M mirrors it'],
      ['line', '╱ Line', 'Drag a stroke, or click a start and an end: a line of cover along it; M puts it on the other side'],
      ['seat', '⤓ Settle', 'Brush over props (yours or scattered) to seat them on the ground'],
      ['nudge', '✥ Nudge', 'Brush over props to turn and shift each a little'],
    ];
    rows.push(h('div.seg.prop-modes', {}, ...MODES.filter(([id]) => !(id === 'line' && state.preset === 'arcticrocks')).map(([id, label, title]) => {
      const b = h('button', { title, onclick: () => { state.mode = id; if (id === 'line' && state.shape === 'round') state.shape = 'any'; state.comp = ''; editor.emit('scatterpreview'); changed(); } }, label);
      b.classList.toggle('active', state.mode === id);
      b.setAttribute('aria-pressed', String(state.mode === id));
      return b;
    })));
  }
  if (mode === 'seat' || mode === 'nudge') return [...rows, ...adjustControls(editor, mode, changed)];
  const presets = h('div.prop-presets', {}, ...PROP_PRESETS.map((p) => {
    const b = h('button.prop-preset', {
      title: p.hint, 'aria-pressed': String(p.id === state.preset),
      onclick: () => { state.preset = p.id; state.comp = ''; if (p.id === 'arcticrocks' && (state.mode === 'scatter' || state.mode === 'line')) state.mode = 'stamp'; editor.emit('scatterpreview'); changed(); },
    }, h('span.prop-icon', {}, p.icon), h('span.prop-name', {}, p.label));
    b.classList.toggle('active', p.id === state.preset);
    return b;
  }));
  rows.push(presets, h('p.hint', {}, preset.hint));

  const amount = h('input', { type: 'range', min: '0.1', max: String(MAX_AMOUNT), step: '0.05', value: String(state.amount) }) as HTMLInputElement;
  const amountNum = h('input.prop-num', { type: 'number', min: '0.1', max: String(MAX_AMOUNT), step: '0.05', value: String(state.amount), title: 'Amount' }) as HTMLInputElement;
  const amountLabel = h('span.muted', {}, `${state.amount}×`);
  const setAmount = (v: number) => {
    state.amount = Math.max(0.1, Math.min(MAX_AMOUNT, Math.round(v * 20) / 20));
    amount.value = String(state.amount);
    amountNum.value = String(state.amount);
    amountLabel.textContent = `${state.amount}×`;
    editor.emit('scatterpreview');
    if (live) run();
  };
  amount.onpointerdown = () => {
    if (!live) return;
    drag.depth = editor.history.depth;
    drag.busy = true;
    const up = () => {
      window.removeEventListener('pointerup', up);
      drag.busy = false;
      editor.history.squash(drag.depth, `Scatter props (${propPreset(state.preset).label}, amount)`);
      changed();
    };
    window.addEventListener('pointerup', up);
  };
  amount.oninput = () => setAmount(Number(amount.value));
  amountNum.addEventListener('change', () => { setAmount(Number(amountNum.value) || 1); amountNum.blur(); changed(); });
  const rocks = preset.id === 'arcticrocks';
  if (!rocks || mode === 'scatter') {
  rows.push(h('div.row', { title: 'Sets of props against walls and on the ground (more amount, more sets)' }, h('span', {}, 'Dressing'), amount, amountNum, amountLabel));
  rows.push(h('div.prop-quick', {}, ...[0.5, 1, 2, 3, 4].map((v) => h('button', {
    title: `Amount ${v}×`, onclick: () => { setAmount(v); changed(); },
  }, `${v}×`))));
  }

  // Cover: compositions of larger pieces on open ground (150–500 units across), a lane left between them.
  if (!opts.noCover && preset.cover) {
    if (mode === 'scatter') {
      const cover = h('input', { type: 'range', min: '0', max: String(MAX_AMOUNT), step: '0.25', value: String(state.cover) }) as HTMLInputElement;
      const coverLabel = h('span.muted', {}, state.cover ? `${state.cover}×` : 'off');
      cover.oninput = () => {
        state.cover = Number(cover.value);
        coverLabel.textContent = state.cover ? `${state.cover}×` : 'off';
        editor.emit('scatterpreview');
        if (live) run();
      };
      cover.onchange = changed;
      rows.push(h('div.row', { title: 'Cover: barricade lines, nests, container yards, wrecks and rubble piles, 150–500 units across, laid on open ground with a lane left between them' }, h('span', {}, 'Cover'), cover, coverLabel));
    }
    // arctic rocks: how big the rocks are and how tightly the small ones lie round the large
    if (preset.id === 'arcticrocks') {
      const SIZES = [0.6, 1, 1.6, 2.4, 3.4];
      const slider = (label: string, value: number, min: number, max: number, step: number, title: string, set: (v: number) => void, show: (v: number) => string) => {
        const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), title }) as HTMLInputElement;
        const shown = h('span.muted', {}, show(value));
        input.oninput = () => { const v = Number(input.value); set(v); shown.textContent = show(v); editor.emit('scatterpreview'); if (live) run(); };
        input.onchange = changed;
        rows.push(h('div.row', { title }, h('span', {}, label), input, shown));
      };
      const idx = Math.max(0, SIZES.findIndex((v) => v >= state.size - 1e-6));
      slider('Size', idx, 0, SIZES.length - 1, 1, 'How big the rocks are: the boulders, rocks and stones are each made at five sizes (the smallest stones and pebbles at fewer)', (v) => { state.size = SIZES[v]; }, (v) => `${SIZES[v]}×`);
      slider('Rubble', state.rubble, 0, 2, 0.25, 'How much broken rock lies round the foot (0: the rock alone)', (v) => { state.rubble = v; }, (v) => (v ? `${v}×` : 'none'));
      slider('Reach', state.spread, 0, 2, 0.1, 'How far out from the foot the small stones lie', (v) => { state.spread = Math.round(v * 10) / 10; }, (v) => (v <= 0.2 ? 'close' : v >= 1.6 ? 'wide' : `${(Math.round(v * 10) / 10).toFixed(1)}`));
      // which rock stands in the middle
      const picks = coverChoices(preset);
      if (!picks.some(([c]) => c.id === state.comp)) state.comp = 'rockCraggy';
      const rock = h('select', { title: 'Which rock stands in the middle' }, ...picks.map(([c]) => h('option', { value: c.id }, c.label))) as HTMLSelectElement;
      rock.value = state.comp;
      rock.onchange = () => { state.comp = rock.value; editor.emit('scatterpreview'); changed(); };
      rows.push(h('div.row', {}, h('span', {}, 'Rock'), rock));
    }
    // which kind of group: its shape, and one by name
    if (mode !== 'line' && !rocks) {
      const shapes: ['any' | 'linear' | 'round', string, string][] = [['any', 'Any', 'Lines and heaps'], ['linear', '╱ Linear', 'Barricade lines, hedgerows, ruined walls, checkpoints, container rows'], ['round', '◌ Round', 'Nests, rubble piles, crate stacks, wrecks, machinery']];
      rows.push(h('div.row', {}, h('span', {}, 'Shape'), h('div.seg', {}, ...shapes.map(([id, label, title]) => {
        const b = h('button', { title, onclick: () => { state.shape = id; state.comp = ''; editor.emit('scatterpreview'); changed(); } }, label);
        b.classList.toggle('active', state.shape === id);
        return b;
      }))));
    }
    if (!rocks) {
    const choices = coverChoices(preset, { shape: mode === 'line' ? 'linear' : state.shape }, mode === 'line' ? 'linear' : undefined);
    if (state.comp && !choices.some(([c]) => c.id === state.comp)) state.comp = '';
    const pickComp = h('select', { title: 'Lay this kind of group only' }, h('option', { value: '' }, 'Any of the theme'), ...choices.map(([c]) => h('option', { value: c.id }, `${c.label} (${c.height})`))) as HTMLSelectElement;
    pickComp.value = state.comp;
    pickComp.onchange = () => { state.comp = pickComp.value; editor.emit('scatterpreview'); changed(); };
    rows.push(h('div.row', {}, h('span', {}, 'Group'), pickComp));
    if (!choices.length) rows.push(h('p.hint', {}, 'This theme has no cover of that kind.'));
    }
    if (mode === 'scatter') rows.push(h('p.hint', {}, 'Cover groups are large: use a radius of 256 or more to see them.'));
  }
  if (mode !== 'scatter') {
    if (!rocks) {
    const mirror = h('button', { title: 'Flip the group to the other side (M)', 'aria-pressed': String(state.mirror), onclick: () => { state.mirror = !state.mirror; editor.emit('scatterpreview'); changed(); } }, state.mirror ? '⇋ Mirrored' : '⇋ Mirror') as HTMLButtonElement;
    mirror.classList.toggle('active', state.mirror);
    rows.push(h('div.row', {}, h('span', {}, 'Side'), mirror));
    }
    rows.push(h('p.hint', {}, mode === 'stamp'
      ? 'Click to place; drag from the spot to turn it (or , and . to turn 15°). The preview is what it lays.'
      : 'Drag a stroke, or click a start and then an end. Shift keeps it straight; Esc cancels. The pieces follow the stroke.'));
  }

  if (mode === 'scatter') {
    const turnSlider = h('input', { type: 'range', min: '0', max: '345', step: '15', value: String(state.turn), title: 'Turn the groups laid on open ground (, and . turn 15°)' }) as HTMLInputElement;
    const turnShown = h('span.muted', {}, `${state.turn}°`);
    turnSlider.oninput = () => { state.turn = Number(turnSlider.value); turnShown.textContent = `${state.turn}°`; editor.emit('scatterpreview'); };
    turnSlider.onchange = changed;
    rows.push(h('div.row', {}, h('span', {}, 'Rotate'), turnSlider, turnShown));
  }
  const radiusSlider = h('input', { type: 'range', min: '64', max: '1024', step: '32', value: String(state.radius) }) as HTMLInputElement;
  const radiusNum = h('input.prop-num', { type: 'number', min: '64', max: '1024', step: '32', value: String(state.radius), title: 'Brush radius in Hammer units' }) as HTMLInputElement;
  const setRadius = (v: number) => {
    state.radius = Math.max(64, Math.min(1024, Math.round(v / 32) * 32));
    radiusSlider.value = String(state.radius);
    radiusNum.value = String(state.radius);
    editor.emit('scatterpreview');
  };
  radiusSlider.oninput = () => setRadius(Number(radiusSlider.value));
  radiusSlider.onchange = changed;
  radiusNum.addEventListener('change', () => { setRadius(Number(radiusNum.value) || 256); radiusNum.blur(); });
  if (mode === 'scatter') rows.push(h('div.row', {}, h('span', {}, 'Radius'), radiusSlider, radiusNum));

  const seed = h('input.prop-num', { type: 'number', min: '1', step: '1', value: String(state.seed), title: 'Layout seed (click to edit)', disabled: state.lock }) as HTMLInputElement;
  seed.addEventListener('change', () => { state.seed = Math.max(1, Math.round(Number(seed.value) || 1)); editor.emit('scatterpreview'); if (targets.length) run(); seed.blur(); changed(); });
  const lock = h('button', {
    title: state.lock ? 'Layout locked: reroll is off' : 'Lock this layout while changing amount',
    'aria-pressed': String(state.lock),
    onclick: () => { state.lock = !state.lock; seed.disabled = state.lock; lock.textContent = state.lock ? '🔒' : '🔓'; lock.title = state.lock ? 'Layout locked: reroll is off' : 'Lock this layout while changing amount'; lock.setAttribute('aria-pressed', String(state.lock)); changed(); },
  }, state.lock ? '🔒' : '🔓');
  const reroll = h('button', {
    title: 'Another layout of the same preset (applies it)', disabled: state.lock,
    onclick: () => { if (opts.reroll) opts.reroll(); else rerollScatter(editor, targets); seed.value = String(state.seed); changed(); },
  }, '🎲 Reroll');
  rows.push(h('div.row', {}, h('span', {}, 'Layout'), seed, lock, reroll, h('span.muted', {}, `#${state.seed}`)));

  const preview = h('input', { type: 'checkbox', checked: state.preview, title: 'Show ghost boxes where the props would go' }) as HTMLInputElement;
  preview.addEventListener('change', () => { state.preview = preview.checked; editor.emit('scatterpreview'); changed(); });
  rows.push(h('label.check', {}, preview, ' Preview placements'));

  const kinds = { wall: 0, floor: 0 };
  for (const t of targets) {
    const k = faceKind(t.normal);
    if (k) kinds[k]++;
  }
  rows.push(opts.summaryEl ?? h('p.hint', {}, `${targets.length} face${targets.length === 1 ? '' : 's'}: ${kinds.wall} wall, ${kinds.floor} floor`));

  rows.push(h('div.row', { style: { marginTop: '6px' } },
    h('button', {
      title: 'Select the scattered props here as one group (A with the brush tool)',
      onclick: () => { const n = opts.onSelect?.() ?? 0; toast(editor.container, n ? `${n} scattered prop${n === 1 ? '' : 's'} selected` : 'No scattered props here', 1600); },
    }, '🎯 Select props')));

  if (!opts.compact) {
    const hasAny = has || !!editor.doc.entities.some((e) => e.get(PROPS_KEY));
    rows.push(h('div.row', { style: { marginTop: '6px' } },
      h('button.primary', { disabled: !targets.length, onclick: run }, `${has ? 'Reapply on' : 'Scatter on'} ${targets.length} face${targets.length === 1 ? '' : 's'}`),
      has ? h('button', { onclick: () => { toast(editor.container, `${removeScatter(editor, targets)} removed`); editor.emit('selection'); } }, `Remove props${opts.count ? ` (${opts.count})` : ''}`) : null,
      !has && hasAny ? h('button', { title: 'No props on these faces yet', disabled: true }, 'Remove props') : null));
  }
  return rows;
}

/** The compact version for the active tool's options panel: click or drag to lay what the preview shows. */
export function scatterToolOptions(editor: Editor, render: () => void): HTMLElement[] {
  const tool = editor.tools.tools.scatter as unknown as { summaryEl: HTMLElement; selectUnderBrush: () => number; rerollUnderBrush: () => number };
  return scatterControls(editor, [], () => {}, render, { compact: true, modes: true, summaryEl: tool.summaryEl, onSelect: () => tool.selectUnderBrush(), reroll: () => void tool.rerollUnderBrush() });
}

/** The Selection panel's "Scatter props" section (also used by fences through `PropOwner`). */
export interface PropOwner {
  key: string;
  current: PropSettings | null;
  apply: (s: PropSettings) => number;
  remove: () => void;
}

export function propSection(editor: Editor, targets: () => DressTarget[], owner?: PropOwner): HTMLElement {
  if (owner && owner.key !== state.synced) {
    state.synced = owner.key;
    if (owner.current) Object.assign(state, owner.current);
  }
  const faces = targets();
  const existing = propsOn(editor, faces).length;
  const run = () => {
    if (owner) {
      const n = owner.apply(scatterSettings());
      toast(editor.container, n ? `${n} prop${n === 1 ? '' : 's'} placed; kept with the fence and laid again when it changes` : 'Nothing fits these faces with this preset');
      return;
    }
    applyScatter(editor, faces);
  };
  const stored = owner?.current;
  return h('div.section.props', {},
    h('h3', {}, 'Scatter props'),
    h('p.hint', {}, owner
      ? 'Groups of props laid by what each surface is. The fence keeps the scatter and lays it again (same layout) whenever it is rebuilt.'
      : 'Groups of props laid by what each surface is. Applying again replaces what was put here before (one undo step).'),
    stored ? h('div.muted', {}, `Kept with the fence: ${propPreset(stored.preset).icon} ${propPreset(stored.preset).label}, ${stored.amount}×, layout #${stored.seed}`) : null,
    ...scatterControls(editor, faces, run, () => editor.emit('selection'), {
      noCover: !!owner,
      live: existing > 0 || !!stored, has: existing > 0 || !!stored, count: existing,
      onSelect: () => { const props = propsOn(editor, faces); editor.selection.set([], props); return props.length; },
    }),
    h('p.hint', {}, `Scattered props in the map: ${scatteredCount(editor)}.`),
  );
}
