/**
 * What a map looks like from above, as flat shapes: ground by what it is made of, buildings and walls with their height,
 * water, trees, vehicles, capture areas and the playable bounds. Pure: the minimap styles and the 3D overview draw this.
 */
import { Vector3 } from 'three';
import { buildBrushFaces } from '../geom/brush.ts';
import { buildDisplacement } from '../geom/displacement.ts';
import { MODEL_BOUNDS } from '../gen/poi/models.ts';
import { isSceneryBrush, isSceneryProp, skyboxLine } from '../gen/skybox3d.ts';
import type { MapSolid, VmfDocument } from '../vmf/map.ts';

export type Surface = 'ground' | 'road' | 'paved' | 'grass' | 'dirt' | 'water';

export interface Face {
  pts: [number, number, number][];
  surface: Surface;
  /** Mean height, and how steep: the upward part of the normal (1 flat). */
  z: number;
  up: number;
}

/** A brush that stands above the ground: its outline from above, and its foot and top. */
/** `prop`: a large prop rather than a brush. */
export interface Block { pts: [number, number][]; base: number; top: number; prop?: boolean }

export interface Zone { pts: [number, number][]; flag: [number, number]; name: string }
export interface Thing { kind: 'tree' | 'vehicle'; x: number; y: number; yaw: number; w: number; d: number; h: number }

export interface Bounds { x0: number; y0: number; x1: number; y1: number }

export interface MapShapes {
  bounds: Bounds;
  /** The height most of the ground is at. */
  ground: number;
  faces: Face[];
  blocks: Block[];
  zones: Zone[];
  things: Thing[];
  /** Ways to follow and the two bases, for a layout sketch: `a` one side's, `b` the other's. */
  routes?: { pts: [number, number][]; tone: 'a' | 'b' }[];
  bases?: { at: [number, number]; tone: 'a' | 'b' }[];
}

/** Anything this far above the ground level counts as standing on it, not as ground. */
export const BLOCK_HEIGHT = 80;

export const HIDDEN = /^(tools\/|editor\/)|skybox/i;

export function surfaceOf(material: string): Surface {
  const m = material.toLowerCase();
  if (/water|toxicslime|nature\/slime/.test(m)) return 'water';
  if (/asphalt|road|street|concretefloor033/.test(m)) return 'road';
  if (/grass|blend(?!sand)|forest|hedge|moss/.test(m) && !/dirtmud|sand/.test(m)) return 'grass';
  if (/dirt|sand|mud|gravel|soil|rock|cliff/.test(m)) return 'dirt';
  if (/concrete|tile|pavement|sidewalk|brick|stone|cobble|floor|plaster|metal|wood/.test(m)) return 'paved';
  return 'ground';
}

/** The convex hull of points seen from above, counter-clockwise. */
export function hull2(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const q of list) { while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop(); out.push(q); }
    out.pop();
    return out;
  };
  return [...half(p), ...half([...p].reverse())];
}

const skipEntity = (c: string) => /^(trigger_|func_(clip|nav|areaportal|occluder|viscluster|map_boundary|precipitation|dustmotes|smokevolume)|fow_|func_fow)/.test(c);

/** A brush as it was read: its outline from above, how low and high it goes. */
export interface Solid { pts: [number, number][]; base: number; top: number; water: boolean }

/** What a map file holds, before the ground level is known. `all`: points that show how far the map reaches. */
export interface RawShapes {
  faces: Face[];
  solids: Solid[];
  zones: Zone[];
  things: Thing[];
  boundary: Bounds | null;
  all: [number, number][];
}

export const isTree = (model: string) => /tree|oak|pine|palm|poplar/.test(model) && !/stump|log|branch/.test(model);

/** A material's name on the face that shows from above, or the first real one of the brush. */
const realMaterial = (s: MapSolid) => s.sides.map((x) => x.material).find((m) => !HIDDEN.test(m));

