import { describe, expect, it } from 'vitest';
import { branchLetters, decompose, describeStructure, hasBranches, needsOf, routeEdges, routeOf, type GraphArea } from '../src/gen/missionGraph.ts';

const A = (role: string, extra: Partial<GraphArea> = {}): GraphArea => ({ role, ...extra });
const names = ['Start', 'A', 'B', 'C', 'Join', 'Exit'];

describe('a route that is a graph', () => {
  it('with no lists it is the straight chain, as before', () => {
    const areas = [A('start'), A('objective'), A('infiltrate'), A('extract')];
    expect(needsOf(areas, 0)).toEqual([]);
    expect(needsOf(areas, 2)).toEqual([1]);
    expect(hasBranches(areas)).toBe(false);
    expect(routeEdges(areas)).toEqual([[0, 1], [1, 2], [2, 3]]);
    expect(decompose(areas).segments).toEqual([{ kind: 'one', area: 0 }, { kind: 'one', area: 1 }, { kind: 'one', area: 2 }, { kind: 'one', area: 3 }]);
    expect(decompose(areas).problems).toEqual([]);
  });

  it('a side area is not on the route and is never waited for', () => {
    const areas = [A('start'), A('optional'), A('objective', { needs: [1] }), A('extract')];
    expect(routeOf(areas)).toEqual([0, 2, 3]);
    expect(needsOf(areas, 2)).toEqual([0]);   // the optional one in the list is ignored
  });

  it('two ways in: A and B both follow the start and both lead to the join', () => {
    const areas = [A('start'), A('objective'), A('infiltrate', { needs: [0] }), A('objective', { needs: [1, 2], join: 'any' }), A('extract')];
    expect(hasBranches(areas)).toBe(true);
    const d = decompose(areas, names);
    expect(d.problems).toEqual([]);
    expect(d.segments).toEqual([
      { kind: 'one', area: 0 },
      { kind: 'parallel', from: 0, branches: [[1], [2]], rule: 'any', need: 1, join: 3 },
      { kind: 'one', area: 3 },
      { kind: 'one', area: 4 },
    ]);
    expect(routeEdges(areas)).toEqual([[0, 1], [0, 2], [1, 3], [2, 3], [3, 4]]);
    expect(branchLetters(areas).get(1)).toBe('A');
    expect(branchLetters(areas).get(2)).toBe('B');
    expect(describeStructure(areas, ['Start', 'A', 'B', 'Join', 'Exit'])).toBe('Start, then (A or B), then Join, then Exit');
  });

  it('hub and spokes: three areas that all have to be done, in any order', () => {
    const areas = [A('start'), A('objective'), A('objective', { needs: [0] }), A('infiltrate', { needs: [0] }), A('objective', { needs: [1, 2, 3] }), A('extract')];
    const d = decompose(areas, ['Start', 'A', 'B', 'C', 'Join', 'Exit']);
    expect(d.problems).toEqual([]);
    const par = d.segments.find((s) => s.kind === 'parallel');
    expect(par).toMatchObject({ branches: [[1], [2], [3]], rule: 'all', join: 4 });
    expect(describeStructure(areas, names)).toContain('A and B and C');
  });

  it('a branch can be a chain of areas', () => {
    const areas = [A('start'), A('objective'), A('objective'), A('infiltrate', { needs: [0] }), A('objective', { needs: [2, 3] }), A('extract')];
    // area 2 follows area 1 (the default), area 3 is the other way from the start
    const d = decompose(areas);
    expect(d.problems).toEqual([]);
    expect(d.segments[1]).toMatchObject({ kind: 'parallel', branches: [[1, 2], [3]] });
  });

  it('a way out that never merges back, and a merge that skips a branch, are reported and the chain still holds', () => {
    const dead = [A('start'), A('objective'), A('infiltrate', { needs: [0] }), A('extract', { needs: [1] })];
    const d = decompose(dead, names);
    expect(d.problems.length).toBeGreaterThan(0);
    // every route area is still in the result
    const placed = d.segments.flatMap((s) => (s.kind === 'one' ? [s.area] : s.branches.flat()));
    expect(placed.sort()).toEqual([0, 1, 2, 3]);
    const trailing = [A('start'), A('objective'), A('infiltrate', { needs: [0] }), A('extract', { needs: [1] })];
    expect(decompose(trailing).problems.some((p) => /never merges|nowhere|does not fit/.test(p.text))).toBe(true);
  });

  it('needs only count earlier areas', () => {
    const areas = [A('start'), A('objective', { needs: [2] }), A('infiltrate'), A('extract')];
    expect(needsOf(areas, 1)).toEqual([0]);   // 2 is later: ignored
  });
});
