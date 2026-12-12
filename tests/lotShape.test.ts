import { describe, expect, it } from 'vitest';
import { buildGroundBudget, lotStretches } from '../src/gen/groundMesh.ts';
import { cutIndex, mergeCuts, moveCut, parcelsOf, sideCuts, splitCut, streetLength } from '../src/gen/lotParcels.ts';
import { neighbourhoodNetwork } from '../src/examples/neighbourhood.ts';

const net0 = neighbourhoodNetwork();
const g = buildGroundBudget(net0);
const fresh = () => structuredClone(net0);
/** A side with at least three lots. */
const all = parcelsOf(net0, g).filter((p) => p.kind === 'frontage');
const found = all.find((p) => all.filter((q) => q.edge === p.edge && q.side === p.side).length >= 3)!;
const side = () => found;
const onSide = (net: ReturnType<typeof fresh>) => parcelsOf(net, g).filter((p) => p.edge === found.edge && p.side === found.side).sort((a, b) => a.slot - b.slot);

describe('lot size and shape', () => {
  it('keeps the same lots when a side gets boundaries of its own', () => {
    const net = fresh(), before = onSide(net).map((p) => Math.round(p.width));
    sideCuts(net, g, side().edge, side().side!);
    expect(onSide(net).map((p) => Math.round(p.width))).toEqual(before);
  });
  it('merges neighbours, moving the later lots\' settings down', () => {
    const net = fresh(), lots = onSide(net), { edge, side: s } = lots[0];
    net.lots = Object.fromEntries(lots.map((p, i) => [p.id, { at: [0, 0] as [number, number], name: `lot ${i}` }]));
    const from = cutIndex(net, g, lots[0]);
    sideCuts(net, g, edge, s!);
    const gone = mergeCuts(net, edge, s!, from, from + 1);
    expect(gone.map((x) => x.name)).toEqual(['lot 1']);
    const after = onSide(net);
    expect(after).toHaveLength(lots.length - 1);
    expect(net.lots![after[0].id].name).toBe('lot 0');
    expect(net.lots![after[1].id].name).toBe('lot 2');
  });
  it('splits a lot in two', () => {
    const net = fresh(), lots = onSide(net), { edge, side: s } = lots[0];
    const n = cutIndex(net, g, lots[1]);
    sideCuts(net, g, edge, s!);
    expect(splitCut(net, edge, s!, n)).toBe(true);
    expect(onSide(net)).toHaveLength(lots.length + 1);
  });
  it('moves a boundary without squashing a lot', () => {
    const cuts = [300, 1400, 2500], total = 3000;
    moveCut(cuts, 1, 2490, total);
    expect(cuts[1]).toBe(2260);
    moveCut(cuts, 2, 9999, total);
    expect(cuts[2]).toBe(2700);
    expect(lotStretches(cuts, 'L', 1100, total).map((q) => q.n)).toEqual([0, 1]);
    expect(streetLength(g, side().edge)).toBeGreaterThan(1000);
  });
  it('gives a lot its own depth', () => {
    const net = fresh(), p = onSide(net)[0];
    net.lots = { [p.id]: { at: [0, 0], depth: 300 } };
    expect(onSide(net)[0].depth).toBe(300);
  });
});
