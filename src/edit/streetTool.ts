import { BufferAttribute, BufferGeometry, Group, LineBasicMaterial, LineSegments, Vector2, Vector3 } from 'three';
import { buildGroundBudget, type GroundResult, type LotSettings } from '../gen/groundMesh.ts';
import { groundAt } from '../gen/streetDress.ts';
import { LOT_TYPES, cutIndex, inPolygon, lotTypeOf, mergeCuts, moveCut, parcelsOf, sideCuts, splitCut, streetLength, type Parcel } from '../gen/lotParcels.ts';
import { buildHouse, buildWalls, fencesOf, hasWalls, isolateLot, lotCorners, removeHouse, sideMids, standingWalls, wallSig, wallsOf, removeFence, driveGaps, mixedStyle, type Side, type Walls } from '../gen/lotWork.ts';
import { fitToLots, fixZone, nextZoneId, trimApart, zonesFromLots } from '../gen/zoneShapes.ts';
import type { CaptureTool } from './captureTool.ts';
import type { Editor } from '../editor.ts';
import type { Tool, ToolName } from './tools.ts';
import { pickSurface } from './tools.ts';
import { toast } from '../ui/dom.ts';
import type { GroundNetwork } from '../gen/groundMesh.ts';
import { addStreet, defaultStreet, emptyNetwork, insertVia, mergeNodes, moveNode, moveVia, removeStreet, removeVia, snapPoint, streetLine, type NewStreet, type XY } from '../gen/streetNet.ts';
import { applyStreets, readStreets, redressStreets, saveStreets } from '../gen/streetStore.ts';
import { neighbourhoodNetwork } from '../examples/neighbourhood.ts';

/**
 * The Streets tool: click points to lay a street (clicking on an existing street or a street's end joins it, which splits the
 * street there); Enter or a double click builds it. The streets are one network kept in the map (`streetStore.ts`): its
 * panel (`ui/streetPanel.ts`) edits the working copy, `build()` replaces the ground and the props along it.
 *
 * With no street being drawn, the street ends and junctions (and the bends of the selected street) are pins: drag one to move
 * it (a street end dropped on another joins it), Alt+click a bend to remove it, Shift+click the selected street to add a bend.
 * Streets that cross are split into streets that meet at the crossing.
 */
type Pin = { kind: 'node'; node: number; at: XY } | { kind: 'via'; edge: number; k: number; at: XY };

export class StreetTool implements Tool {
  name: ToolName = 'street';
  private editor: Editor;
  /** The network being worked on: the map's, until something in the panel changes it. */
  net: GroundNetwork = emptyNetwork();
  /** The panel changed the ground (a size, a setting) or only the dressing since the last build. */
  groundDirty = false;
  dressDirty = false;
  /** The street picked in the panel (or with Alt+click), -1 for none. */
  selected = -1;
  readonly street: NewStreet = defaultStreet();
  private pts: XY[] = [];
  private hover: XY | null = null;
  private lines: LineSegments;
  private marks: LineSegments;
  private outline: LineSegments;
  /** What the tool is for: laying streets, or working on the lots between them. */
  mode: 'streets' | 'lots' = 'streets';
  /** The lots picked (Shift+click adds); `lotId` is the one picked last. */
  lotIds = new Set<string>();
  /** The lot picked, and the one under the pointer. */
  lotId: string | null = null;
  private hoverId: string | null = null;
  private lotCache: { key: string; result: GroundResult; parcels: Parcel[] } | null = null;
  private lastClick = { t: 0, x: 0, y: 0 };
  /** The document the working copy was taken from. */
  private doc: unknown = null;
  /** A pin being dragged: where it was, and whether it has moved. */
  /** A lot handle being dragged, and where it would put the boundary (null until moved). */
  private lotDrag: { kind: 'a0' | 'a1' | 'back'; value: number | null; at?: XY } | null = null;
  private drag: { pin: Pin; from: XY; moved: boolean } | null = null;
  /** The click that removed a bend is not a click on the ground too. */
  private spent = false;
  /** Joins within this distance of a street or a node. */
  readonly snapTol = 120;

