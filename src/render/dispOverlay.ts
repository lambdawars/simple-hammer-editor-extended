import { BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments } from 'three';
import type { Editor } from '../editor.ts';
import { readDisp, vertexPos, type Disp } from '../edit/terrain.ts';

/**
 * Shows which solids are displacements (terrain) and which are plain brushes: every displacement patch is drawn with
 * its outline in a strong colour and its vertex grid in a fainter one, over the surface. Off by default; the "Show"
 * menu's Displacements toggle. Many patches (more than `GRID_LIMIT`) draw outlines only, to keep it cheap.
 */

const GRID_LIMIT = 500;

export class DispOverlay {
  private readonly outline = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0x35e0ff, depthTest: false, transparent: true, opacity: 0.95 }));
  private readonly grid = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0x35e0ff, depthTest: false, transparent: true, opacity: 0.28 }));
  private on = false;
  private timer = 0;
  /** How many patches the last build drew. */
  count = 0;

  constructor(private readonly editor: Editor) {
    for (const l of [this.outline, this.grid]) { l.renderOrder = 11; l.frustumCulled = false; l.visible = false; editor.scene.add(l); }
    // Rebuilt shortly after any change while it is shown (a stroke of the Ground tool makes many).
    for (const ev of ['change', 'document', 'generate']) editor.on(ev, () => { if (this.on) this.later(); });
  }

  get visible(): boolean { return this.on; }

  setVisible(v: boolean): void {
    this.on = v;
    this.outline.visible = this.grid.visible = v;
    if (v) this.build();
    this.editor.emit('view');
  }

  private later(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.build(), 150);
  }

  build(): void {
    const disps = this.editor.doc.allSolids().filter((s) => s.isDisplacement).map(readDisp).filter((d): d is Disp => !!d);
    this.count = disps.length;
    const edge: number[] = [], inner: number[] = [];
    const seg = (to: number[], a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => to.push(a.x, a.y, a.z + 1.5, b.x, b.y, b.z + 1.5);
    const full = disps.length <= GRID_LIMIT;
    for (const d of disps) {
      const n = d.size;
      const at = (r: number, c: number) => vertexPos(d, r * n + c);
      for (let k = 0; k < n; k++) {
        const border = k === 0 || k === n - 1;
        if (!border && !full) continue;
        for (let m = 0; m + 1 < n; m++) {
          seg(border ? edge : inner, at(k, m), at(k, m + 1));
          seg(border ? edge : inner, at(m, k), at(m + 1, k));
        }
      }
    }
    for (const [obj, arr] of [[this.outline, edge], [this.grid, inner]] as const) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(arr), 3));
      obj.geometry.dispose();
      obj.geometry = g;
    }
  }
}
