import type { Editor } from '../editor.ts';
import { isCliff } from './cliffs.ts';
import { planKey, readDisp, vertexPos, writeHeights, type Disp } from './terrain.ts';

/**
 * Closes the cracks between neighbouring displacements: every vertex that two or more patches have at the same place is
 * given the same height and a straight up normal on all of them (a normal that leans moves the vertex sideways, and then
 * the patches no longer meet).
 */

/** Heights this close are the same: nothing to do. */
const SAME = 0.01;

/**
 * Welds the vertices the patches share. `prefer`: patches that were just shaped, whose heights the others give way to (else
 * the mean of what is there). Returns the patches that changed (their node is written).
 */
export function weld(disps: Disp[], prefer: ReadonlySet<Disp> = new Set()): Disp[] {
  const at = new Map<string, { d: Disp; i: number; z: number }[]>();
  for (const d of disps) {
    if (!d.floor) continue;
    for (let i = 0; i < d.size * d.size; i++) {
      // (By where the vertex sits on the undisplaced grid: one with a leaning normal has been moved sideways, out of its place.)
      const p = vertexPos(d, i), k = planKey(d.base[i]);
      const list = at.get(k);
      if (list) list.push({ d, i, z: p.z }); else at.set(k, [{ d, i, z: p.z }]);
    }
  }
  const changed = new Set<Disp>();
  for (const group of at.values()) {
    if (group.length < 2 || new Set(group.map((g) => g.d)).size < 2) continue;
    const from = group.filter((g) => prefer.has(g.d));
    const pool = from.length ? from : group;
    const z = pool.reduce((t, g) => t + g.z, 0) / pool.length;
    for (const g of group) {
      const n = g.d.normals, k = g.i * 3;
      const leaning = Math.abs(n[k]) > 1e-4 || Math.abs(n[k + 1]) > 1e-4 || Math.abs(n[k + 2] - 1) > 1e-4;
      if (!leaning && Math.abs(g.z - z) < SAME) continue;
      n[k] = 0; n[k + 1] = 0; n[k + 2] = 1;
      g.d.dists[g.i] = z - g.d.base[g.i].z;
      changed.add(g.d);
    }
  }
  for (const d of changed) writeHeights(d);
  return [...changed];
}

/** Every patch of the map that can be welded, read fresh from the document (`known`: ones already read, to be used as they are). */
export function terrainOf(editor: Editor, known: Disp[] = []): Disp[] {
  const have = new Map(known.map((d) => [d.solid, d]));
  return editor.doc.allSolids().filter((s) => s.isDisplacement && !isCliff(s)).flatMap((s) => {
    const d = have.get(s) ?? readDisp(s);
    return d ? [d] : [];
  });
}

/** The patches that touch (or nearly) any of `changed`, and those themselves. */
export function neighbours(editor: Editor, changed: Disp[]): Disp[] {
  const boxes = changed.map((d) => d.bounds.clone().expandByScalar(2));
  const have = new Map(changed.map((d) => [d.solid, d]));
  return editor.doc.allSolids().filter((s) => s.isDisplacement && !isCliff(s)).flatMap((s) => {
    if (have.has(s)) return [have.get(s)!];
    const b = editor.world.solidBounds(s);
    if (!b || !boxes.some((x) => x.intersectsBox(b))) return [];
    const d = readDisp(s);
    return d ? [d] : [];
  });
}

/**
 * Welds the patches round shaped ones, inside an undo step in the making: the shaped patches are written before they are
 * recorded (so call this first), the others are recorded here. Returns the patches that were not in `changed` and were moved.
 */
export function weldAround(editor: Editor, changed: Set<Disp>): Disp[] {
  const near = neighbours(editor, [...changed]);
  const ends = new Map<Disp, () => void>();
  for (const d of near) if (!changed.has(d)) ends.set(d, editor.history.begin('Ground', [d.solid]));
  const moved = weld(near, changed);
  const others: Disp[] = [];
  for (const d of moved) {
    if (changed.has(d)) continue;
    d.solid.reload();
    ends.get(d)!();
    others.push(d);
  }
  return others;
}

/**
 * Welds the cracks in the whole map as one undo step. Returns how many patches changed.
 */
export function weldMap(editor: Editor): number {
  const all = terrainOf(editor);
  // (Undo needs the patches as they were: record, change, then record again.)
  const ends = all.map((d) => editor.history.begin('Fix cracks', [d.solid]));
  const changed = weld(all);
  const set = new Set(changed);
  editor.history.group('Fix cracks', () => {
    all.forEach((d, i) => { if (set.has(d)) { d.solid.reload(); ends[i](); } });
  });
  if (changed.length) editor.changed();
  return changed.length;
}
