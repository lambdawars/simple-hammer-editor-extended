/** The 3D skybox window: what lies on each side of the map, made at full size around it (src/gen/skybox3d.ts). */
import type { Editor } from '../editor.ts';
import { h, toast } from './dom.ts';
import { edgeLine } from '../gen/playArea.ts';
import { BACKDROPS, SIDES, addSkybox, generatedScenery, skyboxSpec, type Backdrop, type Side, type SkyboxSpec } from '../gen/skybox3d.ts';

export function mountSkyboxDialog(editor: Editor): { open(): void; close(): void } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal.skybox');
  backdrop.append(dialog);
  document.body.append(backdrop);
  let spec: SkyboxSpec = { sides: { n: 'forest', e: 'forest', s: 'forest', w: 'forest' }, seed: 1 };

  const close = () => { backdrop.hidden = true; window.removeEventListener('keydown', onKey, true); };
  const onKey = (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Escape') close(); };

  /** Takes away what was generated (what was made by hand stays), and lays the scenery again if asked. */
  const apply = (lay: boolean) => {
    const line = edgeLine(editor.doc);
    const old = generatedScenery(editor.doc);
    if (lay && !line) { toast(editor.container, 'The map is empty: there is no edge to lay a skybox round'); return; }
    if (!lay && !old.solids.length && !old.entities.length) {
      close();
      toast(editor.container, 'No 3D skybox to remove', 2600);
      return;
    }
    editor.history.group(lay ? 'Make 3D skybox' : 'Remove 3D skybox', () => {
      if (old.solids.length || old.entities.length) editor.history.remove('', old.solids, old.entities);
      const made = lay ? addSkybox(editor.doc, spec, line) : null;
      if (made) {
        for (const e of made.entities) e.reload();
        editor.history.added('', made.solids, made.entities);
      }
    });
    editor.changed();
    close();
    toast(editor.container, lay ? 'Skybox made at full size round the map; it is shrunk when you compile' : 'Skybox removed', 4000);
  };

  function render(): void {
    const pick = (label: string, value: Backdrop | '', set: (v: Backdrop) => void) => h('div.layout-section', {}, h('b', {}, label),
      h('div.layout-row', {}, ...BACKDROPS.map(([id, name, title]) => {
        const b = h('button', { title, onclick: () => { set(id); render(); } }, name);
        b.classList.toggle('active', value === id);
        return b;
      })));
    const all = SIDES.every(([s]) => spec.sides[s] === spec.sides.n) ? spec.sides.n : '';
    dialog.replaceChildren(
      h('div.modal-head', {}, h('b', {}, '3D skybox'), h('button', { onclick: close, 'aria-label': 'Close' }, '✕')),
      h('p.hint', {}, 'Scenery past the edge of the map, shown here at full size and shrunk when compiled. Anything you move past the edge becomes part of it; only models made for skyboxes survive the shrink.'),
      pick('All sides', all, (v) => { spec.sides = { n: v, e: v, s: v, w: v }; }),
      ...SIDES.map(([side, name]: [Side, string]) => pick(name, spec.sides[side], (v) => { spec.sides[side] = v; })),
      h('div.layout-row', {},
        h('button', { onclick: () => { editor.setSkyboxVisible(!editor.skyboxShown); render(); }, title: 'Show or hide the 3D skybox scenery in the editor (it stays saved and compiled)' }, editor.skyboxShown ? 'Hide in view' : 'Show in view'),
        h('button', { onclick: () => { spec.seed++; apply(true); }, title: 'The same choice, arranged another way' }, '🎲 Another arrangement'),
        h('button', { onclick: () => apply(false) }, 'Remove'),
        h('button.primary', { onclick: () => apply(true) }, 'Make skybox')));
  }

  const open = () => {
    const kept = skyboxSpec(editor.doc);
    if (kept) spec = { sides: { ...kept.sides }, seed: kept.seed };
    backdrop.hidden = false;
    window.addEventListener('keydown', onKey, true);
    render();
  };
  backdrop.addEventListener('pointerdown', (e) => { if (e.target === backdrop) close(); });
  return { open, close };
}
