import { BufferAttribute, BufferGeometry, Group, LineBasicMaterial, LineSegments, Vector2, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import type { Tool, ToolName } from './tools.ts';
import { pickSurface } from './tools.ts';
import { toast } from '../ui/dom.ts';
import type { GroundNetwork } from '../gen/groundMesh.ts';
import { addStreet, defaultStreet, emptyNetwork, insertVia, mergeNodes, moveNode, moveVia, removeStreet, removeVia, snapPoint, streetLine, type NewStreet, type XY } from '../gen/streetNet.ts';
import { applyStreets, readStreets, redressStreets } from '../gen/streetStore.ts';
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
  private lastClick = { t: 0, x: 0, y: 0 };
  /** The document the working copy was taken from. */
  private doc: unknown = null;
  /** A pin being dragged: where it was, and whether it has moved. */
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
    for (const l of [this.lines, this.marks]) { l.renderOrder = 12; l.frustumCulled = false; g.add(l); }
    editor.scene.add(g);
    // Another map opened: its streets (or none) are the working copy now, and nothing of the last map's waits to be built.
    editor.on('document', () => { this.doc = editor.doc; this.groundDirty = this.dressDirty = false; this.pts = []; this.drag = null; this.selected = -1; this.net = readStreets(editor.doc) ?? emptyNetwork(); this.redraw(); this.editor.emit('streets'); });
    for (const ev of ['change', 'toolchange', 'generate']) editor.on(ev, () => { if (editor.tools?.current === this) { this.reload(); this.redraw(); } });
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
    } else {
      const t0 = performance.now();
      const r = applyStreets(this.editor, this.net, label);
      if (this.net.edges.length) {
        // The engine holds about 2,000 displacements: a big network is built with looser curves and fewer driveways, and says so.
        const eased = [r.tolerance > (this.net.tolerance ?? 3) ? 'curves loosened' : '', r.driveEvery === 0 ? 'driveways left out' : r.driveEvery > (this.net.driveways?.every ?? 1) ? `driveways on every ${r.driveEvery}${r.driveEvery === 2 ? 'nd' : r.driveEvery === 3 ? 'rd' : 'th'} lot` : ''].filter(Boolean);
        if (r.warnings.length) toast(this.editor.container, `${r.warnings[0]}${r.warnings.length > 1 ? ` (and ${r.warnings.length - 1} more)` : ''}`, 8000);
        else toast(this.editor.container, `Built ${r.brushes} displacements and ${r.props} props in ${Math.round((performance.now() - t0) / 100) / 10} s${eased.length ? ` · to stay under the engine's displacement limit: ${eased.join(', ')}` : ''}`, eased.length ? 7000 : 4500);
      }
    }
    this.reload();
    this.redraw();
    this.editor.emit('streets');
  }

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
    if (this.pts.length || e.button !== 0) return;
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
    const p = this.pointAt(ndc);
    this.hover = p ? snapPoint(this.net, p, this.snapTol).at : null;
    this.redraw();
  }

  up(e: PointerEvent, ndc: Vector2): void {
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
    for (const [obj, arr] of [[this.lines, seg], [this.marks, mark]] as const) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(arr), 3));
      obj.geometry.dispose();
      obj.geometry = g;
    }
    this.editor.status = !active ? '' : this.pts.length
      ? `Street: ${this.pts.length} point${this.pts.length > 1 ? 's' : ''} · click to add · click on a street to join it · Enter or double-click: build · Backspace: remove a point · Esc: cancel`
      : `Streets: ${this.net.edges.length} · drag a point to move it · Shift+click the selected street: add a bend · Alt+click a bend: remove it${this.dirty ? ' · changes not built yet (Build streets in the panel)' : ''}`;
  }
}