export function mapShapes(doc: VmfDocument): MapShapes {
  const faces: Face[] = [], zones: Zone[] = [], things: Thing[] = [];
  const solids: Solid[] = [];
  let boundary: Bounds | null = null;
  const all: [number, number][] = [];

  const flags = new Map<string, [number, number]>();
  for (const e of doc.entities) if (e.classname === 'control_point' && e.origin) flags.set(e.get('targetname') ?? '', [e.origin.x, e.origin.y]);
  const skyline = skyboxLine(doc);

  for (const solid of doc.allSolids()) {
    if (skyline && isSceneryBrush(skyline, solid)) continue;
    const cls = solid.entity?.classname ?? '';
    if (cls === 'func_map_boundary' || cls === 'trigger_capture_area') {
      const v = buildBrushFaces(solid).flatMap((f) => f.verts);
      if (!v.length) continue;
      if (cls === 'func_map_boundary') {
        const b = { x0: Math.min(...v.map((q) => q.x)), y0: Math.min(...v.map((q) => q.y)), x1: Math.max(...v.map((q) => q.x)), y1: Math.max(...v.map((q) => q.y)) };
        boundary = boundary ? { x0: Math.min(boundary.x0, b.x0), y0: Math.min(boundary.y0, b.y0), x1: Math.max(boundary.x1, b.x1), y1: Math.max(boundary.y1, b.y1) } : b;
      } else {
        const pts = hull2(v.map((q) => [q.x, q.y] as [number, number]));
        const point = solid.entity!.get('control_point') ?? '';
        const mid: [number, number] = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
        zones.push({ pts, flag: flags.get(point) ?? mid, name: point });
      }
      continue;
    }
    if (skipEntity(cls) || !realMaterial(solid)) continue;
    const built = buildBrushFaces(solid);
    const verts = built.flatMap((f) => f.verts);
    if (!verts.length) continue;

    if (solid.isDisplacement) {
      for (const f of built) {
        if (!f.side.dispinfo) continue;
        const grid = buildDisplacement(f, f.side.dispinfo);
        if (!grid) continue;
        const surface = surfaceOf(f.side.material);
        for (let k = 0; k + 2 < grid.indices.length; k += 3) {
          const t = [0, 1, 2].map((i) => grid.positions[grid.indices[k + i]]);
          const n = new Vector3().subVectors(t[1], t[0]).cross(new Vector3().subVectors(t[2], t[0])).normalize();
          faces.push({ pts: t.map((q) => [q.x, q.y, q.z]), surface, z: (t[0].z + t[1].z + t[2].z) / 3, up: Math.abs(n.z) });
          for (const q of t) all.push([q.x, q.y]);
        }
      }
      continue;
    }

    const pts = hull2(verts.map((q) => [q.x, q.y] as [number, number]));
    for (const p of pts) all.push(p);
    const zs = verts.map((q) => q.z);
    // What shows from above: the upward faces (a roof of nodraw still has its brush's outline below).
    for (const f of built) {
      if (f.plane.normal.z < 0.3 || HIDDEN.test(f.side.material)) continue;
      const face: Face = { pts: f.verts.map((q) => [q.x, q.y, q.z]), surface: surfaceOf(f.side.material), z: f.verts.reduce((s, q) => s + q.z, 0) / f.verts.length, up: f.plane.normal.z };
      faces.push(face);
    }
    const water = cls.startsWith('func_water') || built.some((f) => surfaceOf(f.side.material) === 'water');
    solids.push({ pts, base: Math.min(...zs), top: Math.max(...zs), water });
  }

  for (const e of doc.entities) {
    if (!/^prop_/.test(e.classname) || !e.origin) continue;
    if (skyline && isSceneryProp(skyline, e)) continue;
    const model = (e.get('model') ?? '').toLowerCase().replace(/^models\//, '').replace(/\.mdl$/, '');
    const tree = isTree(model);
    const vehicle = !tree && /vehicle|\bcar\d|truck|container|train|boxcar|bus\b|apc|van\b/.test(model);
    if (!tree && !vehicle) continue;
    const b = MODEL_BOUNDS[model] ?? (tree ? [-64, -64, 0, 64, 64, 220, 1] : [-90, -45, 0, 90, 45, 60, 1]);
    things.push({ kind: tree ? 'tree' : 'vehicle', x: e.origin.x, y: e.origin.y, yaw: e.angles.y, w: b[3] - b[0], d: b[4] - b[1], h: b[5] - b[2] });
  }

  return finishShapes({ faces, solids, zones, things, boundary, all });
}

/** Finds the bounds and the ground level, and tells what stands on the ground from the ground itself. */
export function finishShapes({ faces, solids, zones, things, boundary, all }: RawShapes): MapShapes {
  const box = boundary ?? (all.length
    ? { x0: Math.min(...all.map((p) => p[0])), y0: Math.min(...all.map((p) => p[1])), x1: Math.max(...all.map((p) => p[0])), y1: Math.max(...all.map((p) => p[1])) }
    : { x0: -4096, y0: -4096, x1: 4096, y1: 4096 });

  // The ground level: the height that half of the flat area lies under.
  const flat = faces.filter((f) => f.up > 0.9).map((f) => ({ z: f.z, a: area(f.pts) })).sort((a, b) => a.z - b.z);
  const half = flat.reduce((s, f) => s + f.a, 0) / 2;
  let sum = 0, ground = 0;
  for (const f of flat) { sum += f.a; ground = f.z; if (sum >= half) break; }

  const blocks: Block[] = [];
  for (const s of solids) {
    if (s.water || s.top - ground < BLOCK_HEIGHT) continue;
    // (A brush far above the ground with nothing of its own down there is a bridge or a beam; it still shows.)
    blocks.push({ pts: s.pts, base: Math.max(s.base, ground), top: s.top });
  }
  // What stands above is not ground too.
  const lower = faces.filter((f) => f.z - ground < BLOCK_HEIGHT || f.up < 0.999);
  lower.sort((a, b) => a.z - b.z);
  blocks.sort((a, b) => a.top - b.top);
  return { bounds: box, ground, faces: lower, blocks, zones, things };
}

function area(pts: [number, number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) / 2;
}

const CELL = 96;

/** Calls `at` for every cell whose middle lies inside a face seen from above. */
function cellsIn(pts: readonly (readonly number[])[], at: (i: number, j: number) => void): void {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i++) {
    for (let j = Math.floor(Math.min(...ys) / CELL); j <= Math.floor(Math.max(...ys) / CELL); j++) {
      const x = (i + 0.5) * CELL, y = (j + 0.5) * CELL;
      let inside = false;
      for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
        if ((pts[a][1] > y) !== (pts[b][1] > y) && x < ((pts[b][0] - pts[a][0]) * (y - pts[a][1])) / (pts[b][1] - pts[a][1]) + pts[a][0]) inside = !inside;
      }
      if (inside) at(i, j);
    }
  }
}

/** The water that can be seen: cells of water with no ground above them (maps often run a water table under the land). */
export function openWater(m: MapShapes): { x: number; y: number; z: number; size: number }[] {
  const land = new Map<string, number>();
  for (const f of m.faces) {
    if (f.surface !== 'water') cellsIn(f.pts, (i, j) => land.set(`${i},${j}`, Math.max(land.get(`${i},${j}`) ?? -Infinity, f.z)));
  }
  const water = new Map<string, { x: number; y: number; z: number; size: number }>();
  for (const f of m.faces) {
    if (f.surface !== 'water') continue;
    cellsIn(f.pts, (i, j) => {
      const k = `${i},${j}`;
      if ((land.get(k) ?? -Infinity) < f.z) water.set(k, { x: i * CELL, y: j * CELL, z: f.z, size: CELL });
    });
  }
  return [...water.values()];
}
