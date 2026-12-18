/**
 * The play area: where units and the camera may go, and the edge of the map proper beyond it (the surroundings), as
 * outlines of any shape. The 3D skybox starts at that outer edge, so it follows the real shape of the map instead of a
 * rectangle round everything.
 *
 * It lives on one `info_target` (`she_playarea`) holding both outlines, so it is saved with the map and undone like
 * any other entity. The long outlines are split over several keys (a map file value must stay short).
 */
import { Box3, Vector3 } from 'three';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import type { MapEntity, MapSolid, VmfDocument } from '../vmf/map.ts';
import { buildBrushFaces } from '../geom/brush.ts';
import { entity } from './layout.ts';
import { Mask, boxOf, rectOf, type Pt } from './polygon.ts';
import { isSceneryBrush, mapLine, skyboxLine, type Line } from './skybox3d.ts';

export const PLAY_MARKER = 'she_playarea';
const PLAY_KEY = 'she_play_poly', EDGE_KEY = 'she_edge_poly', APRON_KEY = 'she_apron';
/** Characters per key; a vbsp token holds about a thousand. */
const CHUNK = 700;
/** The grid outlines are traced on (world units). */
export const CELL = 128;

export interface PlayArea {
  /** Where units may go. */
  play: Pt[];
  /** The edge of the ordinary map: the play area plus its surroundings. The 3D skybox starts here. */
  edge: Pt[];
  /** The width of the surroundings the edge was made with (informational; the outlines are what count). */
  apron: number;
}

export const playMarker = (doc: VmfDocument): MapEntity | null => doc.entities.find((e) => e.classname === 'info_target' && e.get(PLAY_KEY) !== undefined) ?? null;

const encode = (poly: Pt[]) => poly.map(([x, y]) => `${Math.round(x)} ${Math.round(y)}`).join(';');
function decode(text: string | undefined): Pt[] | null {
  if (!text) return null;
  const pts = text.split(';').map((p) => p.trim().split(/\s+/).map(Number));
  return pts.length >= 3 && pts.every((p) => p.length === 2 && p.every(Number.isFinite)) ? (pts as Pt[]) : null;
}
const chunked = (key: string, text: string): KVPair[] => {
  const out: KVPair[] = [];
  for (let i = 0, n = 0; i < text.length || n === 0; i += CHUNK, n++) out.push(new KVPair(n ? `${key}${n}` : key, text.slice(i, i + CHUNK)));
  return out;
};
const joined = (e: MapEntity, key: string) => {
  let text = '';
  for (let n = 0; ; n++) { const part = e.get(n ? `${key}${n}` : key); if (part === undefined) break; text += part; }
  return text || undefined;
};

/** The map's play area, or null when none was defined. */
export function playArea(doc: VmfDocument): PlayArea | null {
  const e = playMarker(doc);
  if (!e) return null;
  const play = decode(joined(e, PLAY_KEY));
  if (!play) return null;
  return { play, edge: decode(joined(e, EDGE_KEY)) ?? play, apron: Number(e.get(APRON_KEY)) || 0 };
}

/** A marker entity (not yet in the document) that holds the outlines. */
export function playMarkerNode(doc: VmfDocument, area: PlayArea): KVNode {
  const node = entity(doc, 'info_target', new Vector3(0, 0, -112), { targetname: PLAY_MARKER, [APRON_KEY]: String(Math.round(area.apron)) });
  node.items.push(...chunked(PLAY_KEY, encode(area.play)), ...chunked(EDGE_KEY, encode(area.edge)));
  return node;
}

/** Puts the outlines in the document (replacing an older marker); returns what was removed and what was added. */
export function setPlayArea(doc: VmfDocument, area: PlayArea): { removed: MapEntity[]; added: MapEntity[] } {
  const old = playMarker(doc), removed = old ? [old] : [];
  const added = [doc.addEntity(playMarkerNode(doc, area))];
  return { removed, added };
}

/** The line the 3D skybox is laid from: the map's outer edge, in its true shape when a play area is defined. */
export function edgeLine(doc: VmfDocument): Line | null {
  const area = playArea(doc);
  if (!area) return mapLine(doc);
  const b = boxOf(area.edge);
  return { x0: Math.round(b.x0), y0: Math.round(b.y0), x1: Math.round(b.x1), y1: Math.round(b.y1), poly: area.edge };
}

