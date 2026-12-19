/**
 * The layout as a model on a table: the survey sheet laid over the real lie of the land, with toy walls and buildings
 * (roofs off, so one can look in) standing on it. Same handful of calls as the hologram view, so the window can use either.
 */
import {
  AmbientLight, BoxGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HemisphereLight,
  IcosahedronGeometry, InstancedMesh, Line, LineBasicMaterial, Matrix4, Mesh, MeshStandardMaterial, PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry, Quaternion, Scene,
  SRGBColorSpace, RepeatWrapping, BufferGeometry, Vector3, WebGLRenderer, type Object3D,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { loadTexture } from '../assets/textures.ts';
import { across, areaAt, hash, type Layout } from './model.ts';
import { HEIGHT } from '../workshop/design.ts';
import { RUIN_WALLS, planHouse } from './interiors.ts';
import { makeRelief } from './relief.ts';
import { drawLayout } from './view.ts';
import type { Building, Grown } from './fill.ts';

/** The ground is stretched upwards a little, as a model maker would, so that hills read. */
const STRETCH = 1.5;
const BASE = 260;

const TONE: Record<Building['look'], number> = { house: 0xe9dcb8, shed: 0xb7c0c4, compound: 0xdcc59b, ruin: 0xc4b49a };

function woodTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#6b4a2f'; g.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 2) {
    g.fillStyle = `rgba(${hash(y, 1) > 0.5 ? '40,24,12' : '150,104,62'},${0.05 + hash(y, 2) * 0.12})`;
    g.fillRect(0, y, 512, 2 + hash(y, 3) * 4);
  }
  for (let i = 0; i < 6; i++) { g.fillStyle = 'rgba(30,18,8,0.5)'; g.fillRect(i * 86 + hash(i, 9) * 20, 0, 3, 512); }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = 1000;
  t.repeat.set(4, 4);
  return t;
}

export class TableView {
  readonly canvas: HTMLCanvasElement;
  protected renderer: WebGLRenderer;
  protected scene = new Scene();
  protected camera = new PerspectiveCamera(38, 1, 50, 200000);
  protected controls: OrbitControls;
  protected model = new Group();
  protected size = 12288;
  /** The look of the rim and whether string is stretched over the model: a subclass changes them. */
  protected rimColour = 0xa57d52;
  protected strings = true;
  /** How far the ground is stretched up, in the model maker's way. */
  protected stretch = STRETCH;
  private frame = 0;
  private running = false;
  private sheet: CanvasTexture | null = null;

  constructor() {
    this.renderer = new WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.canvas = this.renderer.domElement;
    this.scene.background = new Color(0x2b2118);
    this.scene.add(new HemisphereLight(0xfff1d6, 0x4a3524, 1.05), new AmbientLight(0xffffff, 0.25));
    const sun = new DirectionalLight(0xfff0d0, 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    // The map's z is up; the scene's y is.
    this.model.rotation.x = -Math.PI / 2;
    this.scene.add(this.model);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = 1.5;
    this.home();
  }
  protected sun: DirectionalLight;

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    if (!this.placed) { this.placed = true; this.home(); }
  }
  private placed = false;

