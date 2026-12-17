import type { Editor } from '../editor.ts';
import type { ToolName } from '../edit/tools.ts';
import { copySelection, deleteSelection, duplicateSelection, pasteClipboard, rotateEntities, tieToEntity } from '../edit/actions.ts';
import { isFlightKey, isGamePanKey, isTyping } from '../render/cameraControls.ts';
import { deletePoi, duplicatePoi, selectedPois, turnPoi } from '../gen/poi/action.ts';
import { deleteBlock, duplicateBlock, selectedBlocks, turnBlock } from '../gen/buildingAction.ts';
import { deleteRooms, selectedRooms } from '../gen/rooms/action.ts';
import { deleteStairs, duplicateStairs, selectedStairs } from '../gen/stairsAction.ts';
import { deleteFence, duplicateFence, selectedFences } from '../gen/fenceAction.ts';
import { h, toast } from './dom.ts';
import { tip } from './tooltip.ts';
import { mountGenerateButton } from './generateMenu.ts';
import { scatteredCount } from '../edit/props.ts';

/** The rail's tools. Roads, powerlines and points of interest are in the Generate menu below them (keys O, 9, P). */
const TOOLS: { name: ToolName; icon: string; short: string; label: string; key: string }[] = [
  { name: 'select', icon: '⬚', short: 'Select', label: 'Select & move', key: '1' },
  { name: 'block', icon: '▣', short: 'Block', label: 'Block: drag on a surface to create a brush', key: '2' },
  { name: 'paint', icon: '🖌', short: 'Paint', label: 'Paint: click a face (Shift: whole brush, Ctrl: pick material)', key: '3' },
  { name: 'entity', icon: '⚑', short: 'Entity', label: 'Entity: click to place the class chosen in the Entities tab', key: '4' },
  { name: 'kit', icon: '⚔', short: 'Kit', label: 'Lambda Wars kit: click to place the kit chosen in the Mission tab', key: '5' },
  { name: 'decal', icon: '◩', short: 'Decal', label: 'Decal: click a surface to place a decal or overlay (choose it in the tool options)', key: '6' },
  { name: 'scatter', icon: '✦', short: 'Props', label: 'Scatter props: drag a radius brush over surfaces to dress them', key: '7' },
  { name: 'ground', icon: '⛰', short: 'Ground', label: 'Ground: paint and sculpt terrain', key: '8' },
  { name: 'street', icon: '🛣', short: 'Streets', label: 'Streets: lay a street network as displacements, with its lots and the props along it', key: 'y' },
  { name: 'capture', icon: '⚑', short: 'Capture', label: 'Capture areas: shape the areas that are captured by a flag (Annihilation maps)', key: 'v' },
  { name: 'sound', icon: '🔊', short: 'Sound', label: 'Sound: place soundscape zones and local sounds', key: '0' },
  { name: 'cinema', icon: '🎬', short: 'Cinema', label: 'Cinema: paths, particles and screens (camera shots and atmosphere are in the Cinema tab)', key: 'c' },
];
/** Grid sizes in Hammer units: [ and ] step through them, the status bar lists them. */
export const GRIDS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];
/** Left tool palette, grid size, undo/redo, and the global keyboard shortcuts. */
export function setToolButtons(editor: Editor, name: ToolName): void {
  editor.tools.set(name);
  editor.emit('toolchange');
}

