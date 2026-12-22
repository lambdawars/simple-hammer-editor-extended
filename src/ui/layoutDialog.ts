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
  BEYONDS, CELL, ENCLOSED, LAYOUT_MODES, FILLS, ROAD_WIDTH, areaAt, areaById, cloneLayout, drawArea, emptyLayout, lineDistance, moveArea, paint, placePoints, refill,
  removeArea, reroll, rerollWalls, resize, rule, setRoad, stepSetup, strokeArea, surprise, tidy,
  type Area, type Arrange, type BorderSpec, type Edge, type Fill, type Layout, type LayoutMode, type Point, type Road, type RoadKind, type XY,
} from '../layout/model.ts';
import { grow, nothing, type Grown } from '../layout/fill.ts';
import { SHAPES, clearBorder, defaultBorder, makeBorder, randomBorder } from '../layout/border.ts';
import { HEIGHT_MODES, flatten, heightAtCell, paintHeight, rollingHills, type HeightMode } from '../layout/relief.ts';
import { BriefingView } from '../layout/briefingView.ts';
import { layoutFromOsm, parseOsm, type OsmData, type OsmOptions } from '../layout/osm.ts';
import { fetchPlace, parsePlace } from '../layout/overpass.ts';
import { INSIDES } from '../layout/interiors.ts';
import { LOOKS, drawLayout, type Look } from '../layout/view.ts';
import { createNotebook, inkIcon, optGrid, penField, penHead, penNote, penOpt, penSlider, type Notebook } from './notebook.ts';

type Kind = Exclude<Fill, 'none'>;
type Tool = 'draw' | 'brush' | 'erase' | 'height' | 'move';
const KEYS: Record<string, Tool> = { d: 'draw', b: 'brush', e: 'erase', h: 'height', v: 'move' };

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

