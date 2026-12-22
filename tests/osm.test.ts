import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILDING_BUDGET, fitRect, layoutFromOsm, parseOsm, rectsOf, UNITS_PER_METRE } from '../src/layout/osm.ts';
import { areaAt } from '../src/layout/model.ts';
import { emptyLayout, roadsOf, resize } from '../src/layout/model.ts';
import { grow } from '../src/layout/fill.ts';
import { buildable } from '../src/layout/build.ts';

const SAMPLE = `<?xml version="1.0"?><osm><bounds minlat="10.0" minlon="20.0" maxlat="10.002" maxlon="20.002"/>
<node id="1" lat="10.0005" lon="20.0005"/><node id="2" lat="10.0005" lon="20.0007"/><node id="3" lat="10.0007" lon="20.0007"/><node id="4" lat="10.0007" lon="20.0005"/>
<node id="5" lat="10.0" lon="20.0"/><node id="6" lat="10.002" lon="20.003"/>
<way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="building" v="house"/></way>
<way id="11"><nd ref="5"/><nd ref="6"/><tag k="highway" v="residential"/></way>
<way id="12"><nd ref="5"/><nd ref="6"/><tag k="highway" v="footway"/></way>
</osm>`;

describe('OpenStreetMap import', () => {
  it('reads buildings and roads, leaving out footpaths', () => {
    const d = parseOsm(SAMPLE);
    expect(d.buildings).toHaveLength(1);
    expect(d.roads).toHaveLength(1);
    expect(d.bounds.maxlon).toBeCloseTo(20.002);
  });
  it('fits a turned rectangle round a shape', () => {
    const c = Math.cos(0.5), s = Math.sin(0.5);
    const r = fitRect([[0, 0], [10, 0], [10, 4], [0, 4]].map(([x, y]): [number, number] => [x * c - y * s + 3, x * s + y * c - 2]));
    expect(r.w).toBeCloseTo(10); expect(r.d).toBeCloseTo(4); expect(r.angle).toBeCloseTo(0.5);
  });
  it('makes a layout that stands as it was imported', () => {
    const from = emptyLayout(12288, 5), l = layoutFromOsm(parseOsm(SAMPLE), from);
    expect(l.imported?.buildings).toHaveLength(1);
    expect(roadsOf(l)).toHaveLength(1);
    expect(buildable(l)).toBe(true);
    const g = grow(l);
    expect(g.buildings).toHaveLength(1);
    expect(g.roads).toHaveLength(1);
    const big = resize(l, 16384);
    expect(big.imported!.buildings[0].x).toBeCloseTo(l.imported!.buildings[0].x * (16384 / l.size));
  });
  const file = 'C:/lambda wars/osm/map.osm';
  it.skipIf(!existsSync(file))('imports a real neighbourhood', () => {
    const d = parseOsm(readFileSync(file, 'utf8'));
    const l = layoutFromOsm(d, emptyLayout(12288, 5));
    const g = grow(l);
    console.log(l.imported!.note, 'size', l.size, 'points', l.points.length, 'grown buildings', g.buildings.length, 'walls', g.walls.length);
    expect(l.imported!.buildings.length).toBeGreaterThan(40);
    expect(g.buildings.length).toBe(l.imported!.buildings.length);
    expect(l.points.length).toBeGreaterThan(2);
    expect(UNITS_PER_METRE).toBe(51.2);
  });
});

describe('building an imported place', () => {
  const file = 'C:/lambda wars/osm/map.osm';
  it.skipIf(!existsSync(file))('turns it into a map with its houses and capture points', async () => {
    const { buildMap } = await import('../src/layout/build.ts');
    const l = layoutFromOsm(parseOsm(readFileSync(file, 'utf8')), emptyLayout(12288, 5));
    const doc = buildMap(l, grow(l));
    const houses = doc.entities.filter((e) => e.classname === 'prop_static' || e.classname === 'func_detail').length;
    console.log('entities', doc.entities.length, 'solids', doc.allSolids().length, 'houses-ish', houses);
    expect(doc.allSolids().length).toBeGreaterThan(500);
    expect(doc.entities.some((e) => e.classname === 'control_point')).toBe(true);
  }, 120000);
});