  constructor(editor: Editor) {
    this.editor = editor;
    const mat = (color: number, opacity = 0.95) => new LineBasicMaterial({ color, depthTest: false, transparent: true, opacity });
    this.lines = new LineSegments(new BufferGeometry(), mat(0xffc04a, 0.8));
    this.marks = new LineSegments(new BufferGeometry(), mat(0xffffff));
    const g = new Group();
    this.outline = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.95 }));
    for (const l of [this.lines, this.marks, this.outline]) { l.renderOrder = 12; l.frustumCulled = false; g.add(l); }
    editor.scene.add(g);
    // Another map opened: its streets (or none) are the working copy now, and nothing of the last map's waits to be built.
    editor.on('document', () => { this.doc = editor.doc; this.groundDirty = this.dressDirty = false; this.pts = []; this.drag = null; this.selected = -1; this.net = readStreets(editor.doc) ?? emptyNetwork(); this.redraw(); this.editor.emit('streets'); });
    for (const ev of ['change', 'toolchange', 'generate']) editor.on(ev, () => {
      if (editor.tools?.current !== this) return;
      const lots = JSON.stringify(this.net.lots);
      this.reload();
      this.redraw();
      // (An undo or redo changes what the lots have: the panel shows it.)
      if (JSON.stringify(this.net.lots) !== lots) this.editor.emit('streets');
    });
  }

  /** Takes the map's network as the working copy (unless the panel has changes waiting to be built). */
  reload(): void {
    // A different document than the working copy's (a map was opened): the old copy is dropped, never built into the new map.
    if (this.doc !== this.editor.doc) { this.doc = this.editor.doc; this.groundDirty = this.dressDirty = false; this.pts = []; this.drag = null; }
    if (this.groundDirty || this.dressDirty) return;
    this.net = readStreets(this.editor.doc) ?? emptyNetwork();
    if (this.selected >= this.net.edges.length) this.selected = -1;
  }

  get dirty(): boolean { return this.groundDirty || this.dressDirty; }

  activate(): void { this.reload(); this.redraw(); this.editor.emit('streets'); }
  deactivate(): void { this.pts = []; this.hover = null; this.redraw(); this.editor.status = ''; }

  /** Notes a change from the panel: ground (rebuilds everything) or dressing only. */
  touched(what: 'ground' | 'dress'): void {
    if (what === 'ground') this.groundDirty = true; else this.dressDirty = true;
    this.redraw();
    this.editor.emit('streets');
  }

  /** Builds the working copy into the map. */
  build(label = 'Build streets'): void {
    if (this.doc !== this.editor.doc) this.reload();
    const onlyDress = this.dressDirty && !this.groundDirty && !!readStreets(this.editor.doc);
    this.groundDirty = false;
    this.dressDirty = false;
    if (onlyDress) {
      const n = redressStreets(this.editor, this.net, 'Dress streets');
      toast(this.editor.container, `Dressed the streets: ${n} props`);
    } else this.editor.history.group(label, () => {
      // (One undo step: the ground, and the walls refitted to it.)
      const walled = () => new Set(Object.values(this.net.lots ?? {}).flatMap(fencesOf));
      const had = walled();
      const t0 = performance.now();
      const r = applyStreets(this.editor, this.net, label);
      if (this.net.edges.length) {
        // The engine holds about 2,000 displacements: a big network is built with looser curves and fewer driveways, and says so.
        const eased = [r.tolerance > (this.net.tolerance ?? 3) ? 'curves loosened' : '', r.driveEvery === 0 ? 'driveways left out' : r.driveEvery > (this.net.driveways?.every ?? 1) ? `driveways on every ${r.driveEvery}${r.driveEvery === 2 ? 'nd' : r.driveEvery === 3 ? 'rd' : 'th'} lot` : ''].filter(Boolean);
        if (r.warnings.length) toast(this.editor.container, `${r.warnings[0]}${r.warnings.length > 1 ? ` (and ${r.warnings.length - 1} more)` : ''}`, 8000);
        else toast(this.editor.container, `Built ${r.brushes} displacements and ${r.props} props in ${Math.round((performance.now() - t0) / 100) / 10} s${eased.length ? ` · to stay under the engine's displacement limit: ${eased.join(', ')}` : ''}`, eased.length ? 7000 : 4500);
      }
      this.reload();
      // Walls whose lot is gone go with it.
      const have = walled();
      for (const u of had) if (!have.has(u)) removeFence(this.editor, u);
      this.syncWalls();
    });
    this.reload();
    this.redraw();
    this.editor.emit('streets');
  }

  // --- Lots and zones -----------------------------------------------------------------------------------------

  setMode(mode: 'streets' | 'lots'): void {
    this.mode = mode;
    this.pts = [];
    this.drag = null;
    this.lotId = null;
    this.hoverId = null;
    this.lotIds.clear();
    if (mode !== 'streets') this.lotData();
    this.redraw();
    this.editor.emit('streets');
  }

  /** The built ground and its lots for the working network, worked out when first wanted and kept until the streets change. */
  lotData(): { result: GroundResult; parcels: Parcel[] } {
    const n = this.net;
    const key = JSON.stringify({ ...n, lots: Object.entries(n.lots ?? {}).filter(([, q]) => q.driveway === false || q.type || q.depth).map(([id, q]) => [id, q.driveway, q.type, q.depth]), dress: undefined, detail: undefined, surface: undefined, textures: undefined, texScale: undefined });
    if (this.lotCache?.key !== key) {
      const result = buildGroundBudget(n);
      this.lotCache = { key, result, parcels: parcelsOf(n, result) };
    }
    return this.lotCache;
  }

  get parcels(): Parcel[] { return this.net.edges.length ? this.lotData().parcels : []; }

  /** The lot at a place: the smallest that holds it (a street's lot before a block's middle). */
  parcelAt(x: number, y: number): Parcel | null {
    let best: Parcel | null = null;
    for (const p of this.parcels) if ((!best || p.area < best.area) && inPolygon(p.poly, x, y)) best = p;
    return best;
  }

  get lot(): Parcel | null { return this.lotId ? this.parcels.find((p) => p.id === this.lotId) ?? null : null; }
  settingsOf(id: string): LotSettings | undefined { return this.net.lots?.[id]; }

  private pickLot(ndc: Vector2, e: PointerEvent): void {
    const q = this.pointAt(ndc);
    const p = q ? this.parcelAt(q[0], q[1]) : null;
    if (!p) { if (!e.shiftKey) { this.lotId = null; this.lotIds.clear(); } }
    else if (e.shiftKey) {
      // Shift+click adds a lot to the ones picked, or takes it out.
      if (this.lotIds.has(p.id)) { this.lotIds.delete(p.id); this.lotId = [...this.lotIds].pop() ?? null; } else { this.lotIds.add(p.id); this.lotId = p.id; }
    } else if (p.id === this.lotId && this.lotIds.size === 1) { this.lotId = null; this.lotIds.clear(); } else { this.lotId = p.id; this.lotIds = new Set([p.id]); }
    this.redraw();
    this.editor.emit('streets');
  }

  /** Whether a place is road, from the ground already worked out (null when none has been: nothing is built just to ask). */
  peekRoadAt(): ((x: number, y: number) => boolean) | null {
    const c = this.lotCache;
    return c ? (x, y) => groundAt(c.result.patches, x, y)?.patch.kind === 'road' : null;
  }

  /** The lots picked. */
  get picked(): Parcel[] { return this.parcels.filter((p) => this.lotIds.has(p.id)); }

  private get capture(): CaptureTool { return this.editor.tools.tools.capture as CaptureTool; }

  /** A new capture area that takes in the picked lots (their hull; shape it in the Capture tool). */
  areaFromPicked(): void {
    const lots = this.picked;
    if (!lots.length) return;
    const c = this.capture, zones = c.zones;
    const poly = fitToLots(lots), z = fixZone({ id: nextZoneId(zones), flag: [Math.round(lots.reduce((s, l) => s + l.centre.x, 0) / lots.length), Math.round(lots.reduce((s, l) => s + l.centre.y, 0) / lots.length)], poly });
    c.zoneId = z.id;
    c.setAreas(trimApart([...zones, z], z.id), 'Capture area from lots');
    toast(this.editor.container, 'Capture area made: shape it with the Capture tool (V)');
  }

  /** Replaces the map's capture areas with `n` made from where the lots are. */
  areasFromAllLots(n: number): void {
    this.capture.zoneId = null;
    this.capture.setAreas(zonesFromLots(this.parcels, n), 'Capture areas from lots');
    toast(this.editor.container, `Made ${n} capture areas: shape them with the Capture tool (V)`);
  }

  /**
   * Sets what a lot has (a key given as undefined is cleared). A change to the lot's type or driveway changes the ground, so it
   * rebuilds the streets; the rest is only kept with the network.
   */
  setLot(p: Parcel, patch: Partial<Omit<LotSettings, 'at'>>, label = 'Edit lot'): void {
    const lots = (this.net.lots ??= {});
    const s = (lots[p.id] ??= { at: [Math.round(p.centre.x), Math.round(p.centre.y)] });
    const ground = ('type' in patch && patch.type !== s.type) || ('driveway' in patch && patch.driveway !== s.driveway);
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete (s as unknown as Record<string, unknown>)[k]; else (s as unknown as Record<string, unknown>)[k] = v; }
    if (Object.keys(s).length === 1) delete lots[p.id];
    if (!Object.keys(lots).length) this.net.lots = undefined;
    if (ground) { this.groundDirty = true; this.build(label); return; }
    this.keep(label);
  }

  /** Keeps changes that are not to the ground in the map's stored network (the working copy has them either way). */
  private keep(label: string): void {
    if (!saveStreets(this.editor, this.net, label)) this.dressDirty = true;
    this.redraw();
    this.editor.emit('streets');
  }

  buildHouseOn(p: Parcel): void {
    const uid = buildHouse(this.editor, p, this.settingsOf(p.id)?.house);
    if (!uid) { toast(this.editor.container, 'Only a lot along a street gets a house'); return; }
    this.setLot(p, { house: uid, type: lotTypeOf(p, this.settingsOf(p.id)) === 'house' ? undefined : 'house' }, 'House on lot');
  }

  removeHouseOn(p: Parcel): void {
    removeHouse(this.editor, this.settingsOf(p.id)?.house);
    this.setLot(p, { house: undefined }, 'Remove house');
  }

  /**
   * Chooses what stands on a side of each lot (`'sides'`: both sides and the back; '' none) and builds it, as one undo step.
   * Only lots along a street can have walls, not parks, plazas or parking. Returns how many lots changed.
   */
  setWalls(parcels: Parcel[], side: Side | 'sides', model: string, height?: number): number {
    const todo = parcels.filter((p) => p.front && p.back && !['park', 'plaza', 'parking'].includes(lotTypeOf(p, this.settingsOf(p.id))));
    if (!todo.length) { toast(this.editor.container, 'No lot here can have a wall (only lots along a street, not parks or parking)'); return 0; }
    const sides: Side[] = side === 'sides' ? ['left', 'right', 'back'] : [side];
    const lots = (this.net.lots ??= {});
    const want = new Map<string, Walls>();
    for (const p of todo) {
      const w: Walls = { ...wallsOf(lots[p.id]) };
      const style = model === 'mixed' ? mixedStyle(p.id) : model;
      for (const k of sides) { if (style) w[k] = style; else delete w[k]; }
      want.set(p.id, w);
    }
    this.buildWallsFor(todo, want, model ? 'Walls on lots' : 'Remove lot walls', height);
    return todo.length;
  }

  /** The height of these lots' brush walls (0: each style's own); returns how many lots with walls were rebuilt. */
  setWallHeight(parcels: Parcel[], height: number): number {
    const todo = parcels.filter((p) => hasWalls(this.settingsOf(p.id)));
    if (todo.length) this.buildWallsFor(todo, new Map(todo.map((p) => [p.id, wallsOf(this.settingsOf(p.id))])), 'Wall height', height);
    return todo.length;
  }

  /** Takes every wall off every lot. */
  clearWalls(): number {
    const todo = this.parcels.filter((p) => hasWalls(this.settingsOf(p.id)));
    if (todo.length) this.buildWallsFor(todo, new Map(), 'Remove lot walls');
    return todo.length;
  }

  /** Where the driveways cross each lot's front (empty for a lot without one). */
  private gapsOf(p: Parcel): [number, number][] {
    const drives = this.lotData().result.patches.filter((q) => q.kind === 'driveway').map((q) => q.corners.map((c) => new Vector2(c.x, c.y)));
    return driveGaps(p, drives, this.net.driveways?.width ?? 144);
  }

  /**
   * Builds the walls these lots should have (`want`), replacing what they had. A side two lots share is built once: a lot leaves
   * out a side that a neighbour's wall already stands on (this batch's or an earlier one).
   */
  private buildWallsFor(todo: Parcel[], want: Map<string, Walls>, label: string, height?: number): void {
    const redo = new Set(todo.map((p) => p.id));
    const taken: Vector2[] = [];
    for (const p of this.parcels) {
      if (redo.has(p.id)) continue;
      const s = this.settingsOf(p.id);
      if (!standingWalls(this.editor, s)) continue;
      const w = wallsOf(s), [l, r] = sideMids(p);
      if (w.left && l) taken.push(l);
      if (w.right && r) taken.push(r);
    }
    const near = (q: Vector2) => taken.some((t) => t.distanceTo(q) < 40);
    const made: [Parcel, Walls, string[], string, number][] = [];
    this.editor.history.group(label, () => {
      for (const p of todo) {
        const w = want.get(p.id) ?? {};
        const [l, r] = sideMids(p);
        const s = this.settingsOf(p.id), gaps = this.gapsOf(p), high = height ?? s?.wallHeight ?? 0;
        const uids = buildWalls(this.editor, p, w, fencesOf(s), { skip: { left: !!w.left && near(l), right: !!w.right && near(r) }, gaps, height: high || undefined });
        if (w.left && !near(l)) taken.push(l);
        if (w.right && !near(r)) taken.push(r);
        made.push([p, w, uids, wallSig(p, gaps), high]);
      }
      // The lots' settings are written after the walls (each change to the map resets the working copy), in the same undo step.
      const lots = (this.net.lots ??= {});
      for (const [p, w, uids, sig, high] of made) {
        const t = (lots[p.id] ??= { at: [Math.round(p.centre.x), Math.round(p.centre.y)] });
        delete t.boundary; delete t.fence;
        if (Object.values(w).some(Boolean)) {
          t.walls = Object.fromEntries(Object.entries(w).filter(([, v]) => v)); t.fences = uids; t.wallSig = sig;
          if (high) t.wallHeight = high; else delete t.wallHeight;
        } else { delete t.walls; delete t.fences; delete t.wallSig; delete t.wallHeight; }
        if (Object.keys(t).length === 1) delete lots[p.id];
      }
      if (!Object.keys(lots).length) this.net.lots = undefined;
      this.keep(label);
    });
    this.redraw();
  }

  /** After the streets are rebuilt: lots whose shape changed get their walls built again to fit. */
  private syncWalls(): void {
    const lots = this.net.lots;
    if (!lots || !this.net.edges.length) return;
    const stale = this.parcels.filter((p) => { const s = lots[p.id]; return s && hasWalls(s) && s.wallSig !== wallSig(p, this.gapsOf(p)); });
    if (!stale.length) return;
    this.buildWallsFor(stale, new Map(stale.map((p) => [p.id, wallsOf(lots[p.id])])), 'Walls follow the lots');
    toast(this.editor.container, `Rebuilt the walls of ${stale.length} lot${stale.length === 1 ? '' : 's'} to fit`);
  }

  // --- Lot size and shape -----------------------------------------------------------------------------------

  /** The width and depth every lot starts with. Changing the width drops the boundaries set by hand. */
  setLotSize(width?: number, depth?: number): void {
    if (width) { this.net.lotWidth = width; for (const e of this.net.edges) delete e.lotCuts; }
    if (depth) this.net.lotDepth = depth;
    this.lotsChanged('Lot size');
  }

  /** These lots' own depth (0: as deep as the lot ground goes). */
  setLotDepth(parcels: Parcel[], depth: number): void {
    const lots = (this.net.lots ??= {});
    for (const p of parcels) {
      const t = (lots[p.id] ??= { at: [Math.round(p.centre.x), Math.round(p.centre.y)] });
      if (depth) t.depth = Math.max(160, depth); else delete t.depth;
      if (Object.keys(t).length === 1) delete lots[p.id];
    }
    // (The ground stays as it is: only the lots' outlines, and so their walls, change.)
    this.editor.history.group('Lot depth', () => { this.keep('Lot depth'); this.syncWalls(); });
    this.redraw();
    this.editor.emit('streets');
  }

  /** This lot's own width: the boundary it shares with the next lot along the street moves (the last lot's end). */
  setLotWidth(p: Parcel, width: number): void {
    const g = this.lotData().result, n = cutIndex(this.net, g, p), cuts = sideCuts(this.net, g, p.edge, p.side!);
    moveCut(cuts, n + 1, cuts[n] + width, streetLength(g, p.edge));
    this.lotsChanged('Lot width', `${p.edge}:${p.side}:${n}`);
  }

  /** The picked lots that can be merged: neighbours in a row on one side of a street (else empty). */
  get mergeable(): Parcel[] {
    const l = this.picked.filter((p) => p.kind === 'frontage').sort((a, b) => a.slot - b.slot);
    const ok = l.length > 1 && l.length === this.lotIds.size && l.every((p, i) => p.edge === l[0].edge && p.side === l[0].side && p.slot === l[0].slot + i);
    return ok ? l : [];
  }

  mergeLots(): void {
    const l = this.mergeable;
    if (!l.length) { toast(this.editor.container, 'Only neighbours along one side of a street can be merged'); return; }
    const g = this.lotData().result, { edge, side } = l[0];
    const from = cutIndex(this.net, g, l[0]), to = cutIndex(this.net, g, l[l.length - 1]);
    sideCuts(this.net, g, edge, side!);
    const gone = mergeCuts(this.net, edge, side!, from, to);
    this.groundDirty = true;
    this.lotsChanged('Merge lots', `${edge}:${side}:${from}`, gone.flatMap(fencesOf));
  }

  splitLot(p: Parcel): void {
    const g = this.lotData().result, n = cutIndex(this.net, g, p);
    sideCuts(this.net, g, p.edge, p.side!);
    if (!splitCut(this.net, p.edge, p.side!, n)) { toast(this.editor.container, 'This lot is too narrow to split'); return; }
    this.lotsChanged('Split lot', `${p.edge}:${p.side}:${n}`);
  }

  /** Rebuilds the streets after lot boundaries changed, keeping `pick` picked; `remove` are fences of lots that went. */
  private lotsChanged(label: string, pick?: string, remove: string[] = []): void {
    // (Marked before anything changes the map, so the working copy is not read back over the change.)
    this.groundDirty = true;
    this.editor.history.group(label, () => {
      for (const u of remove) removeFence(this.editor, u);
      this.build(label);
    });
    if (pick) { this.lotId = pick; this.lotIds = new Set([pick]); }
    this.redraw();
    this.editor.emit('streets');
  }

  /** The drag handles of the picked lot: its two side boundaries and its back. */
  private lotHandles(): { kind: 'a0' | 'a1' | 'back'; at: Vector2 }[] {
    const p = this.mode === 'lots' && this.lotIds.size === 1 ? this.lot : null;
    if (!p?.front || !p.back) return [];
    const mid = (a: Vector2, b: Vector2) => a.clone().add(b).multiplyScalar(0.5);
    return [{ kind: 'a0', at: mid(p.front[0], p.back[0]) }, { kind: 'a1', at: mid(p.front[1], p.back[1]) }, { kind: 'back', at: mid(p.back[0], p.back[1]) }];
  }

  /** The distance along a street of the point on it nearest `q`. */
  private arcAt(edge: number, q: XY): number {
    const rows = this.lotData().result.streets.find((s) => s.edge === edge)?.rows ?? [];
    let best = 0, bd = Infinity, along = 0;
    for (let k = 0; k + 1 < rows.length; k++) {
      const a = rows[k].C, b = rows[k + 1].C, len = a.distanceTo(b) || 1;
      const t = Math.max(0, Math.min(1, ((q[0] - a.x) * (b.x - a.x) + (q[1] - a.y) * (b.y - a.y)) / (len * len)));
      const d = Math.hypot(a.x + (b.x - a.x) * t - q[0], a.y + (b.y - a.y) * t - q[1]);
      if (d < bd) { bd = d; best = along + t * len; }
      along += len;
    }
    return best;
  }

  /** Where the dragged handle would put the boundary: a distance along the street, or a depth. */
  private lotDragValue(q: XY): number {
    const p = this.lot!;
    if (this.lotDrag!.kind !== 'back') return Math.round(this.arcAt(p.edge, q));
    const front = p.front![0].clone().add(p.front![1]).multiplyScalar(0.5);
    return Math.max(160, Math.min(1600, Math.round(((q[0] - front.x) * p.out.x + (q[1] - front.y) * p.out.y) / 16) * 16));
  }

  private dropLot(): void {
    const d = this.lotDrag!, p = this.lot;
    this.lotDrag = null;
    if (!p || d.value === null) { this.redraw(); return; }
    if (d.kind === 'back') { this.setLotDepth([p], d.value); return; }
    const g = this.lotData().result, n = cutIndex(this.net, g, p), cuts = sideCuts(this.net, g, p.edge, p.side!);
    moveCut(cuts, d.kind === 'a0' ? n : n + 1, d.value, streetLength(g, p.edge));
    this.lotsChanged('Move lot boundary', `${p.edge}:${p.side}:${n}`);
  }

  isolate(p: Parcel): void { isolateLot(this.editor, p); }

  /** Puts the example neighbourhood in as the working copy and builds it. */
  loadExample(): void {
    this.net = neighbourhoodNetwork();
    this.selected = -1;
    this.groundDirty = true;
    this.build('Build example neighbourhood');
  }

  clear(): void {
    this.net = emptyNetwork();
    this.selected = -1;
    this.groundDirty = true;
    this.build('Clear streets');
  }

  removeSelected(): void {
    if (this.selected < 0 || this.selected >= this.net.edges.length) return;
    removeStreet(this.net, this.selected);
    this.selected = -1;
    this.groundDirty = true;
    this.build('Delete street');
  }

  private pointAt(ndc: Vector2): XY | null {
    const hit = pickSurface(this.editor, ndc);
    if (!hit) return null;
    const g = Math.max(8, this.editor.grid);
    return [Math.round(hit.point.x / g) * g, Math.round(hit.point.y / g) * g];
  }

  /** The pins: every street end and junction, and the bends of the selected street. */
  private pins(): Pin[] {
    const out: Pin[] = this.net.nodes.map((n, node) => ({ kind: 'node', node, at: [n[0], n[1]] }));
    const e = this.net.edges[this.selected];
    e?.via?.forEach((v, k) => out.push({ kind: 'via', edge: this.selected, k, at: [v[0], v[1]] }));
    return out;
  }

  /** The pin under the pointer: the one nearest the view ray, within a few pixels' worth of distance. */
  private pinAt(ndc: Vector2): Pin | null {
    const ray = this.editor.raycaster(ndc).ray;
    let best: { pin: Pin; d: number } | null = null;
    for (const pin of this.pins()) {
      const p = new Vector3(pin.at[0], pin.at[1], 48);
      const d = ray.distanceToPoint(p);
      if (d < Math.max(28, ray.origin.distanceTo(p) * 0.022) && (!best || d < best.d)) best = { pin, d };
    }
    return best?.pin ?? null;
  }

  down(e: PointerEvent, ndc: Vector2): void {
    if (e.button !== 0) return;
    if (this.mode === 'lots') {
      const ray = this.editor.raycaster(ndc).ray;
      const hit = this.lotHandles().find((h) => { const p = new Vector3(h.at.x, h.at.y, 72); return ray.distanceToPoint(p) < Math.max(36, ray.origin.distanceTo(p) * 0.022); });
      if (hit) this.lotDrag = { kind: hit.kind, value: null };
      return;
    }
    if (this.mode !== 'streets' || this.pts.length) return;
    const pin = this.pinAt(ndc);
    if (!pin) return;
    if (pin.kind === 'via' && e.altKey) {
      removeVia(this.net, pin.edge, pin.k);
      this.spent = true;
      this.groundDirty = true;
      this.build('Remove street bend');
      return;
    }
    this.drag = { pin, from: pin.at, moved: false };
  }

  move(_e: PointerEvent, ndc: Vector2): void {
    if (this.lotDrag) {
      const q = this.pointAt(ndc);
      if (q) { this.lotDrag.value = this.lotDragValue(q); this.lotDrag.at = q; this.redraw(); }
      return;
    }
    if (!this.drag) { this.hoverAt(ndc); return; }
    const p = this.pointAt(ndc);
    if (!p) return;
    const { pin } = this.drag;
    if (Math.hypot(p[0] - this.drag.from[0], p[1] - this.drag.from[1]) > 4) this.drag.moved = true;
    if (pin.kind === 'node') moveNode(this.net, pin.node, p); else moveVia(this.net, pin.edge, pin.k, p);
    this.hover = null;
    this.redraw();
  }

  /** Lets go of a pin: the move is built, and a street end dropped on another node joins it. */
  private drop(): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (!d.moved) {
      // A click on a bend selects its street; one on a street's end or a junction starts a street from it.
      if (d.pin.kind === 'via') this.selected = d.pin.edge; else this.pts.push(d.pin.at);
      this.editor.emit('streets');
      this.redraw();
      return;
    }
    if (d.pin.kind === 'node') {
      const at = this.net.nodes[d.pin.node];
      const other = this.net.nodes.findIndex((n, i) => i !== (d.pin as { node: number }).node && Math.hypot(n[0] - at[0], n[1] - at[1]) <= this.snapTol);
      if (other >= 0) mergeNodes(this.net, d.pin.node, other);
    }
    this.groundDirty = true;
    this.build('Move street point');
  }
  hoverAt(ndc: Vector2): void {
    if (this.mode !== 'streets') {
      const q = this.pointAt(ndc);
      const id = q ? this.parcelAt(q[0], q[1])?.id ?? null : null;
      if (id !== this.hoverId) { this.hoverId = id; this.redraw(); }
      return;
    }
    const p = this.pointAt(ndc);
    this.hover = p ? snapPoint(this.net, p, this.snapTol).at : null;
    this.redraw();
  }

  up(e: PointerEvent, ndc: Vector2): void {
    if (this.lotDrag) { this.dropLot(); return; }
    if (this.mode !== 'streets') { this.pickLot(ndc, e); return; }
    if (this.drag) { this.drop(); return; }
    if (this.spent) { this.spent = false; return; }
    const now = performance.now();
    const double = now - this.lastClick.t < 350 && Math.hypot(e.clientX - this.lastClick.x, e.clientY - this.lastClick.y) < 6;
    this.lastClick = { t: now, x: e.clientX, y: e.clientY };
    const p = this.pointAt(ndc);
    if (!p) return;
    const s = snapPoint(this.net, p, this.snapTol);
    if (e.altKey && s.kind === 'edge') { this.selected = s.edge; this.editor.emit('streets'); this.redraw(); return; }
    // Shift+click on the selected street adds a bend there.
    if (e.shiftKey && !this.pts.length && s.kind === 'edge' && s.edge === this.selected) {
      insertVia(this.net, s.edge, s.seg, s.at);
      this.groundDirty = true;
      this.build('Add street bend');
      return;
    }
    if (double) { this.finish(); return; }
    // Clicking a street's end or part way along a street joins it: the street stops there.
    this.pts.push(s.kind === 'none' ? p : s.at);
    if (s.kind !== 'none' && this.pts.length > 1) { this.finish(); return; }
    this.redraw();
  }

  key(e: KeyboardEvent): boolean {
    if (this.mode !== 'streets') {
      if (e.key === 'Escape' && this.lotId) { this.lotId = null; this.lotIds.clear(); this.redraw(); this.editor.emit('streets'); return true; }
      return false;
    }
    if (e.key === 'Escape' && this.drag) {
      const { pin, from } = this.drag;
      if (pin.kind === 'node') moveNode(this.net, pin.node, from); else moveVia(this.net, pin.edge, pin.k, from);
      this.drag = null;
      this.redraw();
    } else if (e.key === 'Enter' && this.pts.length) this.finish();
    else if (e.key === 'Escape' && this.pts.length) { this.pts = []; this.redraw(); }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && this.pts.length) { this.pts.pop(); this.redraw(); }
    else if (e.key === 'Delete' && this.selected >= 0) this.removeSelected();
    else return false;
    return true;
  }

  finish(): void {
    if (this.doc !== this.editor.doc) { this.pts = []; this.reload(); return; }
    const pts = this.pts;
    this.pts = [];
    if (pts.length < 2) { this.redraw(); return; }
    const i = addStreet(this.net, pts, { ...this.street }, this.snapTol);
    if (i < 0) { toast(this.editor.container, 'That street is too short'); this.redraw(); return; }
    this.selected = i;
    this.groundDirty = true;
    this.build('Draw street');
  }

  private redraw(): void {
    const z = 48;
    const seg: number[] = [], mark: number[] = [];
    const line = (pts: XY[], out: number[]) => { for (let i = 0; i + 1 < pts.length; i++) out.push(pts[i][0], pts[i][1], z, pts[i + 1][0], pts[i + 1][1], z); };
    const active = this.editor.tools?.current === this;
    if (active) {
      this.net.edges.forEach((_, i) => line(streetLine(this.net, i), i === this.selected ? mark : seg));
      this.net.nodes.forEach((n) => mark.push(n[0] - 28, n[1], z, n[0] + 28, n[1], z, n[0], n[1] - 28, z, n[0], n[1] + 28, z));
      // The selected street's bends: small squares.
      this.net.edges[this.selected]?.via?.forEach(([x, y]) => { const r = 20; mark.push(x - r, y - r, z, x + r, y - r, z, x + r, y - r, z, x + r, y + r, z, x + r, y + r, z, x - r, y + r, z, x - r, y + r, z, x - r, y - r, z); });
      const path = this.hover && this.pts.length ? [...this.pts, this.hover] : this.pts;
      line(path, mark);
      if (this.hover && !this.pts.length) mark.push(this.hover[0] - 16, this.hover[1], z, this.hover[0] + 16, this.hover[1], z, this.hover[0], this.hover[1] - 16, z, this.hover[0], this.hover[1] + 16, z);
    }
    // Lot outlines: by type in lots mode, by zone in zones mode; the picked lot white, the one under the pointer yellow.
    const cols: number[] = [], outline: number[] = [];
    if (active && this.mode !== 'streets' && this.net.edges.length) {
      const colour = (p: Parcel): [number, number, number] => {
        if (this.lotIds.has(p.id)) return [1, 1, 1];
        if (p.id === this.hoverId) return [1, 0.9, 0.2];
        const s = this.net.lots?.[p.id];
        const hex = (LOT_TYPES.find((t) => t.id === lotTypeOf(p, s))?.colour ?? '#888888');
        const n = parseInt(hex.slice(1), 16);
        return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
      };
      for (const p of this.parcels) {
        const c = colour(p);
        for (let i = 0; i < p.poly.length; i++) {
          const a = p.poly[i], b = p.poly[(i + 1) % p.poly.length];
          outline.push(a.x, a.y, 64, b.x, b.y, 64);
          cols.push(...c, ...c);
        }
        // The sides that have a wall: a bright line over the outline.
        const w = wallsOf(this.net.lots?.[p.id]), q = lotCorners(p);
        if (q && p.front && p.back) {
          const sideLines: [Side, Vector2, Vector2][] = [['front', p.front[0], p.front[1]], ['left', p.front[0], p.back[0]], ['right', p.front[1], p.back[1]], ['back', p.back[0], p.back[1]]];
          for (const [k, a, b] of sideLines) if (w[k]) { outline.push(a.x, a.y, 72, b.x, b.y, 72); cols.push(0.2, 0.85, 1, 0.2, 0.85, 1); }
        }
      }
    }
    {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(outline), 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(cols), 3));
      this.outline.geometry.dispose();
      this.outline.geometry = g;
    }
    if (active) {
      for (const h of this.lotHandles()) { const r = 24, { x, y } = h.at; mark.push(x - r, y - r, 72, x + r, y - r, 72, x + r, y - r, 72, x + r, y + r, 72, x + r, y + r, 72, x - r, y + r, 72, x - r, y + r, 72, x - r, y - r, 72); }
      // While dragging: a line from the lot's middle to where the boundary will go.
      const p = this.lotDrag?.at ? this.lot : null;
      if (p && this.lotDrag?.at) mark.push(p.centre.x, p.centre.y, 72, this.lotDrag.at[0], this.lotDrag.at[1], 72);
    }
    for (const [obj, arr] of [[this.lines, seg], [this.marks, mark]] as const) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(arr), 3));
      obj.geometry.dispose();
      obj.geometry = g;
    }
    this.editor.status = !active ? '' : this.mode === 'lots' ? `Lots: ${this.parcels.length} · click a lot to select it, click again to let go${this.lotId ? ` · ${this.lotId}` : ''}`
      : this.pts.length
      ? `Street: ${this.pts.length} point${this.pts.length > 1 ? 's' : ''} · click to add · click on a street to join it · Enter or double-click: build · Backspace: remove a point · Esc: cancel`
      : `Streets: ${this.net.edges.length} · drag a point to move it · Shift+click the selected street: add a bend · Alt+click a bend: remove it${this.dirty ? ' · changes not built yet (Build streets in the panel)' : ''}`;
  }
}
