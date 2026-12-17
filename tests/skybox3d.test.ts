import { describe, expect, it } from 'vitest';
import { Box3, Vector3 } from 'three';
import { VmfDocument } from '../src/vmf/map.ts';
import { buildBrushFaces } from '../src/geom/brush.ts';
import { boxFaces, solidNode } from '../src/edit/brushes.ts';
import { addSkybox, compiledSkybox, generatedScenery, isSceneryBrush, mapLine, skyboxLine, skyboxSpec, type SkyboxSpec } from '../src/gen/skybox3d.ts';
import { mapShapes } from '../src/minimap/mapShapes.ts';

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
    // Nothing is left out past the map's edge: what was 24,576 beyond it now lies within the sky room.
    expect(full.max.x).toBeGreaterThan(9000);
    expect(bounds(small).max.x).toBeLessThanOrEqual(4096);
    const model = small.entities.find((e) => e.classname === 'prop_static' && /skybox|short_building|long_building|row_industrial/.test(e.get('model') ?? ''))!;
    expect(model).toBeTruthy();
    expect(model.get('modelscale')).toBeUndefined();
    expect(Math.abs(model.origin!.y)).toBeLessThan(1500);
  });

  it('keeps a hand-made brush past the edge as scenery, and leaves a map without a skybox alone', () => {
    const doc = map();
    expect(compiledSkybox(doc.serialize())).toBeNull();
    addSkybox(doc, { sides: { n: 'none', e: 'none', s: 'none', w: 'none' }, seed: 1 });
    doc.addSolid(solidNode(doc, boxFaces(new Vector3(6000, 0, 0), new Vector3(6512, 512, 640), 'CONCRETE/CONCRETEWALL001A')));
    expect(compiledSkybox(doc.serialize())!.note).toContain('1 brushes');
  });

  it('reaches a massive horizon with backdrop cards and skybox building landmarks', () => {
    const doc = map();
    const huge: SkyboxSpec = { sides: { n: 'forest', e: 'city', s: 'coast', w: 'city' }, seed: 4 };
    const made = addSkybox(doc, huge)!;
    const materials = made.solids.map((s) => s.sides.map((x) => x.material.toLowerCase()).join(' '));
    expect(materials.some((m) => m.includes('nature/mountainrange_far_02'))).toBe(true);
    expect(materials.some((m) => m.includes('pg_tex/pg_forest/pg_bg_forest'))).toBe(true);
    expect(materials.some((m) => m.includes('nature/trees_skybox01'))).toBe(true);
    expect(materials.some((m) => m.includes('effects/building_card01'))).toBe(true);
    const models = made.entities.map((e) => e.get('model') ?? '');
    expect(models.some((m) => /project_building02_skybox/.test(m))).toBe(true);
    expect(models.some((m) => /refinery_0[15]_skybox/.test(m))).toBe(true);
    expect(models.some((m) => /radio_antenna01_skybox/.test(m))).toBe(true);
    // (Huge map-scale buildings are not skybox models and must not be blown up 16x.)
    expect(models.some((m) => /row_res|row_corner|factory_skybox001a/.test(m))).toBe(false);
    // Keep built blocks at street/skyline scale rather than towers (backdrop mountain cards may be higher).
    const facades = /^building_template\//i;
    const built = made.solids.filter((s) => s.sides.some((x) => facades.test(x.material)));
    expect(built.length).toBeGreaterThan(20);
    const top = Math.max(...built.flatMap((s) => buildBrushFaces(s).flatMap((f) => f.verts.map((v) => v.z))));
    expect(top).toBeLessThan(4200);
    // Far beyond the old 6,144-unit edge, so the compiled sky room still has distance in it.
    expect(bounds(doc).max.x).toBeGreaterThan(25000);
    // Everything generated lies past the line, the map tools keep framing only the playable map, and the compile keeps
    // the skybox models (no ordinary props are lost).
    const line = skyboxLine(doc)!;
    expect(made.solids.every((s) => isSceneryBrush(line, s))).toBe(true);
    expect(mapShapes(doc).bounds).toEqual(line);
    const out = compiledSkybox(doc.serialize())!;
    expect(out.note).toContain('models shrunk');
    expect(out.note).not.toContain('left out');
  });

  it('stands the backdrop cards on one round ring, facing the middle across every style', () => {
    const doc = map();
    const made = addSkybox(doc, { sides: { n: 'forest', e: 'city', s: 'coast', w: 'forest' }, seed: 5 })!;
    const far = made.solids.filter((s) => s.sides.some((x) => /mountainrange_far_02/i.test(x.material)));
    expect(far.length).toBe(40); // Two concentric rings (16 far panels and 24 nearer ridge panels) all the way round.
    const offsets: number[] = [];
    let turned = 0;
    for (const s of far) {
      const box = new Box3();
      for (const f of buildBrushFaces(s)) for (const v of f.verts) box.expandByPoint(v);
      const center = box.getCenter(new Vector3());
      const angle = Math.atan2(center.y, center.x);
      // Distance past the square map's edge (test map is -4096..4096), which should match around the ring.
      offsets.push(Math.hypot(center.x, center.y) - 4096 / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))));
      // The broad face looking at the middle has a horizontal normal pointing back along the ray.
      const inward = buildBrushFaces(s).some((f) => {
        const n = f.plane.normal;
        return Math.abs(n.z) < 0.01 && (-n.x * center.x - n.y * center.y) / Math.hypot(center.x, center.y) > 0.98;
      });
      expect(inward).toBe(true);
      if (Math.abs(center.x) > 1 && Math.abs(center.y) > 1) turned++;
    }
    expect(turned).toBe(far.length); // Fan around the map rather than sitting on four flat walls.
    expect(Math.min(...offsets)).toBeGreaterThan(12000);
  });
});
