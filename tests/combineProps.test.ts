import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { layLine, layStamp, scatterProps, propPreset, type GroundProbe, type PropPlacement } from '../src/gen/propScatter.ts';

const flat: GroundProbe = () => ({ z: 0, normal: new Vector3(0, 0, 1), owner: 5, id: 5 });
const open = { blocked: () => false };
const SLAB = /combine_barricade_(tall01a|med01a)/;
const ALLOWED = /combine_barricade_(tall01a|med01a)|combine_gate|combine_booth|combine_light|combine_apc_static$/;

const line = (seed: number, len: number, only = {}) => layLine(propPreset('combine'), { seed, amount: 1, path: [new Vector3(0, 0, 0), new Vector3(len, 0, 0)], mirror: false, only }, flat, open);
const centre = (p: PropPlacement) => new Vector3((p.box.min.x + p.box.max.x) / 2, (p.box.min.y + p.box.max.y) / 2, 0);

/** Where each model's wall (or front, for a booth) stands in its own frame, measured from the meshes (see PLATE_Y in propCover.ts). */
const PLATE: [RegExp, number, number][] = [[/combine_barricade_(tall01a|med01a)/, 33, 0], [/combine_gate/, 0, -44], [/combine_booth/, 70, 0]];
/** The direction each model's front faces in its own frame (slab and booth +x, gate +y). */
const FRONT: [RegExp, number, number][] = [[/combine_barricade_(tall01a|med01a)/, 1, 0], [/combine_gate/, 0, -1], [/combine_booth/, 1, 0]];
const plateY = (p: PropPlacement): number | null => {
  const hit = PLATE.find(([re]) => re.test(p.model));
  if (!hit) return null;
  const a = (p.angles[1] * Math.PI) / 180;
  return p.origin.y + Math.sin(a) * hit[1] + Math.cos(a) * hit[2];
};

