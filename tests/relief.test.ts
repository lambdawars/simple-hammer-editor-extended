import { describe, expect, it } from 'vitest';
import { emptyLayout, resize, surprise } from '../src/layout/model.ts';
import { grow } from '../src/layout/fill.ts';
import { buildMap } from '../src/layout/build.ts';
import { flatten, hasRelief, makeRelief, paintHeight, rollingHills } from '../src/layout/relief.ts';
import { makeBorder, randomBorder } from '../src/layout/border.ts';

describe('relief', () => {
  it('raises, lowers, levels and smooths with the brush, within range', () => {
    const l = emptyLayout(12288);
    for (let i = 0; i < 80; i++) paintHeight(l, 'raise', 0, 0, 900);
    const r = makeRelief(l);
    expect(r.at(0, 0)).toBeGreaterThan(400);
    expect(r.at(0, 0)).toBeLessThanOrEqual(1024);
    expect(r.at(4000, 4000)).toBe(0);
    for (let i = 0; i < 80; i++) paintHeight(l, 'lower', 0, 0, 900);
    expect(makeRelief(l).at(0, 0)).toBeLessThan(5);
    for (let i = 0; i < 30; i++) paintHeight(l, 'raise', 0, 0, 900);
    const top = makeRelief(l).at(0, 0);
    for (let i = 0; i < 20; i++) paintHeight(l, 'smooth', 0, 0, 900);
    expect(makeRelief(l).at(0, 0)).toBeLessThan(top);
    flatten(l);
    expect(hasRelief(l)).toBe(false);
  });

  it('levels the ground under buildings and keeps hills where nothing stands', () => {
    const l = surprise(12288, { seed: 5, points: 5 });
    rollingHills(l, 3, 2);
    const g = grow(l), r = makeRelief(l, g);
    expect(hasRelief(l)).toBe(true);
    for (const b of g.buildings) expect(r.at(b.x, b.y)).toBeLessThan(1);
    expect(Math.max(...r.field())).toBeGreaterThan(100);
  });

  it('is kept by resizing', () => {
    const l = emptyLayout(8192);
    rollingHills(l, 4, 2);
    const big = resize(l, 16384);
    expect(big.heights).toHaveLength(big.cells.length);
    expect(Math.max(...big.heights!)).toBeGreaterThan(50);
  });

  it('is built into the map: raised ground with camera floors under it', () => {
    const flat = surprise(12288, { seed: 5, points: 5 });
    const hilly = surprise(12288, { seed: 5, points: 5 });
    rollingHills(hilly, 8, 2.5);
    makeBorder(hilly, randomBorder(2));
    const count = (l: typeof flat) => { const d = buildMap(l, grow(l)); return d.entities.find((e) => e.classname === 'func_map_boundary')!; };
    const brushes = (e: ReturnType<typeof count>) => e.solids.length;
    expect(brushes(count(hilly))).toBeGreaterThan(brushes(count(flat)));
  });
});

import { entrancesOf } from '../src/layout/interiors.ts';
describe('entrances', () => {
  it('finds the doors from outdoors on each building, facing away from it', () => {
    const l = surprise(12288, { seed: 5, points: 5 });
    const g = grow(l);
    expect(g.buildings.length).toBeGreaterThan(0);
    let doors = 0;
    for (const b of g.buildings) {
      const found = entrancesOf(b);
      doors += found.length;
      for (const e of found) {
        expect(Math.hypot(e.nx, e.ny)).toBeCloseTo(1, 3);
        // (The door lies on the edge of the building's rectangle, and its outward side is further from the middle.)
        const near = Math.hypot(e.x - b.x, e.y - b.y), out = Math.hypot(e.x + e.nx * 100 - b.x, e.y + e.ny * 100 - b.y);
        expect(out).toBeGreaterThan(near);
        expect(e.width).toBeGreaterThan(0);
      }
    }
    expect(doors).toBeGreaterThan(g.buildings.length / 2);
  });
});
