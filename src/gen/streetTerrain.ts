import { Vector3 } from 'three';
import { ROAD_STYLES, kerbHeight, kerbWidth, nearestOnLine, roadLine, type RoadSpec } from './roads.ts';
import { gutterMaterial } from './streetMaterials.ts';
import { GROUND_GRADE } from './streetGround.ts';

/**
 * Streets that lie in the displacement terrain (`surface: 'terrain'`): across the street the ground is the road bed
 * (the carriageway and its edge strips), a kerb, the pavement level and then the lawn. The terrain's vertices are
 * set to those heights and painted with a MultiBlend material whose four layers are the road, its edge strip, the
 * pavement and the lawn; the kerb is the one brush, standing exactly where the road bed ends and the pavement
 * begins, so the edge is straight even though the vertices are not. The road bed lies `kerbHeight` below the
 * pavement, as the metro map's streets do.
 */

/** MultiBlend materials the street layers use (content/materials/she/blend/). */
export const STREET_BLENDS = { metro: 'SHE/BLEND/STREET_METRO', city: 'SHE/BLEND/STREET_CITY' } as const;

/** The blend a terrain street is painted with: the metro set's textures, or the city ones. */
export const streetBlend = (r: RoadSpec): string => (r.materials?.pavement === 'metro_slabs' ? STREET_BLENDS.metro : STREET_BLENDS.city);

/** Which painted layer dominates a vertex: 0 lawn, 1 road, 2 road edge strip, 3 pavement. */
export type StreetLayer = 0 | 1 | 2 | 3;

export interface TerrainGoal {
  /** Height the ground goes to. */
  z: number;
  /** How far it goes there: 1 on the street's own ground, falling to 0 over the grade. */
  w: number;
  /** MultiBlend slot weights 1 to 3 for the road, edge strip and pavement (slot 4, the lawn, is the rest); only where `w` is 1. */
  weights: [number, number, number];
  /** The layer with the largest share. */
  layer: StreetLayer;
  /** How much of the road bed is here (0 to 1): which of two overlapping streets wins. */
  bed: number;
}

/** How wide a terrain street's flat lawn runs beyond its pavement. */
export const lawnWidth = (r: RoadSpec): number => r.verge ?? 64;

/** The width of the edge strip along each kerb inside the carriageway (0 when there is none). */
function edgeStrip(r: RoadSpec): number {
  const kerbs = r.kerbs ?? ROAD_STYLES[r.style].kerb;
  return kerbs && gutterMaterial(r.materials?.gutter) ? Math.min(r.materials?.gutterWidth ?? 32, r.width / 4) : 0;
}

/** Height of a terrain street's road bed above the centre line (the same lift the brush streets have). */
export const bedLift = (r: RoadSpec): number => r.lift ?? (ROAD_STYLES[r.style].kerb ? 2 : 1);

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Where the terrain should go at a point because of these streets (`surface: 'terrain'` ones only), or null away
 * from them. `spacing` is the distance between the terrain's vertices: heights and paint change over that distance
 * around each boundary (road bed to pavement at the middle of the kerb, road to edge strip, edge strip to pavement,
 * pavement to lawn), so the line the shader draws between two vertices follows the true boundary instead of
 * stepping from vertex to vertex.
 */
export function terrainGoal(roads: RoadSpec[], spacing = 64): (x: number, y: number) => TerrainGoal | null {
  const streets = roads.filter((r) => r.surface === 'terrain' && r.points.length >= 2).map((r) => {
    const kerbs = r.kerbs ?? ROAD_STYLES[r.style].kerb;
    const kw = kerbs ? kerbWidth(r) : 0;
    const half = r.width / 2;
    const bed = half + kw / 2;
    const walk = half + kw + r.pavement;
    const strip = edgeStrip(r);
    return { r, line: roadLine(r), bed, walk, strip, edgeAt: strip ? half - strip : bed, plateau: walk + lawnWidth(r), kh: kerbs ? kerbHeight(r) : 0, lift: bedLift(r) };
  });
  return (x, y) => {
    const p = new Vector3(x, y, 0);
    let best: TerrainGoal | null = null;
    for (const s of streets) {
      const near = nearestOnLine(s.line, p);
      if (!near) continue;
      const d = near.d;
      const top = near.at.z + s.lift + s.kh;
      let goal: TerrainGoal;
      if (d <= s.plateau) {
        const f = (edge: number) => clamp01((edge - d) / spacing + 0.5);
        const f1 = f(s.edgeAt), f2 = f(s.bed), f3 = s.r.pavement > 0 ? f(s.walk) : f2;
        const shares = [f1, f2 - f1, f3 - f2, 1 - f3];
        const weights: [number, number, number] = [f1, f1 < 1 ? (f2 - f1) / (1 - f1) : 0, f2 < 1 ? (f3 - f2) / (1 - f2) : 0];
        goal = { z: top - s.kh * f2, w: 1, weights, layer: shares.indexOf(Math.max(...shares)) === 3 ? 0 : (shares.indexOf(Math.max(...shares)) + 1) as StreetLayer, bed: f2 };
      } else {
        const t = clamp01(1 - (d - s.plateau) / GROUND_GRADE);
        if (t <= 0) continue;
        goal = { z: top, w: t * t * (3 - 2 * t), weights: [0, 0, 0], layer: 0, bed: 0 };
      }
      if (!best || goal.bed > best.bed || (goal.bed === best.bed && goal.w > best.w)) best = goal;
    }
    return best;
  };
}

/** The box (x0, y0, x1, y1) the terrain streets can change the ground in. */
export function terrainReach(roads: RoadSpec[]): [number, number, number, number] | null {
  let box: [number, number, number, number] | null = null;
  for (const r of roads) {
    if (r.surface !== 'terrain') continue;
    const kerbs = r.kerbs ?? ROAD_STYLES[r.style].kerb;
    const m = r.width / 2 + (kerbs ? kerbWidth(r) : 0) + r.pavement + lawnWidth(r) + GROUND_GRADE;
    for (const p of roadLine(r)) {
      box = box ? [Math.min(box[0], p.x - m), Math.min(box[1], p.y - m), Math.max(box[2], p.x + m), Math.max(box[3], p.y + m)] : [p.x - m, p.y - m, p.x + m, p.y + m];
    }
  }
  return box;
}
