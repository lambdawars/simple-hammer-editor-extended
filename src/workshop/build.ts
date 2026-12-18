/**
 * Makes a workshop plan into brushes and entities, as the game's maps make their buildings: thick walls with black tops
 * where the roof is cut away, and an unseen ceiling on them that keeps out sun, sight and movement, so that the inside
 * is shaded and lit by its own lamps. A building is one func_detail, so that it is picked and moved as one.
 */
import { Vector2, Vector3 } from 'three';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import type { VmfDocument } from '../vmf/map.ts';
import { boxFaces, prismFaces, solidNode, worldAlignedAxes } from '../edit/brushes.ts';
import { editorBlock } from '../edit/actions.ts';
import { entity } from '../gen/layout.ts';
import { rectMinus, wallPieces, type HallWall } from '../gen/hall.ts';
import { turnSolidNode } from '../gen/turn.ts';
import { HEIGHT, WALL, type Design, type Finish, type Plan, type PlanWall, type Rect } from './design.ts';

/** Key on the building's func_detail that keeps what it was made from. */
export const WORKSHOP_KEY = 'she_workshop';

const FACING: Record<Finish, { outer: string; inner: string; floor: string }> = {
  plaster: { outer: 'PLASTER/PLASTERWALL029B', inner: 'PLASTER/WALLPAPER003B', floor: 'WOOD/WOODFLOOR005A' },
  wood: { outer: 'WOOD/WOODWALL043A', inner: 'WOOD/WOODWALL030A', floor: 'WOOD/WOODFLOOR008A' },
  brick: { outer: 'BRICK/BRICKWALL001A', inner: 'PLASTER/PLASTERWALL029B', floor: 'WOOD/WOODFLOOR005A' },
  concrete: { outer: 'CONCRETE/CONCRETEWALL001A', inner: 'CONCRETE/CONCRETEWALL001A', floor: 'CONCRETE/CONCRETEFLOOR030A' },
  metal: { outer: 'METAL/METALWALL014A', inner: 'METAL/METALWALL014A', floor: 'CONCRETE/CONCRETEFLOOR031A' },
};
/** The wall textures are this many pixels square. */
const TEXTURE = 512;
const BLACK = 'TOOLS/TOOLSBLACK', NODRAW = 'TOOLS/TOOLSNODRAW';
/** The ceiling: what stops sun, sight and movement, each with how far up it reaches (as in the game's maps). */
const CEILING: [string, number][] = [['TOOLS/TOOLSBLOCKLIGHT', 16], ['TOOLS/TOOLSBLOCK_LOS', 8], ['TOOLS/TOOLSCLIP', 4]];

/**
 * Where the ceiling lies: over the inside only, up to the walls' inner faces, as in the game's maps. It never covers
 * the top of a wall, whose black is what shows.
 */
export function ceilingOf(plan: Plan): Rect[] {
  const t = WALL / 2;
  const walls: Rect[] = plan.walls.map((w) => [Math.min(w.a[0], w.b[0]) - t, Math.min(w.a[1], w.b[1]) - t, Math.max(w.a[0], w.b[0]) + t, Math.max(w.a[1], w.b[1]) + t]);
  return plan.rooms.flatMap((r) => rectMinus(r, walls));
}

/** A piece of wall as a brush: its footprint (counter-clockwise), its height, and how each of its four sides is faced. */
export interface WallShape { corners: [number, number][]; z0: number; z1: number; sides: ('inner' | 'outer' | 'hidden')[] }

/**
 * The walls of a plan as brushes. Where two walls turn a corner both are cut at 45°, so that they meet face to face and
 * each shows only its own sides; a wall that runs into the middle of another stops against it.
 */
