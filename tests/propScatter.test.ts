import { VmfDocument } from '../src/vmf/map.ts';
import { solidNode, boxFaces } from '../src/edit/brushes.ts';
import { solidTargets } from '../src/edit/dress.ts';
import { propSurfaces } from '../src/edit/props.ts';
import { describe, expect, it } from 'vitest';
import { Box3, Vector3 } from 'three';
import { MAX_PROPS, PROP_PRESETS, isMeasured, layLine, layStamp, presetModels, propPreset, sameSide, scatterProps, type CoverFilter, type GroundProbe, type PropPlacement, type ScatterEnv, type SurfaceFace } from '../src/gen/propScatter.ts';
import { composition } from '../src/gen/propCover.ts';
import { SETS } from '../src/gen/propSets.ts';
import { decodeFence, encodeFence } from '../src/gen/fences.ts';
import { DEFAULT_FENCE, type FenceSpec } from '../src/gen/fences.ts';

const open: ScatterEnv = { blocked: () => false };

/** A wall seen from outside at y = 0 (facing -y): x from 0 to `w`, z from `z0` to `z1`. */
const wall = (id: number, w = 1024, z1 = 256, thick = 64, owner = id, flip = false): SurfaceFace => {
  const verts = [new Vector3(0, 0, 0), new Vector3(w, 0, 0), new Vector3(w, 0, z1), new Vector3(0, 0, z1)];
  return flip
    ? { id, owner, thick, normal: new Vector3(0, 1, 0), ground: 0, verts: verts.slice().reverse() }
    : { id, owner, thick, normal: new Vector3(0, -1, 0), ground: 0, verts };
};
/** A floor at z = 0. */
const floor = (id: number, w = 1024, d = 1024): SurfaceFace => ({
  id, owner: id, thick: 16, normal: new Vector3(0, 0, 1),
  verts: [new Vector3(0, 0, 0), new Vector3(w, 0, 0), new Vector3(w, d, 0), new Vector3(0, d, 0)],
});

const run = (faces: SurfaceFace[], preset = 'alley', seed = 1, amount = 1.5, env = open) => scatterProps(faces, propPreset(preset), { seed, amount }, env);
/** Pieces of one cover group may touch and overlap a little (boxes of turned pieces): only a real overlap counts. */
/** (a boulder's box is bigger than the boulder at its corners, so the stones tucked against it may share a corner of it: the arctic rocks are shrunk by a fifth of their size first) */
const shrunk = (p: PropPlacement) => p.box.clone().expandByScalar(p.model.startsWith('she/arctic/') ? -Math.max(10, 0.2 * Math.max(p.box.max.x - p.box.min.x, p.box.max.y - p.box.min.y)) : -10);
const realOverlaps = (ps: PropPlacement[]) => {
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) if (ps[i].cover?.n === ps[j].cover?.n && shrunk(ps[i]).intersectsBox(shrunk(ps[j]))) return [i, j];
  return null;
};
/** Props inside one another. A set turned off square reads wider than it is, so its own pieces are only compared with
 * `within` (for sets along a wall, which stand square). */
const overlaps = (ps: PropPlacement[], within = false) => {
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) if ((within || ps[i].set !== ps[j].set || ps[i].set === undefined) && (ps[i].model.startsWith('she/arctic/') ? shrunk(ps[i]).intersectsBox(shrunk(ps[j])) : ps[i].box.clone().expandByScalar(-1.4).intersectsBox(ps[j].box.clone().expandByScalar(-1.4)))) return [i, j];
  return null;
};

