import { BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop } from 'three';
import type { Editor } from '../editor.ts';
import { playArea } from '../gen/playArea.ts';
import type { Pt } from '../gen/polygon.ts';

/**
 * Draws the map's play area over the view: the play outline (green) and the outer edge of the map proper (orange),
 * where the 3D skybox starts. Off by default; the "Show" menu's Play area toggle.
 */
export class PlayAreaOverlay {
  private readonly group = new Group();
  private on = false;
  private timer = 0;

  constructor(private readonly editor: Editor) {
    this.group.renderOrder = 12;
    this.group.visible = false;
    editor.scene.add(this.group);
    for (const ev of ['change', 'document', 'generate']) editor.on(ev, () => { if (this.on) this.later(); });
  }

  get visible(): boolean { return this.on; }

  setVisible(v: boolean): void {
    this.on = v;
    this.group.visible = v;
    if (v) this.build();
    this.editor.emit('view');
  }

  private later(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.build(), 150);
  }

  build(): void {
    for (const c of [...this.group.children]) { this.group.remove(c); (c as LineLoop).geometry.dispose(); }
    const area = playArea(this.editor.doc);
    if (!area) return;
    const box = this.editor.world.bounds();
    const z = box.isEmpty() ? 16 : box.min.z + 24;
    const loop = (poly: Pt[], color: number, dz: number) => {
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(poly.flatMap(([x, y]) => [x, y, z + dz]), 3));
      const l = new LineLoop(g, new LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
      l.frustumCulled = false;
      l.renderOrder = 12;
      this.group.add(l);
    };
    loop(area.edge, 0xff9a2e, 0);
    loop(area.play, 0x4be37a, 8);
  }
}
