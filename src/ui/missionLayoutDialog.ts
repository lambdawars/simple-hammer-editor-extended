import type { Editor } from '../editor.ts';
import { EDGE_INFO, EDGE_KINDS, inPolygon, type EdgeKind } from '../gen/battlefield.ts';
import {
  AREA_ROLES, ENEMY_KINDS, GOAL_PRESETS, INFANTRY_SPEED, addGoal, formatWalk, walkSeconds, areaZone, goalChips, removeGoal, type GoalPreset, areaSettings, draftMission, markerEntities, missionMarkers, MAX_AREAS, MIDDLE_ROLES, MIN_AREAS, areaId, areaNames, defaultMissionOptions, describeMission, generateMissionLayout,
  missionTerritorySettings, planMission, planRoute, routeIndexes, type EnemyKind, type MissionArea, type MissionPlan, type MissionTerritorySettings,
} from '../gen/missionLayout.ts';
import { FEATURE_INFO, Feature, SKETCH_CELL, SURFACE_INFO, Surface, emptySketch, placeMarkers, type Sketch } from '../gen/sketch.ts';
import { estimateMission, fitHolds, holdGoals } from '../gen/missionTime.ts';
import { betweenSeed, boundsHalf, mapHeight, mapWidth } from '../gen/missionLayout.ts';
import { CELL_METRES, MAX_CELLS, MIN_CELLS, clampCells, fitBounds, setBounds, shiftLayout } from '../gen/missionBounds.ts';
import { BETWEEN_STYLES, BRUSH_COMFORT, betweenLayout, estimateBrushes, resolveBetween, type BetweenSettings, type BetweenStyle } from '../gen/missionBetween.ts';
import { ARCHITECTURES } from '../gen/styles.ts';
import { POINT_TEMPLATES, RECIPES, addPoint, cannotAdd, insertionLeg, lastHold, recipeAreas, removePoint, setWeakensFinale, shiftTerritorySettings, weakensFinale } from '../gen/missionPoints.ts';
import { layoutChecks } from '../gen/missionChecks.ts';
import { SETTINGS, SETTING_IDS, applySetting, clearSetting, placesFor, setAreaName, setAreaPlace } from '../gen/missionPlaces.ts';
import { checklist, nextStep, proveMission } from '../gen/missionGuide.ts';
import { SET_PIECES, applySetPiece, pieceFromArea, type SetPiece } from '../gen/missionSetPieces.ts';
import { OBJECTIVE_KINDS, areasFromObjectives, starterObjectives, type ObjectiveKind, type ObjectiveList } from '../gen/missionObjectives.ts';
import { applyFrame, applyMissionToSketch, frameFromExtent, frameFromSketch, mapShift, markersForSketch, translateMission, type BaseFrame } from '../gen/missionEntry.ts';
import { groundAt } from '../edit/pathPins.ts';
import { solidBounds } from '../edit/brushes.ts';
import type { MapEntity } from '../vmf/map.ts';
import { Vector3 } from 'three';
import { atDistance, buildBlockout, paintBlockout, routePath, type Blockout } from './missionBlockout.ts';
import { addExtraRoad, decompose, describeStructure, hasBranches, linkNeeds, needsOf, routeEdges, stepLabels, unlinkNeeds } from '../gen/missionGraph.ts';
import { ZONE_SHAPES, ZONE_SIDES, ZONE_SIZES, resizeZone, reshapeZone, sideKinds, zoneSizeOf, type ZoneShape, type ZoneSides, type ZoneSize } from '../gen/missionZones.ts';
import { checkMission } from '../lw/missionCheck.ts';
import type { VmfDocument } from '../vmf/map.ts';
import { areaGoalPanel } from './missionAreaPanel.ts';
import { h, toast } from './dom.ts';

type Pt = [number, number];
const METERS = 0.01905;
const SNAP = 64;

/** A box of things drawn at the plan's scale, to judge the distances by: a person, a car, a building, a street. */
function drawScaleLegend(g: CanvasRenderingContext2D, size: number, k: number): void {
  const px = (m: number) => (m / METERS) * k;
  const items: { label: string; w: number; h: number; draw(x: number, y: number): void }[] = [
    { label: 'person 1.8 m', w: Math.max(3, px(0.6)), h: Math.max(3, px(0.6)), draw: (x, y) => { g.fillStyle = '#8fe0ff'; g.beginPath(); g.arc(x + Math.max(3, px(0.6)) / 2, y + Math.max(3, px(0.6)) / 2, Math.max(1.5, px(0.3)), 0, 6.3); g.fill(); } },
    { label: 'car 4.5 m', w: px(4.5), h: px(1.9), draw: (x, y) => { g.fillStyle = '#c8c8d0'; g.fillRect(x, y, px(4.5), px(1.9)); } },
    { label: 'building 15 × 10 m', w: px(15), h: px(10), draw: (x, y) => { g.fillStyle = '#9a8f80'; g.fillRect(x, y, px(15), px(10)); g.strokeStyle = '#d8cfc0'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, px(15) - 1, px(10) - 1); } },
    { label: 'street 10 m wide', w: px(20), h: px(10), draw: (x, y) => { g.fillStyle = '#a89a7c'; g.globalAlpha = 0.5; g.fillRect(x, y, px(20), px(10)); g.globalAlpha = 1; } },
  ];
  const widest = Math.max(...items.map((i) => i.w));
  const rowH = items.map((i) => Math.max(16, i.h + 8));
  const boxW = Math.round(widest + 130), boxH = Math.round(rowH.reduce((a, b) => a + b, 0) + 40);
  const x0 = size - boxW - 10, y0 = size - boxH - 34;
  g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x0, y0, boxW, boxH);
  g.fillStyle = '#fff'; g.font = '10px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.fillText('At this scale', x0 + 8, y0 + 10);
  let y = y0 + 20;
  items.forEach((it, n) => {
    it.draw(x0 + 8, y + (rowH[n] - it.h) / 2);
    g.fillStyle = '#fff'; g.fillText(it.label, x0 + 16 + widest, y + rowH[n] / 2);
    y += rowH[n];
  });
  g.fillStyle = '#e8dcc0'; g.fillText('squad walks ' + (INFANTRY_SPEED * METERS).toFixed(1) + ' m/s', x0 + 8, y + 8);
}


/**
 * Battlefield, singleplayer mode: plans a mission as a route of areas, each with a job (start, capture, compound,
 * defence, extraction, side area), then the shape and sides of every area and the enemy lanes, then the encounters.
 * "Continue" opens the result in the Sketch dialog with terrain, roads and walls, the mission markers and a draft
 * flowchart for the Mission flow panel. Separate from the annihilation dialog, which is untouched.
 */
