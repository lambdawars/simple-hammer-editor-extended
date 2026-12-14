/** Large props (wrecks, containers, towers, building pieces) as blocks of the overview, measured from their models. */
import { loadModel } from '../assets/mdl.ts';
import { isTree, type Block, type MapShapes } from './mapShapes.ts';
import type { BspProp } from './bsp.ts';

export async function addBigProps(m: MapShapes, props: BspProp[]): Promise<MapShapes> {
  const names = [...new Set(props.map((p) => p.model))].filter((n) => n && !isTree(n));
  const bounds = new Map(await Promise.all(names.map(async (n) => [n, (await loadModel(`models/${n}.mdl`))?.bounds] as const)));
  const blocks: Block[] = [];
  for (const p of props) {
    const b = bounds.get(p.model);
    if (!b) continue;
    const w = b.max.x - b.min.x, d = b.max.y - b.min.y, h = b.max.z - b.min.z;
    // Only what reads at this size; very large ones are sky or effect meshes.
    if (Math.max(w, d) < 110 || h < 40 || Math.max(w, d) > 3000) continue;
    const a = (p.yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const at = (x: number, y: number): [number, number] => [p.origin[0] + x * c - y * s, p.origin[1] + x * s + y * c];
    const top = p.origin[2] + b.max.z;
    if (top - m.ground < 24) continue;
    blocks.push({ pts: [at(b.min.x, b.min.y), at(b.max.x, b.min.y), at(b.max.x, b.max.y), at(b.min.x, b.max.y)], base: Math.max(m.ground, p.origin[2] + b.min.z), top, prop: true });
  }
  return { ...m, blocks: [...m.blocks, ...blocks].sort((x, y) => x.top - y.top) };
}
