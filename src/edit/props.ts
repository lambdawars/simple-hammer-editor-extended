import { Box3, Raycaster, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import type { MapEntity, MapSolid } from '../vmf/map.ts';
import { buildBrushFaces } from '../geom/brush.ts';
import { entityNode } from './actions.ts';
import { groundUnder, solidTargets, visible, type DressContext, type DressTarget } from './dress.ts';
import { MODEL_BOUNDS } from '../gen/poi/models.ts';
import { alignYaw, layLine, onBrushedWall, sameSide, layStamp, propPreset, scatterProps, type CoverFilter, type GroundProbe, type PropPlacement, type ScatterEnv, type SurfaceFace } from '../gen/propScatter.ts';

/** The keys that mark what the scatter made: its preset and seed, and the side it was laid for. Compiles strip them. */
export const PROPS_KEY = 'she_props';
export const PROPFACE_KEY = 'she_propface';

/** A stored scatter: what a fence lays again after each rebuild. */
export interface PropSettings {
  preset: string;
  seed: number;
  /** Dressing: small props at the foot of walls and on the ground. */
  amount: number;
  /** Cover: compositions of larger pieces on open ground (none when missing). */
  cover?: number;
  /** Brush only: turn of the groups on open ground, in degrees. */
  turn?: number;
  /** Arctic rocks: how big the rocks are (1: as modelled) and how far apart they lie (1: usual; less is tighter). */
  size?: number;
  spread?: number;
  rubble?: number;
}

export interface PropResult { placed: number; removed: number; capped: number; made: MapEntity[] }

/** Materials that are not surfaces (tools, sky): nothing stands on them. */
const TOOL = /^(tools\/|editor\/)|skybox/i;

/** How thick a brush is across a face: the extent of all its corners along the face's normal. */
function thickness(solid: MapSolid, normal: Vector3): number {
  let lo = Infinity, hi = -Infinity;
  for (const f of buildBrushFaces(solid)) for (const v of f.verts) { const d = v.dot(normal); lo = Math.min(lo, d); hi = Math.max(hi, d); }
  return hi - lo;
}

/** Whether the ground is well below a wall face's foot (the wall over a window or a door). */
function hangs(editor: Editor, t: DressTarget): boolean {
  const low = Math.min(...t.verts.map((v) => v.z));
  const from = t.verts.reduce((s, v) => s.add(v), new Vector3()).divideScalar(t.verts.length).addScaledVector(t.normal, 12).setZ(low + 8);
  const hit = editor.world.raycast(new Raycaster(from, new Vector3(0, 0, -1), 0, 4096));
  return !!hit && hit.point.z < low - 8;
}

/** The faces of the targets props can stand on or against, judged for what the editor's world shows. */
export function propSurfaces(targets: DressTarget[], ctx: DressContext, editor: Editor): SurfaceFace[] {
  const isVisible = ctx.visible ?? ((t: DressTarget) => visible(editor, t));
  const groundOf = ctx.ground ?? ((t: DressTarget) => groundUnder(editor, t));
  const thick = new Map<MapSolid, Map<string, number>>();
  const out: SurfaceFace[] = [];
  for (const t of targets) {
    if (TOOL.test(t.side.material) || !isVisible(t)) continue;
    const wall = Math.abs(t.normal.z) < 0.3;
    const k = `${t.normal.x.toFixed(2)},${t.normal.y.toFixed(2)},${t.normal.z.toFixed(2)}`;
    const per = thick.get(t.solid) ?? new Map<string, number>();
    thick.set(t.solid, per);
    if (!per.has(k)) per.set(k, thickness(t.solid, t.normal));
    out.push({ id: t.side.id, verts: t.verts, normal: t.normal, thick: per.get(k)!, owner: t.solid.id, ...(wall ? { ground: groundOf(t), ...(!ctx.ground && hangs(editor, t) ? { raised: true } : {}) } : {}) });
  }
  return out;
}

/** Entities that mark where units start or a point is held: props keep a lane's width clear of them. */
const RESERVED = /^(info_player|info_start|control_point|info_target_wars|scrap_marker)/;

/** A brush as the obstacle test sees it: its box, and its planes for a closer look. */
interface Hull { box: Box3; owner: number; planes: { n: Vector3; d: number }[]; verts: Vector3[]; /** A displacement: the ground. */ ground: boolean }

/** The hulls of the map's solid brushes, kept until the map changes (so moving a brush cursor does not rebuild them). */
const hullCache = new WeakMap<Editor, { hulls: Hull[] | null; listening: boolean }>();

function hullsOf(editor: Editor): Hull[] {
  let c = hullCache.get(editor);
  if (!c) {
    c = { hulls: null, listening: false };
    hullCache.set(editor, c);
  }
  if (!c.listening) {
    c.listening = true;
    const drop = () => { c!.hulls = null; };
    for (const ev of ['change', 'document']) editor.on(ev, drop);
  }
  if (c.hulls) return c.hulls;
  const out: Hull[] = [];
  for (const solid of editor.doc.allSolids()) {
    if (solid.entity && ['trigger', 'func_brush_tool', 'func_areaportal'].some((k) => solid.entity!.classname.startsWith(k))) continue;
    if (solid.sides.every((side) => TOOL.test(side.material))) continue;
    const faces = buildBrushFaces(solid);
    const verts = faces.flatMap((f) => f.verts);
    if (!verts.length) continue;
    out.push({ box: new Box3().setFromPoints(verts), owner: solid.id, ground: solid.sides.some((side) => side.dispinfo), planes: faces.map((f) => ({ n: f.plane.normal.clone(), d: f.plane.normal.dot(f.verts[0]) })), verts });
  }
  c.hulls = out;
  return out;
}

/**
 * Whether a box reaches into a convex brush: every plane of the brush must leave some of it inside. With `pts` (the
 * corners of a turned box, in x/y/z order of its ends) the turned box is what is tested.
 */
function touches(h: Hull, box: Box3, pts?: Vector3[]): boolean {
  if (!h.box.intersectsBox(box)) return false;
  if (pts) {
    if (h.planes.some(({ n, d }) => pts.every((q) => n.dot(q) >= d))) return false;
    // and along the prop's own three sides
    return [4, 2, 1].every((i) => {
      const axis = pts[i].clone().sub(pts[0]).normalize();
      const a = pts.map((q) => q.dot(axis)), b = h.verts.map((q) => q.dot(axis));
      return Math.max(...a) > Math.min(...b) && Math.min(...a) < Math.max(...b);
    });
  }
  const c = box.getCenter(new Vector3()), e = box.getSize(new Vector3()).multiplyScalar(0.5);
  return h.planes.every(({ n, d }) => n.dot(c) - (Math.abs(n.x) * e.x + Math.abs(n.y) * e.y + Math.abs(n.z) * e.z) < d);
}

/** A neighbouring ground tile that lies no higher than this above the foot of a prop is the ground it stands on, not something in its way (a big prop spans several tiles). */
const GROUND_UNDER = 128;
/** How far above its middle, and how far down from there, a probe looks for the pieces that follow the ground. */
const TALL = [512, 1100] as const;

/** What is in the way: solid brushes (not tool brushes) and props, as boxes; the props in `ignore` do not count. */
function obstacles(editor: Editor, around: Box3, ignore: Set<MapEntity>, preset = ''): ScatterEnv {
  // Rocks are landscape: they run into one another, into other props and into the ground. Only buildings and the places
  // kept for units stop them.
  const rocks = preset === 'arcticrocks';
  const zone = around.clone().expandByScalar(320);
  const brushes = hullsOf(editor).filter((h) => h.box.intersectsBox(zone) && !(rocks && h.ground));
  // (rocks also pass over what stays under the ground: the slab a map's terrain often stands on)
  const props: Box3[] = [];
  for (const e of editor.doc.entities) {
    if (e.origin && RESERVED.test(e.classname)) {
      // where units start or a point is held: kept clear
      const o = e.origin;
      const keep = new Box3(new Vector3(o.x - 192, o.y - 192, o.z - 64), new Vector3(o.x + 192, o.y + 192, o.z + 512));
      if (keep.intersectsBox(zone)) props.push(keep);
      continue;
    }
    if (rocks || ignore.has(e) || !/^prop_(static|dynamic|physics)/.test(e.classname) || !e.origin) continue;
    const name = (e.get('model') ?? '').replace(/^models\//, '').replace(/\.mdl$/, '');
    const b = MODEL_BOUNDS[name];
    const o = e.origin;
    // trees and bushes are all canopy in their bounds: what stands in the way is the trunk
    if (/tree|oak|palm|pine|poplar|bush|shrub|hedge/.test(name) && b && b[5] - b[2] > 100) {
      const p = new Box3(new Vector3(o.x - 24, o.y - 24, o.z + b[2]), new Vector3(o.x + 24, o.y + 24, o.z + Math.min(b[5], b[2] + 140)));
      if (p.intersectsBox(zone)) props.push(p);
      continue;
    }
    // the model's bounds turned as it stands (yaw), so a long prop is not a circle round its length
    const yaw = (e.angles.y * Math.PI) / 180, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const local = b ? [b[0], b[1], b[3], b[4]] : [-16, -16, 16, 16];
    const p = new Box3();
    for (const x of [local[0], local[2]]) for (const y of [local[1], local[3]]) p.expandByPoint(new Vector3(o.x + x * cs - y * sn, o.y + x * sn + y * cs, o.z));
    p.min.z = o.z + (b ? b[2] : -16);
    p.max.z = o.z + (b ? b[5] : 16);
    if (p.intersectsBox(zone)) props.push(p);
  }
  return { blocked: (box, owner, pts, settled) => brushes.some((h) => h.owner !== owner && !((h.ground || rocks) && ((h.ground && settled) || h.box.max.z <= box.min.z + (rocks ? Math.max(GROUND_UNDER, (box.max.z - box.min.z) * 0.35) : GROUND_UNDER))) && touches(h, box, pts)) || props.some((p) => p.intersectsBox(box)) };
}

/** Props this scatter made on these faces. */
export function propsOn(editor: Editor, targets: DressTarget[]): MapEntity[] {
  const ids = new Set(targets.map((t) => String(t.side.id)));
  return editor.doc.entities.filter((e) => e.get(PROPS_KEY) && ids.has(e.get(PROPFACE_KEY) ?? ''));
}

/** Scattered props whose origin lies within a circle. */
export function propsNear(editor: Editor, center: Vector3, radius: number): MapEntity[] {
  return editor.doc.entities.filter((e) => e.get(PROPS_KEY) && e.origin && e.origin.distanceTo(center) <= radius);
}

/** What a brush at a point would do: the props it would lay and the earlier scatter props it would replace. */
export interface ScatterPlan {
  placements: PropPlacement[];
  gone: MapEntity[];
  capped: number;
  settings: PropSettings;
  /** Why nothing was planned, for a stamp or a line. */
  reason?: string;
}

/** The ground under a point, asked of the world: any brush or displacement, found within a short drop of `zRef`. */
export function groundProbe(editor: Editor, zRef: number, above = 48, range = 240): GroundProbe {
  const down = new Vector3(0, 0, -1);
  return (x, y) => {
    const hit = editor.world.raycast(new Raycaster(new Vector3(x, y, zRef + above), down, 0, range));
    return hit ? { z: hit.point.z, normal: hit.normal, owner: hit.solid.id, id: hit.side.id } : null;
  };
}

/**
 * What a brush of `radius` at `center` lays: the layout is a fixed one over the map (the same seed gives the same
 * props at the same places however the circle is moved), so what is shown before the click is what the click lays.
 * Props laid earlier within the circle are replaced, except those in `keep` (laid by the stroke in progress).
 */
export function planBrush(editor: Editor, center: Vector3, radius: number, s: PropSettings, keep: Set<MapEntity> = new Set(), only: CoverFilter = {}, normal?: Vector3): ScatterPlan {
  // (On a wall the brush dresses that wall.)
  const region = { center, radius, wall: normal && Math.abs(normal.z) < 0.3 ? normal : undefined };
  const ids = new Set(hullsOf(editor).filter((h) => h.box.distanceToPoint(center) <= radius + 450).map((h) => h.owner));
  const near = editor.doc.allSolids().filter((solid) => ids.has(solid.id));
  const targets = solidTargets(near);
  // faces for walls; the floor comes from the ground probe. A brush lays on what it can reach, hidden or not: whatever
  // is in the way is a brush the props collide with.
  const faces = propSurfaces(targets, { visible: () => true }, editor);
  const replaced = region.wall ? editor.doc.entities.filter((e) => e.get(PROPS_KEY) && e.origin && onBrushedWall(e.origin, region)) : propsNear(editor, center, radius);
  const gone = replaced.filter((e) => !keep.has(e));
  const box = new Box3().setFromCenterAndSize(center, new Vector3(radius * 2, radius * 2, radius * 2));
  const r = scatterProps(faces, propPreset(s.preset), { seed: s.seed, amount: s.amount, cover: s.cover, only, region, probe: groundProbe(editor, center.z), tall: groundProbe(editor, center.z, ...TALL), turn: s.turn, size: s.size, spread: s.spread, rubble: s.rubble }, obstacles(editor, box, new Set(gone), s.preset));
  // (On open ground a wall ends the brush's reach: nothing is laid on its far side.)
  const walled = (from: Vector3, to: Vector3): boolean => {
    const way = to.clone().sub(from), far = way.length();
    if (far < 1) return false;
    const hit = editor.world.raycast(new Raycaster(from, way.divideScalar(far), 0, far));
    return !!hit && Math.abs(hit.normal.z) < 0.3;
  };
  const placements = region.wall ? r.placements : sameSide(r.placements, center, walled);
  return { placements, gone, capped: r.capped, settings: s };
}

/**
 * The top of a wall stands for the wall: the face of a thin upright brush that is seen, and the place on it below the
 * pointer. A wall is too narrow from above to mean its top. Null when the brush is no wall.
 */
export function wallUnder(solid: MapSolid, point: Vector3, eye: Vector3): { point: Vector3; normal: Vector3 } | null {
  const faces = buildBrushFaces(solid);
  const verts = faces.flatMap((f) => f.verts);
  const low = Math.min(...verts.map((v) => v.z)), high = Math.max(...verts.map((v) => v.z));
  if (high - low < 40) return null;
  let best: { point: Vector3; normal: Vector3 } | null = null, facing = 0;
  for (const f of faces) {
    const n = f.plane.normal;
    if (Math.abs(n.z) > 0.3 || thickness(solid, n) > 32) continue;
    const towards = n.dot(eye.clone().sub(f.verts[0]));
    if (towards <= facing) continue;
    facing = towards;
    const off = n.dot(point.clone().sub(f.verts[0]));
    best = { point: point.clone().addScaledVector(n, -off).setZ(Math.min(high, low + 64)), normal: n.clone() };
  }
  return best;
}

/** The ground under a point, found from the height of the nearest of some points (a stroke over uneven ground). */
export function groundProbeNear(editor: Editor, near: Vector3[]): GroundProbe {
  const down = new Vector3(0, 0, -1);
  return (x, y) => {
    let z = near[0].z, d = Infinity;
    for (const p of near) { const e = (p.x - x) ** 2 + (p.y - y) ** 2; if (e < d) { d = e; z = p.z; } }
    const hit = editor.world.raycast(new Raycaster(new Vector3(x, y, z + 48), down, 0, 240));
    return hit ? { z: hit.point.z, normal: hit.normal, owner: hit.solid.id, id: hit.side.id } : null;
  };
}

/** The turn that runs a group along the nearest wall to a point (degrees), or null. */
export function wallAlign(editor: Editor, at: Vector3): number | null {
  const ids = new Set(hullsOf(editor).filter((h) => h.box.distanceToPoint(at) <= 450).map((h) => h.owner));
  const targets = solidTargets(editor.doc.allSolids().filter((solid) => ids.has(solid.id)));
  return alignYaw(at, propSurfaces(targets, { visible: () => true }, editor));
}

/** One composition where the user puts it (added to what is there, not replacing). */
export function planStamp(editor: Editor, at: Vector3, yaw: number, mirror: boolean, s: PropSettings, only: CoverFilter): ScatterPlan {
  const box = new Box3().setFromCenterAndSize(at, new Vector3(1200, 1200, 1200));
  const r = layStamp(propPreset(s.preset), { seed: s.seed, amount: s.amount, at, yaw, mirror, only, size: s.size, spread: s.spread, rubble: s.rubble, tall: groundProbe(editor, at.z, ...TALL) }, groundProbe(editor, at.z), obstacles(editor, box, new Set(), s.preset));
  return { placements: r.placements, gone: [], capped: 0, settings: s, reason: r.reason };
}

/** A linear composition along a path (added to what is there, not replacing). */
export function planLine(editor: Editor, path: Vector3[], mirror: boolean, s: PropSettings, only: CoverFilter): ScatterPlan {
  const box = new Box3().setFromPoints(path).expandByScalar(300);
  const r = layLine(propPreset(s.preset), { seed: s.seed, amount: s.amount, path, mirror, only, size: s.size, spread: s.spread, rubble: s.rubble }, groundProbeNear(editor, path), obstacles(editor, box, new Set(), s.preset));
  return { placements: r.placements, gone: [], capped: 0, settings: s, reason: r.reason };
}

/** Lays a plan (one undo step). */
export function commitPlan(editor: Editor, plan: ScatterPlan): PropResult {
  const tag = `${plan.settings.preset}:${plan.settings.seed}`;
  const made = plan.placements.map((p) => editor.doc.addEntity(propNode(editor, p, tag)));
  if (made.length || plan.gone.length) {
    editor.history.group(`Scatter props (${propPreset(plan.settings.preset).label})`, () => {
      if (made.length) editor.history.added('', [], made);
      if (plan.gone.length) editor.history.remove('', [], plan.gone);
    });
    editor.changed();
  }
  return { placed: made.length, removed: plan.gone.length, capped: plan.capped, made };
}

function propNode(editor: Editor, p: PropPlacement, tag: string) {
  const info = MODEL_BOUNDS[p.model];
  return entityNode(editor, info && info[6] === 1 ? 'prop_static' : 'prop_dynamic', p.origin.clone().round(), {
    model: `models/${p.model}.mdl`,
    angles: p.angles.map((a) => Math.round(a * 10) / 10).join(' '),
    solid: '6',
    [PROPS_KEY]: tag,
    [PROPFACE_KEY]: String(p.face),
  });
}

/**
 * Lays props on faces by a preset, at once (inside the caller's history step when there is one): any props an earlier
 * scatter put on them are replaced. Props are laid on the faces the world shows; a fence rebuilt in the same step gives its
 * own `visible` and `ground` (the new brushes are not drawn yet).
 */
export function scatterNow(editor: Editor, targets: DressTarget[], s: PropSettings, ctx: DressContext = {}): PropResult {
  const faces = propSurfaces(targets, ctx, editor);
  const gone = propsOn(editor, targets);
  const box = new Box3();
  for (const t of targets) box.union(new Box3().setFromPoints(t.verts));
  const r = scatterProps(faces, propPreset(s.preset), { seed: s.seed, amount: s.amount, cover: s.cover, size: s.size, spread: s.spread, rubble: s.rubble }, obstacles(editor, box, new Set(gone), s.preset));
  return commitPlan(editor, { placements: r.placements, gone, capped: r.capped, settings: s });
}

/** Removes the props a scatter put on these faces (one undo step). Returns how many went. */
export function removeScatter(editor: Editor, targets: DressTarget[]): number {
  const gone = propsOn(editor, targets);
  if (!gone.length) return 0;
  editor.history.remove('Remove scattered props', [], gone);
  editor.changed();
  return gone.length;
}

/** Scattered props whose faces are all gone (a rebuilt fence): removed, inside the caller's history step. */
export function pruneProps(editor: Editor): number {
  const ids = new Set<string>();
  for (const s of editor.doc.allSolids()) for (const side of s.sides) ids.add(String(side.id));
  const gone = editor.doc.entities.filter((e) => e.get(PROPS_KEY) && !ids.has(e.get(PROPFACE_KEY) ?? ''));
  if (gone.length) editor.history.remove('', [], gone);
  return gone.length;
}

/** Remove only the scattered props inside a brush circle (one undo step). */
export function removeScatterNear(editor: Editor, center: Vector3, radius: number): number {
  const gone = editor.doc.entities.filter((e) => e.get(PROPS_KEY) && e.origin && e.origin.distanceTo(center) <= radius);
  if (!gone.length) return 0;
  editor.history.remove('Remove scattered props', [], gone);
  editor.changed();
  return gone.length;
}

/** Scattered props within a brush circle, selected as a group for moving/deleting together. */
export function selectScatter(editor: Editor, center: Vector3, radius: number, extra: Iterable<MapEntity> = []): number {
  const props = new Set([...propsNear(editor, center, radius), ...extra].filter((e) => editor.doc.entities.includes(e)));
  editor.selection.set([], [...props]);
  return props.size;
}

/** Props the scatter made in the map, for the budget line. */
export const scatteredCount = (editor: Editor): number => editor.doc.entities.filter((e) => e.get(PROPS_KEY)).length;
