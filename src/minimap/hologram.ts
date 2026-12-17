/** The 3D hologram overview of a map: a glowing model of its roads, buildings and capture areas that can be turned. */
import {
  AdditiveBlending, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments,
  Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { openWater, type MapShapes } from './mapShapes.ts';
import { tableGroup } from './tableHologram.ts';
import { CameraControls } from '../render/cameraControls.ts';

export type Palette = 'teal' | 'amber';
const PALETTES: Record<Palette, { back: number; line: number; fill: number; road: number; water: number; zone: number }> = {
  teal: { back: 0x020a0c, line: 0x4fe8dc, fill: 0x0f6f74, road: 0x2bb6b0, water: 0x2277cc, zone: 0xff7a18 },
  amber: { back: 0x070502, line: 0xd99a2e, fill: 0x6a4508, road: 0x8a5c10, water: 0x3a6a88, zone: 0x6fe3ff },
};

/** `table`: drawn as the resistance's table projection rather than as a solid model. */
export interface HologramOptions { palette: Palette; height: number; zones: boolean; spin: boolean; zoneColour?: string; table?: boolean }

/** How far down the table is looked at, as by someone leaning on it. */
const TILT = (36 * Math.PI) / 180;

/** Height lines are this far apart. */
const CONTOUR = 64;

/** Where the height lines cross a triangle with corner heights `z`: pairs of (from, to, how far along) per line end. */
function contour(_out: number[], z: number[]): [number, number, number][] {
  const out: [number, number, number][] = [];
  const lo = Math.min(...z), hi = Math.max(...z);
  for (let h = Math.floor((lo - 32) / CONTOUR) * CONTOUR + 32 + CONTOUR; h < hi; h += CONTOUR) {
    const cut: [number, number, number][] = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      if ((z[i] < h) !== (z[j] < h)) cut.push([i, j, (h - z[i]) / (z[j] - z[i])]);
    }
    if (cut.length === 2) out.push(...cut);
  }
  return out;
}

