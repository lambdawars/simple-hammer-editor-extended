import { Vector3 } from 'three';
import { ROAD_STYLES, kerbWidth, nearestOnLine, roadLine, type RoadSpec } from './roads.ts';

/**
 * The ground a street sits on. A street with `ground` set levels the terrain under it and its grass banks to the
 * height of its centre line, across the street (the brushes lie parallel to the ground along the road, not across
 * it), then grades back to the old ground over `GROUND_GRADE` units. The bank brushes (`verge`) start at the top of
 * the pavement and end at that level, so the pavement runs into a lawn that really is level with it: no step, no gap.
 */

/** How far the ground grades back from the edge of the street's own flat ground. */
export const GROUND_GRADE = 256;

/** How far from the centre line the ground is flat: the street, its kerbs, pavements and banks. */
export function streetReach(r: RoadSpec): number {
  const kerbs = r.kerbs ?? ROAD_STYLES[r.style].kerb;
  return r.width / 2 + (kerbs ? kerbWidth(r) : 0) + r.pavement + (r.verge ?? 0) + 8;
}

/** The street's flat edge as the pavement ends (where the lots begin): street, kerb and pavement. */
export function streetEdge(r: RoadSpec): number {
  const kerbs = r.kerbs ?? ROAD_STYLES[r.style].kerb;
  return r.width / 2 + (kerbs ? kerbWidth(r) : 0) + r.pavement;
}

export interface GroundGoal { z: number; w: number }

/**
 * Where the ground should go at a point: the height of the nearest street's centre line there and how strongly
 * (1 on the street's flat ground, falling smoothly to 0 over the grade), or null away from every street.
 */
export function groundTarget(roads: RoadSpec[]): (x: number, y: number) => GroundGoal | null {
  const lines = roads.filter((r) => r.points.length >= 2).map((r) => ({ line: roadLine(r), reach: streetReach(r) }));
  return (x, y) => {
    const p = new Vector3(x, y, 0);
    let best: GroundGoal | null = null;
    for (const { line, reach } of lines) {
      const near = nearestOnLine(line, p);
      if (!near) continue;
      const t = near.d <= reach ? 1 : Math.max(0, 1 - (near.d - reach) / GROUND_GRADE);
      if (t <= 0) continue;
      const w = t * t * (3 - 2 * t);
      if (!best || w > best.w) best = { z: near.at.z, w };
    }
    return best;
  };
}

/** The box (x0, y0, x1, y1) a set of streets can change the ground in. */
export function groundReach(roads: RoadSpec[]): [number, number, number, number] | null {
  let box: [number, number, number, number] | null = null;
  for (const r of roads) {
    const m = streetReach(r) + GROUND_GRADE;
    for (const p of roadLine(r)) {
      box = box ? [Math.min(box[0], p.x - m), Math.min(box[1], p.y - m), Math.max(box[2], p.x + m), Math.max(box[3], p.y + m)] : [p.x - m, p.y - m, p.x + m, p.y + m];
    }
  }
  return box;
}
