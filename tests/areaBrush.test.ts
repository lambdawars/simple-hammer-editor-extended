import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { buildAreaBrush, commitAreaBrush } from '../src/gen/areaBrush.ts';
import { solidBounds } from '../src/edit/brushes.ts';
import { WORLD_STYLES } from '../src/gen/worldStyles.ts';
import { stubEditor } from './stubEditor.ts';

describe('area brush', () => {
  it('offers forest, landscape, city and the other world brushes', () => {
    const ids = WORLD_STYLES.map((s) => s.id);
    expect(ids).toContain('forest');
    expect(ids).toContain('landscape');
    expect(ids).toContain('city-grid');
    expect(ids).toContain('village');
    expect(ids).toContain('combine');
    expect(ids).toContain('xen');
  });

  it('builds a forest patch with real props and a circle footprint', () => {
    const result = buildAreaBrush('forest', 12, 1);
    expect(result.shape).toBe('circle');
    expect(result.shapes.length).toBeGreaterThan(0);
    expect(result.doc.entities.length).toBeGreaterThan(0);
    // Every 2D shape is inside the rounded footprint (with a little room for model bounds).
    for (const s of result.shapes) {
      expect(Math.hypot((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2)).toBeLessThanOrEqual(result.half + 128);
    }
  });

  it('builds a village with buildings and without a surrounding ring of trees', () => {
    const result = buildAreaBrush('village', 16, 1);
    const tallBuilding = result.doc.entities.some((e) => e.classname === 'func_detail'
      && e.solids.some((s) => { const b = solidBounds(s); return b.max.z - b.min.z > 80; }));
    expect(tallBuilding).toBe(true);
    const trees = result.doc.entities.filter((e) => /tree|pine|foliage/i.test(e.get('model') ?? ''));
    expect(trees.length).toBeLessThan(80);
    const outside = result.shapes.some((s) => Math.abs(s.x0) > result.half + 128 || Math.abs(s.x1) > result.half + 128);
    expect(outside).toBe(false);
  });

  it('builds a city patch with actual world brush geometry', () => {
    const result = buildAreaBrush('city-grid', 12, 1);
    expect(result.shape).toBe('circle');
    expect(result.doc.allSolids().length).toBeGreaterThan(0);
    expect(result.shapes.length).toBeGreaterThan(0);
  });

  it('every world style uses the same round footprint', () => {
    for (const style of WORLD_STYLES) {
      const result = buildAreaBrush(style.id, 12, 1);
      expect(result.shape).toBe('circle');
    }
  });

  it('the smallest village brush still creates buildings', () => {
    // The UI minimum is 40 m, which rounds to 16 cells.
    for (const seed of [1, 2, 3, 7, 11]) {
      const result = buildAreaBrush('village', 16, seed);
      const building = result.doc.entities.some((e) => e.classname === 'func_detail'
        && e.solids.some((s) => solidBounds(s).max.z - solidBounds(s).min.z > 80));
      expect(building).toBe(true);
    }
  });

  it('keeps landscape and Xen props on the ground', () => {
    // These styles generate raised levels on the full map, but an area patch has no displacement terrain to stand on.
    for (const style of ['landscape', 'xen'] as const) {
      for (const seed of [1, 2, 3]) {
        const result = buildAreaBrush(style, 16, seed);
        expect(result.doc.entities.length).toBeGreaterThan(0);
        for (const e of result.doc.entities) {
          const z = e.solids.length
            ? Math.min(...e.solids.map((s) => solidBounds(s).min.z))
            : (e.origin?.z ?? 0);
          expect(z, `${style} seed ${seed} ${e.classname}`).toBeLessThan(32);
        }
      }
    }
  });

  it('commits as one undo step', () => {
    const editor = stubEditor();
    const result = buildAreaBrush('forest', 10, 1);
    const beforeSolids = editor.doc.allSolids().length;
    const beforeEntities = editor.doc.entities.length;
    const made = commitAreaBrush(editor, result, new Vector3(512, 256, 0));
    expect(made.entities).toBeGreaterThan(0);
    expect(editor.doc.entities.length).toBeGreaterThan(beforeEntities);
    editor.history.undo();
    expect(editor.doc.allSolids().length).toBe(beforeSolids);
    expect(editor.doc.entities.length).toBe(beforeEntities);
  });
});