/** The model itself, centred on the map's middle with the ground at z 0. */
export function hologramGroup(m: MapShapes, o: HologramOptions): Group {
  if (o.table) return tableGroup(m, o);
  const c = { ...PALETTES[o.palette], ...(o.zoneColour ? { zone: new Color(o.zoneColour).getHex() } : {}) };
  const g = new Group();
  const { x0, y0, x1, y1 } = m.bounds, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const span = Math.max(x1 - x0, y1 - y0);
  const rel = (x: number, y: number, z: number): [number, number, number] => [x - cx, y - cy, z * o.height];
  const inside = (x: number, y: number) => x >= x0 - 256 && x <= x1 + 256 && y >= y0 - 256 && y <= y1 + 256;

  const mesh = (pos: number[], colour: number, opacity: number) => {
    if (!pos.length) return;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.add(new Mesh(geo, new MeshBasicMaterial({ color: colour, transparent: true, opacity, side: DoubleSide, depthWrite: false, blending: AdditiveBlending })));
  };
  const lines = (pos: number[], colour: number, opacity: number) => {
    if (!pos.length) return;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    // (Not additive: a building is many brushes, and their lines on top of each other would burn out to white.)
    g.add(new LineSegments(geo, new LineBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false })));
  };
  const fan = (out: number[], pts: [number, number, number][]) => { for (let i = 1; i + 1 < pts.length; i++) out.push(...pts[0], ...pts[i], ...pts[i + 1]); };

  // The plate under it all, with a grid.
  const hw = (x1 - x0) / 2, hh = (y1 - y0) / 2;
  const plate: number[] = [], grid: number[] = [], rim: number[] = [];
  fan(plate, [[-hw, -hh, -24], [hw, -hh, -24], [hw, hh, -24], [-hw, hh, -24]]);
  const step = Math.max(256, Math.round(span / 24 / 256) * 256);
  for (let x = -hw; x <= hw + 1; x += step) grid.push(x, -hh, -22, x, hh, -22);
  for (let y = -hh; y <= hh + 1; y += step) grid.push(-hw, y, -22, hw, y, -22);
  rim.push(-hw, -hh, -20, hw, -hh, -20, hw, -hh, -20, hw, hh, -20, hw, hh, -20, -hw, hh, -20, -hw, hh, -20, -hw, -hh, -20);
  mesh(plate, c.fill, 0.07);
  lines(grid, c.line, 0.09);
  lines(rim, c.line, 0.9);

  const roads: number[] = [], water: number[] = [], contours: number[] = [];
  for (const f of m.faces) {
    if (!inside(f.pts[0][0], f.pts[0][1])) continue;
    const pts = f.pts.map((p) => rel(p[0], p[1], p[2] - m.ground));
    if (f.surface === 'road') fan(roads, pts);
    else if (f.surface === 'water') continue;
    // (Hills and pits show as height lines; flat ground is left to the plate.)
    else if (f.pts.length === 3 && f.up > 0.4) contour(contours, f.pts.map((p) => p[2] - m.ground)).forEach(([i, j, t]) => contours.push(...rel(f.pts[i][0] + (f.pts[j][0] - f.pts[i][0]) * t, f.pts[i][1] + (f.pts[j][1] - f.pts[i][1]) * t, f.pts[i][2] - m.ground + (f.pts[j][2] - f.pts[i][2]) * t)));
  }
  for (const w of openWater(m)) {
    if (!inside(w.x, w.y)) continue;
    const z = w.z - m.ground;
    fan(water, [rel(w.x, w.y, z), rel(w.x + w.size, w.y, z), rel(w.x + w.size, w.y + w.size, z), rel(w.x, w.y + w.size, z)]);
  }
  mesh(roads, c.road, 0.34);
  mesh(water, c.water, 0.4);
  lines(contours, c.line, 0.3);

  const walls: number[] = [], edges: number[] = [], thin: number[] = [], faint: number[] = [];
  for (const b of m.blocks) {
    if (!inside(b.pts[0][0], b.pts[0][1])) continue;
    const lo = b.base - m.ground, hi = b.top - m.ground;
    const bw = Math.max(...b.pts.map((p) => p[0])) - Math.min(...b.pts.map((p) => p[0])), bd = Math.max(...b.pts.map((p) => p[1])) - Math.min(...b.pts.map((p) => p[1]));
    // Trim (sills, frames, small fittings) only muddies the model; narrow pieces are drawn faintly.
    if (bw < 48 && bd < 48) continue;
    const slight = Math.min(bw, bd) < 40 || hi - lo < 48, big = Math.min(bw, bd) >= 200;
    const bottom = b.pts.map((p) => rel(p[0], p[1], lo)), top = b.pts.map((p) => rel(p[0], p[1], hi));
    fan(walls, top);
    top.forEach((p, i) => {
      const j = (i + 1) % top.length;
      fan(walls, [bottom[i], bottom[j], top[j], p]);
      (slight ? thin : edges).push(...p, ...top[j]);
      if (slight) return;
      faint.push(...bottom[i], ...bottom[j], ...bottom[i], ...p);
      // Floors: a line round every storey of a big building.
      if (big) for (let z = lo + 128; z < hi - 32; z += 128) faint.push(...rel(b.pts[i][0], b.pts[i][1], z), ...rel(b.pts[j][0], b.pts[j][1], z));
    });
  }
  // Walls are nearly solid and hide what is behind them, so the city reads as a model and not as a cloud of lines.
  if (walls.length) {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(walls, 3));
    const shell = new Color(c.fill).multiplyScalar(0.34);
    g.add(new Mesh(geo, new MeshBasicMaterial({ color: shell, transparent: true, opacity: 0.86, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
  }
  lines(thin, c.line, 0.16);
  lines(faint, c.line, 0.24);
  lines(edges, c.line, 0.68);

  const trees: number[] = [];
  for (const t of m.things) {
    if (t.kind !== 'tree' || !inside(t.x, t.y)) continue;
    const s = Math.max(24, t.w * 0.25), z = t.h * 0.6, [x, y] = rel(t.x, t.y, 0);
    const top = t.h * o.height, mid = z * o.height;
    trees.push(x, y, 0, x, y, mid, x - s, y, mid, x, y, top, x, y, top, x + s, y, mid, x + s, y, mid, x - s, y, mid, x, y - s, mid, x, y, top, x, y, top, x, y + s, mid);
  }
  lines(trees, c.line, 0.22);

  if (o.zones) {
    const curtain: number[] = [], ringLines: number[] = [], beams: number[] = [];
    for (const z of m.zones) {
      const floor: number[] = [];
      const patch: number[] = [];
      z.pts.forEach((p, i) => {
        const q = z.pts[(i + 1) % z.pts.length];
        const a = rel(p[0], p[1], 8), b = rel(q[0], q[1], 8), a2 = rel(p[0], p[1], 96), b2 = rel(q[0], q[1], 96);
        fan(curtain, [a, b, b2, a2]);
        ringLines.push(...a, ...b, ...a2, ...b2, ...a, ...a2);
        floor.push(...a);
      });
      for (let i = 1; i + 1 < floor.length / 3; i++) patch.push(...floor.slice(0, 3), ...floor.slice(i * 3, i * 3 + 6));
      mesh(patch, c.zone, 0.2);
      beams.push(...rel(z.flag[0], z.flag[1], 0), ...rel(z.flag[0], z.flag[1], 640));
    }
    mesh(curtain, c.zone, 0.22);
    lines(ringLines, c.zone, 1);
    lines(beams, c.zone, 0.9);
    // Capture areas show through the buildings in front of them.
    for (const o2 of g.children.slice(-3)) { ((o2 as Mesh).material as MeshBasicMaterial).depthTest = false; o2.renderOrder = 5; }
  }
  return g;
}

/** A view of the model in a canvas: drag to turn, wheel to zoom, right drag to move, double click to go back. */
export class HologramView {
  readonly canvas: HTMLCanvasElement;
  private renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  private scene = new Scene();
  private camera = new PerspectiveCamera(38, 16 / 9, 16, 200000);
  private controls: OrbitControls | null = null;
  private flight: CameraControls | null = null;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private group: Group | null = null;
  private frame = 0;
  private lastTime = 0;
  private span = 8192;
  /** Whether the user has turned or zoomed it: until then it keeps framing the whole map. */
  private handled = false;
  private width: number;
  private height: number;

  /** `fly`: free-camera controls like the editor viewport (right-drag look, WASD fly, wheel dolly). */
  constructor(width = 960, height = 540, opts: { fly?: boolean } = {}) {
    this.width = width;
    this.height = height;
    this.canvas = this.renderer.domElement;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.camera.up.set(0, 0, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (opts.fly) {
      const flight = new CameraControls(this.camera, this.canvas);
      flight.speed = 900;
      flight.pick = () => this.camera.position.clone().addScaledVector(flight.forward(), Math.max(this.span, 2048) * 1.1);
      flight.onChange = () => { this.handled = true; };
      this.flight = flight;
    } else {
      const orbit = new OrbitControls(this.camera, this.canvas);
      orbit.enableDamping = true;
      orbit.maxPolarAngle = Math.PI * 0.47;
      orbit.addEventListener('start', () => { this.handled = true; });
      this.controls = orbit;
    }
    this.canvas.addEventListener('dblclick', () => this.home());
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(width, height), 0.42, 0.3, 0.22);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  /** Right mouse button is held in a fly view. */
  get isLooking(): boolean {
    return !!this.flight?.isLooking;
  }

  /** Forward a flight key from a dialog that captures keyboard events. */
  keyDown(e: KeyboardEvent): void {
    this.flight?.press(e);
  }

  keyUp(e: KeyboardEvent): void {
    this.flight?.release(e);
  }

  show(m: MapShapes, o: HologramOptions): void {
    const first = !this.group;
    this.clear();
    // (The table's fine lines would run together under a strong glow.)
    this.bloom.strength = o.table ? 0.14 : 0.42;
    this.group = hologramGroup(m, o);
    this.scene.add(this.group);
    this.scene.background = new Color(PALETTES[o.palette].back);
    this.span = Math.max(m.bounds.x1 - m.bounds.x0, m.bounds.y1 - m.bounds.y0);
    if (this.controls) {
      this.controls.autoRotate = o.spin;
      this.controls.autoRotateSpeed = 0.6;
    } else if (this.flight) {
      this.flight.speed = Math.max(500, this.span * 0.2);
    }
    if (first) this.home();
  }

  resize(width: number, height: number): void {
    this.width = Math.round(width);
    this.height = Math.round(height);
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setSize(this.width, this.height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    if (!this.handled && this.group) this.home();
  }

  /**
   * The view it opens with, and goes back to: from the south side of the table, square on, north away, so that it lies
   * the same way as the flat map.
   */
  home(): void {
    this.handled = false;
    // Far enough for the map's near edge to fit across, and its depth to fit upwards.
    const half = this.span * 0.54, fit = Math.tan((this.camera.fov * Math.PI) / 360);
    const d = Math.max(half / (fit * this.camera.aspect), (half * Math.sin(TILT)) / fit) + half * Math.cos(TILT);
    const aim = -this.span * 0.02;
    if (this.flight) {
      this.camera.position.set(0, aim - d * Math.cos(TILT), d * Math.sin(TILT));
      this.flight.lookAt(new Vector3(0, aim, 0));
      this.flight.speed = Math.max(500, this.span * 0.2);
      this.handled = false;
      return;
    }
    if (!this.controls) return;
    // (A turn still coasting is spent first, or it would carry on from the view put back.)
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.target.set(0, aim, 0);
    this.camera.position.set(0, aim - d * Math.cos(TILT), d * Math.sin(TILT));
    this.controls.update();
    this.controls.enableDamping = true;
  }

  private tick = () => {
    this.frame = requestAnimationFrame(this.tick);
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    if (this.flight) this.flight.update(dt);
    else this.controls?.update();
    this.composer.render();
  };

  start(): void {
    if (this.frame) return;
    this.lastTime = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** The view as it stands, drawn at a larger size, as a PNG data URL. */
  picture(width = 1920, height = 1080): string {
    const size = (w: number, h: number) => { this.renderer.setSize(w, h, false); this.composer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); };
    size(width, height);
    this.composer.render();
    const url = this.canvas.toDataURL('image/png');
    size(this.width, this.height);
    this.composer.render();
    return url;
  }

  private clear(): void {
    if (!this.group) return;
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      const x = o as Partial<Mesh>;
      x.geometry?.dispose();
      (x.material as MeshBasicMaterial | undefined)?.dispose();
    });
    this.group = null;
  }

  dispose(): void {
    this.stop();
    this.clear();
    this.controls?.dispose();
    this.flight?.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /** Where the camera looks from, for tests. */
  get eye(): Vector3 { return this.camera.position; }
}
