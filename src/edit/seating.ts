/**
 * Settling props onto the ground and nudging them, on the map (the measuring is gen/seat.ts). Works on any prop, placed
 * by hand or by a tool. Left alone: props hung on a wall, and locked ones. A prop standing on another goes where that one
 * goes.
 */
import { Box3, Raycaster, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import type { MapEntity, MapSolid } from '../vmf/map.ts';
import { loadModel } from '../assets/mdl.ts';
import { MODEL_BOUNDS } from '../gen/poi/models.ts';
import { nudge, rotationOf, seat, seatFault, seatKind, type Angles, type Ground, type NudgeAmounts } from '../gen/seat.ts';

export const LOCK_KEY = 'she_lock';
const TOOL = /^(tools\/|editor\/)|skybox/i;

export const isProp = (e: MapEntity): boolean => /^prop_(static|dynamic|physics)/.test(e.classname) && !!e.origin && !!e.get('model');
export const isLocked = (e: MapEntity): boolean => e.get(LOCK_KEY) === '1';
const modelName = (e: MapEntity) => (e.get('model') ?? '').toLowerCase().replace(/^models\//, '').replace(/\.mdl$/, '');

const shapes = new Map<string, { verts: Vector3[]; skins: number } | null>();

/** The vertices of a model (the corners of its measured bounds when it can't be read), and how many skins it has. */
async function shapeOf(name: string): Promise<{ verts: Vector3[]; skins: number } | null> {
  const have = shapes.get(name);
  if (have !== undefined) return have;
  const model = await loadModel(`models/${name}.mdl`);
  const verts: Vector3[] = [];
  for (const part of model?.parts ?? []) {
    const p = part.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) verts.push(new Vector3(p.getX(i), p.getY(i), p.getZ(i)));
  }
  const b = MODEL_BOUNDS[name];
  if (!verts.length && b) for (const x of [b[0], b[3]]) for (const y of [b[1], b[4]]) for (const z of [b[2], b[5]]) verts.push(new Vector3(x, y, z));
  const out = verts.length ? { verts, skins: model?.skins.length ?? 1 } : null;
  shapes.set(name, out);
  return out;
}

interface Item {
  e: MapEntity;
  verts: Vector3[];
  skins: number;
  origin: Vector3;
  angles: Angles;
  box: Box3;
  /** The prop it stands on, if any. */
  on: Item | null;
}

function boxOf(verts: Vector3[], origin: Vector3, angles: Angles): Box3 {
  // (The turned corners of the model's own box: close enough, and cheap.)
  const local = new Box3().setFromPoints(verts);
  return local.applyMatrix4(rotationOf(angles)).translate(origin);
}

/** Every prop of the map with its shape, and which stands on which. */
async function survey(editor: Editor): Promise<Item[]> {
  const ents = editor.doc.entities.filter(isProp);
  await Promise.all([...new Set(ents.map(modelName))].map(shapeOf));
  const items: Item[] = [];
  for (const e of ents) {
    const s = shapes.get(modelName(e));
    if (!s) continue;
    const a = e.angles, origin = e.origin!.clone(), angles = { pitch: a.x, yaw: a.y, roll: a.z };
    items.push({ e, verts: s.verts, skins: s.skins, origin, angles, box: boxOf(s.verts, origin, angles), on: null });
  }
  items.sort((p, q) => p.box.min.z - q.box.min.z);
  // Stacked: its bottom at the top of one below it, with a fair share of its footprint over that one.
  const CELL = 128, grid = new Map<string, Item[]>();
  for (const it of items) {
    const keys: string[] = [];
    for (let x = Math.floor(it.box.min.x / CELL); x <= Math.floor(it.box.max.x / CELL); x++) for (let y = Math.floor(it.box.min.y / CELL); y <= Math.floor(it.box.max.y / CELL); y++) keys.push(`${x},${y}`);
    const c = it.box.getCenter(new Vector3());
    it.on = keys.flatMap((k) => grid.get(k) ?? []).find((o) => Math.abs(o.box.max.z - it.box.min.z) <= 8 && o.box.max.z - o.box.min.z > 8
      && c.x > o.box.min.x && c.x < o.box.max.x && c.y > o.box.min.y && c.y < o.box.max.y) ?? null;
    for (const k of keys) (grid.get(k) ?? grid.set(k, []).get(k)!).push(it);
  }
  return items;
}

/** Brushes that nothing rests on: tools, triggers. */
function unsolid(s: MapSolid): boolean {
  return !!s.entity && /^(trigger_|func_areaportal|func_map_boundary|fow_)/.test(s.entity.classname) || s.sides.every((x) => TOOL.test(x.material));
}

/** The ground (brushes and displacements) under a point, looked for from just above the prop. */
function groundFor(editor: Editor, it: Item): Ground {
  const from = it.box.max.z + 32, down = new Vector3(0, 0, -1), ray = new Raycaster(new Vector3(), down, 0, 1024);
  const at = (x: number, y: number, z: number) => { ray.ray.origin.set(x, y, z); return editor.world.raycast(ray, { skip: unsolid })?.point.z ?? null; };
  // (Nothing below: the prop may be wholly under the surface, so look again from well above it.)
  return (x, y) => at(x, y, from) ?? at(x, y, from + 224);
}

/** Whether a brush is in the way between two points. */
function wallBetween(editor: Editor, a: Vector3, b: Vector3, extra = 0): boolean {
  const d = b.clone().sub(a), len = d.length();
  if (len < 0.5) return false;
  return !!editor.world.raycast(new Raycaster(a, d.divideScalar(len), 0, len + extra), { skip: unsolid });
}

/** A prop hung on a wall: clear of the ground with a brush right beside it. */
function hung(editor: Editor, it: Item): boolean {
  const c = it.box.getCenter(new Vector3()), ground = groundFor(editor, it)(c.x, c.y);
  if (ground !== null && it.box.min.z - ground < 16) return false;
  const h = it.box.getSize(new Vector3()).multiplyScalar(0.5);
  return ([[1, 0, h.x], [-1, 0, h.x], [0, 1, h.y], [0, -1, h.y]] as const).some(([x, y, r]) => wallBetween(editor, c, new Vector3(c.x + x * r, c.y + y * r, c.z), 8));
}

const round = (v: number) => Math.round(v * 100) / 100;

function write(it: Item, origin: Vector3, angles: Angles): boolean {
  const moved = origin.distanceTo(it.origin) > 0.4 || Math.abs(angles.pitch - it.angles.pitch) > 0.4 || Math.abs(angles.roll - it.angles.roll) > 0.4 || Math.abs(angles.yaw - it.angles.yaw) > 0.4;
  if (!moved) return false;
  it.e.origin = new Vector3(round(origin.x), round(origin.y), round(origin.z));
  it.e.angles = new Vector3(round(angles.pitch), round(angles.yaw), round(angles.roll));
  return true;
}

/** One undo step over the entities a change may touch. */
function step(editor: Editor, label: string, ents: MapEntity[], fn: () => void): void {
  const end = editor.history.begin(label, [], ents);
  fn();
  end();
  editor.changed();
}

export interface SettleResult { moved: number; hung: number; locked: number; noGround: number }

/** Seats the given props (and whatever stands on them) on the ground. */
export async function settleProps(editor: Editor, ents: MapEntity[], sink = 0): Promise<SettleResult> {
  const items = await survey(editor);
  const chosen = new Set(ents);
  const out: SettleResult = { moved: 0, hung: 0, locked: 0, noGround: 0 };
  const delta = new Map<Item, Vector3>();
  const todo = items.filter((it) => chosen.has(it.e) || (it.on && chosen.has(it.on.e)));
  if (!todo.length) return out;
  step(editor, 'Settle props', todo.map((t) => t.e), () => {
    // Lowest first, so what stands on a prop follows it.
    for (const it of todo) {
      if (isLocked(it.e)) { out.locked++; continue; }
      if (it.on) {
        const d = delta.get(it.on);
        if (d) { delta.set(it, d); if (write(it, it.origin.clone().add(d), it.angles)) out.moved++; }
        continue;
      }
      if (hung(editor, it)) { out.hung++; continue; }
      const s = seat(it.verts, it.origin, it.angles, seatKind(modelName(it.e)), groundFor(editor, it), sink);
      if (!s) { out.noGround++; continue; }
      const to = new Vector3(it.origin.x, it.origin.y, s.z);
      delta.set(it, to.clone().sub(it.origin));
      if (write(it, to, { pitch: s.pitch, yaw: it.angles.yaw, roll: s.roll })) out.moved++;
    }
  });
  return out;
}

export interface PropFault { entity: MapEntity; kind: 'floating' | 'buried'; by: number; model: string }

/** Props in the map that have part of their base in the air or are sunk far in. */
export async function findPropFaults(editor: Editor): Promise<PropFault[]> {
  const out: PropFault[] = [];
  for (const it of await survey(editor)) {
    if (it.on || isLocked(it.e)) continue;
    const f = seatFault(it.verts, it.origin, it.angles, groundFor(editor, it));
    if (!f || (f.kind === 'floating' && hung(editor, it))) continue;
    out.push({ entity: it.e, kind: f.kind, by: f.by, model: modelName(it.e) });
  }
  return out.sort((a, b) => b.by - a.by);
}

export interface NudgeResult { moved: number; skipped: number }

/** Shifts and turns the given props a little, keeping them out of walls and each other, then seats them again. */
export async function nudgeProps(editor: Editor, ents: MapEntity[], amounts: NudgeAmounts, rng: () => number = Math.random): Promise<NudgeResult> {
  const items = await survey(editor);
  const chosen = new Set(ents);
  const out: NudgeResult = { moved: 0, skipped: 0 };
  const todo = items.filter((it) => chosen.has(it.e) || (it.on && chosen.has(it.on.e)));
  if (!todo.length) return out;
  const delta = new Map<Item, Vector3>();
  step(editor, 'Nudge props', todo.map((t) => t.e), () => {
    for (const it of todo) {
      if (isLocked(it.e)) { out.skipped++; continue; }
      // On another prop: it goes along, and only turns a little on top of it.
      if (it.on) {
        const d = delta.get(it.on);
        if (!d) continue;
        delta.set(it, d);
        if (write(it, it.origin.clone().add(d), { ...it.angles, yaw: it.angles.yaw + (rng() * 2 - 1) * amounts.turn * 0.5 })) out.moved++;
        continue;
      }
      if (hung(editor, it)) { out.skipped++; continue; }
      const mid = it.box.getCenter(new Vector3());
      // What it already overlaps does not count against a new place.
      const others = items.filter((o) => o !== it && o.on !== it && !o.box.intersectsBox(it.box) && o.box.distanceToPoint(it.origin) < amounts.move + 256);
      let n = nudge(amounts, rng), angles = it.angles, to = it.origin.clone();
      for (let tries = 0; tries < 4; tries++) {
        angles = { ...it.angles, yaw: it.angles.yaw + n.dyaw };
        to = new Vector3(it.origin.x + n.dx, it.origin.y + n.dy, it.origin.z);
        const box = boxOf(it.verts, to, angles);
        const clear = !others.some((o) => o.box.intersectsBox(box)) && !wallBetween(editor, mid, new Vector3(mid.x + n.dx, mid.y + n.dy, mid.z), 8);
        if (clear) break;
        // (A tight spot: less movement each time, the last try none.)
        n = nudge(amounts, rng, tries < 2 ? 0.5 / (tries + 1) : 0);
      }
      const ground = groundFor(editor, { ...it, box: boxOf(it.verts, to, angles) });
      const flat = seat(it.verts, to, angles, seatKind(modelName(it.e)), ground);
      // Lean it a little, then set the height again for the way it now stands.
      if (flat) angles = { pitch: flat.pitch + n.dpitch, yaw: angles.yaw, roll: flat.roll + n.droll };
      const s = seat(it.verts, to, angles, 'upright', ground, n.sink);
      if (s) to.z = s.z;
      delta.set(it, to.clone().sub(it.origin));
      if (write(it, to, angles)) out.moved++;
      if (amounts.skin && it.skins > 1) it.e.set('skin', String(Math.floor(rng() * it.skins)));
      it.box = boxOf(it.verts, to, angles);
    }
  });
  return out;
}

/** Locks or unlocks props against settling and nudging. */
export function lockProps(editor: Editor, ents: MapEntity[], lock: boolean): number {
  const list = ents.filter(isProp);
  if (list.length) step(editor, lock ? 'Lock props' : 'Unlock props', list, () => { for (const e of list) { if (lock) e.set(LOCK_KEY, '1'); else { e.node.delete(LOCK_KEY); e.version++; } } });
  return list.length;
}

/** The props whose origin is within the circle (seen from above). */
export const propsUnder = (editor: Editor, at: Vector3, radius: number): MapEntity[] =>
  editor.doc.entities.filter((e) => isProp(e) && Math.hypot(e.origin!.x - at.x, e.origin!.y - at.y) <= radius && Math.abs(e.origin!.z - at.z) < 512);
