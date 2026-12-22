/**
 * The Mission creator is the Layout Creator's field-sheet editor repurposed for missions.
 *
 * Areas drawn on the sheet are mission beats (the filling says which beat: ruins = Assault, woods = Explore...),
 * the two bases are Start and Extraction, and capture points are hostile guard groups. Everything that edits the
 * layout is the Layout Creator's own code path: the same Layout cells, lasso Draw, Grow/Erase brushes, area Move,
 * resizing, rerolls, undo/redo, field-sheet drawing and 3D table hologram. The mission layer above it only adds
 * names, dialogue, brief, survey and Apply/Play.
 */
import { Raycaster, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import type { MapEntity, MapSolid } from '../vmf/map.ts';
import { boxSolid, solidBounds } from '../edit/brushes.ts';
import { entityNode } from '../edit/actions.ts';
import { KITS, type ParamValue } from '../lw/kits.ts';
import { SKETCH_CELL } from '../gen/sketch.ts';
import {
  addPlace, applyPresetToPlace, beatCardLine, BEAT_INFO, BEAT_ORDER, beatInfoFor, cloneStudio,
  defaultEscortUnit, defaultLoadout, DIFFICULTY_INFO, effectiveGuards, emptyStudio, ensureEnemyRoster, ensureEscortUnit, ensureTargetUnit,
  ensureWaveRoster, fillDialogue, generateMissionDraft, LENGTH_INFO, scaledUnits,
  loadoutSquad, loadoutSummary, mainRoute, MISSION_TEMPLATES, missionFromTemplate, missionSurvey,
  objectiveText, presetOf, removePlace, rerollBeat, rerollStory, scatterScoutPoints, START_UNIT_GROUPS, waveSource, guardSpawn, ENEMY_PRESETS, presetRoster, type EnemyPreset,
  studioMission, studioSummary, TONE_INFO, reconcileFlow,
  type BeatKind, type DialogueSlot, type Difficulty, type LoadoutUnit, type MissionLength, type MissionTemplateId, type MissionTone,
  type StudioPlace, type StudioState, type StudioEnemy,
} from '../gen/missionStudio.ts';
import {
  CELL, ENCLOSED, FILLS, ROAD_WIDTH, areaAt, areaById, cloneLayout, drawArea, emptyLayout, hash, lineDistance, moveArea,
  newArea, paint, placePoints, refill, removeArea, reroll, rerollWalls, resize, rule, setRoad, stepSetup, strokeArea,
  surprise, tidy, LAYOUT_MODES, type LayoutMode, type Area, type Arrange, type Edge, type Fill, type Layout, type Point, type Road, type RoadKind, type XY,
} from '../layout/model.ts';
import { grow, nothing, type Grown } from '../layout/fill.ts';
import { buildMap } from '../layout/build.ts';
import { INSIDES } from '../layout/interiors.ts';
import { LOOKS as SHEET_LOOKS, drawLayout, type Look as SheetLook } from '../layout/view.ts';
import { handText, layoutPictogram } from '../layout/looks.ts';
import { PEN_INK, handWidth, handWrite, onHandReady } from '../layout/handwriting.ts';
import { BACKDROPS, type Backdrop } from '../gen/skybox3d.ts';
import { BriefingView } from '../layout/briefingView.ts';
import { isFlightKey } from '../render/cameraControls.ts';
import { h, toast } from './dom.ts';
import { flexSections } from './missionFlex.ts';
import { defaultCondition, newId } from '../lw/mission.ts';
import { textureThumbnail } from '../assets/thumbnails.ts';

type Tool = 'draw' | 'brush' | 'erase' | 'move';
type PointMode = 'start' | 'exit' | 'enemy' | 'ally' | null;
const TOOLS: [Tool, string, string][] = [
  ['draw', '✏ Draw', 'Draw round a piece of ground to shape the terrain (D)'],
  ['brush', '🖌 Grow', 'Brush an area of terrain bigger (B)'],
  ['erase', '⌫ Erase', 'Rub ground back to bare paper (E)'],
  ['move', '✋ Move', 'Drag an area, a base, a guard group or a road (V)'],
];
const KEYS: Record<string, Tool> = { d: 'draw', b: 'brush', e: 'erase', v: 'move' };

/** Picture used for each beat's map marker. */
const BEAT_ICON_FILL: Record<BeatKind, Exclude<Fill, 'none'>> = {
  clear: 'ruins', capture: 'square', holdout: 'blocks', escort: 'fields', scout: 'woods', retrieve: 'sheds', sabotage: 'ruins', escape: 'open',
  assault: 'ruins', defend: 'blocks', traverse: 'fields', explore: 'woods', story: 'houses', hub: 'open', setpiece: 'sheds',
};
/** Compact default footprint for a placed mission beat (world units). */
const PLACED_RADIUS: Record<BeatKind, number> = {
  clear: 250, capture: 190, holdout: 300, escort: 210, scout: 240, retrieve: 170, sabotage: 250, escape: 210,
  assault: 250, defend: 300, traverse: 210, explore: 240, story: 170, hub: 210, setpiece: 300,
};
function tuneDraft(draft: StudioState): StudioState {
  for (const p of draft.places) {
    if (p.kind !== 'goal') continue;
    const beat = beatInfoFor(p).id;
    p.radius = Math.max(140, Math.min(PLACED_RADIUS[beat] + 70, Math.round(p.radius * 0.46)));
  }
  return draft;
}

/** Field-sheet pictures of what fills a layout area, drawn by the Layout Creator renderer. */
const fillPictures = new Map<SheetLook, [Exclude<Fill, 'none'>, HTMLCanvasElement][]>();
function fillPicture(fill: Exclude<Fill, 'none'>, look: SheetLook): HTMLCanvasElement {
  let list = fillPictures.get(look);
  if (!list) fillPictures.set(look, (list = FILLS.map((f) => [f.id, sampleFill(f.id, look)])));
  return list.find(([id]) => id === fill)![1];
}
interface Bounds { minX: number; maxX: number; minY: number; maxY: number }
/** The `h` helper needs a literal tag; this builds one of the two button forms. */
const btn = (classes: string, active = false) => (active ? classes + '.active' : classes) as 'button';
const seed = () => Math.floor(Math.random() * 1e5);
const SHEET_LOOK_KEY = 'she_layout_look';
const savedLook = (): SheetLook => {
  try { const v = localStorage.getItem(SHEET_LOOK_KEY); return SHEET_LOOKS.find(([id]) => id === v)?.[0] ?? 'survey'; }
  catch { return 'survey'; }
};
const seedFrom = (text: string): number => {
  let n = 7;
  for (let i = 0; i < text.length; i++) n = (Math.imul(n, 31) + text.charCodeAt(i)) | 0;
  return (Math.abs(n) % 90000) + 1;
};
function sampleFill(kind: Exclude<Fill, 'none'>, look: SheetLook): HTMLCanvasElement {
  const l = emptyLayout(2304);
  l.show = { roads: false, points: false };
  const a = newArea(l, kind, 0, 0, 7);
  a.edge = 'none';
  l.cells.fill(a.id);
  const c = h('canvas', { width: 192, height: 192 }) as HTMLCanvasElement;
  const g = grow(l);
  const far = 2000;
  for (const p of g.patches) p.rings = [[[-far, -far], [far, -far], [far, far], [-far, far]]];
  const big = h('canvas', { width: 512, height: 512 }) as HTMLCanvasElement;
  drawLayout(big.getContext('2d')!, l, g, { small: true, look });
  c.getContext('2d')!.drawImage(big, 0, 0, 192, 192);
  return c;
}

export function mountMissionStudio(editor: Editor, hooks: { play(skipGenerate: boolean): void; layout?(mode: LayoutMode): void; flow?(): void }): { open(): void; dialog: HTMLElement } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal.wide.layout.mission-studio');
  backdrop.append(dialog);
  document.body.append(backdrop);

  const state: StudioState = emptyStudio();
  let layout: Layout = emptyLayout(8192);
  let grown: Grown = nothing();
  let tool: Tool = 'move';
  /** Terrain tools (Draw, Grow, Erase and the fills) are put away until asked for: a mission is not drawn as terrain. */
  let terrainMode = false;
  let paletteOptional = false;
  /** The objective whose type strip is open in the inspector. */
  let typePickerFor: string | null = null;
  /** The enemy group preset about to be placed (null: a plain group). */
  let enemyPreset: EnemyPreset | null = null;
  /** The palette shows a few common objectives and enemies; the rest open on request. */
  let moreObjectives = false, moreEnemies = false;
  let welcomeOff = (() => { try { return localStorage.getItem('she_ms_welcome') === '1'; } catch { return false; } })();
  let kind: Exclude<Fill, 'none'> = 'houses';
  /** The page of the notebook that shows the chosen tab's tools (set up with the notebook below). */
  let bookPageEl: HTMLElement | null = null;
  let bookTab = 0;
  /** The squad unit about to be placed on the map. */
  let allyUnit: string | null = null;
  /** The notebook's drawing of a squad unit, to mark where a group of them stands on the sheet (loaded once, then the sheet repaints). */
  const allyDoodles = new Map<string, HTMLImageElement>();
  const ALLY_NAME: Record<string, string> = { unit_rebel_medic: 'Medic', unit_jeep: 'Buggy' };
  const ALLY_FILE: Record<string, string> = { unit_rebel_medic: 'unit-medic', unit_jeep: 'unit-buggy' };
  function allyDoodle(unit?: string): HTMLImageElement | null {
    const file = unit ? ALLY_FILE[unit] : undefined;
    if (!file) return null;
    let img = allyDoodles.get(file);
    if (!img) {
      img = new Image();
      img.onload = () => paintNow();
      img.src = `${import.meta.env.BASE_URL}ui/hud/icons/${file}.png`;
      allyDoodles.set(file, img);
    }
    return img.complete && img.naturalWidth ? img : null;
  }
  /** A pan with the right button is under way / just ended (so that its release is not taken as a right click). */
  let panRight = false, rightPanned = false;
  let brush = 800;
  let selected: number | null = null;
  let selectedPlace: string | null = null;
  let road: string | null = null;
  let view: BriefingView | null = null;
  let in3d = true;
  const past: Layout[] = [], future: Layout[] = [];
  let look = savedLook();
  let cursor: XY | null = null;
  let initialized = false;
  let surveyOn = false;
  let placePoint: PointMode = null;
  let placeBeat: BeatKind | null = null;
  let activeVariant = 0;
  let variants: { layout: Layout; state: StudioState }[] = [];
  let missionPanel: 'brief' | 'settings' | 'survey' | null = null;
  let rightTab: '3d' | 'inspector' = '3d';
  let missionMenuOpen = false;
  let addMenuOpen = false;
  let beatPicker: { optional: boolean } | null = null;
  let placeOptional = false;
  let scoutPlacingId: string | null = null;
  /** Placing a wave source or a defend point for an objective: each click on the map sets one. */
  let spotPlacing: { id: string; what: 'spawn' | 'defend' } | null = null;
  /** The map view: 1 = the whole sheet. Pan is in canvas pixels. */
  // The sheet is never scaled itself: zooming moves the camera in the briefing room. `cam` is how close it is (1 = the whole map).
  let zoom = 1, panX = 0, panY = 0, cam = 1;
  let dragSequenceId: string | null = null;
  let suppressClick = false;
  let drag:
    | { what: 'pan'; x0: number; y0: number; px: number; py: number; moved: boolean; deselect: boolean }
    | { what: 'spot'; place: StudioPlace; kind: 'scout' | 'defend' | 'spawn'; i: number }
    | { what: 'point'; point: Point; was: boolean }
    | { what: 'area'; id: number; from: XY; was: Layout; moved: boolean }
    | { what: 'brush'; id: number; last: XY }
    | { what: 'lasso'; pts: XY[] }
    | { what: 'road'; key: string; moved: boolean }
    | { what: 'place'; place: StudioPlace; dx: number; dy: number }
    | { what: 'radius'; place: StudioPlace }
    | null = null;
  /** The objective a branch is being drawn from: click another one to link them. */
  let linkingFrom: string | null = null;

  let bounds: Bounds = { minX: -4096, maxX: 4096, minY: -4096, maxY: 4096 };
  const canvas = h('canvas.plan-canvas.ms-canvas', { width: 1024, height: 1024 }) as HTMLCanvasElement;
  const zoomRead = h('span.ms-zoom-read', {}, '100%');
  const zoomBox = h('div.ms-zoom', { title: 'Mouse wheel zooms · drag empty ground to pan · hold the right or middle button to pan anywhere' },
    h('button', { title: 'Zoom out', onclick: () => zoomAt(1 / 1.4) }, '−'),
    zoomRead,
    h('button', { title: 'Zoom in', onclick: () => zoomAt(1.4) }, '＋'),
    h('button', { title: 'Show the whole map', onclick: () => { view?.home(); cam = 1; updateZoomUi(); paintNow(); } }, '⤢'));
  /** Actions for the chosen objective, floating beside it on the map. */
  const floatBar = h('div.ms-float', {});
  floatBar.hidden = true;
  const stage = h('div.layout-plan.ms-canvas-wrap', {}, canvas, zoomBox, floatBar);
  const side = h('div.layout-side.ms-side');
  const holoPane = h('div.ms-right-pane.ms-holo-pane');
  const inspectorPane = h('div.ms-right-pane.ms-inspector-pane');
  const rightTab3d = h('button', { onclick: () => setRightTab('3d'), title: '3D preview: right-drag look, WASD fly, E/Q up/down, wheel zoom (double-click resets)' }, '3D');
  const rightTabInsp = h('button', { onclick: () => setRightTab('inspector'), title: 'Objective and mission details' }, 'Inspector');
  const rightTabs = h('div.ms-right-tabs', {}, rightTab3d, rightTabInsp, h('span', { style: { flex: '1' } }),
    h('button', { onclick: () => view?.home(), title: 'Reset the 3D view' }, '⌖'));
  const holder = h('div.layout-holo.ms-right', {}, rightTabs, holoPane, inspectorPane);
  const dock = h('div.ms-dock');
  const bar = h('div.layout-bar');
  const hint = h('p.layout-hint');
  /** A blank sheet asks what to do first: build it by hand, get a draft, or start from a template. */
  const welcome = h('div.ms-welcome', { hidden: true });
  const summary = h('span.ms-summary');

  const HINTS: Record<Tool, string> = {
    draw: 'Terrain: draw round a piece of ground, then pick what fills it. Click an area to change it.',
    brush: 'Start on an area and brush outwards to make it bigger. The scroll wheel sizes the brush.',
    erase: 'Rub ground back to bare paper. The scroll wheel sizes the rubber.',
    move: 'Drag an area, a base, a guard group or a road. What you move stays put.',
  };

  // ---------- map extents & layout <-> world mapping ----------
  function playBounds(): Bounds { return bounds; }
  function mapSpan(): number { return Math.max(CELL, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY); }
  function mapCenter(): [number, number] { return [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2]; }
  function layoutToWorld(x: number, y: number): [number, number] {
    const [cx, cy] = mapCenter(), k = mapSpan() / layout.size;
    return [cx + x * k, cy + y * k];
  }
  function initialSize(): number {
    const span = mapSpan();
    return span <= 8192 ? 8192 : span <= 12288 ? 12288 : 16384;
  }

  function readMap(): void {
    const solids = editor.doc.allSolids();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of solids) {
      const b = solidBounds(s);
      if (b.isEmpty()) continue;
      minX = Math.min(minX, b.min.x); minY = Math.min(minY, b.min.y);
      maxX = Math.max(maxX, b.max.x); maxY = Math.max(maxY, b.max.y);
    }
    if (!Number.isFinite(minX)) {
      const sk = editor.sketch;
      if (sk) {
        const hx = (sk.w * SKETCH_CELL) / 2, hy = (sk.h * SKETCH_CELL) / 2;
        bounds = { minX: -hx, maxX: hx, minY: -hy, maxY: hy };
      } else bounds = { minX: -4096, maxX: 4096, minY: -4096, maxY: 4096 };
    } else bounds = { minX, maxX, minY, maxY };
  }

  /** A fresh Layout Creator field sheet for the terrain beneath the mission markers. */
  function makeTerrain(size: number, seedValue = seed() + 1): Layout {
    const l = surprise(size, { seed: seedValue, points: 0 });
    l.show = { roads: true, points: true };
    return l;
  }

  // ---------- hologram ----------
  const watch = new ResizeObserver(() => {
    if (view && holoPane.clientWidth && holoPane.clientHeight) view.resize(holoPane.clientWidth, holoPane.clientHeight);
  });
  function ensureHolo(): void {
    if (!view) {
      try {
        view = new BriefingView();
        view.canvas.className = 'ms-room';
        dialog.prepend(view.canvas);
        // The sheet lies on the paper of the wall map, wherever the window puts it.
        view.onSheet = (r) => { Object.assign(stage.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }); };
        view.onZoom = (z) => { cam = z; updateZoomUi(); };
        // The wheel zooms about the pointer wherever it is on the wall, not only over the sheet.
        view.canvas.addEventListener('wheel', (e) => {
          e.preventDefault();
          const r = canvas.getBoundingClientRect();
          zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, ((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * canvas.width);
        }, { passive: false });
        // Holding the right button over the wall pans the camera, wherever the pointer is.
        const roomCanvas = view.canvas;
        roomCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
        roomCanvas.addEventListener('pointerdown', (e) => {
          if (e.button !== 2) return;
          e.preventDefault();
          try { roomCanvas.setPointerCapture(e.pointerId); } catch { /* the move listeners below still work */ }
          let lx = e.clientX, ly = e.clientY;
          const move = (m: PointerEvent) => { view?.pan(m.clientX - lx, m.clientY - ly); lx = m.clientX; ly = m.clientY; };
          const stop = () => { roomCanvas.removeEventListener('pointermove', move); roomCanvas.removeEventListener('pointerup', stop); roomCanvas.removeEventListener('pointercancel', stop); };
          roomCanvas.addEventListener('pointermove', move);
          roomCanvas.addEventListener('pointerup', stop);
          roomCanvas.addEventListener('pointercancel', stop);
        });
        roomWatch.observe(dialog);
      } catch {
        view = null;
        holoPane.replaceChildren(h('div.ms-holo-fallback', {}, '3D preview unavailable (WebGL context limit). The field sheet still works.'));
        return;
      }
    }
    view.start();
    if (dialog.clientWidth && dialog.clientHeight) view.resize(dialog.clientWidth, dialog.clientHeight);
    view.show(layout, grown);
    updateChrome();
  }
  const roomWatch = new ResizeObserver(() => { if (view && dialog.clientWidth && dialog.clientHeight) view.resize(dialog.clientWidth, dialog.clientHeight); });
  function hideHolo(): void {
    roomWatch.disconnect();
    view?.dispose();
    view = null;
    holoPane.replaceChildren();
  }

  // ---------- drawing the sheet ----------
  const ctx = canvas.getContext('2d')!;
  const pointRadius = () => layout.size * 0.016;
  const nextPointId = () => Math.max(0, ...layout.points.map((p) => p.id)) + 1;
  const pointAt = ([x, y]: XY) => (layout.show.points ? layout.points.find((p) => Math.hypot(p.x - x, p.y - y) < pointRadius() * 1.6) : undefined);
  const roadAt = ([x, y]: XY): Road | undefined => grown.roads.find((r) => lineDistance(r.pts, x, y) < Math.max(r.width / 2, pointRadius()));

  function sheetInks() {
    if (look === 'survey') return { red: '#a3241c', ink: '#34332f', halo: 'rgba(225,224,216,0.92)' };
    return { red: '#a8261a', ink: '#3b2a16', halo: 'rgba(237,226,180,0.95)' };
  }
  function markerText(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center'): void {
    const inks = sheetInks();
    handText(c, text, x, y, size, color, inks.halo, align);
  }
  function wobblyRing(c: CanvasRenderingContext2D, x: number, y: number, r: number, id: number, color: string, width: number, dash: number[] = []): void {
    c.save(); c.strokeStyle = color; c.lineWidth = width; c.setLineDash(dash); c.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) {
      c.beginPath();
      for (let n = 0; n <= 18; n++) {
        const a = (n / 18) * Math.PI * 2 + pass, wob = 1 + (hash(id, n % 18, pass) - 0.5) * 0.1;
        const px = x + Math.cos(a) * r * wob, py = y + Math.sin(a) * r * wob;
        if (n) c.lineTo(px, py); else c.moveTo(px, py);
      }
      c.closePath(); c.stroke();
    }
    c.restore();
  }

  function paintMissionOverlay(): void {
    const s = canvas.width;
    const [cx, cy] = mapCenter();
    const k = s / mapSpan();
    const to = (x: number, y: number): [number, number] => [(s / 2 + (x - cx) * k) * zoom + panX, (s / 2 - (y - cy) * k) * zoom + panY];
    const kz = k * zoom;
    const inks = sheetInks();
    /** A small numbered marker for a scout point, defend point or wave source: big when its objective is chosen. */
    const spotDot = (sx: number, sy: number, label: string, big: boolean, color: string, fill = 'rgba(237,226,180,0.96)') => {
      const r = big ? 14 : 9;
      ctx.save(); ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = big ? 2.6 : 1.8; ctx.stroke(); ctx.restore();
      markerText(ctx, label, sx, sy - 1, big ? 16 : 11, color);
    };
    /** A dashed line with a head, trimmed at both ends so it stops short of the markers. */
    const dashedTo = (x1: number, y1: number, x2: number, y2: number, color: string, trim = 18) => {
      const d = Math.hypot(x2 - x1, y2 - y1);
      if (d < trim * 2 + 12) return;
      const ux = (x2 - x1) / d, uy = (y2 - y1) / d;
      const sx = x1 + ux * trim, sy = y1 + uy * trim, ex = x2 - ux * trim, ey = y2 - uy * trim;
      ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2.4; ctx.setLineDash([8, 7]); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - ux * 12 - uy * 6, ey - uy * 12 + ux * 6); ctx.lineTo(ex - ux * 12 + uy * 6, ey - uy * 12 - ux * 6); ctx.closePath(); ctx.fill();
      ctx.restore();
    };
    const main = mainRoute(state).filter((p) => p.kind === 'goal' && !p.optional);
    const num = new Map(main.map((p, i) => [p.id, String(i + 1).padStart(2, '0')]));
    // The order of the mission, drawn on the map: Start → objectives → Extraction, with branches dashed.
    const arrow = (a: StudioPlace, b: StudioPlace, dash: number[], color: string, width = 3) => {
      const [x1, y1] = to(a.x, a.y), [x2, y2] = to(b.x, b.y);
      const d = Math.hypot(x2 - x1, y2 - y1);
      if (d < 120) return;
      const ux = (x2 - x1) / d, uy = (y2 - y1) / d, gap = 46;
      const sx = x1 + ux * gap, sy = y1 + uy * gap, ex = x2 - ux * gap, ey = y2 - uy * gap;
      ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - ux * 18 - uy * 9, ey - uy * 18 + ux * 9); ctx.lineTo(ex - ux * 18 + uy * 9, ey - uy * 18 - ux * 9); ctx.closePath(); ctx.fill();
      ctx.restore();
    };
    const startP = state.places.find((q) => q.kind === 'start'), exitP = state.places.find((q) => q.kind === 'exit');
    const chain = [startP, ...main, exitP].filter((q): q is StudioPlace => !!q);
    for (let i = 0; i + 1 < chain.length; i++) {
      const hot = !!selectedPlace && (chain[i].id === selectedPlace || chain[i + 1].id === selectedPlace);
      arrow(chain[i], chain[i + 1], [], selectedPlace ? (hot ? 'rgba(163,36,28,0.95)' : 'rgba(163,36,28,0.2)') : 'rgba(163,36,28,0.55)', hot ? 4.5 : 3);
    }
    for (const p of state.places) for (const x of p.exits ?? []) {
      const t = state.places.find((q) => q.id === x.to);
      if (t) arrow(p, t, [9, 8], 'rgba(60,70,150,0.65)');
    }
    for (const p of state.places) {
      const [x, y] = to(p.x, p.y);
      if (p.kind === 'goal') {
        const beat = beatInfoFor(p);
        const optional = !!p.optional;
        if (look === 'survey') {
          ctx.save(); ctx.fillStyle = 'rgba(225,224,216,0.86)'; ctx.beginPath(); ctx.arc(x, y, 26, 0, 7); ctx.fill(); ctx.restore();
          wobblyRing(ctx, x, y, 26, seedFrom(p.id) + 1, inks.red, 3.4);
          if (selectedPlace === p.id) wobblyRing(ctx, x, y, 32, seedFrom(p.id) + 3, 'rgba(168,38,26,0.95)', 3.2, [10, 7]);
          markerText(ctx, 'λ', x, y - 2, 36, inks.red);
          const label = `${num.get(p.id) ?? 'OPT'} ${p.name || beat.label}`.toUpperCase();
          markerText(ctx, label, x, y - 42, 26, inks.red);
        } else {
          layoutPictogram(ctx, BEAT_ICON_FILL[beat.id], x, y - 10, 1.1);
          if (selectedPlace === p.id) wobblyRing(ctx, x, y, 34, seedFrom(p.id) + 3, 'rgba(168,38,26,0.95)', 3.2, [10, 7]);
          const label = `${num.get(p.id) ?? 'OPT'} · ${p.name || beat.label}`;
          markerText(ctx, label, x, y + 38, 25, inks.red);
          if (optional) markerText(ctx, beat.label.toUpperCase(), x, y - 38, 20, inks.ink);
        }
        const chosen = selectedPlace === p.id;
        // The area the objective covers, true to scale: the quickest way to read how big the ground is.
        if (chosen) {
          ctx.save(); ctx.strokeStyle = 'rgba(163,36,28,0.75)'; ctx.lineWidth = 2.6; ctx.setLineDash([3, 8]); ctx.lineCap = 'round';
          ctx.beginPath(); ctx.arc(x, y, p.radius * kz, 0, 7); ctx.stroke(); ctx.restore();
          // The size handle: drag it to make the ground bigger or smaller.
          const hx = x + Math.max(p.radius * kz, 44);
          ctx.save(); ctx.fillStyle = 'rgba(237,226,180,0.96)'; ctx.strokeStyle = inks.red; ctx.lineWidth = 2.4;
          ctx.beginPath(); ctx.arc(hx, y, 8, 0, 7); ctx.fill(); ctx.stroke(); ctx.restore();
        }
        // Scout points make a route from the objective: one chain (not spokes), full size only for the chosen objective.
        const route = (p.scoutPoints ?? []).map(([wx, wy]) => to(wx, wy));
        if (route.length) {
          if (chosen) {
            ctx.save(); ctx.strokeStyle = 'rgba(163,36,28,0.6)'; ctx.lineWidth = 2; ctx.setLineDash([3, 7]); ctx.lineCap = 'round';
            ctx.beginPath(); ctx.moveTo(x, y); for (const [a, b] of route) ctx.lineTo(a, b); ctx.stroke(); ctx.restore();
          }
          route.forEach(([sx, sy], i) => spotDot(sx, sy, String(i + 1), chosen, inks.red));
        }
        // Defence: where the waves come from, and what they march to.
        if (p.goal === 'hold') {
          const blue = 'rgba(40,80,140,0.95)';
          const src = waveSource(p);
          const dests = (p.defendPoints?.length ? p.defendPoints : [[p.x, p.y]]).map(([wx, wy]) => to(wx, wy));
          const [fx, fy] = to(src[0], src[1]);
          if (chosen || p.waveFrom) {
            for (const [dx, dy] of dests) dashedTo(fx, fy, dx, dy, chosen ? 'rgba(163,36,28,0.6)' : 'rgba(163,36,28,0.28)');
          }
          (p.defendPoints ?? []).forEach((_, i) => spotDot(dests[i][0], dests[i][1], String(i + 1), chosen, blue, 'rgba(214,226,240,0.96)'));
          if (chosen && p.defendPoints?.length) markerText(ctx, 'DEFEND', dests[0][0], dests[0][1] + 28, 16, blue);
        }
        continue;
      }
      if (p.kind === 'ally') {
        wobblyRing(ctx, x, y, 48, seedFrom(p.id), 'rgba(40,80,140,0.8)', 3.2, [10, 8]);
        if (selectedPlace === p.id) wobblyRing(ctx, x, y, 56, seedFrom(p.id) + 2, 'rgba(40,80,140,0.95)', 4.6, [16, 10]);
        const doodle = allyDoodle(p.enemyUnits?.[0]?.unit);
        if (doodle) {
          const k = Math.min(76 / doodle.naturalWidth, 76 / doodle.naturalHeight);
          // Thin pen lines shrink to almost nothing at this size, so the drawing goes down twice.
          for (let pass = 0; pass < 2; pass++) ctx.drawImage(doodle, x - doodle.naturalWidth * k / 2, y - doodle.naturalHeight * k / 2 - 2, doodle.naturalWidth * k, doodle.naturalHeight * k);
        } else markerText(ctx, '+', x, y - 3, 36, 'rgba(40,80,140,0.95)');
        markerText(ctx, (p.name || 'Squad').toUpperCase(), x, y + 70, 22, 'rgba(40,80,140,0.95)');
        continue;
      }
      if (p.kind === 'enemy') {
        wobblyRing(ctx, x, y, 34, seedFrom(p.id), 'rgba(163,36,28,0.78)', 3.2, [10, 8]);
        if (selectedPlace === p.id) wobblyRing(ctx, x, y, 41, seedFrom(p.id) + 2, 'rgba(168,38,26,0.95)', 4.6, [16, 10]);
        markerText(ctx, '!', x, y - 3, 36, inks.red);
        markerText(ctx, `${effectiveGuards(state, p)} GUARDS`, x, y + 48, 22, inks.red);
        continue;
      }
      if (look === 'survey') {
        ctx.save(); ctx.fillStyle = 'rgba(225,224,216,0.85)'; ctx.beginPath(); ctx.arc(x, y, 32, 0, 7); ctx.fill(); ctx.restore();
        wobblyRing(ctx, x, y, 32, seedFrom(p.id), inks.red, 3.8);
        if (selectedPlace === p.id) wobblyRing(ctx, x, y, 39, seedFrom(p.id) + 2, 'rgba(168,38,26,0.95)', 4.6, [16, 10]);
        markerText(ctx, 'λ', x, y - 2, 44, inks.red);
        markerText(ctx, p.kind === 'start' ? (state.places.some((q) => q.kind === 'goal') ? 'START' : 'START · DRAG TO MOVE') : 'EXTRACTION', x, y - 52, 28, inks.red);
      } else {
        ctx.save(); ctx.fillStyle = p.kind === 'start' ? 'rgba(34,70,120,0.13)' : 'rgba(150,30,30,0.13)';
        ctx.beginPath(); ctx.arc(x, y - 8, 32, 0, 7); ctx.fill(); ctx.restore();
        if (selectedPlace === p.id) wobblyRing(ctx, x, y, 36, seedFrom(p.id) + 2, 'rgba(168,38,26,0.95)', 4.6, [16, 10]);
        layoutPictogram(ctx, 'base', x, y - 10, 1.5);
        const lonely = p.kind === 'start' && !state.places.some((q) => q.kind === 'goal');
        markerText(ctx, p.kind === 'start' ? (lonely ? 'Start · drag to move' : 'Start') : 'Extraction', x, y + 44, 28, inks.red);
      }
    }
    // Units stand where the game spawns them: one dot per unit around the exact point, with a ×n badge.
    // The words (which units, when each wave comes) are not scattered over the map: the chosen objective's legend holds them.
    const legend: { head: string; text: string; foe: boolean }[] = [];
    {
      const hostile = /combine|metro|zomb|headcrab|antlion|strider|hunter|manhack|scanner|stalker|gunship|helicopter|turret|crab|poison|fast/i;
      const cluster = (wx: number, wy: number, groups: { unit: string; count: number }[], foe: boolean) => {
        const live = groups.filter((g) => g.count > 0);
        if (!live.length) return;
        const [x, y] = to(wx, wy);
        ctx.save(); ctx.strokeStyle = 'rgba(60,50,40,0.75)'; ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.moveTo(x - 11, y); ctx.lineTo(x + 11, y); ctx.moveTo(x, y - 11); ctx.lineTo(x, y + 11); ctx.stroke(); ctx.restore();
        const dots = live.flatMap((g) => Array.from({ length: Math.min(g.count, 10) }, () => g));
        const cols = Math.ceil(Math.sqrt(dots.length)), rows = Math.ceil(dots.length / cols), sp = 15;
        dots.forEach((g, i) => {
          const bad = foe || hostile.test(g.unit);
          const dx = x + ((i % cols) - (cols - 1) / 2) * sp, dy = y + (Math.floor(i / cols) - (rows - 1) / 2) * sp;
          ctx.save(); ctx.fillStyle = bad ? 'rgba(236,200,190,0.97)' : 'rgba(205,220,238,0.97)'; ctx.strokeStyle = bad ? 'rgba(168,38,26,0.95)' : 'rgba(40,80,140,0.95)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(dx, dy, 5.5, 0, 7); ctx.fill(); ctx.stroke(); ctx.restore();
        });
        const total = live.reduce((n, g) => n + g.count, 0);
        markerText(ctx, `×${total}`, x + (cols * sp) / 2 + 6, y - (rows * sp) / 2 - 2, 17, foe ? 'rgba(168,38,26,0.95)' : 'rgba(40,80,140,0.95)', 'left');
      };
      const names = (groups: { unit: string; count: number }[]) => {
        const live = groups.filter((g) => g.count > 0);
        return live.slice(0, 5).map((g) => `${unitLabel(g.unit)} ×${g.count}`).join(' · ') + (live.length > 5 ? ` · +${live.length - 5} more` : '');
      };
      const near = cam >= 2.2;
      for (const p of state.places) {
        const chosen = selectedPlace === p.id;
        if (!chosen && !near) continue;
        if (p.kind === 'start') {
          const squad = state.loadout?.units ?? [];
          cluster(p.x, p.y, squad, false);
          if (chosen && squad.some((g) => g.count > 0)) legend.push({ head: 'YOUR SQUAD', text: names(squad), foe: false });
        } else if (p.kind === 'goal' || p.kind === 'enemy') {
          const guards = p.enemyUnits ?? [];
          const [gx, gy] = guardSpawn(p);
          cluster(gx, gy, guards, true);
          if (chosen && guards.some((g) => g.count > 0)) legend.push({ head: p.kind === 'enemy' ? 'THIS GROUP' : 'GUARDS', text: names(guards), foe: true });
          if (p.kind === 'goal' && p.goal === 'hold' && p.waveUnits?.length) {
            const [sx, sy] = waveSource(p);
            cluster(sx, sy, p.waveUnits, true);
            if (chosen) p.waveUnits.filter((w) => w.count > 0).forEach((w, i) => legend.push({ head: i === 0 ? 'WAVES' : '', text: `${i + 1} · ${unitLabel(w.unit)} ×${w.count} · ${w.delay ? '+' + fmtTime(w.delay) : 'at once'}`, foe: true }));
          }
        }
      }
      const sp = selectedPlace ? state.places.find((q) => q.id === selectedPlace) : undefined;
      if (sp && sp.kind === 'goal') {
        const route = mainRoute(state);
        const prev = sp.optional ? state.places.find((q) => q.id === sp.parent) : route[route.findIndex((q) => q.id === sp.id) - 1];
        legend.unshift({ head: '⚡ STARTS', text: prev && prev.kind !== 'start' ? `when ${prev.name || 'the one before'} is done` : 'with the mission', foe: false });
      }
    }
    // (An empty map is explained by the banner above the sheet, not by text and extra rings on it.)
    // What is about to be placed, following the pointer.
    if (cursor && (placeBeat || placePoint === 'exit' || placePoint === 'enemy' || placePoint === 'ally' || placePoint === 'start') && !drag) {
      const [gx, gy] = to(...layoutToWorld(cursor[0], cursor[1]));
      const r = placeBeat ? PLACED_RADIUS[placeBeat] * kz : 60;
      wobblyRing(ctx, gx, gy, Math.max(30, r), 5, placeBeat ? BEAT_INFO[placeBeat].color : inks.red, 3, [12, 9]);
      markerText(ctx, placeBeat ? BEAT_INFO[placeBeat].label : placePoint === 'exit' ? 'Extraction' : placePoint === 'enemy' ? (enemyPreset?.label ?? 'Enemy group') : 'Start', gx, gy + Math.max(30, r) + 26, 24, inks.red);
    }
    if (surveyOn) drawSurveyOverlay(ctx, s);
  }

  function drawSurveyOverlay(c: CanvasRenderingContext2D, s: number): void {
    const sv = missionSurvey(state);
    const x = 22, y = 22, w = 420;
    const cats: { id: keyof typeof sv.mix; label: string; color: string }[] = [
      { id: 'combat', label: 'Combat', color: '#a34a2a' },
      { id: 'traverse', label: 'Traverse', color: '#3f6f9f' },
      { id: 'explore', label: 'Explore', color: '#3d8078' },
      { id: 'story', label: 'Story', color: '#8a4b9e' },
      { id: 'hub', label: 'Hub', color: '#a8852a' },
    ];
    const rows = sv.beats.length + sv.warnings.length + 4;
    const hgt = Math.min(78 + rows * 24, s - 44);
    c.save();
    c.fillStyle = 'rgba(52,36,18,0.28)'; c.fillRect(x + 7, y + 7, w, hgt);
    c.fillStyle = 'rgba(235,225,193,0.96)'; c.strokeStyle = '#5a3a1e'; c.lineWidth = 2;
    c.fillRect(x, y, w, hgt); c.strokeRect(x + 0.5, y + 0.5, w - 1, hgt - 1);
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillStyle = '#8e2417'; c.font = 'bold 20px "Segoe Print", "Comic Sans MS", cursive';
    c.fillText(`Survey · ~${sv.minutes} min · ${sv.beats.length} objectives`, x + 14, y + 12);
    let by = y + 42;
    const total = Math.max(1, cats.reduce((n, k) => n + sv.mix[k.id], 0));
    let bx = x + 14;
    for (const cat of cats) {
      const bw = Math.round((sv.mix[cat.id] / total) * (w - 28));
      if (bw > 0) { c.fillStyle = cat.color; c.fillRect(bx, by, bw, 10); bx += bw; }
    }
    by += 18;
    c.font = 'bold 15px "Courier New", monospace';
    for (const cat of cats) {
      c.fillStyle = cat.color; c.fillRect(x + 14, by + 4, 10, 10);
      c.fillStyle = '#3b2a16';
      c.fillText(`${cat.label} ${Math.round((sv.mix[cat.id] / total) * 100)}%`, x + 32, by);
      by += 24;
      if (by > y + hgt - 54) break;
    }
    c.font = '15px "Courier New", monospace';
    for (const b of sv.beats.slice(0, 7)) {
      if (by > y + hgt - 24) break;
      c.fillStyle = b.color; c.fillRect(x + 14, by + 4, 10, 10);
      c.fillStyle = '#3b2a16';
      c.fillText(`${b.optional ? 'OPT ' : ''}${b.label} · ${b.name}`, x + 32, by);
      by += 24;
    }
    c.restore();
  }

  /**
   * The line under the toolbar says what to do next, with the one button that does it. It follows the mission:
   * Start, objectives, extraction, then building it. (Redrawn only when it changes: this runs on every mouse move.)
   */
  let hintKey = '';
  function renderHint(): void {
    const start = state.places.find((q) => q.kind === 'start');
    const exit = state.places.find((q) => q.kind === 'exit');
    const goals = state.places.filter((q) => q.kind === 'goal').length;
    let msg: string;
    let act: [string, () => void] | null = null;
    if (linkingFrom) {
      msg = 'Click the objective this one can lead to (a branch). Esc cancels.';
    } else if (scoutPlacingId) {
      const sp = state.places.find((q) => q.id === scoutPlacingId);
      const target = sp ? (sp.scoutPointGoal ?? presetOf(beatInfoFor(sp).id, sp.preset).scoutPoints ?? 3) : 3;
      msg = `Click the map to place scout point ${Math.min((sp?.scoutPoints?.length ?? 0) + 1, target)} of ${target}. Esc cancels.`;
    } else if (spotPlacing) {
      msg = spotPlacing.what === 'spawn' ? 'Click the map to say where the waves come from. Esc cancels.' : 'Click the map to add a point to defend (up to 6). Esc when done.';
    } else if (placePoint === 'start') msg = 'Click the map to place the player Start. Esc cancels.';
    else if (placePoint === 'exit') msg = 'Click the map to place the Extraction point. Esc cancels.';
    else if (placePoint === 'ally') msg = `Click the map to place ${allyUnit ? 'a ' + (ALLY_NAME[allyUnit] ?? unitLabel(allyUnit)).toLowerCase() : 'your units'}. Esc cancels.`;
    else if (placePoint === 'enemy') msg = `Click the map to add ${enemyPreset ? 'a ' + enemyPreset.label.toLowerCase() : 'a hostile group'}. Esc cancels.`;
    else if (placeBeat) msg = `Click the map to place the ${BEAT_INFO[placeBeat].label} objective. Esc cancels.`;
    else if (terrainMode) msg = HINTS[tool];
    else if (!start) { msg = 'Where does the player begin?'; act = ['Place Start', () => setPlaceMode('start')]; }
    else if (!goals) msg = 'Next: add the first objective. Pick a type on the left, then click the map.';
    else if (!exit) { msg = `${goals} objective${goals > 1 ? 's' : ''} so far. Add more, or say where the player extracts.`; act = ['Place Extraction', () => setPlaceMode('exit')]; }
    else { msg = 'The route is complete. Add more objectives, branches or units, or build it.'; act = ['Apply mission', () => apply(false)]; }
    const step = (n: string, label: string, done: boolean) => h((done ? 'span.ms-step.done' : 'span.ms-step') as 'span', {}, `${done ? '✓' : n} ${label}`);
    const key = [msg, act?.[0], !!start, goals > 0, !!exit].join('|');
    if (key === hintKey) return;
    hintKey = key;
    hint.replaceChildren(
      h('span.ms-steps', {}, step('1', 'Start', !!start), step('2', goals ? `${goals} objective${goals > 1 ? 's' : ''}` : 'Objectives', goals > 0), step('3', 'Extraction', !!exit), step('4', 'Apply', false)),
      h('span.ms-hint-msg', {}, msg),
      ...(act ? [h('button.primary', { onclick: act[1] }, act[0])] : []));
  }

  function paintNow(): void {
    renderHint();
    const picks = tool === 'move' || tool === 'draw';
    const over = tool === 'move' && !drag && cursor && !placePoint && !placeBeat && !scoutPlacingId && !pointAt(cursor) ? roadAt(cursor) : undefined;
    const paintLayout: Layout = { ...layout, show: { ...layout.show, points: false } };
    // The sheet is drawn under the zoom; the markers and lettering on top keep their size.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#14161a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(zoom, 0, 0, zoom, panX, panY);
    drawLayout(ctx, paintLayout, grown, {
      look,
      selected: selected ?? undefined,
      road: road ?? over?.key,
      hover: picks && !drag && cursor && !over ? areaAt(layout, ...cursor).id || undefined : undefined,
      lasso: drag?.what === 'lasso' ? drag.pts : undefined,
      brush: cursor && !placePoint && !placeBeat && !scoutPlacingId && (tool === 'brush' || tool === 'erase') ? { x: cursor[0], y: cursor[1], r: brush, erase: tool === 'erase' } : null,
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    paintMissionOverlay();
    updateFloat();
  }

  function toCanvas(x: number, y: number): [number, number] {
    const s = canvas.width, [cx, cy] = mapCenter(), k = s / mapSpan();
    return [(s / 2 + (x - cx) * k) * zoom + panX, (s / 2 - (y - cy) * k) * zoom + panY];
  }
  /** The small bar above the chosen objective: remove it, or draw a branch from it. */
  let floatKey = '';
  /** A word in red pen for the bar above the chosen place, in the same hand as the sheet's own writing. */
  function penWord(text: string): HTMLCanvasElement {
    const cv = h('canvas', { width: 210, height: 64 }) as HTMLCanvasElement;
    cv.style.cssText = 'display:block;width:84px;height:26px;pointer-events:none';
    const g = cv.getContext('2d')!;
    onHandReady(() => handWrite(g, text, 105, 28, 42, sheetInks().red, '', 'center', -0.02));
    return cv;
  }
  function updateFloat(): void {
    const place = selectedPlace && !drag && !placeBeat && !placePoint && !scoutPlacingId && !spotPlacing && !terrainMode
      ? state.places.find((q) => q.id === selectedPlace) : undefined;
    if (!place || place.kind === 'start' || missionPanel) { floatBar.hidden = true; floatKey = ''; return; }
    const [sx, sy] = toCanvas(place.x, place.y);
    const rect = canvas.getBoundingClientRect(), f = rect.width / canvas.width;
    const r = place.kind === 'goal' ? Math.max(40, place.radius * (canvas.width / mapSpan()) * zoom) : 44;
    floatBar.style.left = `${Math.round(sx * f)}px`;
    floatBar.style.top = `${Math.round(Math.max(26, (sy - Math.min(r, 90) - 18) * f))}px`;
    const key = `${place.id}|${place.kind}|${linkingFrom === place.id}`;
    if (key !== floatKey) {
      floatKey = key;
      floatBar.replaceChildren(
        ...(place.kind === 'goal' ? [h('button', { title: 'Draw a branch: an alternative way out of this objective', onclick: () => {
          linkingFrom = linkingFrom === place.id ? null : place.id;
          floatKey = ''; hintKey = ''; paintNow();
        } }, penWord(linkingFrom === place.id ? 'Cancel' : 'Branch'))] : []),
        h('button', { title: 'Remove this from the mission', onclick: () => {
          removePlace(state, place.id); selectedPlace = null; rightTab = '3d';
          renderBar(); renderSide(); updateChrome(); paintNow();
        } }, penWord('Remove')));
    }
    floatBar.hidden = false;
  }

  function updateZoomUi(): void {
    zoomRead.textContent = `${Math.round(cam * 100)}%`;
  }
  /** Zooms about a point on the canvas (the middle when none is given), keeping the ground under it still. */
  function zoomAt(factor: number, cx = canvas.width / 2, cy = canvas.width / 2): void {
    const before = cam;
    view?.dolly(factor, cx / canvas.width, cy / canvas.width);
    cam = view?.zoom ?? 1;
    updateZoomUi();
    // The lettering and detail change with how near you are.
    if ((before >= 2.2) !== (cam >= 2.2)) paintNow();
  }

  // ---------- after a change ----------
  onHandReady(() => paintNow());
  let queued = 0;
  const regrow = () => {
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      grown = grow(layout);
      paintNow();
      if (!drag && in3d) {
        if (!view) ensureHolo();
        else view.show(layout, grown);
      }
    });
  };
  const remember = () => { past.push(cloneLayout(layout)); if (past.length > 60) past.shift(); future.length = 0; };
  const changed = () => {
    regrow();
    renderBar();
    renderSide();
    updateChrome();
  };
  const step = (from: Layout[], to: Layout[]) => {
    const l = from.pop();
    if (!l) return;
    to.push(cloneLayout(layout));
    layout = l;
    selected = null; road = null;
    changed();
  };

  // ---------- pointer interactions (same mechanics as the Layout Creator) ----------
  const at = (e: PointerEvent | MouseEvent | WheelEvent): XY => {
    const r = canvas.getBoundingClientRect(), w = canvas.width;
    // (Undo the zoom and pan to get back to a position on the whole sheet.)
    const sx = (((e.clientX - r.left) / r.width) * w - panX) / zoom;
    const sy = (((e.clientY - r.top) / r.height) * w - panY) / zoom;
    return [(sx / w - 0.5) * layout.size, (0.5 - sy / w) * layout.size];
  };

  type SpotKind = 'scout' | 'defend' | 'spawn';
  const spotWorld = (place: StudioPlace, kind: SpotKind, i: number): [number, number] | undefined =>
    kind === 'scout' ? place.scoutPoints?.[i] : kind === 'defend' ? place.defendPoints?.[i] : waveSource(place);
  /** A scout point, defend point or wave source under the pointer. They are small, so they win over the objective beneath. */
  function pickSpotAt(p: XY): { place: StudioPlace; kind: SpotKind; i: number } | null {
    const [wx, wy] = layoutToWorld(p[0], p[1]);
    const reach = 18 / ((canvas.width / mapSpan()) * zoom);
    let best: { place: StudioPlace; kind: SpotKind; i: number } | null = null, bd = Infinity;
    for (const place of state.places) {
      if (place.kind !== 'goal') continue;
      const chosen = selectedPlace === place.id;
      const spots: [SpotKind, number][] = [
        ...(place.scoutPoints ?? []).map((_, i): [SpotKind, number] => ['scout', i]),
        ...(place.defendPoints ?? []).map((_, i): [SpotKind, number] => ['defend', i]),
        ...(chosen && place.goal === 'hold' || place.waveFrom ? [['spawn', 0] as [SpotKind, number]] : []),
      ];
      for (const [kind, i] of spots) {
        const at = spotWorld(place, kind, i);
        if (!at) continue;
        const d = Math.hypot(at[0] - wx, at[1] - wy);
        if (d <= reach && d < bd) { bd = d; best = { place, kind, i }; }
      }
    }
    return best;
  }
  function setSpot(place: StudioPlace, kind: SpotKind, i: number, to: [number, number]): void {
    if (kind === 'scout' && place.scoutPoints) place.scoutPoints[i] = to;
    else if (kind === 'defend' && place.defendPoints) place.defendPoints[i] = to;
    else if (kind === 'spawn') place.waveFrom = to;
  }
  function placeSpotAt(p: XY): void {
    const sp = spotPlacing;
    const place = sp ? state.places.find((q) => q.id === sp.id) : undefined;
    if (!sp || !place) { spotPlacing = null; return; }
    const w = layoutToWorld(p[0], p[1]);
    const at: [number, number] = [Math.round(w[0]), Math.round(w[1])];
    if (sp.what === 'spawn') { place.waveFrom = at; spotPlacing = null; }
    else {
      place.defendPoints = [...(place.defendPoints ?? []), at].slice(0, 6);
      if (place.defendPoints.length >= 6) spotPlacing = null;
    }
    renderBar(); renderSide(); updateChrome(); paintNow();
  }

  function pickPlaceAt(p: XY): StudioPlace | null {
    const [wx, wy] = layoutToWorld(p[0], p[1]);
    const px = (canvas.width / mapSpan()) * zoom;
    let best: StudioPlace | null = null, bd = Infinity;
    for (const place of state.places) {
      const d = Math.hypot(place.x - wx, place.y - wy);
      const reach = Math.max(place.kind === 'goal' ? place.radius : place.radius * 0.8, 18 / px);
      if (d <= reach && d < bd) { bd = d; best = place; }
    }
    return best;
  }

  function placeMissionPointAt(p: XY): void {
    const world = layoutToWorld(p[0], p[1]);
    if (!placePoint) return;
    const kind = placePoint;
    const place = addPlace(state, kind, world);
    if (kind === 'enemy' && enemyPreset) {
      place.enemyUnits = presetRoster(enemyPreset);
      place.guards = place.enemyUnits.reduce((n, u) => n + u.count, 0);
      place.name = enemyPreset.label;
    }
    if (kind === 'ally' && allyUnit) {
      place.enemyUnits = [{ unit: allyUnit, count: 1 }];
      place.name = ALLY_NAME[allyUnit] ?? unitLabel(allyUnit);
    }
    enemyPreset = null; allyUnit = null;
    selectedPlace = place.id;
    selected = null;
    placePoint = null;
    missionPanel = null; rightTab = 'inspector'; surveyOn = false;
    renderBar(); renderSide(); updateChrome(); paintNow();
  }

  function placeBeatAt(p: XY): void {
    if (!placeBeat) return;
    const world = layoutToWorld(p[0], p[1]);
    const info = BEAT_INFO[placeBeat];
    const prevMain = state.places.filter((q) => q.kind === 'goal' && !q.optional).pop();
    const optional = placeOptional;
    const place = addPlace(state, 'goal', world, info.goal, undefined, placeBeat);
    place.radius = PLACED_RADIUS[placeBeat];
    place.guards = info.guards;
    if (optional) {
      place.optional = true;
      place.parent = prevMain?.id;
    }
    fillDialogue(state, place);
    selectedPlace = place.id;
    selected = null;
    placeBeat = null;
    placeOptional = false;
    scoutPlacingId = null; spotPlacing = null;
    missionPanel = null; rightTab = 'inspector'; surveyOn = false;
    renderBar(); renderSide(); updateChrome(); paintNow();
  }

  function placeScoutPointAt(p: XY): void {
    const place = scoutPlacingId ? state.places.find((q) => q.id === scoutPlacingId) : undefined;
    if (!place) { scoutPlacingId = null; spotPlacing = null; return; }
    const world = layoutToWorld(p[0], p[1]);
    const target = place.scoutPointGoal ?? presetOf(beatInfoFor(place).id, place.preset).scoutPoints ?? 3;
    const next: [number, number] = [Math.round(world[0]), Math.round(world[1])];
    place.scoutPoints = [...(place.scoutPoints ?? []), next].slice(0, target);
    if ((place.scoutPoints?.length ?? 0) >= target) scoutPlacingId = null; spotPlacing = null;
    renderBar(); renderSide(); updateChrome(); paintNow();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 1 || e.button === 2) {
      // The middle and the right button pan at any time (a right-click that did not move still works as before).
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      panRight = e.button === 2; rightPanned = false;
      drag = { what: 'pan', x0: e.clientX, y0: e.clientY, px: panX, py: panY, moved: false, deselect: false };
      return;
    }
    if (e.button !== 0) return;
    const p = at(e);
    canvas.setPointerCapture(e.pointerId);
    if (scoutPlacingId) { placeScoutPointAt(p); return; }
    if (spotPlacing) { placeSpotAt(p); return; }
    if (placePoint) { placeMissionPointAt(p); return; }
    if (placeBeat) { placeBeatAt(p); return; }
    const world = layoutToWorld(p[0], p[1]);
    if (linkingFrom) {
      const from = state.places.find((q) => q.id === linkingFrom);
      const to = pickPlaceAt(p);
      if (from && to && to.id !== from.id && (to.kind === 'goal' || to.kind === 'exit')) {
        (from.exits ??= []).push({ id: newId('x'), condition: defaultCondition('survive'), to: to.id });
        syncPlaceSummary(from);
      }
      linkingFrom = null; floatKey = ''; hintKey = '';
      renderBar(); renderSide(); updateChrome(); paintNow();
      return;
    }
    if (tool === 'move' && !terrainMode) {
      // The size handle on the chosen objective's ring.
      const sel = selectedPlace ? state.places.find((q) => q.id === selectedPlace) : undefined;
      if (sel?.kind === 'goal') {
        const reach = 14 / ((canvas.width / mapSpan()) * zoom);
        if (Math.hypot(sel.x + Math.max(sel.radius, 44 / ((canvas.width / mapSpan()) * zoom)) - world[0], sel.y - world[1]) <= reach) { drag = { what: 'radius', place: sel }; return; }
      }
    }
    if (tool === 'move') {
      const spot = pickSpotAt(p);
      if (spot) {
        selected = null; road = null; selectedPlace = spot.place.id;
        missionPanel = null; rightTab = 'inspector'; surveyOn = false;
        drag = { what: 'spot', ...spot };
        renderBar(); renderSide(); paintNow();
        return;
      }
      const mp = pickPlaceAt(p);
      if (mp) {
        selected = null; road = null; selectedPlace = mp.id;
        missionPanel = null; rightTab = 'inspector'; surveyOn = false;
        drag = { what: 'place', place: mp, dx: mp.x - world[0], dy: mp.y - world[1] };
        renderBar(); renderSide(); paintNow();
        return;
      }
      // Empty ground in the mission view: drag to pan, click to let go of what is chosen. (Terrain editing is behind the Terrain button.)
      if (!terrainMode) {
        drag = { what: 'pan', x0: e.clientX, y0: e.clientY, px: panX, py: panY, moved: false, deselect: true };
        return;
      }
    }
    remember();
    road = null;
    selectedPlace = null;
    missionPanel = null; surveyOn = false; rightTab = '3d';
    const point = pointAt(p);
    if (tool === 'draw') drag = { what: 'lasso', pts: [p] };
    else if (tool === 'brush' || tool === 'erase') {
      const id = tool === 'erase' ? 0 : strokeArea(layout, kind, p[0], p[1], brush, seed());
      paint(layout, id, p, p, brush);
      selected = id || null;
      drag = { what: 'brush', id, last: p };
    } else if (point) {
      selected = null;
      drag = { what: 'point', point, was: point.auto };
    } else {
      const r = roadAt(p), a = r ? undefined : areaAt(layout, ...p);
      selected = a?.id || null;
      road = r?.key ?? null;
      drag = r ? { what: 'road', key: r.key, moved: false } : a?.id ? { what: 'area', id: a.id, from: p, was: cloneLayout(layout), moved: false } : null;
      if (!drag) past.pop();
    }
    renderSide();
    updateChrome();
    regrow();
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = at(e);
    cursor = p;
    if (!drag) { paintNow(); return; }
    if (drag.what === 'pan') {
      const r = canvas.getBoundingClientRect();
      const dx = ((e.clientX - drag.x0) / r.width) * canvas.width, dy = ((e.clientY - drag.y0) / r.height) * canvas.width;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) { view?.pan(e.clientX - drag.x0, e.clientY - drag.y0); drag.x0 = e.clientX; drag.y0 = e.clientY; if (panRight) rightPanned = true; }
      return;
    }
    if (drag.what === 'radius') {
      const world = layoutToWorld(p[0], p[1]);
      drag.place.radius = clampNum(Math.round(Math.hypot(world[0] - drag.place.x, world[1] - drag.place.y) / 10) * 10, 80, 900);
      paintNow();
      return;
    }
    if (drag.what === 'spot') {
      const world = layoutToWorld(p[0], p[1]);
      setSpot(drag.place, drag.kind, drag.i, [Math.round(clampNum(world[0], bounds.minX, bounds.maxX)), Math.round(clampNum(world[1], bounds.minY, bounds.maxY))]);
      paintNow();
      return;
    }
    if (drag.what === 'place') {
      const world = layoutToWorld(p[0], p[1]);
      const ox = drag.place.x, oy = drag.place.y;
      drag.place.x = Math.round(clampNum(world[0] + drag.dx, bounds.minX, bounds.maxX) / 16) * 16;
      drag.place.y = Math.round(clampNum(world[1] + drag.dy, bounds.minY, bounds.maxY) / 16) * 16;
      // (Its scout points, defend points and wave source move with it.)
      const mx = drag.place.x - ox, my = drag.place.y - oy;
      if (mx || my) {
        const pl = drag.place, shift = ([x, y]: [number, number]): [number, number] => [x + mx, y + my];
        if (pl.scoutPoints) pl.scoutPoints = pl.scoutPoints.map(shift);
        if (pl.defendPoints) pl.defendPoints = pl.defendPoints.map(shift);
        if (pl.waveFrom) pl.waveFrom = shift(pl.waveFrom);
      }
      paintNow();
      return;
    }
    const half = layout.size / 2 - 64, clampIn = (v: number) => Math.max(-half, Math.min(half, v));
    if (drag.what === 'lasso') {
      const last = drag.pts[drag.pts.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > CELL / 2) drag.pts.push(p);
      paintNow();
      return;
    }
    if (drag.what === 'point') {
      drag.point.x = clampIn(p[0]); drag.point.y = clampIn(p[1]); drag.point.auto = false;
    } else if (drag.what === 'road') {
      drag.moved = true;
      setRoad(layout, drag.key, { via: [clampIn(p[0]), clampIn(p[1])] });
    } else if (drag.what === 'brush') {
      paint(layout, drag.id, drag.last, p, brush);
      drag.last = p;
    } else {
      drag.moved = true;
      layout = moveArea(drag.was, drag.id, p[0] - drag.from[0], p[1] - drag.from[1]);
    }
    regrow();
  });

  const clampNum = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

  const release = () => {
    if (!drag) return;
    const done = drag;
    drag = null;
    if (done.what === 'pan') {
      if (!done.moved && done.deselect) {
        selectedPlace = null; selected = null; road = null; missionPanel = null; surveyOn = false; rightTab = '3d';
        renderBar(); renderSide(); updateChrome();
      }
      paintNow();
      return;
    }
    if (done.what === 'place' || done.what === 'spot' || done.what === 'radius') {
      renderSide(); updateChrome(); paintNow();
      return;
    }
    if (done.what === 'lasso') {
      const a = drawArea(layout, kind, done.pts, seed());
      if (a) {
        selected = a.id;
      } else {
        past.pop();
        selected = areaAt(layout, ...done.pts[0]).id || null;
        regrow(); renderBar(); renderSide(); updateChrome();
        return;
      }
    }
    if ((done.what === 'road' || done.what === 'area') && !done.moved) past.pop();
    if (done.what === 'point' && done.was) {
      // (Leaving a point where it was keeps it automatic.)
    }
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
    const pt: Point = { id: nextPointId(), kind: 'capture', x, y, auto: false };
    layout.points.push(pt);
    layout.flags = layout.points.filter((q) => q.kind === 'capture').length;
    changed();
  });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (rightPanned) { rightPanned = false; return; } // that was a pan, not a click
    // Right-click takes a scout or defend point off the map (a wave source goes back to its default place).
    const spot = pickSpotAt(at(e));
    if (spot) {
      const pl = spot.place;
      if (spot.kind === 'scout' && pl.scoutPoints) { pl.scoutPoints.splice(spot.i, 1); pl.scoutPointGoal = Math.max(1, pl.scoutPoints.length); }
      else if (spot.kind === 'defend' && pl.defendPoints) { pl.defendPoints.splice(spot.i, 1); if (!pl.defendPoints.length) pl.defendPoints = undefined; }
      else if (spot.kind === 'spawn') pl.waveFrom = undefined;
      syncPlaceSummary(pl); renderSide(); paintNow();
      return;
    }
    const p = pointAt(at(e));
    if (!p || p.kind !== 'capture') return;
    remember();
    layout.points = layout.points.filter((q) => q !== p);
    for (const q of layout.points) q.auto = false;
    layout.flags = layout.points.filter((q) => q.kind === 'capture').length;
    changed();
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    // The wheel sizes the brush while painting terrain (Ctrl+wheel still zooms); otherwise it zooms about the pointer.
    if ((tool === 'brush' || tool === 'erase') && terrainMode && !e.ctrlKey) {
      brush = Math.max(300, Math.min(2400, brush * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
      paintNow();
      return;
    }
    const r = canvas.getBoundingClientRect();
    zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, ((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * canvas.width);
  }, { passive: false });

  // ---------- window chrome ----------
  const button = (label: string, title: string, run: () => void, on = false) => {
    const b = h('button', { title, onclick: run }, label);
    b.classList.toggle('active', on);
    return b;
  };
  const slider = (label: string, min: number, max: number, value: number, set: (v: number) => void) => {
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: '5', value: String(Math.round(value)) }) as HTMLInputElement;
    let before = false;
    input.oninput = () => { if (!before) { remember(); before = true; } set(Number(input.value)); regrow(); };
    input.onchange = () => { before = false; changed(); };
    return h('label.layout-slider', {}, h('span', {}, label), input);
  };
  const layoutSection = (title: string, ...rows: (HTMLElement | null)[]) =>
    h('div.layout-section', {}, h('b', {}, title), ...rows.filter((x): x is HTMLElement => !!x));
  const field = (label: string, control: HTMLElement, hint?: string) =>
    h('div.ms-field', {}, h('label', {}, label), control, hint ? h('div.hint', {}, hint) : null);

  function pickTool(id: Tool): void {
    tool = id;
    if (id !== 'move') terrainMode = true;
    placePoint = null;
    placeBeat = null;
    placeOptional = false;
    scoutPlacingId = null; spotPlacing = null;
    beatPicker = null;
    addMenuOpen = false;
    if (id !== 'move') road = null;
    if (id === 'erase') { selected = null; }
    renderBar();
    renderSide();
    updateChrome();
    paintNow();
  }

  function setPlaceMode(mode: PointMode): void {
    placePoint = placePoint === mode ? null : mode;
    placeBeat = null;
    placeOptional = false;
    scoutPlacingId = null; spotPlacing = null;
    beatPicker = null;
    addMenuOpen = false;
    if (placePoint) {
      tool = 'move'; road = null; selected = null;
      selectedPlace = null; missionPanel = null; rightTab = 'inspector'; surveyOn = false;
    }
    renderBar();
    renderSide();
    updateChrome();
    paintNow();
  }

  /** Layout Creator fillings: these only paint the map terrain, never mission beats. */
  function fillSection(a: Area | undefined): HTMLElement {
    const active = a ? a.fill : kind;
    return layoutSection(a ? 'Fill this area with' : 'Draw with',
      h('div.layout-fills', {}, ...FILLS.map((f) => {
        const on = active === f.id;
        const btn = h('button.layout-fill', {
          title: f.label,
          onclick: () => {
            if (a && a.fill !== f.id) {
              remember(); refill(a, f.id); changed();
            } else {
              kind = f.id;
              if (tool === 'move' || tool === 'erase') pickTool('draw');
              else { renderSide(); renderBar(); paintNow(); }
            }
          },
        }, fillPicture(f.id, look), h('span', {}, f.label));
        btn.classList.toggle('active', on);
        return btn;
      })),
      h('p.hint', {}, a
        ? 'Pick a picture to change what fills this terrain area.'
        : 'These fill the map terrain. Turn Terrain off to go back to placing objectives.'));
  }

  /** What a mission is made of: pick one, then click the map. The terrain tools are not in the way. */
  function missionPalette(): HTMLElement {
    const start = state.places.find((q) => q.kind === 'start');
    const exit = state.places.find((q) => q.kind === 'exit');
    const opt = h('input', { type: 'checkbox', checked: paletteOptional }) as HTMLInputElement;
    opt.onchange = () => { paletteOptional = opt.checked; if (placeBeat) placeOptional = paletteOptional; renderSide(); };
    const COMMON_BEATS: BeatKind[] = ['capture', 'clear', 'holdout', 'escort'];
    const COMMON_ENEMIES = ['patrol', 'squad', 'horde'];
    const hiddenBeat = !!placeBeat && !COMMON_BEATS.includes(placeBeat);
    const hiddenEnemy = !!enemyPreset && !COMMON_ENEMIES.includes(enemyPreset.id);
    const enemyTile = (pr: EnemyPreset): HTMLElement => {
      const look = ENEMY_LOOK[pr.id] ?? { icon: '☠', color: '#b0b0b0' };
      const on = placePoint === 'enemy' && enemyPreset?.id === pr.id;
      const el = h(btn('button.ms-tile', on), {
        title: `${pr.hint}: ${pr.units.map((u) => `${u.count}× ${unitLabel(u.unit)}`).join(', ')}. Pick it, then click the map.`,
        onclick: () => {
          const same = placePoint === 'enemy' && enemyPreset?.id === pr.id;
          enemyPreset = same ? null : pr;
          if (same || placePoint !== 'enemy') setPlaceMode('enemy'); else { renderSide(); renderHint(); paintNow(); }
        },
      }, h('span.ms-beat-icon.big', { style: { '--tone': look.color } as never }, gameIcon(pr.id)), h('span', {}, pr.label));
      return el;
    };
    const common = ENEMY_PRESETS.filter((p) => COMMON_ENEMIES.includes(p.id));
    const rest = ENEMY_PRESETS.filter((p) => !COMMON_ENEMIES.includes(p.id));
    const showMoreObj = moreObjectives || hiddenBeat, showMoreEnemy = moreEnemies || hiddenEnemy;
    const toggle = (label: string, open: boolean, flip: () => void) =>
      h('button.ms-morebtn', { onclick: () => { flip(); renderSide(); } }, `${open ? '▾' : '▸'} ${label}`);
    return h('div.layout-section.ms-pal', {},
      h('b', {}, hand('objectives', 'Objectives')),
      h('p.hint', {}, placeBeat ? 'Now click the map.' : 'Pick one, then click the map.'),
      h('div.ms-tiles', {}, ...beatChoiceButtons(undefined, paletteOptional, COMMON_BEATS)),
      toggle('More objectives', showMoreObj, () => { moreObjectives = !showMoreObj; }),
      showMoreObj ? h('div.ms-tiles', {}, ...beatChoiceButtons(undefined, paletteOptional, BEAT_ORDER.filter((id) => !COMMON_BEATS.includes(id)))) : null,
      h('label.check.ms-optional', { title: 'A bonus: it does not block the main route' }, opt, ' Make it an optional side objective'),
      h('b.ms-sechead', {}, hand('enemies', 'Enemies')),
      h('p.hint', {}, placePoint === 'enemy' ? 'Now click the map.' : 'Pick a group, then click the map.'),
      h('div.ms-tiles.three', {}, ...common.map(enemyTile)),
      toggle('More enemies', showMoreEnemy, () => { moreEnemies = !showMoreEnemy; }),
      showMoreEnemy ? h('div.ms-tiles.three', {}, ...rest.map(enemyTile),
        button('Custom', 'An empty group: choose its units yourself', () => { enemyPreset = null; setPlaceMode('enemy'); }, placePoint === 'enemy' && !enemyPreset)) : null,
      h('b.ms-sechead', {}, hand('route', 'Route')),
      h('div.ms-palette-row', {},
        start ? null : button('＋ Start', 'Where the player begins', () => setPlaceMode('start'), placePoint === 'start'),
        button(exit ? '⚑ Move Extraction' : '＋ Extraction', 'Where the player finishes (not needed if a branch ends the mission)', () => setPlaceMode('exit'), placePoint === 'exit')));
  }

  function selectMissionPlace(id: string | null): void {
    selectedPlace = id;
    selected = null; road = null; placePoint = null; placeBeat = null;
    scoutPlacingId = null; spotPlacing = null;
    addMenuOpen = false; beatPicker = null;
    if (id) { missionPanel = null; rightTab = 'inspector'; surveyOn = false; }
    else if (!missionPanel) rightTab = '3d';
    renderBar();
    renderSide();
    updateChrome();
    paintNow();
  }

  function beatChoiceButtons(placed?: StudioPlace, optionalPlacement = false, only?: BeatKind[]): HTMLElement[] {
    const activeBeat: BeatKind | null = placed?.kind === 'goal' ? beatInfoFor(placed).id : placeBeat;
    return BEAT_ORDER.filter((id) => !only || only.includes(id)).map((id) => {
      const b = BEAT_INFO[id];
      const on = activeBeat === id;
      return h(btn('button.ms-dock-beat', on), {
        title: `${b.label} — ${b.hint}`,
        onclick: () => {
          if (placed?.kind === 'goal') {
            applyPresetToPlace(state, placed, id);
            placed.radius = PLACED_RADIUS[id];
            placed.message = ''; placed.dialogue = {};
            fillDialogue(state, placed);
            placeBeat = null;
            scoutPlacingId = null; spotPlacing = null;
            renderBar(); renderSide(); updateChrome(); paintNow();
          } else {
            placeBeat = placeBeat === id && !placeOptional ? null : id;
            placeOptional = optionalPlacement;
            placePoint = null;
            scoutPlacingId = null; spotPlacing = null;
            beatPicker = null;
            addMenuOpen = false;
            selected = null; selectedPlace = null; missionPanel = null; surveyOn = false;
            rightTab = 'inspector';
            tool = 'move';
            renderBar(); renderSide(); updateChrome(); paintNow();
          }
        },
      }, beatMark(b), h('span', {}, b.label));
    });
  }

  function storyPanel(p: StudioPlace): HTMLElement {
    const speaker = h('input', { value: p.speaker ?? 'Commander', placeholder: 'Commander' }) as HTMLInputElement;
    speaker.addEventListener('input', () => { p.speaker = speaker.value; });
    const slotField = (slot: DialogueSlot, label: string, placeholder: string) => {
      const ta = h('textarea', { rows: 2, placeholder }) as HTMLTextAreaElement;
      ta.value = slot === 'start' ? (p.message ?? '') : (p.dialogue?.[slot] ?? '');
      ta.addEventListener('input', () => {
        if (slot === 'start') p.message = ta.value;
        else { p.dialogue ??= {}; p.dialogue[slot] = ta.value; }
      });
      return field(label, ta);
    };
    const lineCount = [p.message, p.dialogue?.approach, p.dialogue?.start, p.dialogue?.escalate, p.dialogue?.success, p.dialogue?.failure]
      .filter((s) => !!s?.trim()).length;
    return h('details.ms-settings.ms-radio', {},
      h('summary', {}, `Radio lines${lineCount ? ` · ${lineCount}` : ''}${p.speaker ? ` · ${p.speaker}` : ''}`),
      h('div.ms-radio-body', {},
        field('Speaker', speaker),
        slotField('approach', 'On approach', 'Radio line before the player reaches the objective'),
        slotField('success', 'On success', 'Line when the objective is completed'),
        h('details.ms-radio-more', {},
          h('summary', {}, 'More lines'),
          slotField('start', 'On start', 'Message when the objective begins'),
          slotField('escalate', 'On escalation', 'Reinforcements, timer or twist line'),
          slotField('failure', 'On failure', 'Line if the player fails or pulls back')),
        h('div.layout-row', {},
          button('Reroll lines', 'Regenerate dialogue lines', () => {
            p.message = ''; p.dialogue = {};
            fillDialogue(state, p, Math.floor(Math.random() * 5) + 1);
            renderSide(); paintNow();
          }),
          p.kind === 'goal' ? button('Reroll objective', 'Reroll name, guards and dialogue', () => { rerollBeat(state, p); renderSide(); paintNow(); }) : null)));
  }

  function applyGoalOrder(fromId: string, toId: string, after = false): boolean {
    if (fromId === toId) return false;
    const main = state.places.filter((p) => p.kind === 'goal' && !p.optional);
    const from = main.findIndex((p) => p.id === fromId);
    const targetIndex = main.findIndex((p) => p.id === toId);
    if (from < 0 || targetIndex < 0) return false;
    const target = main[targetIndex];
    const [moved] = main.splice(from, 1);
    let at = main.indexOf(target);
    if (after) at += 1;
    if (at === from) return false;
    main.splice(at, 0, moved);
    const start = state.places.find((p) => p.kind === 'start');
    const exit = state.places.find((p) => p.kind === 'exit');
    const goals = state.places.filter((p) => p.kind === 'goal' && p.optional);
    const others = state.places.filter((p) => p.kind === 'enemy');
    const mine = state.places.filter((p) => p.kind === 'ally');
    state.places = [start, ...main, ...goals, exit, ...others, ...mine].filter((p): p is StudioPlace => !!p);
    return true;
  }

  /** Reorder the sequence while animating every card from its old position to its new one. */
  function animateSequenceChange(mutate: () => void): void {
    const before = new Map<string, DOMRect>();
    for (const el of dock.querySelectorAll<HTMLElement>('.ms-seq-card[data-place-id]')) {
      before.set(el.dataset.placeId!, el.getBoundingClientRect());
    }
    mutate();
    renderDock();
    for (const el of dock.querySelectorAll<HTMLElement>('.ms-seq-card[data-place-id]')) {
      const old = before.get(el.dataset.placeId!);
      if (!old) continue;
      const now = el.getBoundingClientRect();
      const dx = old.left - now.left, dy = old.top - now.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        el.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
          { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
        );
      }
    }
  }

  function beginPlaceSort(e: PointerEvent, place: StudioPlace, card: HTMLElement): void {
    if (e.button !== 0) return;
    const rect = card.getBoundingClientRect();
    const stateSort: {
      id: string; card: HTMLElement; startX: number; startY: number; offsetX: number; offsetY: number;
      width: number; height: number; active: boolean; lastTarget: string | null; float?: HTMLElement;
    } = {
      id: place.id, card,
      startX: e.clientX, startY: e.clientY,
      offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top,
      width: rect.width, height: rect.height,
      active: false,
      lastTarget: null,
    };

    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - stateSort.startX, dy = ev.clientY - stateSort.startY;
      if (!stateSort.active) {
        if (Math.hypot(dx, dy) < 5) return;
        stateSort.active = true;
        dragSequenceId = stateSort.id;
        document.body.classList.add('ms-sorting');
        card.classList.add('dragging');
        const clone = card.cloneNode(true) as HTMLElement;
        clone.classList.remove('selected', 'dragging');
        clone.classList.add('ms-seq-float');
        clone.style.width = stateSort.width + 'px';
        clone.style.height = stateSort.height + 'px';
        clone.style.left = rect.left + 'px';
        clone.style.top = rect.top + 'px';
        document.body.append(clone);
        stateSort.float = clone;
      }
      ev.preventDefault();
      if (stateSort.float) stateSort.float.style.transform = `translate(${dx}px, ${dy}px) rotate(1.2deg)`;
      // (Snap to the neighbouring main objective once the pointer reaches its card; no long drag needed.)
      const others = [...dock.querySelectorAll<HTMLElement>('.ms-seq-card.goal[data-place-id]')].filter((el) => el.dataset.placeId !== stateSort.id);
      let hit: HTMLElement | null = null, best = Infinity;
      for (const el of others) {
        const r = el.getBoundingClientRect();
        const padX = 24, padY = 14;
        if (ev.clientX < r.left - padX || ev.clientX > r.right + padX || ev.clientY < r.top - padY || ev.clientY > r.bottom + padY) continue;
        const d = Math.abs(ev.clientX - (r.left + r.width / 2));
        if (d < best) { best = d; hit = el; }
      }
      if (!hit) { stateSort.lastTarget = null; return; }
      const targetId = hit.dataset.placeId!;
      if (targetId === stateSort.lastTarget) return;
      const mainIds = state.places.filter((p) => p.kind === 'goal' && !p.optional).map((p) => p.id);
      const from = mainIds.indexOf(stateSort.id), to = mainIds.indexOf(targetId);
      if (from < 0 || to < 0) return;
      stateSort.lastTarget = targetId;
      const after = from < to;
      animateSequenceChange(() => { applyGoalOrder(stateSort.id, targetId, after); });
      updateChrome();
      paintNow();
    };

    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', onBlur);
      const wasActive = stateSort.active;
      stateSort.float?.remove();
      document.body.classList.remove('ms-sorting');
      dragSequenceId = null;
      if (wasActive) {
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 60);
        renderSide(); updateChrome(); paintNow();
      }
    };
    const onBlur = () => finish();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', onBlur);
  }

  function sequenceCard(p: StudioPlace, role: 'start' | 'exit' | 'goal' | 'optional' | 'enemy', number?: string): HTMLElement {
    const b = p.kind === 'goal' ? beatInfoFor(p) : null;
    const badge = role === 'start' ? 'START' : role === 'exit' ? 'EXIT' : role === 'enemy' ? 'GUARDS' : role === 'optional' ? 'OPT' : number ?? '';
    const more = [p.exits?.length ? `${p.exits.length} branch${p.exits.length > 1 ? 'es' : ''}` : '', p.extras?.length ? `${p.extras.length} extra` : '', p.actions?.length ? `${p.actions.length} input${p.actions.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
    const sub = (role === 'start' ? loadoutSummary(state)
      : role === 'exit' ? 'Mission complete'
      : role === 'enemy' ? `${effectiveGuards(state, p)} hostile guards`
      : beatCardLine(state, p)) + (more && role !== 'start' ? ` · ${more}` : '');
    const classes = `button.ms-seq-card.${role}${selectedPlace === p.id ? '.selected' : ''}${dragSequenceId === p.id ? '.dragging' : ''}`;
    const reorderable = role === 'goal';
    return h(classes as 'button', {
      title: reorderable ? `${objectiveText(state, p)} — drag to reorder` : p.kind === 'goal' ? objectiveText(state, p) : p.name,
      'data-place-id': p.id,
      onclick: () => { if (!suppressClick) selectMissionPlace(p.id); },
      onpointerdown: reorderable ? (e: PointerEvent) => beginPlaceSort(e, p, e.currentTarget as HTMLElement) : undefined,
    },
      h('span.ms-seq-badge', {}, badge),
      h('span.ms-seq-text', {}, h('b', {}, p.name || (role === 'start' ? 'Start' : role === 'exit' ? 'Extraction' : b?.label ?? 'Place')), h('span', {}, sub)));
  }

  function renderDock(): void {
    const seq: (HTMLElement | null)[] = [];
    const start = state.places.find((p) => p.kind === 'start');
    const exit = state.places.find((p) => p.kind === 'exit');
    seq.push(start ? sequenceCard(start, 'start') : h('button.ms-seq-card.missing.start', {
      title: 'Place the player Start', onclick: () => setPlaceMode('start'),
    }, h('span.ms-seq-badge', {}, 'START'), h('span.ms-seq-text', {}, h('b', {}, '+ Place Start'), h('span', {}, 'Player spawn'))));
    const mains = state.places.filter((p) => p.kind === 'goal' && !p.optional);
    const opts = state.places.filter((p) => p.kind === 'goal' && p.optional);
    const placeGoal = (p: StudioPlace, num?: string) => {
      seq.push(h('span.ms-seq-arrow', {}, '→'));
      seq.push(sequenceCard(p, p.optional ? 'optional' : 'goal', num));
    };
    mains.forEach((g, i) => {
      placeGoal(g, String(i + 1).padStart(2, '0'));
      for (const o of opts.filter((q) => q.parent === g.id)) placeGoal(o);
    });
    for (const o of opts.filter((q) => !mains.some((g) => g.id === q.parent))) placeGoal(o);
    seq.push(h('span.ms-seq-arrow', {}, '→'));
    seq.push(exit ? sequenceCard(exit, 'exit') : h('button.ms-seq-card.missing.exit', {
      title: 'Place the Extraction point', onclick: () => setPlaceMode('exit'),
    }, h('span.ms-seq-badge', {}, 'EXIT'), h('span.ms-seq-text', {}, h('b', {}, '+ Place Extraction'), h('span', {}, 'Mission complete'))));
    const enemies = state.places.filter((p) => p.kind === 'enemy');
    if (enemies.length) {
      seq.push(h('span.ms-seq-sep', {}, 'Guards'));
      for (const e of enemies) seq.push(sequenceCard(e, 'enemy'));
    }

    // Stages that were made in the flowchart: they are part of the mission, though not a place on the sheet.
    const own = state.flow?.added ?? [];
    if (own.length) {
      seq.push(h('span.ms-seq-sep', {}, 'Flow'));
      for (const st of own) seq.push(h('button.ms-seq-card', { title: 'A stage made in the flowchart: open it there', onclick: () => openFlow() },
        h('span.ms-seq-badge', {}, '🔀'), h('span.ms-seq-text', {}, h('b', {}, st.title || 'Stage'), h('span', {}, `${st.transitions.length} way${st.transitions.length === 1 ? '' : 's'} on`))));
    }

    const addItem = (label: string, run: () => void) => h('button.ms-add-item', {
      onclick: () => { addMenuOpen = false; run(); },
    }, label);
    seq.push(h('div.ms-add-wrap', {},
      h('button.ms-add-btn', {
        title: 'Add a mission objective or marker',
        onclick: (e: Event) => { e.stopPropagation(); addMenuOpen = !addMenuOpen; beatPicker = null; renderDock(); },
      }, '+ Add ▾'),
      addMenuOpen ? h('div.ms-add-menu', {},
        addItem('Objective', () => { beatPicker = { optional: false }; renderDock(); }),
        addItem('Optional objective', () => { beatPicker = { optional: true }; renderDock(); }),
        addItem('Start', () => setPlaceMode('start')),
        addItem('Extraction', () => setPlaceMode('exit')),
        addItem('Enemy group', () => setPlaceMode('enemy')),
      ) : null));

    let popover: HTMLElement | null = null;
    if (beatPicker) {
      popover = h('div.ms-dock-popover.ms-beat-picker', {},
        layoutSection(beatPicker.optional ? 'Place optional objective' : 'Place objective',
          h('p.hint', {}, 'Pick an objective type, then click the map.'),
          h('div.ms-dock-beats', {}, ...beatChoiceButtons(undefined, beatPicker.optional))),
        h('button.ms-dock-popclose', { title: 'Close', onclick: () => { beatPicker = null; renderDock(); } }, '✕'));
    }
    // (Placed against the window: the strip scrolls and would cut a menu off, and the map would cover it.)
    const raise = (el: HTMLElement | null, anchor: Element | null, right = false) => {
      if (!el || !anchor) return;
      const r = anchor.getBoundingClientRect();
      Object.assign(el.style, { position: 'fixed', zIndex: '1000', bottom: `${window.innerHeight - r.top + 6}px`, top: 'auto', left: right ? 'auto' : `${Math.max(8, r.left)}px`, right: right ? `${Math.max(8, window.innerWidth - r.right)}px` : 'auto' });
    };
    const oldPop = dock.querySelector('.ms-dock-popover');
    if (oldPop) oldPop.remove();
    if (popover) dock.append(popover);
    dock.querySelector('.ms-dock-tools')?.remove();
    if (!dock.querySelector('.ms-sequence')) dock.append(h('div.ms-dock-row.ms-sequence'));
    const seqRow = dock.querySelector('.ms-dock-row.ms-sequence')!;
    seqRow.replaceChildren(...seq.filter((x): x is HTMLElement => !!x));
    raise(seqRow.querySelector<HTMLElement>('.ms-add-menu'), seqRow.querySelector('.ms-add-btn'));
    raise(popover, seqRow.querySelector('.ms-add-btn'));
  }

  function unitSelect(value: string, onChange: (value: string) => void, title = 'Actual Lambda Wars unit'): HTMLSelectElement {
    const sel = h('select', { title }) as HTMLSelectElement;
    for (const group of START_UNIT_GROUPS) {
      const og = h('optgroup', { label: group.label });
      for (const u of group.units) og.append(h('option', { value: u.id }, u.label));
      sel.append(og);
    }
    sel.value = value;
    if (sel.value !== value) {
      sel.append(h('option', { value }, value));
      sel.value = value;
    }
    sel.onchange = () => onChange(sel.value);
    return sel;
  }

  const NEXT_UNIT_PREFERRED = ['rebel', 'unit_rebel_scout', 'unit_jeep', 'unit_rebel_engineer'];
  function enemyPreferredUnits(): string[] {
    if (state.enemy === 'zombies') return ['zombie', 'fastzombie', 'unit_poisonzombie', 'unit_headcrab'];
    if (state.enemy === 'mixed') return ['combine', 'zombie', 'metropolice', 'fastzombie'];
    return ['combine', 'metropolice', 'unit_combine_ar2', 'unit_manhack', 'unit_hunter'];
  }
  function nextRosterUnit(units: LoadoutUnit[], preferred: string[] = NEXT_UNIT_PREFERRED): string {
    for (const id of preferred) if (!units.some((u) => u.unit === id)) return id;
    for (const g of START_UNIT_GROUPS) for (const u of g.units) if (!units.some((x) => x.unit === u.id)) return u.id;
    return preferred[0] ?? 'rebel';
  }

  /** Roster editor shared by Start's starting units and objective forces/waves. */
  function unitLabel(id: string): string {
    for (const g of START_UNIT_GROUPS) for (const u of g.units) if (u.id === id) return u.label;
    return id;
  }
  /** A number you type (RTS armies are big): clamped to its range, with a little text before and after. */
  function numField(value: number, min: number, max: number, set: (v: number) => void, pre = '', post = '', title = ''): HTMLElement {
    const input = h('input.ms-num', { type: 'number', min: String(min), max: String(max), value: String(value) }) as HTMLInputElement;
    const commit = () => {
      const n = Math.max(min, Math.min(max, Math.round(Number(input.value) || min)));
      if (String(n) !== input.value) input.value = String(n);
      set(n);
    };
    input.addEventListener('change', commit);
    input.addEventListener('input', () => { if (input.value !== '' && Number(input.value) >= min) commit(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); e.stopPropagation(); });
    return h('span.ms-numwrap', { title }, pre ? h('span', {}, pre) : null, input, post ? h('span', {}, post) : null);
  }
  /** The unit's name as a button: click it to swap the unit (the one dropdown, shown only when asked for). */
  function unitChipName(entry: LoadoutUnit, changed: () => void, redraw: () => void): HTMLElement {
    const name = h('button.ms-chip-name', { title: 'Click to change the unit' }, unitLabel(entry.unit)) as HTMLButtonElement;
    name.onclick = () => {
      const sel = unitSelect(entry.unit, (v) => { entry.unit = v; changed(); redraw(); });
      sel.onblur = redraw;
      name.replaceWith(sel);
      sel.focus();
    };
    return name;
  }
  const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  function rosterEditor(units: LoadoutUnit[], changed: () => void, emptyText = 'No units.', preferred: string[] = NEXT_UNIT_PREFERRED): { list: HTMLElement; addRow: HTMLElement } {
    const list = h('div.ms-chips');
    const draw = () => {
      list.replaceChildren(...units.map((entry, idx) => h('div.ms-chip', {},
        unitChipName(entry, changed, draw),
        numField(entry.count, 1, 999, (v) => { entry.count = v; changed(); }, '×', '', 'How many'),
        h('button.ms-x', { title: 'Remove this unit', onclick: () => { units.splice(idx, 1); draw(); changed(); } }, '✕'))));
      if (!units.length) list.append(h('p.hint', {}, emptyText));
    };
    draw();
    // One click adds a unit, or one more of it: the likely units are buttons, anything else is under "More".
    const quick = preferred.slice(0, 4).map((id) => button(`＋ ${unitLabel(id)}`, 'Add one', () => {
      const have = units.find((u) => u.unit === id);
      if (have) have.count = Math.min(999, have.count + 1); else units.push({ unit: id, count: 1 });
      draw();
      changed();
    }));
    const more = button('More…', 'Add another real game unit', () => {
      units.push({ unit: nextRosterUnit(units, preferred), count: 1 });
      draw();
      changed();
    });
    return { list, addRow: h('div.ms-quickadd', {}, ...quick, more) };
  }

  /**
   * Attack waves as cards in the order they arrive: unit, size and arrival time are buttons, and the two spots that
   * matter (where the waves come from, what they march to) are placed on the map and can be dragged there.
   */
  function waveBuilder(place: StudioPlace): HTMLElement {
    const waves = ensureWaveRoster(state, place);
    const box = h('div.ms-field.ms-wavebuilder');
    const changed = () => syncPlaceSummary(place);
    // The clock starts when this objective does; each wave waits its own time. The bar shows them along the hold.
    const tl = h('div.ms-timeline');
    const drawTimeline = () => {
      const total = Math.max(place.hold ?? 180, ...waves.map((w) => (w.delay ?? 0) + 30));
      tl.replaceChildren(h('div.ms-tl-bar'),
        ...waves.map((w, i) => h('span.ms-tl-pip', { style: { left: `${Math.min(96, ((w.delay ?? 0) / total) * 100)}%` }, title: `Wave ${i + 1} arrives ${fmtTime(w.delay ?? 0)} after this objective starts` }, String(i + 1))),
        h('span.ms-tl-end', {}, `${fmtTime(total)}`));
    };
    const draw = () => {
      drawTimeline();
      const cards: HTMLElement[] = waves.map((w, i) => h('div.ms-wave', {},
        h('div.ms-wave-head', {}, h('b', {}, `Wave ${i + 1}`),
          h('button.ms-x', { title: 'Remove this wave', onclick: () => { waves.splice(i, 1); draw(); changed(); } }, '✕')),
        unitChipName(w, changed, draw),
        h('div.ms-wave-row', {}, h('span', {}, 'size'), numField(w.count, 1, 999, (v) => { w.count = v; changed(); }, '×')),
        h('div.ms-wave-row', {}, h('span', {}, 'wait'), numField(w.delay ?? 0, 0, 3600, (v) => { w.delay = v; changed(); drawTimeline(); }, '', 'sec', 'Seconds after this objective starts. 0 comes in at once.'))));
      cards.push(h('button.ms-wave.add', { title: 'Add another wave', onclick: () => {
        const last = waves[waves.length - 1];
        waves.push({ unit: last?.unit ?? enemyPreferredUnits()[0], count: last?.count ?? 3, delay: (last?.delay ?? 0) + 30 });
        draw(); changed();
      } }, '＋ Wave'));
      const spawning = spotPlacing?.id === place.id && spotPlacing.what === 'spawn';
      const defending = spotPlacing?.id === place.id && spotPlacing.what === 'defend';
      const n = place.defendPoints?.length ?? 0;
      const placeSpot = (what: 'spawn' | 'defend', on: boolean) => {
        spotPlacing = on ? null : { id: place.id, what };
        scoutPlacingId = null; placeBeat = null; placePoint = null; selected = null; rightTab = 'inspector';
        renderBar(); renderSide(); updateChrome(); paintNow();
      };
      box.replaceChildren(
        h('label', {}, 'Attack waves'),
        h('div.hint', {}, 'They start when this objective does, then each waits its own time.'),
        h('div.ms-waves', {}, ...cards),
        tl,
        h('div.ms-spots', {},
          h('div.ms-spot-row', {}, h('span', {}, '➤ Come from'),
            button(spawning ? 'Click the map…' : place.waveFrom ? 'Move' : 'Place on map', 'Pick where the waves appear', () => placeSpot('spawn', spawning), spawning),
            place.waveFrom ? button('Reset', 'Back to the west side of the objective', () => { place.waveFrom = undefined; renderSide(); paintNow(); }) : h('span.hint', {}, 'default: west')),
          h('div.ms-spot-row', {}, h('span', {}, '🛡 Defend'),
            button(defending ? 'Done' : n ? '＋ Another' : 'Place on map', 'Add a point the waves march to', () => placeSpot('defend', defending), defending),
            n ? button('Clear', 'Waves attack the objective again', () => { place.defendPoints = undefined; renderSide(); paintNow(); }) : h('span.hint', {}, 'the objective itself'))),
        h('div.hint', {}, 'Drag the points on the map. Right-click one to remove it. Difficulty scales the sizes when applied.'));
    };
    draw();
    return box;
  }

  function refreshStartSummary(): void {
    const sub = dock.querySelector<HTMLElement>('.ms-seq-card.start .ms-seq-text span');
    if (sub) sub.textContent = loadoutSummary(state);
    const line = inspectorPane.querySelector<HTMLElement>('.ms-loadout-summary');
    if (line) line.textContent = loadoutSummary(state);
    updateChrome();
    paintNow();
  }

  /** Start card Inspector: actual Lambda Wars units with editable counts. */
  function startInspector(place: StudioPlace): HTMLElement {
    const l = state.loadout ?? (state.loadout = defaultLoadout());
    if (!Array.isArray(l.units)) l.units = defaultLoadout().units;
    const name = h('input', { value: place.name, placeholder: 'Start' }) as HTMLInputElement;
    name.addEventListener('input', () => {
      place.name = name.value;
      const b = dock.querySelector<HTMLElement>(`.ms-seq-card[data-place-id="${place.id}"] b`);
      if (b) b.textContent = place.name || 'Start';
      paintNow();
    });
    const roster = rosterEditor(l.units, refreshStartSummary, 'No starting units. Add one below.');
    const resourcesVal = h('b', { style: { minWidth: '30px', textAlign: 'right' } }, String(l.resources));
    const resources = h('input', { type: 'range', min: '0', max: '500', step: '25', value: String(l.resources), oninput: (e: Event) => {
      l.resources = Number((e.target as HTMLInputElement).value);
      resourcesVal.textContent = String(l.resources);
      refreshStartSummary();
    } }) as HTMLInputElement;
    const flex = flexParts(place);
    return h('div.ms-inspector-content', {},
      layoutSection('Starting force',
        field('Name', name),
        h('div.ms-field', {}, h('label', {}, 'Starting units'), roster.list, roster.addRow),
        field('Starting scrap', h('div.ms-row', {}, resources, resourcesVal)),
        h('div.hint', {}, 'These exact game units are spawned at Start when the mission is applied. Scrap is recorded with the mission.')),
      ...flex.rest);
  }


  /** A place's free-form sections: what happens there goes first, the rest folds below. */
  function flexParts(place: StudioPlace): { top: HTMLElement[]; rest: HTMLElement[] } {
    const all = flexSections(place, {
      state, places: () => state.places,
      changed: (redraw) => { syncPlaceSummary(place); renderDock(); if (redraw) renderRightPanel(); },
      select: (id) => selectMissionPlace(id),
    });
    return { top: all.filter((e) => e.classList.contains('ms-flowline')), rest: all.filter((e) => !e.classList.contains('ms-flowline')) };
  }

  function syncPlaceSummary(place: StudioPlace): void {
    if (place.enemyUnits) place.guards = place.enemyUnits.reduce((n, u) => n + u.count, 0);
    const sub = dock.querySelector<HTMLElement>(`.ms-seq-card[data-place-id="${place.id}"] .ms-seq-text span`);
    if (sub) sub.textContent = beatCardLine(state, place);
    updateChrome();
    paintNow();
  }

  /** The game's own icons for each kind of group (the zombie ones borrow the headcrab launch icons: the game has no zombie portraits). */
  const ENEMY_ICON: Record<string, string> = {
    patrol: 'vgui/combine/units/unit_metropolice_smg', squad: 'vgui/combine/units/unit_combine', elite: 'vgui/combine/units/unit_combine_elite',
    armour: 'vgui/combine/units/unit_hunter', strider: 'vgui/combine/units/unit_strider',
    horde: 'vgui/combine/abilities/combine_launch_headcrab', poison: 'vgui/combine/abilities/combine_launch_poison_headcrab',
    antlions: 'vgui/antlions/units/unit_ant_antlion', guards: 'vgui/units/unit_antlionguard',
  };
  const ENEMY_LOOK: Record<string, { icon: string; color: string }> = {
    patrol: { icon: 'P', color: '#7f9bc0' }, squad: { icon: 'S', color: '#6f8fb8' }, elite: { icon: 'E', color: '#5b7aa6' },
    armour: { icon: 'H', color: '#8a8fa3' }, strider: { icon: 'T', color: '#8a8fa3' },
    horde: { icon: 'Z', color: '#8fb05a' }, poison: { icon: 'X', color: '#a3bf4a' },
    antlions: { icon: 'A', color: '#c9953f' }, guards: { icon: 'G', color: '#c9953f' },
  };
  /** The objective's hand-scribbled field mark (a crude pen-and-crayon sketch); other kinds keep a plain glyph. */
  function beatMark(b: { id: string; icon: string; color: string }): HTMLElement {
    const known = ['clear', 'capture', 'holdout', 'escort', 'scout', 'retrieve', 'sabotage', 'escape'].includes(b.id);
    return known
      ? h('span.ms-beat-icon.mark', {}, h('img', { src: `/ui/resistance/i-${b.id}.png`, alt: '', draggable: false }))
      : h('span.ms-beat-icon', { style: { background: b.color } }, b.icon);
  }
  /** A hand-lettered heading (a marker-pen image; the real word stays as the alt text). */
  function hand(_word: string, alt: string): HTMLElement {
    return h('span.ms-heading', {}, alt);
  }
  /** The group's icon from the game's own files (the letter shows until it has loaded, or if the game lacks it). */
  function gameIcon(id: string): HTMLElement {
    const el = h('span.ms-gicon', {}, ENEMY_LOOK[id]?.icon ?? '?');
    const tex = ENEMY_ICON[id];
    if (tex) void textureThumbnail(tex, 128).then((url) => { if (url) el.replaceChildren(h('img', { src: url, alt: '' })); });
    return el;
  }
  /** One-click fills for a force: Patrol, Combine squad, Zombie horde… (the roster below stays editable). */
  function enemyPresetRow(place: StudioPlace, label: string): HTMLElement {
    return h('div.ms-field', {}, h('label', {}, label),
      h('div.ms-enemy-presets', {}, ...ENEMY_PRESETS.map((pr) => h('button.ms-minitile', {
        title: `${pr.hint}: ${pr.units.map((u) => `${u.count}× ${unitLabel(u.unit)}`).join(', ')}`,
        onclick: () => {
          place.enemyUnits = presetRoster(pr);
          place.guards = place.enemyUnits.reduce((n, u) => n + u.count, 0);
          if (place.kind === 'enemy') place.name = pr.label;
          syncPlaceSummary(place); renderBar(); renderSide(); paintNow();
        },
      }, h('span.ms-beat-icon.mini', { style: { '--tone': ENEMY_LOOK[pr.id]?.color ?? '#999' } as never }, gameIcon(pr.id)), h('span', {}, pr.label)))));
  }

  function objectiveInspector(place: StudioPlace): HTMLElement {
    if (place.kind === 'start') return startInspector(place);
    const b = place.kind === 'goal' ? beatInfoFor(place) : null;
    const heading = place.kind === 'exit' ? 'Extraction'
      : place.kind === 'enemy' ? 'Enemy group'
      : place.kind === 'ally' ? 'Your units'
      : `${place.optional ? 'Optional objective' : 'Objective'} · ${b?.label ?? ''}`;
    const name = h('input', { value: place.name, placeholder: 'Objective name' }) as HTMLInputElement;
    name.addEventListener('input', () => {
      place.name = name.value;
      const el = dock.querySelector<HTMLElement>(`.ms-seq-card[data-place-id="${place.id}"] b`);
      if (el) el.textContent = place.name || 'Objective';
      paintNow();
    });
    const objRows: (HTMLElement | null)[] = [field('Name', name)];
    const reqRows: (HTMLElement | null)[] = [];
    let advanced: HTMLElement | null = null;

    if (place.kind === 'goal' && b) {
      const curPreset = presetOf(b.id, place.preset);
      const pickingType = typePickerFor === place.id;
      const badge = h('button.ms-type-badge', { title: 'Change what kind of objective this is', onclick: () => {
        typePickerFor = pickingType ? null : place.id; renderSide();
      } }, beatMark(b), h('b', {}, b.label), h('span.ms-type-change', {}, pickingType ? 'Close' : 'Change'));
      const presetBtns = (b.presets.length > 1 || b.presets[0].label !== b.label) ? b.presets.map((pr) => button(pr.label, pr.playerDoes, () => {
          applyPresetToPlace(state, place, b.id, pr.id);
          place.radius = Math.max(140, Math.min(320, Math.round((pr.radius ?? b.radius) * 0.5)));
          scoutPlacingId = null; spotPlacing = null;
          renderBar(); renderSide(); updateChrome(); paintNow();
        }, curPreset.id === pr.id)) : [];
      objRows.push(h('div.ms-typerow', {}, badge, presetBtns.length ? h('div.ms-presets', {}, ...presetBtns) : null));
      if (pickingType) {
        objRows.push(h('div.ms-inspector-beats', {}, ...beatChoiceButtons(place).map((el) => {
          const pick = el.onclick;
          el.onclick = (ev) => { typePickerFor = null; pick?.call(el, ev); };
          return el;
        })));
      }

      // Real-unit enemy force roster, shared with Start's roster builder.
      const enemyUnits = ensureEnemyRoster(state, place);
      const enemyRoster = rosterEditor(enemyUnits, () => syncPlaceSummary(place), 'No defenders. The objective completes on reaching the area.', enemyPreferredUnits());
      reqRows.push(h('div.ms-field', {}, h('label', {}, 'Defenders'), enemyRoster.list, enemyRoster.addRow));
      if (!(place.enemyUnits ?? []).some((u) => u.count > 0)) reqRows.push(enemyPresetRow(place, 'Or start from a group'));
      if (b.id === 'holdout') reqRows.push(waveBuilder(place));
      if (place.goal === 'destroy') {
        const target = ensureTargetUnit(state, place);
        reqRows.push(field('Target unit', unitSelect(target, (v) => { place.targetUnit = v; paintNow(); }, 'Actual game unit to destroy')));
      }
      if (place.goal === 'protect') {
        const escort = ensureEscortUnit(place);
        reqRows.push(field('Escorted unit', unitSelect(escort, (v) => { place.escortUnit = v; paintNow(); }, 'Actual game unit to escort or protect')));
      }
      if (b.id === 'scout' || b.id === 'escort' || b.id === 'retrieve' || !!place.requiresVehicle) {
        const veh = h('input', { type: 'checkbox', checked: !!place.requiresVehicle }) as HTMLInputElement;
        veh.addEventListener('change', () => { place.requiresVehicle = veh.checked || undefined; renderSide(); updateChrome(); paintNow(); });
        reqRows.push(h('label.check', {}, veh, ' Requires the Jeep'));
      }
      if (b.id === 'scout' || curPreset.scoutPoints) {
        const goalCount = place.scoutPointGoal ?? curPreset.scoutPoints ?? place.scoutPoints?.length ?? 3;
        const countInput = numField(goalCount, 1, 8, (n) => {
          place.scoutPointGoal = n;
          scatterScoutPoints(place, n);
          syncPlaceSummary(place); paintNow();
        }, '', 'points', 'How many points to visit');
        const placing = scoutPlacingId === place.id;
        reqRows.push(field('Scout route', h('div.ms-row', {}, countInput,
          button(placing ? 'Cancel placing' : 'Place on map', 'Clear these points and click the sheet to place them', () => {
            if (placing) { scoutPlacingId = null; spotPlacing = null; }
            else {
              place.scoutPoints = [];
              place.scoutPointGoal = place.scoutPointGoal ?? goalCount;
              scoutPlacingId = place.id;
              selected = null; placeBeat = null; placePoint = null; rightTab = 'inspector';
            }
            renderBar(); renderSide(); updateChrome(); paintNow();
          }, placing),
          button('Scatter', 'Scatter the points around this objective', () => {
            place.scoutPoints = [];
            scatterScoutPoints(place, place.scoutPointGoal ?? goalCount);
            scoutPlacingId = null; spotPlacing = null;
            renderSide(); paintNow();
          })), 'Drag the numbered points on the map. Right-click one to remove it.'));
      }

      const opt = h('input', { type: 'checkbox', checked: !!place.optional }) as HTMLInputElement;
      opt.addEventListener('change', () => {
        place.optional = opt.checked;
        if (place.optional) {
          const prev = state.places.filter((q) => q.kind === 'goal' && !q.optional && q.id !== place.id).pop();
          place.parent = place.parent ?? prev?.id;
        } else place.parent = undefined;
        renderSide(); updateChrome(); paintNow();
      });
      const mains = state.places.filter((q) => q.kind === 'goal' && !q.optional && q.id !== place.id);
      const parentSel = place.optional && mains.length ? (() => {
        const sel = h('select', {}) as HTMLSelectElement;
        for (const g of mains) sel.append(h('option', { value: g.id }, `after ${g.name}`));
        sel.value = place.parent ?? mains[0]?.id ?? '';
        sel.addEventListener('change', () => { place.parent = sel.value; renderSide(); paintNow(); });
        return sel;
      })() : null;
      advanced = place.optional ? h('div.ms-card', {},
        h('div.ms-card-head', {}, h('b', {}, '◇ Side objective'), h('button.ms-x', { title: 'Make it part of the main route', onclick: () => { opt.checked = false; opt.dispatchEvent(new Event('change')); } }, '✕')),
        h('div.hint', {}, 'A bonus the player may skip. It does not block the route.'),
        h('div.layout-row', {}, parentSel)) : null;
    } else if (place.kind === 'ally') {
      const mineUnits = place.enemyUnits ?? (place.enemyUnits = []);
      const mineRoster = rosterEditor(mineUnits, () => paintNow(), 'No units here.', ['rebel', 'unit_rebel_medic', 'unit_jeep']);
      reqRows.push(h('div.ms-field', {}, h('label', {}, 'Your units'), mineRoster.list, mineRoster.addRow));
    } else if (place.kind === 'enemy') {
      const enemyUnits = ensureEnemyRoster(state, place);
      const enemyRoster = rosterEditor(enemyUnits, () => syncPlaceSummary(place), 'No units in this group.', enemyPreferredUnits());
      reqRows.push(enemyPresetRow(place, 'Kind of group'));
      reqRows.push(h('div.ms-field', {}, h('label', {}, 'Units'), enemyRoster.list, enemyRoster.addRow));
    }

    const flex = flexParts(place);
    return h('div.ms-inspector-content', {},
      layoutSection(heading, ...objRows),
      ...flex.top,
      reqRows.some(Boolean) ? h('div.ms-reqs', {}, ...reqRows) : null,
      advanced,
      ...flex.rest,
      storyPanel(place),
      h('div.layout-row', {}, button('🗑 Remove', 'Remove this mission place', () => {
        removePlace(state, place.id);
        selectedPlace = null;
        rightTab = '3d';
        renderBar(); renderSide(); updateChrome(); paintNow();
      })));
  }

  function setRightTab(tab: '3d' | 'inspector'): void {
    rightTab = tab;
    if (tab === '3d') { missionPanel = null; surveyOn = false; }
    renderRightPanel();
    paintNow();
  }

  function openMissionPanel(kind: 'brief' | 'settings' | 'survey'): void {
    missionPanel = kind;
    selectedPlace = null; selected = null; road = null; placePoint = null; placeBeat = null; beatPicker = null;
    addMenuOpen = false; missionMenuOpen = false;
    rightTab = 'inspector';
    surveyOn = kind === 'survey';
    renderBar(); renderSide(); updateChrome(); paintNow();
  }

  function renderRightPanel(): void {
    rightTab3d.classList.toggle('active', rightTab === '3d');
    rightTabInsp.classList.toggle('active', rightTab === 'inspector');
    const place = selectedPlace ? state.places.find((p) => p.id === selectedPlace) : undefined;
    let content: HTMLElement;
    if (missionPanel === 'brief') content = briefSection();
    else if (missionPanel === 'settings') content = missionSettings();
    else if (missionPanel === 'survey') content = surveySection();
    else if (place) content = objectiveInspector(place);
    else if (placeBeat) {
      content = layoutSection('Place objective',
        h('p.hint', {}, `Click the map to place the ${BEAT_INFO[placeBeat].label}${placeOptional ? ' optional' : ''} objective.`));
    } else if (placePoint) {
      content = layoutSection('Place marker',
        h('p.hint', {}, placePoint === 'start' ? 'Click the sheet to place the player Start.'
          : placePoint === 'exit' ? 'Click the sheet to place the Extraction point.'
          : 'Click the sheet to place a hostile guard group.'));
    } else {
      content = layoutSection('Inspector',
        h('p.hint', {}, 'Click Start, an objective on the map, or a card along the bottom to edit it: its name, type, guards and dialogue. Use Mission ▾ above for the brief, settings and survey.'));
    }
    const scrollTop = inspectorPane.scrollTop;
    inspectorPane.replaceChildren(content);
    inspectorPane.scrollTop = scrollTop;
    syncRightPanel();
  }

  function syncRightPanel(): void {
    const show3d = rightTab === '3d';
    holoPane.hidden = !show3d;
    inspectorPane.hidden = show3d;
    if (show3d) ensureHolo();
  }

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
    const rows: (HTMLElement | null)[] = [];
    rows.push(
      water ? null : h('div.layout-row', {},
        steps('back', '◀ Back', 'The setup before the last reroll'),
        button('🎲 Reroll', 'Arrange this area another way', roll(() => reroll(a, Math.random))),
        steps('ahead', '▶', 'Forward again')),
      built ? h('div.layout-row', {}, ...([['loose', 'Loose'], ['rows', 'Rows'], ['ring', 'Ring']] as [Arrange, string][]).map(([id, label]) => button(label, 'How it is arranged', pick({ arrange: id }), a.arrange === id))) : null,
      built && a.fill !== 'ruins' ? h('span.hint', {}, 'Inside the buildings') : null,
      built && a.fill !== 'ruins' ? h('div.layout-row', {}, ...INSIDES.map(([id, label, title]) => button(label, title, pick({ inside: id }), (a.inside ?? 'mixed') === id))) : null,
      water ? null : h('span.hint', {}, 'Closed off by'),
      water ? null : h('div.layout-row', {}, ...([['none', 'Buildings'], ['fence', 'Fence'], ['wall', 'Wall'], ['barricade', 'Barrier']] as [Edge, string][]).map(([id, label]) => button(label, 'What closes its edge', () => {
        remember();
        set({ edge: id, ...(a.enclose ? {} : { enclose: ENCLOSED }) });
        rule(layout, a);
        changed();
      }, a.edge === id))),
      water ? null : slider('Enclosure', 0, 100, (a.enclose ?? 0) * 100, (v) => { set({ enclose: v / 100 }); rule(layout, a); }),
      water || a.edge === 'none' ? null : (() => {
        const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
        box.checked = a.gates !== false;
        box.onchange = () => { remember(); a.gates = box.checked; changed(); };
        return h('label.layout-slider', {}, h('span', {}, 'Gates for roads'), box);
      })(),
      water || !a.enclose ? null : h('div.layout-row', {}, button('🎲 Edge only', 'Close other stretches of the edge', roll(() => { rerollWalls(a, Math.random); rule(layout, a); }))),
      water ? null : slider('Blend', 0, 100, (a.blend ?? 0) * 100, (v) => set({ blend: v / 100 })),
      water ? null : slider('Amount', 0, 100, a.amount * 100, (v) => set({ amount: v / 100 })),
      water || a.fill === 'woods' ? null : slider('Turn', -90, 90, (a.angle * 180) / Math.PI, (v) => set({ angle: (v * Math.PI) / 180 })),
      h('div.layout-row', {},
        button('📌 Keep', a.pinned ? 'Let Surprise me change it again' : 'Keep it through Surprise me', () => { a.pinned = !a.pinned; renderSide(); }, a.pinned),
        button('🗑 Remove', 'Remove this terrain area (Delete)', () => {
          remember(); removeArea(layout, a.id); if (selected === a.id) selected = null; placePoints(layout); changed();
        })),
    );
    return layoutSection('This area', ...rows);
  }

  function roadSection(r: Road): HTMLElement {
    const change = (patch: Parameters<typeof setRoad>[2]) => { remember(); setRoad(layout, r.key, patch); changed(); };
    return layoutSection('This stretch of road',
      h('div.layout-row', {}, ...([['road', 'Road'], ['dirt', 'Dirt path'], ['none', 'None']] as [RoadKind, string][]).map(([id, label]) => button(label, '', () => change({ kind: id }), r.kind === id))),
      h('div.layout-row', {}, ...([[224, 'Narrow'], [ROAD_WIDTH, 'Medium'], [544, 'Wide']] as [number, string][]).map(([w, label]) => button(label, `${w} units`, () => change({ width: w }), r.width === w))),
      h('p.hint', {}, 'Drag the road to lead it elsewhere.'));
  }

  function briefSection(): HTMLElement {
    const title = h('input', { value: state.title ?? '', placeholder: 'Mission title' }) as HTMLInputElement;
    title.addEventListener('input', () => { state.title = title.value; updateChrome(); });
    const tone = h('select', {}, ...(Object.keys(TONE_INFO) as MissionTone[]).map((id) => h('option', { value: id, title: TONE_INFO[id].hint }, TONE_INFO[id].label))) as HTMLSelectElement;
    tone.value = state.tone ?? 'grim';
    tone.addEventListener('change', () => { state.tone = tone.value as MissionTone; });
    const premise = h('textarea', { rows: 2, placeholder: 'One-line mission premise' }) as HTMLTextAreaElement;
    premise.value = state.premise ?? '';
    premise.addEventListener('input', () => { state.premise = premise.value; });
    const intro = h('textarea', { rows: 2, placeholder: 'Opening radio message (optional)' }) as HTMLTextAreaElement;
    intro.value = state.intro;
    intro.addEventListener('input', () => { state.intro = intro.value; });
    const lockBeats = h('input', { type: 'checkbox', checked: !!state.locks?.beats }) as HTMLInputElement;
    lockBeats.addEventListener('change', () => { state.locks = { ...state.locks, beats: lockBeats.checked }; });
    const lockStory = h('input', { type: 'checkbox', checked: !!state.locks?.story }) as HTMLInputElement;
    lockStory.addEventListener('change', () => { state.locks = { ...state.locks, story: lockStory.checked }; });
    return layoutSection('Mission brief',
      field('Title', title),
      field('Tone', tone),
      field('Premise', premise),
      field('Opening', intro),
      h('div.layout-row', {},
        button('Reroll story', 'Regenerate the brief and dialogue on unlocked objectives', () => {
          if (state.locks?.story) return;
          rerollStory(state);
          renderSide(); paintNow();
        }),
        button('Reroll route', 'Generate a new route while keeping this brief', () => rerollRoute())),
      h('div.layout-row', {}, h('label.check', {}, lockBeats, ' Lock route'), h('label.check', {}, lockStory, ' Lock story')));
  }

  function mapSection(): HTMLElement {
    const sky = h('select', {}, ...BACKDROPS.map(([v, t]) => h('option', { value: v }, t))) as HTMLSelectElement;
    sky.value = layout.sky ?? 'none';
    sky.onchange = () => { remember(); layout.sky = sky.value as Backdrop; changed(); };
    const sizes: [number, string][] = [[8192, 'Small'], [12288, 'Medium'], [16384, 'Large']];
    if (!sizes.some(([v]) => v === layout.size)) sizes.push([layout.size, `${Math.round(layout.size / 1024)}k`]);
    const size = h('select', {}, ...sizes.map(([v, t]) => h('option', { value: String(v) }, t))) as HTMLSelectElement;
    size.value = String(layout.size);
    size.onchange = () => {
      remember();
      layout = resize(layout, Number(size.value));
      placePoints(layout);
      changed();
    };
    const roads = h('input', { type: 'checkbox' }) as HTMLInputElement;
    roads.checked = layout.show.roads;
    roads.onchange = () => { remember(); layout.show.roads = roads.checked; road = null; placePoints(layout); changed(); };
    const points = h('input', { type: 'checkbox' }) as HTMLInputElement;
    points.checked = layout.show.points;
    points.onchange = () => { remember(); layout.show.points = points.checked; changed(); };
    const count = h('input', { type: 'number', min: '0', max: '12', value: String(layout.flags) }) as HTMLInputElement;
    count.onchange = () => {
      remember();
      layout.flags = Math.max(0, Math.min(12, Number(count.value) || 0));
      for (const p of layout.points) if (p.kind === 'capture') p.auto = true;
      placePoints(layout);
      changed();
    };
    const toggle = (label: string, box: HTMLInputElement) => h('label.layout-slider', {}, h('span', {}, label), box);
    return layoutSection('Map',
      h('label.layout-slider', {}, h('span', {}, 'Size'), size),
      h('label.layout-slider', {}, h('span', {}, '3D skybox'), sky),
      toggle('Roads', roads),
      toggle('Bases and flags', points),
      h('label.layout-slider', {}, h('span', {}, 'Capture points'), count),
      button('Place points again', 'Put every base, guard group and road back where the sheet suggests', () => {
        remember(); layout.points = []; layout.roads = {}; road = null; placePoints(layout); changed();
      }));
  }

  function missionSettings(): HTMLElement {
    const difficulty = h('div.seg', {}, ...(Object.keys(DIFFICULTY_INFO) as Difficulty[]).map((d) =>
      button(DIFFICULTY_INFO[d].label, '', () => { state.difficulty = d; renderSide(); paintNow(); }, state.difficulty === d)));
    const length = h('div.seg', {}, ...(Object.keys(LENGTH_INFO) as MissionLength[]).map((d) =>
      button(LENGTH_INFO[d].label, '', () => {
        state.length = d;
        for (const p of state.places) if (p.goal === 'hold') p.hold = LENGTH_INFO[d].hold;
        renderSide(); paintNow();
      }, state.length === d)));
    const enemy = h('select', { onchange: (e: Event) => { state.enemy = (e.target as HTMLSelectElement).value as StudioEnemy; paintNow(); } },
      h('option', { value: 'combine' }, 'Combine'), h('option', { value: 'zombies' }, 'Zombies'), h('option', { value: 'mixed' }, 'Mixed'));
    enemy.value = state.enemy;
    return layoutSection('Mission settings',
      field('Difficulty', difficulty), field('Length', length), field('Enemies', enemy),
      h('div.ms-goal', {}, h('div.ms-goal-row.lose', {}, h('span.ms-goal-tag', {}, '💀 Lose'),
        h('span.ms-goal-text', {}, 'All your units are lost. Objectives only mention a loss when they add their own.'))));
  }

  function surveySection(): HTMLElement {
    const sv = missionSurvey(state);
    return layoutSection(`Survey · ~${sv.minutes} min`,
      h('div.ms-mix', {}, ...(
        [['combat', 'Combat', '#c0663f'], ['traverse', 'Traverse', '#5f9bd1'], ['explore', 'Explore', '#7fd1c1'], ['story', 'Story', '#c77ddb'], ['hub', 'Hub', '#e8c45a']] as const
      ).map(([id, label, color]) => {
        const pct = Math.round((sv.mix[id] / Math.max(1, sv.seconds)) * 100);
        return h('div.ms-mix-row', {}, h('span', { style: { background: color } }), h('b', {}, label), h('i', {}, `${pct}%`));
      })),
      h('div.ms-survey-beats', {}, ...sv.beats.slice(0, 10).map((bt) => h('div.ms-survey-beat', {},
        h('span', { style: { background: bt.color } }), h('b', {}, bt.optional ? `OPT · ${bt.label}` : bt.label), h('span', {}, bt.name), h('i', {}, `~${Math.round(bt.seconds)} s`)))),
      sv.warnings.length ? h('div.ms-warnings', {}, ...sv.warnings.map((w) => h('div', {}, `⚠ ${w}`))) : h('div.hint', {}, 'No pacing or structure warnings.'));
  }

  /** The left column is purely the Layout Creator editor. Mission editing lives in the bottom dock. */
  function renderSide(): void {
    const a = selected ? areaById(layout, selected) : undefined;
    const r = road ? grown.roads.find((q) => q.key === road) : undefined;
    const scrolled = side.scrollTop;
    const parts: (HTMLElement | null)[] = [
      r ? roadSection(r) : null,
      a && !r ? areaSection(a) : null,
      r || a ? null : terrainMode ? null : missionPalette(),
      r ? null : terrainMode || a ? fillSection(a) : null,
      mapSection(),
    ];
    side.replaceChildren(...parts.filter((x): x is HTMLElement => !!x));
    side.scrollTop = scrolled;
    renderDock();
    renderRightPanel();
    renderBookPage();
  }

  function updateHoloToggle(): void {
    dialog.classList.add('with-3d');
    holder.hidden = false;
    renderRightPanel();
  }

  function renderBar(): void {
    const create = button('⚙ Apply mission', 'Build this layout as a new map with the mission places and entities', () => apply(false));
    create.classList.add('primary');
    create.disabled = !state.places.some((p) => p.kind === 'goal');
    if (create.disabled) create.title = 'Add at least one objective first: pick a type on the left, then click the map';
    const missionMenu = h('div.ms-bar-wrap', {},
      button('Mission ▾', 'Brief, settings, survey and mission templates', () => { missionMenuOpen = !missionMenuOpen; addMenuOpen = false; renderBar(); }, missionMenuOpen || !!missionPanel),
      missionMenuOpen ? h('div.ms-bar-menu', {},
        h('div.ms-menu-head', {}, 'Mission panels'),
        h('button', { onclick: () => openMissionPanel('brief') }, 'Brief'),
        h('button', { onclick: () => openMissionPanel('settings') }, 'Settings'),
        h('button', { onclick: () => openMissionPanel('survey') }, 'Survey'),
        h('div.ms-menu-sep'),
        h('div.ms-menu-head', {}, 'Mission templates'),
        ...MISSION_TEMPLATES.map((t) => h('button', { title: t.hint, onclick: () => loadTemplate(t.id) }, t.label)),
      ) : null);
    // The kind of map: the others are made in the layout creator.
    const mode = h('select', { title: 'What the map is for' }, ...LAYOUT_MODES.map((m) => h('option', { value: m.id, title: m.title }, m.label))) as HTMLSelectElement;
    mode.value = 'mission';
    mode.onchange = () => { const next = mode.value as LayoutMode; if (next === 'mission') return; close(); hooks.layout?.(next); };
    const barChildren: (HTMLElement | null)[] = [
      mode,
      button('✨ Surprise me', 'A whole new mission draft on the sheet', surpriseMe),
      button('🗋 Blank sheet', 'Start from nothing', blank),
      button('🖌 Terrain', 'Reshape the ground under the mission: draw, grow and erase areas', () => {
        if (terrainMode) { terrainMode = false; pickTool('move'); } else pickTool('draw');
      }, terrainMode),
      terrainMode ? h('div.layout-group', {}, ...TOOLS.map(([id, label, title]) => button(label, title, () => pickTool(id), tool === id))) : null,
      h('div.seg.ms-variants', { title: 'A/B/C mission draft slots' }, ...(['A', 'B', 'C'] as const).map((letter, i) =>
        button(letter, `Draft ${letter}`, () => switchVariant(i), activeVariant === i))),
      h('span', { style: { flex: '1' } }),
      h('div.layout-group', {}, ...SHEET_LOOKS.map(([id, label, title]) => button(label, title, () => {
        look = id;
        try { localStorage.setItem(SHEET_LOOK_KEY, id); } catch { /* private window */ }
        renderBar(); renderSide(); paintNow();
      }, look === id))),
      button('↶', 'Undo (Ctrl+Z)', () => step(past, future)),
      button('↷', 'Redo (Ctrl+Y)', () => step(future, past)),
      button('🔀 Flow', 'The mission as a flowchart: every stage, condition and branch. Changes there stay with the mission.', openFlow),
      button('👥 Units', 'The player’s starting units and scrap', () => {
        const st = state.places.find((q) => q.kind === 'start');
        if (!st) { setPlaceMode('start'); return; }
        selectMissionPlace(st.id);
      }),
      missionMenu,
      create,
      button('▶ Play', 'Build the mission map, compile and launch Lambda Wars', () => apply(true)),
    ];
    bar.replaceChildren(...barChildren.filter((x): x is HTMLElement => !!x));
  }

  function updateChrome(): void {
    const empty = state.places.every((q) => q.kind === 'start');
    welcome.hidden = welcomeOff || !empty || terrainMode || !!placeBeat || !!placePoint;
    view?.setCaption(state.title?.trim().toUpperCase() || 'UNNAMED SHEET', '1024 U = 20 M  ·  REV. 1');
    summary.textContent = `${state.title?.trim() ? state.title.trim() + ' · ' : ''}${studioSummary(state)}`;
  }

  // ---------- pointer cursor ----------
  window.addEventListener('mousemove', () => {
    if (backdrop.hidden || !cursor) return;
    canvas.style.cursor = (placePoint || placeBeat || scoutPlacingId || spotPlacing) ? 'crosshair'
      : tool === 'move' && !terrainMode ? (pickSpotAt(cursor) || pickPlaceAt(cursor) ? 'grab' : cam > 1 ? 'move' : 'default')
      : tool === 'move' ? (pickPlaceAt(cursor) ? 'grab' : pointAt(cursor) ? 'grab' : roadAt(cursor) ? 'pointer' : areaAt(layout, ...cursor).id ? 'grab' : 'default') : 'crosshair';
  });
  window.addEventListener('pointerdown', (e) => {
    if (backdrop.hidden) return;
    const t = e.target as Element | null;
    if (missionMenuOpen && !t?.closest?.('.ms-bar-wrap')) { missionMenuOpen = false; renderBar(); }
    if (addMenuOpen && !t?.closest?.('.ms-add-wrap')) { addMenuOpen = false; renderDock(); }
    if (beatPicker && !t?.closest?.('.ms-dock-popover') && !t?.closest?.('.ms-add-wrap') && !t?.closest?.('.ms-inspector-pane')) { beatPicker = null; renderDock(); }
  }, true);

  // ---------- keyboard ----------
  const close = () => {
    // Hand the keyboard back to the viewport: a focused inspector field must not swallow flight keys after closing.
    const active = document.activeElement as HTMLElement | null;
    if (active && dialog.contains(active)) active.blur();
    document.body.classList.remove('ms-sorting');
    for (const el of document.querySelectorAll('.ms-seq-float')) el.remove();
    dragSequenceId = null;
    backdrop.hidden = true;
    watch.disconnect();
    hideHolo();
    window.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (backdrop.hidden) return;
    const target = e.target as HTMLElement | null;
    const typing = !!target?.closest('input, textarea, select') || !!target?.isContentEditable;
    if (typing) {
      // Escape leaves an inspector field first, then a second Escape closes the sheet as usual.
      if (e.key === 'Escape') {
        target?.blur();
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    // While the right mouse button is held over the 3D preview, WASD/E/Q/Space/arrows fly that preview.
    if (view?.isLooking && isFlightKey(e)) {
      view.keyDown(e);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    e.stopPropagation();
    if (e.key === 'Escape') {
      if (missionMenuOpen || addMenuOpen || beatPicker) {
        missionMenuOpen = false; addMenuOpen = false; beatPicker = null;
        renderBar(); renderDock(); paintNow();
      } else if (linkingFrom) {
        linkingFrom = null; floatKey = ''; hintKey = ''; paintNow();
      } else if (scoutPlacingId || spotPlacing) {
        scoutPlacingId = null; spotPlacing = null; renderSide(); paintNow();
      } else if (placePoint || placeBeat) {
        placePoint = null; placeBeat = null; placeOptional = false;
        rightTab = '3d'; renderBar(); renderSide(); paintNow();
      } else if (missionPanel) {
        missionPanel = null; surveyOn = false; rightTab = '3d'; renderSide(); paintNow();
      } else if (selected !== null || selectedPlace !== null || road !== null) {
        selected = null; selectedPlace = null; road = null;
        if (!missionPanel) rightTab = '3d';
        renderSide(); paintNow();
      } else close();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault(); step(e.shiftKey ? future : past, e.shiftKey ? past : future);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault(); step(future, past);
    } else if (e.key === 'Delete') {
      if (selectedPlace !== null) { removePlace(state, selectedPlace); selectedPlace = null; renderBar(); renderSide(); updateChrome(); paintNow(); }
      else if (selected !== null) { remember(); removeArea(layout, selected); selected = null; changed(); }
      else if (road) { remember(); setRoad(layout, road, { kind: 'none' }); changed(); }
    } else if (!e.ctrlKey && !e.metaKey && KEYS[e.key.toLowerCase()]) {
      e.preventDefault();
      pickTool(KEYS[e.key.toLowerCase()]);
    }
  };

  // ---------- mission actions ----------
  function installDraft(draft: StudioState, newTerrain: boolean): void {
    delete state.flow;
    Object.assign(state, cloneStudio(draft));
    if (newTerrain) layout = makeTerrain(layout.size);
    grown = grow(layout);
    selected = null; selectedPlace = null; road = null; drag = null;
    placePoint = null; placeBeat = null; placeOptional = false; scoutPlacingId = null; spotPlacing = null;
    beatPicker = null; addMenuOpen = false; missionMenuOpen = false;
    missionPanel = null; rightTab = '3d'; surveyOn = false;
  }

  function loadTemplate(id: MissionTemplateId): void {
    missionMenuOpen = false;
    const info = MISSION_TEMPLATES.find((t) => t.id === id);
    const draft = tuneDraft(missionFromTemplate(id, playBounds(), seed()));
    installDraft(draft, true);
    saveVariant();
    regrow(); renderBar(); renderSide(); updateChrome(); paintNow();
    toast(editor.container, `Loaded template: ${info?.label ?? id}`, 2200);
  }

  function rerollRoute(): void {
    if (state.locks?.beats) { toast(editor.container, 'Route is locked. Unlock it in the brief first.', 2200); return; }
    const draft = tuneDraft(generateMissionDraft(playBounds(), {
      difficulty: state.difficulty, length: state.length, enemy: state.enemy,
      seed: Math.floor(Math.random() * 1e6) + 1, tone: state.tone,
    }));
    draft.title = state.title ?? draft.title;
    draft.premise = state.premise ?? draft.premise;
    draft.intro = state.intro ?? draft.intro;
    draft.tone = state.tone ?? draft.tone;
    installDraft(draft, false);
    saveVariant();
    regrow(); renderBar(); renderSide(); updateChrome(); paintNow();
    toast(editor.container, 'Rerolled route; kept the brief', 1800);
  }

  function surpriseMe(): void {
    const keepBeats = !!state.locks?.beats, keepStory = !!state.locks?.story;
    if (keepBeats && keepStory) { toast(editor.container, 'Both route and story are locked. Unlock one in the brief.', 2400); return; }
    if (keepBeats) {
      rerollStory(state);
      renderSide(); paintNow();
      toast(editor.container, 'Rerolled story on the locked route', 1600);
      return;
    }
    const draft = tuneDraft(generateMissionDraft(playBounds(), {
      difficulty: state.difficulty, length: state.length, enemy: state.enemy,
      seed: Math.floor(Math.random() * 1e6) + 1, tone: keepStory ? state.tone : undefined,
    }));
    if (keepStory) { draft.title = state.title; draft.premise = state.premise; draft.intro = state.intro; draft.tone = state.tone; }
    installDraft(draft, true);
    saveVariant();
    regrow(); renderBar(); renderSide(); updateChrome(); paintNow();
    toast(editor.container, keepStory ? 'New route; kept the brief' : 'New mission draft', 1600);
  }

  function blank(): void {
    saveVariant();
    const fresh = emptyStudio();
    fresh.difficulty = state.difficulty; fresh.length = state.length; fresh.enemy = state.enemy; fresh.seed = seed();
    delete state.flow;
    Object.assign(state, fresh);
    layout = emptyLayout(layout.size, 0);
    layout.show = { roads: true, points: true };
    grown = nothing();
    state.places = [];
    addPlace(state, 'start', [Math.round(mapCenter()[0] - mapSpan() * 0.3), Math.round(mapCenter()[1])]);
    past.length = future.length = 0;
    selected = null; selectedPlace = null; road = null; placePoint = null; placeBeat = null;
    placeOptional = false; scoutPlacingId = null; spotPlacing = null; beatPicker = null; addMenuOpen = false; missionMenuOpen = false;
    missionPanel = null; rightTab = '3d'; surveyOn = false;
    terrainMode = false; tool = 'move';
    focusStart();
    regrow(); renderBar(); renderSide(); updateChrome(); paintNow();
  }

  function saveVariant(): void {
    if (variants.length === 3) variants[activeVariant] = { layout: cloneLayout(layout), state: cloneStudio(state) };
  }
  /** A mission with nothing in it but the player's Start. */
  function blankMission(): StudioState {
    const fresh = emptyStudio();
    fresh.difficulty = state.difficulty; fresh.length = state.length; fresh.enemy = state.enemy; fresh.seed = seed();
    const [cx, cy] = mapCenter();
    addPlace(fresh, 'start', [Math.round(cx - mapSpan() * 0.3), Math.round(cy)]);
    return fresh;
  }

  function initVariants(): void {
    // (The other drafts start blank too: a mission is drawn, not drawn for you.)
    const fresh = () => ({ layout: makeTerrain(layout.size), state: blankMission() });
    variants = [
      { layout: cloneLayout(layout), state: cloneStudio(state) },
      fresh(), fresh(),
    ];
    activeVariant = 0;
  }
  function switchVariant(i: number): void {
    if (i === activeVariant) return;
    saveVariant();
    const v = variants[i];
    if (!v) return;
    activeVariant = i;
    layout = cloneLayout(v.layout);
    grown = grow(layout);
    delete state.flow;
    Object.assign(state, cloneStudio(v.state));
    selected = null; selectedPlace = null; road = null; placePoint = null; placeBeat = null;
    placeOptional = false; scoutPlacingId = null; spotPlacing = null; beatPicker = null; addMenuOpen = false; missionMenuOpen = false;
    missionPanel = null; rightTab = '3d'; surveyOn = false;
    regrow(); renderBar(); renderSide(); updateChrome(); paintNow();
    toast(editor.container, `Switched to draft ${(['A', 'B', 'C'] as const)[i]}`, 1600);
  }

  /** Converts places from the old map's world units to layout-sheet units (the built map is centred on the sheet). */
  function alignPlacesToBuiltMap(): void {
    const [cx, cy] = mapCenter();
    const k = mapSpan() / layout.size;
    const toSheet = (x: number, y: number): [number, number] => [Math.round((x - cx) / k), Math.round((y - cy) / k)];
    for (const p of state.places) {
      [p.x, p.y] = toSheet(p.x, p.y);
      p.radius = Math.max(80, Math.round(p.radius / k));
      if (p.scoutPoints?.length) p.scoutPoints = p.scoutPoints.map(([x, y]) => toSheet(x, y));
    }
  }

  // ---------- apply ----------
  function applyToMap(): void {
    const old = editor.doc.entities.filter((e) => e.get('she_studio') === '1');
    if (old.length) editor.history.remove('Clear Mission Studio', old.flatMap((e) => e.solids), old);
    const madeSolids: MapSolid[] = [];
    const madeEnts: MapEntity[] = [];
    editor.history.group('Apply Mission Studio', () => {
      const datum = (x: number, y: number): number => {
        const hit = editor.world.raycast(new Raycaster(new Vector3(x, y, 4096), new Vector3(0, 0, -1)));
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
      const unitOwner = (u: string): string => /zombie|fastzombie|poison|headcrab|antlion|zombieboss/i.test(u) ? '1' : '3';
      for (const p of state.places) {
        const z = datum(p.x, p.y);
        const at = new Vector3(Math.round(p.x), Math.round(p.y), z);
        if (p.kind === 'start') { kit('sp_start', at, { faction: 'rebels', squad: loadoutSquad(state), yaw: 0 }); continue; }
        if (p.kind === 'exit') { kit('capture_point', at.clone().setZ(z + 4), { name: p.id + '_flag', radius: p.radius, owner: '0', time: 15 }); continue; }
        if (p.kind === 'ally') {
          for (const [i, u] of (p.enemyUnits ?? []).entries()) kit('unit_group', at.clone().setZ(z + 4), { unit: u.unit, count: u.count, owner: '2', spacing: 64, name: `${p.id}_squad_${i}` });
          continue;
        }
        if (p.kind === 'enemy') {
          if (p.enemyUnits?.length) {
            for (const [i, u] of scaledUnits(state, p.enemyUnits).entries()) {
              kit('unit_group', at.clone().setZ(z + 4), { unit: u.unit, count: u.count, owner: unitOwner(u.unit), spacing: 64, name: `${p.id}_guards_${i}` });
            }
          } else {
            kit('unit_group', at.clone().setZ(z + 4), { unit: state.enemy === 'zombies' ? 'zombie' : 'combine', count: effectiveGuards(state, p), owner: state.enemy === 'zombies' ? '1' : '3', spacing: 64, name: p.id + '_guards' });
          }
          continue;
        }
        if (p.stamp === 'outpost' || p.stamp === 'compound') {
          const e = makeDetail(p, z), r = p.radius, th = 24, hgt = 160, gate = 160;
          wall(e, p.x, p.y + r, r * 2, th, z, hgt);
          wall(e, p.x - r, p.y, th, r * 2, z, hgt);
          wall(e, p.x + r, p.y, th, r * 2, z, hgt);
          wall(e, p.x - (r + gate) / 2, p.y - r, r - gate, th, z, hgt);
          wall(e, p.x + (r + gate) / 2, p.y - r, r - gate, th, z, hgt);
          for (const [dx, dy] of [[-r, -r], [r, -r], [-r, r], [r, r]]) wall(e, p.x + dx, p.y + dy, 80, 80, z, 230);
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
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2 + (Math.abs(Math.round(p.x * 13 + p.y * 7)) % 7) * 0.1, rr = p.radius * (0.28 + (i % 4) * 0.15);
            const e = editor.doc.addEntity(entityNode(editor, 'prop_static', new Vector3(Math.round(p.x + Math.cos(a) * rr), Math.round(p.y + Math.sin(a) * rr), z), {
              model: i % 3 ? 'models/props_foliage/tree_pine06.mdl' : 'models/props_foliage/tree_deciduous_03a.mdl',
              angles: `0 ${Math.round((a * 180) / Math.PI)} 0`, solid: '0', she_studio: '1',
            }));
            madeEnts.push(e);
          }
        }
        if (p.goal === 'capture') kit('capture_point', at.clone().setZ(z + 4), { name: p.id + '_flag', radius: p.radius, owner: '0', time: 15 });
        if (p.goal === 'destroy') {
          const tUnit = p.targetUnit ?? (state.enemy === 'zombies' ? 'zombie' : 'combine');
          kit('unit_group', at.clone().setZ(z + 4), { unit: tUnit, count: 1, owner: unitOwner(tUnit), spacing: 64, name: p.id + '_target' });
        }
        if (p.goal === 'protect') {
          const escort = p.escortUnit ?? defaultEscortUnit(p.requiresVehicle);
          kit('unit_group', at.clone().setZ(z + 4), { unit: escort, count: 1, owner: '2', spacing: 64, name: p.id + '_vip' });
        }
        const guards = effectiveGuards(state, p);
        if (p.enemyUnits?.length) {
          for (const [i, u] of scaledUnits(state, p.enemyUnits).entries()) {
            kit('unit_group', at.clone().add(new Vector3(p.radius * 0.38, -p.radius * 0.22, 4)), {
              unit: u.unit, count: u.count, owner: unitOwner(u.unit), spacing: 64, name: `${p.id}_guards_${i}`,
            });
          }
        } else if (guards > 0) {
          kit('unit_group', at.clone().add(new Vector3(p.radius * 0.38, -p.radius * 0.22, 4)), {
            unit: state.enemy === 'zombies' ? 'zombie' : 'combine', count: guards,
            owner: state.enemy === 'zombies' ? '1' : '3', spacing: 64, name: p.id + '_guards',
          });
        }
        if (p.goal === 'hold') {
          if (p.waveUnits?.length) {
            for (const [i, u] of scaledUnits(state, p.waveUnits).entries()) {
              kit('wave', at.clone().add(new Vector3(-p.radius * 0.9, 0, 4)), {
                name: `${p.id}_wave_${i + 1}`, unit: u.unit, count: u.count, live: Math.max(2, Math.round(u.count / 2)), freq: 4,
                owner: unitOwner(u.unit), goal: Math.round(p.radius * 0.9), goaly: 0, disabled: true,
              });
            }
          } else {
            kit('wave', at.clone().add(new Vector3(-p.radius * 0.9, 0, 4)), {
              name: p.id + '_wave_1', unit: state.enemy === 'zombies' ? 'zombie' : 'combine',
              count: Math.max(4, guards * 2), live: Math.max(2, Math.round(guards)), freq: 4,
              owner: state.enemy === 'zombies' ? '1' : '3', goal: Math.round(p.radius * 0.9), goaly: 0, disabled: true,
            });
          }
        }
      }
      // Whatever else was placed at a place: any kit, with its own settings.
      for (const p of state.places) {
        const z = datum(p.x, p.y);
        (p.extras ?? []).forEach((x, i) => {
          const spread = 96 * (i + 1);
          kit(x.kit, new Vector3(Math.round(p.x + spread), Math.round(p.y + 96), z + 4), x.params);
        });
      }
      if (madeSolids.length || madeEnts.length) editor.history.added('Mission Studio', madeSolids, madeEnts);
    });
    editor.mission = studioMission(state);
    editor.emit('mission');
    editor.dirty = true;
    editor.changed();
  }

  // ---------- the flowchart ----------
  // The mission the route makes goes to the flowchart; what is changed there comes back as edits that stay when the
  // route is changed again.
  let syncing = false;
  function openFlow(): void {
    syncing = true;
    editor.mission = studioMission(state);
    editor.emit('mission');
    syncing = false;
    hooks.flow?.();
  }
  editor.on('mission', () => {
    if (syncing || backdrop.hidden || !editor.mission) return;
    reconcileFlow(state, editor.mission);
    renderDock();
  });

  function apply(play: boolean): void {
    if (!state.places.some((p) => p.kind === 'goal')) { toast(editor.container, 'Add at least one objective first: pick a type on the left, then click the map.', 2800); return; }
    if (editor.dirty && !confirm('Replace the current map with a mission built from this layout? Unsaved changes are lost.')) return;
    const t0 = performance.now();
    alignPlacesToBuiltMap();
    if (variants.length) variants[activeVariant] = { layout: cloneLayout(layout), state: cloneStudio(state) };
    const doc = buildMap(layout, grow(layout));
    // Like Layout Creator's Create map: the layout becomes a new map of its own, with mission entities on it.
    editor.loadDocument(doc, `sp_mission_${1000 + (seed() % 9000)}.vmf`, '');
    applyToMap();
    // The built map and its mission are one starting point for the editor, as in the Layout Creator.
    editor.history.clear();
    const places = state.places.filter((p) => p.kind !== 'enemy' && p.kind !== 'ally').length;
    const ms = Math.round(performance.now() - t0);
    close();
    if (play) hooks.play(true);
    toast(editor.container, `Built mission map: ${places} places, ${doc.allSolids().length} brushes, in ${ms} ms`, 6000);
  }

  // ---------- first look ----------
  const leaveWelcome = (after: () => void) => () => {
    welcomeOff = true;
    try { localStorage.setItem('she_ms_welcome', '1'); } catch { /* private window */ }
    welcome.hidden = true;
    after();
    renderSide(); renderBar(); updateChrome(); paintNow();
  };
  welcome.append(
    h('b', {}, 'How do you want to start?'),
    h('div.ms-welcome-row', {},
      h('button.primary', { title: 'Place your own objectives on the map', onclick: leaveWelcome(() => { /* the palette on the left is the way on */ }) }, '✎ Build it myself'),
      h('button', { title: 'A whole mission draft to change', onclick: leaveWelcome(() => surpriseMe()) }, '✨ Surprise me')),
    h('span.hint', {}, 'or begin from a template'),
    h('div.ms-welcome-row.wrap', {}, ...MISSION_TEMPLATES.map((t) => h('button', { title: t.hint, onclick: leaveWelcome(() => loadTemplate(t.id)) }, t.label))));
  stage.append(welcome);

  /** The Start is selected first: its units are the first thing to look at, and it is where the mission begins. */
  function focusStart(): void {
    const st = state.places.find((q) => q.kind === 'start');
    if (st && !terrainMode) { selectedPlace = st.id; selected = null; road = null; rightTab = 'inspector'; }
  }

  // The notebook of the HUD, held at the bottom left: its pages are the menus and the tabs along its top edge switch between them.
  const BOOK_TABS = ['Map', 'Draw', 'Forces', 'Mission', 'Setup'];
  const bookImg = (name: string, cls: string) => h(cls ? `img.${cls}` : 'img', { src: `${import.meta.env.BASE_URL}ui/hud/${name}`, draggable: false, alt: '' });
  /** The ink of the notebook: the thin blue ballpoint of the pen sheets. */
  const PEN = PEN_INK;
  /** A tab's name down the free end of the tab, in the pen hand of the handwriting sheets (each letter its own). */
  const penLabel = (g: CanvasRenderingContext2D, text: string): void => {
    onHandReady(() => {
      g.clearRect(0, 0, 90, 300);
      let size = 60;
      while ((handWidth(text, size, PEN) ?? 0) > 176 && size > 24) size -= 2;
      g.save();
      g.translate(46, 98);
      g.rotate(Math.PI / 2);
      handWrite(g, text, 0, 0, size, PEN, '', 'center', 0.02);
      g.restore();
    });
  };
  // Each tab is a long strip of paper slipped between the pages at the top: only its end shows, and a little more when it is the chosen one.
  const TAB_LEAN = [-1.1, 0.8, -0.4, 1.3, -0.7]; // degrees on top of the common lean to the left (-8), so that no two sit alike
  const bookTabs = BOOK_TABS.map((name, i) => {
    const label = h('canvas', { width: 90, height: 300 }) as HTMLCanvasElement;
    const tab = h('button.ms-btab', { title: name, onclick: () => { bookTab = i; bookTabs.forEach((t, k) => t.classList.toggle('out', k === i)); renderBookPage(); } }, bookImg(`tabv${i + 1}.png`, ''), label);
    tab.style.left = `calc(9.4vh + ${i} * 4.5vh)`;
    tab.style.setProperty('--r', `${-8 + (TAB_LEAN[i] ?? 0)}deg`);
    penLabel(label.getContext('2d')!, name);
    return tab;
  });
  bookTabs[0].classList.add('out');
  // The Map page: the terrain tools, drawn by hand. A red pen ring marks the chosen one.
  /** A name under an icon in the marker hand of the handwriting sheets, a little crooked and a different size each time. */
  const penLine = (text: string, ink: string = PEN, limit = 174): HTMLCanvasElement => {
    const cv = h('canvas.lbl', { width: 240, height: 72 }) as HTMLCanvasElement;
    const g = cv.getContext('2d')!;
    let seed = 0;
    for (const ch of text) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
    const tilt = ((seed % 13) - 6) * 0.011, lift = ((seed % 7) - 3) * 1.4;
    onHandReady(() => {
      let size = 44;
      while ((handWidth(text, size, ink) ?? 0) > limit && size > 18) size -= 2;
      handWrite(g, text, 120 + ((seed % 5) - 2) * 2, 30 + lift, size, ink, '', 'center', tilt);
    });
    return cv;
  };
  const inkIcon = (name: string, title: string, label: string, on: boolean, run: () => void, mark = 'mark-ring1') => {
    let seed = 0;
    for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
    const b = h('button.ms-bico', { title, onclick: run },
      h('div.box', { style: { transform: `translate(${((seed % 9) - 4) * 0.12}vh, ${((seed % 5) - 2) * 0.16}vh) rotate(${((seed % 11) - 5) * 0.55}deg) scale(${0.96 + (seed % 6) * 0.015})` } },
        h('img.ico', { src: `${import.meta.env.BASE_URL}ui/hud/icons/${name}.png`, draggable: false, alt: '', onerror: (e: Event) => { (e.target as HTMLElement).style.visibility = 'hidden'; } }),
        on ? h('img.mk', { src: `${import.meta.env.BASE_URL}ui/hud/icons/${mark}.png`, draggable: false, alt: '' }) : null),
      penLine(label));
    b.classList.toggle('on', on);
    return b;
  };
  const FILL_NAMES: Record<string, string> = { houses: 'Houses', blocks: 'Compound', sheds: 'Industry', ruins: 'Ruins', woods: 'Woods', fields: 'Fields', square: 'Square', water: 'Water', open: 'Open', outside: 'Boundary' };
  /** A word on the page that can be picked: written in pen, with a red pen ring round it while it is the chosen one. */
  const penOpt = (text: string, on: boolean, title: string, run: () => void): HTMLElement => {
    const b = h('button.ms-bopt', { title, onclick: run }, penLine(text),
      on ? h('img.mk', { src: `${import.meta.env.BASE_URL}ui/hud/icons/mark-ring1.png`, draggable: false, alt: '' }) : null);
    b.classList.toggle('on', on);
    return b;
  };
  /** A heading: red marker, so that it is what the eye finds first on a page. */
  const penHead = (text: string): HTMLCanvasElement => { const c = penLine(text, '#a8261a', 232); c.classList.add('head'); return c; };
  const optGrid = (cols: number, ...o: HTMLElement[]) => h('div.ms-bopts', { style: { gridTemplateColumns: `repeat(${cols}, 1fr)` } }, ...o);
  const penNote = (text: string, cls = '') => h(`div.ms-bnote${cls}`, {}, text);

  let showTemplates = false;
  /** A line under the name, drawn by hand: a long stroke that wanders, then a second shorter pass over part of it. */
  const penUnderline = (): HTMLCanvasElement => {
    const cv = h('canvas.ms-bline', { width: 480, height: 24 }) as HTMLCanvasElement;
    const g = cv.getContext('2d')!;
    g.strokeStyle = PEN; g.lineCap = 'round'; g.lineJoin = 'round';
    const stroke = (x0: number, x1: number, y: number, amp: number, w: number, phase: number) => {
      g.lineWidth = w; g.globalAlpha = 0.85; g.beginPath();
      for (let x = x0; x <= x1; x += 8) {
        const t = (x - x0) / (x1 - x0);
        const yy = y + Math.sin(x * 0.021 + phase) * amp + Math.sin(x * 0.07 + phase * 2) * amp * 0.35 + (t - 0.5) * 3;
        if (x === x0) g.moveTo(x, yy); else g.lineTo(x, yy);
      }
      g.stroke();
    };
    stroke(8, 470, 11, 1.8, 2.2, 0.6);
    stroke(30, 330, 13, 1.4, 1.6, 2.4);
    return cv;
  };
  /** Map: how the mission begins: the kind of map, its name, where the draft comes from, how the sheet looks. */
  function mapPage(): HTMLElement[] {
    const name = h('input.ms-bname', { type: 'text', value: state.title ?? '', placeholder: 'Name this mission', maxLength: 40, spellcheck: false }) as HTMLInputElement;
    name.addEventListener('input', () => { state.title = name.value; updateChrome(); });
    return [
      penHead('Game mode'),
      optGrid(2, ...LAYOUT_MODES.map((m) => penOpt(m.label === 'Single player' ? 'Mission' : m.label, m.id === 'mission', m.title, () => {
        if (m.id === 'mission') return;
        close(); hooks.layout?.(m.id);
      }))),
      h('div.ms-bnamewrap', {}, name, penUnderline()),
      h('div.ms-bgrid.starts', {},
        inkIcon('start-surprise', 'A whole new mission draft on the sheet', 'Surprise me', false, surpriseMe),
        inkIcon('start-blank', 'Start from nothing', 'Blank sheet', false, blank)),
      optGrid(2,
        penOpt(showTemplates ? 'Hide templates' : 'Templates…', showTemplates, 'Ready-made missions to begin from', () => { showTemplates = !showTemplates; renderBookPage(); }),
        ...(showTemplates ? MISSION_TEMPLATES.map((t) => penOpt(t.label, false, t.hint, () => loadTemplate(t.id))) : [])),
      penHead('Style'),
      optGrid(2, ...SHEET_LOOKS.map(([id, label, title]) => penOpt(label, look === id, title, () => {
        look = id;
        try { localStorage.setItem(SHEET_LOOK_KEY, id); } catch { /* private window */ }
        renderSide(); paintNow();
      })),
        penOpt('Reset view', false, 'Back to the whole sheet', () => { view?.home(); cam = 1; updateZoomUi(); paintNow(); })),
    ];
  }

  /** Mission: the objectives to place, the route's ends, the briefing. */
  function missionPage(): HTMLElement[] {
    const start = state.places.find((q) => q.kind === 'start');
    const exit = state.places.find((q) => q.kind === 'exit');
    const COMMON: BeatKind[] = ['capture', 'clear', 'holdout', 'escort'];
    const more = moreObjectives || (!!placeBeat && !COMMON.includes(placeBeat));
    const ids = more ? BEAT_ORDER : COMMON;
    const brief = h('textarea.ms-bnote.field', { rows: 3, placeholder: 'Write the briefing…', spellcheck: false }) as HTMLTextAreaElement;
    brief.value = state.intro ?? '';
    brief.addEventListener('input', () => { state.intro = brief.value; });
    return [
      penHead('Objectives'),
      optGrid(2,
        ...ids.map((id) => { const b = BEAT_INFO[id]; return penOpt(b.label, placeBeat === id, `${b.label}: ${b.hint}. Pick it, then click the map.`, () => beatChoiceButtons(undefined, paletteOptional, [id])[0].click()); }),
        penOpt(more ? 'Fewer' : 'More…', false, 'Show more kinds of objective', () => { moreObjectives = !more; renderBookPage(); }),
        penOpt('Optional', paletteOptional, 'A bonus: it does not block the main route', () => { paletteOptional = !paletteOptional; if (placeBeat) placeOptional = paletteOptional; renderBookPage(); })),
      penHead('Route'),
      optGrid(2,
        penOpt(start ? 'Start ✓' : 'Start', placePoint === 'start', 'Where the player begins', () => setPlaceMode('start')),
        penOpt(exit ? 'Move exit' : 'Extraction', placePoint === 'exit', 'Where the player finishes (not needed if a branch ends the mission)', () => setPlaceMode('exit')),
        penOpt('Flowchart', false, 'The mission as a flowchart: every stage, condition and branch', openFlow)),
      penHead('Briefing'),
      brief,
    ];
  }

  /** Setup: what is still missing, then build the map. */
  function setupPage(): HTMLElement[] {
    const todo: string[] = [];
    if (!state.places.some((p) => p.kind === 'start')) todo.push('Place a Start');
    if (!state.places.some((p) => p.kind === 'goal')) todo.push('Add an objective');
    if (!state.places.some((p) => p.kind === 'exit')) todo.push('Add an extraction, unless a branch ends it');
    return [
      penHead('Checklist'),
      todo.length ? h('div', {}, ...todo.map((t) => penNote(`– ${t}`))) : penNote('Everything is in place.'),
      penNote(studioSummary(state), '.dim'),
      penHead('Drafts'),
      optGrid(3, ...(['A', 'B', 'C'] as const).map((letter, i) => penOpt(`Draft ${letter}`, activeVariant === i, `Draft ${letter}: three drafts can be kept side by side`, () => switchVariant(i)))),
      penHead('Build'),
      optGrid(2,
        penOpt('Create map', false, 'Build this layout as a new map with the mission places and entities', () => apply(false)),
        penOpt('Play', false, 'Build the mission map, compile and launch Lambda Wars', () => apply(true))),
    ];
  }

  function renderBookPage(): void {
    if (!bookPageEl) return;
    if (bookTab === 0) { bookPageEl.replaceChildren(...mapPage()); return; }
    if (bookTab === 3) { bookPageEl.replaceChildren(...missionPage()); return; }
    if (bookTab === 4) { bookPageEl.replaceChildren(...setupPage()); return; }
    if (bookTab === 2) {
      // Forces tab: the enemy groups to drop on the map. Pick one, then click the map.
      const groups: [string, string][] = [['squad', 'unit-soldier'], ['strider', 'unit-strider'], ['headcrabs', 'unit-headcrab']];
      const picks = groups.flatMap(([id, icon]) => {
        const pr = ENEMY_PRESETS.find((p) => p.id === id);
        if (!pr) return [];
        const on = placePoint === 'enemy' && enemyPreset?.id === id;
        const name = id === 'squad' ? 'Soldiers' : pr.label;
        return [inkIcon(icon, `${pr.hint}: ${pr.units.map((u) => `${u.count}× ${unitLabel(u.unit)}`).join(', ')}. Pick it, then click the map.`, name, on, () => {
          const same = placePoint === 'enemy' && enemyPreset?.id === id;
          allyUnit = null;
          enemyPreset = same ? null : pr;
          if (same || placePoint !== 'enemy') setPlaceMode('enemy'); else { renderSide(); renderHint(); paintNow(); }
        })];
      });
      // Your squad: pick one, then click the map to put it there.
      const squad = [['unit_rebel_medic', 'unit-medic', 'Medic'], ['unit_jeep', 'unit-buggy', 'Buggy']].map(([id, icon, name]) =>
        inkIcon(icon, `${name}: pick it, then click the map to place it.`, name, placePoint === 'ally' && allyUnit === id, () => {
          const same = placePoint === 'ally' && allyUnit === id;
          enemyPreset = null;
          allyUnit = same ? null : id;
          if (same || placePoint !== 'ally') setPlaceMode('ally'); else { renderSide(); renderHint(); paintNow(); }
        }));
      bookPageEl.replaceChildren(h('div.ms-bgrid.units', {}, ...picks), penLine('Your squad'), h('div.ms-bgrid.squad', {}, ...squad));
      return;
    }
    const a = selected ? areaById(layout, selected) : undefined;
    const activeFill = a ? a.fill : kind;
    const toolBtn = (id: Tool, icon: string, title: string, label: string) => inkIcon(icon, title, label, terrainMode && tool === id, () => pickTool(id));
    const tools = h('div.ms-bgrid.tools', {},
      toolBtn('draw', 'tool2-draw-a', 'Draw round a piece of ground to make an area', 'Draw'),
      toolBtn('brush', 'tool2-brush-b', 'Brush an area bigger', 'Brush'),
      toolBtn('erase', 'tool2-erase-a', 'Rub ground back to bare paper', 'Erase'),
      toolBtn('move', 'tool2-move-b', 'Drag an area, an objective or a road', 'Move'),
      inkIcon('tool-undo', 'Undo (Ctrl+Z)', 'Undo', false, () => step(past, future)),
      inkIcon('tool-redo', 'Redo (Ctrl+Y)', 'Redo', false, () => step(future, past)));
    const fills = h('div.ms-bgrid.fills', {}, ...FILLS.map((f) => inkIcon(`fill-${f.id}`, f.label, FILL_NAMES[f.id] ?? f.label, activeFill === f.id && (terrainMode || !!a), () => {
      if (a && a.fill !== f.id) { remember(); refill(a, f.id); changed(); return; }
      kind = f.id;
      if (tool === 'move' || tool === 'erase' || !terrainMode) pickTool('draw');
      else { renderSide(); renderBar(); paintNow(); }
    }, 'mark-ring2')));
    bookPageEl.replaceChildren(tools, fills);
  }
  bookPageEl = h('div.ms-bpage');
  const book = h('div.ms-book', {}, h('div.ms-btabs', {}, ...bookTabs), bookImg('notebook.png', 'ms-bk-page'), bookPageEl);
  renderBookPage();

  // ---------- shell ----------
  dialog.append(
    h('div.modal-head', {}, h('b', {}, 'Mission creator'),
      h('span.hint', {}, 'Sketch the mission’s shape on the field sheet, then Apply to build the layout map and place the mission on it.'), summary,
      h('button', { onclick: close, 'aria-label': 'Close' }, '✕')),
    bar,
    hint,
    h('div.layout-body', {}, side, stage, holder),
    dock,
    book,
  );

  const open = (): void => {
    backdrop.hidden = false;
    readMap();
    if (!initialized) {
      initialized = true;
      // Blank: ground and a Start. Surprise me and the mission templates are there for a draft to begin from.
      Object.assign(state, blankMission());
      layout = makeTerrain(initialSize());
      grown = grow(layout);
      initVariants();
      focusStart();
    } else {
      grown = grow(layout);
    }
    window.addEventListener('keydown', onKey, true);
    renderBar();
    renderSide();
    updateChrome();
    updateHoloToggle();
    paintNow();
    requestAnimationFrame(() => { if (!backdrop.hidden) { regrow(); renderBar(); renderSide(); ensureHolo(); } });
  };

  return { open, dialog };
}
