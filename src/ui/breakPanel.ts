import type { Editor } from '../editor.ts';
import type { MapSolid } from '../vmf/map.ts';
import { h, toast } from './dom.ts';
import { BREAK_PRESETS, presetsFor, type BreakPresetId, type MaterialProfile } from '../gen/brushBreak.ts';
import { breakSolids, breakable, brushStyle, isBroken } from '../edit/breakBrush.ts';

const state: { preset: BreakPresetId; amount: number; seed: number; synced: string } = { preset: 'stepped', amount: 1, seed: 1, synced: '' };
/** A drag of the Amount slider: breaking again as it moves, one undo step when it lets go. */
const drag = { busy: false, depth: 0 };
export const breakPanelBusy = (): boolean => drag.busy;

/** A stored break: what a fence lays again on its walls after each rebuild. */
export interface BreakSettings { preset: BreakPresetId; seed: number; amount: number }

/**
 * Where a break is kept, for owners that rebuild their brushes (a brush fence): the panel starts from `current`, `apply`
 * stores settings and breaks (returning how many pieces came of it), `remove` takes the break away.
 */
export interface BreakOwner {
  key: string;
  current: BreakSettings | null;
  apply: (s: BreakSettings) => number;
  remove: () => void;
}

const STYLE_HINT: Record<MaterialProfile['style'], string> = {
  masonry: 'breaks along its mortar joints, block by block',
  concrete: 'breaks in jagged chunks',
  stone: 'breaks in rough chunks',
  wood: 'breaks along its planks',
};

/**
 * The Selection panel's "Break brush" section: presets that suit the brush's material (blocks and bricks along their
 * joints, concrete jagged, wood along its planks), how much, a seed. Pieces replace the brush (convex, every new plane
 * on whole units, nothing thinner than 2 units); a break done this session is laid again from the brush it came from.
 */
export function breakSection(editor: Editor, solids: MapSolid[], owner?: BreakOwner): HTMLElement | null {
  const usable = solids.filter(breakable);
  if (!usable.length) return null;
  const profile = brushStyle(editor, usable[0]);
  const presets = presetsFor(profile.style);
  if (owner && owner.key !== state.synced) {
    state.synced = owner.key;
    if (owner.current) Object.assign(state, { preset: owner.current.preset, seed: owner.current.seed, amount: owner.current.amount });
  }
  if (!presets.some((p) => p.id === state.preset)) state.preset = presets[0].id;
  const again = owner ? !!owner.current : isBroken(usable);
  const run = (quiet = false) => {
    if (owner) {
      const n = owner.apply({ preset: state.preset, seed: state.seed, amount: state.amount });
      if (!quiet) toast(editor.container, n ? `${n} pieces; kept with the fence and laid again when it changes` : 'Nothing to break here');
      return;
    }
    const r = breakSolids(editor, editor.selection.allSolids(), state.preset, state.seed, state.amount);
    if (quiet) return;
    toast(editor.container, r.broken
      ? `${r.broken} brush${r.broken === 1 ? '' : 'es'} → ${r.pieces} piece${r.pieces === 1 ? '' : 's'}${r.rubble ? ` + ${r.rubble} rubble` : ''}${r.notes.length ? ` (${r.notes[0]})` : ''}`
      : r.notes[0] ?? 'Nothing to break here');
  };
  const amount = h('input', { type: 'range', min: '0.25', max: '2', step: '0.05', value: String(state.amount), style: { flex: '1' } }) as HTMLInputElement;
  const amountLabel = h('span.muted', {}, `${state.amount}×`);
  amount.onpointerdown = () => {
    if (!again) return;
    drag.busy = true;
    drag.depth = editor.history.depth;
    const up = () => {
      window.removeEventListener('pointerup', up);
      drag.busy = false;
      editor.history.squash(drag.depth, 'Break brush (amount)');
      editor.emit('selection');
    };
    window.addEventListener('pointerup', up);
  };
  amount.oninput = () => {
    state.amount = Number(amount.value);
    amountLabel.textContent = `${state.amount}×`;
    if (again) run(true);
  };
  const preset = BREAK_PRESETS.find((p) => p.id === state.preset)!;
  const stored = owner?.current;
  return h('div.section.break', {},
    h('h3', {}, 'Break brush'),
    h('div.muted', {}, `Material: ${profile.label}, ${STYLE_HINT[profile.style]}.`),
    stored ? h('div.muted', {}, `Kept with the fence: ${BREAK_PRESETS.find((p) => p.id === stored.preset)?.label ?? stored.preset}, ${stored.amount}×, layout #${stored.seed}`) : null,
    h('div.seg', {}, ...presets.map((p) => h((p.id === state.preset ? 'button.active' : 'button') as 'button', {
      title: p.hint, onclick: () => { state.preset = p.id; if (again) run(); else editor.emit('selection'); },
    }, `${p.icon} ${p.label}`))),
    h('p.hint', {}, preset.hint),
    h('div.row', {}, h('span', {}, 'Amount'), amount, amountLabel),
    h('div.row', {},
      h('span', {}, 'Layout'),
      h('button', { title: 'Another break of the same preset (applies it)', onclick: () => { state.seed = Math.floor(Math.random() * 1e6) + 1; run(); } }, '🎲 Reroll'),
      h('span.muted', {}, `#${state.seed}`)),
    h('div.row', { style: { marginTop: '6px' } },
      h('button.primary', { onclick: () => run() }, again ? 'Break again' : owner ? 'Break the walls' : `Break ${usable.length} brush${usable.length === 1 ? '' : 'es'}`),
      owner && stored ? h('button', { onclick: () => { owner.remove(); toast(editor.container, 'Break removed from the fence'); } }, 'Mend') : null),
    h('p.hint', {}, owner
      ? 'The fence keeps the break and lays it again (same layout) whenever it is rebuilt. Every piece is convex, every new plane on whole units, nothing thinner than 2 units.'
      : again ? 'These pieces came from a break: changing the preset, amount or layout lays another break of the original brush.'
        : 'Every piece convex, every new plane on whole units, nothing thinner than 2 units; seams between pieces are nodraw, broken faces keep the material and its alignment.'),
  );
}
