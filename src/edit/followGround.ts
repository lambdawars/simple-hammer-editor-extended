import { Vector2, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import type { MapEntity, MapSolid } from '../vmf/map.ts';
import { BLOCK_ID_KEY, BLOCK_KEY, blockMembers, blockOf, encodeBlock, type BlockSpec } from '../gen/buildingStore.ts';
import { buildBrushFaces } from '../geom/brush.ts';
import { moveOverlayBasis } from './decals.ts';
import { brushFootprints, footprintOf, hull, type Footprint } from './footprints.ts';
import { WORKSHOP_KEY } from '../workshop/build.ts';
import { HEIGHT } from '../workshop/design.ts';
import { prismFaces, solidNode, translateSolid } from './brushes.ts';
import { vertexPos, type Disp } from './terrain.ts';
import { groundHeight, groundPoint } from './standing.ts';

/**
 * Buildings that follow the ground: where the ground is shaped under a generated building, the building goes up or down to the
 * highest ground there, so that the ground never covers its floor, and a foundation fills the gap below the walls where the
 * ground beside it is lower than they reach, so that it does not float on a slope.
 */

/** How far round a building's walls the ground counts (its points are 64 apart, so this takes in the nearest ones). */
const MARGIN = 32;
/** How far below the lowest ground the foundation goes, and how much it overlaps the wall it carries. */
const BELOW = 8, OVERLAP = 4;
/** Names the foundation brushes of a building (their ids), in its func_detail. */
export const FOUNDATION_KEY = 'she_foundation';

interface Follower {
  detail: MapEntity;
  /** A generated block's spec (null for a workshop building, which has none). */
  spec: BlockSpec | null;
  print: Footprint;
  /** The height of its floor now (before this edit's moves). */
  z0: number;
  /** The brushes and entities that move with it (not its foundation). */
  solids: MapSolid[];
  entities: MapEntity[];
  /** How far it has been moved in this edit. */
  applied: number;
  end: (() => void) | null;
}

/** The ids of a building's foundation brushes. */
const foundationIds = (detail: MapEntity): Set<number> => new Set((detail.get(FOUNDATION_KEY) ?? '').split(/\s+/).filter(Boolean).map(Number));

export class BuildingFollow {
  private editor: Editor;
  private all: Follower[];
  private touched = new Set<Follower>();

  constructor(editor: Editor) {
    this.editor = editor;
    this.all = [];
    const claimed = new Set<MapEntity>();
    for (const detail of editor.doc.entities) {
      const foundation = foundationIds(detail);
      const spec = blockOf(detail), print = spec ? footprintOf(detail) : null;
      if (spec && print) {
        const members = blockMembers(editor.doc, spec.uid);
        const solids = [...members.world, ...detail.solids, ...(members.handle?.solids ?? [])].filter((x) => !foundation.has(Number(x.node.get('id'))));
        this.all.push({ detail, spec, print, z0: spec.z, solids, entities: [...members.entities, ...(members.handle ? [members.handle] : [])], applied: 0, end: null });
        continue;
      }
      // A building of the workshop (what the layout creator and the workshop make): one func_detail of brushes, floor slab at the bottom.
      if (detail.classname !== 'func_detail' || detail.get(WORKSHOP_KEY) === undefined) continue;
      const solids = detail.solids.filter((x) => !foundation.has(Number(x.node.get('id'))));
      const prints = brushFootprints(solids);
      if (!prints.length) continue;
      const lows = solids.flatMap((x) => buildBrushFaces(x).flatMap((q) => q.verts.map((v) => v.z)));
      const box = { x0: Math.min(...prints.map((q) => q.box.x0)), y0: Math.min(...prints.map((q) => q.box.y0)), x1: Math.max(...prints.map((q) => q.box.x1)), y1: Math.max(...prints.map((q) => q.box.y1)) };
      const z0 = Math.min(...lows) + 4;
      const shape: Footprint = { what: 'building', entity: detail, box, at: (x, y) => prints.map((q) => q.at(x, y)).reduce((a, c) => (c.out < a.out ? c : a)) };
      // What stands in it: its props and lights.
      const inside = editor.doc.entities.filter((e) => !claimed.has(e) && /^(prop_|light)/.test(e.classname) && e.origin && !e.get(BLOCK_ID_KEY)
        && e.origin.z >= z0 - 16 && e.origin.z <= z0 + HEIGHT + 96 && shape.at(e.origin.x, e.origin.y).out === 0);
      for (const e of inside) claimed.add(e);
      this.all.push({ detail, spec: null, print: shape, z0, solids, entities: inside, applied: 0, end: null });
    }
  }

  /** Whether an entity moves with a building (and so is not left to ride on the ground). */
  has(e: MapEntity): boolean {
    return this.all.some((f) => f.entities.includes(e));
  }

  /** The buildings' brushes (those of the workshop's, which have no entity of a footprint of their own): not locked either. */
  get solids(): MapSolid[] {
    return this.all.filter((f) => !f.spec).flatMap((f) => f.solids);
  }

  /** The buildings' entities: the ground under them is not locked, it follows. */
  get entities(): MapEntity[] {
    return this.all.map((f) => f.detail);
  }

  /**
   * Called after the ground was shaped (`before`: its heights before). A building the change reaches goes up or down to the
   * highest ground under it and a little round it, so that the ground never covers its walls; the ground itself stays as it was
   * shaped, and the foundation (see `finish`) takes up what the slope leaves.
   */
  fit(disps: Disp[], before: Map<Disp, number[]>): void {
    for (const f of this.all) {
      const b = f.print.box;
      const near = disps.filter((d) => d.floor && d.bounds.max.x > b.x0 - MARGIN && d.bounds.min.x < b.x1 + MARGIN && d.bounds.max.y > b.y0 - MARGIN && d.bounds.min.y < b.y1 + MARGIN);
      let highest = -Infinity, moved = false;
      for (const d of near) {
        const was = before.get(d);
        for (let i = 0; i < d.size * d.size; i++) {
          const p = vertexPos(d, i);
          if (f.print.at(p.x, p.y).out > MARGIN) continue;
          highest = Math.max(highest, p.z);
          if (was && Math.abs(p.z - was[i]) > 0.01) moved = true;
        }
      }
      if (!moved) continue;
      this.move(f, Math.round(highest) - (f.z0 + f.applied));
      this.touched.add(f);
    }
  }

  /** Moves a building up or down, with what is in it. */
  private move(f: Follower, dz: number): void {
    if (!dz) return;
    f.end ??= this.editor.history.begin('Ground', f.solids, [f.detail, ...f.entities]);
    const d = new Vector3(0, 0, dz);
    for (const s of f.solids) translateSolid(s, d);
    for (const e of f.entities) {
      const o = e.origin;
      if (o) e.origin = new Vector3(o.x, o.y, o.z + dz);
      moveOverlayBasis(e, d);
    }
    f.applied += dz;
  }

  /** Puts every building back where it was. */
  restore(): void {
    for (const f of this.all) this.move(f, -f.applied);
  }

  /**
   * Ends the edit: the buildings that moved remember their new height, and get a foundation down to the ground beside them
   * (`ground`: the patches round them). Call inside the undo step.
   */
  finish(ground: (r: { x0: number; y0: number; x1: number; y1: number }) => Disp[]): void {
    for (const f of this.touched) {
      f.z0 += f.applied;
      if (f.spec) { f.spec.z = f.z0; f.detail.set(BLOCK_KEY, encodeBlock(f.spec)); }
      f.applied = 0;
      const box = f.print.box;
      this.foundation(f, ground({ x0: box.x0 - 192, y0: box.y0 - 192, x1: box.x1 + 192, y1: box.y1 + 192 }));
      f.end?.();
      f.end = null;
    }
    this.touched.clear();
  }

  /** Brushes under the lowest walls of a building, down to the lowest ground by them, in place of the last ones. */
  private foundation(f: Follower, disps: Disp[]): void {
    const doc = this.editor.doc;
    for (const s of [...f.detail.solids]) if (foundationIds(f.detail).has(Number(s.node.get('id')))) doc.removeSolid(s);
    f.detail.set(FOUNDATION_KEY, '');
    const ground = (x: number, y: number): number | null => {
      for (const d of disps) { const g = groundPoint(d, x, y); if (g) return groundHeight(d, g); }
      return null;
    };
    const parts = f.solids.filter((s) => !s.isDisplacement).map((solid) => {
      const verts = buildBrushFaces(solid).flatMap((q) => q.verts);
      return { solid, verts, z: verts.length ? Math.min(...verts.map((v) => v.z)) : Infinity };
    }).filter((p) => p.verts.length > 2);
    if (!parts.length) return;
    const low = Math.min(...parts.map((p) => p.z)), ids: number[] = [];
    for (const p of parts) {
      if (p.z > low + 32) continue;
      const bottom = hull(p.verts.filter((v) => v.z < p.z + 1));
      if (bottom.length < 3) continue;
      const xs = bottom.map((v) => v.x), ys = bottom.map((v) => v.y);
      let lowest = Infinity;
      for (let x = Math.min(...xs) - 32; x <= Math.max(...xs) + 32; x += 32) for (let y = Math.min(...ys) - 32; y <= Math.max(...ys) + 32; y += 32) lowest = Math.min(lowest, ground(x, y) ?? Infinity);
      const need = lowest - BELOW;
      if (!(need < p.z - 2)) continue;
      const side = p.solid.sides.find((s) => { const [a, b, c] = s.plane; return Math.abs(b.clone().sub(a).cross(c.clone().sub(a)).normalize().z) < 0.1; });
      const mat = side?.material ?? 'TOOLS/TOOLSNODRAW';
      const node = solidNode(doc, prismFaces(bottom.map((v) => new Vector2(v.x, v.y)), Math.floor(need), p.z + OVERLAP, { top: 'TOOLS/TOOLSNODRAW', bottom: 'TOOLS/TOOLSNODRAW', sides: mat }));
      ids.push(Number(node.get('id')));
      doc.addSolid(node, f.detail);
    }
    if (ids.length) f.detail.set(FOUNDATION_KEY, ids.join(' '));
  }
}