export function mountLayoutDialog(editor: Editor, hooks: { mission(): void } = { mission: () => {} }): { open(mode?: LayoutMode): void; close(): void } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal.wide.layout.mission-studio.layout-nb');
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
  /** The briefing room: the sheet lies on the wall map, the notebook at the bottom left holds every menu. */
  let view: BriefingView | null = null;
  let heightMode: HeightMode = 'raise';
  let nb: Notebook | null = null;
  /** What the map is called: it names the file Create map makes and is written at the top of the sheet. */
  let mapName = '';
  /** The place last brought in, and how much of it is kept (the import panel changes these and brings it in again). */
  let osmData: OsmData | null = null;
  let osmOpts: OsmOptions = { fences: 'long', cap: 130, crop: 0 };
  let placeText = '', placeRadius = 400, fetching = false;
  const past: Layout[] = [], future: Layout[] = [];
  let look = savedLook();
  /** What the out of bounds border is made with next (the layout's own once it has one). */
  let borderSpec: BorderSpec = defaultBorder();

  const canvas = h('canvas.plan-canvas', { width: 1024, height: 1024 }) as HTMLCanvasElement;
  const stage = h('div.layout-plan.ms-canvas-wrap', {}, canvas);
  const watch = new ResizeObserver(() => { if (view && dialog.clientWidth && dialog.clientHeight) view.resize(dialog.clientWidth, dialog.clientHeight); });

  let cursor: XY | null = null;
  let drag:
    | { what: 'point'; point: Point }
    | { what: 'area'; id: number; from: XY; was: Layout; moved: boolean }
    | { what: 'brush'; id: number; last: XY }
    | { what: 'height'; last: XY; target: number }
    | { what: 'lasso'; pts: XY[] }
    | { what: 'road'; key: string; moved: boolean }
    | null = null;

  const HINTS: Record<Tool, string> = {
    draw: 'Draw round a piece of ground to make an area, then pick what fills it. Click an area to change it.',
    brush: 'Start on an area and brush outwards to make it bigger. Shift and the scroll wheel size the brush.',
    erase: 'Rub ground back to bare paper. Shift and the scroll wheel size the rubber.',
    height: 'Paint hills: drag to raise, lower, smooth or level the ground. Shift and the scroll wheel size the brush. Ground under buildings stays level.',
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
      brush: cursor && (tool === 'brush' || tool === 'erase' || tool === 'height') ? { x: cursor[0], y: cursor[1], r: brush, erase: tool === 'erase' } : null,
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
      if (!drag) showView();
    });
  };
  const updateCaption = () => {
    const mode = LAYOUT_MODES.find((m) => m.id === (layout.mode ?? 'annihilation'));
    view?.setCaption(mapName.trim().toUpperCase() || `${(mode?.label ?? 'Annihilation').toUpperCase()} SHEET`, layout.imported ? 'MAP DATA © OPENSTREETMAP CONTRIBUTORS  ·  1024 U = 20 M' : '1024 U = 20 M  ·  REV. 1');
  };
  const showView = () => {
    if (!view) return;
    view.show(layout, grown);
    updateCaption();
  };
  const remember = () => { past.push(cloneLayout(layout)); if (past.length > 40) past.shift(); future.length = 0; };
  const changed = () => { save(layout); regrow(); renderBar(); renderSide(); };
  const step = (from: Layout[], to: Layout[]) => { const l = from.pop(); if (!l) return; to.push(cloneLayout(layout)); layout = l; selected = null; road = null; changed(); };

  const replace = (next: Layout) => { remember(); layout = next; selected = null; road = null; changed(); };
  /** A generated sheet gets an out of bounds rim (of the kind in use, or one picked by the seed) and some rolling country. */
  const dress = (l: Layout, s: number, had?: BorderSpec) => {
    makeBorder(l, had ? { ...had, seed: s } : randomBorder(s));
    rollingHills(l, s, 0.8);
  };
  const surpriseMe = () => {
    const s = seed() + 1, next = surprise(layout.size, { seed: s, points: layout.flags }, layout);
    if (layout.mode) next.mode = layout.mode;
    dress(next, s, layout.border);
    replace(next);
  };
  /** The place, made into a layout with what the import panel asks for (the layout it replaces is kept for undo). */
  const applyOsm = (first = false) => {
    if (!osmData) return;
    replace(layoutFromOsm(osmData, layout, 'OpenStreetMap', osmOpts));
    updateCaption();
    if (first) view?.home();
  };
  const bringIn = (data: OsmData, name: string) => {
    if (!data.buildings.length && !data.roads.length) { toast(editor.container, 'No buildings or roads there. Export an area from openstreetmap.org (Export, then Download), or fetch one.', 5000); return; }
    if (!mapName) mapName = name;
    osmData = data;
    applyOsm(true);
  };
  /** A small area, fetched from the Overpass service (only the box's coordinates are sent). */
  const fetchOsm = () => {
    const at = parsePlace(placeText);
    if (!at) { toast(editor.container, 'Type a latitude and longitude, like 34.0092, -118.4975, or paste an openstreetmap.org link.', 5000); return; }
    if (fetching) return;
    fetching = true; nb?.refresh();
    fetchPlace(at[0], at[1], placeRadius)
      .then((text) => bringIn(parseOsm(text), 'Fetched place'))
      .catch((e: Error) => toast(editor.container, e.message || 'Could not reach the map service.', 5000))
      .finally(() => { fetching = false; nb?.refresh(); });
  };
  /** A place from an .osm file (File > Export on openstreetmap.org): its buildings and roads as they stand. */
  const importOsm = () => {
    const input = h('input', { type: 'file', accept: '.osm,.xml,text/xml' }) as HTMLInputElement;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        bringIn(parseOsm(text), file.name.replace(/\.(osm|xml)$/i, ''));
      });
    };
    input.click();
  };
  const blank = () => { replace({ ...emptyLayout(layout.size, layout.flags), show: { ...layout.show }, ...(layout.mode ? { mode: layout.mode } : {}) }); pickTool('draw'); };
  const remove = (id: number) => { remember(); removeArea(layout, id); if (selected === id) selected = null; placePoints(layout); changed(); };

  /** The sketch as a map in the editor, in place of the one open. */
  const createMap = () => {
    if (editor.dirty && !confirm('Replace the current map with one built from this layout? Unsaved changes are lost.')) return;
    const t0 = performance.now();
    const doc = buildMap(layout, grow(layout));
    // (A name of its own, so that saving does not write over another map.)
    const slug = mapName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    editor.loadDocument(doc, `${LAYOUT_MODES.find((m) => m.id === layout.mode)?.prefix ?? 'hlw_'}${slug || `layout_${1000 + (seed() % 9000)}`}.vmf`, '');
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

  // The right and middle buttons pan at any time (a right-click that did not move still removes a point).
  let panning: { lx: number; ly: number; moved: boolean; right: boolean } | null = null, rightPanned = false;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      panning = { lx: e.clientX, ly: e.clientY, moved: false, right: e.button === 2 };
      rightPanned = false;
      return;
    }
    if (e.button !== 0) return;
    const p = at(e);
    canvas.setPointerCapture(e.pointerId);
    remember();
    road = null;
    const point = pointAt(p);
    if (tool === 'draw') drag = { what: 'lasso', pts: [p] };
    else if (tool === 'height') {
      const target = heightAtCell(layout, p[0], p[1]);
      paintHeight(layout, heightMode, p[0], p[1], brush, target);
      drag = { what: 'height', last: p, target };
    } else if (tool === 'brush' || tool === 'erase') {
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
      if (selected !== null || road !== null) nb?.show(2);
    }
    renderSide();
    regrow();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (panning) {
      const dx = e.clientX - panning.lx, dy = e.clientY - panning.ly;
      if (!panning.moved && Math.hypot(dx, dy) < 4) return;
      panning.moved = true;
      if (panning.right) rightPanned = true;
      view?.pan(dx, dy); panning.lx = e.clientX; panning.ly = e.clientY;
      return;
    }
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
    else if (drag.what === 'height') {
      // (Dabs along the way, so that a fast stroke is as even as a slow one.)
      const len = Math.hypot(p[0] - drag.last[0], p[1] - drag.last[1]), steps = Math.max(1, Math.round(len / (brush / 3)));
      for (let i = 1; i <= steps; i++) paintHeight(layout, heightMode, drag.last[0] + ((p[0] - drag.last[0]) * i) / steps, drag.last[1] + ((p[1] - drag.last[1]) * i) / steps, brush, drag.target);
      drag.last = p;
    }
    else {
      drag.moved = true;
      layout = moveArea(drag.was, drag.id, p[0] - drag.from[0], p[1] - drag.from[1]);
    }
    regrow();
  });

  const release = () => {
    panning = null;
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
        if (selected !== null) nb?.show(2);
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
    if (rightPanned) { rightPanned = false; return; } // that was a pan, not a click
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
    // Shift and the wheel size the brush (the system may turn shift+wheel into a sideways scroll: either way up is bigger).
    const turn = e.deltaY || e.deltaX;
    if (e.shiftKey && (tool === 'brush' || tool === 'erase' || tool === 'height')) {
      if (turn) { brush = Math.max(300, Math.min(2400, brush * (turn < 0 ? 1.1 : 1 / 1.1))); paintNow(); }
      return;
    }
    const r = canvas.getBoundingClientRect();
    view?.dolly(e.deltaY < 0 ? 1.2 : 1 / 1.2, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  }, { passive: false });

  // --- The notebook -----------------------------------------------------------------------------------------
  const FILL_NAMES: Record<string, string> = { houses: 'Houses', blocks: 'Compound', sheds: 'Industry', ruins: 'Ruins', woods: 'Woods', fields: 'Fields', square: 'Square', water: 'Water', open: 'Open', outside: 'Boundary' };
  const SIZES: [number, string][] = [[8192, 'Small'], [12288, 'Medium'], [16384, 'Large']];
  /** A slider whose whole drag is one undo step. */
  const slide = (label: string, min: number, max: number, value: number, apply: (v: number) => void, step = 5): HTMLElement => {
    let before = false;
    return penSlider(label, min, max, value, (v) => { if (!before) { remember(); before = true; } apply(v); regrow(); }, () => { before = false; save(layout); }, step);
  };
  const roll = (how: () => void) => () => { remember(); how(); changed(); };

  /** What is kept of the place that was brought in: its fences, how many buildings, how far from the middle. */
  function importPanel(): HTMLElement[] {
    const again = (next: Partial<OsmOptions>) => () => { osmOpts = { ...osmOpts, ...next }; applyOsm(); };
    const FENCES: ['none' | 'long' | 'all', string, string][] = [['none', 'None', 'No fences or walls'], ['long', 'Long', 'Long runs, loops and those by buildings and roads'], ['all', 'All', 'Every fence and wall in the data']];
    const DETAIL: [number, string][] = [[70, 'Low'], [130, 'Medium'], [180, 'High']];
    return [
      penHead('Imported place'),
      penNote(layout.imported?.note ?? '', '.dim'),
      penNote('Fences', '.dim'),
      optGrid(3, ...FENCES.map(([id, label, title]) => penOpt(label, (osmOpts.fences ?? 'long') === id, title, again({ fences: id })))),
      penNote('Buildings', '.dim'),
      optGrid(3, ...DETAIL.map(([n, label]) => penOpt(label, (osmOpts.cap ?? 130) === n, `Up to ${n} buildings, the middle of the place first`, again({ cap: n })))),
      penSlider(osmOpts.crop ? `Crop ${osmOpts.crop} m` : 'Crop: all', 0, 1500, osmOpts.crop ?? 0, (v) => { osmOpts = { ...osmOpts, crop: v < 100 ? 0 : v }; }, () => applyOsm(), 50),
    ];
  }

  /** Map: how the map begins: its kind, its name, where the sheet comes from, how it looks. */
  function mapPage(): HTMLElement[] {
    const mode = layout.mode ?? 'annihilation';
    return [
      penHead('Game mode'),
      optGrid(2, ...LAYOUT_MODES.map((m) => penOpt(m.id === 'mission' ? 'Mission' : m.label, m.id === mode, m.title, () => {
        if (m.id === 'mission') { close(); hooks.mission(); return; }
        if (m.id === mode) return;
        remember();
        layout.mode = m.id;
        // (The suggested points fall in again as the kind of map asks.)
        placePoints(layout);
        changed();
      }))),
      penField(mapName, 'Name this map', (v) => { mapName = v; updateCaption(); }),
      h('div.ms-bgrid.starts', {},
        inkIcon('start-surprise', 'A whole sheet filled in (kept areas stay)', 'Surprise me', false, surpriseMe),
        inkIcon('start-blank', 'Start from nothing', 'Blank sheet', false, blank),
        inkIcon('start-import', 'Bring in a real place: an .osm file exported from openstreetmap.org', 'Import', false, importOsm)),
      penHead('Real place'),
      penField(placeText, 'Latitude, longitude or a link', (v) => { placeText = v; }, 200),
      optGrid(3, ...[250, 400, 600].map((r) => penOpt(`${r} m`, placeRadius === r, `Fetch the ${r} m round that place`, () => { placeRadius = r; nb?.refresh(); }))),
      optGrid(1, penOpt(fetching ? 'Fetching…' : 'Fetch', false, 'Get that area from OpenStreetMap. Only the box’s coordinates are sent, to overpass-api.de.', fetchOsm)),
      ...(osmData && layout.imported ? importPanel() : []),
      penHead('Style'),
      optGrid(3,
        ...LOOKS.map(([id, label, title]) => penOpt(label, look === id, title, () => {
          look = id;
          try { localStorage.setItem(LOOK, id); } catch { /* private window */ }
          nb?.refresh(); paintNow();
        })),
        penOpt('Reset view', false, 'The 3D view as it opens (or double click it)', () => view?.home())),
      penHead('Size'),
      optGrid(3, ...SIZES.map(([v, t]) => penOpt(t, layout.size === v, `${v} units across`, () => {
        if (layout.size === v) return;
        remember(); layout = resize(layout, v); placePoints(layout); changed();
      }))),
    ];
  }

  /** Draw: the tools and the fillings, drawn by hand. */
  function drawPage(): HTMLElement[] {
    const a = selected ? areaById(layout, selected) : undefined;
    const active = a ? a.fill : kind;
    const toolBtn = (id: Tool, icon: string, title: string, label: string) => inkIcon(icon, title, label, tool === id, () => pickTool(id));
    return [
      h('div.ms-bgrid.tools', {},
        toolBtn('draw', 'tool2-draw-a', 'Draw round a piece of ground to make an area, then pick what fills it (D)', 'Draw'),
        toolBtn('brush', 'tool2-brush-b', 'Brush an area bigger (B)', 'Brush'),
        toolBtn('erase', 'tool2-erase-a', 'Rub ground back to bare paper (E)', 'Erase'),
        toolBtn('move', 'tool2-move-b', 'Drag an area, a base, a capture point or a road (V)', 'Move'),
        inkIcon('tool-undo', 'Undo (Ctrl+Z)', 'Undo', false, () => step(past, future)),
        inkIcon('tool-redo', 'Redo (Ctrl+Y)', 'Redo', false, () => step(future, past))),
      h('div.ms-bgrid.fills', {}, ...FILLS.map((f) => inkIcon(`fill-${f.id}`, f.label, FILL_NAMES[f.id] ?? f.label, active === f.id && (tool !== 'move' || !!a), () => {
        kind = f.id;
        if (a && a.fill !== f.id) { remember(); refill(a, f.id); placePoints(layout); changed(); return; }
        if (tool === 'move' || tool === 'erase' || tool === 'height') pickTool('draw'); else nb?.refresh();
      }, 'mark-ring2'))),
    ];
  }

  /** Zone: how the chosen area, or stretch of road, is set up; with nothing chosen, the ground itself. */
  function zonePage(): HTMLElement[] {
    const r = road ? grown.roads.find((q) => q.key === road) : undefined;
    if (r) return roadPage(r);
    const a = selected ? areaById(layout, selected) : undefined;
    if (a) return areaPage(a);
    return groundPage();
  }

  function roadPage(r: Road): HTMLElement[] {
    const change = (patch: Parameters<typeof setRoad>[2]) => () => { remember(); setRoad(layout, r.key, patch); changed(); };
    return [
      penHead('This road'),
      optGrid(3, ...([['road', 'Road'], ['dirt', 'Dirt path'], ['none', 'None']] as [RoadKind, string][]).map(([id, label]) => penOpt(label, r.kind === id, '', change({ kind: id })))),
      optGrid(3, ...([[224, 'Narrow'], [ROAD_WIDTH, 'Medium'], [544, 'Wide']] as [number, string][]).map(([w, label]) => penOpt(label, r.width === w, `${w} units`, change({ width: w })))),
      penNote('Drag the road to lead it elsewhere.', '.dim'),
    ];
  }

  function areaPage(a: Area): HTMLElement[] {
    if (a.fill === 'outside') {
      return [
        penHead('Out of bounds'),
        optGrid(2, ...BEYONDS.map(([id, label, title]) => penOpt(label, (a.beyond ?? 'woods') === id, title, () => { remember(); a.beyond = id; changed(); }))),
        penNote('Units cannot enter it, roads and bases keep out, and Create map raises the ground and plants it.', '.dim'),
        optGrid(2, penOpt('Remove', false, 'Remove it (Delete)', () => remove(a.id))),
      ];
    }
    const water = a.fill === 'water';
    const built = a.fill === 'houses' || a.fill === 'blocks' || a.fill === 'sheds' || a.fill === 'ruins';
    const set = (patch: Partial<Area>) => Object.assign(a, patch);
    const pick = (patch: Partial<Area>) => () => { remember(); set(patch); changed(); };
    const steps = (way: 'back' | 'ahead', label: string, title: string) => {
      const b = penOpt(label, false, title, roll(() => stepSetup(a, way))) as HTMLButtonElement;
      b.disabled = !a[way]?.length;
      b.style.opacity = a[way]?.length ? '1' : '0.35';
      return b;
    };
    return [
      penHead(FILL_NAMES[a.fill] ?? 'This area'),
      water ? null : optGrid(3,
        steps('back', '‹ Back', 'The setup before the last reroll'),
        penOpt('Reroll', false, 'Arrange this area another way', roll(() => reroll(a, Math.random))),
        steps('ahead', 'Ahead ›', 'Forward again')),
      built ? optGrid(3, ...([['loose', 'Loose'], ['rows', 'Rows'], ['ring', 'Ring']] as [Arrange, string][]).map(([id, label]) => penOpt(label, a.arrange === id, 'How it is arranged', pick({ arrange: id })))) : null,
      // (Ruins have no rooms left to choose.)
      built && a.fill !== 'ruins' ? optGrid(3, ...INSIDES.map(([id, label, title]) => penOpt(label, (a.inside ?? 'mixed') === id, title, pick({ inside: id })))) : null,
      water ? null : penHead('Closed off by'),
      water ? null : optGrid(2, ...([['none', 'Buildings'], ['fence', 'Fence'], ['wall', 'Wall'], ['barricade', 'Barrier']] as [Edge, string][]).map(([id, label]) => penOpt(label, a.edge === id, 'What closes its edge', () => {
        remember();
        set({ edge: id, ...(a.enclose ? {} : { enclose: ENCLOSED }) });
        rule(layout, a);
        changed();
      }))),
      // (At nothing the area lies open; at the top it is shut all round but for the roads.)
      water ? null : slide('Enclosure', 0, 100, (a.enclose ?? 0) * 100, (v) => { set({ enclose: v / 100 }); rule(layout, a); }),
      // (At nothing the border is hard; higher, this area goes over into its neighbours from further in.)
      water ? null : slide('Blend', 0, 100, (a.blend ?? 0) * 100, (v) => set({ blend: v / 100 })),
      water ? null : slide('Amount', 0, 100, a.amount * 100, (v) => set({ amount: v / 100 })),
      water || a.fill === 'woods' ? null : slide('Turn', -90, 90, (a.angle * 180) / Math.PI, (v) => set({ angle: (v * Math.PI) / 180 })),
      water || a.edge === 'none' ? null : optGrid(2,
        penOpt('Gates', a.gates !== false, 'Whether roads get through the walls, or the walls close them off', () => { remember(); a.gates = a.gates === false; changed(); }),
        a.enclose ? penOpt('Other edges', false, 'Close other stretches of the edge', roll(() => { rerollWalls(a, Math.random); rule(layout, a); })) : null),
      optGrid(2,
        penOpt('Keep', !!a.pinned, a.pinned ? 'Let Surprise me change it again' : 'Keep it through Surprise me', pick({ pinned: !a.pinned })),
        penOpt('Remove', false, 'Remove it (Delete)', () => remove(a.id))),
    ].filter((x): x is HTMLElement => !!x);
  }

  /** Nothing chosen: the ground itself, and a word on how to choose. */
  function groundPage(): HTMLElement[] {
    const hills = tool === 'height';
    return [
      penHead('Ground'),
      penNote('Click a zone on the sheet to set it up.', '.dim'),
      optGrid(2,
        penOpt('Paint hills', hills, 'Raise and lower the ground: the contours and the 3D map follow (H)', () => pickTool(hills ? 'move' : 'height')),
        penOpt('Rolling hills', false, 'Gentle hills over the whole sheet', roll(() => rollingHills(layout, seed() + 1))),
        penOpt('Flatten', false, 'Take all the hills away', roll(() => flatten(layout)))),
      hills ? optGrid(2, ...HEIGHT_MODES.map(([id, label, title]) => penOpt(label, heightMode === id, title, () => { heightMode = id; nb?.refresh(); }))) : null,
      hills ? penSlider('Brush', 300, 2400, brush, (v) => { brush = v; paintNow(); }, () => {}, 50) : null,
      hills ? penNote('Ground under buildings, walls and points is kept level, and Create map builds these hills.', '.dim') : null,
    ].filter((x): x is HTMLElement => !!x);
  }

  /** Setup: the map as a whole, then build it. */
  function setupPage(): HTMLElement[] {
    const has = !!layout.border;
    const border = (patch: Partial<BorderSpec>) => () => { remember(); borderSpec = { ...borderSpec, ...patch }; makeBorder(layout, borderSpec); selected = null; road = null; changed(); };
    const sky = BACKDROPS.findIndex(([v]) => v === (layout.sky ?? 'none'));
    const toggle = (label: string, key: 'roads' | 'points', title: string) =>
      penOpt(label, layout.show[key], title, () => { remember(); layout.show[key] = !layout.show[key]; road = null; placePoints(layout); changed(); });
    return [
      penHead('Map'),
      optGrid(2,
        toggle('Roads', 'roads', 'Lay roads between the places'),
        toggle('Bases, flags', 'points', 'Suggest bases and capture points'),
        penOpt(`Sky: ${BACKDROPS[Math.max(sky, 0)][1]}`, false, 'The 3D skybox to build with (click for the next)', () => { remember(); layout.sky = BACKDROPS[(Math.max(sky, 0) + 1) % BACKDROPS.length][0] as Backdrop; changed(); }),
        penOpt('Points again', false, 'Put every base, capture point and road back where the sketch suggests', () => { remember(); layout.points = []; layout.roads = {}; road = null; placePoints(layout); changed(); })),
      layout.show.points ? slide('Flags', 1, 12, layout.flags, (v) => {
        layout.flags = Math.max(1, Math.min(12, v));
        for (const p of layout.points) if (p.kind === 'capture') p.auto = true;
        placePoints(layout);
      }, 1) : null,
      penHead('Out of bounds'),
      optGrid(3, ...SHAPES.map(([id, label, title]) => penOpt(label, has && borderSpec.shape === id, title, border({ shape: id })))),
      slide('Reach', 0, 100, borderSpec.depth * 100, () => {}, 5),
      optGrid(2,
        penOpt(has ? 'Another' : 'Make border', false, 'A new border of the same kind', border({ seed: seed() + 1 })),
        has ? penOpt('Remove', false, 'Back to bare paper', roll(() => { clearBorder(layout); placePoints(layout); })) : null),
      penHead('Build'),
      ...(layout.imported ? [penNote(layout.imported.note, '.dim')] : []),
      penNote(buildable(layout) ? 'Create map builds the sheet into a new map and opens it in the editor.' : 'Draw some ground first.', '.dim'),
      optGrid(2, penOpt('Create map', false, 'Build this layout into a new map and open it in the editor', createMap)),
    ].filter((x): x is HTMLElement => !!x);
  }

  /** Create: only the way to see the sketch as a map in the normal editor (Annihilation maps). */
  function createPage(): HTMLElement[] {
    return [optGrid(1, penOpt('Create map', false, 'Build this layout into a new map and open it in the editor', createMap))];
  }

  const PAGES = [mapPage, drawPage, zonePage, setupPage, createPage];

  /** The notebook is the only menu: what changed is shown by drawing the open page again. */
  function renderSide(): void {
    // (The Create tab is for Annihilation maps.)
    nb?.hide(4, (layout.mode ?? 'annihilation') !== 'annihilation');
    nb?.refresh();
  }
  function renderBar(): void { /* (nothing to draw: the tools and the map's settings are on the pages of the notebook) */ }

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
    const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
    if (typing) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return; }
    if (e.key === 'Escape') { if (selected !== null || road !== null) { selected = null; road = null; renderSide(); paintNow(); } else close(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); step(e.shiftKey ? future : past, e.shiftKey ? past : future); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); step(future, past); }
    else if (e.key === 'Delete') {
      if (selected) remove(selected);
      else if (road) { remember(); setRoad(layout, road, { kind: 'none' }); changed(); }
    } else if (!e.ctrlKey && !e.metaKey && KEYS[e.key.toLowerCase()]) pickTool(KEYS[e.key.toLowerCase()]);
  };

  /** The room: its wall map carries the sheet, wherever the window puts it. */
  function ensureRoom(): void {
    if (view) return;
    try {
      view = new BriefingView();
    } catch {
      view = null;
      return;
    }
    const room = view.canvas;
    room.className = 'ms-room';
    view.onSheet = (r) => { Object.assign(stage.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }); };
    // The wheel zooms about the pointer wherever it is on the wall, not only over the sheet.
    room.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      view?.dolly(e.deltaY < 0 ? 1.2 : 1 / 1.2, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    }, { passive: false });
    // Holding the right button over the wall pans the camera, wherever the pointer is.
    room.addEventListener('contextmenu', (e) => e.preventDefault());
    room.addEventListener('pointerdown', (e) => {
      if (e.button !== 2) return;
      e.preventDefault();
      try { room.setPointerCapture(e.pointerId); } catch { /* the move listeners below still work */ }
      let lx = e.clientX, ly = e.clientY;
      const move = (m: PointerEvent) => { view?.pan(m.clientX - lx, m.clientY - ly); lx = m.clientX; ly = m.clientY; };
      const stop = () => { room.removeEventListener('pointermove', move); room.removeEventListener('pointerup', stop); room.removeEventListener('pointercancel', stop); };
      room.addEventListener('pointermove', move);
      room.addEventListener('pointerup', stop);
      room.addEventListener('pointercancel', stop);
    });
  }

  function renderAll(): void {
    watch.disconnect();
    ensureRoom();
    if (!nb) nb = createNotebook(['Map', 'Draw', 'Zone', 'Setup', 'Create'], (i) => PAGES[i]());
    renderSide();
    dialog.replaceChildren(
      ...(view ? [view.canvas] : []),
      h('div.modal-head', {}, h('b', {}, 'Layout creator'), h('span.hint', {}, 'Sketch the map’s shape, then build it with Create map.'), h('button', { onclick: close, 'aria-label': 'Close' }, '✕')),
      h('div.layout-body', {}, stage),
      nb.el);
    if (view) {
      view.start();
      watch.observe(dialog);
      if (dialog.clientWidth && dialog.clientHeight) view.resize(dialog.clientWidth, dialog.clientHeight);
    }
    regrow();
  }

  return {
    open: (mode) => {
      // Something on the sheet at once: the last sketch, or a surprise.
      layout = restore() ?? (() => { const s = seed() + 1, l = surprise(12288, { seed: s, points: 5 }); dress(l, s); return l; })();
      if (layout.border) borderSpec = { ...layout.border };
      if (mode && mode !== 'mission' && layout.mode !== mode) { layout.mode = mode; placePoints(layout); save(layout); }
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
