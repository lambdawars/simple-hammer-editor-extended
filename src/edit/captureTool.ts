import { BufferAttribute, BufferGeometry, DoubleSide, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, Vector2, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import type { Tool, ToolName } from './tools.ts';
import { pickSurface } from './tools.ts';
import { groundAt } from './pathPins.ts';
import { toast } from '../ui/dom.ts';
import type { ZoneDef } from '../gen/groundMesh.ts';
import { ZONE_COLOURS } from '../gen/lotParcels.ts';
import { readCaptureAreas, saveCaptureAreas } from '../gen/captureStore.ts';
import { writeZones, zoneEntities } from '../gen/captureAreas.ts';
import { centroid, contains, fixZone, mergeZones, nextZoneId, rectPoly, rotateZone, scaleZone, splitZone, translateZone, trimApart, type Pt } from '../gen/zoneShapes.ts';

type Pin = { kind: 'v' | 'f' | 'c' | 'r'; i: number; at: Pt };

/**
 * The Capture tool: capture areas (a convex shape with a flag) for Annihilation-style maps. Pick an area and drag its yellow
 * handles: corners reshape it, the cross in the middle moves it, the handle above it turns it, and the flag moves inside it.
 * The areas belong to the map (`captureStore.ts`), not to a street network. *Write* makes a control point and a capture area
 * (trigger) of each shape, and once written they follow every edit.
 */
export class CaptureTool implements Tool {
  name: ToolName = 'capture';
  private editor: Editor;
  /** The map's areas (the working copy while one is being dragged). */
  zones: ZoneDef[] = [];
  /** The area being worked on (its handles show), and what a click does: pick or reshape, or add an area. */
  zoneId: number | null = null;
  zoneTool: 'shape' | 'place' = 'shape';
  /** Keep an area clear of the ones it overlaps when it is edited. */
  keepApart = true;
  private drag: { kind: Pin['kind']; i: number; before: ZoneDef[]; from: Pt; moved: boolean } | null = null;
  private fill: Mesh;
  private lines: LineSegments;

  constructor(editor: Editor) {
    this.editor = editor;
    this.fill = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.2, depthTest: false, side: DoubleSide }));
    this.lines = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.95 }));
    const g = new Group();
    for (const o of [this.fill, this.lines]) { o.renderOrder = 11; o.frustumCulled = false; g.add(o); }
    editor.scene.add(g);
    editor.on('document', () => { this.zoneId = null; this.drag = null; this.reload(); });
    for (const ev of ['change', 'toolchange']) editor.on(ev, () => { if (editor.tools?.current === this) this.reload(); });
  }

  /** Takes the map's areas as the working copy (not in the middle of a drag). */
  reload(): void {
    if (this.drag) return;
    this.zones = readCaptureAreas(this.editor.doc);
    if (this.zoneId !== null && !this.zones.some((z) => z.id === this.zoneId)) this.zoneId = null;
    this.redraw();
    this.editor.emit('capture');
  }

  get zone(): ZoneDef | null { return this.zones.find((z) => z.id === this.zoneId) ?? null; }

  activate(): void { this.reload(); }
  deactivate(): void { this.drag = null; this.zoneTool = 'shape'; this.redrawOff(); this.editor.status = ''; }

  // --- Edits ------------------------------------------------------------------------------------------------------

  /** Keeps changed areas in the map (one undo step), and in the map's capture entities when those have been written. */
  setAreas(zones: ZoneDef[], label: string): void {
    this.zones = zones;
    this.editor.history.group(label, () => {
      saveCaptureAreas(this.editor, zones, label);
      if (zoneEntities(this.editor).length) this.writeEntities();
    });
    this.redraw();
    this.editor.emit('capture');
  }

  /** An edited area made valid and (when `keepApart`) cut clear of the areas it overlaps. */
  private withZone(z: ZoneDef): ZoneDef[] {
    const all = this.zones.map((q) => (q.id === z.id ? fixZone(z) : q));
    return this.keepApart ? trimApart(all, z.id) : all;
  }

  addZone(at: Pt): void {
    const z = fixZone({ id: nextZoneId(this.zones), flag: at, poly: rectPoly(at, 2600, 2000, 0) });
    this.zoneId = z.id;
    this.zoneTool = 'shape';
    this.setAreas(this.keepApart ? trimApart([...this.zones, z], z.id) : [...this.zones, z], 'Add capture area');
  }

  deleteZone(id: number): void {
    if (this.zoneId === id) this.zoneId = null;
    this.setAreas(this.zones.filter((z) => z.id !== id), 'Delete capture area');
  }

  renameZone(id: number, name: string): void {
    this.setAreas(this.zones.map((z) => (z.id === id ? { ...z, name: name.trim() || undefined } : z)), 'Rename capture area');
  }

  scaleSelected(f: number): void { const z = this.zone; if (z) this.setAreas(this.withZone(scaleZone(z, centroid(z.poly), f)), 'Resize capture area'); }
  rotateSelected(deg: number): void { const z = this.zone; if (z) this.setAreas(this.withZone(rotateZone(z, centroid(z.poly), deg)), 'Turn capture area'); }

  /** The picked area and `otherId` as one (see `mergeZones`). */
  mergeSelected(otherId: number): void {
    const a = this.zone, b = this.zones.find((z) => z.id === otherId);
    if (!a || !b || a.id === b.id) return;
    const merged = mergeZones(a, b), rest = this.zones.filter((z) => z.id !== a.id && z.id !== b.id);
    this.setAreas(this.keepApart ? trimApart([...rest, merged], merged.id) : [...rest, merged], 'Merge capture areas');
  }

  splitSelected(): void {
    const z = this.zone;
    if (!z) return;
    const halves = splitZone(z, nextZoneId(this.zones));
    if (!halves) { toast(this.editor.container, 'That area is too thin to split'); return; }
    this.setAreas([...this.zones.filter((q) => q.id !== z.id), ...halves].sort((x, y) => x.id - y.id), 'Split capture area');
  }

  clearAll(): void { this.zoneId = null; this.setAreas([], 'Clear capture areas'); }

  /** Writes a control point and a capture area (trigger) for each area into the map. */
  writeEntities(): number {
    return writeZones(this.editor, this.zones, (x, y) => groundAt(this.editor, x, y) ?? 0);
  }

  // --- Pointer -----------------------------------------------------------------------------------------------------

  private pointAt(ndc: Vector2): Pt | null {
    const hit = pickSurface(this.editor, ndc);
    if (!hit) return null;
    const g = Math.max(8, this.editor.grid);
    return [Math.round(hit.point.x / g) * g, Math.round(hit.point.y / g) * g];
  }

  /** The handles of the picked area: its corners, its flag, its middle (to move it) and a turn handle beyond it. */
  private pins(): Pin[] {
    const z = this.zone;
    if (!z) return [];
    const c = centroid(z.poly), reach = Math.max(...z.poly.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])));
    return [
      ...z.poly.map((at, i): Pin => ({ kind: 'v', i, at })),
      { kind: 'f', i: 0, at: z.flag },
      { kind: 'c', i: 0, at: c },
      { kind: 'r', i: 0, at: [c[0], c[1] + reach + 320] },
    ];
  }

  private pinAt(ndc: Vector2): Pin | null {
    const ray = this.editor.raycaster(ndc).ray;
    let best: { pin: Pin; d: number } | null = null;
    for (const pin of this.pins()) {
      const q = new Vector3(pin.at[0], pin.at[1], 70), d = ray.distanceToPoint(q);
      // The flag and the middle sit nearer than a corner may: prefer them when the pointer is on both.
      const w = pin.kind === 'f' || pin.kind === 'c' ? 0.7 : 1;
      if (d * w < Math.max(34, ray.origin.distanceTo(q) * 0.024) && (!best || d * w < best.d)) best = { pin, d: d * w };
    }
    return best?.pin ?? null;
  }

  down(e: PointerEvent, ndc: Vector2): void {
    if (e.button !== 0 || this.zoneTool !== 'shape') return;
    const pin = this.pinAt(ndc);
    if (!pin) return;
    this.drag = { kind: pin.kind, i: pin.i, before: this.zones.map((z) => ({ ...z, poly: z.poly.map((p) => [...p] as Pt) })), from: pin.at, moved: false };
  }

  move(_e: PointerEvent, ndc: Vector2): void {
    const d = this.drag, z = d && d.before.find((q) => q.id === this.zoneId);
    if (!d || !z) return;
    const q = this.pointAt(ndc);
    if (!q) return;
    d.moved = d.moved || Math.hypot(q[0] - d.from[0], q[1] - d.from[1]) > 8;
    const i = d.i;
    let next: ZoneDef;
    if (d.kind === 'v') next = { ...z, poly: z.poly.map((p, k) => (k === i ? q : p)) };
    else if (d.kind === 'f') next = { ...z, flag: q };
    else if (d.kind === 'c') next = translateZone(z, q[0] - d.from[0], q[1] - d.from[1]);
    else {
      const c = centroid(z.poly);
      next = rotateZone(z, c, ((Math.atan2(q[1] - c[1], q[0] - c[0]) - Math.atan2(d.from[1] - c[1], d.from[0] - c[0])) * 180) / Math.PI);
    }
    this.zones = d.before.map((o) => (o.id === z.id ? fixZone(next) : o));
    this.redraw();
  }

  up(e: PointerEvent, ndc: Vector2): void {
    const d = this.drag;
    if (d) {
      this.drag = null;
      const z = this.zones.find((q) => q.id === this.zoneId);
      if (!d.moved || !z) { this.zones = d.before; this.redraw(); return; }
      const all = this.zones;
      this.zones = d.before;
      this.setAreas(this.keepApart ? trimApart(all, z.id) : all, 'Edit capture area');
      return;
    }
    const q = this.pointAt(ndc);
    if (!q) return;
    if (this.zoneTool === 'place') { this.addZone(q); return; }
    const hit = this.zones.filter((z) => contains(z.poly, q[0], q[1])).sort((a, b) => Math.hypot(a.flag[0] - q[0], a.flag[1] - q[1]) - Math.hypot(b.flag[0] - q[0], b.flag[1] - q[1]))[0];
    this.zoneId = hit ? (hit.id === this.zoneId ? this.zoneId : hit.id) : null;
    void e;
    this.redraw();
    this.editor.emit('capture');
  }

  hoverAt(): void {}

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') {
      if (this.drag) { this.zones = this.drag.before; this.drag = null; this.redraw(); return true; }
      if (this.zoneTool !== 'shape' || this.zoneId !== null) { this.zoneTool = 'shape'; this.zoneId = null; this.redraw(); this.editor.emit('capture'); return true; }
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.zoneId !== null && !this.drag) { this.deleteZone(this.zoneId); return true; }
    return false;
  }

  // --- Drawing -----------------------------------------------------------------------------------------------------

  private redrawOff(): void {
    for (const o of [this.fill.geometry, this.lines.geometry]) o.setAttribute('position', new BufferAttribute(new Float32Array(0), 3));
  }

  private redraw(): void {
    if (this.editor.tools?.current !== this) { this.redrawOff(); return; }
    const pos: number[] = [], col: number[] = [], lp: number[] = [], lc: number[] = [];
    const rgb = (hex: string): [number, number, number] => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
    const line = (a: Pt, b: Pt, c: [number, number, number], z = 72) => { lp.push(a[0], a[1], z, b[0], b[1], z); lc.push(...c, ...c); };
    for (const z of this.zones) {
      const base = rgb(ZONE_COLOURS[(z.id - 1) % ZONE_COLOURS.length]);
      const picked = z.id === this.zoneId;
      const c: [number, number, number] = picked ? [1, 1, 1] : base;
      // A translucent fill (the shape is convex: a fan from its first corner).
      const f: [number, number, number] = picked ? [base[0] * 0.5 + 0.5, base[1] * 0.5 + 0.5, base[2] * 0.5 + 0.5] : base;
      for (let i = 1; i + 1 < z.poly.length; i++) for (const p of [z.poly[0], z.poly[i], z.poly[i + 1]]) { pos.push(p[0], p[1], 50); col.push(...f); }
      z.poly.forEach((a, i) => { const b = z.poly[(i + 1) % z.poly.length]; line(a, b, c); if (picked) line([a[0], a[1] + 6], [b[0], b[1] + 6], c); });
      // The flag: a pole with a pennant, and a ring round its foot.
      const [x, y] = z.flag;
      line([x, y], [x, y + 190], c); line([x, y + 190], [x + 130, y + 150], c); line([x + 130, y + 150], [x, y + 110], c);
      for (let k = 0; k < 16; k++) { const a0 = (k / 16) * Math.PI * 2, a1 = ((k + 1) / 16) * Math.PI * 2; line([x + Math.cos(a0) * 60, y + Math.sin(a0) * 60], [x + Math.cos(a1) * 60, y + Math.sin(a1) * 60], c); }
    }
    const hc: [number, number, number] = [1, 0.85, 0.2];
    for (const pin of this.pins()) {
      const [x, y] = pin.at, r = pin.kind === 'v' ? 34 : 26;
      line([x - r, y - r], [x + r, y - r], hc, 74); line([x + r, y - r], [x + r, y + r], hc, 74); line([x + r, y + r], [x - r, y + r], hc, 74); line([x - r, y + r], [x - r, y - r], hc, 74);
      if (pin.kind === 'r') line(centroid(this.zone!.poly), pin.at, hc, 74);
    }
    const set = (geo: BufferGeometry, p: number[], c: number[]) => {
      geo.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
      geo.setAttribute('color', new BufferAttribute(new Float32Array(c), 3));
      geo.computeBoundingSphere();
    };
    set(this.fill.geometry, pos, col);
    set(this.lines.geometry, lp, lc);
    this.editor.status = this.zoneTool === 'place' ? 'Capture areas: click where the new area should be · Esc: cancel'
      : `Capture areas: ${this.zones.length} · click an area to pick it, drag its yellow handles to reshape, move or turn it, and its flag${this.zone ? ` · picked: ${this.zone.name || `zone_${this.zone.id}`}` : ''}`;
  }
}
