import { describe, expect, it } from 'vitest';
import { VmfDocument } from '../src/vmf/map.ts';
import { buildGroundBudget } from '../src/gen/groundMesh.ts';
import { neighbourhoodNetwork } from '../src/examples/neighbourhood.ts';
import { CITY_GROUND, groundBrush, materialOf, surfaceMaterials } from '../src/gen/groundBuild.ts';

const doc = () => VmfDocument.parse('');

describe('street textures and scale', () => {
  const net = neighbourhoodNetwork();
  const g = buildGroundBudget(net);

  it('a chosen texture replaces the preset\'s (and its condition variants); driveways follow the pavement', () => {
    const m = surfaceMaterials('city', { textures: { road: 'STONE/STONEFLOOR006A', pavement: 'BRICK/BRICKFLOOR001A' } });
    expect(m.road).toBe('STONE/STONEFLOOR006A');
    expect(m.driveway).toBe('BRICK/BRICKFLOOR001A');
    expect(m.kerb).toBe(CITY_GROUND.kerb);
    for (const p of g.patches.filter((q) => q.kind === 'road')) expect(materialOf(p, m)).toBe('STONE/STONEFLOOR006A');
    expect(surfaceMaterials('city', {})).toBe(CITY_GROUND);
  });

  it('the scale changes how large the texture is drawn', () => {
    const p = g.patches.find((q) => q.kind === 'pavement')!;
    const u = (scale?: number) => {
      const r = groundBrush(doc(), p, surfaceMaterials('city', scale ? { texScale: { pavement: scale } } : {}));
      const side = r!.node.childrenNamed('side').find((x) => x.get('material') === CITY_GROUND.pavement)!;
      return parseFloat(side.get('uaxis')!.split(']')[1]);
    };
    expect(u(2)).toBeCloseTo(u() * 2, 5);
  });

  it('grass edge wear puts dirt in the alphas of lawn patches along the pavement only', () => {
    const alphas = (p: (typeof g.patches)[number], wear?: number) => {
      const r = groundBrush(doc(), p, surfaceMaterials('city', { edgeWear: wear }))!;
      const disp = r.node.childrenNamed('side').flatMap((x) => x.childrenNamed('dispinfo'))[0];
      return disp.child('alphas')!.items.flatMap((k) => ('value' in k ? String(k.value) : '').split(' ').map(Number));
    };
    const front = g.patches.find((q) => q.front && (q.kind === 'lot' || q.kind === 'verge'))!;
    const back = g.patches.find((q) => q.kind === 'lot' && !q.front)!;
    expect(front).toBeTruthy();
    expect(Math.max(...alphas(front))).toBe(0);
    const worn = alphas(front, 1);
    expect(Math.max(...worn)).toBeGreaterThan(50);
    expect(Math.max(...worn)).toBeLessThanOrEqual(255);
    expect(Math.max(...alphas(back, 1))).toBe(0);
  });
});
