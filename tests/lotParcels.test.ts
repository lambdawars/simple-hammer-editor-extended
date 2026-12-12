import { describe, expect, it } from 'vitest';
import { VmfDocument } from '../src/vmf/map.ts';
import { buildGroundBudget, buildGround, type GroundNetwork } from '../src/gen/groundMesh.ts';
import { neighbourhoodNetwork } from '../src/examples/neighbourhood.ts';
import { hull, inPolygon, parcelsOf, reconcileLots } from '../src/gen/lotParcels.ts';
import { groundAt } from '../src/gen/streetDress.ts';
import { addGround } from '../src/gen/groundMap.ts';
import { applySculpt, heightSums, sculptDeltas } from '../src/gen/streetSculpt.ts';
import { readDisp, vertexPos, writeRows } from '../src/edit/terrain.ts';
import { addStreet, defaultStreet, emptyNetwork } from '../src/gen/streetNet.ts';

const net0 = (): GroundNetwork => neighbourhoodNetwork();
const built = (n: GroundNetwork) => { const g = buildGroundBudget(n); return { g, parcels: parcelsOf(n, g) }; };

describe('lots as parcels', () => {
  const n = net0();
  const { g, parcels } = built(n);

  it('are slots along the streets, and the middle of each block, with unique ids and sane outlines', () => {
    const front = parcels.filter((p) => p.kind === 'frontage'), core = parcels.filter((p) => p.kind === 'core');
    expect(front.length).toBeGreaterThan(40);
    expect(core.length).toBeGreaterThanOrEqual(3);
    expect(new Set(parcels.map((p) => p.id)).size).toBe(parcels.length);
    for (const p of parcels) {
      expect(p.poly.length).toBeGreaterThanOrEqual(3);
      expect(p.area).toBeGreaterThan(10000);
    }
    // A frontage lot lies on lot ground: its middle and a point near its back are on the lawn or the lot, not in the road.
    for (const p of front) {
      const mid = groundAt(g.patches, p.centre.x, p.centre.y);
      expect(mid && ['verge', 'lot'].includes(mid.patch.kind), p.id).toBe(true);
      expect(inPolygon(p.poly, p.centre.x, p.centre.y)).toBe(true);
    }
  });

  it('keep a driveway off a lot that is a park or has none set', () => {
    const count = (net: GroundNetwork) => buildGround(net).patches.filter((p) => p.kind === 'driveway').length;
    const withDrives: GroundNetwork = { ...net0(), tolerance: 12 };
    const all = count(withDrives);
    const front = parcelsOf(withDrives, buildGround(withDrives)).filter((p) => p.kind === 'frontage');
    // Every lot a park: no driveway at all.
    const lots = Object.fromEntries(front.map((p) => [p.id, { at: [p.centre.x, p.centre.y] as [number, number], type: 'park' as const }]));
    // (A few driveway slots have no lot to hold them: at the ends of streets, and along blocks too narrow for lots.)
    expect(count({ ...withDrives, lots })).toBeLessThan(all * 0.4);
    // Some lots with no driveway: fewer, not none.
    const some = Object.fromEntries(front.filter((_, i) => i % 3 === 0).map((p) => [p.id, { at: [p.centre.x, p.centre.y] as [number, number], driveway: false }]));
    const fewer = count({ ...withDrives, lots: some });
    expect(fewer).toBeLessThan(all);
    expect(fewer).toBeGreaterThan(0);
  });

  it('keep their settings when streets change: by id where the lot is still there, else moved to the nearest lot', () => {
    const front = parcels.filter((p) => p.kind === 'frontage').slice(0, 6);
    const lots = Object.fromEntries(front.map((p, i) => [p.id, { at: [Math.round(p.centre.x), Math.round(p.centre.y)] as [number, number], zone: i + 1 }]));
    expect(reconcileLots(lots, parcels).dropped).toBe(0);
    expect(Object.keys(reconcileLots(lots, parcels).lots)).toEqual(Object.keys(lots));
    // A street ending on one of these streets splits it: the lots after the split get new ids, and the settings follow them.
    const net2 = net0();
    const target = net2.edges.findIndex((e) => /Halton/.test(e.name ?? ''));
    const line = [net2.nodes[net2.edges[target].a], ...(net2.edges[target].via ?? []), net2.nodes[net2.edges[target].b]];
    const mid = line[Math.floor(line.length / 2)];
    addStreet(net2, [[mid[0] + 2200, mid[1] - 300], [mid[0], mid[1]]], defaultStreet());
    const after = built(net2).parcels;
    const moved = reconcileLots(lots, after);
    expect(Object.keys(moved.lots).length + moved.dropped).toBe(front.length);
    expect(moved.dropped).toBeLessThanOrEqual(1);
    for (const [id, s] of Object.entries(moved.lots)) {
      const p = after.find((q) => q.id === id)!;
      expect(Math.hypot(p.centre.x - s.at[0], p.centre.y - s.at[1])).toBeLessThan(2);
    }
  });

  it('have a hull that holds its points', () => {
    const p = parcels[0];
    const h = hull(p.poly);
    for (const q of p.poly) expect(inPolygon(h, q.x * 0.999 + p.centre.x * 0.001, q.y * 0.999 + p.centre.y * 0.001)).toBe(true);
  });
});

describe('hand sculpting that survives a rebuild', () => {
  it('is found against the generated ground and put back where the vertices are in the same place', () => {
    // A small network (a big one is built with coarser curves when a street is added, which moves every vertex).
    const base = emptyNetwork();
    addStreet(base, [[-4000, 0], [4000, 0]], defaultStreet());
    addStreet(base, [[0, -3600], [0, 3600]], defaultStreet());
    const doc = VmfDocument.empty();
    const a = addGround(doc, base, { markings: false, dress: false });
    // Raise a few vertices of one road patch by hand.
    const index = a.result.patches.findIndex((p) => p.kind === 'road');
    const solid = a.solids[index];
    const d = readDisp(solid)!;
    const before = vertexPos(d, 40).clone();
    d.dists[40] += 37; d.dists[41] += 20;
    writeRows(d.node, 'distances', d.size, 1, d.dists);
    solid.reload();
    // The checksums say something changed in exactly that brush.
    const gen = addGround(VmfDocument.empty(), base, { markings: false, dress: false });
    const sumsA = heightSums(a.solids), sumsGen = heightSums(gen.solids);
    expect(sumsA.filter((s, i) => s !== sumsGen[i])).toHaveLength(1);
    const deltas = sculptDeltas(a.solids, gen.solids)!;
    expect(deltas.size).toBe(2);
    // A rebuild with a street added somewhere else: the sculpt is carried over.
    const edited: GroundNetwork = JSON.parse(JSON.stringify(base));
    addStreet(edited, [[-9000, 9000], [-6000, 9400]], defaultStreet());
    const b = addGround(VmfDocument.empty(), edited, { markings: false, dress: false });
    const plain = readDisp(b.solids[index]);
    const placed = applySculpt(b.solids, deltas);
    expect(placed).toBeGreaterThan(0);
    const after = readDisp(b.solids[index])!;
    const p0 = vertexPos(after, 40);
    expect(Math.abs(p0.x - before.x) + Math.abs(p0.y - before.y)).toBeLessThan(1);
    expect(p0.z - vertexPos(plain!, 40).z).toBeCloseTo(37, 0);
  });
});
