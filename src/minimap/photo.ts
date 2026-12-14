/** The "photo" style: the editor's own textured scene seen straight down, without grid, markers or tool brushes. */
import { ACESFilmicToneMapping, Color, OrthographicCamera, SRGBColorSpace, WebGLRenderer } from 'three';
import type { Editor } from '../editor.ts';
import type { Frame } from './frame.ts';

export function renderPhoto(editor: Editor, f: Frame): HTMLCanvasElement {
  const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(f.size, f.size, false);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const half = (f.scale * f.size) / 2;
  const camera = new OrthographicCamera(-half, half, half, -half, 1, 90000);
  camera.position.set(f.posX + half, f.posY - half, 40000);
  camera.up.set(0, 1, 0);
  camera.lookAt(f.posX + half, f.posY - half, 0);
  camera.updateMatrixWorld();

  const scene = editor.scene, world = editor.world;
  const keep = new Set([world.group, editor.entities.group, editor.decals.group, editor.hemi, editor.sun, editor.sun.target] as object[]);
  const shown = scene.children.map((c) => [c, c.visible] as const);
  const kinds = { ...world.visibleKinds }, fog = scene.fog, back = scene.background;
  const { showProps, showMarkers } = editor.entities;
  const out = document.createElement('canvas');
  try {
    for (const c of scene.children) if (!keep.has(c)) c.visible = false;
    Object.assign(world.visibleKinds, { tool: false, sky: false, handle: false });
    world.applyVisibility();
    editor.entities.setVisibility(true, false);
    for (const c of editor.entities.group.children) if (c.name === 'markers') c.visible = false;
    scene.fog = null;
    scene.background = new Color(0x0f1112);
    renderer.render(scene, camera);
    out.width = out.height = f.size;
    const ctx = out.getContext('2d')!;
    // A little less colour, so icons and capture areas stand out on it.
    ctx.filter = 'saturate(0.72) contrast(1.04)';
    ctx.drawImage(renderer.domElement, 0, 0);
  } finally {
    for (const [c, v] of shown) c.visible = v;
    Object.assign(world.visibleKinds, kinds);
    world.applyVisibility();
    editor.entities.setVisibility(showProps, showMarkers);
    for (const c of editor.entities.group.children) if (c.name === 'markers') c.visible = showMarkers;
    scene.fog = fog;
    scene.background = back;
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return out;
}
