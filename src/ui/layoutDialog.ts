/**
 * The layout creator: sketch a rough map on a field sheet and watch it fill in. Draw the outline of an area and pick
 * what goes in it; brush areas bigger, erase, move. Bases, capture points and roads are suggested and can be moved or
 * changed. Everything to set sits beside the map, never over it. Create map builds the sketch into a new map to look at
 * and go on with in the editor.
 */
import type { Editor } from '../editor.ts';
import { h, toast } from './dom.ts';
import { buildMap, buildable } from '../layout/build.ts';
import { WORKSHOP_KEY } from '../workshop/build.ts';
import { BACKDROPS, type Backdrop } from '../gen/skybox3d.ts';
import {
  CELL, ENCLOSED, FILLS, ROAD_WIDTH, areaAt, areaById, cloneLayout, drawArea, emptyLayout, lineDistance, moveArea, newArea, paint, placePoints, refill,
  removeArea, reroll, rerollWalls, resize, rule, setRoad, stepSetup, strokeArea, surprise, tidy,
  type Area, type Arrange, type Edge, type Fill, type Layout, type Point, type Road, type RoadKind, type XY,
} from '../layout/model.ts';
import { grow, nothing, type Grown } from '../layout/fill.ts';
import { INSIDES } from '../layout/interiors.ts';
import { LOOKS, drawLayout, layoutShapes, type Look } from '../layout/view.ts';
import { HologramView } from '../minimap/hologram.ts';

type Kind = Exclude<Fill, 'none'>;
type Tool = 'draw' | 'brush' | 'erase' | 'move';
const TOOLS: [Tool, string, string][] = [
  ['draw', '✏ Draw', 'Draw round a piece of ground; click to choose an area (D)'],
  ['brush', '🖌 Grow', 'Brush an area bigger (B)'],
  ['erase', '⌫ Erase', 'Rub ground back to bare paper (E)'],
  ['move', '✋ Move', 'Drag an area, a base, a capture point or a road (V)'],
];
const KEYS: Record<string, Tool> = { d: 'draw', b: 'brush', e: 'erase', v: 'move' };

const STORE = 'she_layout6';
const save = (l: Layout) => { try { localStorage.setItem(STORE, JSON.stringify(l)); } catch { /* private window */ } };
function restore(): Layout | null {
  try {
    const l = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Layout | null;
    return l && Array.isArray(l.cells) && Array.isArray(l.areas) && l.show ? l : null;
  } catch { return null; }
}

const seed = () => Math.floor(Math.random() * 1e5);

/** The manner the sheet is drawn in: the mapper's choice, kept between visits. */
const LOOK = 'she_layout_look';
const savedLook = (): Look => { const v = localStorage.getItem(LOOK); return LOOKS.find(([id]) => id === v)?.[0] ?? 'poster'; };

/** A small picture of a filling, drawn as the sheet draws it. */
function sample(kind: Kind, look: Look): HTMLCanvasElement {
  const l = emptyLayout(2304);
  l.show = { roads: false, points: false };
  const a = newArea(l, kind, 0, 0, 7);
  a.edge = 'none';
  l.cells.fill(a.id);
  const c = h('canvas', { width: 192, height: 192 }) as HTMLCanvasElement;
  const g = grow(l);
  // (Edge to edge: the outline lies beyond the picture.)
  const far = 2000;
  for (const p of g.patches) p.rings = [[[-far, -far], [far, -far], [far, far], [-far, far]]];
  // (Lines twice as heavy as to scale, so that they can be made out this small.)
  const big = h('canvas', { width: 512, height: 512 }) as HTMLCanvasElement;
  drawLayout(big.getContext('2d')!, l, g, { small: true, look });
  c.getContext('2d')!.drawImage(big, 0, 0, 192, 192);
  return c;
}

