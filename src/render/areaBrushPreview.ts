import { BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import { WorldRenderer } from './worldRenderer.ts';
import { EntityRenderer } from './entityRenderer.ts';
import type { AreaBrushResult } from '../gen/areaBrush.ts';

/**
 * Draws an area brush patch with the real world and entity renderers: actual brush materials, props and models,
 * lit by the editor scene. The patch is built at the origin; this group is moved to the cursor.
 */
export class AreaBrushPreview {
  readonly group = new Group();
  private editor: Editor;
  private world: WorldRenderer;
  private entities: EntityRenderer;
  private ring: LineLoop;
  result: AreaBrushResult | null = null;

  constructor(editor: Editor) {
    this.editor = editor;
    this.world = new WorldRenderer(editor.materials);
    this.entities = new EntityRenderer(editor.materials);
    this.entities.showMarkers = false;
    // A thin ring on the ground marks the round footprint in 3D and in the orthographic Top view.
    const points: number[] = [];
    const segments = 96;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      points.push(Math.cos(a), Math.sin(a), 2);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    this.ring = new LineLoop(geometry, new LineBasicMaterial({ color: 0x7fd1c1, transparent: true, opacity: 0.9, depthTest: false }));
    this.ring.renderOrder = 20;
    this.group.name = 'area-brush-preview';
    this.group.visible = false;
    this.group.add(this.world.group, this.entities.group, this.ring);
    editor.scene.add(this.group);
  }

  set(result: AreaBrushResult | null): void {
    this.result = result;
    if (!result) {
      this.group.visible = false;
      return;
    }
    this.world.sync(result.doc);
    this.entities.showProps = true;
    this.entities.showMarkers = false;
    this.entities.sync(result.doc);
    this.ring.scale.set(result.half, result.half, 1);
    this.group.visible = true;
  }

  setPosition(p: Vector3): void {
    this.group.position.copy(p);
  }

  show(): void { this.group.visible = !!this.result; }
  hide(): void { this.group.visible = false; }

  dispose(): void {
    this.editor.scene.remove(this.group);
    this.group.traverse((o) => {
      const geo = (o as { geometry?: { dispose?: () => void } }).geometry;
      geo?.dispose?.();
    });
    (this.ring.material as LineBasicMaterial).dispose();
    this.group.clear();
  }
}
