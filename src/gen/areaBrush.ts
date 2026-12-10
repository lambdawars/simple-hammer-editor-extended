/**
 * Area brushes: a small procedural world patch (forest, village, city, ...) built with the same Sketch and
 * generator pipeline as the full map. The patch is filtered to buildings, roads, props and their materials so it
 * can be previewed with the real three.js renderers and then merged into the map as one undo step.
 */
import { Box3, Vector3 } from 'three';
import { KVNode } from '../vmf/keyvalues.ts';
import { VmfDocument, type MapEntity, type MapSolid } from '../vmf/map.ts';
import { translateSolid } from '../edit/brushes.ts';
import { solidBounds } from '../edit/brushes.ts';
import { generateFromSketch, SKETCH_CELL, type Sketch } from './sketch.ts';
import './poi/catalogue.ts';
import { placePois } from './poi/sketchPois.ts';
import { worldStyleSketch, type WorldStyleId } from './worldStyles.ts';

export interface AreaShape {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: string;
}

export interface AreaBrushResult {
  doc: VmfDocument;
  style: WorldStyleId;
  seed: number;
  cells: number;
  shape: 'circle' | 'square';
  /** Footprints in patch coordinates (centred on 0, 0). */
  shapes: AreaShape[];
  /** Radius/half size in Hammer units. */
  half: number;
}

const TOOL = (name: string): boolean => {
  const n = name.toLowerCase();
  return n.startsWith('tools/') || n.startsWith('editor/') || n.startsWith('skybox/');
};

const SKIP_ENTITY = /^(env_|light|shadow_control|color_correction|postprocess|sky_camera|func_map_boundary|func_surroundings|water_lod_control|logic_auto|info_player_|info_start_wars|game_|point_viewcontrol|trigger_|func_areaportal|func_viscluster|func_occluder|func_illusionary)/i;
const KEEP_ENTITY = /^(prop_|func_detail|func_brush|func_door|func_breakable|func_water_analog|control_point|unit_|scrap_marker|wars_)/i;

const colorFor = (material: string): string => {
  const m = material.toLowerCase();
  if (m.includes('brick') || m.includes('brown')) return '#a9664b';
  if (m.includes('metal') || m.includes('combine')) return '#6f8794';
  if (m.includes('wood')) return '#9a7045';
  if (m.includes('nature') || m.includes('grass')) return '#5d7a3e';
  if (m.includes('dirt') || m.includes('sand')) return '#8a6d4a';
  if (m.includes('glass') || m.includes('window')) return '#7fb4c9';
  if (m.includes('concrete') || m.includes('stone') || m.includes('plaster')) return '#8a8a83';
  if (m.includes('red') || m.includes('orange')) return '#b55a3c';
  return '#7d8288';
};

const propColor = (e: MapEntity): string => {
  const c = e.classname.toLowerCase();
  const model = (e.get('model') ?? '').toLowerCase();
  if (model.includes('tree') || model.includes('foliage') || c === 'prop_static' && /tree|bush|pine|leaf/.test(model)) return '#3f7a3a';
  if (c === 'control_point') return '#ffa630';
  if (c.startsWith('unit_')) return '#e0524a';
  if (c === 'scrap_marker') return '#d8c040';
  return '#8b8f92';
};

const entityBox = (e: MapEntity): Box3 => {
  const box = new Box3();
  for (const s of e.solids) box.union(solidBounds(s));
  if (box.isEmpty() && e.origin) box.setFromCenterAndSize(e.origin, new Vector3(64, 64, 64));
  return box;
};

const opaque = (s: MapSolid): string | null => {
  for (const side of s.sides) if (!TOOL(side.material)) return side.material;
  return null;
};

/**
 * Builds one area patch. `cells` is the patch side in 128-unit cells; the patch is centred on 0,0.
 * Every world brush is round, so content outside the radius is dropped.
 */