export function mountMissionLayoutDialog(editor: Editor, onContinue: () => void, onMode: () => void, openFlow?: (stageId: string) => void, onPlay?: (o?: { skipGenerate?: boolean }) => void): { open(): void } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal.sketch');
  backdrop.append(dialog);
  document.body.append(backdrop);
  const close = () => (backdrop.hidden = true);

  const opts = defaultMissionOptions();
  let areas: MissionArea[] = planRoute(opts);
  let stage: 1 | 2 | 3 = 1;
  let st: MissionTerritorySettings = missionTerritorySettings(areas);
  let mp: MissionPlan | null = null;
  let selected = -1;
  let hoverEdge: { i: number; j: number } | null = null;
  /** A corner of the selected area being dragged, and whether the pointer has moved it yet. */
  let vdrag: { i: number; j: number } | null = null;
  /** A placed target being dragged. */
  let tdrag: { area: number; n: number } | null = null;
  const undo: string[] = [];
  const snapshot = () => { undo.push(JSON.stringify({ opts, areas })); if (undo.length > 60) undo.shift(); };

  const tabs = h('div.seg', { style: { flex: '0 0 auto', margin: '0 12px' } });
  const headHint = h('span.hint', { style: { flex: '1' } });
  const canvas = h('canvas.sketch-canvas') as HTMLCanvasElement;
  const wrap = h('div.sketch-canvas-wrap', {}, canvas);
  const side = h('div.sketch-side.mission-side');
  const body = h('div', { style: { display: 'flex', gap: '12px', flex: '1', minHeight: '0' } }, wrap, side);
  dialog.append(
    h('div.modal-head', {}, h('h2', {}, 'Battlefield · Singleplayer'), tabs, headHint,
      h('button', { onclick: () => goStart(), title: 'Choose how to start again: a ready route, the objectives, your sketch or the open map' }, '⌂ Start'),
      h('button', { onclick: () => { close(); onMode(); }, title: 'Back to the capture-point (annihilation) planner' }, '⚔ Annihilation'),
      h('button', { onclick: close }, '✕')),
    body,
  );

  /** The way in: the start screen, a ready route, a list of objectives, the sketch already made or the map that is open. */
  type Entry = 'start' | 'recipe' | 'objectives' | 'sketch' | 'map';
  let entry: Entry = 'start';
  /** The layout the plan sits on when this tool did not make it: a picture of it, its frame and where it came from. */
  let base: { frame: BaseFrame; img: HTMLCanvasElement | null; note: string; groundZ: number } | null = null;
  let objList: ObjectiveList = starterObjectives();
  let objectivesOpen = false;
  /** Entities the last application put on the open map, so applying again replaces them. */
  let placedOnMap: MapEntity[] = [];

  /** The plan as drawn lines, or as a model (buildings, walls and trees standing up), and the walk along the route in it. */
  let viewMode: 'plan' | 'blockout' = 'plan';
  let boCache: { key: string; data: Blockout } | null = null;
  const walk: { playing: boolean; done: boolean; d: number; last: number; path: ReturnType<typeof routePath> | null } = { playing: false, done: false, d: 0, last: 0, path: null };
  const viewBar = h('div', { style: { position: 'absolute', top: '8px', right: '8px', display: 'flex', gap: '6px', zIndex: '2' } });
  wrap.style.position = 'relative';
  wrap.append(viewBar);
  const renderViewBar = () => base ? viewBar.replaceChildren() : viewBar.replaceChildren(
    h('div.seg', {},
      h((viewMode === 'plan' ? 'button.active' : 'button') as 'button', { onclick: () => setView('plan') }, 'Plan'),
      h((viewMode === 'blockout' ? 'button.active' : 'button') as 'button', { title: 'The plan as a model: buildings, walls and trees stand up, so the space can be judged', onclick: () => setView('blockout') }, '🏘 Blockout')),
    ...(viewMode === 'blockout' ? [h('button', { title: 'Walk the squad along the route at ten times speed', onclick: () => toggleWalk() }, walk.playing ? '■ Stop' : '▶ Walk the route')] : []));
  const stopWalk = () => { walk.playing = false; };
  const setView = (m: 'plan' | 'blockout') => { stopWalk(); walk.done = false; viewMode = m; renderViewBar(); redraw(); };
  const toggleWalk = () => {
    if (walk.playing) { stopWalk(); walk.done = false; renderViewBar(); redraw(); return; }
    walk.path = routePath(areas, routeIndexes(areas)); walk.d = 0; walk.done = false; walk.playing = true; walk.last = performance.now();
    const tick = (now: number) => {
      if (!walk.playing || !dialog.isConnected || backdrop.hidden) { stopWalk(); return; }
      walk.d += Math.min(0.1, (now - walk.last) / 1000) * INFANTRY_SPEED * 10; walk.last = now;
      if (walk.d >= walk.path!.total) { walk.d = walk.path!.total; walk.playing = false; walk.done = true; renderViewBar(); }
      redraw();
      if (walk.playing) requestAnimationFrame(tick);
    };
    renderViewBar(); requestAnimationFrame(tick);
  };

  const half = () => (opts.size * SKETCH_CELL) / 2;
  const px = () => Math.min(wrap.clientWidth || 760, wrap.clientHeight || 760, 900);
  const names = () => areaNames(areas);
  /** The shapes the areas would get, worked out for the route view so every point shows its real footprint. */
  let foot: MissionPlan | null = null;
  let showScale = true;
  /** The area whose objective zone is being resized, and where in the area a drag took hold. */
  let zoneDrag = -1;
  let dragOff: Pt = [0, 0];
  const refreshFoot = () => {
    try {
      st = missionTerritorySettings(areas, st.seeds.length === areas.length ? st : undefined);
      foot = planMission(opts, areas, st);
    } catch { foot = null; }
  };
  /** The point type armed for placing by clicking the map (null: the tool is off), and where it would go. */
  let adding: string | null = null;
  /** The link tool: drag from one area to another to link them ('needs': the later opens after the earlier) or to join them with an extra road. */
  let linking: 'needs' | 'road' | null = null;
  let linkDrag: { from: number; at: Pt } | null = null;
  /** A set piece armed for placing (the point type it is built from is `adding`), and the ones kept in this browser. */
  let armedPiece: SetPiece | null = null;
  const SAVED_KEY = 'she.setpieces';
  const loadSaved = (): SetPiece[] => { try { const v = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const storeSaved = (list: SetPiece[]) => { try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch { /* storage full or blocked: the piece is simply not kept */ } };
  let ghost: { p: Pt; leg: number } | null = null;
  /** Places the armed point type at p, then keeps the territory settings (kept by area index) in step. */
  const placePoint = (p: Pt) => {
    const why = cannotAdd(areas, adding!);
    if (why) { toast(editor.container, why); return; }
    refreshFoot();
    snapshot();
    const at = addPoint(opts, areas, p, adding!);
    if (at < 0) { undo.pop(); return; }
    st = shiftTerritorySettings(st, at, 1);
    if (armedPiece && adding === armedPiece.template) { applySetPiece(opts, areas, st, at, armedPiece); boCache = null; }
    if (opts.setting) { applySetting(opts, areas, opts.setting, true); boCache = null; }
    selected = at; ghost = null;
    renderSide(); redraw();
  };
  /** Takes point i away (the start and the exit stay), with the territory settings following. */
  const deletePoint = (i: number) => {
    refreshFoot();
    const name = names()[i];
    snapshot();
    const why = removePoint(opts, areas, i);
    if (why) { undo.pop(); toast(editor.container, why); return; }
    st = shiftTerritorySettings(st, i, -1);
    selected = -1; ghost = null;
    toast(editor.container, 'Removed ' + name + ' (Ctrl+Z undoes)');
    renderSide(); redraw();
  };
  /** The radius of area i's objective zone: its own, or the one its shape gives. */
  const zoneOf = (i: number) => areaZone(areas[i], foot?.territories.territories[i]?.poly);

  /** Paints the blockout; false when there is no plan to show yet. */
  const drawBlockoutView = (g: CanvasRenderingContext2D, size: number): boolean => {
    if (!(walk.playing && boCache)) {
      const plan = stage === 1 ? (refreshFoot(), foot) : (mp ?? foot);
      if (!plan) return false;
      const key = JSON.stringify([opts, areas.map((a) => [a.center, a.role, a.place, a.goal?.zone]), plan.territories.territories.map((t) => [t.poly, t.edges]), plan.territories.roads]);
      if (!boCache || boCache.key !== key) boCache = { key, data: buildBlockout(opts, areas, plan, names()) };
    }
    let view: { cx: number; cy: number; zoom: number } | undefined, walker: { at: Pt; label: string; trail: Pt[] } | undefined;
    if (walk.path && (walk.playing || walk.done)) {
      const pos = atDistance(walk.path, walk.d), hf = half(), zoom = 2.4, lim = hf * (1 - 1 / zoom);
      view = { cx: Math.max(-lim, Math.min(lim, pos.at[0])), cy: Math.max(-lim, Math.min(lim, pos.at[1])), zoom };
      const target = walk.path.area[Math.min(pos.leg + 1, walk.path.area.length - 1)];
      walker = { at: pos.at, trail: pos.trail, label: formatWalk(walkSeconds(walk.d)) + ' · ' + (walk.done ? 'arrived at ' : 'heading for ') + names()[target] };
    }
    paintBlockout(g, size, boCache!.data, opts, selected, view, walker);
    return true;
  };

  const redraw = () => {
    if (!viewBar.childElementCount) renderViewBar();
    const size = Math.max(300, px() - 8);
    canvas.width = canvas.height = size;
    canvas.style.width = canvas.style.height = `${size}px`;
    const g = canvas.getContext('2d')!;
    if (viewMode === 'blockout' && drawBlockoutView(g, size)) return;
    const hf = half(), k = size / (hf * 2);
    const X = (x: number) => (x + hf) * k, Y = (y: number) => size - (y + hf) * k;
    g.fillStyle = '#26301f'; g.fillRect(0, 0, size, size);
    g.strokeStyle = '#ffffff10'; g.lineWidth = 1;
    const step = 50 / METERS;
    for (let v = -Math.floor(hf / step) * step; v <= hf; v += step) { g.beginPath(); g.moveTo(X(v), 0); g.lineTo(X(v), size); g.moveTo(0, Y(v)); g.lineTo(size, Y(v)); g.stroke(); }
    // the sketch or the map under the plan
    if (base?.img) { const bw = base.frame.w * SKETCH_CELL, bh = base.frame.h * SKETCH_CELL; g.imageSmoothingEnabled = base.frame.kind !== 'sketch'; g.drawImage(base.img, X(-bw / 2), Y(bh / 2), bw * k, bh * k); }
    // the playable part: outside it is shaded, and a dashed line marks the edge
    const [bhx, bhy] = boundsHalf(opts);
    if (bhx < hf || bhy < hf) {
      const bx0 = X(-bhx), bx1 = X(bhx), by0 = Y(bhy), by1 = Y(-bhy);
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(0, 0, size, by0); g.fillRect(0, by1, size, size - by1); g.fillRect(0, by0, bx0, by1 - by0); g.fillRect(bx1, by0, size - bx1, by1 - by0);
      g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 1.5; g.setLineDash([8, 6]); g.strokeRect(bx0, by0, bx1 - bx0, by1 - by0); g.setLineDash([]);
    }
    const bar = (50 / METERS) * k, y0 = size - 18;
    g.fillStyle = '#fff'; g.fillRect(14, y0, bar * 2, 3); g.fillRect(14, y0 - 4, 2, 11); g.fillRect(14 + bar, y0 - 3, 2, 9); g.fillRect(12 + bar * 2, y0 - 4, 2, 11);
    g.font = '11px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'bottom';
    g.fillText('50 m', 14 + bar - 10, y0 - 6); g.fillText('100 m', 14 + bar * 2 + 4, y0 + 3);

    /** What the "between the areas" settings would build, in grey (rubble brown, trees green). */
    const drawBetween = (plan: MissionPlan | null) => {
      if (!opts.between || !plan) return;
      const L = betweenLayout({ polys: plan.territories.territories.map((t) => t.poly), roads: plan.roads }, opts.size, boundsHalf(opts), opts.between, betweenSeed(opts));
      const C = SKETCH_CELL, HALF = (opts.size * C) / 2;
      // the streets between the blocks of a grid style, as paved ground
      g.fillStyle = '#5b5a55'; g.globalAlpha = 0.45;
      for (let i = 0; i < L.streets.length; i++) if (L.streets[i]) {
        const cx = i % L.n, cy = Math.floor(i / L.n);
        g.fillRect(X(cx * C - HALF), Y((cy + 1) * C - HALF), X((cx + 1) * C - HALF) - X(cx * C - HALF) + 0.6, Y(cy * C - HALF) - Y((cy + 1) * C - HALF) + 0.6);
      }
      for (const l of L.lots) {
        const x0 = X(l.x * C - HALF), x1 = X((l.x + l.w) * C - HALF), y0 = Y((l.y + l.h) * C - HALF), y1 = Y(l.y * C - HALF);
        g.fillStyle = l.kind === 'rubble' ? '#7a6652' : '#9a8f80'; g.globalAlpha = l.kind === 'rubble' ? 0.5 : 0.65; g.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
      g.fillStyle = '#4c8f4a'; g.globalAlpha = 0.7;
      for (const [x, y] of L.trees) g.fillRect(X((x + 0.5) * C - HALF) - 1, Y((y + 0.5) * C - HALF) - 1, 2.5, 2.5);
      g.globalAlpha = 1;
    };
    const path = (pts: Pt[]) => { g.beginPath(); pts.forEach((p, n) => (n ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); };
    if (stage >= 2 && mp) {
      drawBetween(mp);
      g.lineJoin = 'round'; g.strokeStyle = '#a89a7c'; g.lineWidth = 2; g.globalAlpha = 0.6;
      for (const l of mp.territories.roads) { path(l); g.stroke(); }
      g.globalAlpha = 1;
      mp.territories.territories.forEach((t, i) => {
        path(t.poly); g.closePath(); g.fillStyle = i === selected ? '#ffffff30' : '#ffffff12'; g.fill();
        if (i === selected) { g.strokeStyle = '#fff'; g.lineWidth = 1; g.setLineDash([2, 3]); g.stroke(); g.setLineDash([]); }
        t.poly.forEach((a, j) => {
          const b = t.poly[(j + 1) % t.poly.length], kind = t.edges[j];
          g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1])); g.strokeStyle = EDGE_INFO[kind].color; g.lineCap = 'butt';
          if (kind === 'wall') { g.setLineDash([]); g.lineWidth = Math.max(4, 70 * k); }
          else if (kind === 'building') { g.setLineDash([]); g.lineWidth = Math.max(8, 240 * k); g.globalAlpha = 0.9; }
          else if (kind === 'rubble') { g.setLineDash([3, 5]); g.lineWidth = Math.max(4, 110 * k); }
          else { g.setLineDash([9, 7]); g.lineWidth = 2; }
          g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
          if (hoverEdge && hoverEdge.i === i && hoverEdge.j === j) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1])); g.stroke(); g.setLineDash([]); }
        });
      });
      // placed targets: a diamond, red for enemies and green for friends
      areas.forEach((ar) => (ar.goal?.targets ?? []).forEach((t) => {
        const cx = X(t.at[0]), cy = Y(t.at[1]);
        g.fillStyle = t.owner === '1' ? '#ff5a4a' : '#5fe08a'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(cx, cy - 8); g.lineTo(cx + 8, cy); g.lineTo(cx, cy + 8); g.lineTo(cx - 8, cy); g.closePath(); g.fill(); g.stroke();
        g.fillStyle = '#fff'; g.font = '10px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(t.name, cx, cy + 10);
      }));
      // corner handles of the selected area
      const sp = selected >= 0 ? mp.territories.territories[selected] : null;
      if (sp) sp.poly.forEach((a) => { g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 1.5; g.beginPath(); g.rect(X(a[0]) - 5, Y(a[1]) - 5, 10, 10); g.fill(); g.stroke(); });
      // enemy lanes: an arrow from the spawn point in to the area
      for (const l of mp.lanes) {
        g.strokeStyle = '#d070ff'; g.fillStyle = '#d070ff'; g.lineWidth = 2; g.setLineDash([7, 5]); path([l.from, l.to]); g.stroke(); g.setLineDash([]);
        const ang = Math.atan2(Y(l.to[1]) - Y(l.from[1]), X(l.to[0]) - X(l.from[0]));
        g.beginPath(); g.moveTo(X(l.to[0]), Y(l.to[1])); g.lineTo(X(l.to[0]) - 11 * Math.cos(ang - 0.45), Y(l.to[1]) - 11 * Math.sin(ang - 0.45)); g.lineTo(X(l.to[0]) - 11 * Math.cos(ang + 0.45), Y(l.to[1]) - 11 * Math.sin(ang + 0.45)); g.fill();
        g.fillRect(X(l.from[0]) - 5, Y(l.from[1]) - 5, 10, 10);
      }
    } else {
      // the route view: each point with the shape it would get, its objective zone, streets between the points and the distances
      refreshFoot();
      drawBetween(foot);
      const route = routeIndexes(areas);
      foot?.territories.territories.forEach((t, i) => {
        const col = AREA_ROLES[areas[i].role].color;
        path(t.poly); g.closePath(); g.fillStyle = col; g.globalAlpha = i === selected ? 0.2 : 0.1; g.fill(); g.globalAlpha = 1;
        // what marks the sides: buildings as a thick band, walls, rubble
        t.poly.forEach((a, j) => {
          const b = t.poly[(j + 1) % t.poly.length], kind = t.edges[j];
          if (kind === 'open') return;
          g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1]));
          g.strokeStyle = EDGE_INFO[kind].color; g.globalAlpha = 0.75;
          g.lineWidth = kind === 'building' ? Math.max(4, 240 * k) : kind === 'wall' ? 3 : 2;
          g.setLineDash(kind === 'rubble' ? [3, 4] : []); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
        });
        path(t.poly); g.closePath(); g.strokeStyle = i === selected ? '#fff' : col; g.globalAlpha = i === selected ? 0.95 : 0.5; g.lineWidth = i === selected ? 2 : 1.2;
        g.setLineDash([6, 5]); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      });
      // links as streets (10 m wide) with the distance in metres
      const link = (a: Pt, b: Pt, dashed: boolean) => {
        g.strokeStyle = '#a89a7c'; g.globalAlpha = dashed ? 0.22 : 0.3; g.lineCap = 'round'; g.lineWidth = Math.max(3, (10 / METERS) * k);
        path([a, b]); g.stroke();
        g.globalAlpha = 0.7; g.lineWidth = 1; g.setLineDash(dashed ? [4, 4] : []); path([a, b]); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; g.lineCap = 'butt';
        const units = Math.hypot(b[0] - a[0], b[1] - a[1]);
        g.fillStyle = '#e8dcc0'; g.font = '10px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'bottom';
        g.fillText(Math.round(units * METERS) + ' m · ' + formatWalk(walkSeconds(units)), (X(a[0]) + X(b[0])) / 2, (Y(a[1]) + Y(b[1])) / 2 - 3);
        if (!dashed) {
          // an arrow part of the way along, pointing the way the squad goes
          const ax = X(a[0]), ay = Y(a[1]), bx = X(b[0]), by = Y(b[1]), len = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / len, uy = (by - ay) / len;
          const px = ax + (bx - ax) * 0.68, py = ay + (by - ay) * 0.68;
          g.fillStyle = '#e8dcc0'; g.globalAlpha = 0.9; g.beginPath(); g.moveTo(px + ux * 6, py + uy * 6); g.lineTo(px - ux * 4 - uy * 4.5, py - uy * 4 + ux * 4.5); g.lineTo(px - ux * 4 + uy * 4.5, py - uy * 4 - ux * 4.5); g.closePath(); g.fill(); g.globalAlpha = 1;
        }
      };
      for (const [from, to] of routeEdges(areas)) link(areas[from].center, areas[to].center, false);
      for (const [from, to] of opts.extraLinks ?? []) if (areas[from] && areas[to]) link(areas[from].center, areas[to].center, true);
      areas.forEach((a) => {
        if (a.role !== 'optional' || !route.length) return;
        const near = route.reduce((b, j) => (Math.hypot(areas[j].center[0] - a.center[0], areas[j].center[1] - a.center[1]) < Math.hypot(areas[b].center[0] - a.center[0], areas[b].center[1] - a.center[1]) ? j : b), route[0]);
        link(areas[near].center, a.center, true);
      });
      // objective zones: a filled circle, with a square handle on the selected one to resize it
      areas.forEach((a, i) => {
        if (a.role === 'start') return;
        const col = AREA_ROLES[a.role].color, rz = zoneOf(i) * k;
        g.beginPath(); g.arc(X(a.center[0]), Y(a.center[1]), rz, 0, 6.3); g.fillStyle = col; g.globalAlpha = 0.14; g.fill();
        g.globalAlpha = 0.9; g.strokeStyle = col; g.lineWidth = 1.5; g.stroke(); g.globalAlpha = 1;
        if (i === selected) {
          const hx = X(a.center[0]) + rz, hy = Y(a.center[1]);
          g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 1.5; g.beginPath(); g.rect(hx - 5, hy - 5, 10, 10); g.fill(); g.stroke();
        }
      });
      // the point being placed: where it would go, and the route as it would run through it
      if (adding && ghost) {
        const tpl = POINT_TEMPLATES.find((t) => t.id === adding)!, col = AREA_ROLES[tpl.role].color;
        const gx = X(ghost.p[0]), gy = Y(ghost.p[1]);
        if (tpl.role !== 'optional' && ghost.leg > 0) {
          g.strokeStyle = '#fff'; g.globalAlpha = 0.8; g.lineWidth = 1.5; g.setLineDash([5, 4]);
          path([areas[route[ghost.leg - 1]].center, ghost.p, areas[route[ghost.leg]].center]); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
        }
        g.beginPath(); g.arc(gx, gy, areaZone({ role: tpl.role, center: ghost.p }) * k, 0, 6.3); g.strokeStyle = col; g.globalAlpha = 0.7; g.lineWidth = 1.2; g.stroke(); g.globalAlpha = 1;
        g.beginPath(); g.arc(gx, gy, Math.max(10, 210 * k), 0, 6.3); g.fillStyle = col; g.globalAlpha = 0.6; g.fill(); g.globalAlpha = 1;
        g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.setLineDash([3, 3]); g.stroke(); g.setLineDash([]);
      }
      // the squad at the start: six people, to give the scale a face
      const s0 = route.length ? areas[route[0]] : null;
      if (s0) {
        g.fillStyle = '#8fe0ff';
        for (let n = 0; n < 6; n++) {
          const ang = (n / 6) * 6.283;
          g.beginPath(); g.arc(X(s0.center[0] + Math.cos(ang) * 90), Y(s0.center[1] + Math.sin(ang) * 90), Math.max(1.6, (0.45 / METERS) * k), 0, 6.3); g.fill();
        }
      }
      // targets placed by Protect and Destroy: a diamond, red for enemies and green for friends
      areas.forEach((ar) => (ar.goal?.targets ?? []).forEach((t) => {
        const cx = X(t.at[0]), cy = Y(t.at[1]);
        g.fillStyle = t.owner === '1' ? '#ff5a4a' : '#5fe08a'; g.strokeStyle = '#000'; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(cx, cy - 6); g.lineTo(cx + 6, cy); g.lineTo(cx, cy + 6); g.lineTo(cx - 6, cy); g.closePath(); g.fill(); g.stroke();
      }));
      if (showScale) drawScaleLegend(g, size, k);
    }
    const route = routeIndexes(areas), steps = stepLabels(areas);
    areas.forEach((a, i) => {
      const info = AREA_ROLES[a.role], r = Math.max(9, 210 * k);
      g.fillStyle = info.color; g.globalAlpha = 0.95; g.beginPath(); g.arc(X(a.center[0]), Y(a.center[1]), r, 0, 6.3); g.fill(); g.globalAlpha = 1;
      if (a.locked) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
      if (i === selected && stage === 1) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.setLineDash([3, 3]); g.beginPath(); g.arc(X(a.center[0]), Y(a.center[1]), r + 5, 0, 6.3); g.stroke(); g.setLineDash([]); }
      g.fillStyle = '#000'; g.font = 'bold 12px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(a.role === 'optional' ? info.letter : steps.get(i) ?? String(route.indexOf(i) + 1), X(a.center[0]), Y(a.center[1]));
      g.fillStyle = '#fff'; g.font = '11px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(names()[i], X(a.center[0]), Y(a.center[1]) + r + 3);
      if (stage === 1 && a.role !== 'start') g.fillText(goalChips(opts, a, names()[i]).map((c) => c.icon).join(' '), X(a.center[0]), Y(a.center[1]) + r + 16);
    });
    if (stage === 1 && linkDrag) {
      const a = areas[linkDrag.from].center;
      let over = pickArea(linkDrag.at); if (over < 0) over = footAt(linkDrag.at);
      g.strokeStyle = linking === 'road' ? '#e8dcc0' : '#8fd0ff'; g.lineWidth = 3; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(X(a[0]), Y(a[1]));
      const end = over >= 0 && over !== linkDrag.from ? areas[over].center : linkDrag.at;
      g.lineTo(X(end[0]), Y(end[1])); g.stroke(); g.setLineDash([]);
      if (over >= 0 && over !== linkDrag.from) { g.beginPath(); g.arc(X(areas[over].center[0]), Y(areas[over].center[1]), Math.max(9, 210 * k) + 6, 0, 6.3); g.stroke(); }
    }
    if (stage === 1 && linking && !linkDrag) {
      const msg = linking === 'road' ? 'Extra road: drag from one area to another   ·   right-click a road to remove it   ·   Esc stops' : 'Link: drag from one area to the area that opens after it   ·   right-click a link to remove it   ·   Esc stops';
      g.font = '12px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(10, 10, g.measureText(msg).width + 16, 24);
      g.fillStyle = '#fff'; g.fillText(msg, 18, 22);
    }
    if (stage === 1 && adding) {
      const tpl = POINT_TEMPLATES.find((t) => t.id === adding)!;
      const msg = 'Click the map to place: ' + (armedPiece && armedPiece.template === tpl.id ? armedPiece.icon + ' ' + armedPiece.label : tpl.icon + ' ' + tpl.label) + '   ·   click a street to put it between two points   ·   Esc stops';
      g.font = '12px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(10, 10, g.measureText(msg).width + 16, 24);
      g.fillStyle = '#fff'; g.fillText(msg, 18, 22);
    }
  };

  // editing an area's outline: corners are dragged, added (Shift+click a side or the button) and removed (right-click)
  /** Convex, counter-clockwise, no tiny sides, and the area's centre stays inside. */
  const validShape = (poly: Pt[], center: Pt) => {
    if (poly.length < 3) return false;
    for (let a = 0; a < poly.length; a++) {
      const p0 = poly[a], p1 = poly[(a + 1) % poly.length], p2 = poly[(a + 2) % poly.length];
      if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 96) return false;
      if ((p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0]) < -1) return false;
    }
    return poly.every((a, j) => { const b = poly[(j + 1) % poly.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return ((b[0] - a[0]) * (center[1] - a[1]) - (b[1] - a[1]) * (center[0] - a[0])) / l >= 96; });
  };
  const pickTarget = (p: Pt): { area: number; n: number } | null => {
    for (let ai = 0; ai < areas.length; ai++) {
      const list = areas[ai].goal?.targets ?? [];
      const n = list.findIndex((t) => Math.hypot(t.at[0] - p[0], t.at[1] - p[1]) < half() * 0.022);
      if (n >= 0) return { area: ai, n };
    }
    return null;
  };
  const pickCorner = (p: Pt): { i: number; j: number } | null => {
    if (!mp || selected < 0) return null;
    const poly = mp.territories.territories[selected].poly;
    const j = poly.findIndex((v) => Math.hypot(v[0] - p[0], v[1] - p[1]) < half() * 0.022);
    return j >= 0 ? { i: selected, j } : null;
  };
  /** Keeps the shape as drawn: the sides stay what they are, the roads and gates are worked out again. */
  const commitShape = (i: number) => {
    if (!mp) return;
    const t = mp.territories.territories[i];
    st.polys = { ...(st.polys ?? {}), [i]: t.poly.map((v) => [v[0], v[1]] as Pt) };
    forget(i);
    t.edges.forEach((k, j) => (st.overrides[`${i}:${j}`] = k));
    replan();
  };
  const addCorner = (i: number, j: number, near?: Pt) => {
    if (!mp) return;
    const t = mp.territories.territories[i], a = t.poly[j], b = t.poly[(j + 1) % t.poly.length];
    let u = 0.5;
    if (near) { const ab: Pt = [b[0] - a[0], b[1] - a[1]]; u = Math.max(0.15, Math.min(0.85, ((near[0] - a[0]) * ab[0] + (near[1] - a[1]) * ab[1]) / (ab[0] ** 2 + ab[1] ** 2 || 1))); }
    const q: Pt = [Math.round((a[0] + (b[0] - a[0]) * u) / 32) * 32, Math.round((a[1] + (b[1] - a[1]) * u) / 32) * 32];
    t.poly.splice(j + 1, 0, q); t.edges.splice(j + 1, 0, t.edges[j]);
    commitShape(i);
  };
  const removeCorner = (i: number, j: number) => {
    if (!mp) return;
    const t = mp.territories.territories[i];
    if (t.poly.length <= 3) { toast(editor.container, 'An area needs at least three corners'); return; }
    const next = t.poly.filter((_, n) => n !== j);
    if (!validShape(next, areas[i].center)) { toast(editor.container, 'That corner can\'t go: the area\'s middle would end up outside'); return; }
    t.poly = next; t.edges.splice(j, 1);
    commitShape(i);
  };

  // dragging and picking
  let drag = -1;
  const worldAt = (e: PointerEvent): Pt => { const r = canvas.getBoundingClientRect(), hf = half(); return [((e.clientX - r.left) / r.width) * hf * 2 - hf, hf - ((e.clientY - r.top) / r.height) * hf * 2]; };
  const pickArea = (p: Pt) => areas.findIndex((a) => Math.hypot(a.center[0] - p[0], a.center[1] - p[1]) < half() * 0.035);
  /** The square handle on the east edge of the selected area's objective zone. */
  const zoneHandleAt = (p: Pt) => selected >= 0 && areas[selected].role !== 'start' && Math.hypot(areas[selected].center[0] + zoneOf(selected) - p[0], areas[selected].center[1] - p[1]) < half() * 0.02;
  /** The area whose shape holds the point (the nearest centre if shapes overlap), or -1. */
  const footAt = (p: Pt) => {
    let best = -1, bd = Infinity;
    foot?.territories.territories.forEach((t, i) => {
      if (!inPolygon(p, t.poly)) return;
      const d = Math.hypot(areas[i].center[0] - p[0], areas[i].center[1] - p[1]);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };
  const edgeAt = (p: Pt): { i: number; j: number } | null => {
    if (!mp) return null;
    const reach = half() * 0.018;
    let best: { i: number; j: number } | null = null, bd = reach;
    mp.territories.territories.forEach((t, i) => t.poly.forEach((a, j) => {
      const b = t.poly[(j + 1) % t.poly.length], ab: Pt = [b[0] - a[0], b[1] - a[1]], l2 = ab[0] ** 2 + ab[1] ** 2 || 1;
      const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2));
      const d = Math.hypot(p[0] - (a[0] + ab[0] * u), p[1] - (a[1] + ab[1] * u));
      if (d < bd) { bd = d; best = { i, j }; }
    }));
    return best;
  };
  const territoryAt = (p: Pt) => (mp ? mp.territories.territories.findIndex((t) => t.poly.every((a, j) => { const b = t.poly[(j + 1) % t.poly.length]; return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0; })) : -1);
  const nextKind = (e: EdgeKind) => EDGE_KINDS[(EDGE_KINDS.indexOf(e) + 1) % EDGE_KINDS.length];

  /** The link or extra road nearest the point, if the point is on one. */
  const linkAt = (p: Pt): { a: number; b: number; extra: boolean } | null => {
    let best: { a: number; b: number; extra: boolean } | null = null, bd = half() * 0.016;
    const test = (a: number, b: number, extra: boolean) => {
      const A = areas[a]?.center, B = areas[b]?.center;
      if (!A || !B) return;
      const ab: Pt = [B[0] - A[0], B[1] - A[1]], l2 = ab[0] ** 2 + ab[1] ** 2 || 1;
      const u = Math.max(0, Math.min(1, ((p[0] - A[0]) * ab[0] + (p[1] - A[1]) * ab[1]) / l2));
      const d = Math.hypot(p[0] - (A[0] + ab[0] * u), p[1] - (A[1] + ab[1] * u));
      if (d < bd) { bd = d; best = { a, b, extra }; }
    };
    for (const [a, b] of routeEdges(areas)) test(a, b, false);
    for (const [a, b] of opts.extraLinks ?? []) test(a, b, true);
    return best;
  };
  const removeLinkAt = (p: Pt) => {
    const l = linkAt(p);
    if (!l) return;
    snapshot();
    if (l.extra) { opts.extraLinks = opts.extraLinks!.filter(([x, y]) => !(x === Math.min(l.a, l.b) && y === Math.max(l.a, l.b))); if (!opts.extraLinks.length) delete opts.extraLinks; }
    else { const r = unlinkNeeds(areas, l.a, l.b); if (!r.ok) { undo.pop(); toast(editor.container, r.why); return; } }
    refreshFoot(); redraw(); renderSide();
  };
  const finishLink = (p: Pt) => {
    const d = linkDrag; linkDrag = null;
    if (!d) return;
    let to = pickArea(p); if (to < 0) to = footAt(p);
    if (to < 0 || to === d.from) { redraw(); return; }
    snapshot();
    let r;
    if (linking === 'road') { opts.extraLinks ??= []; r = addExtraRoad(opts.extraLinks, areas, d.from, to); if (!opts.extraLinks.length) delete opts.extraLinks; }
    else r = linkNeeds(areas, d.from, to);
    if (!r.ok) { undo.pop(); toast(editor.container, r.why); redraw(); return; }
    selected = Math.max(d.from, to);
    refreshFoot(); redraw(); renderSide();
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (walk.playing) return;
    const p = worldAt(e);
    if (stage === 1 && linking) {
      let i = pickArea(p); if (i < 0) i = footAt(p);
      if (i >= 0) { linkDrag = { from: i, at: p }; selected = i; canvas.setPointerCapture(e.pointerId); redraw(); }
      return;
    }
    if (stage === 1) {
      if (zoneHandleAt(p)) { snapshot(); zoneDrag = selected; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'ew-resize'; return; }
      let i = pickArea(p);
      if (i < 0) i = footAt(p);
      if (i < 0 && adding) { placePoint(p); return; }
      selected = i;
      if (i >= 0) { snapshot(); drag = i; dragOff = [areas[i].center[0] - p[0], areas[i].center[1] - p[1]]; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; }
      renderSide(); redraw();
    } else if (stage === 2) {
      const tg = pickTarget(p);
      if (tg) { tdrag = tg; selected = tg.area; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; return; }
      const corner = pickCorner(p);
      if (corner && mp) { vdrag = corner; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; return; }
      const edge = edgeAt(p);
      if (edge && mp && e.shiftKey && edge.i === selected) { addCorner(edge.i, edge.j, p); return; }
      if (edge && mp) {
        const t = mp.territories.territories[edge.i];
        t.edges[edge.j] = nextKind(t.edges[edge.j]);
        st.overrides[`${edge.i}:${edge.j}`] = t.edges[edge.j];
        selected = edge.i;
      } else selected = territoryAt(p);
      renderSide(); redraw();
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = worldAt(e);
    if (stage === 2 && tdrag) {
      const t = areas[tdrag.area].goal!.targets![tdrag.n];
      t.at = [Math.round(p[0] / 32) * 32, Math.round(p[1] / 32) * 32];
      redraw();
      return;
    }
    if (stage === 2 && vdrag && mp) {
      const t = mp.territories.territories[vdrag.i], q: Pt = [Math.round(p[0] / 32) * 32, Math.round(p[1] / 32) * 32];
      const next = t.poly.map((v, j) => (j === vdrag!.j ? q : v));
      if (validShape(next, areas[vdrag.i].center)) { t.poly = next; redraw(); }
      return;
    }
    if (stage === 2) {
      const corner = pickCorner(p);
      canvas.style.cursor = corner ? 'move' : 'default';
      const edge = edgeAt(p);
      if (edge?.i !== hoverEdge?.i || edge?.j !== hoverEdge?.j) { hoverEdge = edge; redraw(); }
      if (!corner && edge) canvas.style.cursor = 'pointer';
      return;
    }
    if (stage !== 1) return;
    if (zoneDrag >= 0) {
      const a = areas[zoneDrag];
      (a.goal ??= {}).zone = Math.max(96, Math.min(1600, Math.round(Math.hypot(p[0] - a.center[0], p[1] - a.center[1]) / 32) * 32));
      redraw();
      return;
    }
    if (linkDrag) { linkDrag.at = p; redraw(); return; }
    if (linking) { canvas.style.cursor = 'crosshair'; return; }
    if (adding && drag < 0) {
      const over = zoneHandleAt(p) || pickArea(p) >= 0 || footAt(p) >= 0;
      const tpl = POINT_TEMPLATES.find((t) => t.id === adding)!;
      ghost = over ? null : { p, leg: tpl.role === 'optional' ? 0 : insertionLeg(areas, p).k };
      canvas.style.cursor = over ? 'grab' : 'crosshair';
      redraw();
      return;
    }
    if (drag < 0) { canvas.style.cursor = zoneHandleAt(p) ? 'ew-resize' : pickArea(p) >= 0 || footAt(p) >= 0 ? 'grab' : 'default'; return; }
    const [dhx, dhy] = boundsHalf(opts), cl = (v: number, lim: number) => Math.max(-lim, Math.min(lim, Math.round(v / SNAP) * SNAP));
    areas[drag].center = [cl(p[0] + dragOff[0], dhx - 300), cl(p[1] + dragOff[1], dhy - 300)]; areas[drag].locked = true;
    redraw();
  });
  const release = () => {
    if (zoneDrag >= 0) { zoneDrag = -1; renderSide(); }
    if (tdrag) { tdrag = null; renderSide(); }
    if (vdrag) { const v = vdrag; vdrag = null; commitShape(v.i); }
    if (drag >= 0) renderSide();
    drag = -1; canvas.style.cursor = 'default';
  };
  canvas.addEventListener('contextmenu', (e) => {
    if (stage === 1) {
      e.preventDefault();
      const p = worldAt(e as unknown as PointerEvent);
      let i = pickArea(p);
      if (i < 0) i = footAt(p);
      if (i >= 0) { deletePoint(i); return; }
      removeLinkAt(p);
      return;
    }
    if (stage !== 2 || !mp) return;
    e.preventDefault();
    const c = pickCorner(worldAt(e as unknown as PointerEvent));
    if (c) removeCorner(c.i, c.j);
  });
  canvas.addEventListener('pointerleave', () => { if (ghost) { ghost = null; redraw(); } });
  canvas.addEventListener('pointerup', (e) => { if (linkDrag) finishLink(worldAt(e)); release(); if (linking) canvas.style.cursor = 'crosshair'; });
  canvas.addEventListener('pointercancel', release);
  dialog.tabIndex = -1;
  dialog.addEventListener('keydown', (e) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
    if (stage === 1 && e.key === 'Escape' && (adding || linking)) { adding = null; armedPiece = null; ghost = null; linking = null; linkDrag = null; canvas.style.cursor = 'default'; renderSide(); redraw(); e.stopPropagation(); e.preventDefault(); return; }
    if (stage === 1 && e.key === 'Delete' && selected >= 0 && !typing) { deletePoint(selected); e.preventDefault(); return; }
    if (stage === 1 && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      const last = undo.pop();
      if (last) { const s = JSON.parse(last); Object.assign(opts, s.opts); areas = s.areas; redraw(); renderSide(); }
      e.preventDefault();
    }
  });

  const seg = <T extends string | number>(list: [T, string][], get: () => T, set: (v: T) => void) => {
    const row = h('div.seg');
    const paint = () => row.replaceChildren(...list.map(([v, label]) => h((get() === v ? 'button.active' : 'button') as 'button', { onclick: () => { set(v); paint(); } }, label)));
    paint();
    return row;
  };
  const num = (get: () => number, min: number, max: number, set: (v: number) => void) => {
    const i = h('input', { type: 'number', min, max, value: get() }) as HTMLInputElement;
    i.addEventListener('change', () => { const v = Math.max(min, Math.min(max, parseInt(i.value, 10) || min)); i.value = String(v); set(v); });
    return i;
  };
  const randomSeed = () => Math.floor(Math.random() * 1e6) + 1;

  const reroute = () => {
    const keep = areas.map((a) => (a.locked ? a : ({ ...a, locked: false })));
    const before = routeIndexes(keep).length;
    areas = planRoute(opts, keep);
    if (routeIndexes(areas).length !== before) { for (const a of areas) { delete a.needs; delete a.join; delete a.count; } delete opts.extraLinks; }
    if (opts.setting) applySetting(opts, areas, opts.setting, true);
    st = missionTerritorySettings(areas);
    selected = -1;
  };

  /** Adds a hold goal where there is none, then stretches the holds so the estimate comes to the target. */
  const fitToTarget = () => {
    const target = Math.round((opts.minutes ?? 8) * 60);
    snapshot();
    if (!holdGoals(opts, areas).length) {
      const mid = routeIndexes(areas).filter((i) => areas[i].role !== 'start' && areas[i].role !== 'extract');
      if (!mid.length) return toast(editor.container, 'Nowhere to hold: the route needs a point between the start and the exit');
      addGoal(opts, areas, mid[Math.floor(mid.length / 2)], 'hold');
    }
    const left = fitHolds(opts, areas, target);
    toast(editor.container, left === 0 ? 'Hold times set: the estimate now matches the target'
      : left > 0 ? 'The holds are at their longest: about ' + formatWalk(left) + ' is still missing. Add another Hold or more goals.'
        : 'The holds are at their shortest: about ' + formatWalk(-left) + ' is still over.');
    redraw(); renderSide();
  };

  /** The mission's time: a bar of walking and goals, the total, and the target to fit it to. */
  const routeLength = (): HTMLElement => {
    const est = estimateMission(opts, areas);
    const target = Math.round((opts.minutes ?? 8) * 60);
    const gap = target - est.total;
    const edge = Math.round((opts.size * SKETCH_CELL) / INFANTRY_SPEED);
    const bar = h('div', { style: { display: 'flex', height: '16px', borderRadius: '3px', overflow: 'hidden', background: '#ffffff12', margin: '6px 0' } },
      ...est.segments.filter((s) => s.seconds > 0).map((s) => h('div', {
        title: s.label + ': ' + formatWalk(s.seconds) + (s.guess ? ' (a guess)' : ''),
        style: { flex: String(s.seconds) + ' 0 2px', background: s.kind === 'walk' ? '#a89a7c' : AREA_ROLES[s.role].color, borderRight: '1px solid #00000066', opacity: s.kind === 'walk' ? '0.55' : '0.9' },
      })));
    return h('div.section', {}, h('h3', {}, 'Length'),
      h('div', { style: { fontSize: '13px' } }, h('b', {}, (est.fastest !== undefined ? 'up to about ' : 'about ') + formatWalk(est.total)), h('span.muted', {}, '  walking ' + formatWalk(est.walk) + ' · goals ' + formatWalk(est.goals) + (est.fastest !== undefined ? ' · fastest way ' + formatWalk(est.fastest) : ''))),
      bar,
      h('div.row', {}, h('label', {}, 'Aim for'), num(() => opts.minutes ?? 8, 1, 60, (v) => { opts.minutes = v; renderSide(); }), h('span.muted', {}, 'minutes'),
        Math.abs(gap) <= 20 ? h('span.muted', {}, 'about right') : h('button.primary', { title: 'Stretch or shorten the Hold goals to match', onclick: fitToTarget }, (gap > 0 ? 'Make it longer' : 'Make it shorter') + ' (' + (gap > 0 ? '+' : '−') + formatWalk(Math.abs(gap)) + ')'),
        h('span', { style: { cursor: 'help', opacity: '0.7' }, title: 'Walking edge to edge on this map takes only about ' + formatWalk(edge) + ', so a longer mission comes from its goals: holds, waves and fights. The button changes the hold times, which are exact. Clearing guards (5 s each) and destroying a target (10 s) are guesses, and briefings and scenes are not counted.' }, '?')));
  };

  /** The route's length and how long the squad needs to walk it, for the panel. */
  const routeSummary = () => {
    if (hasBranches(areas)) return 'about ' + formatWalk(estimateMission(opts, areas).walk) + ' on foot';
    const r = routeIndexes(areas);
    let units = 0;
    for (let n = 0; n + 1 < r.length; n++) units += Math.hypot(areas[r[n + 1]].center[0] - areas[r[n]].center[0], areas[r[n + 1]].center[1] - areas[r[n]].center[1]);
    return Math.round(units * METERS) + ' m, about ' + formatWalk(walkSeconds(units)) + ' on foot';
  };

  /** Scale the shape of area i (the hand-drawn one if it has one) from the route view. */
  const resizeFoot = (i: number, f: number) => {
    refreshFoot();
    const c = areas[i].center, hand = st.polys?.[i];
    if (hand) st.polys![i] = hand.map((v) => [Math.round((c[0] + (v[0] - c[0]) * f) / 32) * 32, Math.round((c[1] + (v[1] - c[1]) * f) / 32) * 32] as Pt);
    else st.scales[i] = f < 1 ? Math.max(0.2, st.scales[i] * f) : Math.min(2.5, st.scales[i] * f);
    redraw(); renderSide();
  };

  /** The selected point's goals as removable chips, buttons to add more, its objective zone and its size. */
  const routeGoals = (i: number): HTMLElement => {
    const a = areas[i], name = names()[i];
    const chips = goalChips(opts, a, name);
    const side = a.role === 'optional';
    return h('div.section', {}, h('h3', {}, side ? 'Bonus goals' : 'Goals'),
      side ? h('p.hint', {}, 'A side area is optional: its goals are bonuses, and the player may skip them.') : null,
      ...chips.map((c) => h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', margin: '3px 0', padding: '3px 6px', background: '#ffffff0d', borderRadius: '4px' } },
        h('span', { style: { width: '18px', textAlign: 'center' } }, c.icon),
        h('span', { style: { flex: '1', fontSize: '12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: c.text }, c.text),
        h('button', { title: 'Remove this goal', onclick: () => { snapshot(); removeGoal(areas, i, c.id); redraw(); renderSide(); } }, '×'))),
      chips.length ? null : h('p.hint', {}, 'No goals yet: add one below.'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px', margin: '6px 0' } },
        ...(Object.keys(GOAL_PRESETS) as GoalPreset[]).map((p) => h('button', { title: GOAL_PRESETS[p].hint, onclick: () => { snapshot(); addGoal(opts, areas, i, p); redraw(); renderSide(); } }, GOAL_PRESETS[p].icon + ' ' + GOAL_PRESETS[p].label))),
      h('h4', { style: { margin: '10px 0 4px' } }, 'Zone and size'),
      h('div.row', {}, h('label', {}, 'Objective zone'),
        num(() => Math.round(zoneOf(i) * METERS), 5, 80, (v) => { snapshot(); (a.goal ??= {}).zone = Math.round(v / METERS); redraw(); renderSide(); }), h('span.muted', {}, 'm radius'),
        a.goal?.zone ? h('button', { onclick: () => { delete a.goal!.zone; redraw(); renderSide(); } }, 'Default') : null),
      h('div.row', {}, h('label', {}, 'Footprint'), h('button', { onclick: () => resizeFoot(i, 0.85) }, 'Smaller'), h('button', { onclick: () => resizeFoot(i, 1.18) }, 'Larger')),
      h('p.hint', {}, 'The solid circle is where the goals happen: the capture radius and the place the squad must reach. Drag its square handle to resize it. The dashed shape is the area itself; its sides are set in the next step.'));
  };

  /** Moves to new bounds: the points the planner placed are laid out again for them, the ones placed by hand are kept (pulled inside). */
  const changeBounds = (w: number, h: number) => { snapshot(); setBounds(opts, w, h); reroute(); redraw(); renderSide(); };
  /** Shrinks or grows the map to hold the route with a margin, and centres the route in it. */
  const fitToRoute = () => {
    if (base) { toast(editor.container, 'The size of ' + (base.frame.kind === 'sketch' ? 'your sketch' : 'the open map') + ' is fixed'); return; }
    refreshFoot();
    snapshot();
    const fit = fitBounds(areas, 60);
    shiftLayout(areas, st, fit.shift[0], fit.shift[1]);
    setBounds(opts, fit.width, fit.height);
    selected = -1;
    redraw(); renderSide();
    toast(editor.container, 'The map now fits the route: ' + mapWidth(opts) + ' × ' + mapHeight(opts) + ' cells');
  };
  /** Starts the route over from a recipe: a ready set of points to change. */
  const useRecipe = (id: string) => {
    if (areas.some((a) => a.locked) && !confirm('Replace the route with this recipe? Points you placed by hand are lost (Ctrl+Z brings them back).')) return;
    snapshot();
    areas = recipeAreas(opts, id);
    st = missionTerritorySettings(areas);
    selected = -1; adding = null; ghost = null;
    redraw(); renderSide();
  };
  const recipesSection = (): HTMLElement => h('div.section', {}, h('h3', {}, 'Start from'),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } }, ...RECIPES.map((r) => h('button', { title: r.hint, onclick: () => useRecipe(r.id) }, r.icon + ' ' + r.label))),
    h('div.muted', { style: { fontSize: '12px', marginTop: '4px' } }, 'Every point can be moved, removed or given other goals.'));

  /** Things to look at, in plain words, with a click to select the point they are about; one line when all is well. */
  const issueLines = (): HTMLElement[] => {
    refreshFoot();
    const issues = layoutChecks(opts, areas, foot?.territories.territories.map((t) => t.poly) ?? null);
    return issues.length ? issues.map((i) => h('div', { style: { display: 'flex', gap: '6px', alignItems: 'baseline', margin: '3px 0' } },
      h('span', {}, i.level === 'problem' ? '⚠' : '💡'),
      h('span', { style: { flex: '1', cursor: i.area !== undefined ? 'pointer' : 'default' }, onclick: () => { if (i.area !== undefined) { selected = i.area; renderSide(); redraw(); } } }, i.text),
      i.fix === 'fit' ? h('button', { title: 'Size the map to the route and put the route in the middle', onclick: fitToRoute }, 'Fit map') : null))
      : [h('div', { style: { color: 'var(--ok, #6fcf7f)' } }, '✓ No problems found')];
  };

  /** Cards that fold away: closed, the title carries a one-line summary. The map bounds, route and view start closed. */
  const folded = new Set<string>(['bounds', 'route', 'view']);
  const card = (id: string, title: string, summary: string, ...body: (HTMLElement | null)[]): HTMLElement => {
    const open = !folded.has(id);
    return h('div.section.card', {},
      h('h3.card-head', { onclick: () => { if (open) folded.add(id); else folded.delete(id); renderSide(); } }, (open ? '▾ ' : '▸ ') + title, open ? null : h('span.card-summary', {}, summary)),
      ...(open ? body : []));
  };

  const boundsCard = (): HTMLElement => {
    if (base) return card('bounds', 'Map', base.note, h('div.muted', {}, base.note + '. Its size is fixed.'));
    const w = mapWidth(opts), hgt = mapHeight(opts);
    return card('bounds', 'Map bounds', Math.round(w * CELL_METRES) + ' × ' + Math.round(hgt * CELL_METRES) + ' m',
      seg([[64, 'Small'], [96, 'Medium'], [128, 'Large'], [160, 'Huge']] as [number, string][], () => (w === hgt ? w : 0), (v) => changeBounds(v, v)),
      h('div.row', {}, h('label', {}, 'Width'), num(() => Math.round(w * CELL_METRES), 78, 390, (m) => changeBounds(clampCells(m / CELL_METRES), hgt)), h('span.muted', {}, 'm')),
      h('div.row', {}, h('label', {}, 'Height'), num(() => Math.round(hgt * CELL_METRES), 78, 390, (m) => changeBounds(w, clampCells(m / CELL_METRES))), h('span.muted', {}, 'm')),
      h('div.row', { title: 'Steps of 16 cells, from ' + MIN_CELLS + ' to ' + MAX_CELLS + ', but not more than 160 × 128 together: the engine runs out of terrain pieces above that. The biggest sizes build slowly. The dashed line on the plan is the edge of the playable part; grid lines are 50 m apart.' },
        h('button', { title: 'Shrink or grow the map to just hold the route, with a margin, and put the route in the middle', onclick: fitToRoute }, 'Fit to route'), h('span.muted', {}, w + ' × ' + hgt + ' cells ⓘ')));
  };

  /** What the area is: its size, its shape and what its sides are made of, as one click each. They replace the outline with a ready one. */
  const zoneChanged = () => { if (stage === 2) replan(); else { refreshFoot(); redraw(); renderSide(); } };
  const zoneSection = (i: number): HTMLElement => {
    refreshFoot();
    const plan = stage === 2 && mp ? mp : foot;
    const t = plan?.territories.territories[i];
    if (!t) return h('div');
    const c = areas[i].center, bounds = boundsHalf(opts), k = (opts.size * SKETCH_CELL) / 16384;
    const put = (poly: Pt[]) => { snapshot(); st.polys = { ...(st.polys ?? {}), [i]: poly }; forget(i); zoneChanged(); };
    const ends = (plan?.territories.roads ?? []).flatMap((l) => [l[0], l[l.length - 1]] as Pt[]);
    const setSides = (sd: ZoneSides) => { snapshot(); sideKinds(t.poly, ends, sd, k).forEach((kind, j) => (st.overrides[`${i}:${j}`] = kind)); zoneChanged(); };
    const counts = { wall: 0, rubble: 0, building: 0 };
    for (const e of t.edges) if (e !== 'open') counts[e]++;
    const total = counts.wall + counts.rubble + counts.building;
    const sidesNow: ZoneSides = !total ? 'open' : counts.building >= counts.wall && counts.building >= counts.rubble ? 'buildings' : counts.rubble > counts.wall ? 'rubble' : 'walled';
    const sizeNow = zoneSizeOf(t.poly), hand = !!st.polys?.[i];
    const row = (label: string, ...chips: HTMLElement[]) => h('div', { style: { margin: '6px 0' } },
      h('div', { style: { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', opacity: '0.65', marginBottom: '3px' } }, label),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } }, ...chips));
    const chip = (text: string, title: string, active: boolean, go: () => void) => h((active ? 'button.active' : 'button') as 'button', { title, onclick: go }, text);
    return h('div', {},
      row('Size', ...(Object.keys(ZONE_SIZES) as ZoneSize[]).map((z) => chip(ZONE_SIZES[z].label, ZONE_SIZES[z].hint, sizeNow === z, () => put(resizeZone(t.poly, c, z, bounds))))),
      row('Shape', ...(Object.keys(ZONE_SHAPES) as ZoneShape[]).map((z) => chip(ZONE_SHAPES[z].icon + ' ' + ZONE_SHAPES[z].label, ZONE_SHAPES[z].hint, false, () => put(reshapeZone(t.poly, c, z, bounds)))),
        hand ? chip('🎲 Auto', 'Back to the shape the generator makes', false, () => { snapshot(); if (st.polys) delete st.polys[i]; forget(i); zoneChanged(); }) : chip('🎲 Reshape', 'Another generated shape', false, () => { snapshot(); st.seeds[i] = randomSeed(); forget(i); zoneChanged(); })),
      row('Sides', ...(Object.keys(ZONE_SIDES) as ZoneSides[]).map((z) => chip(ZONE_SIDES[z].icon + ' ' + ZONE_SIDES[z].label, ZONE_SIDES[z].hint, sidesNow === z, () => setSides(z)))));
  };

  /** What an area waits for. Shown for a route area after the start: the areas before it as chips, and with several the rule. */
  const needsSection = (i: number): HTMLElement | null => {
    const a = areas[i], route = routeIndexes(areas), pos = route.indexOf(i);
    if (pos <= 0 || a.role === 'optional') return null;
    const steps = stepLabels(areas), names0 = names(), now = needsOf(areas, i);
    const earlier = route.slice(0, pos);
    const setNeeds = (list: number[]) => {
      if (!list.length) return;
      snapshot();
      const sorted = [...new Set(list)].sort((x, y) => x - y);
      if (sorted.length === 1 && sorted[0] === route[pos - 1]) { delete a.needs; delete a.join; } else a.needs = sorted;
      if (sorted.length < 2) delete a.join;
      if (stage === 2) replan(); else { refreshFoot(); redraw(); renderSide(); }
    };
    const chip = (j: number) => h((now.includes(j) ? 'button.active' : 'button') as 'button', { title: 'Opens after ' + names0[j] + ' is done', onclick: () => setNeeds(now.includes(j) ? now.filter((n) => n !== j) : [...now, j]) }, (steps.get(j) ?? '') + ' ' + names0[j]);
    const dec = hasBranches(areas) ? decompose(areas, names0) : null;
    const mine = dec?.problems.filter((p) => p.area === i) ?? [];
    return h('div', { style: { margin: '6px 0' } },
      h('div', { style: { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', opacity: '0.65', marginBottom: '3px' } }, 'Opens after'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } }, ...earlier.map(chip)),
      now.length >= 2 ? h('div.seg', { style: { marginTop: '6px' } },
        h((a.join !== 'any' && a.count === undefined ? 'button.active' : 'button') as 'button', { title: 'Every one of them has to be done first, in any order', onclick: () => { snapshot(); delete a.join; delete a.count; renderSide(); redraw(); } }, 'All of them'),
        ...(now.length >= 3 ? [h((a.join !== 'any' && a.count !== undefined ? 'button.active' : 'button') as 'button', { title: 'A number of them is enough: the rest can be skipped', onclick: () => { snapshot(); delete a.join; a.count = Math.max(2, now.length - 1); renderSide(); redraw(); } }, 'Some of them')] : []),
        h((a.join === 'any' ? 'button.active' : 'button') as 'button', { title: 'The player picks a way: the first one entered is the one taken, the others are skipped', onclick: () => { snapshot(); a.join = 'any'; delete a.count; renderSide(); redraw(); } }, 'Any one')) : null,
      now.length >= 3 && a.join !== 'any' && a.count !== undefined ? h('div.row', { style: { marginTop: '6px' } }, h('label', {}, 'At least'), num(() => Math.min(a.count ?? now.length, now.length - 1), 2, now.length - 1, (v) => { snapshot(); a.count = v; renderSide(); redraw(); }), h('span.muted', {}, 'of ' + now.length)) : null,
      ...mine.map((p) => h('div', { style: { color: '#ffb070', marginTop: '4px' } }, '⚠ ' + p.text)));
  };

  /** The setting: names the places and chooses the architecture and the ground. */
  const settingSection = (): HTMLElement => h('div.section', {}, h('h3', {}, 'Setting'),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } },
      ...SETTING_IDS.map((id) => h((opts.setting === id ? 'button.active' : 'button') as 'button', { title: SETTINGS[id].hint, onclick: () => { snapshot(); applySetting(opts, areas, id, !!base); refreshFoot(); boCache = null; redraw(); renderSide(); } }, SETTINGS[id].icon + ' ' + SETTINGS[id].label)),
      ...(opts.setting ? [h('button', { title: 'Forget the setting and the place names it gave', onclick: () => { snapshot(); clearSetting(opts, areas); boCache = null; redraw(); renderSide(); } }, '× None')] : [])),
    opts.setting ? h('div.muted', { style: { marginTop: '4px' } }, SETTINGS[opts.setting].hint) : h('div.muted', { style: { marginTop: '4px' } }, 'Names the places and picks the architecture.'));

  /** A place's own name, and what kind of place it is (some have a building of their own). */
  const identitySection = (i: number): HTMLElement => {
    const a = areas[i];
    const input = h('input', { type: 'text', value: a.name ?? '', placeholder: AREA_ROLES[a.role].label, style: { width: '100%' } }) as HTMLInputElement;
    input.addEventListener('change', () => { snapshot(); setAreaName(a, input.value); boCache = null; renderSide(); redraw(); });
    const chip = (text: string, title: string, active: boolean, go: () => void) => h((active ? 'button.active' : 'button') as 'button', { title, onclick: go }, text);
    const pick = (id: string | null) => { snapshot(); setAreaPlace(a, id); boCache = null; refreshFoot(); redraw(); renderSide(); };
    return h('div', { style: { margin: '6px 0' } },
      h('div', { style: { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', opacity: '0.65', marginBottom: '3px' } }, 'Name'), input,
      h('div', { style: { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', opacity: '0.65', margin: '6px 0 3px' } }, 'Place'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } },
        chip('Open', 'Nothing of its own: just the plot', !a.place, () => pick(null)),
        ...placesFor(a.role).map((p) => chip(p.icon + ' ' + p.label, p.hint, a.place === p.id, () => pick(p.id)))));
  };

  /** One line on what to do next, how far along the mission is, and a button when there is something to press. */
  const guideSection = (): HTMLElement => {
    const polys = foot?.territories.territories.map((t) => t.poly) ?? null, step = nextStep(opts, areas, polys, !!base), list = checklist(opts, areas, polys, !!base);
    const act = (): HTMLElement | null => {
      switch (step.action) {
        case 'goals': case 'fix': return step.area !== undefined ? h('button', { onclick: () => { selected = step.area!; renderSide(); redraw(); } }, 'Show me') : null;
        case 'length': return h('button', { onclick: () => fitToTarget() }, 'Make it longer');
        case 'between': return h('button', { onclick: () => toStage(2) }, 'Go to Areas →');
        case 'review': return base ? null : h('button', { onclick: () => setView('blockout') }, '🏘 Show the blockout');
        default: return null;
      }
    };
    const button = act();
    return h('div.section', { style: { background: '#ffffff0a', border: '1px solid #ffffff18', borderRadius: '6px', padding: '8px 10px' } },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, h('b', {}, 'Next'),
        h('span', { style: { marginLeft: 'auto', display: 'flex', gap: '3px', alignItems: 'center' } }, ...list.map((c) => h('span', { title: c.label + (c.done ? ': done' : ''), style: { display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: c.done ? '#6fcf7f' : '#ffffff30' } })), h('span.muted', { style: { marginLeft: '4px' } }, list.filter((c) => c.done).length + ' of ' + list.length))),
      h('div', { style: { margin: '4px 0 6px' } }, step.text), ...(button ? [button] : []));
  };

  /** The flowchart played through by itself, and the layout checked: the way of knowing the mission works before building it. */
  const proofLines = (): HTMLElement[] => {
    if (!foot) return [];
    try {
      const proof = proveMission(opts, areas, foot.territories.territories.map((t) => t.poly), draftMission(opts, foot));
      return [h('div', { style: { margin: '6px 0 2px', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', opacity: '0.65' } }, 'Proof'),
        ...proof.items.slice(0, 3).map((i) => h('div', { style: { color: i.ok ? '' : '#ffb070' } }, (i.ok ? '✓ ' : '⚠ ') + i.text))];
    } catch { return []; }
  };
  /** Before building: when the proof finds something, ask. */
  const proofOk = (): boolean => {
    refreshFoot();
    if (!foot) return true;
    try {
      const proof = proveMission(opts, areas, foot.territories.territories.map((t) => t.poly), draftMission(opts, foot));
      return proof.ok || confirm('The check found problems:\n' + proof.items.filter((i) => !i.ok).map((i) => '• ' + i.text).join('\n') + '\n\nBuild anyway?');
    } catch { return true; }
  };

  /** For a side area: what finishing it gives. "Weaker finale" switches off one wave lane of the last hold. */
  const givesSection = (i: number): HTMLElement | null => {
    if (areas[i].role !== 'optional') return null;
    const on = weakensFinale(areas, i), hold = lastHold(areas);
    const lanes = hold >= 0 ? (foot ?? mp)?.lanes.filter((l) => l.area === hold).length : 0;
    const set = (v: boolean) => { snapshot(); const why = setWeakensFinale(opts, areas, i, v, lanes || 2); if (why) { undo.pop(); toast(editor.container, why); return; } if (stage === 2) replan(); else { refreshFoot(); redraw(); renderSide(); } };
    return h('div', { style: { margin: '6px 0' } },
      h('div', { style: { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', opacity: '0.65', marginBottom: '3px' } }, 'When it is done'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } },
        h((!on ? 'button.active' : 'button') as 'button', { title: 'Only a bonus', onclick: () => set(false) }, 'Just a bonus'),
        h((on ? 'button.active' : 'button') as 'button', { title: hold < 0 ? 'Add a hold to the route first' : 'The last hold faces one lane of waves less', onclick: () => set(true) }, '🛡 Weaker finale')));
  };

  /** The selected area: its job (as chips) and what it looks like. */
  const areaSection = (): HTMLElement => {
    const sel = selected >= 0 ? areas[selected] : null;
    if (!sel) return h('div.section', {}, h('h3', {}, 'Area'), h('div.muted', {}, 'Click an area on the map to set what it is and how it looks.'));
    const fixed = sel.role === 'start' || sel.role === 'extract';
    return h('div.section', {}, h('h3', {}, `Area: ${names()[selected]}`),
      fixed ? h('div.muted', {}, AREA_ROLES[sel.role].label + ': the first and last areas are fixed') : h('div.seg', {}, ...MIDDLE_ROLES.map((r) => h((sel.role === r ? 'button.active' : 'button') as 'button', { title: AREA_ROLES[r].hint, onclick: () => { snapshot(); sel.role = r; sel.locked = true; renderSide(); redraw(); } }, AREA_ROLES[r].label))),
      identitySection(selected),
      ...(areas[selected].role !== 'start' && areas[selected].role !== 'extract' ? [h('div', { style: { margin: '4px 0' } }, h('button', { title: 'Keep this place, its goals and its size as a set piece you can drop onto any plan', onclick: () => { const poly = (foot ?? mp)?.territories.territories[selected]?.poly; storeSaved([...loadSaved(), pieceFromArea(areas, selected, areas[selected].name ?? names()[selected], poly)]); toast(editor.container, 'Kept as a set piece: find it under Set pieces'); renderSide(); } }, '⭐ Keep as a set piece'))] : []),
      needsSection(selected),
      givesSection(selected),
      zoneSection(selected));
  };

  const renderRouteSide = () => {
    const sel = selected >= 0 ? areas[selected] : null;
    const route = routeIndexes(areas);
    side.replaceChildren(
      guideSection(),
      ...(base ? [baseNote()] : []),
      ...(entry === 'objectives' ? [editObjectives()] : []),
      settingSection(),
      recipesSection(),
      h('div.section', {}, h('h3', {}, 'Add points'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } },
          ...POINT_TEMPLATES.map((t) => h((adding === t.id ? 'button.active' : 'button') as 'button', { title: t.hint, onclick: () => { armedPiece = null; adding = adding === t.id ? null : t.id; ghost = null; linking = null; linkDrag = null; renderSide(); redraw(); } }, t.icon + ' ' + t.label))),
        h('div', { style: { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', opacity: '0.65', margin: '8px 0 3px' } }, 'Set pieces'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } },
          ...[...SET_PIECES, ...loadSaved()].map((p) => h('span', { style: { display: 'inline-flex', gap: '1px' } },
            h((armedPiece?.id === p.id ? 'button.active' : 'button') as 'button', { title: p.hint, onclick: () => { if (armedPiece?.id === p.id) { armedPiece = null; adding = null; } else { armedPiece = p; adding = p.template; } ghost = null; linking = null; linkDrag = null; renderSide(); redraw(); } }, p.icon + ' ' + p.label),
            p.custom ? h('button', { title: 'Forget this set piece', onclick: () => { storeSaved(loadSaved().filter((x) => x.id !== p.id)); if (armedPiece?.id === p.id) { armedPiece = null; adding = null; } renderSide(); } }, '×') : null))),
        h('div.muted', { style: { marginTop: '4px' } }, adding ? 'Click the map to place it · Esc stops' : linking ? 'Drag from one area to another · right-click a link removes it · Esc stops' : 'Pick a type, then click the map. Right-click removes a point.'),
        h('div', { style: { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', opacity: '0.65', margin: '8px 0 3px' } }, 'Link areas'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } },
          h((linking === 'needs' ? 'button.active' : 'button') as 'button', { title: 'Drag from one area to the area that opens after it: makes a fork or a merge. Right-click a link to remove it.', onclick: () => { linking = linking === 'needs' ? null : 'needs'; adding = null; armedPiece = null; ghost = null; linkDrag = null; canvas.style.cursor = linking ? 'crosshair' : 'default'; renderSide(); redraw(); } }, '↔ Opens after'),
          h((linking === 'road' ? 'button.active' : 'button') as 'button', { title: 'Drag from one area to another to add a road between them that changes nothing about the order: a flank, a loop, a way round.', onclick: () => { linking = linking === 'road' ? null : 'road'; adding = null; armedPiece = null; ghost = null; linkDrag = null; canvas.style.cursor = linking ? 'crosshair' : 'default'; renderSide(); redraw(); } }, '🛣 Extra road'))),
      areaSection(),
      ...(sel && sel.role !== 'start' ? [routeGoals(selected)] : []),
      routeLength(),
      boundsCard(),
      card('route', 'Route', opts.areas + ' areas' + (opts.side ? ', ' + opts.side + ' side' : ''),
        h('div.row', {}, h('label', {}, 'Areas'), num(() => opts.areas, MIN_AREAS, MAX_AREAS, (v) => { snapshot(); opts.areas = v; reroute(); redraw(); renderSide(); }), h('span.muted', {}, `${MIN_AREAS} to ${MAX_AREAS}`)),
        h('div.row', {}, h('label', {}, 'Side areas'), num(() => opts.side, 0, 3, (v) => { snapshot(); opts.side = v; reroute(); redraw(); renderSide(); })),
        h('div.row', {}, h('button.primary', { onclick: () => { snapshot(); opts.seed = randomSeed(); reroute(); redraw(); renderSide(); } }, '🎲 Suggest a layout'), h('button', { onclick: () => { snapshot(); areas.forEach((a) => (a.locked = false)); redraw(); renderSide(); } }, 'Unlock all')),
        h('div.muted', {}, 'A placed area (white ring) stays put when you suggest again.')),
      card('view', 'View', showScale ? 'scale shown' : 'scale hidden',
        h('div.row', {}, h('label', {}, 'Show scale'), h('input', { type: 'checkbox', checked: showScale, onchange: (e: Event) => { showScale = (e.target as HTMLInputElement).checked; redraw(); } }),
          h('span.muted', {}, 'person, car, building, street'))),
      h('div.section', {}, h('h3', {}, 'Ready?'),
        h('div', { style: { margin: '2px 0 6px' } }, `${route.length} areas · ${routeSummary()}`),
        hasBranches(areas) ? h('div.muted', { style: { margin: '0 0 6px' } }, describeStructure(areas, names())) : null,
        ...issueLines(),
        ...proofLines(),
        h('button.primary.big', { style: { marginTop: '8px' }, onclick: () => toStage(base ? 3 : 2) }, base ? 'Continue to the mission →' : 'Continue to areas →')),
    );
  };

  const replan = () => {
    try { mp = planMission(opts, areas, st); } catch (e) { toast(editor.container, String((e as Error).message ?? e)); }
    renderSide(); redraw();
  };
  const forget = (i: number) => { for (const key of Object.keys(st.overrides)) if (key.startsWith(`${i}:`)) delete st.overrides[key]; };
  const regionStats = (i: number) => {
    const poly = mp!.territories.territories[i].poly, xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]);
    return `${Math.round((Math.max(...xs) - Math.min(...xs)) * METERS)} × ${Math.round((Math.max(...ys) - Math.min(...ys)) * METERS)} m`;
  };
  /** Names of everything the map will hold, for the pickers in the area panel. */
  const markerNames = () => (mp ? [...new Set(missionMarkers(opts, mp).map((m) => String(m.params?.name ?? '')).filter(Boolean))] : []);
  /** The flowchart stage that carries an area's objectives (a defence's hold stage). */
  const stageIdOf = (i: number) => (areas[i].role === 'defend' ? `s_${areaId(i)}h` : `s_${areaId(i)}`);
  /** The selected area: its job, its shape and what the mission asks of the player there. */
  const areaPanel = (sel: number) => {
    const a = areas[sel], name = names()[sel], as = areaSettings(opts, a), hand = !!st.polys?.[sel];
    const field = (label: string, value: string, placeholder: string, set: (v: string) => void) => {
      const i = h('input', { type: 'text', value, placeholder, style: { width: '100%' } }) as HTMLInputElement;
      i.addEventListener('change', () => set(i.value));
      return h('div', { style: { margin: '4px 0' } }, h('label', { style: { display: 'block', fontSize: '11px', opacity: '0.7' } }, label), i);
    };
    const numField = (label: string, value: number, min: number, max: number, set: (v: number) => void) => h('div.row', {}, h('label', {}, label), num(() => value, min, max, set));
    const setGoal = (patch: Partial<NonNullable<MissionArea['goal']>>) => { a.goal = { ...(a.goal ?? {}), ...patch }; };
    const fixed = a.role === 'start' || a.role === 'extract';
    const lanes = mp?.lanes.filter((l) => l.area === sel).length ?? 0;
    return h('div', {},
      h('p.hint', {}, AREA_ROLES[a.role].hint),
      fixed ? null : h('div.seg', {}, ...MIDDLE_ROLES.map((r) => h((a.role === r ? 'button.active' : 'button') as 'button', { onclick: () => { a.role = r; a.locked = true; st = missionTerritorySettings(areas, st); forget(sel); replan(); } }, AREA_ROLES[r].label))),
      zoneSection(sel),
      h('h4', { style: { margin: '10px 0 4px' } }, 'Shape'),
      h('p.hint', {}, `About ${regionStats(sel)}${hand ? ', shaped by hand' : ''}. Drag a white corner. Shift+click a side or use the button to add one; right-click a corner to remove it.`),
      h('div.row', {},
        h('button', { onclick: () => { addCorner(sel, mp!.territories.territories[sel].poly.reduce((best, v, j, p) => (Math.hypot(p[(j + 1) % p.length][0] - v[0], p[(j + 1) % p.length][1] - v[1]) > Math.hypot(p[(best + 1) % p.length][0] - p[best][0], p[(best + 1) % p.length][1] - p[best][1]) ? j : best), 0)); } }, '+ Corner'),
        h('button', { onclick: () => { if (st.polys) delete st.polys[sel]; st.seeds[sel] = randomSeed(); forget(sel); replan(); } }, '🎲 Reshape'),
        hand ? h('button', { onclick: () => { if (st.polys) delete st.polys[sel]; forget(sel); replan(); } }, 'Back to generated') : null),
      h('div.row', {},
        h('button', { onclick: () => { resize(sel, 0.85); } }, 'Smaller'),
        h('button', { onclick: () => { resize(sel, 1.18); } }, 'Larger')),
      h('p.hint', {}, `Sides: ${mp!.territories.territories[sel].edges.map((e) => EDGE_INFO[e].label.split(' ')[0].toLowerCase()).join(', ')}.`),
      a.role === 'start' ? h('p.hint', {}, 'The squad begins here. Nothing to set.') : h('div', {},
        h('h4', { style: { margin: '10px 0 4px' } }, 'Goal'),
        a.role === 'optional' ? null : field('Message when it starts', a.goal?.briefing ?? '', 'Generated briefing', (v) => setGoal({ briefing: v })),
        a.role === 'defend' ? h('div', {},
          numField('Hold (s)', as.seconds, 10, 3600, (v) => setGoal({ seconds: v })),
          numField('Wave size', as.waveSize, 1, 40, (v) => setGoal({ waveSize: v })),
          h('p.hint', {}, `${lanes} lane${lanes === 1 ? '' : 's'} of enemies come in.`)) : null,
        a.role === 'objective' ? h('div', {}, numField('Guards', as.guards, 0, 30, (v) => setGoal({ guards: v })), numField('Capture (s)', as.captureTime, 1, 300, (v) => setGoal({ captureTime: v }))) : null,
        a.role === 'infiltrate' || a.role === 'optional' ? numField('Guards', as.guards, 0, 30, (v) => setGoal({ guards: v })) : null,
        a.role === 'optional' ? h('p.hint', {}, 'A side area is off the route: add bonus objectives below to make it a branch with a reward.') : null,
        areaGoalPanel({
          opts, areas, index: sel, name, names: markerNames(), scenes: (editor.mission?.scenes ?? []).map((sc) => ({ id: sc.id, name: sc.name })),
          refresh: () => renderSide(), changed: () => redraw(),
          openFlow: openFlow && editor.mission?.stages.some((x) => x.id === stageIdOf(sel)) ? () => { close(); openFlow(stageIdOf(sel)); } : undefined,
        })));
  };
  /** Scale an area's outline about its middle: the hand-drawn one if it has one, else the generated size. */
  const resize = (i: number, f: number) => {
    const c = areas[i].center, hand = st.polys?.[i];
    if (hand) { st.polys![i] = hand.map((v) => [Math.round((c[0] + (v[0] - c[0]) * f) / 32) * 32, Math.round((c[1] + (v[1] - c[1]) * f) / 32) * 32] as Pt); }
    else st.scales[i] = f < 1 ? Math.max(0.2, st.scales[i] * f) : Math.min(2.5, st.scales[i] * f);
    forget(i); replan();
  };
  /** Changes the "between the areas" settings (null: nothing is built there) and shows them. */
  const setBetween = (patch: Partial<BetweenSettings> | null) => {
    if (patch === null) delete opts.between;
    else opts.between = { ...(opts.between ?? { style: 'scattered' as BetweenStyle }), ...patch };
    redraw(); renderSide();
  };
  const betweenSection = (): HTMLElement => {
    const b = opts.between, set = b ? resolveBetween(b) : null;
    const slider = (value: number, onChange: (v: number) => void) => {
      const r = h('input', { type: 'range', min: 0, max: 100, value: Math.round(value * 100), style: { flex: '1' } }) as HTMLInputElement;
      r.addEventListener('change', () => onChange(Number(r.value) / 100));
      return r;
    };
    const pick = <T extends string>(options: [T | '', string][], value: T | '', onChange: (v: T | '') => void) => {
      const s = h('select', {}, ...options.map(([v, label]) => h('option', { value: v }, label))) as HTMLSelectElement;
      s.value = value;
      s.addEventListener('change', () => onChange(s.value as T | ''));
      return s;
    };
    return h('div.section', {}, h('h3', {}, 'Between the areas'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } },
        h((!b ? 'button.active' : 'button') as 'button', { title: 'Nothing is built: bare ground', onclick: () => setBetween(null) }, 'Nothing'),
        ...(Object.keys(BETWEEN_STYLES) as BetweenStyle[]).map((s) => h((b?.style === s ? 'button.active' : 'button') as 'button', {
          title: BETWEEN_STYLES[s].hint,
          onclick: () => { opts.between = { style: s, ...(b?.architecture ? { architecture: b.architecture } : {}) }; redraw(); renderSide(); },
        }, BETWEEN_STYLES[s].label))),
      b && set ? h('div', {},
        h('p.hint', {}, BETWEEN_STYLES[b.style].hint + '. Shown on the plan in grey; trees in green.'),
        h('div.row', {}, h('label', {}, 'Buildings'), slider(set.density, (v) => setBetween({ density: v })), h('span.muted', {}, Math.round(set.density * 100) + '%')),
        h('div.row', {}, h('label', {}, 'Trees'), slider(set.trees, (v) => setBetween({ trees: v })), h('span.muted', {}, Math.round(set.trees * 100) + '%')),
        h('div.row', {}, h('label', {}, 'Floors'),
          num(() => set.floors[0], 1, 8, (v) => setBetween({ floors: [v, Math.max(v, set.floors[1])] })), h('span.muted', {}, 'to'),
          num(() => set.floors[1], 1, 8, (v) => setBetween({ floors: [Math.min(set.floors[0], v), v] }))),
        h('div.row', {}, h('label', {}, 'Style'),
          pick([['', 'Mixed (default)'], ...(Object.entries(ARCHITECTURES).map(([k, v]) => [k, v.label])) as [string, string][]], b.architecture ?? '', (v) => setBetween({ architecture: (v || undefined) as BetweenSettings['architecture'] }))),
        h('div.row', {}, h('label', {}, 'Detail'),
          pick([['filler', 'Plain (cheap)'], ['medium', 'Medium'], ['high', 'Full (heavy)']] as [string, string][], b.detail ?? 'filler', (v) => setBetween({ detail: (v || undefined) as BetweenSettings['detail'] }))),
        h('div.row', {}, h('label', {}, 'Ground'),
          pick([['', 'Style default'], ['grass', 'Grass'], ['dirt', 'Dirt'], ['paved', 'Paving']] as [string, string][], b.ground ?? '', (v) => setBetween({ ground: (v || undefined) as BetweenSettings['ground'] }))),
        (() => {
          const layout = mp ? betweenLayout({ polys: mp.territories.territories.map((t) => t.poly), roads: mp.roads }, opts.size, boundsHalf(opts), b, betweenSeed(opts)) : null;
          const brushes = estimateBrushes(mapWidth(opts) * mapHeight(opts), layout, b);
          const heavy = brushes > BRUSH_COMFORT;
          if (layout?.capped) return h('p.hint', { style: { color: '#ffb070' } }, (layout.cap === 0 ? 'No buildings between the areas on a map this big: with them the lighting step of the compile failed in tests. Make the map 128 × 128 cells or smaller to add them.' : 'Capped at ' + layout.cap.toLocaleString() + ' building cells: more made the lighting step of the compile fail in tests.') + ' About ' + brushes.toLocaleString() + ' brushes.');
          return h('p.hint', { style: { color: heavy ? '#ffb070' : '' } }, 'Build size: about ' + brushes.toLocaleString() + ' brushes' + (heavy ? '. That is more than the engine takes comfortably (about ' + BRUSH_COMFORT.toLocaleString() + '): lower the buildings, use plain detail or make the map smaller.' : ', comfortable for the engine.'));
        })(),
        h('p.hint', {}, 'Floors and building style are the whole map\'s, the areas included. Buildings keep clear of the areas, the roads and the edge of the map.'))
        : h('p.hint', {}, 'The areas are built by the generator; this decides what fills the rest. Pick a style to see it on the plan.'));
  };

  const renderAreasSide = () => {
    const counts: Record<string, number> = {};
    mp?.territories.territories.forEach((t) => t.edges.forEach((e) => (counts[e] = (counts[e] ?? 0) + 1)));
    const sel = selected >= 0 && mp ? selected : -1;
    side.replaceChildren(
      h('div.section', {}, h('h3', {}, 'Sides'),
        h('p.hint', {}, 'Click a side on the plan to change it: wall, buildings, rubble, open. Gates sit where the route comes in; compounds are closed in, defences stay open for their lanes.'),
        ...EDGE_KINDS.map((k) => h('div.row', {}, h('span', { style: { display: 'inline-block', width: '22px', height: '8px', background: EDGE_INFO[k].color, borderRadius: '2px', marginRight: '8px' } }), h('label', {}, EDGE_INFO[k].label), h('span.muted', {}, String(counts[k] ?? 0))))),
      betweenSection(),
      h('div.section', {}, h('h3', {}, 'Enclosure'),
        (() => {
          const r = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: st.enclosure }) as HTMLInputElement;
          r.addEventListener('change', () => { st = missionTerritorySettings(areas, { ...st, enclosure: Number(r.value) }); replan(); });
          return r;
        })(),
        h('button', { onclick: () => { st = missionTerritorySettings(areas, { ...st, seeds: areas.map(randomSeed), overrides: {} }); replan(); } }, '🎲 Reroll all shapes')),
      h('div.section', {}, h('h3', {}, sel >= 0 ? `Area: ${names()[sel]}` : 'Area'),
        sel < 0 ? h('p.hint', {}, 'Click inside an area to select it (it is outlined). The purple arrows are enemy lanes.') : areaPanel(sel)),
      h('div.section', {}, h('h3', {}, 'Next'),
        h('div.row', {}, h('button', { onclick: () => toStage(1) }, '← Route'), h('button.primary', { onclick: () => toStage(3) }, 'Continue to mission →'))),
    );
  };

  /** Puts the layout into the editor as a sketch (named sp_… if it isn't yet); false if it could not be built or the user declined. */
  const useLayout = (): boolean => {
    if (!mp) return false;
    if (base) {
      if (base.frame.kind === 'map') return applyToMap();
      const sk = editor.sketch;
      if (!sk || sk.w !== base.frame.w || sk.h !== base.frame.h) { toast(editor.container, 'Your sketch has changed since this plan was started: choose "Use my sketch" again.'); return false; }
      editor.sketch = applyMissionToSketch(sk, markersForSketch(opts, mp, base.frame), draftMission(opts, mp));
      return true;
    }
    if (editor.dirty && !confirm('Replace the sketch in the editor with this layout?')) return false;
    try {
      const r = generateMissionLayout(opts, mp);
      editor.sketch = r.sketch;
      if (!/^sp_/i.test(editor.mapName)) editor.mapName = 'sp_untitled.vmf';
    } catch (e) { toast(editor.container, String((e as Error).message ?? e)); return false; }
    return true;
  };

  const renderMissionSide = () => {
    const list = h('div', { style: { fontSize: '12px', lineHeight: '1.6' } });
    const outline = h('div', { style: { fontSize: '12px', lineHeight: '1.5' } });
    const paint = () => { list.replaceChildren(...(mp ? describeMission(opts, mp) : []).map((t) => h('div', {}, t))); paintOutline(); };
    /** Every stage of the draft in order, with what the flowchart checker finds; click one to edit its area. */
    const paintOutline = () => {
      if (!mp) return;
      const g = draftMission(opts, mp);
      let issues: { severity: string; text: string; stage?: string }[] = [];
      try { issues = checkMission(g, { entities: markerEntities(missionMarkers(opts, mp)) } as unknown as VmfDocument); } catch { /* the checker needs the real map for some checks */ }
      const rows = g.stages.map((st, n) => {
        const own = issues.filter((x) => x.stage === st.id);
        const area = Number(/^s_a(d+)/.exec(st.id)?.[1] ?? 0) - 1;
        return h('div', { style: { padding: '3px 0', borderTop: '1px solid #ffffff14', cursor: area >= 0 ? 'pointer' : 'default' }, title: area >= 0 ? 'Edit this area' : '', onclick: () => { if (area >= 0) { toStage(2); selected = area; renderSide(); redraw(); } } },
          h('b', {}, `${n + 1}. ${st.title}`), h('span', { style: { opacity: '0.7' } }, st.objectives.length ? ' · ' + st.objectives.map((o) => o.text).join('; ') : ''),
          ...own.map((x) => h('div', { style: { color: x.severity === 'error' ? '#ff8a7a' : '#ffd070' } }, x.text)));
      });
      const general = issues.filter((x) => !x.stage || !g.stages.some((st) => st.id === x.stage));
      outline.replaceChildren(...rows, ...general.map((x) => h('div', { style: { color: x.severity === 'error' ? '#ff8a7a' : '#ffd070' } }, x.text)),
        h('p.hint', {}, issues.length ? 'Checks run on a stand-in for the map: the full check runs in Mission flow once the map is generated.' : 'No problems found in the draft.'));
    };
    paint();
    side.replaceChildren(
      h('div.section', {}, h('h3', {}, 'Enemy'),
        seg(Object.entries(ENEMY_KINDS) as [EnemyKind, string][], () => opts.enemy, (v) => { opts.enemy = v; }),
        h('p.hint', {}, 'Guards and waves. Mixed alternates by area.')),
      h('div.section', {}, h('h3', {}, 'Upgrades'),
        seg([[1, 'One per area'], [0, 'None']] as [number, string][], () => (opts.unlocks === false ? 0 : 1), (v) => { opts.unlocks = v === 1; }),
        h('p.hint', {}, 'The squad starts without shotgun, grenades, AR2 and steady position; each area you finish unlocks the next, with a message. Edit the gates in Mission flow.')),
      h('div.section', {}, h('h3', {}, 'Defences'),
        h('div.row', {}, h('label', {}, 'Hold (s)'), num(() => opts.defendSeconds, 30, 1800, (v) => { opts.defendSeconds = v; paint(); })),
        h('div.row', {}, h('label', {}, 'Wave size'), num(() => opts.waveSize, 2, 40, (v) => { opts.waveSize = v; paint(); }))),
      h('div.section', {}, h('h3', {}, 'Briefing'),
        (() => { const i = h('input', { type: 'text', value: opts.intro ?? '', placeholder: 'Radio message with the first briefing', style: { width: '100%' } }) as HTMLInputElement; i.addEventListener('change', () => { opts.intro = i.value; paint(); }); return i; })(),
        h('div', { style: { height: '4px' } }),
        (() => { const i = h('input', { type: 'text', value: opts.outro ?? '', placeholder: 'Closing message before victory (adds a debrief stage)', style: { width: '100%' } }) as HTMLInputElement; i.addEventListener('change', () => { opts.outro = i.value; paint(); }); return i; })()),
      h('div.section', {}, h('h3', {}, 'The mission'), list,
        h('details', { style: { marginTop: '6px' } }, h('summary', { style: { cursor: 'pointer', fontWeight: '600' } }, 'Stages and checks'), outline),
        h('p.hint', {}, 'A draft flowchart is made with the map: edit it in Mission flow. Waves start disabled; each defence enables its own. Click an area line to edit it.')),
      h('div.section', {}, h('h3', {}, 'Next'),
        h('p.hint', {}, base?.frame.kind === 'map' ? 'Puts the start, guards, flags and scrap on the open map and the draft flowchart into Mission flow. Save the map as sp_… so it compiles as a mission.' : base ? 'Adds the mission to your sketch and opens it in the Sketch dialog to generate the 3D map.' : 'Opens the result in the Sketch dialog, where theme and details are chosen. Save the map as sp_… so it compiles as a mission, then use Mission panel → Apply standard relations.'),
        h('div.row', {}, h('button', { onclick: () => toStage(base ? 1 : 2) }, base ? '← Route' : '← Areas'),
          h('button', { title: 'Opens the result in the Sketch dialog to choose the theme and details', onclick: () => { if (useLayout()) { close(); if (base?.frame.kind === 'map') toast(editor.container, 'The mission is on the open map: open Mission flow to build its logic, or compile it.'); else onContinue(); } } }, base?.frame.kind === 'map' ? 'Apply to the map →' : 'Continue to sketch →'),
          onPlay ? h('button.primary', { title: 'Builds the 3D map, compiles it and starts the game on it', onclick: () => { if (!proofOk()) return; if (useLayout()) { close(); onPlay({ skipGenerate: base?.frame.kind === 'map' }); } } }, '▶ Build and play') : null)),
    );
  };

  const renderSide = () => { if (entry === 'start') return; if (entry === 'objectives' && objectivesOpen) renderObjectivesSide(); else if (stage === 1) renderRouteSide(); else if (stage === 2) renderAreasSide(); else renderMissionSide(); renderTabs(); };
  // ---- the ways in ----
  const showWork = () => body.replaceChildren(wrap, side);

  /** The sketch as a picture: surface colours with the features over them, brighter where it is higher. */
  const sketchImage = (sk: Sketch): HTMLCanvasElement => {
    const c = document.createElement('canvas'); c.width = sk.w; c.height = sk.h;
    const g = c.getContext('2d')!, img = g.createImageData(sk.w, sk.h);
    const rgb = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    for (let y = 0; y < sk.h; y++) for (let x = 0; x < sk.w; x++) {
      const i = y * sk.w + x, f = FEATURE_INFO[sk.features[i] as Feature]?.color, s = SURFACE_INFO[sk.surface[i] as Surface]?.color ?? '#5d7a3e';
      const lift = 0.85 + 0.07 * (sk.levels[i] ?? 0), [r, gg, b] = rgb(f && f !== 'transparent' ? f : s), o = ((sk.h - 1 - y) * sk.w + x) * 4;
      img.data[o] = Math.min(255, r * lift); img.data[o + 1] = Math.min(255, gg * lift); img.data[o + 2] = Math.min(255, b * lift); img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c;
  };

  /** What is built in the open map: the footprint of every brush that is not a tool brush, and the area they cover. */
  const readMap = () => {
    const rects: number[][] = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of editor.doc.allSolids()) {
      if (s.sides.every((sd) => /^tools\//i.test(sd.material))) continue;
      const b = solidBounds(s);
      if (b.max.x - b.min.x > 24000 || b.max.y - b.min.y > 24000) continue;   // skies and the like
      rects.push([b.min.x, b.min.y, b.max.x, b.max.y, b.max.z]);
      minX = Math.min(minX, b.min.x); minY = Math.min(minY, b.min.y); maxX = Math.max(maxX, b.max.x); maxY = Math.max(maxY, b.max.y);
    }
    return rects.length ? { rects, minX, minY, maxX, maxY } : null;
  };
  const mapPicture = (m: NonNullable<ReturnType<typeof readMap>>, f: BaseFrame): HTMLCanvasElement => {
    const W = f.w * SKETCH_CELL, H = f.h * SKETCH_CELL, k = 1024 / Math.max(W, H);
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k));
    const g = c.getContext('2d')!;
    let lo = Infinity, hi = -Infinity;
    for (const r of m.rects) { lo = Math.min(lo, r[4]); hi = Math.max(hi, r[4]); }
    [...m.rects].sort((a, b) => a[4] - b[4]).forEach((r) => {
      const t = hi > lo ? (r[4] - lo) / (hi - lo) : 0.5;
      g.fillStyle = 'rgb(' + Math.round(80 + t * 100) + ',' + Math.round(85 + t * 95) + ',' + Math.round(80 + t * 90) + ')';
      g.fillRect((r[0] - (f.center[0] - W / 2)) * k, (f.center[1] + H / 2 - r[3]) * k, Math.max(1, (r[2] - r[0]) * k), Math.max(1, (r[3] - r[1]) * k));
    });
    return c;
  };

  const startPane = h('div', { style: { flex: '1', overflowY: 'auto', padding: '12px 8px' } });
  const renderStart = () => {
    const hasSketch = !!editor.sketch, hasMap = editor.doc.allSolids().length >= 3;
    const card = (icon: string, title: string, text: string, go: () => void, ok = true, why = '') => h('button', {
      disabled: !ok, onclick: go,
      style: { display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-start', textAlign: 'left', padding: '16px', background: '#ffffff0a', border: '1px solid #ffffff1c', borderRadius: '8px', color: 'inherit', cursor: ok ? 'pointer' : 'default', opacity: ok ? '1' : '0.5', fontSize: '13px', lineHeight: '1.45' },
    }, h('span', { style: { fontSize: '28px' } }, icon), h('b', { style: { fontSize: '15px' } }, title), h('span', { style: { opacity: '0.8' } }, text), why ? h('span', { style: { color: '#ffb070' } }, why) : null);
    startPane.replaceChildren(
      h('h2', { style: { margin: '0 0 4px' } }, 'What do you have?'),
      h('p.hint', { style: { margin: '0 0 12px', fontSize: '13px' } }, 'There is no wrong place to start, and everything can be changed afterwards.'),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(240px, 1fr))', gap: '12px', maxWidth: '760px' } },
        card('🧭', 'Nothing yet', 'Start from a ready route (an assault, a rescue, a raid, a choice of ways in) and change it.', () => startRecipe()),
        card('📝', 'An idea of the mission', 'Write what the mission asks, in order, and the places are laid out for it. Objectives can be done in any order.', () => startObjectives()),
        card('🖌', 'A sketch', 'Put a mission on the sketch you have already painted: the start, flags, guards and the flow. The map is generated from the sketch as before.', () => startSketch(), hasSketch, hasSketch ? '' : 'No sketch yet: paint one in the Sketch tool first.'),
        card('🗺', 'A finished map', 'Mark places on the map that is open and add the start, flags, guards and a draft flowchart to it. Nothing else in the map changes.', () => startMap(), hasMap, hasMap ? '' : 'No map is open: open or generate one first.')),
      ...(hasSketch ? [] : [h('p', { style: { marginTop: '14px' } }, h('button', { onclick: () => { close(); onContinue(); } }, 'Open the Sketch tool'))]));
    body.replaceChildren(startPane);
  };
  const goStart = () => {
    if (undo.length > 0 && !confirm('Go back to the start screen? Your plan stays until you choose a way in that replaces it.')) return;
    stopWalk(); entry = 'start'; renderStart(); tabs.replaceChildren(); headHint.textContent = 'Choose how to start.';
  };
  /** Leaves a sketch or map and goes back to a plain frame. */
  const leaveBase = () => {
    if (!base) return;
    base = null; boCache = null; viewMode = 'plan'; setBounds(opts, 128, 128);
    areas = planRoute(opts); st = missionTerritorySettings(areas); mp = null; foot = null; placedOnMap = [];
  };
  const enter = (e: Entry) => { entry = e; stage = 1; selected = -1; adding = null; ghost = null; showWork(); renderViewBar(); renderSide(); requestAnimationFrame(() => redraw()); };
  const startRecipe = () => { leaveBase(); objectivesOpen = false; enter('recipe'); };
  const startObjectives = () => { leaveBase(); objectivesOpen = true; relayObjectives(); enter('objectives'); };
  const startOnBase = (e: 'sketch' | 'map', frame: BaseFrame, img: HTMLCanvasElement, note: string, groundZ = 0) => {
    stopWalk(); viewMode = 'plan'; boCache = null; base = { frame, img, note, groundZ };
    applyFrame(opts, frame); delete opts.between; delete opts.setting; delete opts.extraLinks;
    areas = recipeAreas(opts, 'blank'); st = missionTerritorySettings(areas); mp = null; foot = null; objectivesOpen = false; placedOnMap = [];
    enter(e);
  };
  const startSketch = () => {
    const sk = editor.sketch;
    if (!sk) { toast(editor.container, 'There is no sketch yet: paint one in the Sketch tool first'); return; }
    startOnBase('sketch', frameFromSketch(sk), sketchImage(sk), 'Your sketch: ' + sk.w + ' × ' + sk.h + ' cells');
  };
  const startMap = () => {
    toast(editor.container, 'Reading the open map…');
    window.setTimeout(() => {
      const m = readMap();
      if (!m) { toast(editor.container, 'The open map has no brushes to build on'); return; }
      const f = frameFromExtent(m.minX, m.minY, m.maxX, m.maxY);
      startOnBase('map', f, mapPicture(m, f), 'The open map: about ' + Math.round((m.maxX - m.minX) * METERS) + ' × ' + Math.round((m.maxY - m.minY) * METERS) + ' m', groundAt(editor, f.center[0], f.center[1]) ?? 0);
    }, 30);
  };

  /** Puts the mission's entities on the open map and its draft flowchart into the editor's mission. */
  const applyToMap = (): boolean => {
    if (!base || !mp) return false;
    if (!confirm('Add this mission to the open map: its start, guards, flags and scrap, and a draft flowchart in Mission flow? Save the map first: Ctrl+Z will not undo it.')) return false;
    for (const e of placedOnMap) editor.doc.removeEntity(e);
    const f = base.frame, N = opts.size, fake = { ...emptySketch(N, N, 'rural'), markers: missionMarkers(opts, mp) };
    const [sx, sy] = mapShift(opts, f), n0 = editor.doc.entities.length, z0 = base.groundZ;
    try {
      placeMarkers(editor, fake, { doc: editor.doc, shift: new Vector3(sx, sy, 0), heightAt: (x, y) => groundAt(editor, x, y) ?? z0, poiLevels: [] });
    } catch (e) { toast(editor.container, 'Could not place the mission: ' + String((e as Error).message ?? e)); return false; }
    placedOnMap = editor.doc.entities.slice(n0);
    editor.mission = translateMission(draftMission(opts, mp), f.center[0], f.center[1]);
    editor.emit('mission');
    editor.dirty = true; editor.emit('change');
    toast(editor.container, 'Placed ' + placedOnMap.length + ' entities on the open map');
    return true;
  };

  /** A note on what the plan sits on. */
  const baseNote = (): HTMLElement => h('div.section', {}, h('h3', {}, base!.frame.kind === 'sketch' ? 'On your sketch' : 'On the open map'),
    h('div.muted', {}, base!.note + '. ' + (base!.frame.kind === 'sketch'
      ? 'The mission adds its start, guards, flags and scrap as markers, and the map is generated from the sketch as usual.'
      : 'Applying adds the start, guards, flags and scrap to the map and a draft flowchart; nothing else in the map changes.')));

  /** The list of objectives, to change after it has been laid out. */
  const editObjectives = (): HTMLElement => h('div.section', {}, h('h3', {}, 'Your objectives'),
    h('div.muted', {}, objList.items.length + ' objective' + (objList.items.length === 1 ? '' : 's') + ' written. Changing the list lays the places out again and replaces any you moved.'),
    h('button', { style: { marginTop: '6px' }, onclick: () => { objectivesOpen = true; renderSide(); } }, '✎ Edit the list'));

  /** Lays the places out for the list as it is now (the same list always gives the same layout for a seed). */
  let objProblems: string[] = [];
  const relayObjectives = () => {
    const r = areasFromObjectives(opts, objList);
    areas = r.areas; st = missionTerritorySettings(areas); mp = null; foot = null; selected = -1; boCache = null;
    if (opts.setting) applySetting(opts, areas, opts.setting, !!base);
    objProblems = r.problems;
    redraw();
  };
  const objChanged = () => { relayObjectives(); renderSide(); };

  /** Objectives first: a list of what the mission asks. Same group number: any order. */
  const renderObjectivesSide = () => {
    const items = objList.items;
    const select = (value: string, options: [string, string][], on: (v: string) => void) => {
      const s = h('select', {}, ...options.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
      s.value = value; s.addEventListener('change', () => on(s.value));
      return s;
    };
    const text = (value: string, placeholder: string, on: (v: string) => void) => {
      const i = h('input', { type: 'text', value, placeholder, style: { width: '100%', margin: '3px 0' } }) as HTMLInputElement;
      i.addEventListener('change', () => on(i.value));
      return i;
    };
    const kinds = Object.keys(OBJECTIVE_KINDS) as ObjectiveKind[];
    const rows = items.map((o, i) => h('div', { style: { padding: '6px 8px', margin: '6px 0', background: '#ffffff0a', borderRadius: '6px' } },
      h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } },
        h('span', { style: { opacity: '0.6', width: '16px' } }, String(i + 1)),
        select(o.kind, kinds.map((k) => [k, OBJECTIVE_KINDS[k].icon + ' ' + OBJECTIVE_KINDS[k].label] as [string, string]), (v) => { o.kind = v as ObjectiveKind; if (o.kind === 'side') delete o.group; objChanged(); }),
        h('button', { title: 'Move up', disabled: i === 0, onclick: () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; objChanged(); } }, '↑'),
        h('button', { title: 'Move down', disabled: i === items.length - 1, onclick: () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; objChanged(); } }, '↓'),
        h('button', { title: 'Remove', onclick: () => { items.splice(i, 1); objChanged(); } }, '×')),
      text(o.title ?? '', 'Name of the place (optional)', (v) => { o.title = v; objChanged(); }),
      text(o.text ?? '', 'What the briefing says (optional)', (v) => { o.text = v; objChanged(); }),
      o.kind === 'side' ? null : select(String(o.group ?? 0), [['0', 'Done in order'], ['1', 'Any order, group 1'], ['2', 'Any order, group 2'], ['3', 'Any order, group 3']], (v) => { if (Number(v)) o.group = Number(v); else delete o.group; objChanged(); })));
    const groupRows = [1, 2, 3].filter((g) => items.filter((o) => o.group === g && o.kind !== 'side').length >= 2).map((g) => {
      const members = items.filter((o) => o.group === g && o.kind !== 'side').length, rule = objList.rules?.[g] ?? 'all';
      const set = (v: 'all' | 'any' | number) => { (objList.rules ??= {})[g] = v; objChanged(); };
      return h('div', { style: { margin: '6px 0' } }, h('div', { style: { fontSize: '11px', textTransform: 'uppercase', opacity: '0.65', marginBottom: '3px' } }, 'Group ' + g + ': to move on, do'),
        h('div.seg', {},
          h((rule === 'all' ? 'button.active' : 'button') as 'button', { onclick: () => set('all') }, 'All of them'),
          h((rule === 'any' ? 'button.active' : 'button') as 'button', { onclick: () => set('any') }, 'Any one'),
          ...(members >= 3 ? [h((typeof rule === 'number' ? 'button.active' : 'button') as 'button', { onclick: () => set(Math.max(2, members - 1)) }, 'Some')] : [])),
        typeof rule === 'number' ? h('div.row', { style: { marginTop: '4px' } }, h('label', {}, 'At least'), num(() => Math.min(rule, members - 1), 2, members - 1, (v) => set(v)), h('span.muted', {}, 'of ' + members)) : null);
    });
    side.replaceChildren(
      h('div.section', {}, h('h3', {}, 'The mission asks…'),
        h('div.muted', {}, 'Write the objectives in the order the player meets them. The places on the plan follow the list. Give objectives that sit next to each other the same group to let the player do them in any order.'),
        ...rows,
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px', margin: '8px 0' } },
          ...kinds.map((k) => h('button', { title: OBJECTIVE_KINDS[k].hint, onclick: () => { items.push({ kind: k }); objChanged(); } }, '+ ' + OBJECTIVE_KINDS[k].icon + ' ' + OBJECTIVE_KINDS[k].label))),
        ...groupRows,
        ...objProblems.map((p) => h('div', { style: { color: '#ffb070', margin: '4px 0' } }, '⚠ ' + p)),
        h('div.row', { style: { marginTop: '8px' } }, h('button', { title: 'Another layout of the same places', onclick: () => { opts.seed = Math.floor(Math.random() * 1e6) + 1; objChanged(); } }, '🎲 Another layout'), h('button.primary', { disabled: !items.length, onclick: () => { snapshot(); objectivesOpen = false; renderSide(); redraw(); } }, 'Continue →'))));
    tabs.replaceChildren();
    headHint.textContent = 'Write what the mission asks; the places are laid out for it and can be moved afterwards.';
  };

  const renderTabs = () => {
    const t = (n: 1 | 2 | 3, label: string) => h((stage === n ? 'button.active' : 'button') as 'button', { onclick: () => { if (objectivesOpen) { objectivesOpen = false; renderSide(); redraw(); } toStage(n); } }, label);
    tabs.replaceChildren(t(1, '1  Route'), base ? h('button', { disabled: true, title: 'The layout comes from ' + (base.frame.kind === 'sketch' ? 'your sketch' : 'the open map') + ', so there are no sides to set' }, '2  Areas') : t(2, '2  Areas'), t(3, '3  Mission'), h('button', { disabled: true, title: 'Theme is chosen in the Sketch dialog' }, '4  Theme'));
    headHint.textContent = stage === 1 ? 'Add points from the list, drag to move, right-click to remove. The square on a circle resizes its objective zone. Ctrl+Z undoes.' : stage === 2 ? 'Click a side to change what marks it. Drag the white corners to reshape the selected area.' : 'Enemy, waves and the draft mission.';
  };
  const toStage = (n: 1 | 2 | 3) => {
    if (n === stage) return;
    adding = null; ghost = null;
    const from = stage;
    stage = n;
    if (n >= 2) {
      // the route may have changed in stage one: plan the areas again; between stages two and three keep the plan
      if (from === 1 || !mp) {
        st = missionTerritorySettings(areas, st.seeds.length === areas.length ? st : undefined);
        try { mp = planMission(opts, areas, st); } catch (e) { toast(editor.container, String((e as Error).message ?? e)); stage = 1; return; }
      }
      // the selected point stays selected when going on from the route to the areas
      if (from === 3 || selected >= areas.length) selected = -1;
      hoverEdge = null;
    }
    canvas.style.cursor = 'default';
    renderSide(); redraw();
  };

  new ResizeObserver(() => { if (!backdrop.hidden) redraw(); }).observe(wrap);
  return {
    open() {
      backdrop.hidden = false;
      if (entry === 'start') { renderStart(); tabs.replaceChildren(); headHint.textContent = 'Choose how to start.'; dialog.focus(); return; }
      showWork();
      stage = 1; selected = -1; adding = null; ghost = null;
      renderSide();
      requestAnimationFrame(() => redraw());
      dialog.focus();
    },
  };
}
