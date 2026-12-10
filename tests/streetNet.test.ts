import { describe, expect, it } from 'vitest';
import { VmfDocument } from '../src/vmf/map.ts';
import { buildGroundBudget } from '../src/gen/groundMesh.ts';
import { addStreet, defaultStreet, emptyNetwork, insertVia, mergeNodes, moveNode, moveVia, nodeDegrees, removeStreet, removeVia, setStreetSize, snapPoint, streetLine } from '../src/gen/streetNet.ts';
import { decodeNetwork, encodeNetwork } from '../src/gen/streetStore.ts';
import { addGround } from '../src/gen/groundMap.ts';
import { neighbourhoodNetwork } from '../src/examples/neighbourhood.ts';

const street = () => ({ ...defaultStreet(), name: 'x' });

describe('street network editing', () => {
  it('draws streets that join: at an end, and part way along another (which splits it)', () => {
    const net = emptyNetwork();
    expect(addStreet(net, [[-3000, 0], [0, 0], [3000, 200]], street())).toBe(0);
    expect(net.nodes).toHaveLength(2);
    // A second street ends on the first one's middle: three streets meet there.
    expect(addStreet(net, [[0, 2600], [10, 600], [0, 20]], street())).toBe(2);
    expect(net.edges).toHaveLength(3);
    const deg = nodeDegrees(net);
    expect(deg.filter((d) => d === 3)).toHaveLength(1);
    expect(deg.filter((d) => d === 1)).toHaveLength(3);
    // The first street still runs through the same points.
    const all = [0, 1].map((i) => streetLine(net, i));
    expect(all[0][0]).toEqual([-3000, 0]);
    expect(all[1][all[1].length - 1]).toEqual([3000, 200]);
    // A third from the junction's node.
    expect(snapPoint(net, [5, 5], 120).kind).toBe('node');
    expect(addStreet(net, [[0, 0], [-1200, -1800]], street())).toBe(3);
    expect(nodeDegrees(net).filter((d) => d === 4)).toHaveLength(1);
  });

  it('builds closed ground for a drawn network, without warnings', () => {
    const net = emptyNetwork();
    addStreet(net, [[-3000, 0], [0, 0], [3000, 200]], street());
    addStreet(net, [[0, 2600], [10, 600], [0, 20]], street());
    addStreet(net, [[0, -2400], [0, 10]], { ...street(), size: 'collector' });
    const g = buildGroundBudget(net);
    expect(g.warnings).toEqual([]);
    expect(g.patches.length).toBeGreaterThan(20);
    expect(g.patches.length).toBeLessThanOrEqual(1900);
  });

  it('removes a street and the nodes only it used; changes a size', () => {
    const net = emptyNetwork();
    addStreet(net, [[-3000, 0], [3000, 0]], street());
    addStreet(net, [[0, 2000], [0, 0]], street());
    expect(net.edges).toHaveLength(3);
    removeStreet(net, 2);
    expect(net.edges).toHaveLength(2);
    expect(net.nodes).toHaveLength(3);
    setStreetSize(net, 0, 'avenue');
    expect(net.edges[0].profile!.half).toBe(384);
    expect(net.edges[0].size).toBe('avenue');
  });

  it('keeps a network in key-sized chunks that read back the same', () => {
    const net = neighbourhoodNetwork();
    const chunks = encodeNetwork(net);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 700 && !c.includes('"'))).toBe(true);
    expect(decodeNetwork(chunks)).toEqual(JSON.parse(JSON.stringify(net)));
  });

  it('adds ground to a document with props, tagged so a rebuild finds them', () => {
    const net = emptyNetwork();
    addStreet(net, [[-3000, 0], [3000, 0]], street());
    const doc = VmfDocument.empty();
    const a = addGround(doc, net);
    expect(a.solids.length).toBeGreaterThan(10);
    expect(a.props.length).toBeGreaterThan(0);
    expect(a.props.every((p) => p.get('she_dress') !== undefined && p.get('she_street') === '0')).toBe(true);
  });

  it('crossing streets: both are split at the crossing, which is a four-way junction that builds closed', () => {
    const net = emptyNetwork();
    addStreet(net, [[-3000, 0], [3000, 0]], street());
    const first = addStreet(net, [[0, -2800], [0, 2800]], street());
    expect(first).toBe(2);
    // 2 original pieces + 2 new ones, meeting at one node of four streets.
    expect(net.edges).toHaveLength(4);
    expect(nodeDegrees(net).filter((d) => d === 4)).toHaveLength(1);
    expect(nodeDegrees(net).filter((d) => d === 1)).toHaveLength(4);
    const g = buildGroundBudget(net);
    expect(g.warnings).toEqual([]);
    // A bent street across two others crosses both, in order along it.
    addStreet(net, [[-2200, -2400], [-2000, 0 + 1500], [2200, 2200]], street());
    expect(net.edges.length).toBeGreaterThan(6);
    // (The blocks it cuts out can be too small to hold lots; that is reported as a warning, not a failure.)
    expect(buildGroundBudget(net).patches.length).toBeGreaterThan(40);
  });

  it('moves, adds and removes a street\'s points, and joins a street end to another', () => {
    const net = emptyNetwork();
    addStreet(net, [[-3000, 0], [0, 1000], [3000, 0]], street());
    moveVia(net, 0, 0, [0, 1400]);
    expect(streetLine(net, 0)[1]).toEqual([0, 1400]);
    insertVia(net, 0, 0, [-1500, 700]);
    expect(streetLine(net, 0)).toHaveLength(4);
    removeVia(net, 0, 0);
    expect(streetLine(net, 0)).toHaveLength(3);
    moveNode(net, 1, [3200, 100]);
    expect(streetLine(net, 0)[2]).toEqual([3200, 100]);
    // A second street, its end dragged onto the first street's end.
    addStreet(net, [[3000, -2500], [3300, -1500]], street());
    expect(net.nodes).toHaveLength(4);
    mergeNodes(net, 3, 1);
    expect(net.nodes).toHaveLength(3);
    expect(nodeDegrees(net)).toEqual([1, 2, 1]);
    expect(buildGroundBudget(net).warnings).toEqual([]);
  });

  it('a street that crosses exactly at another\'s bend still crosses it once, without a doubled point', () => {
    const net2 = emptyNetwork();
    addStreet(net2, [[-3000, 0], [0, 1000], [3000, 0]], street());
    addStreet(net2, [[-1000, 2000], [1000, 0]], street());
    // (-1000,2000)→(1000,0) passes through (0,1000), the first street's bend.
    expect(nodeDegrees(net2).filter((d) => d === 4)).toHaveLength(1);
    for (let i = 0; i < net2.edges.length; i++) {
      const l = streetLine(net2, i);
      for (let k = 0; k + 1 < l.length; k++) expect(Math.hypot(l[k + 1][0] - l[k][0], l[k + 1][1] - l[k][1])).toBeGreaterThan(20);
    }
    expect(buildGroundBudget(net2).warnings).toEqual([]);
  });
});
