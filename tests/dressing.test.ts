import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { DRESS_CUTS, DRESS_PRESETS, MIN_FLOOR, dressFaces, dressMaterials, dressPreset, faceKind, placedCuts, type DressFace, type DressPreset } from '../src/gen/dressing.ts';

/** A wall facing -y: x from 0 to `w`, z from `z0` to `z1`, at y = 0. */
const wall = (id: number, w = 1024, z0 = -16, z1 = 144, ground?: number): DressFace => ({
  id, normal: new Vector3(0, -1, 0), ground,
  verts: [new Vector3(0, 0, z0), new Vector3(w, 0, z0), new Vector3(w, 0, z1), new Vector3(0, 0, z1)],
});
/** A floor at z = 0, `w` by `d`. */
const floor = (id: number, w = 1024, d = 1024): DressFace => ({
  id, normal: new Vector3(0, 0, 1),
  verts: [new Vector3(0, 0, 0), new Vector3(w, 0, 0), new Vector3(w, d, 0), new Vector3(0, d, 0)],
});
const size = () => ({ width: 256, height: 256 });

describe('dressing surfaces', () => {
  it('is the same for a seed and different for another', () => {
    const faces = [wall(1), floor(2)];
    const a = dressFaces(faces, dressPreset('weathered'), { seed: 3, intensity: 1, size });
    expect(dressFaces(faces, dressPreset('weathered'), { seed: 3, intensity: 1, size })).toEqual(a);
    expect(dressFaces(faces, dressPreset('weathered'), { seed: 4, intensity: 1, size })).not.toEqual(a);
    expect(a.length).toBeGreaterThan(3);
  });

  it('runoff hangs from the top, grime sits on the ground line, art at eye level, all on the face', () => {
    const face = wall(7, 2048, -16, 144, 0);
    const all = [1, 2, 3, 4, 5].flatMap((seed) => [...dressFaces([face], dressPreset('weathered'), { seed, intensity: 1.5, size }), ...dressFaces([face], dressPreset('resistance'), { seed, intensity: 1.5, size })]);
    for (const p of all) {
      expect(p.center.y).toBeCloseTo(0);
      expect(p.center.x - p.w / 2).toBeGreaterThanOrEqual(-0.5);
      expect(p.center.x + p.w / 2).toBeLessThanOrEqual(2048.5);
    }
    const runoff = all.filter((p) => p.layer === 'runoff');
    expect(runoff.length).toBeGreaterThan(5);
    // runoff hangs from the top, unless its texture runs off its bottom (moss): then it stands on the ground
    for (const p of runoff) {
      if ((DRESS_CUTS[p.material] ?? '').includes('b')) expect(p.center.z - p.h / 2).toBeLessThan(1);
      else expect(p.center.z + p.h / 2).toBeGreaterThan(140);
    }
    const base = all.filter((p) => p.layer === 'base');
    expect(base.length).toBeGreaterThan(3);
    // on the ground (0), not the buried bottom of the face (-16)
    for (const p of base) expect(p.center.z - p.h / 2).toBeGreaterThan(-12);
    for (const p of base) expect(p.rotation).toBe(180);
    const art = all.filter((p) => p.layer === 'graffiti' || p.layer === 'posters');
    expect(art.length).toBeGreaterThan(2);
    for (const p of art) expect(p.center.z).toBeGreaterThanOrEqual(30);
  });

  it('keeps a group from overlapping on a face', () => {
    const out = dressFaces([wall(9, 4096)], dressPreset('resistance'), { seed: 11, intensity: 2, size });
    const art = out.filter((p) => ['graffiti', 'lambda', 'posters'].includes(p.layer));
    for (let i = 0; i < art.length; i++) for (let j = i + 1; j < art.length; j++) {
      const a = art[i], b = art[j];
      const overlap = Math.abs(a.center.x - b.center.x) < (a.w + b.w) / 2 && Math.abs(a.center.z - b.center.z) < (a.h + b.h) / 2;
      expect(overlap).toBe(false);
    }
  });

  it('floors get floor layers, walls wall layers; ceilings, slopes and wall tops nothing', () => {
    const f = dressFaces([floor(1, 2048, 2048)], dressPreset('abandoned'), { seed: 2, intensity: 1, size });
    expect(f.length).toBeGreaterThan(2);
    expect(f.every((p) => ['leaves', 'trash'].includes(p.layer))).toBe(true);
    expect(f.every((p) => p.center.z === 0)).toBe(true);
    const ceiling: DressFace = { ...floor(2), normal: new Vector3(0, 0, -1) };
    expect(dressFaces([ceiling], dressPreset('abandoned'), { seed: 2, intensity: 2, size })).toEqual([]);
    expect(faceKind(new Vector3(0, -0.6, 0.8).normalize())).toBe('floor');
    expect(faceKind(new Vector3(0, -0.8, 0.6).normalize())).toBe(null);
    // the top of a 24-thick wall
    expect(dressFaces([floor(3, 1024, 24)], dressPreset('street'), { seed: 2, intensity: 2, size })).toEqual([]);
    expect(MIN_FLOOR).toBeGreaterThan(24);
  });

  it('art on a low wall shrinks to fit inside it', () => {
    const low = wall(12, 4096, -16, 64, 0);
    const art = [1, 2, 3].flatMap((seed) => dressFaces([low], dressPreset('resistance'), { seed, intensity: 2, size })).filter((p) => ['graffiti', 'lambda', 'posters'].includes(p.layer));
    expect(art.length).toBeGreaterThan(3);
    for (const p of art) {
      expect(p.center.z - p.h / 2).toBeGreaterThanOrEqual(7.5);
      expect(p.center.z + p.h / 2).toBeLessThanOrEqual(56.5);
    }
  });

  it('more amount, more dressing', () => {
    const faces = Array.from({ length: 12 }, (_, i) => wall(i + 1));
    const count = (intensity: number) => dressFaces(faces, dressPreset('weathered'), { seed: 5, intensity, size }).length;
    expect(count(2)).toBeGreaterThan(count(1));
    expect(count(1)).toBeGreaterThan(count(0.25));
  });

  it('keeps the texture aspect unless a layer sets its height', () => {
    const tall = () => ({ width: 128, height: 512 });
    const out = dressFaces([wall(4, 2048, 0, 400)], dressPreset('combine'), { seed: 8, intensity: 2, size: tall });
    const posters = out.filter((p) => p.layer === 'propaganda');
    expect(posters.length).toBeGreaterThan(0);
    for (const p of posters) expect(p.h / p.w).toBeCloseTo(4, 0);
    for (const p of out.filter((x) => x.layer === 'base')) expect(p.h).toBeLessThanOrEqual(56);
  });

  it('every preset uses its own layers and only decals and overlays', () => {
    expect(DRESS_PRESETS.map((p) => p.id)).toEqual(['weathered', 'wartorn', 'combine', 'resistance', 'abandoned', 'street']);
    expect(dressMaterials().every((m) => /^(decals|overlays)\//.test(m))).toBe(true);
  });
});

describe('faces hidden against each other', () => {
  it('a wall segment end against the next is covered, the open end is not', async () => {
    const { coveredAmong } = await import('../src/edit/dress.ts');
    const quad = (x: number) => [new Vector3(x, -12, 0), new Vector3(x, 12, 0), new Vector3(x, 12, 144), new Vector3(x, -12, 144)];
    // segment A ends at x = 256 facing +x; segment B starts there facing -x; B's far end at 512 is open
    const a = { solid: {} as never, side: { id: 1 } as never, verts: quad(256), normal: new Vector3(1, 0, 0), overlay: true };
    const b = { solid: {} as never, side: { id: 2 } as never, verts: quad(256).reverse(), normal: new Vector3(-1, 0, 0), overlay: true };
    const c = { solid: {} as never, side: { id: 3 } as never, verts: quad(512), normal: new Vector3(1, 0, 0), overlay: true };
    const covered = coveredAmong([a, b, c]);
    expect(covered(a)).toBe(true);
    expect(covered(b)).toBe(true);
    expect(covered(c)).toBe(false);
  });
});

describe('a rebuilt wall keeps its dressing', () => {
  it('the layout follows where a face is, not its side id', () => {
    const a = dressFaces([wall(101)], dressPreset('weathered'), { seed: 6, intensity: 1 });
    const b = dressFaces([wall(202)], dressPreset('weathered'), { seed: 6, intensity: 1 });
    expect(b.map((p) => ({ ...p, face: 0 }))).toEqual(a.map((p) => ({ ...p, face: 0 })));
    const moved: DressFace = { ...wall(101), verts: wall(101).verts.map((v) => v.clone().add(new Vector3(0, 512, 0))) };
    expect(dressFaces([moved], dressPreset('weathered'), { seed: 6, intensity: 1 }).map((p) => p.material)).not.toEqual(a.map((p) => p.material));
  });
});

describe('textures cut off at their border', () => {
  const only = (material: string, extra: Partial<DressPreset['layers'][number]> = {}): DressPreset => ({
    id: 'test', label: 'Test', icon: '', hint: '', layers: [{ id: 'l', where: 'any', materials: [material], per: 3, width: [64, 96], group: 'g', ...extra }],
  });
  const many = (preset: DressPreset, face = wall(5, 2048, -16, 144, 0)) => [1, 2, 3, 4, 5, 6].flatMap((seed) => dressFaces([face], preset, { seed, intensity: 1 }));

  it('a cut side meets the end of the wall on that side (mirroring swaps the side)', () => {
    const out = many(only('decals/decalstain012a', { mirror: true, jitter: 30 }));
    expect(out.length).toBeGreaterThan(3);
    for (const p of out) {
      const right = placedCuts('r', 0, p.mirror) === 'r';
      if (right) expect(p.center.x + p.w / 2).toBeCloseTo(2048, 0);
      else expect(p.center.x - p.w / 2).toBeCloseTo(0, 0);
      // never turned off its edge
      expect(p.rotation).toBe(0);
    }
    expect(new Set(out.map((p) => p.mirror)).size).toBe(2);
  });

  it('a cut bottom stands on the ground line, a cut top hangs from the top, turned upside down they swap', () => {
    for (const p of many(only('decals/decalstain001a'))) expect(p.center.z - p.h / 2).toBeCloseTo(-1, 0);
    for (const p of many(only('decals/decalstain002a'))) expect(p.center.z + p.h / 2).toBeCloseTo(144, 0);
    for (const p of many(only('overlays/stain_01', { turn: 180, height: [28, 56], width: [200, 300] }))) {
      expect(p.center.z - p.h / 2).toBeCloseTo(-1, 0);
      expect(p.rotation).toBe(180);
    }
    expect(placedCuts('tl', 180, false)).toBe('br');
    expect(placedCuts('l', 0, true)).toBe('r');
  });

  it('a texture cut at top and bottom spans the face; floors never use cut textures; free layers ignore cuts', () => {
    for (const p of many(only('overlays/road_dirt_01a', { width: [64, 400] }))) {
      expect(p.center.z).toBeCloseTo(72, 0);
      expect(p.h).toBeCloseTo(144, 0);
    }
    expect(many(only('overlays/road_dirt_01a', { where: 'floor', spin: true }), floor(1, 2048, 2048))).toEqual([]);
    const posters = many(only('decals/combinepropaganda01c', { where: 'eye', free: true, width: [40, 64] }));
    expect(posters.length).toBeGreaterThan(3);
    expect(posters.every((p) => p.h < 100)).toBe(true);
  });

  it('every cut texture is used by a layer that can honour it', () => {
    for (const preset of DRESS_PRESETS) for (const layer of preset.layers) {
      if (layer.free) continue;
      for (const m of layer.materials) if (DRESS_CUTS[m]) expect(layer.where === 'floor' || !!layer.spin, `${preset.id}/${layer.id}: ${m}`).toBe(false);
    }
  });
});

describe('changing the amount', () => {
  it('more amount only adds: what was placed stays where it was', () => {
    const faces = [wall(1, 2048, -16, 144, 0), wall(2, 1024, -16, 144, 0), floor(3, 2048, 2048)];
    const key = (p: { material: string; center: Vector3; w: number }) => `${p.material}@${p.center.toArray().map(Math.round)}:${p.w}`;
    for (const preset of ['weathered', 'abandoned', 'resistance']) {
      let before = new Set<string>();
      for (const intensity of [0.5, 0.75, 1, 1.5, 2]) {
        const now = new Set(dressFaces(faces, dressPreset(preset), { seed: 3, intensity }).map(key));
        // nearly all of the smaller amount's placements are kept (a later one can still be crowded out by a new one)
        const kept = [...before].filter((k) => now.has(k)).length;
        if (before.size) expect(kept / before.size, `${preset} ${intensity}`).toBeGreaterThan(0.85);
        expect(now.size).toBeGreaterThanOrEqual(before.size);
        before = now;
      }
    }
  });
});
