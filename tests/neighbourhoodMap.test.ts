import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { buildGroundDocument } from '../src/gen/groundMap.ts';
import { METRO_GROUND } from '../src/gen/groundBuild.ts';
import { neighbourhoodNetwork } from '../src/examples/neighbourhood.ts';
import { buildBrushFaces } from '../src/geom/brush.ts';
import { buildDisplacement } from '../src/geom/displacement.ts';
import { MAX_OVERLAYS } from '../src/edit/overlays.ts';
import { parseNote } from '../src/gen/groundDetail.ts';

describe('the neighbourhood map', () => {
  const map = buildGroundDocument(neighbourhoodNetwork());

  it('is displacement brushes that read back as displacements, with the heights the patches asked for', () => {
    const solids = map.doc.allSolids();
    expect(solids.length).toBe(map.brushes);
    expect(solids.every((s) => s.isDisplacement)).toBe(true);
    let low = Infinity, high = -Infinity;
    for (const s of solids) {
      const face = buildBrushFaces(s).find((f) => f.side.dispinfo)!;
      const grid = buildDisplacement(face, face.side.dispinfo!)!;
      expect(grid.size).toBe(9);
      for (const p of grid.positions) { low = Math.min(low, p.z); high = Math.max(high, p.z); }
    }
    // The roads lie at 0 (crowned a little higher between junctions), the pavements 8 above, the lots rising from there by 12.
    expect(low).toBeCloseTo(0, 5);
    expect(high).toBeCloseTo(8 + 12, 3);
    const crowned = solids.some((s) => buildBrushFaces(s).some((f) => f.side.dispinfo && buildDisplacement(f, f.side.dispinfo)!.positions.some((p) => p.z > 0.5 && p.z < 2.01)));
    expect(crowned).toBe(true);
  });

  it('lays one asphalt over every road, projected on the world so it runs on across patches, and keeps lots green', () => {
    const mats = new Map<string, number>();
    for (const s of map.doc.allSolids()) for (const sd of s.sides) mats.set(sd.material, (mats.get(sd.material) ?? 0) + 1);
    expect(mats.get('CONCRETE/CONCRETEFLOOR033A')).toBeGreaterThan(100);
    expect(mats.get('CONCRETE/CONCRETEFLOOR033B')).toBeUndefined();
    expect(mats.get('CONCRETE/CONCRETEFLOOR033C')).toBeUndefined();
    expect(mats.get('NATURE/BLENDGRASSDIRT01A')).toBeGreaterThan(300);
    // A road patch's u axis is the world's x: no two roads' textures turn against each other.
    const road = map.doc.allSolids().flatMap((s) => s.sides).filter((sd) => sd.material === 'CONCRETE/CONCRETEFLOOR033A');
    expect(new Set(road.map((sd) => sd.node.get('uaxis')?.split(' ').slice(0, 3).join(' '))).size).toBe(1);
  });

  it('has no sidewalk overlays by default: sidewalks are displacement bands in one of the game\'s concrete floors, with the kerb as the first few units', () => {
    expect(map.doc.entities.filter((e) => e.classname === 'info_overlay' && e.get('she_marking') === 'sidewalk')).toHaveLength(0);
    const mats = new Map<string, number>();
    for (const s of map.doc.allSolids()) for (const sd of s.sides) mats.set(sd.material, (mats.get(sd.material) ?? 0) + 1);
    expect(mats.get('CONCRETE/CONCRETEFLOOR036A')).toBeGreaterThan(100);
    expect(mats.get('CONCRETE/CONCRETEFLOOR027A')).toBeUndefined();
  });

  it('rises from the pavement: the ground a little above it, gradually, flat in the middle of a block', () => {
    const lots = map.result.patches.filter((p) => p.kind === 'lot' || p.kind === 'core');
    const heights = lots.flatMap((p) => p.z);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(8);
    expect(Math.max(...heights)).toBeCloseTo(20, 3);
    // Neighbours agree on the ground they share: every patch of one block has the height of a smooth function of where it is.
    expect(lots.every((p) => p.heightAt && p.z.every((z, i) => Math.abs(z - p.heightAt!(p.corners[i].x, p.corners[i].y)) < 1e-6))).toBe(true);
  });

  it('keeps a verge: a narrow strip of each lot beside the pavement, a displacement of its own', () => {
    const verges = map.result.patches.filter((p) => p.kind === 'verge');
    expect(verges.length).toBeGreaterThan(100);
    // About 48 units wide across the street (its short side), and the same ground and height as the lot.
    const width = (p: (typeof verges)[number]) => Math.min(...p.corners.map((c, i) => c.distanceTo(p.corners[(i + 1) % 4])));
    expect(verges.every((p) => width(p) < 100)).toBe(true);
    // It starts at the pavement's height and climbs with the lot.
    expect(verges.every((p) => Math.min(...p.z) >= 8 && Math.max(...p.z) <= 20.01)).toBe(true);
    expect(verges.some((p) => Math.min(...p.z) === 8)).toBe(true);
  });

  it('paints and wears the roads with the game\'s own textures, inside the engine\'s overlay limit', () => {
    const overlays = map.doc.entities.filter((e) => e.classname === 'info_overlay');
    expect(overlays.length).toBe(map.overlays);
    expect(overlays.length).toBeLessThan(MAX_OVERLAYS);
    const kinds = new Set(overlays.map((e) => e.get('she_marking')));
    for (const k of ['double', 'dash', 'crosswalk', 'manhole', 'stain', 'crack', 'scuff']) expect(kinds.has(k), k).toBe(true);
    // No drains or gutter dirt (they read wrongly), and none of the editor's own overlays.
    for (const k of ['drain', 'dirt', 'sidewalk']) expect(kinds.has(k), k).toBe(false);
    // Only materials that ship with the game (overlays/ and decals/), never anything the editor made.
    const known = new Set(['overlays/garagegroundmarking01g', 'decals/decalstreet008a', 'overlays/utility_holecover01', 'overlays/dirtartifacts01a', 'overlays/dirtartifacts02a', 'overlays/concreteartifacts01a', 'overlays/stains_05b', 'overlays/stains_05c', 'overlays/stain_04', 'overlays/dirt01a', 'decals/decaltiremark001a', 'decals/decal_skidmark02']);
    for (const o of overlays) expect(known.has(o.get('material')!), o.get('material')).toBe(true);
  });

  it('wears a street by its condition: nothing on a new one, most on a poor one, and the detail can be switched off', () => {
    const net = neighbourhoodNetwork();
    const by = (cond: 'new' | 'worn' | 'poor') => {
      const n = neighbourhoodNetwork();
      for (const e of n.edges) { e.condition = cond; e.repaves = undefined; }
      const d = buildGroundDocument(n).doc.entities.filter((e) => e.classname === 'info_overlay');
      return (k: string) => d.filter((e) => e.get('she_marking') === k).length;
    };
    const fresh = by('new'), worn = by('worn'), poor = by('poor');
    const wearOf = (f: (k: string) => number) => f('crack') + f('stain') + f('scuff');
    expect(wearOf(fresh)).toBe(0);
    expect(wearOf(worn)).toBeGreaterThan(0);
    expect(wearOf(poor)).toBeGreaterThan(wearOf(worn));
    // A poor street's centre dashes are partly worn away.
    expect(poor('dash')).toBeLessThan(fresh('dash'));
    const count = (detail: NonNullable<ReturnType<typeof neighbourhoodNetwork>['detail']>) => {
      const d = buildGroundDocument({ ...net, detail }).doc.entities.filter((e) => e.classname === 'info_overlay');
      return (k: string) => d.filter((e) => e.get('she_marking') === k).length;
    };
    expect(wearOf(count({ wear: 0 }))).toBe(0);
    const bare = count({ paint: false, manholes: false, wear: 0 });
    for (const k of ['dash', 'double', 'crosswalk', 'manhole', 'crack', 'stain', 'scuff']) expect(bare(k), k).toBe(0);
  });

  it('notes every street: its condition and the brushes of its bands', () => {
    const notes = map.doc.entities.filter((e) => e.get('she_ground')).map((e) => parseNote(e.get('she_ground')!)!);
    expect(notes.length).toBe(map.notes);
    expect(notes.find((n) => n.name === 'Halton St')!.condition).toBe('new');
    expect(notes.find((n) => n.name === 'Sumiya Dr west')!.condition).toBe('poor');
    const ids = new Set(map.doc.allSolids().map((s) => Number(s.node.get('id'))));
    for (const n of notes) {
      expect(n.road.length).toBeGreaterThan(0);
      for (const id of [...n.road, ...n.kerb, ...n.pavement, ...n.lot]) expect(ids.has(id)).toBe(true);
    }
  });

  it('uses the metro textures on request', () => {
    const metro = buildGroundDocument(neighbourhoodNetwork(), { materials: METRO_GROUND, markings: false });
    const mats = new Set(metro.doc.allSolids().flatMap((s) => s.sides.map((sd) => sd.material)));
    expect(mats.has('CONCRETE/CONCRETEFLOOR039A')).toBe(true);
    expect(metro.overlays).toBe(0);
  });

  // BUILD_MAP=1 npx vitest run tests/neighbourhoodMap.test.ts writes maps/neighbourhood_ground_test.vmf (BUILD_MAP=metro for its textures).
  it.skipIf(!process.env.BUILD_MAP)('writes maps/neighbourhood_ground_test.vmf', () => {
    const out = buildGroundDocument(neighbourhoodNetwork(), { materials: process.env.BUILD_MAP === 'metro' ? METRO_GROUND : undefined });
    fs.writeFileSync(new URL('../maps/neighbourhood_ground_test.vmf', import.meta.url), out.doc.serialize());
    expect(out.brushes).toBeGreaterThan(1000);
  });
});