export function wallShapes(plan: Plan): WallShape[] {
  const t = WALL / 2, out: WallShape[] = [];
  const lengthOf = (w: PlanWall) => Math.abs(w.b[0] - w.a[0]) + Math.abs(w.b[1] - w.a[1]);
  /** The way a wall runs from one of its ends into itself. */
  const into = (w: PlanWall, p: [number, number]): [number, number] => {
    const q = w.a[0] === p[0] && w.a[1] === p[1] ? w.b : w.a, len = lengthOf(w);
    return [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
  };
  /** How an end is finished: mitred with a wall turning off (`turn`, the way that one runs), or lengthened by `grow`. */
  const endOf = (w: PlanWall, p: [number, number]): { turn: [number, number] | null; grow: number } => {
    const d = into(w, p);
    const others = plan.walls.filter((o) => o !== w && [o.a, o.b].some((q) => q[0] === p[0] && q[1] === p[1])).map((o) => into(o, p));
    const onward = others.some((e) => Math.abs(e[0] * d[0] + e[1] * d[1]) > 0.5), turning = others.filter((e) => Math.abs(e[0] * d[0] + e[1] * d[1]) < 0.5);
    // (Where walls cross, the one along x runs through and the other stops against it.)
    if (onward) return { turn: null, grow: turning.length && Math.abs(d[1]) > 0.5 ? -t : 0 };
    if (turning.length === 1) return { turn: turning[0], grow: 0 };
    // Against the middle of another wall (or two halves of one): stop at its face.
    const against = turning.length > 1 || plan.walls.some((o) => o !== w && p[0] >= Math.min(o.a[0], o.b[0]) && p[0] <= Math.max(o.a[0], o.b[0]) && p[1] >= Math.min(o.a[1], o.b[1]) && p[1] <= Math.max(o.a[1], o.b[1]));
    return { turn: null, grow: against ? -t : t };
  };
  for (const w of plan.walls) {
    const len = lengthOf(w), d = into(w, w.a), left: [number, number] = [-d[1], d[0]];
    const ends = [endOf(w, w.a), endOf(w, w.b)];
    /** A corner of the piece: `at` along the wall from a, on the side `sigma` (1 left, -1 right). */
    const corner = (at: number, sigma: number, end: number): [number, number] => {
      let along = at;
      if (end >= 0) {
        const { turn, grow } = ends[end], outward = end === 0 ? -1 : 1;
        // (Mitred: longer on the side away from the other wall, shorter on the side towards it.)
        along += turn ? -outward * sigma * (turn[0] * left[0] + turn[1] * left[1]) * t : outward * grow;
      }
      return [w.a[0] + d[0] * along + left[0] * sigma * t, w.a[1] + d[1] * along + left[1] * sigma * t];
    };
    const sides = (end0: number, end1: number): WallShape['sides'] => [
      w.outer === 1 ? 'outer' : 'inner', end1 >= 0 && ends[end1].turn ? 'hidden' : 'inner', w.outer === -1 ? 'outer' : 'inner', end0 >= 0 && ends[end0].turn ? 'hidden' : 'inner',
    ];
    const hall: HallWall = { a: new Vector2(...w.a), b: new Vector2(...w.b), thickness: WALL, inside: w.outer, openings: w.openings };
    for (const piece of wallPieces(hall, 0, HEIGHT)) {
      // (Windows are left open: no panes.)
      if (piece.window) continue;
      const along = (q: Vector3) => (q.x - w.a[0]) * d[0] + (q.y - w.a[1]) * d[1];
      const s0 = Math.min(along(piece.min), along(piece.max)), s1 = Math.max(along(piece.min), along(piece.max));
      // (Which end of the wall this piece finishes, if either.)
      const first = s0 < 0.5 ? 0 : -1, last = s1 > len - 0.5 ? 1 : -1;
      out.push({ corners: [corner(s0, -1, first), corner(s1, -1, last), corner(s1, 1, last), corner(s0, 1, first)], z0: piece.min.z, z1: piece.max.z, sides: sides(first, last) });
    }
  }
  return out;
}

export interface Placing { x: number; y: number; z?: number; /** Degrees counter-clockwise. */ angle?: number }

/** Adds the building to the document; returns what was added, for undo. */
export function addBuilding(doc: VmfDocument, plan: Plan, design: Pick<Design, 'finish'> & Partial<Design>, at: Placing): ReturnType<VmfDocument['addEntity']>[] {
  const deg = at.angle ?? 0, z = at.z ?? 0, x = Math.round(at.x), y = Math.round(at.y);
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  const world = (u: number, v: number): [number, number] => [Math.round(x + u * c - v * s), Math.round(y + u * s + v * c)];
  const face = FACING[design.finish];
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, material: string | { top: string; bottom: string; sides: string }) => {
    const node = solidNode(doc, boxFaces(new Vector3(x + x0, y + y0, z + z0), new Vector3(x + x1, y + y1, z + z1), material));
    if (Math.abs(deg) > 0.5) turnSolidNode(node, { x, y, deg });
    return node;
  };
  const solids: KVNode[] = [];

  for (const [x0, y0, x1, y1] of plan.blocks) solids.push(box(x0, y0, -4, x1, y1, 4, { top: face.floor, bottom: NODRAW, sides: face.floor }));
  for (const [x0, y0, x1, y1] of ceilingOf(plan)) for (const [material, up] of CEILING) solids.push(box(x0, y0, HEIGHT, x1, y1, HEIGHT + up, material));
  if (plan.porch) {
    const [x0, y0, x1, y1] = plan.porch;
    solids.push(box(x0, y0, -4, x1, y1, 8, { top: 'WOOD/WOODFLOOR008A', bottom: NODRAW, sides: 'WOOD/WOODBEAM001A' }));
  }

  for (const wall of wallShapes(plan)) {
    const faces = prismFaces(wall.corners.map(([u, v]) => new Vector2(x + u, y + v)), z + wall.z0, z + wall.z1, {
      top: BLACK, bottom: NODRAW,
      // (The faces of a mitred end lie against the other wall's: never seen.)
      sides: wall.sides.map((side) => (side === 'outer' ? face.outer : side === 'inner' ? face.inner : NODRAW)),
    });
    // One tile of the wall texture spans the whole height of the wall, so that it never repeats up the wall, and the
    // scale along the wall is the same (the texture is 512 pixels square). Pieces above doors and below windows line up.
    const scale = HEIGHT / TEXTURE;
    for (const f of faces.slice(2)) {
      const [pa, pb, pc] = f.points, n = new Vector3().subVectors(pc, pa).cross(new Vector3().subVectors(pb, pa)).normalize();
      const aligned = worldAlignedAxes(n, scale);
      f.u = aligned.u;
      f.v = { axis: new Vector3(0, 0, -1), shift: ((z + HEIGHT) / scale) % TEXTURE, scale };
    }
    const node = solidNode(doc, faces);
    if (Math.abs(deg) > 0.5) turnSolidNode(node, { x, y, deg });
    solids.push(node);
  }
  for (const [u, v] of plan.posts) solids.push(box(u - 12, v - 12, 4, u + 12, v + 12, HEIGHT, 'WOOD/WOODBEAM001A'));

  const detail = new KVNode('entity');
  detail.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'func_detail'));
  if (design.shape) detail.items.push(new KVPair(WORKSHOP_KEY, `${design.shape} ${design.plan} ${design.purpose} ${design.finish} ${design.w} ${design.d} ${design.porch ? 1 : 0} ${design.seed}`));
  detail.items.push(...solids, editorBlock('0 180 0'));
  const added = [doc.addEntity(detail)];

  for (const t of plan.props) {
    const [px, py] = world(t.x, t.y);
    added.push(doc.addEntity(entity(doc, 'prop_static', new Vector3(px, py, z + 4 + t.z), { model: t.model, angles: `0 ${Math.round(t.yaw + deg)} 0`, solid: '6' })));
  }
  for (const [u, v] of plan.lamps) {
    const [px, py] = world(u, v);
    added.push(doc.addEntity(entity(doc, 'light', new Vector3(px, py, z + HEIGHT - 32), { _light: '255 214 162 220', _lightHDR: '-1 -1 -1 1', _lightscaleHDR: '1', _quadratic_attn: '1' })));
  }
  return added;
}