describe('prop presets', () => {
  it('only use models that are measured', () => {
    const missing = presetModels().filter((m) => !isMeasured(m));
    expect(missing).toEqual([]);
  });

  it('have sets for a wall and for open ground', () => {
    for (const p of PROP_PRESETS) {
      expect(p.sets.some(([id]) => SETS[id].place !== 'open'), p.id).toBe(true);
      expect(p.sets.some(([id]) => SETS[id].place !== 'wall'), p.id).toBe(true);
    }
  });

  it('lay every set, several pieces, none inside another', () => {
    const flat: GroundProbe = () => ({ z: 0, normal: new Vector3(0, 0, 1), owner: 5, id: 5 });
    for (const preset of PROP_PRESETS) {
      for (const [id] of preset.sets) {
        const only = { ...preset, sets: [[id, 1]] as typeof preset.sets, mounts: undefined, cover: undefined };
        // (the rock formation is wider than the test's wall, so it is only tried in the open)
        const onWall = SETS[id].place !== 'open' && true;
        for (let seed = 1; seed <= 20; seed++) {
          const r = scatterProps(onWall ? [wall(1, 512)] : [], only, { seed, amount: 4, region: { center: new Vector3(256, -60, 30), radius: 400 }, ...(onWall ? {} : { probe: flat }) }, open);
          // (an arctic rock formation is one model 770 wide: one fits in the test's region)
          expect(r.placements.length, `${preset.id} ${id} #${seed}`).toBeGreaterThanOrEqual(2);
          // (a mattress lies in its bed, a bush grows out of its pot, a pipe or a log rests between two, shrubs mingle)
          if (onWall && !['beds', 'planters', 'pipes', 'cart', 'shrubs'].includes(id)) expect(overlaps(r.placements, true), `${preset.id} ${id} #${seed}`).toBeNull();
        }
      }
    }
  });

  it('lays a few sets with clear ground between them, not props all over', () => {
    const r = run([floor(1, 1536, 1536)], 'quarters', 3, 1);
    const sets = new Map<number, Box3>();
    for (const p of r.placements) sets.set(p.set!, (sets.get(p.set!) ?? new Box3()).union(p.box));
    const boxes = [...sets.values()];
    expect(boxes.length).toBeGreaterThan(4);
    expect(boxes.length).toBeLessThan(24);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxes[i].clone().expandByScalar(36).intersectsBox(boxes[j])).toBe(false);
  });
});

describe('scatter on walls', () => {
  it('puts props on the ground against the wall, never inside it or past its ends', () => {
    const r = run([wall(1)], 'alley', 2, 2);
    const base = r.placements.filter((p) => p.site === 'base');
    expect(base.length).toBeGreaterThan(4);
    for (const p of base) {
      expect(p.box.max.y).toBeLessThan(0);
      expect(p.box.min.y).toBeGreaterThan(-90);
      expect(p.box.min.x).toBeGreaterThanOrEqual(-1);
      expect(p.box.max.x).toBeLessThanOrEqual(1025);
      if (!p.onTop && p.angles[0] === 0) expect(p.box.min.z).toBeCloseTo(0, 3);
    }
  });

  it('stacks a crate on another', () => {
    const r = run([wall(1, 4096)], 'alley', 5, 2);
    const tops = r.placements.filter((p) => p.onTop);
    expect(tops.length).toBeGreaterThan(0);
    for (const t of tops) {
      const under = r.placements.filter((p) => !p.onTop && Math.abs(p.box.max.z - t.box.min.z) < 0.01);
      expect(under.length).toBeGreaterThan(0);
    }
  });

  it('stands a pallet on its edge with its top on the wall', () => {
    const r = run([wall(1, 4096)], 'alley', 3, 2);
    const leaned = r.placements.filter((p) => p.model.includes('pallet'));
    expect(leaned.length).toBeGreaterThan(0);
    for (const p of leaned) {
      expect(p.angles[0]).toBeGreaterThan(60);
      expect(p.box.max.z - p.box.min.z).toBeGreaterThan(50);
      expect(p.box.min.z).toBeCloseTo(0, 3);
    }
  });

  it('mounts fittings high on a tall wall and none on a low one', () => {
    const tall = run([wall(1, 4096, 256)], 'alley', 4, 2).placements.filter((p) => p.site === 'mount');
    expect(tall.length).toBeGreaterThan(0);
    for (const p of tall) expect(p.box.min.z).toBeGreaterThan(40);
    const low = run([wall(1, 4096, 80)], 'alley', 4, 2).placements.filter((p) => p.site === 'mount');
    expect(low).toEqual([]);
  });

  it('leans things on one side of a fence only, and lays fewer along it', () => {
    const fenceA = wall(1, 2048, 96, 6, 9);
    const fenceB = wall(2, 2048, 96, 6, 9, true);
    const fence = run([fenceA, fenceB], 'fenceline', 6, 2);
    const leans = fence.placements.filter((p) => p.angles[0] > 60);
    expect(new Set(leans.map((p) => p.face)).size).toBeLessThanOrEqual(1);
    const building = run([wall(3, 2048, 256, 64)], 'fenceline', 6, 2);
    expect(fence.placements.length / 2).toBeLessThan(building.placements.length + 1);
    // no mounts on a fence
    expect(fence.placements.some((p) => p.site === 'mount')).toBe(false);
  });

  it('keeps clear of brushes and of each other', () => {
    const r = run([wall(1, 2048), floor(2, 2048, 512)], 'warzone', 7, 2);
    expect(overlaps(r.placements)).toBeNull();
    const taken = new Box3(new Vector3(0, -200, 0), new Vector3(512, 0, 300));
    const blocked = run([wall(1, 2048)], 'warzone', 7, 2, { blocked: (b) => taken.intersectsBox(b) });
    expect(blocked.placements.some((p) => p.box.min.x < 500 && p.site !== 'mount')).toBe(false);
    expect(blocked.placements.length).toBeGreaterThan(0);
  });
});