/** A little place, in an .osm file: nodes laid out on a 0.0001 degree grid (about 9 by 11 metres). */
function osm(parts: { nodes: [string, number, number, string?][]; ways: string }, bounds = [10.0, 20.0, 10.004, 20.004]): string {
  const n = parts.nodes.map(([id, la, lo, tag]) => (tag ? `<node id="${id}" lat="${la}" lon="${lo}"><tag k="natural" v="${tag}"/></node>` : `<node id="${id}" lat="${la}" lon="${lo}"/>`)).join('');
  return `<osm><bounds minlat="${bounds[0]}" minlon="${bounds[1]}" maxlat="${bounds[2]}" maxlon="${bounds[3]}"/>${n}${parts.ways}</osm>`;
}
const box = (id: string, a: number, b: number, c: number, d: number, tags: string, base: number) =>
  ({ nodes: [[`${base}1`, a, b], [`${base}2`, a, d], [`${base}3`, c, d], [`${base}4`, c, b]] as [string, number, number][],
    way: `<way id="${id}"><nd ref="${base}1"/><nd ref="${base}2"/><nd ref="${base}3"/><nd ref="${base}4"/><nd ref="${base}1"/>${tags}</way>` });

describe('land, overlaps and size of what is imported', () => {
  it('splits an L shaped building into rectangles that follow it', () => {
    const ring: [number, number][] = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]];
    const rects = rectsOf(ring);
    expect(rects.length).toBeGreaterThanOrEqual(2);
    const covered = rects.reduce((a, r) => a + r.w * r.d, 0);
    expect(covered).toBeGreaterThan(0.85 * 500);
    expect(covered).toBeLessThan(1.1 * 500);
  });
  it('leaves out a part that lies in its building, and what is not worth entering', () => {
    const a = box('1', 10.001, 20.001, 10.0012, 20.0013, '<tag k="building" v="yes"/>', 10);
    const part = box('2', 10.0011, 20.0011, 10.0012, 20.0012, '<tag k="building:part" v="yes"/>', 20);
    const kiosk = box('3', 10.003, 20.003, 10.0031, 20.0031, '<tag k="building" v="kiosk"/>', 30);
    const d = parseOsm(osm({ nodes: [...a.nodes, ...part.nodes, ...kiosk.nodes], ways: a.way + part.way + kiosk.way }));
    const l = layoutFromOsm(d, emptyLayout(12288, 5));
    expect(l.imported!.buildings).toHaveLength(1);
  });
  it('turns water and a wood into areas, and keeps houses out of the water', () => {
    const lake = box('1', 10.0005, 20.0005, 10.0015, 20.0015, '<tag k="natural" v="water"/>', 10);
    const wood = box('2', 10.0016, 20.0005, 10.0022, 20.0015, '<tag k="natural" v="wood"/>', 20);
    const wet = box('3', 10.0008, 20.0008, 10.0009, 20.0009, '<tag k="building" v="house"/>', 30);
    const dry = box('4', 10.00155, 20.0006, 10.00165, 20.0007, '<tag k="building" v="house"/>', 40);
    const d = parseOsm(osm({ nodes: [...lake.nodes, ...wood.nodes, ...wet.nodes, ...dry.nodes], ways: lake.way + wood.way + wet.way + dry.way }));
    const l = layoutFromOsm(d, emptyLayout(12288, 5));
    const fills = new Set(l.cells.map((c) => l.areas.find((a) => a.id === c)?.fill));
    expect(fills.has('water')).toBe(true);
    expect(fills.has('woods')).toBe(true);
    expect(l.imported!.buildings).toHaveLength(1);
    const b = l.imported!.buildings[0];
    expect(areaAt(l, b.x, b.y).fill).not.toBe('water');
    expect(areaAt(l, b.x, b.y - 1500).fill).toBe('water');
  });
  it('keeps a pier dry over the water', () => {
    const sea = box('1', 10.0, 20.0, 10.004, 20.0018, '<tag k="natural" v="water"/>', 10);
    const home = box('3', 10.0021, 20.0019, 10.0023, 20.0021, '<tag k="building" v="house"/>', 30);
    const pier = '<way id="9"><nd ref="91"/><nd ref="92"/><tag k="man_made" v="pier"/></way>';
    const d = parseOsm(osm({ nodes: [...sea.nodes, ...home.nodes, ['91', 10.0022, 20.0019], ['92', 10.0022, 20.0011]], ways: sea.way + home.way + pier }));
    const l = layoutFromOsm(d, emptyLayout(12288, 5));
    const b = l.imported!.buildings[0];
    // West along the pier from the house: dry; beside it: water.
    expect(areaAt(l, b.x - 1500, b.y).fill).not.toBe('water');
    expect(areaAt(l, b.x - 1500, b.y + 900).fill).toBe('water');
  });
  it('reads a lake that is a relation with an island in it', () => {
    const outer = box('1', 10.0005, 20.0005, 10.0035, 20.0035, '', 10), inner = box('2', 10.0015, 20.0015, 10.0025, 20.0025, '', 20);
    const rel = '<relation id="9"><member type="way" ref="1" role="outer"/><member type="way" ref="2" role="inner"/><tag k="type" v="multipolygon"/><tag k="natural" v="water"/></relation>';
    const stub = box('3', 10.0001, 20.0001, 10.0002, 20.0002, '<tag k="building" v="house"/>', 30);
    const d = parseOsm(osm({ nodes: [...outer.nodes, ...inner.nodes, ...stub.nodes], ways: outer.way + inner.way + stub.way + rel }));
    expect(d.cover).toHaveLength(1);
    expect(d.cover[0].holes).toHaveLength(1);
  });
  it('makes the sea on the right of a coastline', () => {
    // A coastline running north along lon 20.0009; the sea is on its right (east).
    const coast = '<way id="7"><nd ref="1"/><nd ref="2"/><tag k="natural" v="coastline"/></way>';
    const home = box('3', 10.001, 20.0005, 10.0012, 20.0007, '<tag k="building" v="house"/>', 30);
    const home2 = box('4', 10.003, 20.0005, 10.0032, 20.0007, '<tag k="building" v="house"/>', 40);
    const d = parseOsm(osm({ nodes: [['1', 10.0, 20.00075], ['2', 10.004, 20.00075], ...home.nodes, ...home2.nodes], ways: coast + home.way + home2.way }));
    const l = layoutFromOsm(d, emptyLayout(12288, 5));
    const b = l.imported!.buildings[0];
    expect(areaAt(l, b.x - 600, b.y).fill).not.toBe('water');
    expect(areaAt(l, b.x + 1000, b.y).fill).toBe('water');
  });
  it('cuts a crowded place down to its middle, at real size', () => {
    let nodes: [string, number, number][] = [], ways = '';
    for (let i = 0; i < 18; i++) for (let j = 0; j < 18; j++) {
      const b = box(`w${i}_${j}`, 10.0004 + i * 0.00018, 20.0004 + j * 0.00018, 10.0004 + i * 0.00018 + 0.0001, 20.0004 + j * 0.00018 + 0.0001, '<tag k="building" v="yes"/>', Number(`${i}${String(j).padStart(2, '0')}`) + 1000);
      nodes = nodes.concat(b.nodes); ways += b.way;
    }
    const l = layoutFromOsm(parseOsm(osm({ nodes, ways })), emptyLayout(12288, 5));
    expect(l.imported!.buildings.length).toBeLessThanOrEqual(BUILDING_BUDGET);
    expect(l.imported!.note).toMatch(/of 324 buildings/);
  });
});

