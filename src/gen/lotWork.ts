/**
 * What the Streets tool does on a lot: a house, a fence round its back and sides, and showing it alone. The house and the fence
 * are ordinary blocks and fences (the building and fence generators), remembered by uid in the lot's settings so they can be
 * rebuilt or removed; nothing else on the lot is touched.
 */
import { Vector2, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import { groundAt } from '../edit/pathPins.ts';
import { applyFence, deleteFence, fenceGround } from './fenceAction.ts';
import { fenceOf } from './fenceStore.ts';
import { DEFAULT_FENCE, FENCE_MODELS, FENCE_STYLES, newFenceUid, type FenceModelId, type FenceSpec, type FenceStyleId } from './fences.ts';
import { blockOf, newBlockUid, type BlockSpec } from './buildingStore.ts';
import { applyBlock, deleteBlock } from './buildingAction.ts';
import { lotBuilding, turnedFootprint } from './lotAction.ts';
import type { Parcel } from './lotParcels.ts';
import type { LotSettings } from './groundMesh.ts';

/** What can stand round a lot: nothing, a model fence (a key of FENCE_MODELS) or a brush fence or wall (`brush:` and a key of FENCE_STYLES). */
export const BOUNDARIES: [string, string][] = [
  ['', 'None'],
  ...Object.entries(FENCE_MODELS).map(([id, m]) => [id, (m as { label: string }).label] as [string, string]),
  ...Object.entries(FENCE_STYLES).map(([id, m]) => [`brush:${id}`, `${(m as { kind: string }).kind === 'wall' ? 'Wall' : 'Brush'}: ${(m as { label: string }).label}`] as [string, string]),
];

/** The middles of a frontage lot's two sides (front to back); two lots that share a side have these close together. */
export function sideMids(p: Parcel): Vector2[] {
  if (!p.front || !p.back) return [];
  return [p.front[0].clone().add(p.back[0]).multiplyScalar(0.5), p.front[1].clone().add(p.back[1]).multiplyScalar(0.5)];
}

/** The house block with this uid, if it is still in the map. */
const houseOf = (editor: Editor, uid: string | undefined) => (uid ? editor.doc.entities.find((e) => blockOf(e)?.uid === uid) ?? null : null);
const fenceWith = (editor: Editor, uid: string | undefined) => (uid ? editor.doc.entities.find((e) => fenceOf(e)?.uid === uid) ?? null : null);

export const hasHouse = (editor: Editor, uid: string | undefined) => !!houseOf(editor, uid);
export const hasFence = (editor: Editor, uid: string | undefined) => !!fenceWith(editor, uid);
/** Whether any of the lot's fences is still in the map. */
export const standingWalls = (editor: Editor, s: LotSettings | undefined) => fencesOf(s).some((u) => !!fenceWith(editor, u));

export function removeFence(editor: Editor, uid: string): void {
  const e = fenceWith(editor, uid);
  if (e) deleteFence(editor, e);
}

/** Builds a house on a frontage lot, set back from the pavement and turned to face the street; returns its uid (or null when the lot has no frontage). */
export function buildHouse(editor: Editor, p: Parcel, previous?: string, seed = Date.now() % 100000): string | null {
  if (!p.front) return null;
  let uid: string | null = null;
  editor.history.group('Build house on lot', () => {
    const old = houseOf(editor, previous);
    if (old) deleteBlock(editor, old);
    const w = Math.max(256, Math.min(640, p.width - 220)), d = Math.max(256, Math.min(768, p.depth - 200));
    const frontMid = p.front![0].clone().add(p.front![1]).multiplyScalar(0.5);
    const centre = frontMid.addScaledVector(p.out, 90 + d / 2);
    const z = groundAt(editor, centre.x, centre.y) ?? 0;
    const spec: BlockSpec = {
      uid: newBlockUid(), group: newBlockUid(), street: 'none', groupSeed: seed,
      ...turnedFootprint(centre, p.tangent, w, d), z: Math.round(z),
      options: { ...lotBuilding('house'), seed },
    };
    applyBlock(editor, spec, 'Build house on lot', null, false);
    uid = spec.uid;
  });
  return uid;
}

export function removeHouse(editor: Editor, uid: string | undefined): boolean {
  const e = houseOf(editor, uid);
  if (!e) return false;
  deleteBlock(editor, e);
  return true;
}

export type Side = 'front' | 'left' | 'right' | 'back';
/** What stands on each side of a lot: a key of BOUNDARIES (none when missing). */
export type Walls = Partial<Record<Side, string>>;
export const SIDES: [Side, string][] = [['front', 'Front'], ['left', 'Left'], ['right', 'Right'], ['back', 'Back']];

/** A lot's walls, and the uids of the fences built for them (older maps kept one fence and a style for the sides and back). */
export const wallsOf = (s: LotSettings | undefined): Walls => s?.walls ?? (s?.boundary ? { left: s.boundary, right: s.boundary, back: s.boundary } : {});
export const fencesOf = (s: LotSettings | undefined): string[] => s?.fences ?? (s?.fence ? [s.fence] : []);
/** Whether the lot has any wall chosen. */
export const hasWalls = (s: LotSettings | undefined) => Object.values(wallsOf(s)).some(Boolean);

/** What the "Mixed walls" choice picks from. */
const MIXED = Object.entries(FENCE_STYLES).filter(([, s]) => (s as { kind: string }).kind === 'wall').map(([id]) => `brush:${id}`);
/** A wall style for one lot out of all of them: the same lot always gets the same one. */
export function mixedStyle(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return MIXED[(h >>> 7) % MIXED.length];
}

/**
 * Where driveways cross a lot's front, as stretches along it in units from its front left corner. `drives` are the outlines of
 * the built driveway patches; `width` is the drive's own width (the patch also has the kerb's flares, which the wall ignores).
 */
export function driveGaps(p: Parcel, drives: Vector2[][], width: number): [number, number][] {
  const c = lotCorners(p);
  if (!c || !p.front) return [];
  const [f0, f1] = p.front, dir = f1.clone().sub(f0), len = dir.length();
  dir.divideScalar(len || 1);
  const gaps: [number, number][] = [];
  for (const quad of drives) {
    // The corners on the pavement's outer edge: where the drive meets the lot.
    const on = quad.filter((q) => { const d = q.clone().sub(f0); return Math.abs(d.x * dir.y - d.y * dir.x) < 24; }).map((q) => q.clone().sub(f0).dot(dir));
    if (on.length < 2) continue;
    const mid = (Math.min(...on) + Math.max(...on)) / 2, from = mid - width / 2 - 8, to = mid + width / 2 + 8;
    if (to > 0 && from < len) gaps.push([from, to]);
  }
  return gaps.sort((a, b) => a[0] - b[0]);
}

/** A lot's shape as its walls see it: when it changes (the streets moved, a driveway added or removed) the walls are rebuilt. */
export const wallSig = (p: Parcel, gaps: [number, number][] = []): string => [...[...(p.front ?? []), ...(p.back ?? [])].map((q) => `${Math.round(q.x)},${Math.round(q.y)}`), ...gaps.map(([a, b]) => `${Math.round(a)}-${Math.round(b)}`)].join(' ');

/** The corners of a lot's wall lines: front left and right (just inside the lot), back left and right. */
export function lotCorners(p: Parcel): { fl: Vector2; fr: Vector2; bl: Vector2; br: Vector2 } | null {
  if (!p.front || !p.back) return null;
  const [f0, f1] = p.front, [b0, b1] = p.back;
  const inset = (q: Vector2, towards: Vector2) => q.clone().add(towards.clone().sub(q).normalize().multiplyScalar(12));
  return { fl: f0.clone().addScaledVector(p.out, 6), fr: f1.clone().addScaledVector(p.out, 6), bl: inset(b0, f0), br: inset(b1, f1) };
}

/**
 * The lines a lot's walls make: sides and back that have the same style run on as one line (so corners close), the front is its own.
 * A side in `skip` (a neighbour's wall already stands on it) is left out, and the front is open over the `gaps` (driveways).
 */
export function wallRuns(p: Parcel, walls: Walls, skip: { left?: boolean; right?: boolean } = {}, gaps: [number, number][] = []): { model: string; points: Vector2[] }[] {
  const c = lotCorners(p);
  if (!c) return [];
  const runs: { model: string; points: Vector2[] }[] = [];
  let run: { model: string; points: Vector2[] } | null = null;
  const edges: [string | undefined, Vector2, Vector2][] = [
    [skip.left ? undefined : walls.left, c.fl, c.bl], [walls.back, c.bl, c.br], [skip.right ? undefined : walls.right, c.br, c.fr],
  ];
  for (const [model, a, b] of edges) {
    if (!model) { run = null; continue; }
    if (run && run.model === model) run.points.push(b);
    else { run = { model, points: [a, b] }; runs.push(run); }
  }
  if (walls.front) {
    const len = c.fl.distanceTo(c.fr), at = (d: number) => c.fl.clone().lerp(c.fr, d / (len || 1));
    let from = 0;
    for (const [a, b] of [...gaps, [len, len]]) {
      // (A stub shorter than this is not worth a wall.)
      if (Math.min(a, len) - from >= 32) runs.push({ model: walls.front, points: [at(from), at(Math.min(a, len))] });
      from = Math.max(from, b);
    }
  }
  return runs;
}

/** Builds the fences for a lot's walls (call inside a history group) after removing the ones it had; returns their uids. */
export function buildWalls(editor: Editor, p: Parcel, walls: Walls, previous: string[], opts: { skip?: { left?: boolean; right?: boolean }; gaps?: [number, number][]; height?: number } = {}): string[] {
  for (const u of previous) { const old = fenceWith(editor, u); if (old) deleteFence(editor, old); }
  const ground = fenceGround(editor);
  const at = (q: Vector2): { x: number; y: number; z: number } => ({ x: Math.round(q.x), y: Math.round(q.y), z: Math.round(ground(q.x, q.y) ?? 0) });
  const uids: string[] = [];
  for (const { model, points: pts } of wallRuns(p, walls, opts.skip, opts.gaps)) {
    const points = pts.map(at);
    const brush = model.startsWith('brush:') ? (model.slice(6) as FenceStyleId) : null;
    const style = brush ? FENCE_STYLES[brush] : null;
    const spec: FenceSpec = {
      ...DEFAULT_FENCE, uid: newFenceUid(), points,
      links: points.slice(1).map((_, k) => ({ from: k, to: k + 1 })),
      ...(brush && style ? { mode: 'brush' as const, style: brush, height: opts.height ?? style.height, spacing: style.spacing, clip: style.kind !== 'wall' } : { mode: 'model' as const, model: model as FenceModelId }),
    };
    applyFence(editor, spec, 'Wall lot');
    uids.push(spec.uid);
  }
  return uids;
}

/**
 * Hides everything but a lot and what is near it (so it can be worked on alone), and looks down at it. The hidden things stay
 * in the map; `editor.unhideAll()` shows them again.
 */
export function isolateLot(editor: Editor, p: Parcel, margin = 700): void {
  const x0 = Math.min(...p.poly.map((q) => q.x)) - margin, x1 = Math.max(...p.poly.map((q) => q.x)) + margin;
  const y0 = Math.min(...p.poly.map((q) => q.y)) - margin, y1 = Math.max(...p.poly.map((q) => q.y)) + margin;
  const near = (b: { min: Vector3; max: Vector3 }) => b.max.x >= x0 && b.min.x <= x1 && b.max.y >= y0 && b.min.y <= y1;
  for (const s of editor.doc.allSolids()) {
    const b = editor.world.solidBounds(s);
    if (b && !near(b)) editor.hidden.add(s);
  }
  for (const e of editor.doc.entities) {
    const o = e.origin;
    if (!e.solids.length && o && !near({ min: o, max: o })) editor.hidden.add(e);
  }
  editor.contentRev++;
  editor.world.sync(editor.doc);
  editor.entities.sync(editor.doc);
  editor.emit('hidden');
  // Look down at it from the street side, high enough to see the whole lot.
  const reach = Math.max(x1 - x0, y1 - y0) * 0.8;
  const eye = new Vector3(p.centre.x - p.out.x * reach * 0.6, p.centre.y - p.out.y * reach * 0.6, reach);
  editor.camera.position.copy(eye);
  editor.camera.lookAt(p.centre.x, p.centre.y, 0);
  editor.camera.updateMatrixWorld();
  editor.emit('view');
}