export function buildAreaBrush(style: WorldStyleId, cells: number, seed: number): AreaBrushResult {
  const size = Math.max(8, Math.min(48, Math.round(cells)));
  const sketch: Sketch = worldStyleSketch(style, { width: size, height: size, seed });
  // A patch has no outskirts: a surrounding band would add a ring of trees beyond the brush.
  sketch.surroundings = { style: 'none' };
  // Landscape and Xen take their drama from raised height levels, but the patch cannot include the map's displacement
  // terrain. Keep the same layout on the ground instead of leaving props and POIs stranded in mid-air.
  if (style === 'landscape' || style === 'xen') {
    sketch.levels.fill(0);
    sketch.ramps.fill(0);
  }
  // A small patch should look finished, not like the cheap outskirts of a full map.
  sketch.buildingDetail = 'high';
  const raw = generateFromSketch(sketch);
  placePois(raw.doc, sketch, raw);
  // World brushes are organic areas: every style uses the same round footprint.
  const shape: 'circle' | 'square' = 'circle';
  const half = (size * SKETCH_CELL) / 2;
  const radius = half - 24;
  const circle = shape === 'circle';
  const inPatch = (p: Vector3): boolean => circle
    ? Math.hypot(p.x, p.y) <= radius
    : Math.abs(p.x) <= half - 16 && Math.abs(p.y) <= half - 16;
  const out = VmfDocument.empty();
  const solidFits = (s: MapSolid): boolean => {
    if (s.isDisplacement || !opaque(s)) return false;
    return inPatch(solidBounds(s).getCenter(new Vector3()));
  };
  const copySolid = (s: MapSolid): MapSolid | null => {
    if (!solidFits(s)) return null;
    const node = s.node.clone();
    out.assignIds(node);
    return out.addSolid(node);
  };
  for (const s of raw.doc.worldEntity.solids) copySolid(s);
  for (const e of raw.doc.entities) {
    if (!KEEP_ENTITY.test(e.classname) || SKIP_ENTITY.test(e.classname)) continue;
    const b = entityBox(e);
    const at = !b.isEmpty() ? b.getCenter(new Vector3()) : e.origin;
    if (!at || !inPatch(at)) continue;
    const node = e.node.clone();
    // A brush entity can contain a mix of building faces and tool/sky helper brushes. Keep only the real solids.
    let solidIndex = 0;
    let kept = 0;
    node.items = node.items.filter((item) => {
      if (!(item instanceof KVNode) || item.name.toLowerCase() !== 'solid') return true;
      const keep = solidFits(e.solids[solidIndex++]);
      if (keep) kept++;
      return keep;
    });
    if (e.solids.length && !kept) continue;
    out.assignIds(node);
    out.addEntity(node);
  }
  const shapes: AreaShape[] = [];
  const addShape = (b: Box3, color: string) => {
    if (b.isEmpty()) return;
    const c = b.getCenter(new Vector3());
    if (!inPatch(c)) return;
    shapes.push({ x0: b.min.x, y0: b.min.y, x1: b.max.x, y1: b.max.y, color });
  };
  for (const s of out.worldEntity.solids) {
    const material = opaque(s);
    if (material) addShape(solidBounds(s), colorFor(material));
  }
  for (const e of out.entities) {
    if (e.solids.length) for (const s of e.solids) {
      const material = opaque(s);
      if (material) addShape(solidBounds(s), colorFor(material));
    } else if (e.origin && KEEP_ENTITY.test(e.classname)) {
      addShape(entityBox(e), propColor(e));
    }
  }
  return { doc: out, style, seed, cells: size, shape, shapes, half };
}

/** Copies the patch into the map at `at`, as one undo step. */
export function commitAreaBrush(editor: { doc: VmfDocument; history: { added(label: string, solids: MapSolid[], entities: MapEntity[]): void }; changed(): void }, result: AreaBrushResult, at: Vector3): { solids: number; entities: number } {
  const delta = new Vector3(Math.round(at.x), Math.round(at.y), Math.round(at.z));
  const solids: MapSolid[] = [];
  const entities: MapEntity[] = [];
  for (const s of result.doc.worldEntity.solids) {
    const node = s.node.clone();
    editor.doc.assignIds(node);
    const copy = editor.doc.addSolid(node);
    translateSolid(copy, delta);
    solids.push(copy);
  }
  for (const e of result.doc.entities) {
    if (e.classname.toLowerCase() === 'worldspawn') continue;
    const node = e.node.clone();
    editor.doc.assignIds(node);
    const copy = editor.doc.addEntity(node);
    if (copy.origin) copy.origin = copy.origin.clone().add(delta);
    for (const s of copy.solids) translateSolid(s, delta);
    entities.push(copy);
  }
  editor.history.added('World brush', solids, entities);
  editor.changed();
  const brushSolids = solids.length + entities.reduce((n, e) => n + e.solids.length, 0);
  const props = entities.filter((e) => e.solids.length === 0).length;
  return { solids: brushSolids, entities: props };
}
