import { Vector2, Vector3 } from 'three';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import { MapSolid, vecStr, type TexAxis, type VmfDocument } from '../vmf/map.ts';
import { buildBrushFaces } from '../geom/brush.ts';
import { dispBaseGrid, dispCorners } from '../geom/displacement.ts';
import { planeBrush, type PlaneSpec } from './roofs.ts';
import type { Condition, GroundNetwork, GroundPatch, PatchKind, TextureRole } from './groundMesh.ts';

/**
 * Displacement brushes for ground patches (`groundMesh.ts`). Each patch is a thin brush whose flat top is the patch's
 * quad (at its highest corner) and whose displacement lowers the vertices to the corners' heights, interpolated
 * across the quad as the base grid is, so two patches that share an edge get the same heights along it. Streets
 * get their own materials at full resolution: no painting, no blending.
 */

export interface GroundMaterials {
  road: string;
  kerb: string;
  pavement: string;
  /** Driveways (the drive across the pavement and the verge, with the dropped kerb). */
  driveway: string;
  /** Lots and blocks: a displacement material (a blend material shows its first texture while the alphas are 0). */
  lot: string;
  /** Other textures of the same surface a street of each condition mixes (a stretch of 300 units or so gets one of them). */
  variants?: Partial<Record<'road' | 'kerb' | 'pavement', Record<Condition, string[]>>>;
  /** How much larger each surface's texture is drawn than by default (unset: 1). */
  scale?: Partial<Record<TextureRole, number>>;
  /** Dirt worn into the lawn along the pavement (0 to 1; the alphas are 0 to 255 in the file), through the lawn texture's blend alpha. */
  edgeWear?: number;
}

export const CITY_GROUND: GroundMaterials = {
  road: 'CONCRETE/CONCRETEFLOOR033A', kerb: 'CONCRETE/CONCRETEFLOOR027A', pavement: 'CONCRETE/CONCRETEFLOOR036A', driveway: 'CONCRETE/CONCRETEFLOOR036A', lot: 'NATURE/BLENDGRASSDIRT01A',
  // (Every street has the one asphalt: 033B and 033C are the metro map's strips for the edge of a road, not whole roads.)
};

/** The metro map's textures (see `docs/generators/roads-powerlines.md`). */
export const METRO_GROUND: GroundMaterials = {
  road: 'CONCRETE/CONCRETEFLOOR033A', kerb: 'CONCRETE/CONCRETEWALL072A', pavement: 'CONCRETE/CONCRETEFLOOR039A', driveway: 'CONCRETE/CONCRETEFLOOR039A', lot: 'NATURE/BLENDGRASSDIRT01A',
};

const grass = 'NATURE/BLENDGRASSDIRT01A';
const set = (road: string, kerb: string, pavement: string): GroundMaterials => ({ road, kerb, pavement, driveway: pavement, lot: grass });

/**
 * Road and sidewalk presets, all existing game textures: a choice per network (`GroundNetwork.surface`). The first is the default.
 */
export const SURFACES: { id: string; label: string; materials: GroundMaterials }[] = [
  { id: 'city', label: 'City: asphalt, cracked concrete pavement', materials: CITY_GROUND },
  { id: 'fresh', label: 'Fresh: grey asphalt, clean concrete pavement', materials: set('CONCRETE/CONCRETEFLOOR009A', 'CONCRETE/CONCRETEFLOOR028A', 'CONCRETE/CONCRETEFLOOR028A') },
  { id: 'tiles', label: 'Paved: asphalt, square paving slabs', materials: set('CONCRETE/CONCRETEFLOOR033A', 'CONCRETE/CONCRETEFLOOR028A', 'CONCRETE/CONCRETEFLOOR023A') },
  { id: 'white-tiles', label: 'Plaza: asphalt, white tiles', materials: set('CONCRETE/CONCRETEFLOOR033A', 'CONCRETE/CONCRETEFLOOR028A', 'CONCRETE/CONCRETEFLOOR051C') },
  { id: 'brick', label: 'Brick: grey asphalt, brick pavement', materials: set('CONCRETE/CONCRETEFLOOR009A', 'CONCRETE/CONCRETEFLOOR028A', 'BRICK/BRICKFLOOR001A') },
  { id: 'setts', label: 'Old town: stone setts, concrete pavement', materials: set('STONE/STONEFLOOR006A', 'CONCRETE/CONCRETEFLOOR027A', 'CONCRETE/CONCRETEFLOOR036A') },
  { id: 'concrete', label: 'Concrete road: light concrete, clean pavement', materials: set('CONCRETE/CONCRETEFLOOR034A', 'CONCRETE/CONCRETEFLOOR028A', 'CONCRETE/CONCRETEFLOOR028A') },
  { id: 'metro', label: 'Metro: asphalt, grid pavement', materials: METRO_GROUND },
];

