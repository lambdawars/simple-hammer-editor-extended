/**
 * The insides of a layout's buildings. They are planned by the building workshop (src/workshop/), so that Create map
 * makes the same kind of building, which the field map draws. (The editor's own building generator is left as it is;
 * picking *Detailed* for an area uses it instead.)
 */
import { hash, type Inside } from './model.ts';
import type { Building } from './fill.ts';
import { HEIGHT, planBuilding, type Design, type Plan } from '../workshop/design.ts';

export type { Plan } from '../workshop/design.ts';

export const INSIDES: [Inside, string, string][] = [
  ['mixed', 'Mixed', 'A plan to suit each building'],
  ['open', 'Open', 'One room'],
  ['two', 'Two rooms', 'Split across, with a wide way through'],
  ['side', 'Side rooms', 'A main hall with two rooms at one end'],
  ['detailed', 'Detailed', 'The editor’s own house generator: many small rooms'],
];

const WALL = 16;

/** What a layout's building is, in the workshop's terms. */
export function designOf(b: Building, inside: Inside = 'mixed'): Design {
  const x = Math.round(b.x), y = Math.round(b.y), lot = (n: number) => hash(x, y, n);
  const asked = inside === 'open' || inside === 'two' || inside === 'side' ? inside : null;
  const plan = asked ?? (b.look === 'shed' ? (b.w >= 1100 && lot(1) < 0.4 ? 'bays' : 'open') : b.look === 'compound' ? (b.w >= 1000 ? 'side' : 'two') : b.w >= 900 && lot(1) < 0.5 ? 'two' : 'open');
  return {
    shape: 'rect', plan,
    purpose: b.look === 'shed' ? (lot(2) < 0.5 ? 'store' : 'workshop') : b.look === 'compound' ? 'barracks' : 'home',
    finish: b.look === 'shed' ? (lot(3) < 0.5 ? 'metal' : 'brick') : b.look === 'compound' ? 'concrete' : lot(3) < 0.5 ? 'plaster' : 'wood',
    w: b.w, d: b.d, porch: b.look === 'house' && lot(4) < 0.5, seed: Math.floor(lot(5) * 1e6),
  };
}

export const planHouse = (b: Building, inside: Inside = 'mixed'): Plan => planBuilding(designOf(b, inside));

/** What is left of a ruin: stretches of wall broken off at different heights, the corners standing longest. */
export function planRuin(b: Building): { w: number; d: number; stubs: { a: [number, number]; b: [number, number]; height: number }[] } {
  const w = Math.round(b.w / 16) * 16, d = Math.round(b.d / 16) * 16, hw = w / 2, hd = d / 2, t = WALL / 2;
  const sides: [[number, number], [number, number]][] = [
    [[-hw, -hd + t], [hw, -hd + t]], [[hw - t, -hd + WALL], [hw - t, hd - WALL]], [[hw, hd - t], [-hw, hd - t]], [[-hw + t, hd - WALL], [-hw + t, -hd + WALL]],
  ];
  const stubs: { a: [number, number]; b: [number, number]; height: number }[] = [];
  sides.forEach(([a, c], s) => {
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]), n = Math.max(2, Math.round(len / 112));
    const at = (i: number): [number, number] => [a[0] + ((c[0] - a[0]) * i) / n, a[1] + ((c[1] - a[1]) * i) / n];
    for (let i = 0; i < n; i++) {
      const roll = hash(Math.round(b.x) + i, Math.round(b.y) + s, 7), corner = i === 0 || i === n - 1;
      const height = corner ? (roll < 0.25 ? 112 : HEIGHT) : roll < 0.45 ? 0 : roll < 0.65 ? 56 : roll < 0.85 ? 112 : HEIGHT;
      if (height) stubs.push({ a: at(i), b: at(i + 1), height });
    }
  });
  return { w, d, stubs };
}

/** A way into a building: its middle, which way it faces out (a unit vector), and how wide it is. World coordinates. */
export interface Entrance { x: number; y: number; nx: number; ny: number; width: number }

/** The corners of the two stretches of wall a ruin keeps, as shares of its width and depth; what lies between is the way in. */
export const RUIN_WALLS: [number, number][][] = [[[-0.5, 0.3], [-0.5, -0.5], [0.2, -0.5]], [[0.5, -0.3], [0.5, 0.5], [-0.2, 0.5]]];

/** The ways in from outdoors, as Create map builds them: doors in the workshop's plan, and the gaps of a ruin. */
export function entrancesOf(b: Building, inside: Inside = 'mixed'): Entrance[] {
  const c = Math.cos(b.angle), s = Math.sin(b.angle);
  const world = (u: number, v: number): [number, number] => [b.x + u * c - v * s, b.y + u * s + v * c];
  const dir = (u: number, v: number): [number, number] => [u * c - v * s, u * s + v * c];
  if (b.look === 'ruin') {
    const w = Math.round(b.w / 16) * 16, d = Math.round(b.d / 16) * 16;
    return ([[-0.5, 0.4, -1, 0, 0.2 * d], [0.35, -0.5, 0, -1, 0.3 * w], [0.5, -0.4, 1, 0, 0.2 * d], [-0.35, 0.5, 0, 1, 0.3 * w]] as const).map(([u, v, nu, nv, width]) => {
      const [x, y] = world(u * w, v * d), [nx, ny] = dir(nu, nv);
      return { x, y, nx, ny, width };
    });
  }
  // (The editor's own house generator plans its doors itself, and they are not known here.)
  if (inside === 'detailed') return [];
  const out: Entrance[] = [];
  for (const wall of planHouse(b, inside).walls) {
    if (!wall.outer) continue;
    const dx = wall.b[0] - wall.a[0], dy = wall.b[1] - wall.a[1], len = Math.hypot(dx, dy) || 1;
    for (const o of wall.openings) {
      if (o.z0 !== 0) continue;
      const t = (o.from + o.to) / 2, [x, y] = world(wall.a[0] + (dx / len) * t, wall.a[1] + (dy / len) * t);
      const [nx, ny] = dir((dy / len) * wall.outer, (-dx / len) * wall.outer);
      out.push({ x, y, nx, ny, width: o.to - o.from });
    }
  }
  return out;
}
