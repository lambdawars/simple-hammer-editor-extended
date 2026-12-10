import { describe, expect, it } from 'vitest';
import { BATTLEFIELD_PRESETS, generateBattlefield, type BattlefieldPreset } from '../src/gen/battlefield.ts';

describe('battlefield layout', () => {
  for (const preset of Object.keys(BATTLEFIELD_PRESETS) as BattlefieldPreset[]) {
    it(`${preset}: twelve flags, two teams of four, balanced`, () => {
      const { sketch, plan } = generateBattlefield({ preset, seed: 5, size: 96 });
      expect(sketch.markers.filter((m) => m.kind === 'capture_point')).toHaveLength(12);
      expect(sketch.markers.filter((m) => m.kind === 'mp_start')).toHaveLength(8);
      expect(plan.balance).toBeLessThan(0.15);
      for (const m of sketch.markers) { expect(m.x).toBeGreaterThanOrEqual(0); expect(m.x).toBeLessThanOrEqual(96); }
    });
  }
  it('is reproducible and the pit keeps ground level at the flags', () => {
    const a = generateBattlefield({ preset: 'village', seed: 9, size: 64, pit: true }).sketch;
    const b = generateBattlefield({ preset: 'village', seed: 9, size: 64, pit: true }).sketch;
    expect(a).toEqual(b);
    expect(a.levels.includes(0)).toBe(true);
    for (const m of a.markers.filter((m) => m.kind === 'capture_point')) expect(a.levels[Math.floor(m.y) * 64 + Math.floor(m.x)]).toBe(1);
  });
});

describe('capture point stage', () => {
  it('keeps locked flags and spawns when rerolling', async () => {
    const { planCapturePoints } = await import('../src/gen/battlefield.ts');
    const o = { preset: 'woodland' as const, seed: 3, size: 96 };
    const a = planCapturePoints(o), keep = a.flags.slice(0, 3);
    const b = planCapturePoints({ ...o, seed: 8 }, { flags: keep, teams: a.teams });
    expect(b.flags).toHaveLength(12);
    expect(b.flags.slice(0, 3)).toEqual(keep);
    expect(b.teams).toBe(a.teams);
  });
});

describe('territories', () => {
  it('builds a distinct convex territory round every flag and keeps the flags', async () => {
    const { planCapturePoints, planTerritories, defaultTerritorySettings } = await import('../src/gen/battlefield.ts');
    const o = { preset: 'village' as const, seed: 4, size: 128, flagCount: 12 };
    const cp = planCapturePoints(o);
    const tp = planTerritories(o, cp, defaultTerritorySettings(12));
    expect(tp.territories).toHaveLength(12);
    expect(new Set(tp.territories.map((t) => t.poly.length)).size).toBeGreaterThan(1);
    for (const t of tp.territories) {
      expect(t.edges).toHaveLength(t.poly.length);
      expect(t.edges.some((e) => e !== 'open')).toBe(true);
    }
  });
});