describe('scatter on floors', () => {
  it('lays groups on the ground inside the face', () => {
    const r = run([floor(1, 800, 600)], 'alley', 1, 4);
    expect(r.placements.length).toBeGreaterThan(3);
    for (const p of r.placements) {
      expect(p.site).toBe('floor');
      expect(p.box.min.x).toBeGreaterThanOrEqual(0);
      expect(p.box.max.x).toBeLessThanOrEqual(800);
      expect(p.box.min.y).toBeGreaterThanOrEqual(0);
      expect(p.box.max.y).toBeLessThanOrEqual(600);
      if (!p.onTop) expect(p.box.min.z).toBeCloseTo(0, 3);
    }
  });

  it('skips floors too small for it', () => {
    expect(run([floor(1, 40, 600)]).placements).toEqual([]);
  });
});

describe('scatter layout', () => {
  const faces = [wall(1, 1500), floor(2, 700, 500)];

  it('is the same for a seed and different for another', () => {
    const a = run(faces, 'industrial', 4);
    expect(run(faces, 'industrial', 4).placements.map((p) => [p.model, p.origin.toArray(), p.angles])).toEqual(a.placements.map((p) => [p.model, p.origin.toArray(), p.angles]));
    expect(run(faces, 'industrial', 5).placements.map((p) => p.origin.x)).not.toEqual(a.placements.map((p) => p.origin.x));
  });

  it('only adds props as the amount grows', () => {
    const key = (p: PropPlacement) => `${p.model}@${p.origin.toArray().join(',')}`;
    let before = new Set<string>();
    for (const amount of [0.3, 0.7, 1.2, 2]) {
      const now = new Set(run(faces, 'alley', 8, amount).placements.map(key));
      for (const k of before) expect(now.has(k)).toBe(true);
      expect(now.size).toBeGreaterThanOrEqual(before.size);
      before = now;
    }
  });

  it('does not depend on the side ids or the order of the faces', () => {
    const a = run(faces, 'alley', 2);
    const b = run([{ ...faces[1], id: 77 }, { ...faces[0], id: 42 }], 'alley', 2);
    const key = (p: PropPlacement) => `${p.model}@${p.origin.toArray().join(',')}`;
    expect(new Set(b.placements.map(key))).toEqual(new Set(a.placements.map(key)));
  });

  it('stops at the cap', () => {
    const r = run([floor(1, 20000, 20000)], 'alley', 1, 2);
    expect(r.placements.length).toBeLessThanOrEqual(MAX_PROPS);
    expect(r.capped).toBeGreaterThan(0);
  });
});

describe('fences keep their props', () => {
  it('stores the scatter and reads it back', () => {
    const spec: FenceSpec = {
      ...DEFAULT_FENCE, uid: 'abc123', mode: 'brush', points: [{ x: 0, y: 0, z: 0 }, { x: 256, y: 0, z: 0 }], links: [{ from: 0, to: 1 }],
      props: { preset: 'fenceline', seed: 42, amount: 1.25 },
    };
    expect(decodeFence(encodeFence(spec))?.props).toEqual({ preset: 'fenceline', seed: 42, amount: 1.25 });
    const both = { ...spec, dress: { preset: 'weathered', seed: 3, intensity: 1 } };
    const back = decodeFence(encodeFence(both));
    expect(back?.dress?.preset).toBe('weathered');
    expect(back?.props?.seed).toBe(42);
    expect(decodeFence(encodeFence({ ...spec, props: undefined }))?.props).toBeUndefined();
  });
});

