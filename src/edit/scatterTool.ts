import { Box3Helper, BufferGeometry, Float32BufferAttribute, Group, Line, LineBasicMaterial, LineLoop, LineSegments, Vector2, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import { entityNode } from './actions.ts';
import { EntityRenderer } from '../render/entityRenderer.ts';
import { MODEL_BOUNDS } from '../gen/poi/models.ts';
import { VmfDocument, type MapEntity } from '../vmf/map.ts';
import { toast } from '../ui/dom.ts';
import { commitPlan, planBrush, planLine, planStamp, propsNear, scatteredCount, selectScatter, removeScatterNear, wallAlign, wallUnder, type ScatterPlan } from './props.ts';
import { nudgeProps, propsUnder, settleProps } from './seating.ts';
import { propPreset, MAX_LINE } from '../gen/propScatter.ts';
import { composition } from '../gen/propCover.ts';
import { rerollScatter, scatterFilter, scatterSettings, scatterState, scatterPreview } from '../ui/propPanel.ts';
import type { Tool, ToolName } from './tools.ts';

const UP = new Vector3(0, 0, 1);
const OK = 0x7fd1c1, NONE = 0xe8905a;
/** Dabs along a scatter drag are at least this far apart. */
const STEP = 48;
/** Points of a line stroke are at least this far apart. */
const POINT = 48;
/** A pointer that moves less than this between down and up was a click. */
const CLICK = 24;

/**
 * Set dressing with three ways of working (the mode in the tool options).
 *
 * Scatter: a radius brush. The preset's layout is fixed over the map (the same seed puts the same props at the same places,
 * wherever the circle is), and the brush only decides how much of it is laid: what the preview shows under the circle is
 * exactly what a click lays, and dragging lays more of the same layout without doubling anything up.
 *
 * Stamp: one group of cover where you click, turned the way you drag; its content depends only on the seed, so turning or
 * moving it shows the same group.
 *
 * Line: a line of cover along a stroke (or from a click to a click): as many pieces as its length takes, following bends,
 * a lane through it now and then.
 *
 * Each draws the props it would lay (real models, with boxes) and a click or the end of a stroke lays exactly those.
 * One drag is one undo step. Settings live in propPanel.ts so the tool options, the Selection panel and fences share them.
 */
export class ScatterTool implements Tool {
  name: ToolName = 'scatter';
  private editor: Editor;
  private group = new Group();
  private ring: LineLoop;
  private arrow: LineSegments;
  private pathLine: Line;
  private helpers = new Group();
  /** Real prop models for the ghost preview. */
  private ghosts: EntityRenderer;
  private point: Vector3 | null = null;
  private normal = UP.clone();
  private plan: ScatterPlan | null = null;
  private planKey = '';
  private dirty = true;
  private queued = 0;
  private shift = false;
  private stroke = { active: false, depth: 0, placed: 0, last: new Vector3(), made: new Set<MapEntity>() };
  /** Stamp: where it was pressed, and the way it faces. */
  private stamp = { anchor: null as Vector3 | null, yaw: 0, manual: false, alignAt: null as Vector3 | null };
  /** Line: the points of the stroke so far, whether the pointer is down, and a click-set start waiting for its end. */
  private line = { pts: [] as Vector3[], down: false, start: null as Vector3 | null, pending: false, moved: 0 };
  /** A Settle or Nudge stroke: the props it has had, and its work queued in order. */
  private adjust = { active: false, depth: 0, done: new Set<MapEntity>(), moved: 0, work: Promise.resolve() };
  /** Props from the most recent dab/stroke, so they can be selected as a group. */
  private lastMade: MapEntity[] = [];
  /** The line in the tool options that says what the brush would do here; kept up to date without redrawing the panel. */
  readonly summaryEl = document.createElement('p');

  constructor(editor: Editor) {
    this.editor = editor;
    this.summaryEl.className = 'hint prop-summary';
    const points: number[] = [];
    const segments = 96;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      points.push(Math.cos(a), Math.sin(a), 0);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    this.ring = new LineLoop(geometry, new LineBasicMaterial({ color: OK, transparent: true, opacity: 0.95, depthTest: false }));
    this.ring.renderOrder = 20;
    // the way a stamp faces: a line from its middle, with a head
    const ag = new BufferGeometry();
    ag.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 0, 0, 0.82, 0.1, 0, 1, 0, 0, 0.82, -0.1, 0], 3));
    this.arrow = new LineSegments(ag, new LineBasicMaterial({ color: OK, depthTest: false }));
    this.arrow.renderOrder = 21;
    this.pathLine = new Line(new BufferGeometry(), new LineBasicMaterial({ color: OK, depthTest: false }));
    this.pathLine.renderOrder = 21;
    this.ghosts = new EntityRenderer(editor.materials);
    this.ghosts.showMarkers = false;
    this.ghosts.showProps = true;
    this.ghosts.group.name = 'prop-scatter-ghosts';
    this.group.name = 'prop-scatter-brush';
    this.group.add(this.ring, this.arrow, this.pathLine, this.helpers, this.ghosts.group);
    this.group.visible = false;
    editor.scene.add(this.group);
    // Anything that changes the layout or the map: the plan is made again.
    const stale = () => { this.dirty = true; if (this.group.visible) this.schedule(); };
    for (const ev of ['scatterpreview', 'document', 'change']) editor.on(ev, stale);
  }

  private onKey = (e: KeyboardEvent) => { this.shift = e.shiftKey; if (this.line.pending || this.line.down) { this.dirty = true; this.schedule(); } };

  activate(): void {
    this.dirty = true;
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    this.summaryEl.textContent = this.summary();
  }

  deactivate(): void {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    this.stroke.active = false;
    this.cancelLine();
    this.stamp.anchor = null;
    this.lastMade = [];
    this.point = null;
    this.plan = null;
    this.clearGhosts();
    this.group.visible = false;
  }

  private get mode() { return scatterState.mode; }
  private get adjusting() { return this.mode === 'seat' || this.mode === 'nudge'; }

  /** Settles or nudges the props under the brush that this stroke has not had yet. */
  private adjustDab(): void {
    const s = this.adjust, mode = this.mode;
    const ents = propsUnder(this.editor, this.point!, scatterState.radius).filter((e) => !s.done.has(e));
    if (!ents.length) return;
    for (const e of ents) s.done.add(e);
    s.work = s.work.then(async () => {
      const r = mode === 'seat' ? await settleProps(this.editor, ents, scatterState.sink) : await nudgeProps(this.editor, ents, scatterState.nudge);
      s.moved += r.moved;
    }).catch((e) => console.warn('[seating]', e));
  }

  private adjustEnd(): void {
    const s = this.adjust, label = this.mode === 'seat' ? 'Settle props brush' : 'Nudge props brush', verb = this.mode === 'seat' ? 'Settled' : 'Nudged';
    s.active = false;
    void s.work.then(() => {
      this.editor.history.squash(s.depth, label);
      toast(this.editor.container, s.moved ? `${verb} ${s.moved} prop${s.moved === 1 ? '' : 's'}` : s.done.size ? 'Nothing needed to move' : 'No props under the brush', 1800);
      this.editor.emit('selection');
    });
  }

  /** The point under the cursor on the world, if any. */
  private aim(ndc: Vector2): boolean {
    const hit = this.editor.world.raycast(this.editor.raycaster(ndc));
    if (!hit) { this.point = null; return false; }
    this.point = hit.point.clone();
    this.normal = (hit.normal ?? UP).clone().normalize();
    // (Pointing at the top of a wall means the wall.)
    const wall = this.mode === 'scatter' && this.normal.z > 0.9 ? wallUnder(hit.solid, hit.point, this.editor.raycaster(ndc).ray.origin) : null;
    if (wall) { this.point = wall.point; this.normal = wall.normal; }
    return true;
  }

  /** The points of the line as it stands: the stroke so far, or the click-set start to the cursor (straight with Shift). */
  private linePath(): Vector3[] {
    const l = this.line;
    if (l.down && l.pts.length) {
      if (!this.shift || !this.point) return l.pts;
      return [l.pts[0], this.straight(l.pts[0], this.point)];
    }
    if (l.pending && l.start && this.point) return [l.start, this.shift ? this.straight(l.start, this.point) : this.point];
    return [];
  }

  /** A point from `a` towards `b` turned to the nearest 15° step. */
  private straight(a: Vector3, b: Vector3): Vector3 {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const ang = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 12)) * (Math.PI / 12);
    return new Vector3(a.x + Math.cos(ang) * d, a.y + Math.sin(ang) * d, b.z);
  }

  private cancelLine(): void {
    this.line = { pts: [], down: false, start: null, pending: false, moved: 0 };
    this.dirty = true;
  }

  /** The plan for what the brush would do now (kept while nothing it depends on changes). */
  private current(): ScatterPlan | null {
    const s = scatterSettings();
    const only = scatterFilter();
    const f = `${s.preset}|${s.seed}|${s.amount}|${s.cover}|${only.shape}|${only.comp ?? ''}|${scatterState.mirror}|${scatterState.turn}`;
    const r = (v: number) => Math.round(v);
    let key = '';
    let make: (() => ScatterPlan) | null = null;
    if (this.mode === 'scatter' && this.point) {
      const p = this.point;
      key = `S${r(p.x)},${r(p.y)},${r(p.z)}|${scatterState.radius}|${f}`;
      const n = this.normal.clone();
      key += `|${r(n.x * 10)},${r(n.y * 10)},${r(n.z * 10)}`;
      make = () => planBrush(this.editor, p, scatterState.radius, { ...s, turn: scatterState.turn }, this.stroke.made, only, n);
    } else if (this.mode === 'stamp' && (this.stamp.anchor ?? this.point)) {
      const p = this.stamp.anchor ?? this.point!;
      const yaw = this.stampYaw(p);
      key = `P${r(p.x)},${r(p.y)},${r(p.z)}|${yaw}|${f}`;
      make = () => planStamp(this.editor, p, yaw, scatterState.mirror, s, only);
    } else if (this.mode === 'line') {
      const path = this.linePath();
      if (path.length >= 2) {
        key = `L${path.map((p) => `${r(p.x)},${r(p.y)}`).join(';')}|${f}`;
        make = () => planLine(this.editor, path, scatterState.mirror, s, only);
      }
    }
    if (!make) { this.plan = null; this.planKey = ''; return null; }
    if (this.plan && !this.dirty && key === this.planKey) return this.plan;
    this.plan = make();
    this.planKey = key;
    this.dirty = false;
    return this.plan;
  }

  /** The turn of a stamp: the one the user set, or along the nearest wall, or as it was. */
  private stampYaw(at: Vector3): number {
    const st = this.stamp;
    if (!st.manual && !st.anchor && (!st.alignAt || st.alignAt.distanceTo(at) > 64)) {
      st.alignAt = at.clone();
      const w = wallAlign(this.editor, at);
      if (w !== null) st.yaw = Math.round(w / 5) * 5;
    }
    return st.yaw;
  }

  private clearGhosts(): void {
    for (const child of [...this.helpers.children]) {
      this.helpers.remove(child);
      const helper = child as Box3Helper;
      helper.geometry?.dispose?.();
      (helper.material as { dispose?: () => void }).dispose?.();
    }
    this.ghosts.group.visible = false;
    this.ghosts.sync(VmfDocument.empty());
  }

  private schedule(): void {
    if (this.queued) return;
    this.queued = window.setTimeout(() => { this.queued = 0; this.refresh(); }, 16);
  }

  private tint(ok: boolean): void {
    for (const m of [this.ring.material, this.arrow.material, this.pathLine.material] as LineBasicMaterial[]) m.color.setHex(ok ? OK : NONE);
  }

  /** Draws the cursor marks and, with the preview on, the props the plan would lay. */
  private refresh(): void {
    this.summaryEl.textContent = this.summary();
    const mode = this.mode;
    const at = mode === 'stamp' ? (this.stamp.anchor ?? this.point) : this.point;
    this.arrow.visible = false;
    this.pathLine.visible = false;
    if (!at) { this.group.visible = false; return; }
    this.group.visible = true;
    this.ring.visible = true;
    this.ring.position.copy(at).addScaledVector(this.normal, 2);
    this.ring.quaternion.setFromUnitVectors(UP, this.normal);
    this.ring.scale.setScalar(mode === 'scatter' ? scatterState.radius : 28);
    if (mode === 'stamp') {
      this.arrow.visible = true;
      this.arrow.position.copy(at).addScaledVector(this.normal, 3);
      this.arrow.rotation.set(0, 0, (this.stampYaw(at) * Math.PI) / 180);
      this.arrow.scale.setScalar(96);
    }
    if (this.adjusting) { this.ring.scale.setScalar(scatterState.radius); this.tint(true); this.clearGhosts(); return; }
    const path = mode === 'line' ? this.linePath() : [];
    if (path.length >= 2) {
      this.pathLine.visible = true;
      this.pathLine.geometry.setAttribute('position', new Float32BufferAttribute(path.flatMap((p) => [p.x, p.y, p.z + 3]), 3));
      this.pathLine.geometry.computeBoundingSphere();
    }
    if (this.stroke.active) { this.clearGhosts(); return; }
    const plan = this.current();
    const n = plan?.placements.length ?? 0;
    this.tint(!!n || (mode === 'line' && !plan));
    this.clearGhosts();
    if (!scatterPreview.enabled || !plan || !n) return;
    const doc = VmfDocument.empty();
    for (const p of plan.placements) {
      const info = MODEL_BOUNDS[p.model];
      doc.addEntity(entityNode(this.editor, info && info[6] === 1 ? 'prop_static' : 'prop_dynamic', p.origin.clone().round(), {
        model: `models/${p.model}.mdl`,
        angles: p.angles.map((a) => Math.round(a * 10) / 10).join(' '),
        solid: '6',
      }));
      const helper = new Box3Helper(p.box.clone(), OK);
      const mat = helper.material as { transparent: boolean; opacity: number };
      mat.transparent = true;
      mat.opacity = 0.5;
      this.helpers.add(helper);
    }
    this.ghosts.sync(doc);
    this.ghosts.group.visible = true;
  }

  /** What the brush would do here, in words, for the tool options. */
  summary(): string {
    const mode = this.mode;
    if (this.adjusting) return '';
    if (mode === 'line') {
      if (this.line.down) { const p = this.current(); return p ? this.describe(p) : 'Keep dragging…'; }
      if (this.line.pending) { const p = this.current(); return p ? this.describe(p) : 'Click the end of the line (Esc cancels).'; }
      return 'Drag a stroke, or click where the line starts.';
    }
    if (!this.point && !this.stamp.anchor) return 'Move the brush over a surface.';
    const plan = this.current();
    if (!plan) return '';
    return this.describe(plan);
  }

  private describe(plan: ScatterPlan): string {
    const n = plan.placements.length;
    const first = plan.placements.find((p) => p.cover);
    const label = first?.cover ? composition(first.cover.id)?.label : undefined;
    if (!n) {
      if (plan.reason) return plan.reason;
      return 'Nothing fits here: the spot is taken, or the layout has no group under the circle. Try a larger radius, a higher amount, another layout, or another place.';
    }
    const groups = new Set(plan.placements.filter((p) => p.cover).map((p) => p.cover!.n)).size;
    if (this.mode !== 'scatter') return `${label ?? 'Group'}: ${n} prop${n === 1 ? '' : 's'} would be laid${this.mode === 'line' ? ` along ${Math.round(Math.min(this.pathLength(), MAX_LINE))} units` : ''}.`;
    return `${n} prop${n === 1 ? '' : 's'} would be laid here${groups ? ` (${groups} cover group${groups === 1 ? '' : 's'})` : ''}${plan.gone.length ? `, replacing ${plan.gone.length}` : ''}.`;
  }

  private pathLength(): number {
    const p = this.linePath();
    let d = 0;
    for (let i = 1; i < p.length; i++) d += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
    return d;
  }

  /** Lays the plan for where the brush is; the same one the preview shows. */
  private dab(): number {
    const plan = this.current();
    if (!plan || (!plan.placements.length && !plan.gone.length)) return 0;
    const r = commitPlan(this.editor, plan);
    for (const e of r.made) { this.stroke.made.add(e); this.lastMade.push(e); }
    this.dirty = true;
    return r.placed;
  }

  /** One undo step for what a stamp or a line laid. */
  private commitOne(label: string): void {
    const depth = this.editor.history.depth;
    const n = this.dab();
    if (n) this.editor.history.squash(depth, label);
    toast(this.editor.container, n ? `${n} prop${n === 1 ? '' : 's'} placed` : (this.plan?.reason ?? 'Nothing fits there'), 1800);
    this.editor.emit('selection');
  }

  down(_e: PointerEvent, ndc: Vector2): void {
    if (!this.aim(ndc)) return;
    const p = this.point!;
    if (this.adjusting) {
      this.adjust = { active: true, depth: this.editor.history.depth, done: new Set(), moved: 0, work: Promise.resolve() };
      this.adjustDab();
      this.refresh();
      return;
    }
    if (this.mode === 'stamp') {
      this.stamp.anchor = p.clone();
      this.refresh();
      return;
    }
    if (this.mode === 'line') {
      if (this.line.pending) { this.line.down = true; this.line.moved = 0; this.refresh(); return; }
      this.line = { pts: [p.clone()], down: true, start: p.clone(), pending: false, moved: 0 };
      this.refresh();
      return;
    }
    this.stroke = { active: true, depth: this.editor.history.depth, placed: 0, last: p.clone(), made: new Set() };
    this.lastMade = [];
    this.stroke.placed += this.dab();
    this.refresh();
  }

  move(_e: PointerEvent, ndc: Vector2): void {
    if (this.adjusting) {
      if (this.adjust.active && this.aim(ndc)) { this.adjustDab(); this.refresh(); }
      return;
    }
    if (this.mode === 'stamp' && this.stamp.anchor) {
      if (!this.aim(ndc)) return;
      const a = this.stamp.anchor, p = this.point!;
      if (Math.hypot(p.x - a.x, p.y - a.y) > 32) {
        const step = this.shift ? 15 : 5;
        this.stamp.yaw = Math.round((Math.atan2(p.y - a.y, p.x - a.x) * 180 / Math.PI) / step) * step;
        this.stamp.manual = true;
      }
      this.refresh();
      return;
    }
    if (this.mode === 'line' && this.line.down) {
      if (!this.aim(ndc)) return;
      const p = this.point!, l = this.line;
      l.moved = Math.max(l.moved, p.distanceTo(l.pts[0] ?? l.start ?? p));
      if (!l.pending && l.pts.length && p.distanceTo(l.pts[l.pts.length - 1]) >= POINT) l.pts.push(p.clone());
      this.dirty = true;
      this.refresh();
      return;
    }
    if (!this.stroke.active || !this.aim(ndc) || this.point!.distanceTo(this.stroke.last) < Math.min(STEP, scatterState.radius / 3)) return;
    this.stroke.placed += this.dab();
    this.stroke.last.copy(this.point!);
    this.refresh();
  }

  up(): void {
    if (this.adjusting) { if (this.adjust.active) this.adjustEnd(); return; }
    if (this.mode === 'stamp' && this.stamp.anchor) {
      this.commitOne(`Scatter props stamp (${propPreset(scatterState.preset).label})`);
      this.stamp.anchor = null;
      this.dirty = true;
      this.refresh();
      return;
    }
    if (this.mode === 'line' && this.line.down) {
      const l = this.line;
      l.down = false;
      const label = `Scatter props line (${propPreset(scatterState.preset).label})`;
      if (l.pending) {
        // the second click of a click-click line: lay a straight line from the start to here
        if (this.linePath().length >= 2) this.commitOne(label);
        this.cancelLine();
      } else if (l.moved < CLICK) {
        // a click, not a drag: the start is set, and the next click is the end
        l.pending = true;
        l.pts = [];
      } else {
        if (this.point && this.shift) l.pts = [l.pts[0], this.straight(l.pts[0], this.point)];
        else if (this.point && l.pts.length && this.point.distanceTo(l.pts[l.pts.length - 1]) > 8) l.pts.push(this.point.clone());
        l.down = true;
        if (l.pts.length >= 2) this.commitOne(label);
        this.cancelLine();
      }
      this.dirty = true;
      this.refresh();
      return;
    }
    if (!this.stroke.active) return;
    this.stroke.active = false;
    this.editor.history.squash(this.stroke.depth, `Scatter props brush (${propPreset(scatterState.preset).label})`);
    toast(this.editor.container, this.stroke.placed ? `${this.stroke.placed} prop${this.stroke.placed === 1 ? '' : 's'} placed along the brush` : 'Nothing fits there', 1800);
    this.stroke.placed = 0;
    this.stroke.made = new Set();
    this.dirty = true;
    this.editor.emit('selection');
    this.refresh();
  }

  hoverAt(ndc: Vector2): void {
    if (this.stroke.active || this.line.down || this.stamp.anchor) return;
    this.aim(ndc);
    this.refresh();
  }

  key(e: KeyboardEvent): boolean {
    const mode = this.mode;
    if (this.adjusting) return false;
    if (e.key === 'Escape' && (this.line.pending || this.line.down)) { this.cancelLine(); this.refresh(); return true; }
    if (mode === 'scatter' && (e.key === ',' || e.key === '.')) {
      scatterState.turn = (scatterState.turn + (e.key === ',' ? -15 : 15) + 360) % 360;
      this.dirty = true;
      this.editor.emit('scatterhover');
      this.refresh();
      return true;
    }
    if (mode !== 'scatter') {
      if (e.key === 'm' || e.key === 'M') { scatterState.mirror = !scatterState.mirror; this.dirty = true; this.editor.emit('scatterhover'); this.refresh(); return true; }
      if (mode === 'stamp' && (e.key === ',' || e.key === '.')) {
        this.stamp.yaw = (this.stamp.yaw + (e.key === ',' ? -15 : 15) + 360) % 360;
        this.stamp.manual = true;
        this.dirty = true;
        this.refresh();
        return true;
      }
      if (mode === 'stamp' && e.key === 'Enter' && this.point) { this.commitOne('Scatter props stamp'); this.dirty = true; this.refresh(); return true; }
      if (e.code === 'Space') { rerollScatter(this.editor); this.dirty = true; this.editor.emit('scatterhover'); this.refresh(); return true; }
      return false;
    }
    if (e.key === 'Enter' && this.point) {
      this.stroke.made = new Set();
      this.lastMade = [];
      const n = this.dab();
      toast(this.editor.container, n ? `${n} prop${n === 1 ? '' : 's'} placed` : 'Nothing fits here', 1400);
      this.editor.emit('selection');
      return true;
    }
    if (e.code === 'Space' && this.point) {
      this.rerollUnderBrush();
      return true;
    }
    if (e.shiftKey && (e.key === 'a' || e.key === 'A') && this.point
      && !this.editor.controls.isLooking && !this.editor.topView.panning) {
      const n = selectScatter(this.editor, this.point, scatterState.radius, this.lastMade);
      toast(this.editor.container, n ? `${n} scattered prop${n === 1 ? '' : 's'} selected` : 'No scattered props under the brush', 1600);
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.point) {
      const n = removeScatterNear(this.editor, this.point, scatterState.radius);
      if (n) toast(this.editor.container, `${n} scattered prop${n === 1 ? '' : 's'} removed`, 1600);
      this.editor.emit('selection');
      return true;
    }
    return false;
  }

  selectUnderBrush(): number {
    return this.point ? selectScatter(this.editor, this.point, scatterState.radius, this.lastMade) : 0;
  }

  /** A new layout; props already under the brush are laid again from it, otherwise only the preview changes. */
  rerollUnderBrush(): number {
    if (this.mode !== 'scatter') { rerollScatter(this.editor); this.dirty = true; this.refresh(); return 0; }
    if (!this.point) return 0;
    const had = propsNear(this.editor, this.point, scatterState.radius).length > 0;
    rerollScatter(this.editor);
    this.dirty = true;
    const n = had ? this.dab() : 0;
    this.refresh();
    return n;
  }

  /** Lays the current amount and preset under the brush (the panel's live Amount slider). */
  applyUnderBrush(): number {
    if (!this.point) return 0;
    this.stroke.made = new Set();
    this.dirty = true;
    const n = this.dab();
    this.refresh();
    return n;
  }

  /** Count for the rail badge. */
  get count(): number {
    return scatteredCount(this.editor);
  }
}
