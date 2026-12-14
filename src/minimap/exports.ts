/**
 * The 3D overview as data for other programs: a small JSON file of outlines for a user interface to draw, and a model
 * source (SMD and QC) for a table-top hologram in the game. Pure.
 */
import type { MapShapes } from './mapShapes.ts';

const r = Math.round;
const ring = (pts: (readonly number[])[]) => pts.map((p) => [r(p[0]), r(p[1])]);

/** Outlines in world units; heights are above the ground level. */
export function overviewJson(map: string, m: MapShapes): string {
  return JSON.stringify({
    map,
    version: 1,
    bounds: { x0: r(m.bounds.x0), y0: r(m.bounds.y0), x1: r(m.bounds.x1), y1: r(m.bounds.y1) },
    ground: r(m.ground),
    roads: m.faces.filter((f) => f.surface === 'road').map((f) => ring(f.pts)),
    water: m.faces.filter((f) => f.surface === 'water').map((f) => ring(f.pts)),
    buildings: m.blocks.map((b) => ({ outline: ring(b.pts), base: r(b.base - m.ground), top: r(b.top - m.ground) })),
    trees: m.things.filter((t) => t.kind === 'tree').map((t) => [r(t.x), r(t.y)]),
    zones: m.zones.map((z) => ({ name: z.name, outline: ring(z.pts), flag: [r(z.flag[0]), r(z.flag[1])] })),
  });
}

type P = [number, number, number];

/** The buildings, roads and a base plate as triangles, scaled so the longest side of the map is `size` units. */
export function overviewSmd(m: MapShapes, material: string, size = 96): { smd: string; triangles: number } {
  const { x0, y0, x1, y1 } = m.bounds;
  const k = size / Math.max(x1 - x0, y1 - y0, 1), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const tris: P[][] = [];
  const at = (x: number, y: number, z: number): P => [(x - cx) * k, (y - cy) * k, z * k];
  const fan = (pts: P[]) => { for (let i = 1; i + 1 < pts.length; i++) tris.push([pts[0], pts[i], pts[i + 1]]); };
  fan([at(x0, y0, -32), at(x1, y0, -32), at(x1, y1, -32), at(x0, y1, -32)]);
  for (const f of m.faces) if (f.surface === 'road') fan(f.pts.map((p) => at(p[0], p[1], 0)));
  for (const b of m.blocks) {
    const lo = b.base - m.ground, hi = b.top - m.ground;
    fan(b.pts.map((p) => at(p[0], p[1], hi)));
    b.pts.forEach((p, i) => {
      const q = b.pts[(i + 1) % b.pts.length];
      fan([at(p[0], p[1], lo), at(q[0], q[1], lo), at(q[0], q[1], hi), at(p[0], p[1], hi)]);
    });
  }
  const num = (v: number) => (Math.abs(v) < 1e-4 ? '0' : v.toFixed(4));
  const out = ['version 1', 'nodes', '0 "root" -1', 'end', 'skeleton', 'time 0', '0 0 0 0 0 0 0', 'end', 'triangles'];
  let triangles = 0;
  for (const [a, b, c] of tris) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-6) continue;
    triangles++;
    out.push(material);
    for (const p of [a, b, c]) out.push(`0 ${p.map(num).join(' ')} ${n.map((x) => num(x / len)).join(' ')} ${num(p[0] / size + 0.5)} ${num(p[1] / size + 0.5)}`);
  }
  out.push('end', '');
  return { smd: out.join('\n'), triangles };
}

export const overviewQc = (map: string, materialDir: string): string =>
  `// A table-top hologram of ${map}. Compile with studiomdl (not yet tried).\n$modelname "she/holo/${map}.mdl"\n$staticprop\n$body body "${map}.smd"\n$cdmaterials "${materialDir}"\n$sequence idle "${map}.smd"\n$surfaceprop "default"\n`;