export function mountToolbar(editor: Editor, bar: HTMLElement, hooks: { hoverPoint: () => import('three').Vector3 | null; help: () => void }): void {
  const buttons = new Map<ToolName, HTMLButtonElement>();
  const setTool = (name: ToolName) => {
    editor.tools.set(name);
    editor.emit('toolchange');
  };
  const syncTool = () => {
    for (const [n, b] of buttons) {
      const on = n === editor.tools.current.name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const badge = buttons.get('scatter')?.querySelector<HTMLElement>('.tool-badge');
    if (badge) {
      const n = scatteredCount(editor);
      badge.textContent = n > 99 ? '99+' : String(n);
      badge.hidden = n === 0;
    }
  };
  editor.on('toolchange', syncTool);
  editor.on('document', syncTool);
  editor.on('history', syncTool);

  bar.append(h('div.rail-cap', {}, 'Tools'));
  for (const t of TOOLS) {
    // Q picks the Select tool too, as in Unity.
    const b = h('button', {
      ...tip(t.label, `${t.name === 'select' ? 'Q ' : ''}${t.key.toUpperCase()}`),
      'aria-pressed': 'false',
      onclick: () => setTool(t.name),
    }, h('span.tool-icon', {}, t.icon), h('span.tool-label', {}, t.short));
    if (t.name === 'scatter') b.append(h('span.tool-badge', { hidden: true }));
    buttons.set(t.name, b);
    bar.append(b);
  }
  syncTool();
  // Everything the editor builds, in one menu (G).
  const genBtn = mountGenerateButton(editor);
  bar.append(h('div.rail-div'), h('div.rail-cap', {}, 'Generate'), genBtn);

  const sel = editor.tools.select;
  const gizmo = (icon: string, short: string, label: string, key: string, mode: 'translate' | 'scale' | 'rotate') =>
    h('button', { ...tip(label, key), 'aria-pressed': 'false', onclick: () => sel.setMode(mode) },
      h('span.tool-icon', {}, icon), h('span.tool-label', {}, short));
  const move = gizmo('✥', 'Move', 'Gizmo: move', 'W', 'translate');
  const resize = gizmo('⤡', 'Resize', 'Gizmo: resize brushes', 'R', 'scale');
  const rotate = gizmo('⟳', 'Rotate', 'Gizmo: rotate in steps', 'E', 'rotate');
  const syncMode = () => {
    for (const [b, on] of [[move, sel.mode === 'translate'], [resize, sel.mode === 'scale'], [rotate, sel.mode === 'rotate']] as const) {
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  editor.on('toolchange', syncMode);
  syncMode();

  const gridIcon = h('span.tool-icon', { style: { fontSize: '11px' } }, String(editor.grid));
  const grid = h('button', { ...tip('Grid size: click to cycle', '[ ]'), 'aria-pressed': 'false' }, gridIcon, h('span.tool-label', {}, 'Grid'));
  const syncGrid = () => (gridIcon.textContent = String(editor.grid));
  const stepGrid = (d: number) => {
    const i = Math.max(0, Math.min(GRIDS.length - 1, GRIDS.indexOf(editor.grid) + d));
    editor.setGrid(GRIDS[i]);
    toast(editor.container, `Grid ${editor.grid}`, 900);
  };
  grid.addEventListener('click', () => editor.setGrid(GRIDS[(GRIDS.indexOf(editor.grid) + 1) % GRIDS.length]));
  editor.on('grid', syncGrid);
  syncGrid();

  const util = (icon: string, short: string, label: string, key: string | undefined, onclick: () => void) =>
    h('button', { ...tip(label, key), 'aria-pressed': 'false', onclick }, h('span.tool-icon', {}, icon), h('span.tool-label', {}, short));
  const undo = util('↶', 'Undo', 'Undo', 'Ctrl+Z', () => editor.undo());
  const redo = util('↷', 'Redo', 'Redo', 'Ctrl+Y', () => editor.redo());
  // Names beside the icons: on in a wide window until the button is used, then as it was left.
  const saved = localStorage.getItem('she.railLabels');
  const setLabels = (on: boolean) => {
    document.body.classList.toggle('rail-labels', on);
    labels.setAttribute('aria-pressed', String(on));
    labels.classList.toggle('active', on);
    bar.scrollTop = 0;
  };
  const labels = util('Aa', 'Labels', 'Show or hide the names beside the tools and panels', undefined, () => {
    const on = !document.body.classList.contains('rail-labels');
    localStorage.setItem('she.railLabels', on ? '1' : '0');
    setLabels(on);
  });
  setLabels(saved === null ? window.innerWidth >= 1280 : saved === '1');
  const helpBtn = util('?', 'Help', 'Keyboard shortcuts', '?', () => hooks.help());
  const syncHistory = () => {
    undo.disabled = !editor.history.canUndo;
    redo.disabled = !editor.history.canRedo;
  };
  // The History panel listens for 'history'.
  editor.history.onChange = () => {
    syncHistory();
    editor.emit('history');
  };
  editor.on('document', syncHistory);
  syncHistory();

  bar.append(
    h('div.rail-div'), h('div.rail-cap', {}, 'Gizmos'), move, resize, rotate,
    h('div', { style: { flex: '1' } }),
    h('div.rail-cap', {}, 'View'), grid, undo, redo, labels, helpBtn,
  );

  const focus = () => {
    const b = editor.selection.isEmpty ? editor.world.bounds() : editor.selection.bounds();
    if (!b.isEmpty()) editor.frameBox(b);
  };

  window.addEventListener('keydown', (e) => {
    if (isTyping(e)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    // While the right mouse button is held these keys fly the camera, as in Unity; in Game view WASD and arrows pan.
    if (!ctrl && isFlightKey(e) && (editor.controls.isLooking || editor.topView.panning || (editor.layout === 'game' && isGamePanKey(e)))) return;
    // Shift+Z maximises a quad pane (quadView.ts).
    if (!ctrl && e.shiftKey && e.code === 'KeyZ') return;
    const k = e.key.toLowerCase();
    // Selected POI handles act for their whole POI.
    const pois = selectedPois(editor);
    if (pois.length && poiKey(k, ctrl)) {
      if (k === 'delete' || k === 'backspace') editor.history.group(pois.length > 1 ? 'Delete POIs' : 'Delete POI', () => pois.forEach((p) => deletePoi(editor, p)));
      else if (k === 'd' && pois.length === 1) duplicatePoi(editor, pois[0]);
      else if (k === 'c') toast(editor.container, 'POIs are copied with Ctrl+D (duplicate)', 1800);
      else if (k === ',' || k === '.') editor.history.group('Turn POI', () => pois.forEach((p) => turnPoi(editor, p, k === ',' ? 1 : -1)));
      editor.emit('poi');
      e.preventDefault();
      return;
    }
    // Selected building handles act for their whole block.
    const blocks = selectedBlocks(editor);
    if (blocks.length && poiKey(k, ctrl)) {
      const many = blocks.length > 1 ? 'blocks of buildings' : 'buildings';
      if (k === 'delete' || k === 'backspace') editor.history.group(`Delete ${many}`, () => blocks.forEach((b) => deleteBlock(editor, b)));
      else if (k === 'd' && blocks.length === 1) duplicateBlock(editor, blocks[0]);
      else if (k === 'c') toast(editor.container, 'Blocks of buildings are copied with Ctrl+D (duplicate)', 1800);
      else if (k === ',' || k === '.') editor.history.group(`Turn ${many}`, () => blocks.forEach((b) => turnBlock(editor, b, k === ',' ? 1 : -1)));
      e.preventDefault();
      return;
    }
    // Selected stairs handles: Delete removes the stairs, Ctrl+D duplicates them.
    const stairs = selectedStairs(editor);
    if (stairs.length && (k === 'delete' || k === 'backspace' || (ctrl && k === 'd' && stairs.length === 1))) {
      if (k === 'd') duplicateStairs(editor, stairs[0]);
      else editor.history.group('Delete stairs', () => stairs.forEach((s) => deleteStairs(editor, s)));
      e.preventDefault();
      return;
    }
    // Selected fence handles: Delete removes the fence (the Select tool's pins take Delete first for a picked point),
    // Ctrl+D duplicates it.
    const fences = selectedFences(editor);
    if (fences.length && (k === 'delete' || k === 'backspace' || (ctrl && k === 'd' && fences.length === 1))) {
      if (k === 'd') duplicateFence(editor, fences[0]);
      else editor.history.group('Delete fence', () => fences.forEach((f) => deleteFence(editor, f)));
      e.preventDefault();
      return;
    }
    // Selected interior building handles: Delete removes the whole building.
    const rooms = selectedRooms(editor);
    if (rooms.length && (k === 'delete' || k === 'backspace')) {
      editor.history.group('Delete interior building', () => rooms.forEach((r) => deleteRooms(editor, r)));
      e.preventDefault();
      return;
    }
    if (ctrl && k === 'z' && !e.shiftKey) editor.undo();
    else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) editor.redo();
    else if (ctrl && k === 'd') duplicateSelection(editor);
    else if (ctrl && k === 't') tieToEntity(editor, 'trigger_once');
    else if (ctrl && k === 'c') { const n = copySelection(editor); if (n) toast(editor.container, `Copied ${n} object${n > 1 ? 's' : ''}`, 1200); }
    else if (ctrl && k === 'v') pasteClipboard(editor, hooks.hoverPoint());
    else if (ctrl) return;
    else if (k === 'delete' || k === 'backspace') deleteSelection(editor);
    else if (k === 'escape') editor.selection.clear();
    else if (k === 'q') setTool('select');
    else if (k === 'w') sel.setMode('translate');
    else if (k === 'e') sel.setMode('rotate');
    else if (k === 'r') sel.setMode('scale');
    else if (k === 'f') focus();
    else if (k === 't' && editor.layout !== 'quad') {
      if (e.shiftKey) editor.setLayout(editor.layout === 'game' ? '3d' : 'game');
      else editor.setView3dOrTop(editor.view === 'top' ? '3d' : 'top');
    }
    else if (k === 'h') editor.hideSelection();
    else if (k === 'u') editor.unhideAll();
    else if (e.key === '?') hooks.help();
    else if (k === '[') stepGrid(-1);
    else if (k === ']') stepGrid(1);
    else if (k === ',') rotateEntities(editor, e.shiftKey ? 90 : 15);
    else if (k === '.') rotateEntities(editor, e.shiftKey ? -90 : -15);
    else {
      const t = TOOLS.find((t) => t.key === e.key);
      if (!t) return;
      setTool(t.name);
    }
    e.preventDefault();
  });
}

/** Keys that act on a whole POI or block of buildings when its handle is selected. */
function poiKey(k: string, ctrl: boolean): boolean {
  return ctrl ? k === 'd' || k === 'c' : k === 'delete' || k === 'backspace' || k === ',' || k === '.';
}
