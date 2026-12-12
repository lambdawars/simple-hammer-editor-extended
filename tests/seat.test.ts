import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { basePoints, nudge, rotationOf, seat, seatFault, seatKind, tiltTo } from '../src/gen/seat.ts';

/** A crate 32 wide and 32 tall with its origin at the middle of its base. */
const crate: Vector3[] = [];
for (const x of [-16, 16]) for (const y of [-16, 16]) for (const z of [0, 32]) crate.push(new Vector3(x, y, z));
const level = { pitch: 0, yaw: 0, roll: 0 };
const flat = () => 0;
/** Ground rising a quarter of a unit for each unit of x. */
const slope = (x: number) => x * 0.25;

describe('seating props', () => {
  it('knows what stands upright', () => {
    expect(seatKind('props_foliage/tree_stump01')).toBe('upright');
    expect(seatKind('props_junk/wood_crate001a')).toBe('tilt');
  });
  it('takes the base from the lowest points', () => {
    const b = basePoints(crate, level);
    expect(b.points).toHaveLength(4);
    expect(b.height).toBe(32);
  });
  it('drops a floating prop onto flat ground', () => {
    const at = new Vector3(0, 0, 20);
    expect(seatFault(crate, at, level, flat)).toEqual({ kind: 'floating', by: 20 });
    expect(seat(crate, at, level, 'tilt', flat)!.z).toBeCloseTo(0);
  });
  it('sinks an upright prop until its downhill edge is in the ground', () => {
    const at = new Vector3(0, 0, 0);
    expect(seatFault(crate, at, level, slope)?.kind).toBe('floating');
    const s = seat(crate, at, level, 'upright', slope)!;
    expect(s.z).toBeCloseTo(-4);
    expect(seatFault(crate, new Vector3(0, 0, s.z), level, slope)).toBeNull();
  });
  it('lays a crate along the slope', () => {
    const s = seat(crate, new Vector3(0, 0, 10), level, 'tilt', slope)!;
    const up = new Vector3(0, 0, 1).applyMatrix4(rotationOf({ pitch: s.pitch, yaw: 0, roll: s.roll }));
    expect(up.x).toBeCloseTo(-0.2425, 3);
    expect(seatFault(crate, new Vector3(0, 0, s.z), { pitch: s.pitch, yaw: 0, roll: s.roll }, slope)).toBeNull();
  });
  it('tilts the same way whatever the yaw', () => {
    const up = new Vector3(-0.2, 0.3, 1).normalize();
    for (const yaw of [0, 90, 215]) {
      const t = tiltTo(up, yaw);
      expect(new Vector3(0, 0, 1).applyMatrix4(rotationOf({ ...t, yaw })).distanceTo(up)).toBeLessThan(1e-6);
    }
  });
  it('keeps a leaning prop leaning', () => {
    const lean = { pitch: 20, yaw: 0, roll: 0 };
    expect(seat(crate, new Vector3(0, 0, 30), lean, 'tilt', flat)!.pitch).toBe(20);
  });
  it('finds a prop sunk far in', () => {
    expect(seatFault(crate, new Vector3(0, 0, -24), level, flat)).toEqual({ kind: 'buried', by: 24 });
  });
  it('nudges within the amounts', () => {
    let i = 0;
    const rng = () => ((i = (i * 37 + 11) % 101) / 101);
    for (let k = 0; k < 50; k++) {
      const n = nudge({ turn: 20, move: 12, tilt: 3, sink: 2, skin: false }, rng);
      expect(Math.hypot(n.dx, n.dy)).toBeLessThanOrEqual(12);
      expect(Math.abs(n.dyaw)).toBeLessThanOrEqual(20);
      expect(Math.abs(n.dpitch)).toBeLessThanOrEqual(3);
      expect(n.sink).toBeGreaterThanOrEqual(0);
      expect(n.sink).toBeLessThanOrEqual(2);
    }
  });
});
