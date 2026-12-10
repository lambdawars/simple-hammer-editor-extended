import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { VmfDocument } from '../src/vmf/map.ts';
import { boxSolid } from '../src/edit/brushes.ts';
import { buildSpaceGrid, findSpacePath, routePaths } from '../src/gen/missionSpace.ts';
import { stubEditor } from './stubEditor.ts';

const bounds = { minX: -512, minY: -512, maxX: 512, maxY: 512 };

describe('mission space grid', () => {
  it('marks tall brushes blocked and leaves open ground walkable', () => {
    const doc = VmfDocument.empty();
    doc.addSolid(boxSolid(doc, new Vector3(-100, -400, 0), new Vector3(100, 400, 160), 'CONCRETE/CONCRETEWALL071A'));
    const grid = buildSpaceGrid(stubEditor(doc), bounds, 64);
    expect(grid.atWorld(0, 0)).toBe(2);
    expect(grid.atWorld(-480, 0)).toBe(0);
    expect(grid.atWorld(480, 0)).toBe(0);
    expect(grid.atWorld(-150, 0)).toBe(1); // one cell from the wall: a narrow corridor
  });

  it('treats a large flat slab as a floor, not a wall', () => {
    const doc = VmfDocument.empty();
    doc.addSolid(boxSolid(doc, new Vector3(-1000, -1000, -128), new Vector3(1000, 1000, 0), 'CONCRETE/CONCRETEFLOOR001A'));
    const grid = buildSpaceGrid(stubEditor(doc), bounds, 64);
    expect(grid.atWorld(0, 0)).toBe(0);
    expect(grid.atWorld(400, 400)).toBe(0);
  });

  it('finds a path through a gap and reports a wall as blocked', () => {
    const doc = VmfDocument.empty();
    // A wall on x = 0 with a gap between y = -96 and y = 96.
    doc.addSolid(boxSolid(doc, new Vector3(-80, -512, 0), new Vector3(80, -96, 160), 'CONCRETE/CONCRETEWALL071A'));
    doc.addSolid(boxSolid(doc, new Vector3(-80, 96, 0), new Vector3(80, 512, 160), 'CONCRETE/CONCRETEWALL071A'));
    const grid = buildSpaceGrid(stubEditor(doc), bounds, 64);
    const path = findSpacePath(grid, [-400, 0], [400, 0]);
    expect(path).not.toBeNull();
    expect(path!.blocked).toBe(false);
    expect(path!.points.length).toBeGreaterThan(2);
    // The wall blocks the straight line but not the gap.
    expect(routePaths(grid, [{ x: -400, y: 0 }, { x: 400, y: 0 }])[0].blocked).toBe(false);

    const closed = VmfDocument.empty();
    closed.addSolid(boxSolid(closed, new Vector3(-80, -512, 0), new Vector3(80, 512, 160), 'CONCRETE/CONCRETEWALL071A'));
    const closedGrid = buildSpaceGrid(stubEditor(closed), bounds, 64);
    expect(findSpacePath(closedGrid, [-400, 0], [400, 0])).toBeNull();
    expect(routePaths(closedGrid, [{ x: -400, y: 0 }, { x: 400, y: 0 }])[0].blocked).toBe(true);
  });

  it('still marks a normal wall as blocked', () => {
    const doc = VmfDocument.empty();
    doc.addSolid(boxSolid(doc, new Vector3(-80, -512, 0), new Vector3(80, 512, 160), 'CONCRETE/CONCRETEWALL071A'));
    const grid = buildSpaceGrid(stubEditor(doc), bounds, 64);
    expect(grid.atWorld(0, 0)).toBe(2);
  });
});
