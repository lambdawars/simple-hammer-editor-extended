import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { VmfDocument } from '../src/vmf/map.ts';
import { boxFaces, solidNode } from '../src/edit/brushes.ts';
import { Mask, inside, rayExit, scanExtent, boxOf } from '../src/gen/polygon.ts';
import { detectPlayArea, edgeFromPlay, edgeLine, playArea, setPlayArea } from '../src/gen/playArea.ts';
import { addSkybox, compiledSkybox, isSceneryBrush, skyboxLine, type SkyboxSpec } from '../src/gen/skybox3d.ts';

const GROUND = 'NATURE/BLENDGRASSDIRT01';
/** An L-shaped map: a wide strip along the bottom and a tall strip up the left. */
function lMap(): VmfDocument {
  const doc = VmfDocument.empty();
  doc.addSolid(solidNode(doc, boxFaces(new Vector3(-4096, -4096, -64), new Vector3(4096, 0, 0), GROUND)));
  doc.addSolid(solidNode(doc, boxFaces(new Vector3(-4096, 0, -64), new Vector3(0, 4096, 0), GROUND)));
  return doc;
}
const spec: SkyboxSpec = { sides: { n: 'forest', e: 'city', s: 'coast', w: 'forest' }, seed: 2 };

describe('polygon helpers', () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]] as [number, number][];
  it('tests points, rays and scan lines', () => {
    expect(inside(square, 5, 5)).toBe(true);
    expect(inside(square, 15, 5)).toBe(false);
    expect(rayExit(square, 5, 5, 0)).toBeCloseTo(5);
    expect(scanExtent(square, 'x', 5, true)).toBeCloseTo(10);
    expect(scanExtent(square, 'x', 50, true)).toBeNull();
  });
  it('traces the outline of a blob, holes closed', () => {
    const mask = Mask.over({ x0: 0, y0: 0, x1: 2000, y1: 2000 }, 100);
    mask.fillBox({ x0: 200, y0: 200, x1: 1800, y1: 1800 });
    mask.set(8, 8, false);
    mask.closeHoles();
    const loop = mask.outline(10);
    const b = boxOf(loop);
    expect(loop.length).toBe(4);
    expect(b.x1 - b.x0).toBeGreaterThanOrEqual(1600);
  });
});

describe('play area', () => {
  it('finds the L shape of a map, not its box', () => {
    const area = detectPlayArea(lMap())!;
    expect(area.edge.length).toBeGreaterThanOrEqual(6);
    expect(inside(area.edge, -2000, -2000)).toBe(true);
    expect(inside(area.edge, -2000, 2000)).toBe(true);
    expect(inside(area.edge, 2000, 2000)).toBe(false);
  });

  it('is saved on the map and read back, long outlines included', () => {
    const doc = lMap();
    const edge = Array.from({ length: 200 }, (_, i): [number, number] => [Math.round(5000 * Math.cos(i / 31.8)), Math.round(5000 * Math.sin(i / 31.8))]);
    setPlayArea(doc, { play: edge, edge, apron: 512 });
    const back = playArea(VmfDocument.parse(doc.serialize()))!;
    expect(back.edge).toEqual(edge);
    expect(back.apron).toBe(512);
    // A second call reports the marker it replaces (the caller removes it, so that undo can bring it back).
    expect(setPlayArea(doc, { play: edge, edge, apron: 0 }).removed.length).toBe(1);
  });

  it('grows an edge from a play outline', () => {
    const play: [number, number][] = [[0, 0], [4096, 0], [4096, 4096], [0, 4096]];
    const edge = edgeFromPlay(play, 1024);
    const b = boxOf(edge);
    expect(b.x0).toBeLessThanOrEqual(-768);
    expect(b.x1).toBeGreaterThanOrEqual(4096 + 768);
    expect(edgeFromPlay(play, 0)).toBe(play);
  });
});

describe('3D skybox on an outlined map', () => {
  it('uses the outline: scenery fills the notch of an L and keeps its edge', () => {
    const doc = lMap();
    setPlayArea(doc, detectPlayArea(doc)!);
    const line = edgeLine(doc)!;
    expect(line.poly).toBeTruthy();
    const made = addSkybox(doc, spec, line)!;
    expect(made.solids.length).toBeGreaterThan(20);
    const kept = skyboxLine(doc)!;
    expect(kept.poly).toEqual(line.poly);
    // Scenery stands in the empty corner of the L (inside its box, outside the map).
    const inNotch = made.solids.some((s) => {
      let x = 0, y = 0, n = 0;
      for (const side of s.sides) for (const p of side.plane) { x += p.x; y += p.y; n++; }
      return x / n > 600 && x / n < 3600 && y / n > 600 && y / n < 3600;
    });
    expect(inNotch).toBe(true);
    // The map's own ground is never scenery.
    for (const s of doc.worldEntity.solids.slice(0, 2)) expect(isSceneryBrush(kept, s)).toBe(false);
  });

  it('shrinks for the compile', () => {
    const doc = lMap();
    setPlayArea(doc, detectPlayArea(doc)!);
    addSkybox(doc, spec, edgeLine(doc)!);
    const out = compiledSkybox(doc.serialize())!;
    expect(out.note).toContain('shrunk');
    expect(VmfDocument.parse(out.vmf).entities.some((e) => e.classname === 'sky_camera')).toBe(true);
  });
});