describe('Combine lines', () => {
  it('put every slab, gate and booth wall on the same line, whichever way the stroke runs', () => {
    let n = 0;
    for (const deg of [0, 30, 90, 200]) for (const mirror of [false, true]) for (let seed = 1; seed <= 25; seed++) {
      const t = (deg * Math.PI) / 180, L = 900;
      const r = layLine(propPreset('combine'), { seed, amount: 1, path: [new Vector3(0, 0, 0), new Vector3(Math.cos(t) * L, Math.sin(t) * L, 0)], mirror, only: {} }, flat, open);
      const fronts = new Set<number>();
      for (const p of r.placements) {
        if (p.onTop) continue;
        // distance of the wall from the stroke, across it
        const a = (p.angles[1] * Math.PI) / 180, hit = PLATE.find(([re]) => re.test(p.model));
        if (!hit) continue;
        const wx = p.origin.x + Math.cos(a) * hit[1] - Math.sin(a) * hit[2], wy = p.origin.y + Math.sin(a) * hit[1] + Math.cos(a) * hit[2];
        const across = -Math.sin(t) * wx + Math.cos(t) * wy;
        expect(Math.abs(across), `${p.model} #${seed} ${deg}° mirror ${mirror}`).toBeLessThan(4);
        // which side of the stroke its front faces
        const f = FRONT.find(([re]) => re.test(p.model));
        if (f) { const fx = Math.cos(a) * f[1] - Math.sin(a) * f[2], fy = Math.sin(a) * f[1] + Math.cos(a) * f[2]; fronts.add(Math.sign(-Math.sin(t) * fx + Math.cos(t) * fy)); }
        n++;
      }
      expect(fronts.size, `#${seed} ${deg}° mirror ${mirror}: fronts on both sides`).toBeLessThanOrEqual(1);
    }
    expect(n).toBeGreaterThan(200);
    expect(plateY).toBeTypeOf('function');
  });

  it('lay only walls, gates, booths, lamps and an APC: no crates, cones or small barricades', () => {
    for (let seed = 1; seed <= 60; seed++) for (const len of [200, 400, 700, 1200]) {
      for (const p of line(seed, len).placements) expect(p.model, `#${seed} ${len}`).toMatch(ALLOWED);
    }
  });

  it('stand the slabs in one straight face, touching, side by side', () => {
    let seen = 0;
    for (let seed = 1; seed <= 60; seed++) for (const len of [300, 640, 1200]) {
      const r = line(seed, len);
      const slabs = r.placements.filter((p) => SLAB.test(p.model) && !p.onTop).sort((a, b) => centre(a).x - centre(b).x);
      if (slabs.length < 2) continue;
      seen++;
      for (const s of slabs) expect(Math.abs(centre(s).y - centre(slabs[0]).y), `#${seed} ${len}: slab off the line`).toBeLessThan(1);
      for (let i = 1; i < slabs.length; i++) {
        const gap = slabs[i].box.min.x - slabs[i - 1].box.max.x;
        // touching, or one gap for the gate, the booth and the vehicle lane
        if (gap > 4) expect(gap, `#${seed} ${len}: gap`).toBeGreaterThan(60);
        expect(gap, `#${seed} ${len}: overlap`).toBeGreaterThan(-4);
      }
    }
    expect(seen).toBeGreaterThan(20);
  });

  it('put the gate on the same line as the wall', () => {
    let gates = 0;
    for (let seed = 1; seed <= 60; seed++) {
      for (const g of line(seed, 1000, { comp: 'combineCheckpoint' }).placements.filter((p) => /combine_gate/.test(p.model))) { gates++; expect(Math.abs(centre(g).y + 41)).toBeLessThan(1); }
    }
    expect(gates).toBeGreaterThan(20);
  });

  it('a stamp is the same straight group', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const r = layStamp(propPreset('combine'), { seed, amount: 1, at: new Vector3(0, 0, 0), yaw: 0, mirror: false, only: {} }, flat, open);
      for (const p of r.placements) expect(p.model).toMatch(ALLOWED);
    }
  });

  it('stay square along a hand-drawn stroke that wobbles', () => {
    for (let seed = 1; seed <= 40; seed++) {
      // mouse samples every 48 units, each off the true line by up to 14
      let n = seed * 7919;
      const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
      const path = Array.from({ length: 24 }, (_, i) => new Vector3(i * 48, (rnd() - 0.5) * 28, 0));
      const r = layLine(propPreset('combine'), { seed, amount: 1, path, mirror: false, only: {} }, flat, open);
      const walls = r.placements.filter((p) => SLAB.test(p.model) && !p.onTop);
      expect(walls.length).toBeGreaterThan(3);
      for (const p of walls) {
        const off = Math.abs((((p.angles[1] - 90) % 360) + 540) % 360 - 180);
        // (the piece at each end keeps where it was drawn)
        if (centre(p).x > 120 && centre(p).x < 1000) expect(off, `#${seed}: slab turned ${off}° off the stroke`).toBeLessThan(8);
      }
    }
  });

  it('stand the sets with every wall on one line and every front away from the building wall', () => {
    const wall = { id: 1, owner: 1, thick: 64, normal: new Vector3(0, -1, 0), ground: 0, verts: [new Vector3(0, 0, 0), new Vector3(640, 0, 0), new Vector3(640, 0, 256), new Vector3(0, 0, 256)] };
    let n = 0;
    for (const id of ['combineWall', 'combineCheckpoint', 'combineGate'] as const) for (let seed = 1; seed <= 40; seed++) {
      const only = { ...propPreset('combine'), sets: [[id, 1]] as [typeof id, number][], mounts: undefined, cover: undefined };
      const r = scatterProps([wall], only, { seed, amount: 4, region: { center: new Vector3(320, -80, 30), radius: 500 } }, open);
      const dist = new Set<number>();
      for (const p of r.placements) {
        const hit = PLATE.find(([re]) => re.test(p.model)), f = FRONT.find(([re]) => re.test(p.model));
        if (!hit || !f || p.onTop || /booth/.test(p.model)) continue;
        const a = (p.angles[1] * Math.PI) / 180;
        // distance out from the building wall (y = 0, which faces -y) of the piece's wall, and whether its front looks out
        dist.add(Math.round(-(p.origin.y + Math.sin(a) * hit[1] + Math.cos(a) * hit[2])));
        expect(-(Math.sin(a) * f[1] + Math.cos(a) * f[2]), `${id} #${seed} ${p.model} front`).toBeGreaterThan(0.9);
        n++;
      }
      const d = [...dist];
      expect(Math.max(...d) - Math.min(...d), `${id} #${seed}: walls on different lines ${d}`).toBeLessThan(6);
    }
    expect(n).toBeGreaterThan(100);
  });

  it('lay every group of one brush layout facing the same way', () => {
    // open ground: the groups of a layout must not turn every which way (slab fronts all on one side)
    const fronts = (seed: number, turn: number) => {
      const r = scatterProps([], propPreset('combine'), { seed, amount: 4, cover: 4, region: { center: new Vector3(0, 0, 0), radius: 900 }, probe: flat, turn }, open);
      const dirs = new Set<number>();
      for (const p of r.placements) if (SLAB.test(p.model) && !p.onTop) dirs.add(((Math.round(p.angles[1]) % 360) + 360) % 360 % 180);
      return [...dirs];
    };
    let checked = 0;
    for (let seed = 1; seed <= 30; seed++) for (const turn of [0, 45]) {
      const d = fronts(seed, turn);
      if (!d.length) continue;
      checked++;
      // one wall direction (to a few degrees) for the whole layout
      for (const x of d) expect(Math.min(Math.abs(x - d[0]), 180 - Math.abs(x - d[0])), `#${seed} turn ${turn}: slab directions ${d}`).toBeLessThan(12);
    }
    expect(checked).toBeGreaterThan(20);
  });
});