/** The materials of a preset (the default when the id is unknown or not given). */
export function surfaceMaterials(id?: string, net?: Pick<GroundNetwork, 'textures' | 'texScale' | 'edgeWear'>): GroundMaterials {
  const base = SURFACES.find((s) => s.id === id)?.materials ?? CITY_GROUND;
  const own = net?.textures, scale = net?.texScale;
  if (!own && !scale && !net?.edgeWear) return base;
  const m: GroundMaterials = { ...base, ...(scale ? { scale } : {}), ...(net?.edgeWear ? { edgeWear: net.edgeWear } : {}) };
  for (const [role, name] of Object.entries(own ?? {}) as [TextureRole, string][]) {
    if (!name) continue;
    m[role] = name;
    // A texture chosen by hand replaces the condition variants of that surface.
    if (m.variants && role !== 'driveway' && role !== 'lot') m.variants = { ...m.variants, [role]: undefined };
  }
  // Driveways follow the pavement unless they have a texture of their own.
  if (own?.pavement && !own.driveway) m.driveway = own.pavement;
  return m;
}

const NODRAW = 'TOOLS/TOOLSNODRAW';
/** World units per texel: street bands run 256 units to a tile, pavements and kerbs 128. */
const SCALE: Record<PatchKind, number> = { road: 0.75, kerb: 0.25, pavement: 0.5, lot: 0.5, verge: 0.5, core: 0.5, driveway: 0.5 };

/** How far from the pavement the dirt reaches into the grass. */
const WEAR_REACH = 64;

const mod = (x: number, n: number) => ((x % n) + n) % n;

/** A stable number from a few integers (which variant a stretch of street gets). */
function hash(...v: number[]): number {
  let h = 2166136261;
  for (const x of v) h = Math.imul(h ^ (x | 0), 16777619) >>> 0;
  return h ^ (h >>> 15);
}

/** The material of a patch: its kind's, or a variant of it for the street's condition (the same one along a 300-unit stretch). */
export function materialOf(p: GroundPatch, m: GroundMaterials): string {
  const kind = p.kind === 'core' || p.kind === 'verge' || p.bare ? 'lot' : p.kind;
  const base = kind === 'lot' ? m.lot : m[kind as 'road' | 'kerb' | 'pavement' | 'driveway'];
  const list = kind === 'lot' ? undefined : m.variants?.[kind as 'road' | 'kerb' | 'pavement']?.[p.condition ?? 'worn'];
  if (!list || list.length < 2) return list?.[0] ?? base;
  const key = p.arc !== undefined ? [p.edge, Math.floor(p.arc / 300)] : [Math.floor(p.corners[0].x / 400), Math.floor(p.corners[0].y / 400)];
  return list[mod(hash(...key, p.kind === 'road' ? 1 : 2), list.length)];
}

function block(name: string, size: number, row: (r: number) => string): KVNode {
  const n = new KVNode(name);
  for (let r = 0; r < size; r++) n.items.push(new KVPair(`row${r}`, row(r)));
  return n;
}