describe('fences, crop and detail', () => {
  const osm = (body: string) => `<?xml version="1.0"?><osm><bounds minlat="10" minlon="10" maxlat="10.004" maxlon="10.004"/>${body}</osm>`;
  const node = (id: number, la: number, lo: number) => `<node id="${id}" lat="${la}" lon="${lo}"/>`;
  const fence = (id: number, a: number, b: number) => `<way id="${id}"><nd ref="${a}"/><nd ref="${b}"/><tag k="barrier" v="fence"/></way>`;
  // A run of ten 3 m ways that meet end to end (30 m, kept as one line), and one lone 3 m way (dropped).
  const nodes = Array.from({ length: 11 }, (_, i) => node(i + 1, 10.002, 10.001 + i * 0.000027)).join('') + node(50, 10.003, 10.003) + node(51, 10.003, 10.003027) +
    node(60, 10.0015, 10.0015) + node(61, 10.0015, 10.0017) + node(62, 10.0017, 10.0017) + node(63, 10.0017, 10.0015);
  const house = '<way id="300"><nd ref="60"/><nd ref="61"/><nd ref="62"/><nd ref="63"/><nd ref="60"/><tag k="building" v="house"/></way>';
  const ways = Array.from({ length: 10 }, (_, i) => fence(100 + i, i + 1, i + 2)).join('') + fence(200, 50, 51);
  const data = parseOsm(osm(nodes + ways + house));
  it('keeps long joined fences, drops lone short ones, and none drops all', () => {
    const none = layoutFromOsm(data, emptyLayout(12288, 5), 'T', { fences: 'none' });
    const long = layoutFromOsm(data, emptyLayout(12288, 5), 'T', { fences: 'long' });
    expect(none.imported!.walls.length).toBe(0);
    expect(long.imported!.walls.length).toBeGreaterThan(0);
    // (The lone 3 m fence lies away from everything, so only the long line is left: all its pieces are at one height.)
    const ys = new Set(long.imported!.walls.map((w) => Math.round(w.a[1] / 10)));
    expect(ys.size).toBe(1);
  });
});
