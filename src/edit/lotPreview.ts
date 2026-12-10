import { BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments } from 'three';
import type { Editor } from '../editor.ts';
import type { MapEntity } from '../vmf/map.ts';
import type { Lot } from '../gen/streetLots.ts';

/**
 * The lots of the selected road drawn over the map: each outline, and a tick out from the middle of its frontage
 * where the front of the house will face. Gone when the road is no longer selected.
 */

let lines: LineSegments | null = null;
let shownFor: MapEntity | null = null;

function ensure(editor: Editor): LineSegments {
  if (!lines) {
    lines = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0x7fd6a0, depthTest: false, transparent: true, opacity: 0.9 }));
    lines.renderOrder = 12;
    lines.frustumCulled = false;
    editor.scene.add(lines);
    // The inspector rebuilds on selection changes and shows the lots again if the road is still selected.
    // (A brush picked out of the road counts as the road: the inspector shows the road's settings then too.)
    const selected = (e: MapEntity) => editor.selection.entities.has(e) || [...editor.selection.solids].some((s) => s.entity === e);
    editor.on('selection', () => queueMicrotask(() => { if (shownFor && !selected(shownFor)) hideLots(); }));
  }
  return lines;
}

export function showLots(editor: Editor, road: MapEntity, lots: Lot[]): void {
  const obj = ensure(editor);
  const a: number[] = [];
  for (const lot of lots) {
    const z = lot.z + 6;
    lot.poly.forEach((p, i) => {
      const q = lot.poly[(i + 1) % lot.poly.length];
      a.push(p.x, p.y, z, q.x, q.y, z);
    });
    const f0 = lot.front[0], f1 = lot.front[lot.front.length - 1];
    const mx = (f0.x + f1.x) / 2, my = (f0.y + f1.y) / 2;
    a.push(mx, my, z, mx + lot.out.x * 64, my + lot.out.y * 64, z);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(a), 3));
  obj.geometry.dispose();
  obj.geometry = g;
  obj.visible = true;
  shownFor = road;
}

export function hideLots(): void {
  if (lines) lines.visible = false;
  shownFor = null;
}