  /** Back to leaning over the table's south east corner. */
  home(): void {
    // Far enough back that the whole table is in the window, tall or wide: a sphere round the model must fit both ways.
    const S = this.size, vfov = (this.camera.fov * Math.PI) / 180, hfov = 2 * Math.atan(Math.tan(vfov / 2) * Math.max(0.1, this.camera.aspect));
    const radius = S * 0.66, dist = radius / Math.sin(Math.min(vfov, hfov) / 2);
    const dir = new Vector3(0.42, 0.66, 0.78).normalize();
    this.camera.position.copy(dir.multiplyScalar(dist));
    this.controls.target.set(0, 0, 0);
    this.controls.minDistance = S * 0.2;
    this.controls.maxDistance = S * 4;
    this.controls.update();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const tick = () => {
      if (!this.running) return;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }

  /** Stops drawing (the tab is hidden); start() carries on. */
  stop(): void { this.running = false; cancelAnimationFrame(this.frame); }

  /** The shared flight keys of the hologram: this view is orbited with the mouse alone. */
  readonly isLooking = false;
  keyDown(_e: KeyboardEvent): void { /* nothing */ }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.frame);
    this.clear();
    this.sheet?.dispose();
    this.controls.dispose();
    this.renderer.dispose();
  }

  private clear(): void {
    this.model.traverse((o: Object3D) => {
      const m = o as Mesh;
      m.geometry?.dispose();
      const mat = m.material;
      if (mat) for (const x of Array.isArray(mat) ? mat : [mat]) { const map = (x as MeshStandardMaterial).map; if (map && map !== this.sheet && !map.userData.keep) map.dispose(); x.dispose(); }
    });
    this.model.clear();
  }

  /** Builds the model again from the layout. */
  show(l: Layout, grown: Grown): void {
    const first = this.size !== l.size;
    this.size = l.size;
    this.clear();
    const relief = makeRelief(l, grown), S = l.size, half = S / 2, n = across(l);

    // The printed sheet, as the survey look draws it.
    const paper = document.createElement('canvas');
    paper.width = paper.height = 2048;
    drawLayout(paper.getContext('2d')!, l, grown, { look: 'survey' });
    this.sheet?.dispose();
    this.sheet = new CanvasTexture(paper);
    this.sheet.colorSpace = SRGBColorSpace;
    this.sheet.anisotropy = 8;

    // The land: a grid of heights with the sheet over it, and a cardboard edge down to the table.
    const N = Math.min(192, n * 2), pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const z = (i: number, j: number) => relief.at((i / N - 0.5) * S, (j / N - 0.5) * S) * this.stretch;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { pos.push((i / N - 0.5) * S, (j / N - 0.5) * S, z(i, j)); uv.push(i / N, j / N); }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1; idx.push(a, b, d, a, d, c); }
    const land = new BufferGeometry();
    land.setAttribute('position', new Float32BufferAttribute(pos, 3));
    land.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    land.setIndex(idx);
    land.computeVertexNormals();
    const top = new Mesh(land, new MeshStandardMaterial({ map: this.sheet, roughness: 0.95, metalness: 0 }));
    top.receiveShadow = true;
    top.castShadow = true;
    this.model.add(top);

    const edge: number[] = [], edgeIdx: number[] = [];
    const side = (pts: [number, number, number][]) => {
      const start = edge.length / 3;
      for (const [x, y, h] of pts) edge.push(x, y, h, x, y, -BASE);
      for (let i = 0; i + 1 < pts.length; i++) { const a = start + i * 2; edgeIdx.push(a, a + 2, a + 3, a, a + 3, a + 1); }
    };
    const run = (f: (t: number) => [number, number, number]) => side(Array.from({ length: N + 1 }, (_, t) => f(t)));
    run((t) => [(t / N - 0.5) * S, -half, z(t, 0)]);
    run((t) => [(t / N - 0.5) * S, half, z(t, N)]);
    run((t) => [-half, (t / N - 0.5) * S, z(0, t)]);
    run((t) => [half, (t / N - 0.5) * S, z(N, t)]);
    const skirt = new BufferGeometry();
    skirt.setAttribute('position', new Float32BufferAttribute(edge, 3));
    skirt.setIndex(edgeIdx);
    skirt.computeVertexNormals();
    this.model.add(new Mesh(skirt, new MeshStandardMaterial({ color: 0xcdbd98, roughness: 1, side: DoubleSide })));

    // A wooden rim round the model, as on a sand table, and white string stretched across it in a grid.
    {
      const rim = S * 0.035, top = 230, rimMat = new MeshStandardMaterial({ color: this.rimColour, roughness: 0.7 });
      const beams: [number, number, number, number][] = [[0, -half - rim / 2, S + rim * 2, rim], [0, half + rim / 2, S + rim * 2, rim], [-half - rim / 2, 0, rim, S], [half + rim / 2, 0, rim, S]];
      for (const [bx, by, bw, bd] of beams) {
        const m = new Mesh(new BoxGeometry(bw, bd, top + BASE), rimMat);
        m.position.set(bx, by, (top - BASE) / 2);
        m.castShadow = m.receiveShadow = true;
        this.model.add(m);
      }
      const string = new LineBasicMaterial({ color: 0xf2eee2, transparent: true, opacity: 0.8 });
      const GRID = 8;
      for (let k = 1; this.strings && k < GRID; k++) {
        const c = (k / GRID - 0.5) * S;
        for (const alongX of [true, false]) {
          const pts: Vector3[] = [];
          for (let t = 0; t <= N; t++) { const u = (t / N - 0.5) * S; const x = alongX ? u : c, y = alongX ? c : u; pts.push(new Vector3(x, y, relief.at(x, y) * this.stretch + 12)); }
          this.model.add(new Line(new BufferGeometry().setFromPoints(pts), string));
        }
      }
    }

    // The table.
    const wood = woodTexture();
    const tableMat = new MeshStandardMaterial({ map: wood, roughness: 0.8 });
    const table = new Mesh(new PlaneGeometry(S * 5, S * 5), tableMat);
    // The editor's own wood, from the game's files, when it can be had: the painted one stands in until then.
    void this.surface(tableMat, S * 5);
    table.position.z = -BASE;
    table.receiveShadow = true;
    this.model.add(table);

    const stand = (x: number, y: number) => relief.at(x, y) * this.stretch;
    this.addBuildings(l, grown, stand);
    this.addWalls(grown, stand);
    this.addRounds(grown, stand);
    this.addTrees(l, grown, relief, stand);
    this.addPoints(l, stand);

    const sun = this.sun;
    sun.position.set(S * 0.6, S * 1.1, S * 0.5);
    sun.target.position.set(0, 0, 0);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -S * 0.75; sc.right = sc.top = S * 0.75; sc.near = 1; sc.far = S * 4;
    sc.updateProjectionMatrix();
    this.dress(l, relief);
    if (first) this.home();
  }

  /** For a subclass: whatever else stands round the model, added to it in the model's own axes. */
  protected dress(_l: Layout, _relief: ReturnType<typeof makeRelief>): void { /* nothing */ }

  /** What the big plane under (or behind) the model is covered with. */
  protected surface(mat: MeshStandardMaterial, span: number): Promise<void> { return this.gameWood(mat, span); }

  private async gameWood(mat: MeshStandardMaterial, span: number): Promise<void> {
    // The scuffed laminate of a briefing-room table, then the game's own wood if that can't be had.
    try {
      const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = '/ui/resistance/table.jpg'; });
      const t = new CanvasTexture(img);
      t.colorSpace = SRGBColorSpace; t.userData.keep = true; t.wrapS = t.wrapT = RepeatWrapping; t.repeat.set(span / 9000, span / 9000); t.anisotropy = 8;
      mat.map = t; mat.roughness = 0.55; mat.needsUpdate = true;
      return;
    } catch { /* fall through */ }
    for (const name of ['wood/woodfloor001a', 'wood/woodfloor008a', 'wood/woodbeam001a', 'wood/woodwall012a']) {
      const got = await loadTexture(name).catch(() => null);
      if (!got) continue;
      const t = got.texture.clone();
      t.userData.keep = true;
      t.wrapS = t.wrapT = RepeatWrapping;
      // (One tile to a metre or so of table.)
      t.repeat.set(span / 4200, span / 4200);
      t.needsUpdate = true;
      mat.map = t;
      mat.emissive.set(0x2a1a0c);
      mat.needsUpdate = true;
      return;
    }
  }

  protected box(w: number, d: number, h: number, colour: number, x: number, y: number, z: number, angle: number): Mesh {
    const m = new Mesh(new BoxGeometry(w, d, h), new MeshStandardMaterial({ color: colour, roughness: 0.85 }));
    m.position.set(x, y, z + h / 2);
    m.rotation.z = angle;
    m.castShadow = m.receiveShadow = true;
    this.model.add(m);
    return m;
  }

  /**
   * Buildings as the workshop plans them, with the roof off: every wall with its doorways and windows left open, and the rooms
   * inside. A ruin is its two stretches of wall.
   */
  private addBuildings(l: Layout, grown: Grown, stand: (x: number, y: number) => number): void {
    const T = 22, H = HEIGHT;
    grown.buildings.forEach((b) => {
      const z = stand(b.x, b.y), c = Math.cos(b.angle), s = Math.sin(b.angle), tone = TONE[b.look], inside = areaAt(l, b.x, b.y).inside ?? 'mixed';
      const at = (u: number, v: number): [number, number] => [b.x + u * c - v * s, b.y + u * s + v * c];
      /** A piece of wall between two local points, from z0 to z1 above the floor. */
      const piece = (a: [number, number], e: [number, number], z0: number, z1: number) => {
        const [ax, ay] = at(...a), [ex, ey] = at(...e), len = Math.hypot(ex - ax, ey - ay);
        if (len < 2 || z1 - z0 < 1) return;
        this.box(len + T * 0.5, T, z1 - z0, tone, (ax + ex) / 2, (ay + ey) / 2, z + 8 + z0, Math.atan2(ey - ay, ex - ax));
      };
      this.box(b.w, b.d, 8, 0x8d7b5e, b.x, b.y, z, b.angle);
      if (b.look === 'ruin') {
        const w = Math.round(b.w / 16) * 16, d = Math.round(b.d / 16) * 16;
        for (const run of RUIN_WALLS) for (let i = 1; i < run.length; i++) piece([run[i - 1][0] * w, run[i - 1][1] * d], [run[i][0] * w, run[i][1] * d], 0, H * 0.85);
      } else if (inside === 'detailed') {
        // (Its own generator plans the rooms and doors, which are not known here: the shell alone.)
        const hw = b.w / 2, hd = b.d / 2;
        for (const [p, q] of [[[-hw, -hd], [hw, -hd]], [[hw, -hd], [hw, hd]], [[hw, hd], [-hw, hd]], [[-hw, hd], [-hw, -hd]]] as [number, number][][]) piece(p, q, 0, H);
      } else {
        for (const wall of planHouse(b, inside).walls) {
          const dx = wall.b[0] - wall.a[0], dy = wall.b[1] - wall.a[1], len = Math.hypot(dx, dy) || 1;
          const along = (t: number): [number, number] => [wall.a[0] + (dx / len) * t, wall.a[1] + (dy / len) * t];
          let from = 0;
          for (const o of [...wall.openings].sort((p, q) => p.from - q.from)) {
            piece(along(from), along(o.from), 0, H);
            // (Under a window and over any opening.)
            if (o.z0 > 0) piece(along(o.from), along(o.to), 0, o.z0);
            piece(along(o.from), along(o.to), Math.min(H, o.z1), H);
            from = o.to;
          }
          piece(along(from), along(len), 0, H);
        }
      }
    });
  }

  private addWalls(grown: Grown, stand: (x: number, y: number) => number): void {
    const look = { wall: [118, 24, 0x8f8778], fence: [64, 7, 0x5b5346], barricade: [56, 34, 0x7b5b3b] } as const;
    for (const w of grown.walls) {
      const [h, t, colour] = look[w.kind], len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (len < 1) continue;
      const mx = (w.a[0] + w.b[0]) / 2, my = (w.a[1] + w.b[1]) / 2;
      this.box(len + t * 0.6, t, h, colour, mx, my, stand(mx, my), Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]));
    }
  }

  private addRounds(grown: Grown, stand: (x: number, y: number) => number): void {
    for (const r of grown.rounds) {
      const z = stand(r.x, r.y);
      const m = new Mesh(new CylinderGeometry(r.r * 0.8, r.r * 0.8, r.monument ? 60 : 220, 20), new MeshStandardMaterial({ color: r.monument ? 0xb9b2a2 : 0x9aa3a6, roughness: 0.8 }));
      m.rotation.x = Math.PI / 2;
      m.position.set(r.x, r.y, z + (r.monument ? 30 : 110));
      m.castShadow = m.receiveShadow = true;
      this.model.add(m);
      if (r.monument) { const o = new Mesh(new ConeGeometry(34, 190, 10), new MeshStandardMaterial({ color: 0xd9d2c0 })); o.rotation.x = Math.PI / 2; o.position.set(r.x, r.y, z + 150); o.castShadow = true; this.model.add(o); }
    }
  }

  /** Toy trees as cones and lumps, in the play area and on the out of bounds ground. */
  private addTrees(l: Layout, grown: Grown, relief: ReturnType<typeof makeRelief>, stand: (x: number, y: number) => number): void {
    type Spot = { x: number; y: number; r: number; pine: boolean };
    const spots: Spot[] = grown.trees.map((t) => ({ x: t.x, y: t.y, r: t.r, pine: t.pine }));
    const half = l.size / 2, step = { woods: 230, hills: 480, cliffs: 640 };
    for (const kind of ['woods', 'hills', 'cliffs'] as const) {
      if (!l.areas.some((a) => a.fill === 'outside' && (a.beyond ?? 'woods') === kind)) continue;
      for (let y = -half; y < half; y += step[kind]) {
        for (let x = -half; x < half; x += step[kind]) {
          const px = x + (hash(Math.round(x), Math.round(y), 5) - 0.5) * step[kind], py = y + (hash(Math.round(x), Math.round(y), 6) - 0.5) * step[kind];
          if (Math.abs(px) >= half || Math.abs(py) >= half || relief.beyondAt(px, py) !== kind || relief.outShare(px, py) < 0.7) continue;
          if (hash(Math.round(px), Math.round(py), 7) < (kind === 'woods' ? 0.15 : 0.55)) continue;
          spots.push({ x: px, y: py, r: 80 + hash(Math.round(px), Math.round(py), 8) * 60, pine: kind !== 'woods' || hash(Math.round(px), Math.round(py), 9) < 0.55 });
        }
      }
    }
    const pines = spots.filter((s) => s.pine), leafy = spots.filter((s) => !s.pine);
    const put = (list: Spot[], geometry: BufferGeometry, colour: number, lift: number) => {
      if (!list.length) return;
      const mesh = new InstancedMesh(geometry, new MeshStandardMaterial({ color: colour, roughness: 0.9, flatShading: true }), list.length);
      const m = new Matrix4(), q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
      list.forEach((s, i) => {
        const tall = s.r * lift;
        m.compose(new Vector3(s.x, s.y, stand(s.x, s.y) + tall * 0.5 + 14), q, new Vector3(s.r / 100, s.r / 100, s.r / 100));
        mesh.setMatrixAt(i, m);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.model.add(mesh);
    };
    put(pines, new ConeGeometry(100, 300, 7), 0x4d5b3b, 1.5);
    put(leafy, new IcosahedronGeometry(100, 0), 0x6d7c45, 1.2);
  }

  /** A pole and flag at each base and capture point. */
  private addPoints(l: Layout, stand: (x: number, y: number) => number): void {
    if (!l.show.points) return;
    let team = 0;
    for (const p of l.points) {
      const z = stand(p.x, p.y), spawn = p.kind === 'spawn', red = spawn ? team++ % 2 === 1 : false, colour = spawn ? (red ? 0xb7352a : 0x3a6bb0) : 0xd9d4c6;
      const pole = new Mesh(new CylinderGeometry(7, 7, spawn ? 420 : 300, 8), new MeshStandardMaterial({ color: 0x3b3128 }));
      pole.rotation.x = Math.PI / 2;
      pole.position.set(p.x, p.y, z + (spawn ? 210 : 150));
      pole.castShadow = true;
      this.model.add(pole);
      const flag = this.box(spawn ? 150 : 110, 5, spawn ? 90 : 70, colour, p.x + (spawn ? 76 : 56), p.y, z + (spawn ? 330 : 230), 0);
      flag.material = new MeshStandardMaterial({ color: colour, side: DoubleSide });
    }
  }
}
