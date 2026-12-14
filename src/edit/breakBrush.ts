import { Raycaster, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import { MapSolid, fmt, vecStr, type MapEntity, type TexAxis } from '../vmf/map.ts';
import { worldAlignedAxes } from './brushes.ts';
import { brushPiece, pieceFaces, wallFrame, type Piece } from '../gen/brushCut.ts';
import { breakBrush, materialProfile, type BreakPresetId, type FaceTexture, type MaterialProfile } from '../gen/brushBreak.ts';
import { polygonArea } from '../geom/hull.ts';

const NODRAW = 'TOOLS/TOOLSNODRAW';
const axisStr = (t: TexAxis) => `[${fmt(t.axis.x)} ${fmt(t.axis.y)} ${fmt(t.axis.z)} ${fmt(t.shift)}] ${fmt(t.scale)}`;

/** A break done this session: what it replaced (to lay another one instead) and what it made. */
interface BreakRecord { original: KVNode; owner: MapEntity | null; made: MapSolid[] }
const records = new WeakMap<MapSolid, BreakRecord>();

/** Brushes a break can work on: convex brushes without displacements, in the world or a brush entity. */
export const breakable = (solid: MapSolid): boolean => !solid.isDisplacement && solid.sides.length >= 4;

/**
 * A piece as a VMF solid: the brush's own sides copied as they were (material, texture axes, lightmap scale), broken
 * faces with the material and texture axes of the side facing most nearly the same way (so the texture runs on), hidden
 * seams as nodraw, small broken faces at a coarser lightmap scale.
 */
export function pieceNode(editor: Pick<Editor, 'doc'>, piece: Piece, solid: MapSolid): KVNode {
  const node = new KVNode('solid');
  node.items.push(new KVPair('id', String(editor.doc.nextId())));
  const faces = pieceFaces(piece);
  const nearest = (n: Vector3) => {
    let best = solid.sides[0], d = -2;
    for (const side of solid.sides) {
      const [a, b, c] = side.plane;
      const m = new Vector3().subVectors(c, a).cross(new Vector3().subVectors(b, a)).normalize();
      if (m.dot(n) > d && !/^tools\//i.test(side.material)) { d = m.dot(n); best = side; }
    }
    return best;
  };
  for (const { face, verts } of faces) {
    if (face.role === 'orig' && face.side !== undefined) {
      const copy = solid.sides[face.side].node.clone();
      copy.set('id', String(editor.doc.nextId()));
      node.items.push(copy);
      continue;
    }
    const side = new KVNode('side');
    const from = nearest(face.plane.normal);
    const small = polygonArea(verts, face.plane.normal) < 64 * 64;
    side.items.push(
      new KVPair('id', String(editor.doc.nextId())),
      new KVPair('plane', `(${vecStr(face.a)}) (${vecStr(face.b)}) (${vecStr(face.c)})`),
      new KVPair('material', face.role === 'inner' ? NODRAW : from.material.toUpperCase()),
      new KVPair('uaxis', axisStr(from.uaxis)),
      new KVPair('vaxis', axisStr(from.vaxis)),
      new KVPair('rotation', '0'),
      new KVPair('lightmapscale', face.role === 'open' && small ? '32' : '16'),
      new KVPair('smoothing_groups', '0'),
    );
    node.items.push(side);
  }
  const ed = solid.node.child('editor');
  node.items.push(ed ? ed.clone() : new KVNode('editor'));
  return node;
}

/** Rubble: the wall's material, world-aligned, coarse lightmaps. */
export function rubbleNode(editor: Pick<Editor, 'doc'>, piece: Piece, material: string): KVNode {
  const node = new KVNode('solid');
  node.items.push(new KVPair('id', String(editor.doc.nextId())));
  for (const { face } of pieceFaces(piece)) {
    const { u, v } = worldAlignedAxes(face.plane.normal);
    const side = new KVNode('side');
    side.items.push(
      new KVPair('id', String(editor.doc.nextId())),
      new KVPair('plane', `(${vecStr(face.a)}) (${vecStr(face.b)}) (${vecStr(face.c)})`),
      new KVPair('material', material.toUpperCase()), new KVPair('uaxis', axisStr(u)), new KVPair('vaxis', axisStr(v)),
      new KVPair('rotation', '0'), new KVPair('lightmapscale', '32'), new KVPair('smoothing_groups', '0'),
    );
    node.items.push(side);
  }
  const ed = new KVNode('editor');
  ed.items.push(new KVPair('color', '0 180 220'), new KVPair('visgroupshown', '1'), new KVPair('visgroupautoshown', '1'));
  node.items.push(ed);
  return node;
}

/** The ground beside a brush: straight down from just outside the middle of its widest upright face. */
function groundBeside(editor: Editor, solid: MapSolid): number | undefined {
  const faces = pieceFaces(brushPiece(solid.sides));
  const up = faces.filter((f) => Math.abs(f.face.plane.normal.z) < 0.3);
  if (!up.length) return undefined;
  const best = up.reduce((a, b) => (polygonArea(b.verts, b.face.plane.normal) > polygonArea(a.verts, a.face.plane.normal) ? b : a));
  const c = best.verts.reduce((s, v) => s.add(v), new Vector3()).divideScalar(best.verts.length).addScaledVector(best.face.plane.normal, 12);
  const top = Math.max(...faces.flatMap((f) => f.verts.map((v) => v.z)));
  c.z = top;
  const hit = editor.world.raycast(new Raycaster(c, new Vector3(0, 0, -1), 0, 4096), { skip: (s) => s === solid });
  return hit ? hit.point.z : undefined;
}

export interface BreakSummary { broken: number; pieces: number; rubble: number; skipped: number; notes: string[] }

/** The originals behind selected brushes: a broken brush's pieces stand for the brush they came from. */
function originals(solids: MapSolid[]): { solid: MapSolid | null; record: BreakRecord | null }[] {
  const seen = new Set<BreakRecord>();
  const out: { solid: MapSolid | null; record: BreakRecord | null }[] = [];
  for (const s of solids) {
    const rec = records.get(s);
    if (rec) { if (!seen.has(rec) && rec.made.every((m) => m.entity !== undefined)) { seen.add(rec); out.push({ solid: null, record: rec }); } continue; }
    out.push({ solid: s, record: null });
  }
  return out;
}

/** Whether these brushes came from a break done this session (so another one replaces it). */
export const isBroken = (solids: MapSolid[]): boolean => solids.some((s) => records.has(s));

/**
 * Breaks brushes with a preset as one undo step: each is replaced by its pieces (in the same entity, or the world),
 * rubble is added beside it. Pieces of a break done this session are broken again from the brush they came from, so
 * Reroll and the amount lay another break instead of breaking the pieces.
 */
export function breakSolids(editor: Editor, solids: MapSolid[], preset: BreakPresetId, seed: number, amount: number): BreakSummary {
  const sum: BreakSummary = { broken: 0, pieces: 0, rubble: 0, skipped: 0, notes: [] };
  const made: MapSolid[] = [];
  editor.history.group(`Break brush (${preset})`, () => {
    for (const { solid, record } of originals(solids)) {
      let source: MapSolid, owner: MapEntity | null, remove: MapSolid[];
      if (record) {
        // the original, read again (not put back into the document)
        source = new MapSolid(record.original.clone(), record.owner);
        owner = record.owner; remove = record.made.filter((m) => editor.doc.allSolids().includes(m));
      } else {
        if (!solid || !breakable(solid)) { sum.skipped++; continue; }
        source = solid; owner = solid.entity; remove = [solid];
      }
      const r = breakOne(editor, source, owner, remove, preset, seed, amount, groundBeside(editor, source), !record);
      if (r.note) sum.notes.push(r.note);
      if (!r.made) { sum.skipped++; continue; }
      const rec: BreakRecord = { original: record?.original ?? source.node.clone(), owner, made: r.made };
      for (const s of r.made) records.set(s, rec);
      made.push(...r.made);
      sum.broken++; sum.pieces += r.pieces; sum.rubble += r.rubble;
    }
  });
  if (made.length) {
    editor.selection.set(made, []);
    editor.changed();
  }
  return sum;
}

/** The texture of the face a break is laid out on (the brush's widest upright side): its axes, size and material. */
export function frameTexture(editor: Editor, solid: MapSolid): FaceTexture | undefined {
  const f = wallFrame(brushPiece(solid.sides));
  const side = f?.side !== undefined ? solid.sides[f.side] : undefined;
  if (!side) return undefined;
  const info = editor.materials.get(side.material);
  return { u: side.uaxis, v: side.vaxis, w: info.width, h: info.height, material: side.material };
}

/**
 * Breaks one brush inside the caller's history step: `remove` goes, the pieces and rubble come into `owner`. With
 * `needChange`, a break that changed nothing leaves the brush alone. Returns what was made (null: nothing).
 */
export function breakOne(editor: Editor, source: MapSolid, owner: MapEntity | null, remove: MapSolid[], preset: BreakPresetId, seed: number, amount: number, ground: number | undefined, needChange = true): { made: MapSolid[] | null; pieces: number; rubble: number; note?: string } {
  const r = breakBrush(brushPiece(source.sides), preset, { seed, amount }, ground, frameTexture(editor, source));
  if (needChange && r.pieces.length < 2 && !r.rubble.length) return { made: null, pieces: 0, rubble: 0, note: r.note };
  const material = frameTexture(editor, source)?.material ?? source.sides.find((s) => !/^tools\//i.test(s.material))?.material ?? 'CONCRETE/CONCRETEWALL001A';
  editor.history.remove('', remove);
  const pieces = r.pieces.map((p) => editor.doc.addSolid(pieceNode(editor, p, source), owner));
  const rubble = r.rubble.map((p) => editor.doc.addSolid(rubbleNode(editor, p, material), owner));
  const all = [...pieces, ...rubble];
  editor.history.added('', all);
  return { made: all, pieces: pieces.length, rubble: rubble.length, note: r.note };
}

/** The fracture style of a brush's material (the face a break is laid out on). */
export function brushStyle(editor: Editor, solid: MapSolid): MaterialProfile {
  return materialProfile(frameTexture(editor, solid)?.material ?? solid.sides[0]?.material ?? '');
}
