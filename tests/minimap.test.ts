import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VmfDocument } from '../src/vmf/map.ts';
import { frameOf, mergeRes, overviewVmt, toPixel, writeVtf } from '../src/minimap/frame.ts';
import { mapShapes, surfaceOf, hull2 } from '../src/minimap/mapShapes.ts';
import { overviewJson, overviewSmd } from '../src/minimap/exports.ts';
import { sectors, zoneColour, zoneKey } from '../src/minimap/looks.ts';
import { parseVtf } from '../src/assets/vtf.ts';
import { writeMinimap, minimapState } from '../server/minimap.ts';

/** A box brush as VMF text. */
function box(id: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, material: string): string {
  const p = (a: number, b: number, c: number) => `(${a} ${b} ${c})`;
  const planes = [
    [p(x0, y1, z1), p(x1, y1, z1), p(x1, y0, z1)], [p(x0, y0, z0), p(x1, y0, z0), p(x1, y1, z0)],
    [p(x0, y1, z1), p(x0, y0, z1), p(x0, y0, z0)], [p(x1, y1, z0), p(x1, y0, z0), p(x1, y0, z1)],
    [p(x1, y1, z1), p(x0, y1, z1), p(x0, y1, z0)], [p(x1, y0, z0), p(x0, y0, z0), p(x0, y0, z1)],
  ];
  return `solid\n{\n"id" "${id}"\n${planes.map((q, i) => `side\n{\n"id" "${id * 10 + i}"\n"plane" "${q.join(' ')}"\n"material" "${material}"\n"uaxis" "[1 0 0 0] 0.25"\n"vaxis" "[0 -1 0 0] 0.25"\n}\n`).join('')}}\n`;
}
const map = () => VmfDocument.parse(`world\n{\n"id" "1"\n"classname" "worldspawn"\n${box(2, -1024, -1024, -16, 1024, 1024, 0, 'CONCRETE/CONCRETEFLOOR033A')}${box(3, 0, 0, 0, 256, 256, 384, 'BRICK/BRICKWALL001A')}}\nentity\n{\n"id" "4"\n"classname" "trigger_capture_area"\n"control_point" "cp1"\n${box(5, -512, -512, 0, -256, -256, 128, 'TOOLS/TOOLSTRIGGER')}}\n`);

describe('minimap', () => {
  it('reads ground, buildings and capture areas from a map', () => {
    const m = mapShapes(map());
    expect(m.bounds).toEqual({ x0: -1024, y0: -1024, x1: 1024, y1: 1024 });
    expect(m.ground).toBe(0);
    expect(m.blocks).toHaveLength(1);
    expect(m.blocks[0].top).toBe(384);
    expect(m.zones.map((z) => z.name)).toEqual(['cp1']);
    expect(m.faces.some((f) => f.surface === 'road')).toBe(true);
  });
  it('knows surfaces by material', () => {
    expect(surfaceOf('NATURE/WATER_CANALS03')).toBe('water');
    expect(surfaceOf('NATURE/BLENDGRASSDIRT01A')).toBe('grass');
    expect(surfaceOf('CONCRETE/CONCRETEFLOOR027A')).toBe('paved');
    expect(hull2([[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]])).toHaveLength(4);
  });
  it('centres the image on the bounds and maps the world to pixels', () => {
    const f = frameOf({ x0: -1000, y0: -500, x1: 3000, y1: 500 });
    const to = toPixel(f);
    expect(to(1000, 0)[0]).toBeCloseTo(512, 0);
    expect(to(1000, 0)[1]).toBeCloseTo(512, 0);
    expect(to(-1000, 0)[0]).toBeGreaterThan(0);
    expect(to(3000, 0)[0]).toBeLessThan(1024);
  });
  it('keeps what a .res already says', () => {
    const f = { posX: -100, posY: 200, scale: 8, size: 1024 };
    const out = mergeRes('"sp_x"\n{\n"name" "My mission"\n"scale" "16"\n"fow_a" "0.5"\n}\n', 'sp_x', f);
    expect(out).toContain('"name"\t"My mission"');
    expect(out).toContain('"scale"\t"8"');
    expect(out).not.toContain('"16"');
    expect(out).toContain('"fow_a"\t"0.5"');
    expect(out).toContain('"pos_x"\t"-100"');
  });
  it('writes a VTF the editor reads back', () => {
    const rgba = new Uint8Array(8 * 8 * 4).map((_, i) => [10, 20, 30, 255][i % 4]);
    const vtf = writeVtf(rgba, 8, 8);
    const img = parseVtf(vtf.buffer as ArrayBuffer)!;
    expect([img.width, img.height]).toEqual([8, 8]);
  });
  it('exports outlines and a model source', () => {
    const m = mapShapes(map());
    const j = JSON.parse(overviewJson('x', m));
    expect(j.buildings).toHaveLength(1);
    expect(j.zones).toHaveLength(1);
    const s = overviewSmd(m, 'mat');
    expect(s.triangles).toBeGreaterThan(10);
    expect(s.smd.startsWith('version 1')).toBe(true);
  });
  it('never replaces a minimap it did not make unless told to, and backs it up', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mm-'));
    try {
      const files = { vtf: Buffer.from('new'), vmt: overviewVmt('m'), res: '"m"\n{\n}\n' };
      mkdirSync(join(dir, 'materials', 'overviews'), { recursive: true });
      writeFileSync(join(dir, 'materials', 'overviews', 'm.vtf'), 'hand painted');
      expect(() => writeMinimap(dir, 'm', files)).toThrow('exists');
      writeMinimap(dir, 'm', files, true);
      expect(readFileSync(join(dir, 'materials', 'overviews', 'm.vtf.bak'), 'utf8')).toBe('hand painted');
      expect(minimapState(dir, 'm').ours).toBe(true);
      writeMinimap(dir, 'm', files);
      expect(existsSync(join(dir, 'maps', 'm.res'))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('minimap looks', () => {
  it('names capture points by their number, or what the mapper wrote', () => {
    expect(zoneKey('cp_6')).toBe('06');
    expect(zoneKey('centre')).toBe('centre');
    const m = mapShapes(map());
    expect(sectors(m).map((s) => s.n)).toEqual(['01']);
    expect(sectors(m, { '01': 'Rail yard' }).map((s) => s.n)).toEqual(['Rail yard']);
  });
  it('mixes the zone colour lighter and darker', () => {
    const z = zoneColour('#804000');
    expect(z(1)).toBe('rgba(128,64,0,1)');
    expect(z(0.5, -0.5)).toBe('rgba(64,32,0,0.5)');
    expect(z(1, 1)).toBe('rgba(255,255,255,1)');
  });
});