describe('street dressing', () => {
  it('lays lamp posts, trees, parked cars and bins on the ground, clear of driveways and of each other', async () => {
    const { buildGroundBudget } = await import('../src/gen/groundMesh.ts');
    const { dressStreets, groundAt } = await import('../src/gen/streetDress.ts');
    const net = neighbourhoodNetwork();
    const result = buildGroundBudget(net);
    const props = dressStreets(net, result);
    const count = (k: string) => props.filter((p) => p.kind === k).length;
    expect(count('lamp')).toBeGreaterThan(10);
    expect(count('tree')).toBeGreaterThan(10);
    expect(count('car')).toBeGreaterThan(10);
    expect(count('bin')).toBeGreaterThan(3);
    for (const p of props) {
      const g = groundAt(result.patches, p.x, p.y);
      expect(g, `${p.kind} at ${p.x.toFixed(0)},${p.y.toFixed(0)} is over ground`).not.toBeNull();
      if (p.kind === 'car') expect(g!.patch.kind).toBe('road');
      else expect(g!.patch.kind).not.toBe('driveway');
    }
    // Each stands on the ground: its lowest point (from the model's bounds) is at the ground's height there, not sunk into it.
    const { MODEL_BOUNDS } = await import('../src/gen/poi/models.ts');
    for (const p of props) {
      const g = groundAt(result.patches, p.x, p.y)!, b = MODEL_BOUNDS[p.model];
      expect(b, p.model).toBeDefined();
      expect(Math.abs(p.z + b[2] - g.z)).toBeLessThan(3);
    }
    // No two cars overlap.
    const cars = props.filter((p) => p.kind === 'car');
    for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) expect(Math.hypot(cars[i].x - cars[j].x, cars[i].y - cars[j].y)).toBeGreaterThan(150);
    // The same network dresses the same way.
    expect(dressStreets(net, result)).toEqual(props);
    // Fewer lamps on a poor street than a new one of the same length (by the per-street counts).
    expect(dressStreets(net, result, { only: ['lamp'], amount: 2 }).length).toBeGreaterThan(count('lamp'));
  });

  it('can be customised: per kind, per street, models, sides, seed', async () => {
    const { buildGroundBudget } = await import('../src/gen/groundMesh.ts');
    const { dressStreets } = await import('../src/gen/streetDress.ts');
    const net = neighbourhoodNetwork();
    const result = buildGroundBudget(net);
    const base = dressStreets(net, result);
    const n = (ps: typeof base, k: string) => ps.filter((p) => p.kind === k).length;
    // A kind off, another doubled, another with its own models.
    const a = dressStreets({ ...net, dress: { kinds: { car: { off: true }, tree: { amount: 2 }, bin: { models: ['props_junk/trashdumpster01a_static'] } } } }, result);
    expect(n(a, 'car')).toBe(0);
    expect(n(a, 'tree')).toBeGreaterThan(n(base, 'tree') * 1.5);
    expect(a.filter((p) => p.kind === 'bin').every((p) => p.model === 'props_junk/trashdumpster01a_static')).toBe(true);
    expect(n(a, 'lamp')).toBe(n(base, 'lamp'));
    // One street left bare, the rest as before.
    const bare = net.edges.map((e, i) => (i === 4 ? { ...e, dress: { amount: 0 } } : e));
    const b = dressStreets({ ...net, edges: bare }, result);
    expect(b.filter((p) => p.edge === 4)).toHaveLength(0);
    expect(b.filter((p) => p.edge !== 4)).toEqual(base.filter((p) => p.edge !== 4));
    // Only one side; another seed gives another arrangement; one street laid again alone.
    const left = dressStreets(net, result, { sides: 'left' });
    expect(left.length).toBeLessThan(base.length * 0.7);
    expect(dressStreets(net, result, { seed: 7 })).not.toEqual(base);
    expect(dressStreets(net, result, { streets: [4] })).toEqual(base.filter((p) => p.edge === 4));
  });

  it('a generated map carries its street network, so the Streets tool can carry on from it', async () => {
    const { readStreets, streetMembers } = await import('../src/gen/streetStore.ts');
    const net = neighbourhoodNetwork();
    const { doc, brushes } = buildGroundDocument(net);
    const back = readStreets(doc);
    expect(back).toEqual(JSON.parse(JSON.stringify(net)));
    // The ids it lists are exactly the displacement brushes it made.
    expect(streetMembers(doc).solids).toHaveLength(brushes);
  });

  it('has road and sidewalk presets, all game textures, that change what the streets are made of', async () => {
    const { SURFACES } = await import('../src/gen/groundBuild.ts');
    expect(SURFACES.length).toBeGreaterThan(5);
    for (const p of SURFACES) for (const m of [p.materials.road, p.materials.kerb, p.materials.pavement]) expect(m).toMatch(/^(CONCRETE|STONE|BRICK)\//);
    const used = (id: string) => new Set(buildGroundDocument({ ...neighbourhoodNetwork(), surface: id }).doc.allSolids().flatMap((q) => q.sides.map((sd) => sd.material)));
    expect(used('brick').has('BRICK/BRICKFLOOR001A')).toBe(true);
    expect(used('setts').has('STONE/STONEFLOOR006A')).toBe(true);
    expect(used('city').has('CONCRETE/CONCRETEFLOOR036A')).toBe(true);
    expect(used('brick').has('CONCRETE/CONCRETEFLOOR036A')).toBe(false);
  });
});