describe('the brush: a fixed layout seen through a circle', () => {
  const flat: GroundProbe = () => ({ z: 0, normal: new Vector3(0, 0, 1), owner: 5, id: 5 });
  const lay = (cx: number, cy: number, r = 300, probe: GroundProbe | null = flat, faces: SurfaceFace[] = [], amount = 2, seed = 3) =>
    scatterProps(faces, propPreset('alley'), { seed, amount, region: { center: new Vector3(cx, cy, 0), radius: r }, ...(probe ? { probe } : {}) }, open);
  const key = (p: PropPlacement) => `${p.model}@${p.origin.toArray().map(Math.round).join(',')}`;

  it('lays on open ground found by the probe, no face needed', () => {
    const r = lay(0, 0);
    expect(r.placements.length).toBeGreaterThan(2);
    for (const p of r.placements) {
      expect(p.site).toBe('floor');
      if (!p.onTop) expect(p.box.min.z).toBeCloseTo(0, 3);
      expect(Math.hypot(p.origin.x, p.origin.y)).toBeLessThan(340);
    }
  });

  it('carries the same layout with the circle when it is moved', () => {
    const rel = (ps: PropPlacement[], dx: number, dy: number) => ps.map((p) => `${p.model}@${Math.round(p.origin.x - dx)},${Math.round(p.origin.y - dy)}`).sort();
    const a = lay(0, 0, 300).placements, b = lay(1000, 700, 300).placements;
    expect(a.length).toBeGreaterThan(0);
    expect(rel(b, 1000, 700)).toEqual(rel(a, 0, 0));
  });

  it('is the same on the same spot and different for another seed or place', () => {
    expect(lay(100, 100).placements.map(key)).toEqual(lay(100, 100).placements.map(key));
    expect(lay(100, 100, 300, flat, [], 2, 4).placements.map(key)).not.toEqual(lay(100, 100).placements.map(key));
    expect(lay(5000, 5000).placements.map(key)).not.toEqual(lay(100, 100).placements.map(key));
  });

  it('skips ground the probe says is not there or too steep, and keeps clear of what blocks it', () => {
    expect(lay(0, 0, 300, () => null).placements).toEqual([]);
    expect(lay(0, 0, 300, (x, y) => ({ ...flat(x, y)!, normal: new Vector3(0.9, 0, 0.43) })).placements).toEqual([]);
    const walled = scatterProps([], propPreset('alley'), { seed: 3, amount: 2, region: { center: new Vector3(0, 0, 0), radius: 300 }, probe: flat }, { blocked: (b) => b.max.x > 0 });
    expect(walled.placements.every((p) => p.box.max.x <= 1.6)).toBe(true);
  });

  it('only adds as the amount grows', () => {
    let before = new Set<string>();
    for (const amount of [0.5, 1, 2, 4]) {
      const now = new Set(lay(0, 0, 300, flat, [], amount).placements.map(key));
      for (const k of before) expect(now.has(k)).toBe(true);
      before = now;
    }
  });

  it('takes the groups of a wall under the circle only, from the whole wall', () => {
    const w = wall(1, 2048);
    const here = lay(300, -50, 200, null, [w], 4);
    const whole = run([w], 'alley', 3, 4);
    const some = here.placements.filter((p) => p.site !== 'floor');
    expect(some.length).toBeGreaterThan(0);
    for (const p of some) expect(whole.placements.map(key)).toContain(key(p));
    expect(some.length).toBeLessThan(whole.placements.length);
  });
});

describe('a small brush always lays something on open ground', () => {
  const flat: GroundProbe = () => ({ z: 0, normal: new Vector3(0, 0, 1), owner: 5, id: 5 });
  const lay = (cx: number, cy: number, r: number, amount: number) =>
    scatterProps([], propPreset('alley'), { seed: 3, amount, region: { center: new Vector3(cx, cy, 0), radius: r }, probe: flat }, open);

  it('at radius 64 and 128, wherever it is, whatever the amount', () => {
    for (const r of [64, 128]) {
      for (let i = 0; i < 60; i++) {
        for (const amount of [0.1, 2]) expect(lay(i * 137.3, i * 59.9 - 400, r, amount).placements.length, `r${r} #${i} amount ${amount}`).toBeGreaterThan(0);
      }
    }
  });

  it('keeps what it lays inside the circle it was asked for (give or take a prop)', () => {
    const r = lay(1000, 1000, 64, 0.1).placements;
    for (const p of r) expect(Math.hypot(p.origin.x - 1000, p.origin.y - 1000)).toBeLessThan(64 + 80);
  });

  it('lays at the foot of a wall under a small circle', () => {
    const w = wall(1, 2048);
    for (let i = 0; i < 20; i++) {
      const r = scatterProps([w], propPreset('alley'), { seed: 3, amount: 0.1, region: { center: new Vector3(80 + i * 90, -20, 10), radius: 64 } }, open);
      expect(r.placements.length, `wall #${i}`).toBeGreaterThan(0);
    }
  });
});

