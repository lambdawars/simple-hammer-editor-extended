import { describe, expect, it } from 'vitest';
import { across, areaAt, surprise, type BorderSpec } from '../src/layout/model.ts';
import { clearBorder, makeBorder, outsideCells, playOutline } from '../src/layout/border.ts';
import { grow } from '../src/layout/fill.ts';
import { buildMap } from '../src/layout/build.ts';
import { playArea } from '../src/gen/playArea.ts';

const spec = (o: Partial<BorderSpec> = {}): BorderSpec => ({ shape: 'natural', depth: 0.3, rough: 0.6, beyond: 'woods', seed: 3, ...o });

describe('out of bounds border', () => {
  it('rims the sheet, keeps points and bases in play, and goes again', () => {
    const l = surprise(12288, { seed: 5, points: 5 });
    makeBorder(l, spec());
    const out = outsideCells(l), n = across(l);
    expect(out.some((v) => v)).toBe(true);
    expect(out[0]).toBe(1);
    expect(out[(n / 2) * n + n / 2]).toBe(0);
    for (const p of l.points) expect(areaAt(l, p.x, p.y).fill).not.toBe('outside');
    expect(l.border?.shape).toBe('natural');
    const outline = playOutline(l);
    expect(outline && outline.length).toBeGreaterThan(3);
    clearBorder(l);
    expect(outsideCells(l).some((v) => v)).toBe(false);
  });

  it('has a different shape for each shape, and always leaves a play area', () => {
    const seen = new Set<number>();
    for (const shape of ['natural', 'oval', 'valley', 'corners'] as const) {
      const l = surprise(12288, { seed: 9, points: 5 });
      makeBorder(l, spec({ shape, depth: 0.5 }));
      const share = outsideCells(l).reduce((s, v) => s + v, 0);
      seen.add(share);
      expect(share).toBeLessThan(across(l) ** 2 * 0.6);
      expect(playOutline(l)).not.toBeNull();
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it('builds a map with raised, planted ground, a clip and a play area marker', () => {
    for (const beyond of ['woods', 'hills', 'cliffs'] as const) {
      const l = surprise(12288, { seed: 5, points: 5 });
      makeBorder(l, spec({ beyond }));
      const doc = buildMap(l, grow(l));
      const area = playArea(doc);
      expect(area).not.toBeNull();
      expect(area!.play.length).toBeGreaterThan(3);
      expect(doc.entities.filter((e) => e.classname === 'func_map_boundary')).toHaveLength(1);
    }
  });
});

import { placePoints } from '../src/layout/model.ts';
describe('kinds of map', () => {
  it('overrun: starts together in the middle, no capture points, a manager and waves', () => {
    const l = surprise(12288, { seed: 5, points: 5 });
    l.mode = 'overrun';
    placePoints(l);
    expect(l.points.filter((p) => p.kind === 'capture')).toHaveLength(0);
    for (const p of l.points) expect(Math.hypot(p.x, p.y)).toBeLessThan(2500);
    const doc = buildMap(l, grow(l));
    expect(doc.entities.filter((e) => e.classname === 'overrun_manager')).toHaveLength(1);
    expect(doc.entities.filter((e) => e.classname === 'overrun_wave_spawnpoint')).toHaveLength(6);
    expect(doc.entities.filter((e) => e.classname === 'control_point')).toHaveLength(0);
  });

  it('tug of war: the capture points lie in a line between the bases', () => {
    const l = surprise(12288, { seed: 5, points: 5 });
    l.mode = 'tugofwar';
    placePoints(l);
    const [a, b] = l.points.filter((p) => p.kind === 'spawn'), caps = l.points.filter((p) => p.kind === 'capture');
    expect(caps).toHaveLength(5);
    for (const c of caps) {
      const cross = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);
      expect(cross).toBeLessThan(1500);
    }
  });
});
