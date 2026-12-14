import { describe, expect, it } from 'vitest';
import { VmfDocument } from '../src/vmf/map.ts';
import { PLANS, PURPOSES, SHAPES, planBuilding, type Design, type Plan } from '../src/workshop/design.ts';
import { WORKSHOP_KEY, addBuilding, ceilingOf, wallShapes } from '../src/workshop/build.ts';
import { overlapArea } from '../src/gen/zoneShapes.ts';

const design = (patch: Partial<Design> = {}): Design => ({ shape: 'rect', plan: 'two', purpose: 'home', finish: 'wood', w: 768, d: 576, porch: false, seed: 1, ...patch });
const every = () => SHAPES.flatMap(([shape]) => PLANS.flatMap(([plan]) => [1, 2, 3, 4, 5, 6].map((seed) => design({ shape, plan, seed, w: seed % 2 ? 1152 : 640, d: seed % 2 ? 768 : 512, purpose: PURPOSES[seed % 4][0] }))));

/** Rooms that can be walked to from outdoors, going through doorways. */
function reached(plan: Plan): Set<number> {
  const roomAt = (x: number, y: number) => plan.rooms.findIndex((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
  // Rooms with no wall between them are one.
  const links: [number, number][] = [];
  /** Whether a wall stands on the stretch of edge two neighbouring rooms share. */
  const blocked = (a: number, b: number) => {
    const [p, q] = [plan.rooms[a], plan.rooms[b]];
    const upright = p[2] === q[0], line = upright ? p[2] : p[3], k = upright ? 1 : 0;
    const from = Math.max(p[k], q[k]), to = Math.min(p[k + 2], q[k + 2]);
    return plan.walls.some((w) => w.a[1 - k] === line && w.b[1 - k] === line && Math.min(w.a[k], w.b[k]) < to && Math.max(w.a[k], w.b[k]) > from);
  };
  plan.rooms.forEach((p, a) => plan.rooms.forEach((q, b) => { if (a !== b && ((p[2] === q[0] && Math.min(p[3], q[3]) > Math.max(p[1], q[1])) || (p[3] === q[1] && Math.min(p[2], q[2]) > Math.max(p[0], q[0]))) && !blocked(a, b)) links.push([a, b]); }));
  for (const w of plan.walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ux = (w.b[0] - w.a[0]) / len, uy = (w.b[1] - w.a[1]) / len;
    for (const o of w.openings) {
      if (o.z0 > 0) continue;
      const x = w.a[0] + (ux * (o.from + o.to)) / 2, y = w.a[1] + (uy * (o.from + o.to)) / 2;
      links.push([roomAt(x - uy * 8, y + ux * 8), roomAt(x + uy * 8, y - ux * 8)]);
    }
  }
  const seen = new Set<number>([-1]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [a, b] of links) for (const [p, q] of [[a, b], [b, a]]) if (seen.has(p) && !seen.has(q)) { seen.add(q); grew = true; }
  }
  seen.delete(-1);
  return seen;
}

describe('building workshop', () => {
  it('keeps to a few rooms, all of them reachable from outdoors', () => {
    for (const d of every()) {
      const plan = planBuilding(d);
      expect(plan.rooms.length, JSON.stringify(d)).toBeLessThanOrEqual(6);
      expect(reached(plan).size, JSON.stringify(d)).toBe(plan.rooms.length);
    }
  });

  it('is the same building every time it is planned', () => {
    expect(planBuilding(design({ seed: 7 }))).toEqual(planBuilding(design({ seed: 7 })));
  });

  it('joins walls without overlapping them, mitred at 45° where they turn a corner', () => {
    for (const d of every()) {
      const shapes = wallShapes(planBuilding(d));
      for (let i = 0; i < shapes.length; i++) {
        for (let j = i + 1; j < shapes.length; j++) {
          const a = shapes[i], b = shapes[j];
          if (a.z0 >= b.z1 || b.z0 >= a.z1) continue;
          expect(overlapArea(a.corners, b.corners), JSON.stringify([d, a.corners, b.corners])).toBeLessThan(1);
        }
      }
    }
    // A plain block: four corners, so eight ends cut on the slant.
    const block = wallShapes(planBuilding(design({ plan: 'open' })));
    const slanted = block.flatMap((w) => w.corners.map((p, i) => [p, w.corners[(i + 1) % 4]])).filter(([p, q]) => Math.abs(Math.abs(q[0] - p[0]) - 16) < 0.1 && Math.abs(Math.abs(q[1] - p[1]) - 16) < 0.1);
    expect(slanted).toHaveLength(8);
    // ... and the outside corner of each pair is one and the same point.
    const tips = slanted.flat().map((p) => p.join());
    for (const tip of tips) expect(tips.filter((o) => o === tip)).toHaveLength(2);
  });

  it('never lays the ceiling over the top of a wall', () => {
    for (const d of every()) {
      const plan = planBuilding(d);
      for (const [x0, y0, x1, y1] of ceilingOf(plan)) {
        for (const w of plan.walls) {
          const over = Math.min(x1, Math.max(w.a[0], w.b[0]) + 8) - Math.max(x0, Math.min(w.a[0], w.b[0]) - 8);
          const deep = Math.min(y1, Math.max(w.a[1], w.b[1]) + 8) - Math.max(y0, Math.min(w.a[1], w.b[1]) - 8);
          expect(Math.min(over, deep)).toBeLessThanOrEqual(0);
        }
      }
    }
  });

  it('builds black-topped walls under an unseen ceiling, as one thing', () => {
    const doc = VmfDocument.empty();
    const d = design({ shape: 'l', w: 1024, d: 768 });
    const added = addBuilding(doc, planBuilding(d), d, { x: 512, y: 256, angle: 30 });
    const detail = added[0];
    expect(detail.classname).toBe('func_detail');
    expect(detail.get(WORKSHOP_KEY)).toContain('l two home wood');
    const materials = new Set(detail.solids.flatMap((s) => s.sides.map((f) => f.node.get('material'))));
    for (const m of ['TOOLS/TOOLSBLACK', 'TOOLS/TOOLSBLOCKLIGHT', 'TOOLS/TOOLSBLOCK_LOS', 'TOOLS/TOOLSCLIP']) expect(materials).toContain(m);
    expect(added.some((e) => e.classname === 'light')).toBe(true);
    expect(added.some((e) => e.classname === 'prop_static')).toBe(true);
  });
});