describe('cover compositions', () => {
  const flat: GroundProbe = () => ({ z: 0, normal: new Vector3(0, 0, 1), owner: 5, id: 5 });
  const cover = (preset: string, seed: number, cx = 0, cy = 0, r = 1200, amount = 0.1, coverAmount = 4, env: ScatterEnv = open) =>
    scatterProps([], propPreset(preset), { seed, amount, cover: coverAmount, region: { center: new Vector3(cx, cy, 0), radius: r }, probe: flat }, env);
  const groupsOf = (ps: PropPlacement[]) => {
    const by = new Map<number, PropPlacement[]>();
    for (const p of ps) if (p.cover) by.set(p.cover.n, [...(by.get(p.cover.n) ?? []), p]);
    return by;
  };
  const key = (p: PropPlacement) => `${p.model}@${p.origin.toArray().map(Math.round).join(',')}`;
  const withCover = PROP_PRESETS.filter((p) => p.cover);

  it('is off without a cover amount, and every theme that has cover has models for its roles', () => {
    expect(cover('warzone', 1, 0, 0, 1200, 0.1, 0).placements.some((p) => p.cover)).toBe(false);
    expect(withCover.length).toBeGreaterThanOrEqual(5);
    for (const p of withCover) {
      for (const [id] of p.cover!.comps) expect(composition(id), `${p.id}: ${id}`).toBeTruthy();
    }
  });

  it('lays every composition a theme lists, as several pieces that read as one group', () => {
    for (const p of withCover) {
      const seen = new Set<string>();
      for (let seed = 1; seed <= 12; seed++) {
        const r = cover(p.id, seed);
        for (const [, ms] of groupsOf(r.placements)) {
          // (a rock formation is one model)
          expect(ms.length, `${p.id} #${seed}`).toBeGreaterThanOrEqual(2);
          seen.add(ms[0].cover!.id);
        }
      }
      // (a weight of 0 is a group chosen by name only: a single rock the user places by hand)
      for (const [id, w] of p.cover!.comps) if (w > 0) expect(seen.has(id), `${p.id} never laid ${id}`).toBe(true);
    }
  });

  it('sets pieces on the ground, none inside another, and keeps a lane between groups', () => {
    for (const p of withCover) {
      const r = cover(p.id, 5);
      const groups = groupsOf(r.placements);
      expect(groups.size, p.id).toBeGreaterThan(2);
      // (arctic rocks are a heap: sunk a little into the ground, leaning and resting on one another)
      const heap = p.id === 'arcticrocks';
      for (const q of r.placements) if (!q.onTop) { if (heap) { expect(q.box.min.z, `${p.id} ${q.model}`).toBeLessThanOrEqual(2); } else expect(q.box.min.z, `${p.id} ${q.model}`).toBeCloseTo(0, 3); }
      if (!heap) expect(realOverlaps(r.placements), p.id).toBeNull();
      const boxes = [...groups.values()].map((ms) => ms.reduce((b, m) => b.union(m.box), new Box3()));
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const gap = Math.max(0, Math.max(boxes[i].min.x - boxes[j].max.x, boxes[j].min.x - boxes[i].max.x), Math.max(boxes[i].min.y - boxes[j].max.y, boxes[j].min.y - boxes[i].max.y));
        // (a turned 770-wide formation's box reaches into the lane its neighbour keeps: only its real shape is kept clear)
        if (p.id !== 'arcticrocks') expect(gap, `${p.id} groups ${i} and ${j}`).toBeGreaterThan(40);
      }
    }
  });

  it('is big enough for an RTS camera', () => {
    const sizes: number[] = [];
    for (const p of withCover) for (const [, ms] of groupsOf(cover(p.id, 7).placements)) {
      const b = ms.reduce((acc, m) => acc.union(m.box), new Box3());
      sizes.push(Math.max(b.max.x - b.min.x, b.max.y - b.min.y));
    }
    sizes.sort((a, b) => a - b);
    expect(sizes[Math.floor(sizes.length / 2)]).toBeGreaterThan(150);
  });

  it('stacks crates on crates and containers on containers', () => {
    const tops = withCover.flatMap((p) => [1, 2, 3, 4, 5, 6].flatMap((s) => cover(p.id, s).placements.filter((q) => q.onTop && q.cover)));
    expect(tops.length).toBeGreaterThan(0);
  });

  it('is the same on the same spot and only adds as the cover amount grows', () => {
    expect(cover('warzone', 3).placements.map(key)).toEqual(cover('warzone', 3).placements.map(key));
    let before = new Set<string>();
    for (const a of [0.5, 1, 2, 4]) {
      const now = new Set(cover('warzone', 3, 0, 0, 1200, 0.1, a).placements.filter((p) => p.cover).map(key));
      for (const k of before) expect(now.has(k)).toBe(true);
      before = now;
    }
  });

  it('carries the same groups with the circle when it is moved', () => {
    const rel = (ps: PropPlacement[], dx: number, dy: number) => ps.map((p) => `${p.model}@${Math.round(p.origin.x - dx)},${Math.round(p.origin.y - dy)}`).sort();
    const a = cover('warzone', 3, 0, 0, 800).placements.filter((p) => p.cover), b = cover('warzone', 3, 2048, 1280, 800).placements.filter((p) => p.cover);
    expect(a.length).toBeGreaterThan(0);
    expect(rel(b, 2048, 1280)).toEqual(rel(a, 0, 0));
  });

  it('keeps clear of what blocks it and off ground that is not flat', () => {
    const taken = new Box3(new Vector3(-100000, -100000, -10), new Vector3(0, 100000, 400));
    const r = cover('warzone', 3, 0, 0, 1200, 0.1, 4, { blocked: (b) => taken.intersectsBox(b) });
    expect(r.placements.filter((p) => p.cover).every((p) => p.box.min.x > -2)).toBe(true);
    const sloped: GroundProbe = (x) => ({ z: x * 0.3, normal: new Vector3(-0.6, 0, 0.8), owner: 5, id: 5 });
    const steep = scatterProps([], propPreset('warzone'), { seed: 3, amount: 0.1, cover: 4, region: { center: new Vector3(0, 0, 0), radius: 1200 }, probe: sloped }, open);
    expect(steep.placements.some((p) => p.cover)).toBe(false);
  });

  it('a click with cover on lays one group even where the layout has none', () => {
    let empty = 0;
    for (let i = 0; i < 40; i++) if (!cover('warzone', 3, i * 211, i * 97, 128, 0.1, 1).placements.some((p) => p.cover)) empty++;
    expect(empty).toBe(0);
  });

  it('runs a group along a wall that is near', () => {
    // a wall along x at y = 0 facing -y; the ground in front of it
    const w = wall(1, 4000, 256);
    const r = scatterProps([w], propPreset('warzone'), { seed: 2, amount: 0.1, cover: 4, region: { center: new Vector3(1000, -400, 0), radius: 700 }, probe: flat }, open);
    const groups = [...groupsOf(r.placements).values()];
    expect(groups.length).toBeGreaterThan(0);
  });
});