export function mountLayoutDialog(editor: Editor): { open(): void; close(): void } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal.wide.layout');
  backdrop.append(dialog);
  document.body.append(backdrop);

  let layout: Layout = emptyLayout();
  let grown: Grown = nothing();
  let tool: Tool = 'draw';
  let kind: Kind = 'houses';
  let brush = 800;
  let selected: number | null = null;
  /** The stretch of road chosen (its two points). */
  let road: string | null = null;
  let view: HologramView | null = null;
  let in3d = true;
  const past: Layout[] = [], future: Layout[] = [];
  let look = savedLook();
  const pictures = new Map<Look, [Kind, HTMLCanvasElement][]>();
  /** The fillings' small pictures, in the manner the sheet is drawn in. */
  const samples = () => {
    let list = pictures.get(look);
    if (!list) pictures.set(look, (list = FILLS.map((f) => [f.id as Kind, sample(f.id as Kind, look)])));
    return list;
  };

  const canvas = h('canvas.plan-canvas', { width: 1024, height: 1024 }) as HTMLCanvasElement;
  const stage = h('div.layout-plan', {}, canvas);
  const side = h('div.layout-side');
  const holder = h('div.layout-holo');
  const watch = new ResizeObserver(() => { if (view && holder.clientWidth && holder.clientHeight) view.resize(holder.clientWidth, holder.clientHeight); });
  const bar = h('div.layout-bar');

  let cursor: XY | null = null;
  let drag:
    | { what: 'point'; point: Point }
    | { what: 'area'; id: number; from: XY; was: Layout; moved: boolean }
    | { what: 'brush'; id: number; last: XY }
    | { what: 'lasso'; pts: XY[] }
    | { what: 'road'; key: string; moved: boolean }
    | null = null;

  const HINTS: Record<Tool, string> = {
    draw: 'Draw round a piece of ground to make an area, then pick what fills it. Click an area to change it.',
    brush: 'Start on an area and brush outwards to make it bigger. The scroll wheel sizes the brush.',
    erase: 'Rub ground back to bare paper. The scroll wheel sizes the rubber.',
    move: 'Drag an area, a base, a capture point or a road. What you move stays put.',
  };
  const hint = h('p.layout-hint');
  /** The stretch of road under a place. */
  const roadAt = ([x, y]: XY): Road | undefined => grown.roads.find((r) => lineDistance(r.pts, x, y) < Math.max(r.width / 2, near()));
  const paintNow = () => {
    hint.textContent = HINTS[tool];
    const picks = tool === 'move' || tool === 'draw';
    const over = tool === 'move' && !drag && cursor && !pointAt(cursor) ? roadAt(cursor) : undefined;
    drawLayout(canvas.getContext('2d')!, layout, grown, {
      look,
      selected: selected ?? undefined,
      road: road ?? over?.key,
      hover: picks && !drag && cursor && !over ? areaAt(layout, ...cursor).id : undefined,
      lasso: drag?.what === 'lasso' ? drag.pts : undefined,
      brush: cursor && (tool === 'brush' || tool === 'erase') ? { x: cursor[0], y: cursor[1], r: brush, erase: tool === 'erase' } : null,
    });
  };
  /** After the sketch changed: fill everything again, at most once a frame. */
  let queued = 0;
  const regrow = () => {
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      grown = grow(layout);
      paintNow();
      // (The 3D view waits for the stroke to end, so that the brush stays quick.)
      if (!drag) view?.show(layoutShapes(layout, grown), { palette: 'teal', height: 1.4, zones: true, spin: false, table: true });
    });
  };
  const remember = () => { past.push(cloneLayout(layout)); if (past.length > 40) past.shift(); future.length = 0; };
  const changed = () => { save(layout); regrow(); renderBar(); renderSide(); };
  const step = (from: Layout[], to: Layout[]) => { const l = from.pop(); if (!l) return; to.push(cloneLayout(layout)); layout = l; selected = null; road = null; changed(); };

  const replace = (next: Layout) => { remember(); layout = next; selected = null; road = null; changed(); };
  const surpriseMe = () => replace(surprise(layout.size, { seed: seed() + 1, points: layout.flags }, layout));
  const blank = () => { replace({ ...emptyLayout(layout.size, layout.flags), show: { ...layout.show } }); pickTool('draw'); };
  const remove = (id: number) => { remember(); removeArea(layout, id); if (selected === id) selected = null; placePoints(layout); changed(); };

  /** The sketch as a map in the editor, in place of the one open. */
  const createMap = () => {
    if (editor.dirty && !confirm('Replace the current map with one built from this layout? Unsaved changes are lost.')) return;
    const t0 = performance.now();
    const doc = buildMap(layout, grow(layout));
    // (A name of its own, so that saving does not write over another map.)
    editor.loadDocument(doc, `hlw_layout_${1000 + (seed() % 9000)}.vmf`, '');
    editor.dirty = true;
    editor.emit('change');
    close();
    // (Says how the buildings came out, so that a page still running older code is noticed: it does not say this.)
    const roofed = doc.entities.filter((e) => e.get(WORKSHOP_KEY) !== undefined).length;
    toast(editor.container, `Built ${roofed} ceilinged building${roofed === 1 ? '' : 's'}, ${doc.allSolids().length} brushes, in ${Math.round(performance.now() - t0)} ms`, 6000);
  };

  // --- Pointer ----------------------------------------------------------------------------------------------
  const at = (e: PointerEvent | MouseEvent | WheelEvent): XY => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width - 0.5) * layout.size, (0.5 - (e.clientY - r.top) / r.height) * layout.size];
  };
  const near = () => layout.size * 0.016;
  const pointAt = ([x, y]: XY) => (layout.show.points ? layout.points.find((p) => Math.hypot(p.x - x, p.y - y) < near() * 1.6) : undefined);

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const p = at(e);
    canvas.setPointerCapture(e.pointerId);
    remember();
    road = null;
    const point = pointAt(p);
    if (tool === 'draw') drag = { what: 'lasso', pts: [p] };
    else if (tool === 'brush' || tool === 'erase') {
      const id = tool === 'erase' ? 0 : strokeArea(layout, kind, p[0], p[1], brush, seed());
      paint(layout, id, p, p, brush);
      selected = id || null;
      drag = { what: 'brush', id, last: p };
    } else if (point) drag = { what: 'point', point };
    else {
      const r = roadAt(p), a = r ? undefined : areaAt(layout, ...p);
      selected = a?.id || null;
      road = r?.key ?? null;
      drag = r ? { what: 'road', key: r.key, moved: false } : a?.id ? { what: 'area', id: a.id, from: p, was: cloneLayout(layout), moved: false } : null;
      if (!drag) past.pop();
    }
    renderSide();
    regrow();
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = at(e);
    cursor = p;
    if (!drag) { paintNow(); return; }
    const half = layout.size / 2 - 64, clamp = (v: number) => Math.max(-half, Math.min(half, v));
    // (The outline alone is redrawn while drawing: the sheet does not change until it is closed.)
    if (drag.what === 'lasso') {
      const last = drag.pts[drag.pts.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > CELL / 2) drag.pts.push(p);
      paintNow();
      return;
    }
    // (A point dragged is the mapper's from then on.)
    if (drag.what === 'point') { drag.point.x = clamp(p[0]); drag.point.y = clamp(p[1]); drag.point.auto = false; }
    else if (drag.what === 'road') { drag.moved = true; setRoad(layout, drag.key, { via: [clamp(p[0]), clamp(p[1])] }); }
    else if (drag.what === 'brush') { paint(layout, drag.id, drag.last, p, brush); drag.last = p; }
    else {
      drag.moved = true;
      layout = moveArea(drag.was, drag.id, p[0] - drag.from[0], p[1] - drag.from[1]);
    }
    regrow();
  });

  const release = () => {
    if (!drag) return;
    const done = drag;
    drag = null;
    if (done.what === 'lasso') {
      const a = drawArea(layout, kind, done.pts, seed());
      if (a) selected = a.id;
      else {
        // No shape to speak of: a click, which chooses what is there.
        past.pop();
        selected = areaAt(layout, ...done.pts[0]).id || null;
        regrow();
        renderSide();
        return;
      }
    }
    if ((done.what === 'road' || done.what === 'area') && !done.moved) past.pop();
    // Scraps are cleared away and the points follow once the stroke is over, not while it is under way.
    if (done.what === 'brush' || done.what === 'area' || done.what === 'lasso') {
      tidy(layout);
      if (selected !== null && !areaById(layout, selected)) selected = null;
      placePoints(layout);
    }
    changed();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { cursor = null; if (!drag) paintNow(); });
  canvas.addEventListener('dblclick', (e) => {
    if (tool !== 'move' || !layout.show.points) return;
    remember();
    const [x, y] = at(e);
    layout.flags++;
    layout.points.push({ id: Math.max(0, ...layout.points.map((p) => p.id)) + 1, kind: 'capture', x, y, auto: false });
    changed();
  });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const p = pointAt(at(e));
    if (!p || p.kind !== 'capture') return;
    remember();
    layout.points = layout.points.filter((q) => q !== p);
    // The rest stay where they are.
    for (const q of layout.points) q.auto = false;
    layout.flags = layout.points.filter((q) => q.kind === 'capture').length;
    changed();
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (tool === 'brush' || tool === 'erase') brush = Math.max(300, Math.min(2400, brush * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    paintNow();
  }, { passive: false });

  // --- Window -----------------------------------------------------------------------------------------------
  const button = (label: string, title: string, run: () => void, on = false) => {
    const b = h('button', { title, onclick: run }, label);
    b.classList.toggle('active', on);
    return b;
  };
  const slider = (label: string, min: number, max: number, value: number, set: (v: number) => void) => {
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: '5', value: String(Math.round(value)) }) as HTMLInputElement;
    let before = false;
    input.oninput = () => { if (!before) { remember(); before = true; } set(Number(input.value)); regrow(); };
    input.onchange = () => { before = false; save(layout); };
    return h('label.layout-slider', {}, h('span', {}, label), input);
  };
  const section = (title: string, ...rows: (HTMLElement | null)[]) => h('div.layout-section', {}, h('b', {}, title), ...rows.filter((x): x is HTMLElement => !!x));

  /** The fillings, each shown as it looks. Picking one fills the chosen area with it, and is what is drawn next. */
  function fillSection(a: Area | undefined): HTMLElement {
    return section(a ? 'Fill this area with' : 'Draw with', h('div.layout-fills', {}, ...samples().map(([id, picture]) => {
      const b = h('button.layout-fill', {
        title: FILLS.find((f) => f.id === id)!.label,
        onclick: () => {
          kind = id;
          if (a && a.fill !== id) { remember(); refill(a, id); placePoints(layout); changed(); }
          else { if (tool === 'move' || tool === 'erase') pickTool('draw'); renderSide(); }
        },
      }, picture, h('span', {}, FILLS.find((f) => f.id === id)!.label));
      b.classList.toggle('active', a ? a.fill === id : kind === id);
      return b;
    })));
  }

  /** Whether roads get through the walls, or the walls close them off. */
  function gates(a: Area): HTMLElement {
    const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
    box.checked = a.gates !== false;
    box.onchange = () => { remember(); a.gates = box.checked; changed(); };
    return h('label.layout-slider', {}, h('span', {}, 'Gates for roads'), box);
  }

  /** How the chosen area is set up. */
  function areaSection(a: Area): HTMLElement {
    const water = a.fill === 'water';
    const built = a.fill === 'houses' || a.fill === 'blocks' || a.fill === 'sheds' || a.fill === 'ruins';
    const set = (patch: Partial<Area>) => Object.assign(a, patch);
    const pick = (patch: Partial<Area>) => () => { remember(); set(patch); changed(); };
    const roll = (how: () => void) => () => { remember(); how(); changed(); };
    const steps = (way: 'back' | 'ahead', label: string, title: string) => {
      const b = button(label, title, roll(() => stepSetup(a, way)));
      b.disabled = !a[way]?.length;
      return b;
    };
    return section('This area',
      water ? null : h('div.layout-row', {},
        steps('back', '◀ Back', 'The setup before the last reroll'),
        button('🎲 Reroll', 'Arrange this area another way', roll(() => reroll(a, Math.random))),
        steps('ahead', '▶', 'Forward again')),
      built ? h('div.layout-row', {}, ...([['loose', 'Loose'], ['rows', 'Rows'], ['ring', 'Ring']] as [Arrange, string][]).map(([id, label]) => button(label, 'How it is arranged', pick({ arrange: id }), a.arrange === id))) : null,
      // (Ruins have no rooms left to choose.)
      built && a.fill !== 'ruins' ? h('span.hint', {}, 'Inside the buildings') : null,
      built && a.fill !== 'ruins' ? h('div.layout-row', {}, ...INSIDES.map(([id, label, title]) => button(label, title, pick({ inside: id }), (a.inside ?? 'mixed') === id))) : null,
      water ? null : h('span.hint', {}, 'Closed off by'),
      water ? null : h('div.layout-row', {}, ...([['none', 'Buildings'], ['fence', 'Fence'], ['wall', 'Wall'], ['barricade', 'Barrier']] as [Edge, string][]).map(([id, label]) => button(label, 'What closes its edge', () => {
        remember();
        set({ edge: id, ...(a.enclose ? {} : { enclose: ENCLOSED }) });
        rule(layout, a);
        changed();
      }, a.edge === id))),
      // (At nothing the area lies open; at the top it is shut all round but for the roads.)
      water ? null : slider('Enclosure', 0, 100, (a.enclose ?? 0) * 100, (v) => { set({ enclose: v / 100 }); rule(layout, a); }),
      water || a.edge === 'none' ? null : gates(a),
      water || !a.enclose ? null : h('div.layout-row', {}, button('🎲 Edge only', 'Close other stretches of the edge', roll(() => { rerollWalls(a, Math.random); rule(layout, a); }))),
      // (At nothing the border is hard; higher, this area goes over into its neighbours from further in.)
      water ? null : slider('Blend', 0, 100, (a.blend ?? 0) * 100, (v) => set({ blend: v / 100 })),
      water ? null : slider('Amount', 0, 100, a.amount * 100, (v) => set({ amount: v / 100 })),
      water || a.fill === 'woods' ? null : slider('Turn', -90, 90, (a.angle * 180) / Math.PI, (v) => set({ angle: (v * Math.PI) / 180 })),
      h('div.layout-row', {},
        button('📌 Keep', a.pinned ? 'Let Surprise me change it again' : 'Keep it through Surprise me', pick({ pinned: !a.pinned }), a.pinned),
        button('🗑 Remove', 'Remove it (Delete)', () => remove(a.id))));
  }

  function roadSection(r: Road): HTMLElement {
    const change = (patch: Parameters<typeof setRoad>[2]) => { remember(); setRoad(layout, r.key, patch); changed(); };
    return section('This stretch of road',
      h('div.layout-row', {}, ...([['road', 'Road'], ['dirt', 'Dirt path'], ['none', 'None']] as [RoadKind, string][]).map(([id, label]) => button(label, '', () => change({ kind: id }), r.kind === id))),
      h('div.layout-row', {}, ...([[224, 'Narrow'], [ROAD_WIDTH, 'Medium'], [544, 'Wide']] as [number, string][]).map(([w, label]) => button(label, `${w} units`, () => change({ width: w }), r.width === w))),
      h('p.hint', {}, 'Drag the road to lead it elsewhere.'));
  }

  function mapSection(): HTMLElement {
    const sky = h('select', {}, ...BACKDROPS.map(([v, t]) => h('option', { value: v }, t))) as HTMLSelectElement;
    sky.value = layout.sky ?? 'none';
    sky.onchange = () => { remember(); layout.sky = sky.value as Backdrop; save(layout); };
    const size = h('select', {}, ...[[8192, 'Small'], [12288, 'Medium'], [16384, 'Large']].map(([v, t]) => h('option', { value: String(v) }, `${t}`))) as HTMLSelectElement;
    size.value = String(layout.size);
    size.onchange = () => { remember(); layout = resize(layout, Number(size.value)); placePoints(layout); changed(); };
    const count = h('input', { type: 'number', min: '1', max: '12', value: String(layout.flags) }) as HTMLInputElement;
    count.onchange = () => { remember(); layout.flags = Math.max(1, Math.min(12, Number(count.value) || 5)); for (const p of layout.points) if (p.kind === 'capture') p.auto = true; placePoints(layout); changed(); };
    const toggle = (label: string, key: 'roads' | 'points') => {
      const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
      box.checked = layout.show[key];
      box.onchange = () => { remember(); layout.show[key] = box.checked; road = null; placePoints(layout); changed(); };
      return h('label.layout-slider', {}, h('span', {}, label), box);
    };
    return section('Map',
      h('label.layout-slider', {}, h('span', {}, 'Size'), size),
      h('label.layout-slider', {}, h('span', {}, '3D skybox'), sky),
      toggle('Roads', 'roads'),
      toggle('Bases and flags', 'points'),
      h('label.layout-slider', {}, h('span', {}, 'Capture points'), count),
      button('Place points again', 'Put every base, capture point and road back where the sketch suggests', () => { remember(); layout.points = []; layout.roads = {}; road = null; placePoints(layout); changed(); }));
  }

  /** The column beside the sheet: the fillings, what is chosen, and the map itself. */
  function renderSide(): void {
    const a = selected ? areaById(layout, selected) : undefined, r = road ? grown.roads.find((q) => q.key === road) : undefined;
    const scrolled = side.scrollTop;
    side.replaceChildren(...[r ? roadSection(r) : null, a && !r ? areaSection(a) : null, r ? null : fillSection(a), mapSection()].filter((x): x is HTMLElement => !!x));
    side.scrollTop = scrolled;
  }

  function renderBar(): void {
    const create = button('⚙ Create map', 'Build this layout into a new map and open it in the editor', createMap);
    create.classList.add('primary');
    create.disabled = !buildable(layout);
    bar.replaceChildren(
      button('✨ Surprise me', 'A whole sheet filled in (kept areas stay)', surpriseMe),
      button('🗋 Blank sheet', 'Start from nothing', blank),
      h('div.layout-group', {}, ...TOOLS.map(([id, label, title]) => button(label, title, () => pickTool(id), tool === id))),
      h('span', { style: { flex: '1' } }),
      h('div.layout-group', {}, ...LOOKS.map(([id, label, title]) => button(label, title, () => {
        look = id;
        try { localStorage.setItem(LOOK, id); } catch { /* private window */ }
        renderBar();
        renderSide();
        paintNow();
      }, look === id))),
      button('↶', 'Undo (Ctrl+Z)', () => step(past, future)),
      button('↷', 'Redo (Ctrl+Y)', () => step(future, past)),
      ...(in3d ? [button('⌖ Reset view', 'The 3D view as it opens (or double click it)', () => view?.home())] : []),
      button('3D', in3d ? 'Hide the 3D view' : 'Show the 3D view', () => { in3d = !in3d; renderAll(); }, in3d),
      create);
  }

  function pickTool(id: Tool): void {
    tool = id;
    if (id !== 'move') road = null;
    if (id === 'erase') selected = null;
    renderBar();
    renderSide();
    paintNow();
  }

  const close = () => { backdrop.hidden = true; watch.disconnect(); view?.dispose(); view = null; window.removeEventListener('keydown', onKey, true); };
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    const typing = e.target instanceof HTMLInputElement && e.target.type === 'number';
    if (e.key === 'Escape') { if (selected !== null || road !== null) { selected = null; road = null; renderSide(); paintNow(); } else close(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); step(e.shiftKey ? future : past, e.shiftKey ? past : future); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); step(future, past); }
    else if (!typing && e.key === 'Delete') {
      if (selected) remove(selected);
      else if (road) { remember(); setRoad(layout, road, { kind: 'none' }); changed(); }
    } else if (!typing && !e.ctrlKey && !e.metaKey && KEYS[e.key.toLowerCase()]) pickTool(KEYS[e.key.toLowerCase()]);
  };

  function renderAll(): void {
    watch.disconnect();
    if (in3d) { view ??= new HologramView(); view.canvas.className = 'mm-holo'; view.start(); }
    else { view?.dispose(); view = null; }
    renderBar();
    renderSide();
    dialog.replaceChildren(
      h('div.modal-head', {}, h('b', {}, 'Layout creator'), h('span.hint', {}, 'Sketch the map’s shape, then build it with Create map.'), h('button', { onclick: close, 'aria-label': 'Close' }, '✕')),
      bar,
      hint,
      h('div.layout-body', {}, side, stage, view ? holder : null as unknown as string));
    if (view) { holder.replaceChildren(view.canvas); watch.observe(holder); }
    dialog.classList.toggle('with-3d', in3d);
    regrow();
  }

  return {
    open: () => {
      // Something on the sheet at once: the last sketch, or a surprise.
      layout = restore() ?? surprise(12288, { seed: seed() + 1, points: 5 });
      past.length = future.length = 0;
      selected = null;
      road = null;
      backdrop.hidden = false;
      window.addEventListener('keydown', onKey, true);
      renderAll();
    },
    close,
  };
}
