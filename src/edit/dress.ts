import { Box3, Raycaster, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import type { MapEntity, MapSide, MapSolid } from '../vmf/map.ts';

import { buildBrushFaces } from '../geom/brush.ts';
import { entityNode } from './actions.ts';
import { MAX_OVERLAYS, overlayKeys } from './overlays.ts';
import { dressFaces, dressPreset, faceKind, type DressFace, type DressPlacement } from '../gen/dressing.ts';

/** The key that marks what the dressing made (`<preset>:<seed>`); compiles strip it. */
export const DRESS_KEY = 'she_dress';

/** A face picked for dressing: its brush, side, polygon and whether it can take overlays. */
export interface DressTarget { solid: MapSolid; side: MapSide; verts: Vector3[]; normal: Vector3; overlay: boolean }

const SKIP_MATERIAL = /^(tools\/|editor\/)|skybox|toolsnodraw|toolsskip|toolsclip/i;

/** vbsp puts overlays on world brushes and func_detail only; elsewhere the dressing uses infodecals. */
const takesOverlays = (solid: MapSolid) => !solid.entity || solid.entity.classname === 'func_detail';

/** The faces of brushes that a dressing can go on: walls and floors with a real material. */
export function solidTargets(solids: Iterable<MapSolid>): DressTarget[] {
  const out: DressTarget[] = [];
  for (const solid of solids) {
    for (const f of buildBrushFaces(solid)) {
      if (SKIP_MATERIAL.test(f.side.material) || !faceKind(f.plane.normal)) continue;
      out.push({ solid, side: f.side, verts: f.verts, normal: f.plane.normal.clone(), overlay: takesOverlays(solid) });
    }
  }
  return out;
}

/** The faces the selection stands for: picked faces in face mode, every face of the picked brushes otherwise. */
export function selectionTargets(editor: Editor): DressTarget[] {
  const sel = editor.selection;
  if (sel.mode === 'face') {
    const out: DressTarget[] = [];
    for (const p of sel.parts.filter((x) => x.kind === 'face')) {
      const side = p.solid.sides[p.side];
      out.push(...solidTargets([p.solid]).filter((t) => t.side === side));
    }
    return out;
  }
  return solidTargets(sel.allSolids());
}

/** Overlays and decals a dressing made on these faces (an overlay on any of them, a decal against one). */
export function dressingOn(editor: Editor, targets: DressTarget[]): MapEntity[] {
  const ids = new Set(targets.map((t) => String(t.side.id)));
  const boxes = targets.map((t) => new Box3().setFromPoints(t.verts).expandByScalar(4));
  return editor.doc.entities.filter((e) => {
    if (!e.get(DRESS_KEY)) return false;
    if (e.classname === 'info_overlay') return (e.get('sides') ?? '').split(/\s+/).some((s) => ids.has(s));
    const o = e.origin;
    return !!o && boxes.some((b) => b.containsPoint(o));
  });
}

/** Coplanar faces of world brushes and func_detail, by plane, for the sides an overlay covers. */
function faceIndex(editor: Editor) {
  const byPlane = new Map<string, { side: MapSide; box: Box3 }[]>();
  const key = (n: Vector3, d: number) => `${n.x.toFixed(3)},${n.y.toFixed(3)},${n.z.toFixed(3)},${Math.round(d)}`;
  for (const solid of editor.doc.allSolids()) {
    if (!takesOverlays(solid)) continue;
    for (const f of buildBrushFaces(solid)) {
      const k = key(f.plane.normal, f.plane.dist);
      const list = byPlane.get(k) ?? [];
      list.push({ side: f.side, box: new Box3().setFromPoints(f.verts) });
      byPlane.set(k, list);
    }
  }
  return (target: DressTarget, p: DressPlacement): number[] => {
    const plane = buildBrushFaces(target.solid).find((f) => f.side === target.side)!.plane;
    const r = Math.hypot(p.w, p.h) / 2;
    const box = new Box3().setFromCenterAndSize(p.center, new Vector3(r * 2, r * 2, r * 2)).expandByScalar(1);
    const near = (byPlane.get(key(plane.normal, plane.dist)) ?? []).filter((x) => x.box.intersectsBox(box));
    const ids = [target.side.id, ...near.map((x) => x.side.id).filter((id) => id !== target.side.id)];
    return ids.slice(0, 32);
  };
}

/** Where the ground meets a wall face: straight down from just outside its middle, the first brush hit. */
export function groundUnder(editor: Editor, t: DressTarget): number | undefined {
  const box = new Box3().setFromPoints(t.verts);
  const c = box.getCenter(new Vector3());
  const from = c.clone().addScaledVector(t.normal, 12);
  from.z = box.max.z;
  const hit = editor.world.raycast(new Raycaster(from, new Vector3(0, 0, -1), 0, box.max.z - box.min.z + 64));
  return hit ? hit.point.z : undefined;
}

/** Whether a face can be seen: a short ray back at its middle from outside hits this face first. */
export function visible(editor: Editor, t: DressTarget): boolean {
  const c = t.verts.reduce((s, v) => s.add(v), new Vector3()).divideScalar(t.verts.length);
  const hit = editor.world.raycast(new Raycaster(c.clone().addScaledVector(t.normal, 8), t.normal.clone().negate(), 0, 16));
  return !hit || hit.side === t.side;
}

export interface DressResult { overlays: number; decals: number; removed: number; capped: number }

/** A stored dressing: what a fence re-applies to its brushes after each rebuild. */
export interface DressSettings { preset: string; seed: number; intensity: number }

/**
 * How to judge the faces: which can be seen and where the ground is. By default both look at the drawn world; a fence
 * rebuilt in the same step is not drawn yet, so it gives its own (`fenceDressContext`).
 */
export interface DressContext {
  visible?: (t: DressTarget) => boolean;
  ground?: (t: DressTarget) => number | undefined;
}

/**
 * Faces hidden against one another: a face is covered when a face of another of the brushes lies on the same plane
 * facing the other way over its middle (the joints of a segmented wall, a wall's end against the next).
 */
export function coveredAmong(targets: DressTarget[]): (t: DressTarget) => boolean {
  const mid = (t: DressTarget) => t.verts.reduce((s, v) => s.add(v), new Vector3()).divideScalar(t.verts.length);
  return (t) => {
    const c = mid(t), d = t.normal.dot(t.verts[0]);
    return targets.some((o) => {
      if (o.solid === t.solid || o.normal.dot(t.normal) > -0.999 || Math.abs(o.normal.dot(o.verts[0]) + d) > 0.5) return false;
      // the middle inside the other face (its polygon is convex)
      return o.verts.every((v, i) => {
        const w = o.verts[(i + 1) % o.verts.length];
        return new Vector3().subVectors(w, v).cross(new Vector3().subVectors(c, v)).dot(o.normal) >= -1e-3;
      });
    });
  };
}

/**
 * Dresses faces with a preset, at once (inside the caller's history step when there is one): any dressing already on
 * them is replaced, overlays go on world and func_detail faces (over the coplanar faces next to them too), infodecals
 * elsewhere, and the map's overlay limit is kept (the later layers of the preset give way first).
 */
export function dressNow(editor: Editor, targets: DressTarget[], s: DressSettings, ctx: DressContext = {}): DressResult {
  const preset = dressPreset(s.preset);
  const { seed, intensity } = s;
  const isVisible = ctx.visible ?? ((t: DressTarget) => visible(editor, t));
  const groundOf = ctx.ground ?? ((t: DressTarget) => groundUnder(editor, t));
  const shown = targets.filter(isVisible);
  const faces: DressFace[] = shown.map((t) => ({
    id: t.side.id, verts: t.verts, normal: t.normal,
    ...(faceKind(t.normal) === 'wall' ? { ground: groundOf(t) } : {}),
  }));
  // sizes from DRESS_ASPECT, so the same settings always give the same layout
  let placements = dressFaces(faces, preset, { seed, intensity });
  const gone = dressingOn(editor, targets);
  // the overlay limit: what the map has besides what is replaced
  const byId = new Map(shown.map((t) => [t.side.id, t]));
  const overlaysLeft = MAX_OVERLAYS - editor.doc.entities.filter((e) => e.classname === 'info_overlay' && !gone.includes(e)).length - 8;
  const order = new Map(preset.layers.map((l, i) => [l.id, i]));
  let capped = 0;
  const overlayCount = placements.filter((p) => byId.get(p.face)!.overlay).length;
  if (overlayCount > overlaysLeft) {
    const keep = new Set([...placements].filter((p) => byId.get(p.face)!.overlay).sort((a, b) => order.get(a.layer)! - order.get(b.layer)!).slice(0, Math.max(0, overlaysLeft)));
    capped = overlayCount - keep.size;
    placements = placements.filter((p) => !byId.get(p.face)!.overlay || keep.has(p));
  }
  const sidesFor = faceIndex(editor);
  const tag = `${preset.id}:${seed}`;
  const made: MapEntity[] = [];
  let overlays = 0, decals = 0;
  for (const p of placements) {
    const t = byId.get(p.face)!;
    if (t.overlay) {
      made.push(editor.doc.addEntity(entityNode(editor, 'info_overlay', p.center.clone().round(), {
        material: p.material, ...overlayKeys(p.center, p.normal, p.w, p.h, p.rotation, sidesFor(t, p), { u: p.mirror }), [DRESS_KEY]: tag,
      })));
      overlays++;
    } else {
      made.push(editor.doc.addEntity(entityNode(editor, 'infodecal', p.center.clone().addScaledVector(p.normal, 1).round(), { texture: p.material, [DRESS_KEY]: tag })));
      decals++;
    }
  }
  if (made.length || gone.length) {
    editor.history.group(`Dress surfaces (${preset.label})`, () => {
      if (made.length) editor.history.added('', [], made);
      if (gone.length) editor.history.remove('', [], gone);
    });
    editor.changed();
  }
  return { overlays, decals, removed: gone.length, capped };
}

/** Dresses faces with a preset as one undo step, once the preset's decals are loaded (so they show at once). */
export async function applyDressing(editor: Editor, targets: DressTarget[], presetId: string, seed: number, intensity: number): Promise<DressResult> {
  const preset = dressPreset(presetId);
  await Promise.all([...new Set(preset.layers.flatMap((l) => l.materials))].map((m) => editor.decals.info(m).ready));
  return dressNow(editor, targets, { preset: presetId, seed, intensity });
}

/** Removes the dressing on these faces (one undo step). Returns how many entities went. */
export function removeDressing(editor: Editor, targets: DressTarget[]): number {
  const gone = dressingOn(editor, targets);
  if (!gone.length) return 0;
  editor.history.remove('Remove dressing', [], gone);
  editor.changed();
  return gone.length;
}

/** Dressing overlays whose faces are all gone (a rebuilt fence): removed, inside the caller's history step. */
export function pruneDressing(editor: Editor): number {
  const ids = new Set<string>();
  for (const s of editor.doc.allSolids()) for (const side of s.sides) ids.add(String(side.id));
  const gone = editor.doc.entities.filter((e) => e.get(DRESS_KEY) && e.classname === 'info_overlay' && !(e.get('sides') ?? '').split(/\s+/).some((s) => ids.has(s)));
  if (gone.length) editor.history.remove('', [], gone);
  return gone.length;
}

/** The overlays in the map, for the budget line. */
export const overlayCount = (editor: Editor): number => editor.doc.entities.filter((e) => e.classname === 'info_overlay').length;