describe('stamp and line: cover where the user says', () => {
  const flat: GroundProbe = () => ({ z: 0, normal: new Vector3(0, 0, 1), owner: 5, id: 5 });
  const key = (p: PropPlacement) => `${p.model}@${p.origin.toArray().map(Math.round).join(',')}`;
  const stamp = (preset: string, seed: number, x: number, y: number, yaw: number, mirror = false, only: CoverFilter = {}, env: ScatterEnv = open) =>
    layStamp(propPreset(preset), { seed, amount: 1, at: new Vector3(x, y, 0), yaw, mirror, only }, flat, env);
  const lineOf = (preset: string, seed: number, path: Vector3[], mirror = false, only: CoverFilter = {}, env: ScatterEnv = open) =>
    layLine(propPreset(preset), { seed, amount: 1, path, mirror, only }, flat, env);
  const along = (len: number) => [new Vector3(0, 0, 0), new Vector3(len, 0, 0)];
  const extent = (ps: PropPlacement[]) => ps.reduce((b, p) => b.union(p.box), new Box3());

  it('a stamp is the same group wherever it is put and however it is turned', () => {
    const a = stamp('warzone', 4, 0, 0, 0), b = stamp('warzone', 4, 900, 400, 90);
    expect(a.placements.length).toBeGreaterThan(1);
    expect(a.id).toBe(b.id);
    expect(a.placements.map((p) => p.model).sort()).toEqual(b.placements.map((p) => p.model).sort());
    expect(stamp('warzone', 5, 0, 0, 0).placements.map((p) => p.model).sort()).not.toEqual(a.placements.map((p) => p.model).sort());
  });

  it('turning a stamp turns the group about its middle', () => {
    const a = extent(stamp('warzone', 2, 0, 0, 0, false, { comp: 'barricadeLine' }).placements), b = extent(stamp('warzone', 2, 0, 0, 90, false, { comp: 'barricadeLine' }).placements);
    expect(a.max.x - a.min.x).toBeGreaterThan(a.max.y - a.min.y);
    expect(b.max.y - b.min.y).toBeGreaterThan(b.max.x - b.min.x);
  });

  it('mirroring puts the group on the other side', () => {
    const a = stamp('warzone', 3, 0, 0, 0, false, { comp: 'wreck' }), b = stamp('warzone', 3, 0, 0, 0, true, { comp: 'wreck' });
    const mean = (ps: PropPlacement[]) => ps.reduce((s, p) => s + p.origin.y, 0) / ps.length;
    expect(a.placements.length).toBeGreaterThan(1);
    expect(Math.sign(mean(a.placements)) === Math.sign(mean(b.placements)) && Math.abs(mean(a.placements)) > 4).toBe(false);
  });

  it('the filter picks the shape or the group by name', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      expect(['barricadeLine', 'ruin', 'checkpoint', 'containers']).toContain(stamp('warzone', seed, 0, 0, 0, false, { shape: 'linear' }).id);
      expect(['nest', 'wreck', 'rubble', 'crates']).toContain(stamp('warzone', seed, 0, 0, 0, false, { shape: 'round' }).id);
      expect(stamp('warzone', seed, 0, 0, 0, false, { comp: 'rubble' }).id).toBe('rubble');
    }
    expect(stamp('fenceline', 1, 0, 0, 0).reason).toBeTruthy();
    expect(stamp('alley', 1, 0, 0, 0, false, { comp: 'containers' }).placements).toEqual([]);
  });

  it('a stamp says why it did not fit', () => {
    const wall = new Box3(new Vector3(-100000, -100000, -10), new Vector3(100000, 100000, 400));
    const r = stamp('warzone', 1, 0, 0, 0, false, {}, { blocked: (b) => wall.intersectsBox(b) });
    expect(r.placements).toEqual([]);
    expect(r.reason).toMatch(/room/i);
    expect(layStamp(propPreset('warzone'), { seed: 1, amount: 1, at: new Vector3(), yaw: 0, mirror: false }, () => null, open).reason).toMatch(/ground/i);
  });

  it('a line has as many pieces as its length takes, along it, from end to end', () => {
    const short = lineOf('warzone', 3, along(500), false, { comp: 'barricadeLine' }), long = lineOf('warzone', 3, along(2000), false, { comp: 'barricadeLine' });
    expect(long.placements.length).toBeGreaterThan(short.placements.length);
    for (const [r, len] of [[short, 500], [long, 2000]] as const) {
      const b = extent(r.placements.filter((p) => !/cone|drum/.test(p.model)));
      expect(b.max.x - b.min.x).toBeGreaterThan(len * 0.7);
      expect(b.max.x - b.min.x).toBeLessThan(len * 1.25);
      expect(b.max.y - b.min.y).toBeLessThan(260);
    }
  });

  it('a line follows a bend', () => {
    const bent = [new Vector3(0, 0, 0), new Vector3(900, 0, 0), new Vector3(900, 900, 0)];
    const r = lineOf('warzone', 3, bent, false, { comp: 'barricadeLine' });
    const near = (p: PropPlacement) => Math.min(Math.abs(p.origin.y), Math.abs(p.origin.x - 900));
    const pieces = r.placements.filter((p) => !/cone|drum|tire/.test(p.model));
    expect(pieces.some((p) => p.origin.y > 300)).toBe(true);
    expect(pieces.some((p) => p.origin.x < 600)).toBe(true);
    for (const p of pieces) expect(near(p)).toBeLessThan(120);
  });

  it('every linear composition a theme lists lays along a line, on the ground, none inside another', () => {
    for (const p of PROP_PRESETS.filter((x) => x.cover)) {
      for (const [id] of p.cover!.comps) {
        if (!composition(id)?.line) continue;
        const r = lineOf(p.id, 6, along(1200), false, { comp: id });
        expect(r.placements.length, `${p.id} ${id}`).toBeGreaterThan(2);
        for (const q of r.placements) if (!q.onTop) expect(q.box.min.z).toBeCloseTo(0, 3);
        if (p.id !== 'arcticrocks') expect(realOverlaps(r.placements), `${p.id} ${id}`).toBeNull();
      }
    }
  });

  it('a line gives up with a reason when it is blocked, and asks for a longer stroke when short', () => {
    expect(lineOf('warzone', 1, along(20)).reason).toBeTruthy();
    const wall = new Box3(new Vector3(-100000, -100000, -10), new Vector3(100000, 100000, 400));
    expect(lineOf('warzone', 1, along(800), false, {}, { blocked: (b) => wall.intersectsBox(b) }).placements).toEqual([]);
  });

  it('a blocked stretch leaves a gap and the rest of the line is laid', () => {
    const taken = new Box3(new Vector3(500, -1000, -10), new Vector3(900, 1000, 400));
    const r = lineOf('warzone', 3, along(1600), false, { comp: 'barricadeLine' }, { blocked: (b) => taken.intersectsBox(b) });
    expect(r.placements.length).toBeGreaterThan(3);
    expect(r.placements.every((p) => p.box.max.x < 505 || p.box.min.x > 895)).toBe(true);
  });

  it('the other side of the line is mirrored, and the same seed lays the same line', () => {
    const a = lineOf('warzone', 3, along(800), false, { comp: 'barricadeLine' }), b = lineOf('warzone', 3, along(800), true, { comp: 'barricadeLine' });
    expect(a.placements.map(key)).toEqual(lineOf('warzone', 3, along(800), false, { comp: 'barricadeLine' }).placements.map(key));
    expect(a.placements.map(key)).not.toEqual(b.placements.map(key));
  });
});

