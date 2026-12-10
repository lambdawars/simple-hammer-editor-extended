import { Plane, Raycaster, Vector2, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import type { MapEntity, MapSolid } from '../vmf/map.ts';
import { boxSolid, solidBounds } from '../edit/brushes.ts';
import { entityNode } from '../edit/actions.ts';
import { KITS, type ParamValue } from '../lw/kits.ts';
import { emptySketch, SKETCH_CELL, type Sketch } from '../gen/sketch.ts';
import '../gen/poi/catalogue.ts';
import { WORLD_STYLES, type WorldStyleId } from '../gen/worldStyles.ts';
import { buildAreaBrush, commitAreaBrush, type AreaBrushResult } from '../gen/areaBrush.ts';
import {
  addPlace, applyStudioToSketch, effectiveGuards, emptyStudio, GOAL_INFO, GOAL_ORDER, GOAL_RADIUS, LENGTH_INFO, mainRoute, moveRoutePlace,
  objectiveText, placeById, previousMainGoal, removePlace, sideGoals, studioHint, studioMission, studioRoute, studioSummary,
  DIFFICULTY_INFO, type Difficulty, type GoalKind, type MissionLength, type PlaceStamp, type StudioPlace, type StudioState,
  type StudioTool, type StudioEnemy,
} from '../gen/missionStudio.ts';
import { MissionStudioOverlay } from '../render/missionStudioOverlay.ts';
import { AreaBrushPreview } from '../render/areaBrushPreview.ts';
import { buildSpaceGrid, routePaths, type SpaceGrid, type SpacePath } from '../gen/missionSpace.ts';
import { h, toast } from './dom.ts';

type Pt = [number, number];
const ROUTE_COLOR = '#e9952a';
const START_COLOR = '#8fe0ff';
const EXIT_COLOR = '#8fcf98';
const ENEMY_COLOR = '#e0524a';
const TOOL_INFO: { id: StudioTool; letter: string; label: string; hint: string }[] = [
  { id: 'select', letter: 'S', label: 'Select', hint: 'Click a place to select it; drag to move it' },
  { id: 'start', letter: 'P', label: 'Start', hint: 'Place the player start' },
  { id: 'place', letter: 'O', label: 'Objective', hint: 'Place an objective: capture, clear, hold, reach, destroy or protect' },
  { id: 'world', letter: 'W', label: 'World', hint: 'Brush in a forest, village, city, landscape or other area with a live preview' },
  { id: 'enemy', letter: 'E', label: 'Enemy', hint: 'Add an extra enemy group' },
  { id: 'exit', letter: 'X', label: 'Exit', hint: 'Place the extraction point' },
  { id: 'erase', letter: 'D', label: 'Erase', hint: 'Click a place to remove it' },
];
const LOOKS: { value: '' | PlaceStamp; label: string }[] = [
  { value: '', label: 'Auto' }, { value: 'flag', label: 'Open' }, { value: 'checkpoint', label: 'Roadside' },
  { value: 'outpost', label: 'Walled' }, { value: 'village', label: 'Built-up' }, { value: 'forest', label: 'Woods' },
];
const CELL_METRES = SKETCH_CELL * 0.01905;
const BRUSH_META: Record<WorldStyleId, { letter: string; color: string }> = {
  forest: { letter: 'T', color: '#4f8a4a' },
  village: { letter: 'V', color: '#c7a06a' },
  'city-grid': { letter: 'C', color: '#8fb8d8' },
  landscape: { letter: 'L', color: '#7fb36a' },
  industrial: { letter: 'I', color: '#9a8f7a' },
  combine: { letter: 'K', color: '#6f8794' },
  ruins: { letter: 'R', color: '#8a7a6a' },
  xen: { letter: 'X', color: '#a05ad0' },
};


interface BrushBox { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; tone: number }
interface Bounds { minX: number; minY: number; maxX: number; maxY: number }
type BoundsHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const m = (units: number) => (units * 0.01905).toFixed(0);
const secs = (seconds: number) => (seconds < 90 ? Math.round(seconds) + ' s' : Math.floor(seconds / 60) + ' min ' + String(Math.round(seconds % 60)).padStart(2, '0') + ' s');
/** The `h` helper needs a literal tag; this builds one of the two button forms. */
const btn = (classes: string, active = false) => (active ? classes + '.active' : classes) as 'button';

/**
 * The minimal singleplayer mission designer, as a prototype. A mission is a route of objectives: a start, a few
 * goals (Capture, Clear, Hold, Reach, Destroy, Protect) and an exit. The objective text, guards, targets, waves and
 * stage graph are derived from the goal; location dressing is optional. One tool rail, map, inspector and stage strip.
 */
export function mountMissionStudio(editor: Editor, hooks: { play(skipGenerate: boolean): void }): { open(): void; dialog: HTMLElement } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal.mission-studio');
  backdrop.append(dialog);
  document.body.append(backdrop);

  const state: StudioState = emptyStudio();
  const overlay = new MissionStudioOverlay(editor);
  const areaPreview = new AreaBrushPreview(editor);
  let tool: StudioTool = 'start';
  let armedGoal: GoalKind = 'capture';
  let selectedId: string | null = null;
  let sideParent: string | null = null;
  let view: '2d' | 'top' | '3d' = '2d';
  let showScale = true;
  let center: Pt = [0, 0];
  let zoom = 0.12;
  let hover: Pt | null = null;
  let seeded = false;
  let savedCamera: { view: '3d' | 'top'; pos: Vector3; target: Vector3; topCenter: Vector2; topZoom: number } | null = null;
  let savedGridVisible = true;
  let playable: Bounds | null = null;
  let spaceOn = false;
  let space: SpaceGrid | null = null;
  let spaceCanvas: HTMLCanvasElement | null = null;
  let spacePaths: SpacePath[] = [];
  let spaceDirty = true;
  let boundsDrag: { handle: BoundsHandle; start: Pt; startBounds: Bounds } | null = null;
  let savedClipping: Plane[] = [];
  let brushStyle: WorldStyleId = 'forest';
  let brushSizeMetres = 64;
  let brushSeed = 1;
  let brushPreview: AreaBrushResult | null = null;
  let brushPreviewKey = '';
  let brushLoading = false;
  let brushSuppressed = false;
  let brushCommitScreen: Pt | null = null;
  let brushPos: Pt = [0, 0];
  let brushZ = 0;

  const canvas = h('canvas.ms-canvas') as HTMLCanvasElement;
  const wrap = h('div.ms-canvas-wrap', {}, canvas);
  const hintEl = h('div.ms-hint');
  const emptyEl = h('div.ms-empty', { hidden: true });
  const stampBar = h('div.ms-stampbar', { hidden: true });
  const rail = h('div.ms-rail');
  const side = h('div.ms-side');
  const strip = h('div.ms-strip');
  const summary = h('span.ms-summary');
  const title = h('b.ms-title', {}, 'Mission');
  const view2d = h('button', { onclick: () => setView('2d'), title: 'Plan: the editable 2D schematic' }, '2D');
  const viewTop = h('button', { onclick: () => setView('top'), title: 'Top: the real map from above, orthographic' }, 'Top');
  const view3d = h('button', { onclick: () => setView('3d') }, '3D');
  const viewSeg = h('div.seg.ms-view', {}, view2d, viewTop, view3d);
  const mapChip = h('button.ms-mapchip', { onclick: () => { if (view !== '2d') setView('2d'); select(null); side.scrollTop = 0; }, title: 'Playable area and map size' });
  const spaceBtn = h('button', { onclick: () => { spaceOn = !spaceOn; spaceDirty = true; updateChrome(); draw(); }, title: 'Show walkable ground, walls, narrow gaps and whether the route can be walked' }, 'Space');
  const scaleBtn = h('button.ms-3d-only', { onclick: () => { showScale = !showScale; updateChrome(); draw(); }, title: 'Show a 10 m grid, a 1.8 m person, a 4.5 m car and a 15 x 10 m building next to the selected place' }, 'Scale');
  const gameBtn = h('button.ms-3d-only', { onclick: () => { const p = placeById(state, selectedId) ?? studioRoute(state).find((x) => x.kind === 'goal') ?? studioRoute(state)[0]; if (p) overlay.gameView(p); }, title: 'Look at the selected place with the game\'s RTS camera angle and height' }, 'Game camera');
  const focusBtn = h('button.ms-3d-only', { onclick: () => overlay.overview(state, playBounds()), title: 'Frame the whole route' }, 'Frame route');
  const hint3d = h('div.ms-3dhint', {}, 'Right-drag look · middle-drag pan · wheel zoom · 3D is for judging scale; edit in 2D');
  const spaceLegend = h('div.ms-legend', { hidden: true },
    h('span', {}, h('i', { style: { background: '#5fb973' } }), 'Walkable'),
    h('span', {}, h('i', { style: { background: '#e6a03c' } }), 'Narrow'),
    h('span', {}, h('i', { style: { background: '#cd463c' } }), 'Blocked'),
    h('span', {}, h('i', { style: { background: '#e0524a', borderStyle: 'dashed' } }), 'No path'));
  wrap.append(hintEl, emptyEl, stampBar);

  dialog.append(
    h('div.ms-head', {}, title, summary, mapChip, spaceBtn, h('span.spacer'), scaleBtn, gameBtn, focusBtn, viewSeg,
      h('button', { onclick: () => apply(false), title: 'Write the route and mission into the map or sketch' }, 'Apply'),
      h('button.primary', { onclick: () => apply(true), title: 'Apply, compile and launch Lambda Wars' }, 'Play'),
      h('button', { onclick: () => close(), title: 'Close' }, 'X')),
    h('div.ms-body', {}, rail, wrap, side),
    strip,
    hint3d,
    spaceLegend,
  );

  // Cached map backdrop and brush boxes: the map does not change while this dialog is open.
  let boxes: BrushBox[] = [];
  let bounds: Bounds = { minX: -8192, minY: -8192, maxX: 8192, maxY: 8192 };
  let worldBounds: Bounds = { ...bounds };
  let backdrop2d: HTMLCanvasElement | null = null;
  let backdropBounds: Bounds | null = null;

  const resize = () => {
    const w = Math.max(320, wrap.clientWidth), hgt = Math.max(240, wrap.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = hgt + 'px';
  };

  const cssSize = () => ({ w: canvas.clientWidth || 1, h: canvas.clientHeight || 1 });

  function readMap(): void {
    const solids = editor.doc.allSolids();
    const b: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    boxes = [];
    for (const s of solids) {
      const box = solidBounds(s);
      if (box.isEmpty()) continue;
      b.minX = Math.min(b.minX, box.min.x); b.minY = Math.min(b.minY, box.min.y);
      b.maxX = Math.max(b.maxX, box.max.x); b.maxY = Math.max(b.maxY, box.max.y);
      // Sky, trigger and huge volumes are not useful in a blockout.
      if (box.max.z - box.min.z > 2400 || box.max.z > 4000) continue;
      if (s.entity && /trigger_|func_areaportal|sky_camera/i.test(s.entity.classname)) continue;
      const tone = s.entity ? (s.entity.classname === 'func_detail' ? 1 : 2) : 0;
      boxes.push({ x0: box.min.x, y0: box.min.y, z0: box.min.z, x1: box.max.x, y1: box.max.y, z1: box.max.z, tone });
      if (boxes.length > 7000) break;
    }
    if (!Number.isFinite(b.minX)) {
      const sk = editor.sketch;
      if (sk) {
        const hx = (sk.w * SKETCH_CELL) / 2, hy = (sk.h * SKETCH_CELL) / 2;
        worldBounds = { minX: -hx, minY: -hy, maxX: hx, maxY: hy };
      } else worldBounds = { minX: -8192, minY: -8192, maxX: 8192, maxY: 8192 };
      bounds = { ...worldBounds };
    } else {
      worldBounds = { ...b };
      const pad = Math.max(512, Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.08);
      bounds = { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
    }
    backdrop2d = null;
    backdropBounds = null;
  }

  const playBounds = (): Bounds => playable ?? bounds;
  const viewBounds = (): Bounds => {
    const b = playBounds();
    return { minX: Math.min(bounds.minX, b.minX), minY: Math.min(bounds.minY, b.minY), maxX: Math.max(bounds.maxX, b.maxX), maxY: Math.max(bounds.maxY, b.maxY) };
  };
  const cellCount = (b: Bounds) => [Math.round((b.maxX - b.minX) / SKETCH_CELL), Math.round((b.maxY - b.minY) / SKETCH_CELL)] as const;
  const sizeMetres = (b: Bounds) => `${Math.round((b.maxX - b.minX) * 0.01905)} × ${Math.round((b.maxY - b.minY) * 0.01905)} m`;

  const syncMapChip = (): void => {
    const b = playBounds(), [cx, cy] = cellCount(b);
    mapChip.textContent = `Map ${cx} × ${cy}`;
    mapChip.title = `Playable area ${cx} × ${cy} cells · ${sizeMetres(b)}. ${view !== '2d' ? 'Click to resize in 2D.' : 'Drag the edge handles to resize.'}`;
    mapChip.classList.toggle('active', view === '2d');
  };

  function applyClipping(): void {
    if (view === '2d' || !playable) return;
    const b = playable;
    editor.renderer.clippingPlanes = [
      new Plane(new Vector3(1, 0, 0), -b.minX),
      new Plane(new Vector3(-1, 0, 0), b.maxX),
      new Plane(new Vector3(0, 1, 0), -b.minY),
      new Plane(new Vector3(0, -1, 0), b.maxY),
    ];
  }

  const setPlayable = (b: Bounds): void => {
    playable = b;
    spaceDirty = true;
    syncMapChip();
    applyClipping();
  };

  /** The space layer's texture: green open ground, amber near a wall, red blocked. */
  const renderSpaceCanvas = (g: SpaceGrid): HTMLCanvasElement => {
    const c = document.createElement('canvas');
    c.width = g.w; c.height = g.h;
    const ctx2 = c.getContext('2d')!;
    const img = ctx2.createImageData(g.w, g.h);
    const data = img.data;
    for (let i = 0; i < g.cells.length; i++) {
      const v = g.cells[i], o = i * 4;
      if (v === 2) { data[o] = 205; data[o + 1] = 70; data[o + 2] = 60; data[o + 3] = 108; }
      else if (v === 1) { data[o] = 230; data[o + 1] = 160; data[o + 2] = 60; data[o + 3] = 96; }
      else { data[o] = 95; data[o + 1] = 185; data[o + 2] = 115; data[o + 3] = 40; }
    }
    ctx2.putImageData(img, 0, 0);
    return c;
  };

  const ensureSpace = (): void => {
    if (!spaceOn || !playable) { space = null; spaceCanvas = null; spacePaths = []; return; }
    if (space && !spaceDirty) return;
    space = buildSpaceGrid(editor, playable, 64);
    spaceCanvas = renderSpaceCanvas(space);
    spacePaths = routePaths(space, mainRoute(state));
    spaceDirty = false;
  };

  const brushCells = (): number => clamp(Math.round(brushSizeMetres / CELL_METRES), 8, 48);

  const groundAt = (x: number, y: number): number => {
    // Prefer the street level around the area: the lower quartile avoids a single roof or pit deciding the height.
    const r = Math.max(512, Math.min(2048, (brushCells() * SKETCH_CELL) / 2));
    const hits: number[] = [];
    for (let sx = -2; sx <= 2; sx++) for (let sy = -2; sy <= 2; sy++) {
      const hit = editor.world.raycast(new Raycaster(new Vector3(x + (sx * r) / 2, y + (sy * r) / 2, 40000), new Vector3(0, 0, -1)));
      if (hit && hit.point.z > -4096) hits.push(hit.point.z);
    }
    if (!hits.length) return 0;
    hits.sort((a, b) => a - b);
    return Math.round(hits[Math.floor((hits.length - 1) * 0.25)]);
  };

  function ensureBrushPreview(force = false): void {
    const cells = brushCells();
    const key = `${brushStyle}|${cells}|${brushSeed}`;
    if (!force && brushPreview && brushPreviewKey === key) return;
    brushPreviewKey = key;
    brushLoading = true;
    try {
      brushPreview = buildAreaBrush(brushStyle, cells, brushSeed);
      areaPreview.set(brushPreview);
      areaPreview.setPosition(new Vector3(brushPos[0], brushPos[1], brushZ));
    } catch (e) {
      brushPreview = null;
      areaPreview.set(null);
      toast(editor.container, `Area preview failed: ${String((e as Error).message ?? e)}`, 5000);
    } finally {
      brushLoading = false;
    }
  }

  function setBrushPosition(x: number, y: number, z: number): void {
    brushPos = [x, y];
    brushZ = z;
    areaPreview.setPosition(new Vector3(Math.round(x), Math.round(y), Math.round(z)));
  }

  function commitBrushAt(x: number, y: number, z: number, screen?: Pt): void {
    ensureBrushPreview();
    if (!brushPreview) return;
    const result = commitAreaBrush(editor, brushPreview, new Vector3(x, y, z));
    editor.dirty = true;
    readMap();
    backdrop2d = null;
    backdropBounds = null;
    spaceDirty = true;
    // The placed patch is now real map geometry. Hide the preview until the cursor moves, so the two don't
    // draw on top of each other; the next placement also gets a fresh seed.
    brushSuppressed = true;
    brushCommitScreen = screen ?? null;
    brushSeed = Math.floor(Math.random() * 1e6) + 1;
    brushPreviewKey = '';
    brushPreview = null;
    areaPreview.set(null);
    renderInspector();
    toast(editor.container, `Placed ${WORLD_STYLES.find((s) => s.id === brushStyle)?.label ?? 'area'}: ${result.solids} brushes, ${result.entities} props · new seed ${brushSeed}`, 4500);
    draw();
  }

  function renderBrushPanel(): void {
    const info = WORLD_STYLES.find((s) => s.id === brushStyle) ?? WORLD_STYLES[0];
    const styleSelect = h('select', { onchange: (e: Event) => {
      brushStyle = (e.target as HTMLSelectElement).value as WorldStyleId;
      brushSuppressed = false;
      brushCommitScreen = null;
      brushPreviewKey = '';
      ensureBrushPreview();
      renderStamps(); renderInspector(); updateChrome(); draw();
    } }, ...WORLD_STYLES.map((s) => h('option', { value: s.id }, s.label)));
    styleSelect.value = brushStyle;
    const sizeValue = h('b', { style: { minWidth: '48px', textAlign: 'right' } }, `${Math.round(brushSizeMetres)} m`);
    const size = h('input', {
      type: 'range', min: '40', max: '120', step: '8', value: String(brushSizeMetres),
      oninput: (e: Event) => {
        brushSizeMetres = Number((e.target as HTMLInputElement).value);
        sizeValue.textContent = `${Math.round(brushSizeMetres)} m`;
      },
      onchange: () => { brushSuppressed = false; brushCommitScreen = null; brushPreviewKey = ''; ensureBrushPreview(); renderInspector(); draw(); },
    });
    const seed = h('input', { type: 'number', min: '1', value: String(brushSeed), title: 'Brush seed' }) as HTMLInputElement;
    seed.addEventListener('change', () => { brushSeed = Math.max(1, Math.round(Number(seed.value) || 1)); brushSuppressed = false; brushCommitScreen = null; brushPreviewKey = ''; ensureBrushPreview(); renderInspector(); draw(); });
    const shuffle = h('button', {
      onclick: () => { brushSeed = Math.floor(Math.random() * 1e6) + 1; seed.value = String(brushSeed); brushSuppressed = false; brushCommitScreen = null; brushPreviewKey = ''; ensureBrushPreview(); renderInspector(); draw(); },
    }, 'Shuffle');
    side.replaceChildren(
      h('h3', {}, 'World brush'),
      h('div.ms-selected', {}, h('span.ms-dot', { style: { background: BRUSH_META[brushStyle].color } }), h('b', {}, info.label)),
      h('div.ms-field', {}, h('label', {}, 'Style'), styleSelect),
      h('div.ms-field', {}, h('label', {}, 'Size'), h('div.ms-row', {}, size, sizeValue)),
      h('div.ms-field', {}, h('label', {}, 'Footprint'), h('div.ms-objective', {}, 'Circle')),
      h('div.ms-field', {}, h('label', {}, 'Seed'), h('div.ms-row', {}, seed, shuffle)),
      h('p.hint', {}, 'Click the map to place this area. The 2D footprint and 3D preview use the real brushes, props and materials.'),
      brushLoading ? h('p.hint', {}, 'Building preview…') : h('button', { style: { width: '100%' }, onclick: () => { ensureBrushPreview(true); renderInspector(); draw(); } }, 'Rebuild preview'),
    );
  }

  function buildBackdrop2d(): void {
    const w = bounds.maxX - bounds.minX, hgt = bounds.maxY - bounds.minY;
    const maxPx = 1600;
    const k = maxPx / Math.max(w, hgt);
    const cw = Math.max(32, Math.ceil(w * k)), ch = Math.max(32, Math.ceil(hgt * k));
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const g = c.getContext('2d')!;
    g.fillStyle = '#1b2117'; g.fillRect(0, 0, cw, ch);
    const X = (x: number) => ((x - bounds.minX) / w) * cw;
    const Y = (y: number) => ch - ((y - bounds.minY) / hgt) * ch;
    // ground cells of the sketch, or the map's brush footprints
    if (editor.sketch) {
      const sk = editor.sketch, C = SKETCH_CELL, hx = (sk.w * C) / 2, hy = (sk.h * C) / 2;
      const cellW = (C / w) * cw, cellH = (C / hgt) * ch;
      for (let y = 0; y < sk.h; y++) for (let x = 0; x < sk.w; x++) {
        const i = y * sk.w + x;
        const f = sk.features[i];
        let color: string | null = null;
        if (f === 1) color = '#8a5a43';
        else if (f === 2) color = '#315f2e';
        else if (f === 3) color = '#8e8a7d';
        else if (f === 4) color = '#59504a';
        else if (f === 5) color = '#4f6d86';
        else {
          const s = sk.surface[i];
          color = s === 0 ? '#39492a' : s === 1 ? '#5a4632' : s === 2 ? '#57544e' : s === 3 ? '#4e4c47' : '#463f39';
        }
        g.fillStyle = color;
        g.fillRect(X(x * C - hx), Y((y + 1) * C - hy), cellW + 0.5, cellH + 0.5);
      }
    } else {
      // a simple top-down silhouette of every brush
      for (const b of boxes) {
        g.fillStyle = b.tone === 2 ? '#343a3f' : b.tone === 1 ? '#42484b' : '#4b504a';
        g.fillRect(X(b.x0), Y(b.y1), Math.max(1, ((b.x1 - b.x0) / w) * cw), Math.max(1, ((b.y1 - b.y0) / hgt) * ch));
      }
    }
    // major grid
    g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 1;
    const step = 1024;
    for (let x = Math.ceil(bounds.minX / step) * step; x <= bounds.maxX; x += step) { g.beginPath(); g.moveTo(X(x), 0); g.lineTo(X(x), ch); g.stroke(); }
    for (let y = Math.ceil(bounds.minY / step) * step; y <= bounds.maxY; y += step) { g.beginPath(); g.moveTo(0, Y(y)); g.lineTo(cw, Y(y)); g.stroke(); }
    // map edge
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2; g.strokeRect(1, 1, cw - 2, ch - 2);
    backdrop2d = c;
    backdropBounds = { ...bounds };
  }

  function isoScreen(x: number, y: number, z: number): Pt {
    const c = cssSize();
    const cx = (center[0] - center[1]) * 0.866, cy = (center[0] + center[1]) * 0.5;
    return [c.w / 2 + ((x - y) * 0.866 - cx) * zoom, c.h / 2 - (((x + y) * 0.5 - z) - cy) * zoom];
  }

  function worldToScreen(x: number, y: number, z = 0): Pt {
    if (view === '3d') return isoScreen(x, y, z);
    const c = cssSize();
    return [c.w / 2 + (x - center[0]) * zoom, c.h / 2 - (y - center[1]) * zoom];
  }

  function screenToWorld(sx: number, sy: number): Pt {
    const c = cssSize();
    if (view !== '3d') return [center[0] + (sx - c.w / 2) / zoom, center[1] - (sy - c.h / 2) / zoom];
    const cx = (center[0] - center[1]) * 0.866, cy = (center[0] + center[1]) * 0.5;
    const ix = (sx - c.w / 2) / zoom + cx;
    const iy = -(sy - c.h / 2) / zoom + cy;
    const sum = iy * 2, diff = ix / 0.866;
    return [(sum + diff) / 2, (sum - diff) / 2];
  }

  function fitView(): void {
    const c = cssSize();
    const vb = viewBounds();
    const bw = Math.max(1, vb.maxX - vb.minX), bh = Math.max(1, vb.maxY - vb.minY);
    center = [(vb.minX + vb.maxX) / 2, (vb.minY + vb.maxY) / 2];
    zoom = clamp(Math.min(c.w / (bw * 1.18), c.h / (bh * 1.18)), 0.005, 4);
  }

  function setView(next: '2d' | 'top' | '3d'): void {
    if (next === view) return;
    if (next !== '2d') {
      if (view === '2d') {
        savedCamera = {
          view: editor.view,
          pos: editor.camera.position.clone(),
          target: editor.camera.position.clone().add(editor.controls.forward()),
          topCenter: editor.topView.center.clone(),
          topZoom: editor.topView.zoom,
        };
        savedGridVisible = editor.gridHelper.visible;
        savedClipping = editor.renderer.clippingPlanes.slice();
      }
      view = next;
      document.body.classList.add('mission-preview3d');
      backdrop.classList.add('preview3d');
      dialog.classList.add('preview3d');
      wrap.hidden = true;
      editor.gridHelper.visible = false;
      editor.setView3dOrTop(next === 'top' ? 'top' : '3d');
      applyClipping();
      overlay.show();
      overlay.update(state, selectedId, showScale);
      editor.selection.clear();
      if (tool === 'world') { ensureBrushPreview(); if (!brushSuppressed) areaPreview.show(); }
      requestAnimationFrame(() => {
        if (view === next) {
          overlay.overview(state, playBounds());
          if (view === 'top') editor.topView.apply();
        }
      });
    } else {
      overlay.hide();
      areaPreview.hide();
      view = '2d';
      document.body.classList.remove('mission-preview3d');
      backdrop.classList.remove('preview3d');
      dialog.classList.remove('preview3d');
      wrap.hidden = false;
      editor.gridHelper.visible = savedGridVisible;
      editor.renderer.clippingPlanes = savedClipping;
      savedClipping = [];
      if (savedCamera) {
        editor.setView3dOrTop(savedCamera.view);
        if (savedCamera.view === '3d') editor.setView(savedCamera.pos, savedCamera.target);
        else {
          editor.topView.center.copy(savedCamera.topCenter);
          editor.topView.zoom = savedCamera.topZoom;
          editor.topView.apply();
        }
        savedCamera = null;
      }
      requestAnimationFrame(() => { resize(); fitView(); draw(); });
    }
    view2d.classList.toggle('active', view === '2d');
    viewTop.classList.toggle('active', view === 'top');
    view3d.classList.toggle('active', view === '3d');
    updateChrome();
    draw();
  }

  function close(): void {
    if (view !== '2d') setView('2d');
    areaPreview.hide();
    backdrop.hidden = true;
  }

  // ---------- drawing ----------
  const ctx = canvas.getContext('2d')!;

  function drawGrid2d(): void {
    const c = cssSize();
    const step = zoom > 0.12 ? 512 : zoom > 0.04 ? 1024 : 4096;
    const [x0, y1] = screenToWorld(0, 0), [x1, y0] = screenToWorld(c.w, c.h);
    ctx.strokeStyle = 'rgba(255,255,255,0.055)'; ctx.lineWidth = 1;
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
      const [sx] = worldToScreen(x, 0); ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, c.h); ctx.stroke();
    }
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
      const [, sy] = worldToScreen(0, y); ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(c.w, sy); ctx.stroke();
    }
  }

  function poly(pts: Pt[], fill: string, stroke?: string, width = 1): void {
    if (!pts.length) return;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  function groundCircle(x: number, y: number, r: number, z = 0): Pt[] {
    const out: Pt[] = [];
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      out.push(worldToScreen(x + Math.cos(a) * r, y + Math.sin(a) * r, z));
    }
    return out;
  }

  const handlePoints = (b: Bounds): { h: BoundsHandle; p: Pt }[] => {
    const mx = (b.minX + b.maxX) / 2, my = (b.minY + b.maxY) / 2;
    return [
      { h: 'nw', p: worldToScreen(b.minX, b.maxY) }, { h: 'n', p: worldToScreen(mx, b.maxY) }, { h: 'ne', p: worldToScreen(b.maxX, b.maxY) },
      { h: 'e', p: worldToScreen(b.maxX, my) }, { h: 'se', p: worldToScreen(b.maxX, b.minY) }, { h: 's', p: worldToScreen(mx, b.minY) },
      { h: 'sw', p: worldToScreen(b.minX, b.minY) }, { h: 'w', p: worldToScreen(b.minX, my) },
    ];
  };

  const handleAt = (screen: Pt): BoundsHandle | null => {
    if (!playable || view !== '2d') return null;
    for (const { h, p } of handlePoints(playable)) if (Math.hypot(p[0] - screen[0], p[1] - screen[1]) < 11) return h;
    return null;
  };

  function drawPlayable2d(): void {
    if (!playable) return;
    const c = cssSize();
    const [x0, y0] = worldToScreen(playable.minX, playable.maxY);
    const [x1, y1] = worldToScreen(playable.maxX, playable.minY);
    // dim everything outside the playable area
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, c.w, c.h);
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.fillStyle = 'rgba(5,7,5,0.48)';
    ctx.fill('evenodd');
    ctx.restore();
    if (spaceOn && spaceCanvas && !boundsDrag) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = 0.9;
      ctx.drawImage(spaceCanvas, x0, y0, x1 - x0, y1 - y0);
      ctx.restore();
    }
    ctx.strokeStyle = '#f0d060'; ctx.lineWidth = 2; ctx.setLineDash([7, 5]);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setLineDash([]);
    // edge and corner handles
    for (const { p } of handlePoints(playable)) {
      ctx.fillStyle = '#f0d060'; ctx.strokeStyle = '#111'; ctx.lineWidth = 1;
      ctx.fillRect(p[0] - 4, p[1] - 4, 8, 8); ctx.strokeRect(p[0] - 4, p[1] - 4, 8, 8);
    }
    const [cx, cy] = cellCount(playable);
    const label = `${cx} × ${cy} cells  ·  ${sizeMetres(playable)}`;
    ctx.font = '600 11px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const w = ctx.measureText(label).width + 14;
    ctx.fillStyle = 'rgba(12,14,12,0.86)'; ctx.fillRect((x0 + x1) / 2 - w / 2, y0 - 20, w, 18);
    ctx.fillStyle = '#f0d060'; ctx.fillText(label, (x0 + x1) / 2, y0 - 5);
  }

  function drawSpacePaths2d(): void {
    if (!spaceOn || !spacePaths.length) return;
    let blockedLabel = false;
    for (const sp of spacePaths) {
      if (sp.points.length < 2) continue;
      ctx.beginPath();
      sp.points.forEach(([x, y], i) => { const [sx, sy] = worldToScreen(x, y); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
      ctx.strokeStyle = sp.blocked ? '#e0524a' : sp.narrow ? '#e8a33a' : '#5fd16a';
      ctx.lineWidth = 4; ctx.globalAlpha = 0.95; ctx.setLineDash(sp.blocked ? [8, 6] : []);
      ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
      if (sp.blocked && !blockedLabel) {
        blockedLabel = true;
        const [mx, my] = sp.points[Math.floor(sp.points.length / 2)];
        const [sx, sy] = worldToScreen(mx, my);
        const text = 'No walkable path';
        ctx.font = '600 11px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        const w = ctx.measureText(text).width + 12;
        ctx.fillStyle = 'rgba(30,10,8,0.9)'; ctx.fillRect(sx - w / 2, sy - 28, w, 18);
        ctx.fillStyle = '#e0524a'; ctx.fillText(text, sx, sy - 13);
      }
    }
  }

  function drawSpaceProbe(): void {
    if (!spaceOn || !space || !hover || view !== '2d') return;
    const kind = space.atWorld(hover[0], hover[1]);
    const metres = (space.clearanceAt(hover[0], hover[1]) * space.cell * 0.01905);
    const [sx, sy] = worldToScreen(hover[0], hover[1]);
    const text = kind === 2 ? 'Blocked' : kind === 1 ? `Narrow  ·  ${metres.toFixed(1)} m to a wall` : `Walkable  ·  ${metres.toFixed(1)} m to a wall`;
    const color = kind === 2 ? '#e0524a' : kind === 1 ? '#e8a33a' : '#5fd16a';
    ctx.font = '11px Barlow, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 18;
    ctx.fillStyle = 'rgba(10,12,10,0.88)'; ctx.fillRect(sx + 16, sy - 10, w, 20);
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(sx + 24, sy, 4, 0, 6.3); ctx.fill();
    ctx.fillStyle = '#ece9e2'; ctx.fillText(text, sx + 32, sy);
  }

  function drawSideBranches2d(): void {
    for (const side of sideGoals(state)) {
      const parent = placeById(state, side.parent ?? null) ?? previousMainGoal(state, side);
      if (!parent) continue;
      const [ax, ay] = worldToScreen(parent.x, parent.y);
      const [bx, by] = worldToScreen(side.x, side.y);
      ctx.strokeStyle = '#7fd1c1'; ctx.globalAlpha = 0.75; ctx.lineWidth = 2; ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      ctx.font = '10px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const text = 'optional';
      const w = ctx.measureText(text).width + 10;
      ctx.fillStyle = 'rgba(10,14,12,0.82)'; ctx.fillRect(mx - w / 2, my - 8, w, 15);
      ctx.fillStyle = '#7fd1c1'; ctx.fillText(text, mx, my);
    }
  }

  function drawRoute(): void {
    const route = mainRoute(state);
    const z = view === '3d' ? 16 : 0;
    ctx.strokeStyle = ROUTE_COLOR; ctx.globalAlpha = 0.85; ctx.lineWidth = 3; ctx.setLineDash([]);
    for (let i = 1; i < route.length; i++) {
      const a = worldToScreen(route[i - 1].x, route[i - 1].y, z), b = worldToScreen(route[i].x, route[i].y, z);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      // arrow
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const mx = a[0] + (b[0] - a[0]) * 0.62, my = a[1] + (b[1] - a[1]) * 0.62;
      ctx.fillStyle = ROUTE_COLOR;
      ctx.beginPath(); ctx.moveTo(mx + Math.cos(ang) * 8, my + Math.sin(ang) * 8);
      ctx.lineTo(mx + Math.cos(ang + 2.6) * 7, my + Math.sin(ang + 2.6) * 7);
      ctx.lineTo(mx + Math.cos(ang - 2.6) * 7, my + Math.sin(ang - 2.6) * 7);
      ctx.closePath(); ctx.fill();
      // distance label
      const mid = worldToScreen((route[i - 1].x + route[i].x) / 2, (route[i - 1].y + route[i].y) / 2, z);
      const units = Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y);
      const label = `${m(units)} m · ${secs((units * 1.15) / 224)}`;
      ctx.font = '10px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(label).width + 10;
      ctx.fillStyle = 'rgba(10,12,10,0.78)'; ctx.fillRect(mid[0] - w / 2, mid[1] - 8, w, 16);
      ctx.fillStyle = '#d8d6cf'; ctx.fillText(label, mid[0], mid[1] + 0.5);
    }
    ctx.globalAlpha = 1;
  }

  function drawFootprint2d(p: StudioPlace): void {
    if (p.kind === 'start' || p.kind === 'enemy') return;
    const color = p.kind === 'exit' ? EXIT_COLOR : GOAL_INFO[p.goal].color;
    const r = p.radius;
    ctx.save();
    ctx.globalAlpha = 0.15;
    poly(groundCircle(p.x, p.y, r), color);
    ctx.restore();
    ctx.strokeStyle = color; ctx.globalAlpha = 0.8; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
    const ring = groundCircle(p.x, p.y, r);
    ctx.beginPath(); ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (p.stamp === 'outpost' || p.stamp === 'compound') {
      const [x0, y1] = worldToScreen(p.x - r, p.y + r), [x1, y0] = worldToScreen(p.x + r, p.y - r);
      ctx.strokeStyle = '#d8d0c2'; ctx.lineWidth = 3;
      ctx.strokeRect(x0, y1, x1 - x0, y0 - y1);
      // gate on the south side
      const gate = Math.max(8, r * zoom * 0.22);
      const [gx, gy] = worldToScreen(p.x, p.y - r);
      ctx.strokeStyle = '#1b2117'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(gx - gate, gy); ctx.lineTo(gx + gate, gy); ctx.stroke();
    }
  }

  function placeColor(p: StudioPlace): string {
    if (p.kind === 'start') return START_COLOR;
    if (p.kind === 'exit') return EXIT_COLOR;
    if (p.kind === 'enemy') return ENEMY_COLOR;
    return GOAL_INFO[p.goal].color;
  }

  function drawPlace2d(p: StudioPlace): void {
    drawFootprint2d(p);
    const [sx, sy] = worldToScreen(p.x, p.y);
    const color = placeColor(p);
    const selected = p.id === selectedId;
    if (selected) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, 17, 0, 6.3); ctx.stroke(); }
    ctx.fillStyle = color; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(sx, sy, p.kind === 'enemy' ? 9 : 12, 0, 6.3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = p.kind === 'enemy' ? '#fff' : '#111'; ctx.font = 'bold 11px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const letter = p.kind === 'start' ? 'S' : p.kind === 'exit' ? 'X' : p.kind === 'enemy' ? '!' : GOAL_INFO[p.goal].letter;
    ctx.fillText(letter, sx, sy + 0.5);
    ctx.font = 'bold 12px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillStyle = '#ece9e2';
    const sub = p.kind === 'enemy' ? `${effectiveGuards(state, p)} guards` : (p.optional ? 'Optional · ' : '') + objectiveText(state, p);
    const labelY = sy + 18;
    ctx.fillStyle = 'rgba(10,12,10,0.7)';
    const w = Math.max(ctx.measureText(p.name).width, ctx.measureText(sub).width) + 12;
    ctx.fillRect(sx - w / 2, labelY - 2, w, 30);
    ctx.fillStyle = '#ece9e2'; ctx.fillText(p.name, sx, labelY);
    ctx.font = '10px Barlow, sans-serif'; ctx.fillStyle = '#a3a7a9'; ctx.fillText(sub, sx, labelY + 14);
  }

  function drawGhost(): void {
    if (!hover || tool === 'select' || tool === 'erase' || tool === 'world') return;
    const kind = tool === 'place' ? 'goal' : tool;
    const info = kind === 'goal' ? GOAL_INFO[armedGoal] : null;
    const name = kind === 'start' ? 'Start' : kind === 'exit' ? 'Extraction' : kind === 'enemy' ? 'Guards' : info?.label ?? 'Objective';
    const color = kind === 'start' ? START_COLOR : kind === 'exit' ? EXIT_COLOR : kind === 'enemy' ? ENEMY_COLOR : info?.color ?? ROUTE_COLOR;
    const r = kind === 'goal' ? GOAL_RADIUS[armedGoal] : 480;
    if (info) {
      const ring = groundCircle(hover[0], hover[1], r, 0);
      poly(ring, color + '20', color + 'aa', 2);
    }
    const [sx, sy] = worldToScreen(hover[0], hover[1], 0);
    ctx.globalAlpha = 0.7; ctx.fillStyle = color; ctx.beginPath(); ctx.arc(sx, sy, 12, 0, 6.3); ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = '#ece9e2'; ctx.font = 'bold 12px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(name, sx, sy + 17);
  }

  function drawBrushPreview2d(): void {
    if (tool !== 'world' || brushSuppressed) return;
    const at = hover ?? brushPos;
    const half = brushPreview?.half ?? (brushCells() * SKETCH_CELL) / 2;
    const pts = groundCircle(at[0], at[1], half);
    poly(pts, 'rgba(7,10,9,0.38)', '#7fd1c1', 2.5);
    if (brushPreview) {
      ctx.globalAlpha = 0.82;
      for (const s of brushPreview.shapes) {
        const [x0, y1] = worldToScreen(at[0] + s.x0, at[1] + s.y1);
        const [x1, y0] = worldToScreen(at[0] + s.x1, at[1] + s.y0);
        const w = Math.max(1, x1 - x0), hgt = Math.max(1, y0 - y1);
        ctx.fillStyle = s.color;
        ctx.fillRect(x0, y1, w, hgt);
        if (w > 3 && hgt > 3) {
          ctx.strokeStyle = 'rgba(0,0,0,0.42)'; ctx.lineWidth = 1;
          ctx.strokeRect(x0, y1, w, hgt);
        }
      }
      ctx.globalAlpha = 1;
    }
    const info = WORLD_STYLES.find((s) => s.id === brushStyle) ?? WORLD_STYLES[0];
    const [sx, sy] = worldToScreen(at[0], at[1] - half);
    ctx.font = '600 11px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const text = brushLoading ? `${info.label} · building preview…` : `${info.label} · ${Math.round(brushSizeMetres)} m`;
    const w = ctx.measureText(text).width + 12;
    ctx.fillStyle = 'rgba(10,14,12,0.84)'; ctx.fillRect(sx - w / 2, sy - 20, w, 18);
    ctx.fillStyle = '#7fd1c1'; ctx.fillText(text, sx, sy - 5);
  }

  function drawEmpty(): void {
    const route = studioRoute(state);
    emptyEl.hidden = route.length > 0;
    if (route.length) return;
    emptyEl.replaceChildren(
      h('div', { style: { fontSize: '20px', marginBottom: '6px' } }, 'Where does the player start?'),
      h('div.hint', {}, 'Click the map. Then place a few objectives and an exit.'),
    );
  }

  function draw2d(): void {
    const c = cssSize();
    ctx.fillStyle = '#141a12'; ctx.fillRect(0, 0, c.w, c.h);
    if (!backdrop2d || !backdropBounds) buildBackdrop2d();
    if (backdrop2d && backdropBounds) {
      const [x0, y0] = worldToScreen(backdropBounds.minX, backdropBounds.maxY);
      const [x1, y1] = worldToScreen(backdropBounds.maxX, backdropBounds.minY);
      ctx.drawImage(backdrop2d, x0, y0, x1 - x0, y1 - y0);
    }
    drawGrid2d();
    drawPlayable2d();
    drawRoute();
    drawSideBranches2d();
    drawSpacePaths2d();
    for (const p of state.places) drawPlace2d(p);
    drawGhost();
    drawBrushPreview2d();
    drawSpaceProbe();
    // scale bar: 50 m
    const units = 50 / 0.01905;
    const vb = viewBounds();
    const [sx, sy] = worldToScreen(vb.minX + (vb.maxX - vb.minX) * 0.04, vb.minY + (vb.maxY - vb.minY) * 0.06);
    const len = units * zoom;
    if (len > 30 && len < c.w * 0.6) {
      ctx.strokeStyle = '#ece9e2'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + len, sy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(sx, sy - 5); ctx.lineTo(sx, sy + 5); ctx.moveTo(sx + len, sy - 5); ctx.lineTo(sx + len, sy + 5); ctx.stroke();
      ctx.fillStyle = '#ece9e2'; ctx.font = '11px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText('50 m', sx + len / 2, sy - 7);
    }
  }

  function draw(): void {
    if (!boundsDrag) ensureSpace();
    if (view !== '2d') {
      overlay.update(state, selectedId, showScale, { bounds: playBounds(), space, spaceCanvas, spacePaths, showSpace: spaceOn });
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw2d();
    drawEmpty();
  }

  // ---------- interaction ----------
  let drag: { id: string; dx: number; dy: number } | null = null;
  let pan: { screen: Pt; center: Pt; moved: boolean; button: number } | null = null;

  const eventPoint = (e: PointerEvent | WheelEvent): Pt => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  const pickPlace = (screen: Pt): StudioPlace | null => {
    let best: StudioPlace | null = null, bd = 24;
    for (const p of state.places) {
      const [sx, sy] = worldToScreen(p.x, p.y, view === '3d' ? 150 : 0);
      const d = Math.hypot(sx - screen[0], sy - screen[1]);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  };

  const select = (id: string | null, focus = false) => {
    if (id && tool === 'world') { tool = 'select'; areaPreview.hide(); }
    selectedId = id;
    if (focus) {
      const p = placeById(state, id);
      if (p) {
        if (view !== '2d') overlay.focus(p);
        else { center = [p.x, p.y]; zoom = Math.max(zoom, 0.09); }
      }
    }
    renderInspector();
    renderStrip();
    updateChrome();
    draw();
  };

  const afterAdd = (p: StudioPlace) => {
    selectedId = p.id;
    if (p.kind === 'start') tool = 'place';
    else if (p.kind === 'exit') tool = 'select';
    renderInspector();
    renderStrip();
    updateChrome();
    draw();
  };

  /** Arm a side objective: the next goal placed becomes an optional branch off `parentId`. */
  const beginSide = (parentId: string) => {
    sideParent = parentId;
    tool = 'place';
    renderRail();
    renderStamps();
    updateChrome();
    draw();
  };

  const cancel = () => {
    if (tool !== 'select' || sideParent) {
      tool = 'select';
      sideParent = null;
    } else if (selectedId) {
      selectedId = null;
    } else return;
    renderRail();
    renderInspector();
    renderStrip();
    updateChrome();
    draw();
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    removePlace(state, selectedId);
    selectedId = null;
    renderInspector();
    renderStrip();
    updateChrome();
    draw();
  };

  canvas.addEventListener('pointerdown', (e) => {
    const point = eventPoint(e);
    if (e.button === 0 && view === '2d' && playable) {
      const h = handleAt(point);
      if (h) {
        boundsDrag = { handle: h, start: screenToWorld(point[0], point[1]), startBounds: { ...playable } };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
    if (e.button === 1 || e.button === 2) {
      pan = { screen: point, center: [...center], moved: false, button: e.button };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const world = screenToWorld(point[0], point[1]);
    if (tool === 'world') {
      commitBrushAt(world[0], world[1], groundAt(world[0], world[1]), point);
      return;
    }
    if (tool === 'select') {
      const p = pickPlace(point);
      if (p) {
        selectedId = p.id;
        drag = { id: p.id, dx: p.x - world[0], dy: p.y - world[1] };
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = 'grabbing';
        renderInspector(); renderStrip(); updateChrome(); draw();
      } else select(null);
      return;
    }
    if (tool === 'erase') {
      const p = pickPlace(point);
      if (p) { removePlace(state, p.id); if (selectedId === p.id) selectedId = null; renderInspector(); renderStrip(); updateChrome(); draw(); }
      return;
    }
    const kind = tool === 'place' ? 'goal' : tool;
    const p = addPlace(state, kind, [world[0], world[1]], kind === 'goal' ? armedGoal : undefined);
    if (sideParent && p.kind === 'goal') {
      p.optional = true;
      p.parent = sideParent;
      sideParent = null;
    }
    afterAdd(p);
  });

  canvas.addEventListener('pointermove', (e) => {
    const point = eventPoint(e);
    if (boundsDrag) {
      const world = screenToWorld(point[0], point[1]);
      const dx = world[0] - boundsDrag.start[0], dy = world[1] - boundsDrag.start[1];
      const b = { ...boundsDrag.startBounds };
      const snap = SKETCH_CELL, minSide = 16 * SKETCH_CELL, maxSide = 160 * SKETCH_CELL;
      if (boundsDrag.handle.includes('w')) b.minX = Math.round((b.minX + dx) / snap) * snap;
      if (boundsDrag.handle.includes('e')) b.maxX = Math.round((b.maxX + dx) / snap) * snap;
      if (boundsDrag.handle.includes('s')) b.minY = Math.round((b.minY + dy) / snap) * snap;
      if (boundsDrag.handle.includes('n')) b.maxY = Math.round((b.maxY + dy) / snap) * snap;
      if (b.maxX - b.minX < minSide) { if (boundsDrag.handle.includes('w')) b.minX = b.maxX - minSide; else b.maxX = b.minX + minSide; }
      if (b.maxY - b.minY < minSide) { if (boundsDrag.handle.includes('s')) b.minY = b.maxY - minSide; else b.maxY = b.minY + minSide; }
      if (b.maxX - b.minX > maxSide) { if (boundsDrag.handle.includes('w')) b.minX = b.maxX - maxSide; else b.maxX = b.minX + maxSide; }
      if (b.maxY - b.minY > maxSide) { if (boundsDrag.handle.includes('s')) b.minY = b.maxY - maxSide; else b.maxY = b.minY + maxSide; }
      setPlayable(b);
      draw();
      return;
    }
    if (pan) {
      const world = screenToWorld(point[0], point[1]);
      const startWorld = screenToWorld(pan.screen[0], pan.screen[1]);
      if (Math.hypot(point[0] - pan.screen[0], point[1] - pan.screen[1]) > 3) pan.moved = true;
      center = [pan.center[0] + (startWorld[0] - world[0]), pan.center[1] + (startWorld[1] - world[1])];
      draw();
      return;
    }
    if (drag) {
      const world = screenToWorld(point[0], point[1]);
      const p = placeById(state, drag.id);
      if (p) { p.x = Math.round((world[0] + drag.dx) / 16) * 16; p.y = Math.round((world[1] + drag.dy) / 16) * 16; draw(); }
      return;
    }
    hover = screenToWorld(point[0], point[1]);
    if (tool === 'world') {
      if (brushSuppressed && brushCommitScreen && Math.hypot(point[0] - brushCommitScreen[0], point[1] - brushCommitScreen[1]) > 6) {
        brushSuppressed = false;
        brushCommitScreen = null;
      }
      if (!brushSuppressed) {
        ensureBrushPreview();
        setBrushPosition(hover[0], hover[1], groundAt(hover[0], hover[1]));
        if (brushPreview && view !== '2d') areaPreview.show();
      }
    }
    const h = handleAt(point);
    if (h) canvas.style.cursor = h === 'n' || h === 's' ? 'ns-resize' : h === 'e' || h === 'w' ? 'ew-resize' : 'nwse-resize';
    else canvas.style.cursor = tool === 'select' ? 'default' : tool === 'erase' ? 'not-allowed' : 'crosshair';
    draw();
  });

  canvas.addEventListener('pointerup', (e) => {
    if (boundsDrag) {
      boundsDrag = null;
      spaceDirty = true;
      renderInspector();
      updateChrome();
      draw();
      return;
    }
    if (pan) {
      const point = eventPoint(e);
      const wasPan = pan;
      pan = null;
      if (wasPan.button === 2 && !wasPan.moved) {
        const p = pickPlace(point);
        if (p) {
          removePlace(state, p.id);
          if (selectedId === p.id) selectedId = null;
          renderInspector(); renderStrip(); updateChrome(); draw();
        } else if (tool !== 'select' || sideParent || selectedId) {
          tool = 'select'; sideParent = null; selectedId = null;
          renderRail(); renderInspector(); renderStrip(); updateChrome(); draw();
        }
      }
      return;
    }
    if (drag) { drag = null; renderStrip(); renderInspector(); canvas.style.cursor = tool === 'select' ? 'default' : 'crosshair'; }
  });

  // In 3D the Studio lets the real map receive the cursor: raycast the map, move the real brush preview and place
  // on left click. Camera controls still own right/middle drag.
  const dom3d = editor.renderer.domElement;
  const pick3d = (e: PointerEvent): Vector3 | null => {
    const hit = editor.world.raycast(editor.raycaster(editor.ndcFromEvent(e)));
    return hit ? hit.point : null;
  };
  dom3d.addEventListener('pointermove', (e) => {
    if (backdrop.hidden || view === '2d' || tool !== 'world') return;
    if (brushSuppressed && brushCommitScreen && Math.hypot(e.clientX - brushCommitScreen[0], e.clientY - brushCommitScreen[1]) > 6) {
      brushSuppressed = false;
      brushCommitScreen = null;
    }
    if (brushSuppressed) return;
    const p = pick3d(e);
    if (!p) return;
    ensureBrushPreview();
    setBrushPosition(p.x, p.y, groundAt(p.x, p.y));
    if (brushPreview) areaPreview.show();
  });
  dom3d.addEventListener('pointerdown', (e) => {
    if (backdrop.hidden || view === '2d' || tool !== 'world' || e.button !== 0) return;
    const p = pick3d(e);
    if (!p) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    commitBrushAt(p.x, p.y, groundAt(p.x, p.y), [e.clientX, e.clientY]);
  }, true);

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const point = eventPoint(e);
    const before = screenToWorld(point[0], point[1]);
    zoom = clamp(zoom * (e.deltaY > 0 ? 1 / 1.15 : 1.15), 0.004, 4);
    const after = screenToWorld(point[0], point[1]);
    center = [center[0] + (before[0] - after[0]), center[1] + (before[1] - after[1])];
    draw();
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (backdrop.hidden) return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    const field = !!target?.closest('input, textarea, select') || !!target?.isContentEditable;
    if (e.key === 'Escape' && field) {
      (target as HTMLElement).blur();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (field) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
      e.preventDefault();
      e.stopPropagation();
      deleteSelected();
    }
  }, true);

  // ---------- chrome ----------
  function renderRail(): void {
    rail.replaceChildren(...TOOL_INFO.map((t) => h(btn('button.ms-tool', tool === t.id), {
      title: t.hint, 'data-tool': t.id, onclick: () => {
        if (t.id !== 'world' && view !== '2d') setView('2d');
        tool = t.id;
        if (t.id !== 'place') sideParent = null;
        if (t.id === 'world') {
          brushSuppressed = false;
          brushCommitScreen = null;
          ensureBrushPreview();
          if (view !== '2d') areaPreview.show();
        } else {
          areaPreview.hide();
        }
        renderRail(); renderInspector(); updateChrome(); draw();
      },
    }, h('span.ms-letter', {}, t.letter), h('span.ms-tool-label', {}, t.label))));
  }

  function renderStamps(): void {
    if (tool === 'world') {
      stampBar.hidden = false;
      stampBar.replaceChildren(
        h('span.ms-stamp-title', {}, 'World brush'),
        ...WORLD_STYLES.map((s) => {
          const meta = BRUSH_META[s.id];
          return h(btn('button.ms-stamp', brushStyle === s.id), {
            title: s.hint, 'aria-pressed': brushStyle === s.id ? 'true' : 'false',
            onclick: () => {
              brushStyle = s.id;
              brushSuppressed = false;
              brushCommitScreen = null;
              tool = 'world';
              brushPreviewKey = '';
              ensureBrushPreview();
              renderStamps(); renderRail(); renderInspector(); updateChrome(); draw();
            },
          },
          h('span.ms-letter', { style: { background: meta.color } }, meta.letter),
          h('span.ms-stamp-text', {}, h('span.ms-stamp-name', {}, s.label), h('span.ms-stamp-sub', {}, s.hint)));
        }),
      );
      return;
    }
    stampBar.hidden = tool !== 'place';
    if (tool !== 'place') return;
    stampBar.replaceChildren(
      h('span.ms-stamp-title', {}, 'Objective'),
      ...GOAL_ORDER.map((id) => {
        const s = GOAL_INFO[id];
        return h(btn('button.ms-stamp', armedGoal === id), {
          title: `${s.label}: ${s.hint}`, 'aria-pressed': armedGoal === id ? 'true' : 'false',
          onclick: () => { armedGoal = id; tool = 'place'; renderStamps(); renderRail(); updateChrome(); draw(); },
        },
        h('span.ms-letter', { style: { background: s.color } }, s.letter),
        h('span.ms-stamp-text', {}, h('span.ms-stamp-name', {}, s.label), h('span.ms-stamp-sub', {}, s.subtitle)));
      }),
    );
  }

  function resizePlayableCells(w: number, hgt: number): void {
    const b = playBounds();
    let cw = clamp(Math.round(w / 16) * 16, 16, 160), ch = clamp(Math.round(hgt / 16) * 16, 16, 160);
    // The engine's displacement limit: a playable area over 160 x 128 cells is unsafe.
    while (cw * ch > 160 * 128) { if (ch >= cw) ch -= 16; else cw -= 16; }
    const nw = cw * SKETCH_CELL, nh = ch * SKETCH_CELL;
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    setPlayable({ minX: cx - nw / 2, minY: cy - nh / 2, maxX: cx + nw / 2, maxY: cy + nh / 2 });
    if (view === '2d') fitView();
    renderInspector(); updateChrome(); draw();
    if (view !== '2d') requestAnimationFrame(() => { if (view !== '2d') overlay.overview(state, playBounds()); });
  }

  function fitPlayableToRoute(): void {
    const route = studioRoute(state);
    if (!route.length) return;
    const pad = Math.max(1200, ...route.map((p) => p.radius)) + 1800;
    let x0 = Math.min(...route.map((p) => p.x)) - pad, x1 = Math.max(...route.map((p) => p.x)) + pad;
    let y0 = Math.min(...route.map((p) => p.y)) - pad, y1 = Math.max(...route.map((p) => p.y)) + pad;
    const snap = SKETCH_CELL, minSide = 16 * SKETCH_CELL, maxSide = 160 * SKETCH_CELL;
    x0 = Math.floor(x0 / snap) * snap; y0 = Math.floor(y0 / snap) * snap;
    x1 = Math.ceil(x1 / snap) * snap; y1 = Math.ceil(y1 / snap) * snap;
    if (x1 - x0 < minSide) { const m = (x0 + x1) / 2; x0 = m - minSide / 2; x1 = m + minSide / 2; }
    if (y1 - y0 < minSide) { const m = (y0 + y1) / 2; y0 = m - minSide / 2; y1 = m + minSide / 2; }
    if (x1 - x0 > maxSide) { const m = (x0 + x1) / 2; x0 = m - maxSide / 2; x1 = m + maxSide / 2; }
    if (y1 - y0 > maxSide) { const m = (y0 + y1) / 2; y0 = m - maxSide / 2; y1 = m + maxSide / 2; }
    setPlayable({ minX: x0, minY: y0, maxX: x1, maxY: y1 });
    if (view === '2d') fitView();
    renderInspector(); updateChrome(); draw();
    if (view !== '2d') requestAnimationFrame(() => { if (view !== '2d') overlay.overview(state, playBounds()); });
  }

  function centrePlayableOnRoute(): void {
    if (!playable) return;
    const route = studioRoute(state);
    if (!route.length) return;
    const cx = (Math.min(...route.map((p) => p.x)) + Math.max(...route.map((p) => p.x))) / 2;
    const cy = (Math.min(...route.map((p) => p.y)) + Math.max(...route.map((p) => p.y))) / 2;
    const w = playable.maxX - playable.minX, hgt = playable.maxY - playable.minY;
    setPlayable({ minX: cx - w / 2, minY: cy - hgt / 2, maxX: cx + w / 2, maxY: cy + hgt / 2 });
    if (view === '2d') fitView();
    renderInspector(); updateChrome(); draw();
    if (view !== '2d') requestAnimationFrame(() => { if (view !== '2d') overlay.overview(state, playBounds()); });
  }

  function renderInspector(): void {
    if (tool === 'world') { renderBrushPanel(); return; }
    const p = placeById(state, selectedId);
    if (!p) {
      const b = playBounds(), [cx, cy] = cellCount(b);
      const world = worldBounds, [wx, wy] = cellCount(world);
      const widthInput = h('input', { type: 'number', min: '16', max: '160', step: '16', value: String(cx), title: 'Playable width in cells' }) as HTMLInputElement;
      const heightInput = h('input', { type: 'number', min: '16', max: '160', step: '16', value: String(cy), title: 'Playable height in cells' }) as HTMLInputElement;
      widthInput.addEventListener('change', () => resizePlayableCells(Number(widthInput.value), Number(heightInput.value)));
      heightInput.addEventListener('change', () => resizePlayableCells(Number(widthInput.value), Number(heightInput.value)));
      const presets: { label: string; w: number; h: number }[] = [
        { label: 'Small', w: 64, h: 64 }, { label: 'Medium', w: 96, h: 96 },
        { label: 'Large', w: 128, h: 128 }, { label: 'Huge', w: 160, h: 128 },
      ];
      const presetRow = h('div.seg', {}, ...presets.map((p) =>
        h(btn('button', cx === p.w && cy === p.h), { title: `${p.w} × ${p.h} cells`, onclick: () => resizePlayableCells(p.w, p.h) }, p.label)));
      const mapSection = h('div.ms-field', {},
        h('label', {}, 'Playable area'),
        h('div.ms-objective', {}, `${cx} × ${cy} cells  ·  ${sizeMetres(b)}`),
        presetRow,
        view === '2d' ? h('div.row', {}, widthInput, h('span.muted', {}, '×'), heightInput, h('span.muted', {}, 'cells')) : null,
        h('div.hint', {}, view !== '2d' ? 'Presets resize the ground here; use 2D for custom handles.' : 'Drag the gold edge handles on the map, or type a size.'),
        h('div.row', {},
          h('button', { onclick: fitPlayableToRoute }, 'Fit to route'),
          h('button', { onclick: centrePlayableOnRoute }, 'Centre route'),
          view !== '2d' ? h('button', { onclick: () => { setView('2d'); select(null); } }, 'Resize in 2D') : null),
        (wx !== cx || wy !== cy) ? h('div.hint', {}, `World extents: ${wx} × ${wy} cells · surroundings stay outside the playable area.`) : null);
      const difficulty = h('div.seg', {}, ...(Object.keys(DIFFICULTY_INFO) as Difficulty[]).map((d) =>
        h(btn('button', state.difficulty === d), { onclick: () => { state.difficulty = d; renderInspector(); renderStrip(); draw(); } }, DIFFICULTY_INFO[d].label)));
      const length = h('div.seg', {}, ...(Object.keys(LENGTH_INFO) as MissionLength[]).map((d) =>
        h(btn('button', state.length === d), { onclick: () => { state.length = d; for (const q of state.places) if (q.goal === 'hold') q.hold = LENGTH_INFO[d].hold; renderInspector(); renderStrip(); draw(); } }, LENGTH_INFO[d].label)));
      const enemy = h('select', { onchange: (e: Event) => { state.enemy = (e.target as HTMLSelectElement).value as StudioEnemy; draw(); } },
        h('option', { value: 'combine' }, 'Combine'), h('option', { value: 'zombies' }, 'Zombies'), h('option', { value: 'mixed' }, 'Mixed'));
      enemy.value = state.enemy;
      const intro = h('textarea', { rows: 2, placeholder: 'Opening message (optional)' }) as HTMLTextAreaElement;
      intro.value = state.intro;
      intro.addEventListener('input', () => { state.intro = intro.value; });
      const missionSettings = h('details.ms-settings', {}, h('summary', {}, 'Mission settings'),
        h('div.ms-field', {}, h('label', {}, 'Difficulty'), difficulty),
        h('div.ms-field', {}, h('label', {}, 'Length'), length),
        h('div.ms-field', {}, h('label', {}, 'Enemies'), enemy),
        h('div.ms-field', {}, h('label', {}, 'Opening'), intro));
      side.replaceChildren(
        h('h3', {}, 'Map & mission'),
        mapSection,
        missionSettings,
        h('p.hint', {}, 'Select a place on the map or in the strip to change what happens there.'),
        h('button', { style: { width: '100%' }, onclick: () => { if (confirm('Clear the route?')) { state.places = []; selectedId = null; tool = 'start'; renderInspector(); renderStrip(); updateChrome(); draw(); } } }, 'Clear the route'),
      );
      return;
    }
    const goals = (Object.keys(GOAL_INFO) as GoalKind[]);
    const name = h('input', { value: p.name }) as HTMLInputElement;
    name.addEventListener('input', () => { p.name = name.value; renderStrip(); draw(); });
    const goalRow = p.kind === 'goal' ? h('div.seg.ms-goalchips', {}, ...goals.map((g) =>
      h(btn('button', p.goal === g), { title: GOAL_INFO[g].hint, onclick: () => { p.goal = g; renderInspector(); renderStrip(); draw(); } }, GOAL_INFO[g].label))) : null;
    const guardsValue = h('b', { style: { minWidth: '18px', textAlign: 'right' } }, String(effectiveGuards(state, p)));
    const guards = p.kind === 'start' || p.kind === 'exit' ? null : h('div.ms-field', {},
      h('label', {}, 'Guards'),
      h('div.ms-row', {},
        h('input', { type: 'range', min: '0', max: '12', value: String(p.guards), oninput: (e: Event) => { p.guards = Number((e.target as HTMLInputElement).value); guardsValue.textContent = String(effectiveGuards(state, p)); draw(); renderStrip(); } }),
        guardsValue));
    const holdRow = p.goal === 'hold' ? h('div.ms-field', {}, h('label', {}, 'Hold for'),
      h('div.seg', {}, ...[90, 120, 180, 300].map((s) => h(btn('button', p.hold === s), { onclick: () => { p.hold = s; renderInspector(); renderStrip(); draw(); } }, Math.round(s / 60) + ' min')))) : null;
    const msg = h('textarea', { rows: 2, placeholder: 'Say something when they arrive (optional)' }) as HTMLTextAreaElement;
    msg.value = p.message ?? '';
    msg.addEventListener('input', () => { p.message = msg.value; });
    const details = h('details', {}, h('summary', {}, 'More'), h('div.ms-field', {}, h('label', {}, 'Message'), msg));
    const look = h('select', { onchange: (e: Event) => { p.stamp = ((e.target as HTMLSelectElement).value || undefined) as PlaceStamp | undefined; renderStrip(); draw(); } },
      ...LOOKS.map((o) => h('option', { value: o.value }, o.label)));
    look.value = p.stamp ?? '';
    const lookRow = p.kind === 'goal' ? h('div.ms-field', {},
      h('label', {}, 'Look (optional)'),
      look,
      h('div.hint', {}, 'Dressing only. The map’s own architecture is usually enough.')) : null;
    const optionalCheck = h('input', { type: 'checkbox', checked: !!p.optional }) as HTMLInputElement;
    const parentSelect = h('select', {}) as HTMLSelectElement;
    const mainGoals = mainRoute(state).filter((x) => x.kind === 'goal' && !x.optional);
    for (const g of mainGoals) parentSelect.append(h('option', { value: g.id }, g.name));
    if (p.parent) parentSelect.value = p.parent;
    else if (mainGoals[0]) parentSelect.value = mainGoals[0].id;
    optionalCheck.addEventListener('change', () => {
      p.optional = optionalCheck.checked;
      if (p.optional) p.parent = p.parent ?? previousMainGoal(state, p)?.id ?? mainGoals[0]?.id;
      else p.parent = undefined;
      renderInspector(); renderStrip(); draw();
    });
    parentSelect.addEventListener('change', () => { p.parent = parentSelect.value; renderStrip(); draw(); });
    const routeRow = p.kind === 'goal' ? h('div.ms-field', {},
      h('label', {}, 'Route'),
      h('label.check', {}, optionalCheck, 'Optional side objective'),
      p.optional ? parentSelect : null,
      p.optional ? h('div.hint', {}, 'It appears on the Optional row and never blocks the main route.') : null) : null;
    const rows: (HTMLElement | null)[] = [
      h('div.ms-selected', {}, h('span.ms-dot', { style: { background: placeColor(p) } }), h('b', {}, p.kind === 'start' ? 'Start' : p.kind === 'exit' ? 'Exit' : p.kind === 'enemy' ? 'Enemy group' : `${p.optional ? 'Optional · ' : ''}${GOAL_INFO[p.goal].label}`)),
      h('div.ms-field', {}, h('label', {}, 'Name'), name),
      p.kind === 'goal' ? h('div.ms-field', {}, h('label', {}, 'Goal'), goalRow) : null,
      routeRow,
      lookRow,
      guards,
      holdRow,
      h('div.ms-field', {}, h('label', {}, 'What the player sees'), h('div.ms-objective', {}, objectiveText(state, p))),
      details,
      h('button', { style: { width: '100%', marginTop: '10px' }, onclick: () => { removePlace(state, p.id); selectedId = null; renderInspector(); renderStrip(); updateChrome(); draw(); } }, 'Remove this place'),
    ];
    side.replaceChildren(...rows.filter((x): x is HTMLElement => !!x));
  }

  function renderStrip(): void {
    const route = studioRoute(state);
    const main = route.filter((p) => !p.optional);
    const sides = route.filter((p) => p.optional);
    const cardFor = (p: StudioPlace, i: number, side: boolean): HTMLElement => {
      const parent = side ? (placeById(state, p.parent ?? null) ?? previousMainGoal(state, p)) : null;
      const className = `div.ms-card${p.id === selectedId ? '.active' : ''}${side ? '.side' : ''}`;
      return h(className as 'div', {
        draggable: !side && p.kind === 'goal',
        onclick: () => select(p.id, true),
        ondragstart: (e: DragEvent) => { if (!side && p.kind === 'goal') e.dataTransfer?.setData('text/plain', p.id); },
        ondragover: (e: DragEvent) => { if (!side && p.kind !== 'start') e.preventDefault(); },
        ondrop: (e: DragEvent) => {
          e.preventDefault();
          if (side) return;
          const id = e.dataTransfer?.getData('text/plain');
          if (!id || id === p.id) return;
          const from = state.places.findIndex((x) => x.id === id);
          const to = state.places.findIndex((x) => x.id === p.id);
          if (from < 0 || to < 0) return;
          const moved = state.places[from];
          if (moved.kind !== 'goal' || moved.optional || p.kind === 'start') return;
          state.places.splice(from, 1);
          const at = state.places.findIndex((x) => x.id === p.id);
          state.places.splice(at, 0, moved);
          renderStrip(); draw();
        },
      },
      h('span.ms-index', {}, side ? 'OPT' : String(i + 1)),
      h('span.ms-card-name', {}, p.name || (p.kind === 'start' ? 'Start' : p.kind === 'exit' ? 'Extraction' : 'Objective')),
      h('span.ms-card-goal', {}, p.kind === 'start' ? 'Spawn' : p.kind === 'exit' ? 'Victory' : (side ? 'Optional · ' : '') + objectiveText(state, p)),
      side && parent ? h('span.ms-card-after', {}, `after ${parent.name}`) : null,
      !side && p.kind === 'goal' ? h('span.ms-move', {},
        h('button', { title: 'Move earlier', onclick: (e: Event) => { e.stopPropagation(); moveRoutePlace(state, p.id, -1); renderStrip(); draw(); } }, '<'),
        h('button', { title: 'Move later', onclick: (e: Event) => { e.stopPropagation(); moveRoutePlace(state, p.id, 1); renderStrip(); draw(); } }, '>'),
        h('button', { title: 'Add an optional side objective after this', onclick: (e: Event) => { e.stopPropagation(); beginSide(p.id); } }, '+')) : null);
    };
    const mainRow = h('div.ms-strip-main');
    main.forEach((p, i) => {
      mainRow.append(cardFor(p, i, false));
      if (i < main.length - 1) mainRow.append(h('span.ms-arrow', {}, '→'));
    });
    mainRow.append(h('button.ms-add', {
      onclick: () => { tool = 'place'; sideParent = null; renderRail(); renderStamps(); updateChrome(); draw(); },
    }, '+ Add objective'));
    const rows: HTMLElement[] = [mainRow];
    if (sides.length) {
      const sideRow = h('div.ms-strip-side', {}, h('span.ms-strip-label', {}, 'Optional'));
      for (const p of sides) sideRow.append(cardFor(p, 0, true));
      rows.push(sideRow);
    }
    strip.replaceChildren(...rows);
  }
  function updateChrome(): void {
    summary.textContent = studioSummary(state);
    const brushInfo = WORLD_STYLES.find((s) => s.id === brushStyle) ?? WORLD_STYLES[0];
    const hint = tool === 'start' ? 'Click the map to place the player start.'
      : tool === 'place' && sideParent ? `Pick a goal, then click the map to add an optional side objective after ${placeById(state, sideParent)?.name ?? 'the selected objective'}.`
      : tool === 'place' ? `Click the map to place a ${GOAL_INFO[armedGoal].label} objective - ${GOAL_INFO[armedGoal].subtitle}. Right-click removes it.`
      : tool === 'world' ? (brushLoading ? `Building the ${brushInfo.label} preview…` : `Click the map to place a ${brushInfo.label} area - ${brushInfo.hint}. Right-click or Escape cancels.`)
      : tool === 'enemy' ? 'Click the map to add an extra enemy group.'
      : tool === 'exit' ? 'Click the map to place the extraction point.'
      : tool === 'erase' ? 'Click a place to remove it.'
      : studioHint(state);
    hintEl.textContent = hint;
    if (tool === 'world' && view !== '2d' && brushPreview && !brushSuppressed) {
      areaPreview.setPosition(new Vector3(brushPos[0], brushPos[1], brushZ));
      areaPreview.show();
    } else {
      areaPreview.hide();
    }
    view2d.classList.toggle('active', view === '2d');
    viewTop.classList.toggle('active', view === 'top');
    view3d.classList.toggle('active', view === '3d');
    scaleBtn.classList.toggle('active', showScale);
    spaceBtn.classList.toggle('active', spaceOn);
    spaceLegend.hidden = !spaceOn;
    syncMapChip();
    for (const b of rail.querySelectorAll<HTMLElement>('button[data-tool]')) b.classList.toggle('active', b.dataset.tool === tool);
    canvas.style.cursor = tool === 'select' ? 'default' : tool === 'erase' ? 'not-allowed' : 'crosshair';
    renderStamps();
  }

  // ---------- apply ----------
  function applyToMap(): void {
    const old = editor.doc.entities.filter((e) => e.get('she_studio') === '1');
    if (old.length) editor.history.remove('Clear Mission Studio', old.flatMap((e) => e.solids), old);
    const madeSolids: MapSolid[] = [];
    const madeEnts: MapEntity[] = [];
    editor.history.group('Apply Mission Studio', () => {
      const ground = (x: number, y: number): number => {
        const ray = new Raycaster(new Vector3(x, y, 4096), new Vector3(0, 0, -1));
        const hit = editor.world.raycast(ray);
        return hit ? Math.round(hit.point.z) : 0;
      };
      const makeDetail = (p: StudioPlace, z: number): MapEntity => {
        const e = editor.doc.addEntity(entityNode(editor, 'func_detail', new Vector3(p.x, p.y, z), { targetname: `studio_${p.id}`, she_studio: '1' }));
        madeEnts.push(e);
        return e;
      };
      const wall = (e: MapEntity, cx: number, cy: number, w: number, d: number, z: number, hgt: number, material = 'CONCRETE/CONCRETEWALL071A') => {
        const s = editor.doc.addSolid(boxSolid(editor.doc, new Vector3(cx - w / 2, cy - d / 2, z - 16), new Vector3(cx + w / 2, cy + d / 2, z + hgt), material), e);
        madeSolids.push(s);
      };
      const kit = (id: string, at: Vector3, params: Record<string, ParamValue>): MapEntity[] => {
        const k = KITS.find((x) => x.id === id);
        if (!k) return [];
        const out = k.place(editor, at, params);
        for (const e of out) { e.set('she_studio', '1'); madeEnts.push(e); }
        return out;
      };
      for (const p of state.places) {
        const z = ground(p.x, p.y);
        const at = new Vector3(Math.round(p.x), Math.round(p.y), z);
        if (p.kind === 'start') { kit('sp_start', at, { faction: 'rebels', squad: 'rebel:6', yaw: 0 }); continue; }
        if (p.kind === 'exit') { kit('capture_point', at.clone().setZ(z + 4), { name: p.id + '_flag', radius: p.radius, owner: '0', time: 15 }); continue; }
        if (p.kind === 'enemy') {
          kit('unit_group', at.clone().setZ(z + 4), { unit: state.enemy === 'zombies' ? 'zombie' : 'combine', count: effectiveGuards(state, p), owner: state.enemy === 'zombies' ? '1' : '3', spacing: 64, name: p.id + '_guards' });
          continue;
        }
        // architecture
        if (p.stamp === 'outpost' || p.stamp === 'compound') {
          const e = makeDetail(p, z), r = p.radius, th = 24, hgt = 160, gate = 160;
          wall(e, p.x, p.y + r, r * 2, th, z, hgt);
          wall(e, p.x - r, p.y, th, r * 2, z, hgt);
          wall(e, p.x + r, p.y, th, r * 2, z, hgt);
          wall(e, p.x - (r + gate) / 2, p.y - r, r - gate, th, z, hgt);
          wall(e, p.x + (r + gate) / 2, p.y - r, r - gate, th, z, hgt);
          for (const [dx, dy] of [[-r, -r], [r, -r], [-r, r], [r, r]]) wall(e, p.x + dx, p.y + dy, 80, 80, z, 230, 'CONCRETE/CONCRETEWALL071A');
        } else if (p.stamp === 'village') {
          const e = makeDetail(p, z), r = p.radius;
          for (const [dx, dy] of [[-r * 0.62, -r * 0.62], [r * 0.62, -r * 0.62], [-r * 0.62, r * 0.62], [r * 0.62, r * 0.62]]) {
            wall(e, p.x + dx, p.y + dy, 300, 260, z, 190, 'BRICK/BRICKWALL006A');
            wall(e, p.x + dx, p.y + dy, 340, 300, z + 190, 30, 'CONCRETE/CONCRETEFLOOR001A');
          }
        } else if (p.stamp === 'checkpoint') {
          const e = makeDetail(p, z);
          wall(e, p.x - p.radius * 0.55, p.y, p.radius * 0.8, 24, z, 150);
          wall(e, p.x + p.radius * 0.55, p.y, p.radius * 0.8, 24, z, 150);
        } else if (p.stamp === 'relay') {
          const e = makeDetail(p, z);
          wall(e, p.x, p.y, 190, 190, z, 220, 'METAL/METALCOMBINE001');
        } else if (p.stamp === 'forest') {
          const seed = Math.abs(Math.round(p.x * 13 + p.y * 7)) + 1;
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2 + (seed % 7) * 0.1, rr = p.radius * (0.28 + (i % 4) * 0.15);
            const e = editor.doc.addEntity(entityNode(editor, 'prop_static', new Vector3(Math.round(p.x + Math.cos(a) * rr), Math.round(p.y + Math.sin(a) * rr), z), {
              model: i % 3 ? 'models/props_foliage/tree_pine06.mdl' : 'models/props_foliage/tree_deciduous_03a.mdl',
              angles: `0 ${Math.round((a * 180) / Math.PI)} 0`, solid: '0', she_studio: '1',
            }));
            madeEnts.push(e);
          }
        }
        if (p.goal === 'capture') {
          kit('capture_point', at.clone().setZ(z + 4), { name: p.id + '_flag', radius: p.radius, owner: '0', time: 15 });
        }
        if (p.goal === 'destroy') {
          kit('unit_group', at.clone().setZ(z + 4), { unit: state.enemy === 'zombies' ? 'zombie' : 'combine', count: 1, owner: state.enemy === 'zombies' ? '1' : '3', spacing: 64, name: p.id + '_target' });
        }
        if (p.goal === 'protect') {
          kit('unit_group', at.clone().setZ(z + 4), { unit: 'rebel', count: 1, owner: '2', spacing: 64, name: p.id + '_vip' });
        }
        const guards = effectiveGuards(state, p);
        if (guards > 0) {
          kit('unit_group', at.clone().add(new Vector3(p.radius * 0.38, -p.radius * 0.22, 4)), {
            unit: state.enemy === 'zombies' ? 'zombie' : 'combine', count: guards,
            owner: state.enemy === 'zombies' ? '1' : '3', spacing: 64, name: p.id + '_guards',
          });
        }
        if (p.goal === 'hold') {
          const from = at.clone().add(new Vector3(-p.radius * 0.9, 0, 4));
          kit('wave', from, {
            name: p.id + '_wave_1', unit: state.enemy === 'zombies' ? 'zombie' : 'combine',
            count: Math.max(4, guards * 2), live: Math.max(2, Math.round(guards)), freq: 4,
            owner: state.enemy === 'zombies' ? '1' : '3', goal: Math.round(p.radius * 0.9), goaly: 0, disabled: true,
          });
        }
      }
      if (madeSolids.length || madeEnts.length) editor.history.added('Mission Studio', madeSolids, madeEnts);
    });
    editor.mission = studioMission(state);
    editor.emit('mission');
    editor.dirty = true;
    editor.changed();
    toast(editor.container, `Mission applied to the map: ${studioRoute(state).length} places`, 3500);
    spaceDirty = true;
    draw();
  }

  function applyToSketch(): boolean {
    const sketch: Sketch = editor.sketch ?? emptySketch(96, 96, 'rural');
    editor.sketch = sketch;
    const mission = applyStudioToSketch(state, sketch);
    editor.mission = mission;
    editor.emit('mission');
    editor.dirty = true;
    editor.changed();
    toast(editor.container, `Mission applied to ${editor.mapName.endsWith('.vmf') && editor.mapName !== 'untitled.vmf' ? 'the sketch' : 'a new sketch'}: ${studioRoute(state).length} places. Press Play to generate and compile.`, 4500);
    draw();
    return true;
  }

  function apply(play: boolean): void {
    if (!studioRoute(state).length) { toast(editor.container, 'Place a start, at least one objective and an exit first.', 3000); return; }
    const hasSketch = !!editor.sketch;
    if (hasSketch || !editor.doc.allSolids().length) {
      applyToSketch();
      if (play) { if (view !== '2d') setView('2d'); backdrop.hidden = true; hooks.play(false); }
    } else {
      applyToMap();
      if (play) { if (view !== '2d') setView('2d'); backdrop.hidden = true; hooks.play(true); }
    }
  }

  // ---------- open ----------
  function seedExample(): void {
    if (seeded || state.places.length) return;
    seeded = true;
    const b = playable ?? bounds;
    const w = b.maxX - b.minX, hgt = b.maxY - b.minY;
    const y = (b.minY + b.maxY) / 2;
    const xs = [b.minX + w * 0.14, b.minX + w * 0.42, b.minX + w * 0.68, b.minX + w * 0.88];
    addPlace(state, 'start', [xs[0], y]);
    addPlace(state, 'goal', [xs[1], y - hgt * 0.08], 'capture');
    addPlace(state, 'goal', [xs[2], y + hgt * 0.06], 'clear');
    addPlace(state, 'exit', [xs[3], y]);
    const side = addPlace(state, 'goal', [xs[1], y + hgt * 0.22], 'destroy');
    side.optional = true;
    side.parent = state.places[1]?.id;
    selectedId = state.places[1]?.id ?? null;
    tool = 'select';
  }

  function open(): void {
    if (view !== '2d') setView('2d');
    sideParent = null;
    brushSuppressed = false;
    brushCommitScreen = null;
    backdrop.hidden = false;
    readMap();
    if (!playable) playable = { ...worldBounds };
    const b = playBounds();
    setBrushPosition((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, groundAt((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2));
    if (tool === 'world') { ensureBrushPreview(); if (view !== '2d') areaPreview.show(); }
    resize();
    if (!state.places.length) seedExample();
    fitView();
    renderRail();
    renderInspector();
    renderStrip();
    updateChrome();
    requestAnimationFrame(() => { resize(); fitView(); draw(); });
  }

  new ResizeObserver(() => { if (!backdrop.hidden) { resize(); draw(); } }).observe(wrap);

  return {
    open,
    dialog,
  };
}
