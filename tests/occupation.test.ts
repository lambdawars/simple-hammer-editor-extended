import { describe, expect, it } from 'vitest';
import { VmfDocument } from '../src/vmf/map.ts';
import { buildBrushFaces } from '../src/geom/brush.ts';
import { buildPoi, POI_TYPES } from '../src/gen/poi/registry.ts';
import { modelFootprint } from '../src/gen/poi/kit.ts';
import { MODEL_BOUNDS } from '../src/gen/poi/models.ts';
import '../src/gen/poi/catalogue.ts';
import type { PoiSpec } from '../src/gen/poi/types.ts';

/** Every value a parameter offers. */
const choices = (p: { type: string; default: unknown; options?: { value: string }[] }): unknown[] =>
  p.type === 'check' ? [true, false] : p.options ? p.options.map((o) => o.value) : [1, 4];

const combos = (params: { key: string; type: string; default: unknown; options?: { value: string }[] }[]) =>
  params.reduce<Record<string, unknown>[]>((all, p) => all.flatMap((c) => choices(p).map((v) => ({ ...c, [p.key]: v }))), [{}]);

describe('Combine occupation structures', () => {
  const types = POI_TYPES.filter((t) => t.id.startsWith('cmb-'));

  it('are all listed', () => {
    expect(types.map((t) => t.id).sort()).toEqual(['cmb-cells', 'cmb-gate', 'cmb-shield', 'cmb-slab', 'cmb-tower', 'cmb-watch']);
  });

  for (const type of types) {
    it(`${type.label}: every setting at every size is valid, inside its rectangle and keeps its lanes clear`, () => {
      for (const params of combos(type.params)) {
        for (const [w, d] of [type.minSize, type.defaultSize, type.maxSize]) {
          const doc = VmfDocument.empty();
          const out = buildPoi(doc, { type: type.id, uid: 'a', seed: 5, rect: { x0: 0, y0: 0, x1: w, y1: d }, rotation: 0, z: 0, landscape: type.landscapes[0], params } as PoiSpec);
          const what = `${JSON.stringify(params)} ${w}x${d}`;
          expect(out.detail.length, what).toBeGreaterThan(0);
          const solids = [...out.detail, ...out.world, ...out.entities.flatMap((e) => e.solids ?? [])];
          for (const node of solids) {
            const faces = buildBrushFaces(doc.addSolid(node));
            expect(faces.length, what).toBeGreaterThanOrEqual(5);
            // (flared feet and rib ends may reach a little past the edge)
            for (const f of faces) for (const v of f.verts) {
              expect(v.x >= -48 && v.x <= w + 48 && v.y >= -48 && v.y <= d + 48, `${what} brush at ${v.toArray().map(Math.round)}`).toBe(true);
            }
          }
          expect(out.routes.length, what).toBeGreaterThan(0);
          for (const e of out.entities) {
            if (!e.keys.model) continue;
            const model = e.keys.model.replace(/^models\//, '').replace(/\.mdl$/, '');
            expect(MODEL_BOUNDS[model], model).toBeTruthy();
            const fp = modelFootprint(model, e.origin!.x, e.origin!.y, Number(e.keys.angles.split(' ')[1]));
            for (const r of out.routes) {
              expect(fp.x0 < r.x1 - 4 && fp.x1 > r.x0 + 4 && fp.y0 < r.y1 - 4 && fp.y1 > r.y0 + 4, `${what} ${model} on a lane`).toBe(false);
            }
          }
        }
      }
    }, 60000);
  }
});
