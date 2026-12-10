import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { planeFromPoints } from '../src/geom/brush.ts';
import { hullVolume } from '../src/geom/hull.ts';
import { MIN_THICK, brushPiece, checkPiece, cutFace, pieceFaces, wallFrame, type Piece } from '../src/gen/brushCut.ts';
import { breakBrush } from '../src/gen/brushBreak.ts';

/** A box brush's sides as Hammer stores them (three points, clockwise from outside). */
function box(min: [number, number, number], max: [number, number, number]) {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const sides: [Vector3, Vector3, Vector3][] = [
    [V(x0, y1, z1), V(x1, y1, z1), V(x1, y0, z1)], // top
    [V(x0, y0, z0), V(x1, y0, z0), V(x1, y1, z0)], // bottom
    [V(x0, y0, z1), V(x0, y1, z1), V(x0, y1, z0)], // -x
    [V(x1, y1, z1), V(x1, y0, z1), V(x1, y0, z0)], // +x
    [V(x1, y0, z1), V(x0, y0, z1), V(x0, y0, z0)], // -y
    [V(x0, y1, z1), V(x1, y1, z1), V(x1, y1, z0)].reverse() as [Vector3, Vector3, Vector3], // +y
  ];
  // make every side face out of the box
  const c = V((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return sides.map((s) => {
    const p = planeFromPoints(s[0], s[1], s[2])!;
    return { plane: (p.normal.dot(s[0].clone().sub(c)) < 0 ? [s[0], s[2], s[1]] : s) as [Vector3, Vector3, Vector3] };
  });
}
const volume = (p: Piece) => hullVolume(pieceFaces(p).map((f) => ({ normal: f.face.plane.normal, verts: f.verts })));
/** A wall 768 long along x, 24 thick, from 16 under the ground to 144 over it. */
const wall = () => brushPiece(box([0, -12, -16], [768, 12, 144]));
const total = 768 * 24 * 160;

describe('the cutting core', () => {
  it('reads a box and its wall frame', () => {
    const p = wall();
    expect(checkPiece(p)?.length).toBe(6);
    expect(volume(p)).toBeCloseTo(total, 0);
    const f = wallFrame(p)!;
    expect(Math.abs(f.along.x)).toBeCloseTo(1);
    expect([f.u1 - f.u0, f.t1 - f.t0, f.z0, f.z1].map(Math.round)).toEqual([768, 24, -16, 144]);
  });

  it('new planes go through whole-unit points and face the way asked', () => {
    const f = cutFace(new Vector3(0.4, 1.6, 2.2), new Vector3(10.2, 1.1, 2.9), new Vector3(0.3, 9.7, 2.1), new Vector3(0, 0, -1), 'open')!;
    for (const v of [f.a, f.b, f.c]) for (const x of v.toArray()) expect(Number.isInteger(x)).toBe(true);
    expect(f.plane.normal.z).toBeLessThan(0);
    expect(planeFromPoints(f.a, f.b, f.c)!.normal.dot(f.plane.normal)).toBeCloseTo(1);
  });

  it('refuses slivers and empty pieces', () => {
    const p = wall();
    const thin = cutFace(new Vector3(0, 11, -16), new Vector3(1, 11, -16), new Vector3(0, 11, 0), new Vector3(0, -1, 0), 'open')!;
    expect(checkPiece([...p, thin])).toBeNull(); // 1 unit thick
    expect(MIN_THICK).toBeGreaterThanOrEqual(2);
  });
});

describe('breaking a wall', () => {
  const every = (r: ReturnType<typeof breakBrush>) => [...r.pieces, ...r.rubble];
  const safe = (p: Piece) => {
    expect(checkPiece(p)).not.toBeNull();
    for (const face of p) if (face.role !== 'orig') for (const v of [face.a, face.b, face.c]) for (const x of v.toArray()) expect(Number.isInteger(x)).toBe(true);
  };

  for (const preset of ['chipped', 'crumbled', 'breach'] as const) {
    it(`${preset}: every piece is a valid brush with exact planes, and the pieces never add up to more than the wall`, () => {
      let changed = 0;
      for (let seed = 1; seed <= 12; seed++) for (const amount of [0.5, 1, 2]) {
        const r = breakBrush(wall(), preset, { seed, amount }, 0);
        every(r).forEach(safe);
        const sum = r.pieces.reduce((s, p) => s + volume(p), 0);
        expect(sum).toBeLessThanOrEqual(total + 1);
        if (r.pieces.length > 1) changed++;
        // no two pieces overlap: their volumes add up to at most the wall, and each lies inside it
        for (const p of r.pieces) for (const face of pieceFaces(p)) for (const v of face.verts) {
          expect(v.x).toBeGreaterThan(-0.5); expect(v.x).toBeLessThan(768.5);
          expect(v.z).toBeLessThan(144.5);
        }
      }
      expect(changed).toBeGreaterThan(20);
    });
  }

  it('chipped edges take a little off, crumbling more, a breach a hole', () => {
    const lost = (preset: 'chipped' | 'crumbled' | 'breach') => {
      const r = breakBrush(wall(), preset, { seed: 3, amount: 1 }, 0);
      return 1 - r.pieces.reduce((s, p) => s + volume(p), 0) / total;
    };
    expect(lost('chipped')).toBeGreaterThan(0);
    expect(lost('chipped')).toBeLessThan(0.03);
    expect(lost('crumbled')).toBeGreaterThan(0.05);
    expect(lost('breach')).toBeGreaterThan(0.03);
  });

  it('a breach leaves rubble on the ground on both sides', () => {
    const r = breakBrush(wall(), 'breach', { seed: 5, amount: 1 }, 0);
    expect(r.rubble.length).toBeGreaterThan(2);
    const ys = r.rubble.map((p) => pieceFaces(p)[0].verts[0].y);
    expect(ys.some((y) => y > 12)).toBe(true);
    expect(ys.some((y) => y < -12)).toBe(true);
    for (const p of r.rubble) for (const f of pieceFaces(p)) for (const v of f.verts) expect(v.z).toBeGreaterThan(-4);
  });

  it('the same seed gives the same break', () => {
    const a = breakBrush(wall(), 'crumbled', { seed: 9, amount: 1.5 }, 0);
    const b = breakBrush(wall(), 'crumbled', { seed: 9, amount: 1.5 }, 0);
    expect(b.pieces.map((p) => p.map((f) => f.plane.dist))).toEqual(a.pieces.map((p) => p.map((f) => f.plane.dist)));
  });

  it('hidden seams are marked, broken faces show', () => {
    const r = breakBrush(wall(), 'breach', { seed: 2, amount: 1 }, 0);
    const roles = r.pieces.flatMap((p) => p.map((f) => f.role));
    expect(roles).toContain('open');
    expect(roles).toContain('inner');
  });

  it('a wall turned 30° breaks the same way, still with whole-unit planes', () => {
    const a = (30 * Math.PI) / 180;
    const rot = (v: Vector3) => new Vector3(v.x * Math.cos(a) - v.y * Math.sin(a), v.x * Math.sin(a) + v.y * Math.cos(a), v.z).round();
    const turned = box([0, -12, -16], [768, 12, 144]).map((s) => ({ plane: s.plane.map(rot) as [Vector3, Vector3, Vector3] }));
    const base = brushPiece(turned);
    expect(checkPiece(base)).not.toBeNull();
    for (const preset of ['chipped', 'crumbled', 'breach'] as const) {
      const r = breakBrush(base, preset, { seed: 4, amount: 1 }, 0);
      [...r.pieces, ...r.rubble].forEach(safe);
    }
  });
});

describe('breaking by material', () => {
  // the block wall's texture as a fence lays it: along x, 256 units a tile, top-aligned at 144
  const blocks = { u: { axis: new Vector3(1, 0, 0), shift: 0, scale: 0.25 }, v: { axis: new Vector3(0, 0, -1), shift: 576, scale: 0.25 }, w: 1024, h: 512, material: 'SHE/WALLS/CONCRETEBLOCKS01' };

  it('finds the courses and joints of the block wall on its face', async () => {
    const { masonryCourses } = await import('../src/gen/brushBreak.ts');
    const f = wallFrame(wall())!;
    const courses = masonryCourses(f, (await import('../src/gen/brushBreak.ts')).materialProfile(blocks.material), blocks);
    // mortar lines every 12.8 down from the top
    expect(courses[0].z1).toBeCloseTo(144, 3);
    expect(courses[0].z0).toBeCloseTo(131.2, 3);
    expect(courses[1].z0).toBeCloseTo(118.4, 3);
    // head joints every 32, every other course set over by 16
    const d0 = courses[0].joints.map((u) => ((u % 32) + 32) % 32), d1 = courses[1].joints.map((u) => ((u % 32) + 32) % 32);
    expect(new Set(d0.map((x) => Math.round(x))).size).toBe(1);
    expect(Math.abs(Math.round(d0[0]) - Math.round(d1[0]))).toBe(16);
  });

  it('knows how materials break, and offers presets that fit', async () => {
    const { materialProfile, presetsFor } = await import('../src/gen/brushBreak.ts');
    expect(materialProfile('SHE/WALLS/CONCRETEBLOCKS01').style).toBe('masonry');
    expect(materialProfile('brick/brickwall001a').style).toBe('masonry');
    expect(materialProfile('CONCRETE/CONCRETEWALL001A').style).toBe('concrete');
    expect(materialProfile('STONE/STONEWALL017A').style).toBe('stone');
    expect(materialProfile('WOOD/WOODWALL009A').style).toBe('wood');
    expect(materialProfile('PLASTER/PLASTERWALL003A').style).toBe('concrete');
    expect(presetsFor('masonry').map((p) => p.id)).toEqual(['stepped', 'fallen', 'missing', 'masonryBreach']);
    expect(presetsFor('wood').map((p) => p.id)).toEqual(['planks']);
    expect(presetsFor('concrete').map((p) => p.id)).toContain('spalled');
  });

  const safe = (p: Piece) => {
    expect(checkPiece(p)).not.toBeNull();
    for (const face of p) if (face.role !== 'orig') for (const v of [face.a, face.b, face.c]) for (const x of v.toArray()) expect(Number.isInteger(x)).toBe(true);
  };
  for (const preset of ['stepped', 'fallen', 'missing', 'masonryBreach', 'spalled', 'planks'] as const) {
    it(`${preset}: valid pieces with exact planes, never more than the wall`, () => {
      let changed = 0;
      for (let seed = 1; seed <= 12; seed++) for (const amount of [0.5, 1, 2]) {
        const r = breakBrush(wall(), preset, { seed, amount }, 0, blocks);
        [...r.pieces, ...r.rubble].forEach(safe);
        expect(r.pieces.reduce((s, p) => s + volume(p), 0)).toBeLessThanOrEqual(total + 1);
        if (r.pieces.length > 1) changed++;
      }
      expect(changed).toBeGreaterThan(18);
    });
  }

  it('a stepped collapse stops on mortar lines and on head joints', () => {
    const lines = Array.from({ length: 13 }, (_, k) => Math.round(144 - 12.8 * k));
    for (let seed = 1; seed <= 6; seed++) {
      const r = breakBrush(wall(), 'stepped', { seed, amount: 1.5 }, 0, blocks);
      for (const p of r.pieces) for (const face of p) {
        if (face.role !== 'open' || Math.abs(face.plane.normal.z) < 0.99) continue;
        expect(lines).toContain(Math.round(face.plane.dist * Math.sign(face.plane.normal.z)));
      }
      for (const p of r.pieces) for (const face of p) {
        if (face.role === 'orig' || Math.abs(face.plane.normal.x) < 0.99) continue;
        // a cut across the wall sits on a joint: a multiple of 16 here
        expect(Math.abs(face.plane.dist) % 16).toBe(0);
      }
    }
  });

  it('missing blocks take out whole blocks', () => {
    const r = breakBrush(wall(), 'missing', { seed: 4, amount: 1 }, 0, blocks);
    const gone = total - r.pieces.reduce((s, p) => s + volume(p), 0);
    // each block is 32 x ~12.8 courses, through (24) or half (12) deep
    const block = 32 * 12.8;
    expect(gone).toBeGreaterThan(block * 12 * 0.8);
    expect(gone / (block * 12)).toBeCloseTo(Math.round(gone / (block * 12)), 0);
  });
});