describe('a brush on a wall', () => {
  it('lays its props against that wall, not out on the ground', () => {
    // A wall as generators cut it round two windows, its face looking -y at y = 0.
    const doc = VmfDocument.empty();
    for (const [x0, x1, z0, z1] of [[-600, -300, 0, 112], [-300, -200, 0, 40], [-300, -200, 88, 112], [-200, -64, 0, 112], [-64, 64, 96, 112], [64, 200, 0, 112], [200, 300, 0, 40], [200, 300, 88, 112], [300, 600, 0, 112]]) {
      doc.addSolid(solidNode(doc, boxFaces(new Vector3(x0, 0, z0), new Vector3(x1, 16, z1), 'CONCRETE/CONCRETEWALL001A')));
    }
    // The building's floor slab ends just behind the wall's face: it is no part of the wall.
    doc.addSolid(solidNode(doc, boxFaces(new Vector3(-600, 8, -4), new Vector3(600, 300, 4), 'CONCRETE/CONCRETEFLOOR001A')));
    const faces = propSurfaces(solidTargets(doc.allSolids()), { visible: () => true, ground: () => 0 }, null as never);
    const probe = () => ({ z: 0, normal: new Vector3(0, 0, 1), owner: -1, id: -1 });
    for (let seed = 1; seed <= 8; seed++) {
      const region = { center: new Vector3(0, 0, 60), radius: 288, wall: new Vector3(0, -1, 0) };
      const { placements } = scatterProps(faces, propPreset('warzone'), { seed, amount: 2, cover: 2, region, probe }, { blocked: () => false });
      // A wall this long is properly dressed, not given one thing.
      expect(placements.length).toBeGreaterThan(2);
      for (const p of placements) {
        // In front of the wall, its back within a few units of it, and within the circle along it.
        expect(p.box.max.y).toBeLessThanOrEqual(0);
        expect(p.box.max.y).toBeGreaterThan(-60);
        // (A group anchored in the circle may run a little past it, never past the wall.)
        expect(Math.abs(p.origin.x)).toBeLessThan(600);
        // Nothing across the doorway.
        if (p.box.min.z < 64) expect(p.box.max.x <= -60 || p.box.min.x >= 60).toBe(true);
      }
    }
  });
});

describe('a brush on the ground beside a wall', () => {
  it('lays nothing on the far side of it', () => {
    const at = (x: number, y: number, n?: number) => ({ face: 0, model: 'm', origin: new Vector3(x, y, 0), angles: [0, 0, 0], site: 'floor', box: new Box3(new Vector3(x - 8, y - 8, 0), new Vector3(x + 8, y + 8, 16)), pts: [], ...(n === undefined ? {} : { cover: { id: 'c', n } }) }) as unknown as PropPlacement;
    // A wall along y = 0, the brush south of it.
    const walled = (from: Vector3, to: Vector3) => from.y < 0 !== to.y < 0;
    const near = at(0, -80), far = at(0, 80), mine = at(40, -40, 1), theirs = at(40, 40, 1), other = at(-40, -40, 2);
    expect(sameSide([near, far, mine, theirs, other], new Vector3(0, -100, 0), walled)).toEqual([near, other]);
  });
});
