import { DirectionalLight, DoubleSide, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, Scene, Vector3, WebGLRenderer, type Texture } from 'three';
import { loadModel } from '../assets/mdl.ts';
import { loadVmt } from '../assets/vmt.ts';
import { loadTexture } from '../assets/textures.ts';

const cache = new Map<string, Promise<string | null>>();

/** One of the game's own textures as an image address for CSS: the first of `names` that exists, drawn at `size` pixels square. */
export function gameImage(names: string[], size = 512): Promise<string | null> {
  const key = names.join('|') + size;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      for (const name of names) {
        const got = await loadTexture(name).catch(() => null);
        if (!got) continue;
        const r = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
        try {
          r.setSize(size, size);
          const scene = new Scene();
          scene.add(new Mesh(new PlaneGeometry(2, 2), new MeshBasicMaterial({ map: got.texture })));
          r.render(scene, new OrthographicCamera(-1, 1, 1, -1, 0, 1));
          return r.domElement.toDataURL('image/jpeg', 0.9);
        } finally { r.dispose(); r.forceContextLoss(); }
      }
      return null;
    })();
    cache.set(key, p);
  }
  return p;
}

/** One of a model's texture (the first skin), as a Three texture, by way of its material's base texture. */
async function materialMap(path: string): Promise<{ map: Texture | null; alpha: boolean }> {
  const vmt = await loadVmt(path).catch(() => null);
  const base = vmt?.params.get('$basetexture');
  const got = base ? await loadTexture(base).catch(() => null) : null;
  const alpha = !!vmt && (vmt.params.get('$translucent') === '1' || vmt.params.get('$alphatest') === '1');
  return { map: got?.texture ?? null, alpha };
}

/**
 * A game model, drawn with its own materials, as a transparent picture for CSS or a canvas. It is looked at from the direction `dir`
 * (in the model's own axes, z up), with `up` towards the top of the picture, and fitted to the picture's shape.
 */
export async function modelImage(path: string, width: number, height: number, dir: [number, number, number], up: [number, number, number] = [0, 0, 1]): Promise<string | null> {
  const model = await loadModel(path).catch(() => null);
  if (!model || !model.parts.length) return null;
  const group = new Group();
  const row = model.skins[0] ?? [];
  for (const part of model.parts) {
    const { map, alpha } = await materialMap(row[part.skinRef] ?? row[0] ?? '');
    const mat = new MeshStandardMaterial({ map, color: map ? 0xffffff : 0xcccccc, roughness: 0.6, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.55, transparent: alpha, alphaTest: alpha ? 0.4 : 0, side: DoubleSide });
    group.add(new Mesh(part.geometry, mat));
  }
  const r = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  try {
    r.setSize(width, height);
    r.setClearColor(0x000000, 0);
    const scene = new Scene();
    scene.add(group, new HemisphereLight(0xffffff, 0x555555, 1.6));
    const sun = new DirectionalLight(0xffffff, 1.6);
    const d = new Vector3(...dir).normalize();
    sun.position.copy(d.clone().multiplyScalar(400));
    scene.add(sun);
    const box = model.bounds, centre = box.getCenter(new Vector3()), size = box.getSize(new Vector3());
    const cam = new OrthographicCamera(-1, 1, 1, -1, 1, 5000);
    cam.up.set(...up);
    cam.position.copy(centre).add(d.clone().multiplyScalar(1000));
    cam.lookAt(centre);
    cam.updateMatrixWorld();
    // Fit: the model's eight corners in the camera's frame decide the frame of the picture.
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const inv = cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const v = new Vector3(x, y, z).applyMatrix4(inv);
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    void size;
    const pad = 0.02 * Math.max(maxX - minX, maxY - minY);
    cam.left = minX - pad; cam.right = maxX + pad; cam.top = maxY + pad; cam.bottom = minY - pad;
    cam.updateProjectionMatrix();
    r.render(scene, cam);
    return r.domElement.toDataURL('image/png');
  } finally { r.dispose(); r.forceContextLoss(); }
}

