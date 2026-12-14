import { describe, expect, it } from 'vitest';
import { Box3, Vector3 } from 'three';
import { VmfDocument } from '../src/vmf/map.ts';
import { buildBrushFaces } from '../src/geom/brush.ts';
import { boxFaces, solidNode } from '../src/edit/brushes.ts';
import { addSkybox, compiledSkybox, generatedScenery, mapLine, skyboxLine, skyboxSpec, type SkyboxSpec } from '../src/gen/skybox3d.ts';

const spec: SkyboxSpec = { sides: { n: 'forest', e: 'city', s: 'coast', w: 'none' }, seed: 3 };
function map(): VmfDocument {
  const doc = VmfDocument.empty();
  doc.addSolid(solidNode(doc, boxFaces(new Vector3(-4096, -4096, -64), new Vector3(4096, 4096, 0), 'NATURE/BLENDGRASSDIRT01')));
  return doc;
}
const bounds = (doc: VmfDocument) => {
  const box = new Box3();
  for (const s of doc.allSolids()) for (const f of buildBrushFaces(s)) for (const v of f.verts) box.expandByPoint(v);
  return box;
};

describe('3D skybox', () => {
  it('lays full-size scenery past the edge and remembers the edge', () => {
    const doc = map(), made = addSkybox(doc, spec)!;
    expect(skyboxLine(doc)).toEqual({ x0: -4096, y0: -4096, x1: 4096, y1: 4096 });
    expect(skyboxSpec(doc)).toEqual(spec);
    expect(made.solids.length).toBeGreaterThan(20);
    expect(made.entities.some((e) => e.get('modelscale') === '16')).toBe(true);
    // The map's own edge is still what it was, and only what was generated is counted as generated.
    expect(mapLine(doc)).toEqual(skyboxLine(doc));
    expect(generatedScenery(doc).solids.length).toBe(made.solids.length);
  });

  it('is shrunk to a sixteenth in a room under the map for the compile', () => {
    const doc = map();
    addSkybox(doc, spec);
    const full = bounds(doc);
    const out = compiledSkybox(doc.serialize())!;
    const small = VmfDocument.parse(out.vmf);
    const camera = small.entities.find((e) => e.classname === 'sky_camera')!;
    expect(camera.get('scale')).toBe('16');
    expect(skyboxLine(small)).toBeNull();
    expect(camera.origin!.z).toBeLessThan(-1000);
    // Nothing is left out past the map's edge: what was 6144 beyond it now lies within the sky room.
    expect(full.max.x).toBeGreaterThan(9000);
    expect(bounds(small).max.x).toBeLessThanOrEqual(4096);
    const card = small.entities.find((e) => /card_cluster/.test(e.get('model') ?? ''))!;
    expect(card.get('modelscale')).toBeUndefined();
    expect(Math.abs(card.origin!.y)).toBeLessThan(800);
  });

  it('keeps a hand-made brush past the edge as scenery, and leaves a map without a skybox alone', () => {
    const doc = map();
    expect(compiledSkybox(doc.serialize())).toBeNull();
    addSkybox(doc, { sides: { n: 'none', e: 'none', s: 'none', w: 'none' }, seed: 1 });
    doc.addSolid(solidNode(doc, boxFaces(new Vector3(6000, 0, 0), new Vector3(6512, 512, 640), 'CONCRETE/CONCRETEWALL001A')));
    expect(compiledSkybox(doc.serialize())!.note).toContain('1 brushes');
  });
});
