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
  objectiveText, placeRules, presetOf, removePlace, rerollBeat, rerollStory, scatterScoutPoints, START_UNIT_GROUPS,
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
import { LOOKS as SHEET_LOOKS, drawLayout, layoutShapes, type Look as SheetLook } from '../layout/view.ts';
import { layoutPictogram } from '../layout/looks.ts';
import { BACKDROPS, type Backdrop } from '../gen/skybox3d.ts';
import { HologramView } from '../minimap/hologram.ts';
import { isFlightKey } from '../render/cameraControls.ts';
import { h, toast } from './dom.ts';
import { flexSections } from './missionFlex.ts';

type Tool = 'draw' | 'brush' | 'erase' | 'move';
type PointMode = 'start' | 'exit' | 'enemy' | null;
const TOOLS: [Tool, string, string][] = [
  ['draw', '✏ Draw', 'Draw round a piece of ground to make a beat area; click a beat to select it (D)'],
  ['brush', '🖌 Grow', 'Brush a beat bigger (B)'],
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
  try { const v = localStorage.getItem(SHEET_LOOK_KEY); return SHEET_LOOKS.find(([id]) => id === v)?.[0] ?? 'poster'; }
  catch { return 'poster'; }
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
  let tool: Tool = 'draw';
  let kind: Exclude<Fill, 'none'> = 'houses';
  let brush = 800;
  let selected: number | null = null;
  let selectedPlace: string | null = null;
  let road: string | null = null;
  let view: HologramView | null = null;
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
  let dragSequenceId: string | null = null;
  let suppressClick = false;
  let drag:
    | { what: 'point'; point: Point; was: boolean }
    | { what: 'area'; id: number; from: XY; was: Layout; moved: boolean }
    | { what: 'brush'; id: number; last: XY }
    | { what: 'lasso'; pts: XY[] }
    | { what: 'road'; key: string; moved: boolean }
    | { what: 'place'; place: StudioPlace; dx: number; dy: number }
    | null = null;

  let bounds: Bounds = { minX: -4096, maxX: 4096, minY: -4096, maxY: 4096 };
  const canvas = h('canvas.plan-canvas.ms-canvas', { width: 1024, height: 1024 }) as HTMLCanvasElement;
  const stage = h('div.layout-plan.ms-canvas-wrap', {}, canvas);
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
  const summary = h('span.ms-summary');

  const HINTS: Record<Tool, string> = {
    draw: 'Draw round a piece of ground to make a beat area, then pick what fills it. Click an area to change it.',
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
        view = new HologramView(960, 540, { fly: true });
        view.canvas.className = 'mm-holo';
        view.canvas.title = '3D preview: right-drag look · WASD fly · E/Q up/down · wheel zoom · double-click reset';
        holoPane.replaceChildren(view.canvas);
      } catch {
        view = null;
        holoPane.replaceChildren(h('div.ms-holo-fallback', {}, '3D preview unavailable (WebGL context limit). The field sheet still works.'));
        return;
      }
    }
    view.start();
    if (holoPane.clientWidth && holoPane.clientHeight) view.resize(holoPane.clientWidth, holoPane.clientHeight);
    view.show(layoutShapes(layout, grown), { palette: 'teal', height: 1.4, zones: true, spin: false, table: true });
  }
  function hideHolo(): void {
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
    c.save();
    c.font = `bold ${size}px "Segoe Print", "Comic Sans MS", cursive`;
    c.textAlign = align; c.textBaseline = 'middle'; c.lineJoin = 'round';
    c.lineWidth = Math.max(3, size * 0.24); c.strokeStyle = inks.halo;
    c.strokeText(text, x, y);
    c.fillStyle = color; c.fillText(text, x, y);
    c.restore();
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
    const to = (x: number, y: number): [number, number] => [s / 2 + (x - cx) * k, s / 2 - (y - cy) * k];
    const inks = sheetInks();
    const main = mainRoute(state).filter((p) => p.kind === 'goal' && !p.optional);
    const num = new Map(main.map((p, i) => [p.id, String(i + 1).padStart(2, '0')]));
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
        // (Scout points: small numbered circles tied to this objective, no radius footprint.)
        for (let i = 0; i < (p.scoutPoints?.length ?? 0); i++) {
          const [sx, sy] = to(p.scoutPoints![i][0], p.scoutPoints![i][1]);
          ctx.save();
          ctx.strokeStyle = 'rgba(163,36,28,0.55)'; ctx.lineWidth = 1.6; ctx.setLineDash([7, 6]);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(sx, sy); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(237,226,180,0.96)';
          ctx.beginPath(); ctx.arc(sx, sy, 13, 0, 7); ctx.fill();
          ctx.strokeStyle = inks.red; ctx.lineWidth = 2.4; ctx.stroke();
          ctx.restore();
          markerText(ctx, String(i + 1), sx, sy - 1, 16, inks.red);
        }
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
        markerText(ctx, p.kind === 'start' ? 'START' : 'EXTRACTION', x, y - 52, 28, inks.red);
      } else {
        ctx.save(); ctx.fillStyle = p.kind === 'start' ? 'rgba(34,70,120,0.13)' : 'rgba(150,30,30,0.13)';
        ctx.beginPath(); ctx.arc(x, y - 8, 32, 0, 7); ctx.fill(); ctx.restore();
        if (selectedPlace === p.id) wobblyRing(ctx, x, y, 36, seedFrom(p.id) + 2, 'rgba(168,38,26,0.95)', 4.6, [16, 10]);
        layoutPictogram(ctx, 'base', x, y - 10, 1.5);
        markerText(ctx, p.kind === 'start' ? 'Start' : 'Extraction', x, y + 44, 28, inks.red);
      }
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
    c.fillText(`Survey · ~${sv.minutes} min · ${sv.beats.length} beats`, x + 14, y + 12);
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

  function paintNow(): void {
    if (scoutPlacingId) {
      const sp = state.places.find((p) => p.id === scoutPlacingId);
      const target = sp ? (presetOf(beatInfoFor(sp).id, sp.preset).scoutPoints ?? 3) : 3;
      const count = sp?.scoutPoints?.length ?? 0;
      hint.textContent = `Click the sheet to place scout point ${Math.min(count + 1, target)} of ${target}.`;
    } else if (placePoint === 'start') hint.textContent = 'Click the sheet to place the player Start.';
    else if (placePoint === 'exit') hint.textContent = 'Click the sheet to place the Extraction point.';
    else if (placePoint === 'enemy') hint.textContent = 'Click the sheet to add a hostile guard group.';
    else if (placeBeat) hint.textContent = `Click the sheet to place the ${BEAT_INFO[placeBeat].label} beat.`;
    else hint.textContent = HINTS[tool];
    const picks = tool === 'move' || tool === 'draw';
    const over = tool === 'move' && !drag && cursor && !placePoint && !placeBeat && !scoutPlacingId && !pointAt(cursor) ? roadAt(cursor) : undefined;
    const paintLayout: Layout = { ...layout, show: { ...layout.show, points: false } };
    drawLayout(ctx, paintLayout, grown, {
      look,
      selected: selected ?? undefined,
      road: road ?? over?.key,
      hover: picks && !drag && cursor && !over ? areaAt(layout, ...cursor).id || undefined : undefined,
      lasso: drag?.what === 'lasso' ? drag.pts : undefined,
      brush: cursor && !placePoint && !placeBeat && !scoutPlacingId && (tool === 'brush' || tool === 'erase') ? { x: cursor[0], y: cursor[1], r: brush, erase: tool === 'erase' } : null,
    });
    paintMissionOverlay();
  }

  // ---------- after a change ----------
  let queued = 0;
  const regrow = () => {
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      grown = grow(layout);
      paintNow();
      if (!drag && in3d) {
        if (!view) ensureHolo();
        else view.show(layoutShapes(layout, grown), { palette: 'teal', height: 1.4, zones: true, spin: false, table: true });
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
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width - 0.5) * layout.size, (0.5 - (e.clientY - r.top) / r.height) * layout.size];
  };

  function pickPlaceAt(p: XY): StudioPlace | null {
    const [wx, wy] = layoutToWorld(p[0], p[1]);
    const px = canvas.width / mapSpan();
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
    scoutPlacingId = null;
    missionPanel = null; rightTab = 'inspector'; surveyOn = false;
    renderBar(); renderSide(); updateChrome(); paintNow();
  }

  function placeScoutPointAt(p: XY): void {
    const place = scoutPlacingId ? state.places.find((q) => q.id === scoutPlacingId) : undefined;
    if (!place) { scoutPlacingId = null; return; }
    const world = layoutToWorld(p[0], p[1]);
    const target = place.scoutPointGoal ?? presetOf(beatInfoFor(place).id, place.preset).scoutPoints ?? 3;
    const next: [number, number] = [Math.round(world[0]), Math.round(world[1])];
    place.scoutPoints = [...(place.scoutPoints ?? []), next].slice(0, target);
    if ((place.scoutPoints?.length ?? 0) >= target) scoutPlacingId = null;
    renderBar(); renderSide(); updateChrome(); paintNow();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const p = at(e);
    canvas.setPointerCapture(e.pointerId);
    if (scoutPlacingId) { placeScoutPointAt(p); return; }
    if (placePoint) { placeMissionPointAt(p); return; }
    if (placeBeat) { placeBeatAt(p); return; }
    const world = layoutToWorld(p[0], p[1]);
    if (tool === 'move') {
      const mp = pickPlaceAt(p);
      if (mp) {
        selected = null; road = null; selectedPlace = mp.id;
        missionPanel = null; rightTab = 'inspector'; surveyOn = false;
        drag = { what: 'place', place: mp, dx: mp.x - world[0], dy: mp.y - world[1] };
        renderBar(); renderSide(); paintNow();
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
    if (drag.what === 'place') {
      const world = layoutToWorld(p[0], p[1]);
      drag.place.x = Math.round(clampNum(world[0] + drag.dx, bounds.minX, bounds.maxX) / 16) * 16;
      drag.place.y = Math.round(clampNum(world[1] + drag.dy, bounds.minY, bounds.maxY) / 16) * 16;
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
    if (done.what === 'place') {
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
    if (tool === 'brush' || tool === 'erase') brush = Math.max(300, Math.min(2400, brush * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    paintNow();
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
    placePoint = null;
    placeBeat = null;
    placeOptional = false;
    scoutPlacingId = null;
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
    scoutPlacingId = null;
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
        : placeBeat ? `Click the sheet to place the ${BEAT_INFO[placeBeat].label} beat.`
        : placePoint ? 'Click the sheet to place the mission marker.'
        : 'These fill the map terrain. Use Mission beats below to place objectives.'));
  }

  function selectMissionPlace(id: string | null): void {
    selectedPlace = id;
    selected = null; road = null; placePoint = null; placeBeat = null;
    scoutPlacingId = null;
    addMenuOpen = false; beatPicker = null;
    if (id) { missionPanel = null; rightTab = 'inspector'; surveyOn = false; }
    else if (!missionPanel) rightTab = '3d';
    renderBar();
    renderSide();
    updateChrome();
    paintNow();
  }

  function beatChoiceButtons(placed?: StudioPlace, optionalPlacement = false): HTMLElement[] {
    const activeBeat: BeatKind | null = placed?.kind === 'goal' ? beatInfoFor(placed).id : placeBeat;
    return BEAT_ORDER.map((id) => {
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
            scoutPlacingId = null;
            renderBar(); renderSide(); updateChrome(); paintNow();
          } else {
            placeBeat = placeBeat === id && !placeOptional ? null : id;
            placeOptional = optionalPlacement;
            placePoint = null;
            scoutPlacingId = null;
            beatPicker = null;
            addMenuOpen = false;
            selected = null; selectedPlace = null; missionPanel = null; surveyOn = false;
            rightTab = 'inspector';
            tool = 'move';
            renderBar(); renderSide(); updateChrome(); paintNow();
          }
        },
      }, h('span.ms-beat-icon', { style: { background: b.color } }, b.icon), h('span', {}, b.label));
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
        slotField('approach', 'On approach', 'Radio line before the player reaches the beat'),
        slotField('success', 'On success', 'Line when the beat is completed'),
        h('details.ms-radio-more', {},
          h('summary', {}, 'More lines'),
          slotField('start', 'On start', 'Message when the beat begins'),
          slotField('escalate', 'On escalation', 'Reinforcements, timer or twist line'),
          slotField('failure', 'On failure', 'Line if the player fails or pulls back')),
        h('div.layout-row', {},
          button('Reroll lines', 'Regenerate dialogue lines', () => {
            p.message = ''; p.dialogue = {};
            fillDialogue(state, p, Math.floor(Math.random() * 5) + 1);
            renderSide(); paintNow();
          }),
          p.kind === 'goal' ? button('Reroll beat', 'Reroll name, guards and dialogue', () => { rerollBeat(state, p); renderSide(); paintNow(); }) : null)));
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
    state.places = [start, ...main, ...goals, exit, ...others].filter((p): p is StudioPlace => !!p);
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
          h('p.hint', {}, 'Pick a beat type, then click the sheet.'),
          h('div.ms-dock-beats', {}, ...beatChoiceButtons(undefined, beatPicker.optional))),
        h('button.ms-dock-popclose', { title: 'Close', onclick: () => { beatPicker = null; renderDock(); } }, '✕'));
    }
    const oldPop = dock.querySelector('.ms-dock-popover');
    if (oldPop) oldPop.remove();
    if (popover) dock.append(popover);
    dock.querySelector('.ms-dock-tools')?.remove();
    if (!dock.querySelector('.ms-sequence')) dock.append(h('div.ms-dock-row.ms-sequence'));
    const seqRow = dock.querySelector('.ms-dock-row.ms-sequence')!;
    seqRow.replaceChildren(...seq.filter((x): x is HTMLElement => !!x));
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
  function rosterEditor(units: LoadoutUnit[], changed: () => void, emptyText = 'No units.', preferred: string[] = NEXT_UNIT_PREFERRED): { list: HTMLElement; addRow: HTMLElement } {
    const list = h('div.ms-roster');
    const draw = () => {
      list.replaceChildren(...units.map((entry, idx) => {
        const sel = unitSelect(entry.unit, (v) => { entry.unit = v; changed(); });
        const count = h('input', { type: 'number', min: '1', max: '40', value: String(entry.count), title: 'Amount' }) as HTMLInputElement;
        count.oninput = () => {
          entry.count = Math.max(1, Math.min(40, Math.round(Number(count.value) || 1)));
          changed();
        };
        const remove = h('button', { title: 'Remove this unit', onclick: () => {
          units.splice(idx, 1);
          draw();
          changed();
        } }, '✕');
        return h('div.ms-roster-row', {}, sel, count, remove);
      }));
      if (!units.length) list.append(h('p.hint', {}, emptyText));
    };
    draw();
    const addRow = h('div.layout-row', {}, button('＋ Add unit', 'Add another real game unit', () => {
      units.push({ unit: nextRosterUnit(units, preferred), count: 1 });
      draw();
      changed();
    }));
    return { list, addRow };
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
    const summaryLine = h('div.ms-loadout-summary', {}, loadoutSummary(state));
    const roster = rosterEditor(l.units, refreshStartSummary, 'No starting units. Add one below.');
    const resourcesVal = h('b', { style: { minWidth: '30px', textAlign: 'right' } }, String(l.resources));
    const resources = h('input', { type: 'range', min: '0', max: '500', step: '25', value: String(l.resources), oninput: (e: Event) => {
      l.resources = Number((e.target as HTMLInputElement).value);
      resourcesVal.textContent = String(l.resources);
      refreshStartSummary();
    } }) as HTMLInputElement;
    return h('div.ms-inspector-content', {},
      layoutSection('Starting force',
        field('Name', name),
        summaryLine,
        h('div.ms-field', {}, h('label', {}, 'Starting units'), roster.list, roster.addRow),
        field('Starting scrap', h('div.ms-row', {}, resources, resourcesVal)),
        h('div.hint', {}, 'These exact game units are spawned at Start when the mission is applied. Scrap is recorded with the mission.')));
  }

  function syncPlaceSummary(place: StudioPlace): void {
    if (place.enemyUnits) place.guards = place.enemyUnits.reduce((n, u) => n + u.count, 0);
    const sub = dock.querySelector<HTMLElement>(`.ms-seq-card[data-place-id="${place.id}"] .ms-seq-text span`);
    if (sub) sub.textContent = beatCardLine(state, place);
    updateChrome();
    paintNow();
  }

  function objectiveInspector(place: StudioPlace): HTMLElement {
    if (place.kind === 'start') return startInspector(place);
    const b = place.kind === 'goal' ? beatInfoFor(place) : null;
    const heading = place.kind === 'exit' ? 'Extraction'
      : place.kind === 'enemy' ? 'Enemy group'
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
      objRows.push(field('Beat type', h('div.ms-inspector-beats', {}, ...beatChoiceButtons(place))));
      const curPreset = presetOf(b.id, place.preset);
      if (b.presets.length > 1 || b.presets[0].label !== b.label) {
        objRows.push(field('Preset', h('div.ms-presets', {}, ...b.presets.map((pr) => button(pr.label, pr.playerDoes, () => {
          applyPresetToPlace(state, place, b.id, pr.id);
          place.radius = Math.max(140, Math.min(320, Math.round((pr.radius ?? b.radius) * 0.5)));
          scoutPlacingId = null;
          renderBar(); renderSide(); updateChrome(); paintNow();
        }, curPreset.id === pr.id)))));
      }
      const rules = placeRules(place);
      objRows.push(h('div.ms-win-line', { title: `${rules.playerDoes} ${rules.whenDone}` },
        h('b', {}, 'Win: '), rules.winWhen,
        h('span.muted', {}, ` · Fails if: ${rules.failsIf}`)));

      // Real-unit enemy force roster, shared with Start's roster builder.
      const enemyUnits = ensureEnemyRoster(state, place);
      const enemyRoster = rosterEditor(enemyUnits, () => syncPlaceSummary(place), 'No defenders. The objective completes on reaching the area.', enemyPreferredUnits());
      reqRows.push(h('div.ms-field', {}, h('label', {}, 'Enemy force'), enemyRoster.list, enemyRoster.addRow,
        h('div.hint', {}, 'Actual Lambda Wars units. Difficulty scales these counts when the mission is applied.')));
      if (b.id === 'holdout') {
        const waveUnits = ensureWaveRoster(state, place);
        const waveRoster = rosterEditor(waveUnits, () => syncPlaceSummary(place), 'No wave units set.', enemyPreferredUnits());
        reqRows.push(h('div.ms-field', {}, h('label', {}, 'Attack waves'), waveRoster.list, waveRoster.addRow,
          h('div.hint', {}, 'Each unit type becomes a wave spawned while the player holds the objective.')));
      }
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
        const countInput = h('input', { type: 'number', min: '1', max: '6', value: String(goalCount) }) as HTMLInputElement;
        countInput.onchange = () => {
          const n = Math.max(1, Math.min(6, Math.round(Number(countInput.value) || 3)));
          place.scoutPointGoal = n;
          scatterScoutPoints(place, n);
          syncPlaceSummary(place); renderSide();
        };
        const placing = scoutPlacingId === place.id;
        reqRows.push(field('Scout points', h('div.ms-row', {}, countInput,
          button(placing ? 'Cancel placing' : `Place ${goalCount} points`, 'Clear these points and click the sheet to place them', () => {
            if (placing) { scoutPlacingId = null; }
            else {
              place.scoutPoints = [];
              place.scoutPointGoal = goalCount;
              scoutPlacingId = place.id;
              selected = null; placeBeat = null; placePoint = null; rightTab = 'inspector';
            }
            renderBar(); renderSide(); updateChrome(); paintNow();
          }, placing),
          button('Scatter', 'Scatter the points around this objective', () => {
            scatterScoutPoints(place, goalCount);
            scoutPlacingId = null;
            renderSide(); paintNow();
          }))));
      }

      const val = h('span.ms-dock-value', {}, String(place.radius));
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
      advanced = h('details.ms-settings.ms-advanced', {},
        h('summary', {}, 'Advanced'),
        field('Radius', h('div.ms-row', {},
          h('input', { type: 'range', min: '120', max: '700', step: '10', value: String(place.radius), oninput: (e: Event) => {
            place.radius = Number((e.target as HTMLInputElement).value);
            val.textContent = String(place.radius);
            paintNow();
          } }), val)),
        h('div.layout-row', {}, h('label.check', {}, opt, ' Optional side objective'), parentSel),
        h('div.hint', {}, objectiveText(state, place)));
    } else if (place.kind === 'enemy') {
      const enemyUnits = ensureEnemyRoster(state, place);
      const enemyRoster = rosterEditor(enemyUnits, () => syncPlaceSummary(place), 'No units in this group.', enemyPreferredUnits());
      reqRows.push(h('div.ms-field', {}, h('label', {}, 'Enemy force'), enemyRoster.list, enemyRoster.addRow));
    }

    return h('div.ms-inspector-content', {},
      layoutSection(heading, ...objRows),
      reqRows.some(Boolean) ? layoutSection('Requirements', ...reqRows) : null,
      advanced,
      storyPanel(place),
      ...(place.kind === 'goal' || place.kind === 'exit' ? flexSections(place, {
        state, places: () => state.places,
        changed: (redraw) => { syncPlaceSummary(place); renderDock(); if (redraw) renderRightPanel(); },
      }) : []),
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
        h('p.hint', {}, `Click the sheet to place the ${BEAT_INFO[placeBeat].label}${placeOptional ? ' optional' : ''} beat.`));
    } else if (placePoint) {
      content = layoutSection('Place marker',
        h('p.hint', {}, placePoint === 'start' ? 'Click the sheet to place the player Start.'
          : placePoint === 'exit' ? 'Click the sheet to place the Extraction point.'
          : 'Click the sheet to place a hostile guard group.'));
    } else {
      content = layoutSection('Inspector',
        h('p.hint', {}, 'Select an objective card along the bottom to edit its name, beat type, guards and dialogue. Use Mission ▾ above for the brief, settings and survey.'));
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
    if (show3d) {
      watch.observe(holoPane);
      ensureHolo();
    } else {
      watch.disconnect();
      view?.stop();
    }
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
        button('Reroll story', 'Regenerate the brief and dialogue on unlocked beats', () => {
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
      field('Difficulty', difficulty), field('Length', length), field('Enemies', enemy));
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
      r ? null : fillSection(a),
      mapSection(),
    ];
    side.replaceChildren(...parts.filter((x): x is HTMLElement => !!x));
    side.scrollTop = scrolled;
    renderDock();
    renderRightPanel();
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
      h('div.layout-group', {}, ...TOOLS.map(([id, label, title]) => button(label, title, () => pickTool(id), tool === id))),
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
    summary.textContent = `${state.title?.trim() ? state.title.trim() + ' · ' : ''}${studioSummary(state)}`;
  }

  // ---------- pointer cursor ----------
  window.addEventListener('mousemove', () => {
    if (backdrop.hidden || !cursor) return;
    canvas.style.cursor = (placePoint || placeBeat || scoutPlacingId) ? 'crosshair' : tool === 'move' ? (pickPlaceAt(cursor) ? 'grab' : pointAt(cursor) ? 'grab' : roadAt(cursor) ? 'pointer' : areaAt(layout, ...cursor).id ? 'grab' : 'default') : 'crosshair';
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
      } else if (scoutPlacingId) {
        scoutPlacingId = null; renderSide(); paintNow();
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
    placePoint = null; placeBeat = null; placeOptional = false; scoutPlacingId = null;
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
    placeOptional = false; scoutPlacingId = null; beatPicker = null; addMenuOpen = false; missionMenuOpen = false;
    missionPanel = null; rightTab = '3d'; surveyOn = false;
    pickTool('draw');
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
    placeOptional = false; scoutPlacingId = null; beatPicker = null; addMenuOpen = false; missionMenuOpen = false;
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
    if (!state.places.some((p) => p.kind === 'goal')) { toast(editor.container, 'Place at least one mission beat first.', 2800); return; }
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
    const places = state.places.filter((p) => p.kind !== 'enemy').length;
    const ms = Math.round(performance.now() - t0);
    close();
    if (play) hooks.play(true);
    toast(editor.container, `Built mission map: ${places} places, ${doc.allSolids().length} brushes, in ${ms} ms`, 6000);
  }

  // ---------- shell ----------
  dialog.append(
    h('div.modal-head', {}, h('b', {}, 'Mission creator'),
      h('span.hint', {}, 'Sketch the mission’s shape on the field sheet, then Apply to build the layout map and place the mission on it.'), summary,
      h('button', { onclick: close, 'aria-label': 'Close' }, '✕')),
    bar,
    hint,
    h('div.layout-body', {}, side, stage, holder),
    dock,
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
    } else {
      grown = grow(layout);
    }
    window.addEventListener('keydown', onKey, true);
    renderBar();
    renderSide();
    updateChrome();
    updateHoloToggle();
    paintNow();
    requestAnimationFrame(() => { if (!backdrop.hidden) { regrow(); renderBar(); renderSide(); if (in3d) ensureHolo(); } });
  };

  return { open, dialog };
}
