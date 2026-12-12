import { describe, expect, it } from 'vitest';
import { Vector2 } from 'three';
import { wallRuns, wallsOf, fencesOf, wallSig, driveGaps, mixedStyle } from '../src/gen/lotWork.ts';
import type { Parcel } from '../src/gen/lotParcels.ts';

/** A lot 400 wide and 600 deep, its front along y = 0 and its back at y = 600, facing -y. */
const lot = { front: [new Vector2(0, 0), new Vector2(400, 0)], back: [new Vector2(0, 600), new Vector2(400, 600)], out: new Vector2(0, 1) } as unknown as Parcel;

describe('lot walls', () => {
  it('runs sides and back of one style as a single line', () => {
    const r = wallRuns(lot, { left: 'a', back: 'a', right: 'a' });
    expect(r).toHaveLength(1);
    expect(r[0].points).toHaveLength(4);
  });
  it('splits runs where the style changes, and gives the front its own line', () => {
    const r = wallRuns(lot, { left: 'a', back: 'b', right: 'a', front: 'c' });
    expect(r.map((x) => x.model)).toEqual(['a', 'b', 'a', 'c']);
  });
  it('leaves out a skipped side and breaks the run there', () => {
    const r = wallRuns(lot, { left: 'a', back: 'a', right: 'a' }, { left: true });
    expect(r).toHaveLength(1);
    expect(r[0].points).toHaveLength(3);
  });
  it('no walls, no lines; a lot without a back has none', () => {
    expect(wallRuns(lot, {})).toEqual([]);
    expect(wallRuns({ ...lot, back: undefined } as unknown as Parcel, { back: 'a' })).toEqual([]);
  });
  it('opens the front wall where a driveway crosses it', () => {
    // A drive patch whose outer edge lies on the lot's front, 100 to 300 along it; the drive itself is 144 wide.
    const gaps = driveGaps(lot, [[new Vector2(100, 0), new Vector2(300, 0), new Vector2(300, -80), new Vector2(100, -80)]], 144);
    expect(gaps).toEqual([[120, 280]]);
    const r = wallRuns(lot, { front: 'a' }, {}, gaps);
    expect(r.map((x) => x.points.map((q) => Math.round(q.x)))).toEqual([[0, 120], [280, 400]]);
    expect(wallSig(lot, gaps)).not.toBe(wallSig(lot));
  });
  it('mixed picks a wall style that stays with the lot', () => {
    expect(mixedStyle('0:L:1')).toBe(mixedStyle('0:L:1'));
    expect(mixedStyle('0:L:1')).toMatch(/^brush:wall/);
    expect(new Set(['0:L:0', '0:L:1', '0:R:0', '1:L:2', '2:R:3'].map(mixedStyle)).size).toBeGreaterThan(1);
  });
  it('reads older settings', () => {
    expect(wallsOf({ at: [0, 0], boundary: 'x', fence: 'u' })).toEqual({ left: 'x', right: 'x', back: 'x' });
    expect(fencesOf({ at: [0, 0], fence: 'u' })).toEqual(['u']);
    expect(wallSig(lot)).toBe(wallSig(lot));
  });
});