/** Texture axes for a patch: along and across the street for its bands, world-aligned for lots and cores. */
function axesOf(p: GroundPatch, m: GroundMaterials): { u: TexAxis; v: TexAxis } {
  const role: TextureRole = p.kind === 'core' || p.kind === 'verge' ? 'lot' : p.kind;
  const scale = SCALE[p.kind] * (m.scale?.[role] ?? 1);
  // Asphalt has no direction: one projection over the whole road, so the texture runs on across every patch and curve.
  if (p.arc === undefined || !p.centre || p.kind === 'road' || p.kind === 'pavement') {
    return { u: { axis: new Vector3(1, 0, 0), shift: 0, scale }, v: { axis: new Vector3(0, -1, 0), shift: 0, scale } };
  }
  const u = new Vector3(p.along.x, p.along.y, 0), v = new Vector3(-p.along.y, p.along.x, 0);
  // u runs with the distance along the street and v with the distance from its centre line, whichever quad it is.
  return {
    u: { axis: u, shift: mod((p.arc - (p.centre.x * u.x + p.centre.y * u.y)) / scale, 512), scale },
    v: { axis: v, shift: mod(-(p.centre.x * v.x + p.centre.y * v.y) / scale, 512), scale },
  };
}

/** One displacement brush for a patch, or null when it is too small to build. */
export function groundBrush(doc: VmfDocument, p: GroundPatch, materials: GroundMaterials, power = 3): { node: KVNode; side: number } | null {
  const material = materialOf(p, materials);
  const z0 = Math.max(...p.z), low = Math.min(...p.z);
  const thick = z0 - low + 16;
  const ax = axesOf(p, materials);
  const planes: PlaneSpec[] = [
    { point: new Vector3(p.corners[0].x, p.corners[0].y, z0), normal: new Vector3(0, 0, 1), material, u: ax.u, v: ax.v },
    { point: new Vector3(p.corners[0].x, p.corners[0].y, z0 - thick), normal: new Vector3(0, 0, -1), material: NODRAW },
  ];
  p.corners.forEach((a, i) => {
    const b = p.corners[(i + 1) % 4];
    const d = new Vector2().subVectors(b, a).normalize();
    planes.push({ point: new Vector3(a.x, a.y, z0 - thick), normal: new Vector3(d.y, -d.x, 0), material: NODRAW });
  });
  const node = planeBrush(doc, planes);
  if (!node) return null;
  const solid = new MapSolid(node, null);
  const top = buildBrushFaces(solid).find((f) => f.plane.normal.z > 0.99);
  if (!top) return null;
  const start = new Vector3(p.corners[0].x, p.corners[0].y, z0);
  const corners = dispCorners(top, start);
  const n = (1 << power) + 1;
  const grid = dispBaseGrid(corners, n);
  // Heights at the face's corners, in VBSP's order: the patch's own corner nearest each.
  const zAt = corners.map((c) => {
    let best = 0, bd = Infinity;
    p.corners.forEach((q, i) => { const d = (q.x - c.x) ** 2 + (q.y - c.y) ** 2; if (d < bd) { bd = d; best = i; } });
    return p.z[best];
  });
  const fmt = (v: number) => String(Math.round(v * 100) / 100);
  // Where each VBSP corner sits among the patch's own (their unit square: 0,0 1,0 1,1 0,1), for the crown.
  const own = corners.map((c) => {
    let best = 0, bd = Infinity;
    p.corners.forEach((q, i) => { const d = (q.x - c.x) ** 2 + (q.y - c.y) ** 2; if (d < bd) { bd = d; best = i; } });
    return [[0, 0], [1, 0], [1, 1], [0, 1]][best];
  });
  const height = (r: number, j: number) => {
    // Ground that rises from the pavement's edge: its height at the vertex's own position (shared edges agree).
    if (p.heightAt) return p.heightAt(grid[r * n + j].x, grid[r * n + j].y);
    const t = r / (n - 1), s = j / (n - 1);
    const a = zAt[0] + (zAt[1] - zAt[0]) * t, b = zAt[3] + (zAt[2] - zAt[3]) * t;
    let z = a + (b - a) * s;
    if (p.ramp) {
      // The kerb inside a pavement patch: the corners rise evenly across it, but it climbs over the first `ramp` of its width.
      const lo = Math.min(...p.z), range = Math.max(...p.z) - lo;
      if (range > 0) z = lo + range * Math.min(1, (z - lo) / range / p.ramp);
    }
    if (p.crown) {
      // The patch's own coordinates: u along the street, v across it; the crown is a parabola across, fading in along it.
      const mix = (k0: number, k1: number, k2: number, k3: number, c: number) => {
        const lo = own[k0][c] + (own[k1][c] - own[k0][c]) * t, hi = own[k3][c] + (own[k2][c] - own[k3][c]) * t;
        return lo + (hi - lo) * s;
      };
      const u = mix(0, 1, 2, 3, 0), v = mix(0, 1, 2, 3, 1);
      z += (p.crown[0] + (p.crown[1] - p.crown[0]) * u) * 4 * v * (1 - v);
    }
    return z;
  };
  // Dirt worn into the grass beside the pavement: strongest at the pavement's edge, gone within WEAR_REACH, broken up by a noise that
  // depends only on where the vertex is (so patches that meet agree). The lawn's blend texture shows its second texture where it is up.
  const depth = (Math.hypot(p.corners[3].x - p.corners[0].x, p.corners[3].y - p.corners[0].y) + Math.hypot(p.corners[2].x - p.corners[1].x, p.corners[2].y - p.corners[1].y)) / 2;
  const wear = (r: number, j: number): number => {
    const amount = materials.edgeWear ?? 0;
    if (!p.front || amount <= 0) return 0;
    const t = r / (n - 1), s = j / (n - 1);
    const lo = own[0][1] + (own[1][1] - own[0][1]) * t, hi = own[3][1] + (own[2][1] - own[3][1]) * t;
    const away = (lo + (hi - lo) * s) * depth;
    if (away >= WEAR_REACH) return 0;
    const q = grid[r * n + j];
    const noise = 0.55 + 0.45 * ((Math.abs(hash(Math.floor(q.x / 48), Math.floor(q.y / 48))) % 1000) / 1000);
    const k = 1 - away / WEAR_REACH;
    return Math.round(255 * Math.min(1, amount * noise * k * k * (3 - 2 * k)));
  };
  const disp = new KVNode('dispinfo');
  disp.items.push(
    new KVPair('power', String(power)), new KVPair('startposition', `[${vecStr(start)}]`), new KVPair('flags', '0'),
    new KVPair('elevation', '0'), new KVPair('subdiv', '0'),
    block('normals', n, () => Array(n).fill('0 0 1').join(' ')),
    block('distances', n, (r) => grid.slice(r * n, r * n + n).map((_, j) => fmt(height(r, j) - z0)).join(' ')),
    block('offsets', n, () => Array(n).fill('0 0 0').join(' ')),
    block('offset_normals', n, () => Array(n).fill('0 0 1').join(' ')),
    block('alphas', n, (r) => Array.from({ length: n }, (_, j) => fmt(wear(r, j))).join(' ')),
    block('triangle_tags', n - 1, () => Array((n - 1) * 2).fill('9').join(' ')),
  );
  const allowed = new KVNode('allowed_verts');
  allowed.items.push(new KVPair('10', '-1 -1 -1 -1 -1 -1 -1 -1 -1 -1'));
  disp.items.push(allowed);
  top.side.node.items.push(disp);
  return { node, side: Number(top.side.node.get('id')) };
}

/** A brush per patch (any too small to build are left out), with the id of the displacement's face (for overlays on it) and which patch it is. */
export function groundSolids(doc: VmfDocument, patches: GroundPatch[], materials: GroundMaterials = CITY_GROUND, power = 3): { node: KVNode; side: number; patch: number }[] {
  const out: { node: KVNode; side: number; patch: number }[] = [];
  patches.forEach((p, patch) => {
    const b = groundBrush(doc, p, materials, power);
    if (b) out.push({ ...b, patch });
  });
  return out;
}

/** Brushes for all the patches (any too small to build are left out). */
export function groundBrushes(doc: VmfDocument, patches: GroundPatch[], materials: GroundMaterials = CITY_GROUND, power = 3): KVNode[] {
  return groundSolids(doc, patches, materials, power).map((s) => s.node);
}
