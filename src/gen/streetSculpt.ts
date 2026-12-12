/**
 * Hand sculpting that survives a rebuild. The streets' ground is made again whenever the network changes, so ground the user
 * raised or lowered would be lost. Before a rebuild the old ground is compared with what the generator makes for the old
 * network (its own scratch copy): every vertex that differs is a hand edit, kept as a height change at its place. After the
 * rebuild the changes are put back wherever a vertex is at the same place, so sculpting survives edits elsewhere in the network
 * (ground whose streets moved is made fresh).
 */
import type { MapSolid } from '../vmf/map.ts';
import { readDisp, vertexPos, writeRows } from '../edit/terrain.ts';

const key = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;

/** A hash of each displacement brush's heights, to tell cheaply whether any was changed. */
export function heightSums(solids: MapSolid[]): string[] {
  return solids.map((s) => {
    const d = readDisp(s);
    if (!d) return '0';
    let h = 17;
    for (let i = 0; i < d.dists.length; i++) h = (Math.imul(h, 31) + Math.round(d.dists[i] * 8)) | 0;
    return (h >>> 0).toString(36);
  });
}

/**
 * The height changes between ground as it is and ground as generated (the same brushes, in the same order): vertex place to
 * change. Null when they are not the same ground (the brush count or sizes differ, or most of it differs), which means the
 * generator itself changed and there is nothing to carry.
 */
export function sculptDeltas(actual: MapSolid[], generated: MapSolid[]): Map<string, number> | null {
  if (actual.length !== generated.length) return null;
  const out = new Map<string, number>();
  let vertices = 0, differing = 0;
  for (let k = 0; k < actual.length; k++) {
    const a = readDisp(actual[k]), g = readDisp(generated[k]);
    if (!a || !g) continue;
    if (a.size !== g.size) return null;
    for (let i = 0; i < a.size * a.size; i++) {
      const pa = vertexPos(a, i), pg = vertexPos(g, i);
      vertices++;
      if (Math.abs(pa.x - pg.x) > 1 || Math.abs(pa.y - pg.y) > 1) return null;
      const dz = pa.z - pg.z;
      if (Math.abs(dz) < 0.5) continue;
      differing++;
      out.set(key(pg.x, pg.y), dz);
    }
  }
  return vertices && differing / vertices > 0.3 ? null : out;
}

/** Puts height changes back on freshly made ground, at the vertices that sit where they were. Returns how many vertices moved. */
export function applySculpt(solids: MapSolid[], deltas: Map<string, number>): number {
  let moved = 0;
  for (const s of solids) {
    const d = readDisp(s);
    if (!d) continue;
    let touched = false;
    for (let i = 0; i < d.size * d.size; i++) {
      const p = vertexPos(d, i);
      const dz = deltas.get(key(p.x, p.y));
      if (dz === undefined) continue;
      d.dists[i] += dz / (d.normals[i * 3 + 2] || 1);
      touched = true;
      moved++;
    }
    if (!touched) continue;
    writeRows(d.node, 'distances', d.size, 1, d.dists);
    s.reload();
  }
  return moved;
}