// --- Finding it in an existing map ---------------------------------------------------------------------------------

const tool = (s: MapSolid) => s.sides.every((side) => /^tools\//i.test(side.material));

function solidBox(s: MapSolid): Box3 {
  const box = new Box3();
  for (const f of buildBrushFaces(s)) for (const v of f.verts) box.expandByPoint(v);
  return box;
}

/** The box round the `func_map_boundary` brushes (the game's playable rectangle), or null when the map has none. */
export function boundaryBox(doc: VmfDocument): { x0: number; y0: number; x1: number; y1: number } | null {
  const box = new Box3();
  for (const e of doc.entities) if (e.classname === 'func_map_boundary') for (const s of e.solids) box.union(solidBox(s));
  return box.isEmpty() ? null : { x0: Math.round(box.min.x), y0: Math.round(box.min.y), x1: Math.round(box.max.x), y1: Math.round(box.max.y) };
}

/**
 * Where the map's ground really lies: every brush that is seen (not a tool brush, not 3D skybox scenery) marks the cells
 * under it, holes inside are closed and the outline of the largest piece is traced.
 */
export function groundOutline(doc: VmfDocument, tolerance = CELL * 1.2): Pt[] | null {
  const old = skyboxLine(doc), boxes: Box3[] = [];
  const all = new Box3();
  for (const s of doc.allSolids()) {
    if (tool(s) || (old && isSceneryBrush(old, s))) continue;
    // Tall things (towers, walls) cover little ground: only brushes whose footprint is a real piece of floor count.
    const b = solidBox(s);
    if (b.isEmpty()) continue;
    boxes.push(b);
    all.union(b);
  }
  if (!boxes.length) return null;
  const mask = Mask.over({ x0: all.min.x, y0: all.min.y, x1: all.max.x, y1: all.max.y }, CELL, CELL);
  for (const b of boxes) mask.fillBox({ x0: b.min.x, y0: b.min.y, x1: b.max.x, y1: b.max.y });
  mask.closeHoles();
  mask.keepLargest();
  const loop = mask.outline(tolerance);
  return loop.length >= 3 ? loop : null;
}

/** The outer edge made from a play area: the outline grown by the width of the surroundings. */
export function edgeFromPlay(play: Pt[], apron: number): Pt[] {
  if (apron <= 0) return play;
  const mask = Mask.over(boxOf(play), CELL, apron + CELL);
  mask.fillPoly(play);
  const edge = mask.grown(apron).outline(CELL * 1.2);
  return edge.length >= 3 ? edge : play;
}

/**
 * Works out the play area of a map that has none defined. The outer edge is the true outline of the map's ground. The
 * play area is the game's boundary box when the map has one, otherwise the edge itself (no surroundings).
 */
export function detectPlayArea(doc: VmfDocument): PlayArea | null {
  const ground = groundOutline(doc);
  const bound = boundaryBox(doc);
  if (!ground && !bound) return null;
  const edge = ground ?? rectOf(bound!);
  if (!bound) return { play: edge, edge, apron: 0 };
  const play = rectOf(bound);
  // The surroundings are what the ground reaches beyond the boundary box (as a typical width, for the dialog).
  const eb = boxOf(edge);
  const widths = [bound.x0 - eb.x0, eb.x1 - bound.x1, bound.y0 - eb.y0, eb.y1 - bound.y1].filter((w) => w > 0).sort((a, b) => a - b);
  const apron = widths.length ? widths[Math.floor(widths.length / 2)] : 0;
  return { play, edge: ground ? mergeOutlines(edge, play) : edge, apron: Math.round(apron) };
}

/** The outline that holds both shapes (the ground outline may not quite reach a boundary box that overhangs it). */
function mergeOutlines(a: Pt[], b: Pt[]): Pt[] {
  const box = boxOf([...a, ...b]);
  const mask = Mask.over(box, CELL, CELL);
  mask.fillPoly(a);
  mask.fillPoly(b);
  const loop = mask.outline(CELL * 1.2);
  return loop.length >= 3 ? loop : a;
}

