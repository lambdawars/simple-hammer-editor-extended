import type { Editor } from '../editor.ts';
import { h, toast } from './dom.ts';
import { DRESS_PRESETS, MAX_INTENSITY, dressPreset } from '../gen/dressing.ts';
import { MAX_OVERLAYS } from '../edit/overlays.ts';
import { applyDressing, dressingOn, overlayCount, removeDressing, type DressSettings, type DressTarget } from '../edit/dress.ts';

/** What the panel was last set to (kept while the selection changes). */
const state = { preset: 'weathered', intensity: 1, seed: 1, synced: '' };

/** A drag of the Amount slider: re-laying as it moves, merged into one undo step when it lets go. */
const drag = { busy: false, running: false, again: false, depth: 0, done: Promise.resolve() };

/** While the Amount slider is dragged the Selection panel must not rebuild (it would take the slider away). */
export const dressPanelBusy = (): boolean => drag.busy;

/**
 * Where the dressing is kept, for owners that rebuild their brushes (a fence): the panel starts from `current`,
 * `apply` stores settings and lays them (returning how many were placed), `remove` takes them away.
 */
export interface DressOwner {
  key: string;
  current: DressSettings | null;
  apply: (s: DressSettings) => number;
  remove: () => void;
}

/**
 * The Selection panel's "Dress surfaces" section: a preset, how much of it, a seed to reroll the layout; Apply lays
 * the decals and overlays on the faces (`targets`), replacing what an earlier Apply put there.
 */
export function dressSection(editor: Editor, targets: () => DressTarget[], owner?: DressOwner): HTMLElement {
  if (owner && owner.key !== state.synced) {
    state.synced = owner.key;
    if (owner.current) Object.assign(state, { preset: owner.current.preset, seed: owner.current.seed, intensity: owner.current.intensity });
  }
  const faces = targets();
  const existing = dressingOn(editor, faces).length;
  const preset = dressPreset(state.preset);
  const settings = (): DressSettings => ({ preset: state.preset, seed: state.seed, intensity: state.intensity });
  const run = async () => {
    if (owner) {
      const n = owner.apply(settings());
      toast(editor.container, n ? `${n} placed; kept with the fence and laid again when it changes` : 'Nothing fits these faces with this preset');
      return;
    }
    const r = await applyDressing(editor, targets(), state.preset, state.seed, state.intensity);
    const made = r.overlays + r.decals;
    toast(editor.container, made
      ? `${made} placed (${r.overlays} overlay${r.overlays === 1 ? '' : 's'}${r.decals ? `, ${r.decals} decal${r.decals === 1 ? '' : 's'}` : ''})${r.removed ? `, ${r.removed} replaced` : ''}${r.capped ? `; ${r.capped} left out: the map's ${MAX_OVERLAYS}-overlay limit` : ''}`
      : 'Nothing fits these faces with this preset');
  };
  const remove = () => {
    if (owner) { owner.remove(); toast(editor.container, 'Dressing removed from the fence'); return; }
    const n = removeDressing(editor, targets());
    toast(editor.container, `${n} removed`);
  };
  const presetButtons = h('div.seg', {}, ...DRESS_PRESETS.map((p) => h((p.id === state.preset ? 'button.active' : 'button') as 'button', {
    title: p.hint, onclick: () => { state.preset = p.id; editor.emit('selection'); },
  }, `${p.icon} ${p.label}`)));
  const amount = h('input', { type: 'range', min: '0.1', max: String(MAX_INTENSITY), step: '0.05', value: String(state.intensity), style: { flex: '1' } }) as HTMLInputElement;
  const amountLabel = h('span.muted', {}, `${state.intensity}×`);
  // With dressing on the faces the slider lays it again as it moves (more amount only adds); one drag is one undo step.
  const live = existing > 0 || !!owner?.current;
  amount.onpointerdown = () => {
    if (!live) return;
    drag.depth = editor.history.depth;
    drag.busy = true;
    const up = () => {
      window.removeEventListener('pointerup', up);
      drag.busy = false;
      void drag.done.then(() => { editor.history.squash(drag.depth, `Dress surfaces (${dressPreset(state.preset).label}, amount)`); editor.emit('selection'); });
    };
    window.addEventListener('pointerup', up);
  };
  amount.oninput = () => {
    state.intensity = Number(amount.value);
    amountLabel.textContent = `${state.intensity}×`;
    if (!live) return;
    // one at a time, always the latest amount
    if (drag.running) { drag.again = true; return; }
    const step = async (): Promise<void> => {
      drag.running = true;
      do {
        drag.again = false;
        if (owner) owner.apply(settings());
        else await applyDressing(editor, targets(), state.preset, state.seed, state.intensity);
      } while (drag.again);
      drag.running = false;
    };
    drag.done = step();
  };
  const used = overlayCount(editor);
  const stored = owner?.current;
  const hasDressing = existing > 0 || !!stored;
  return h('div.section.dress', {},
    h('h3', {}, 'Dress surfaces'),
    h('p.hint', {}, owner
      ? 'Decals and overlays laid by rule to break up the wall: runoff from the top, grime along the base, art at eye level. The fence keeps the dressing and lays it again (same layout) whenever it is rebuilt.'
      : 'Decals and overlays laid by rule to break up repeating walls and floors: runoff from the top, grime along the base, art at eye level, stains on floors. Applying again replaces what was put here before (one undo step).'),
    stored ? h('div.muted', {}, `Kept with the fence: ${dressPreset(stored.preset).icon} ${dressPreset(stored.preset).label}, ${stored.intensity}×, layout #${stored.seed}`) : null,
    presetButtons,
    h('p.hint', {}, preset.hint),
    h('div.row', {}, h('span', {}, 'Amount'), amount, amountLabel),
    h('div.row', {},
      h('span', {}, 'Layout'),
      h('button', { title: 'Another layout of the same preset (applies it)', onclick: () => { state.seed = Math.floor(Math.random() * 1e6) + 1; void run(); } }, '🎲 Reroll'),
      h('span.muted', {}, `#${state.seed}`)),
    h('div.row', { style: { marginTop: '6px' } },
      h('button.primary', { disabled: !faces.length, onclick: () => void run() }, `Dress ${faces.length} face${faces.length === 1 ? '' : 's'}`),
      hasDressing ? h('button', { onclick: remove }, `Remove dressing${existing ? ` (${existing})` : ''}`) : null),
    h('p.hint', {}, `Overlays in the map: ${used} of ${MAX_OVERLAYS}.`),
  );
}
