import {
  Box3, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, DoubleSide, EdgesGeometry, Group,
  Line, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, NearestFilter, PlaneGeometry, Raycaster, SphereGeometry,
  Sprite, SpriteMaterial, Vector3, type Texture,
} from 'three';
import type { Editor } from '../editor.ts';
import { GAME_VIEW } from './gameView.ts';
import { SKETCH_CELL } from '../gen/sketch.ts';
import { GOAL_INFO, type StudioPlace, type StudioState } from '../gen/missionStudio.ts';
import type { SpaceBounds, SpaceGrid, SpacePath } from '../gen/missionSpace.ts';

const START = 0x8fe0ff;
const EXIT = 0x8fcf98;
const ENEMY = 0xe0524a;
const ROUTE = 0xe9952a;
const METRE = 1 / 0.01905;

const placeColor = (p: StudioPlace): number => {
  if (p.kind === 'start') return START;
  if (p.kind === 'exit') return EXIT;
  if (p.kind === 'enemy') return ENEMY;
  return Number.parseInt(GOAL_INFO[p.goal].color.slice(1), 16);
};

const letterOf = (p: StudioPlace): string => p.kind === 'start' ? 'S' : p.kind === 'exit' ? 'X' : p.kind === 'enemy' ? '!' : GOAL_INFO[p.goal].letter;

function labelTexture(text: string, color: string, big: boolean): { tex: Texture; aspect: number } {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = `600 ${big ? 28 : 22}px Barlow, system-ui, sans-serif`;
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 20;
  const hgt = big ? 42 : 34;
  c.width = w; c.height = hgt;
  g.font = font;
  g.fillStyle = 'rgba(12,14,12,0.82)';
  g.fillRect(0, 0, w, hgt);
  if (big) { g.strokeStyle = color; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, hgt - 2); }
  g.fillStyle = color;
  g.fillText(text, 10, big ? 29 : 24);
  return { tex: new CanvasTexture(c), aspect: w / hgt };
}

/**
 * The mission layer drawn in the real editor scene: place rings, pins, labels, the route and the optional
 * scale references (10 m grid, 1.8 m person, 4.5 m car, 15 x 10 m building). It never writes to the map.
 */
export class MissionStudioOverlay {
  private editor: Editor;
  private group = new Group();
  private built = new Group();
  private ground = new Map<string, number>();
  private labels = new Map<string, { tex: Texture; aspect: number }>();
  private textures = new Set<Texture>();

  constructor(editor: Editor) {
    this.editor = editor;
    this.group.name = 'mission-studio-overlay';
    this.group.renderOrder = 12;
    this.group.visible = false;
    this.group.add(this.built);
    editor.scene.add(this.group);
  }

  show(): void { this.group.visible = true; }
  hide(): void { this.group.visible = false; }

  /** Rebuilds the overlay for the current state. Called on edits, not on every mouse move. */
  update(state: StudioState, selectedId: string | null, showScale: boolean, opts: {
    bounds?: SpaceBounds; space?: SpaceGrid | null; spaceCanvas?: HTMLCanvasElement | null;
    spacePaths?: SpacePath[]; showSpace?: boolean;
  } = {}): void {
    this.clear();
    this.ground.clear();
    for (const p of state.places) this.ground.set(p.id, this.groundAt(p.x, p.y));
    if (opts.bounds) {
      this.drawGroundFit(opts.bounds);
      this.drawBounds(opts.bounds);
    }
    if (opts.showSpace && opts.bounds && opts.spaceCanvas) this.drawSpaceOverlay(opts.bounds, opts.spaceCanvas);
    if (opts.showSpace && opts.spacePaths) this.drawPaths(opts.spacePaths);
    this.drawRoute(state);
    this.drawSideBranches(state);
    for (const p of state.places) this.drawPlace(p, p.id === selectedId);
    if (showScale) this.drawScale(state, selectedId);
  }

  private groundAt(x: number, y: number): number {
    const ray = new Raycaster(new Vector3(x, y, 40000), new Vector3(0, 0, -1));
    const hit = this.editor.world.raycast(ray);
    return hit ? Math.round(hit.point.z) : 0;
  }

  /** The lowest surface in the playable area: the base ground, not a roof near the middle. */
  private groundLevel(b: SpaceBounds): number {
    let low = Infinity;
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      const x = b.minX + ((b.maxX - b.minX) * i) / 4, y = b.minY + ((b.maxY - b.minY) * j) / 4;
      const ray = new Raycaster(new Vector3(x, y, 40000), new Vector3(0, 0, -1));
      const hit = this.editor.world.raycast(ray);
      if (hit && hit.point.z > -4096) low = Math.min(low, hit.point.z);
    }
    return Number.isFinite(low) ? Math.round(low) : 0;
  }

  private zOf(p: StudioPlace): number { return this.ground.get(p.id) ?? 0; }

  private clear(): void {
    for (const child of [...this.built.children]) {
      this.built.remove(child);
      child.traverse((o) => {
        const mesh = o as Mesh;
        mesh.geometry?.dispose?.();
        const mat = mesh.material as MeshBasicMaterial | SpriteMaterial | LineBasicMaterial | undefined;
        if (mat) {
          const map = (mat as SpriteMaterial).map as Texture | null | undefined;
          map?.dispose?.();
          mat.dispose();
        }
      });
    }
    for (const t of this.textures) t.dispose();
    this.textures.clear();
    this.labels.clear();
  }

  private ring(x: number, y: number, z: number, r: number, color: number): void {
    const pos: number[] = [], col: number[] = [];
    const c = new Color(color);
    const segs = 64;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      pos.push(x + Math.cos(a0) * r, y + Math.sin(a0) * r, z, x + Math.cos(a1) * r, y + Math.sin(a1) * r, z);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    const line = new LineSegments(geo, new LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.95 }));
    line.renderOrder = 13;
    line.frustumCulled = false;
    this.built.add(line);
  }

  private segment(a: Vector3, b: Vector3, color: number, opacity = 1): void {
    const geo = new BufferGeometry().setFromPoints([a, b]);
    const line = new Line(geo, new LineBasicMaterial({ color, depthTest: false, transparent: true, opacity }));
    line.renderOrder = 13;
    line.frustumCulled = false;
    this.built.add(line);
  }

  private label(text: string, at: Vector3, color: string, big = false): void {
    const key = `${text}|${color}|${big}`;
    let l = this.labels.get(key);
    if (!l) {
      l = labelTexture(text, color, big);
      this.labels.set(key, l);
      this.textures.add(l.tex);
    }
    const s = new Sprite(new SpriteMaterial({ map: l.tex, depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
    const th = big ? 0.034 : 0.024;
    s.scale.set(th * l.aspect, th, 1);
    s.position.copy(at);
    s.renderOrder = 15;
    this.built.add(s);
  }

  private drawGroundFit(b: SpaceBounds): void {
    const z = this.groundLevel(b);
    const w = b.maxX - b.minX, h = b.maxY - b.minY, t = 32;
    // A base slab under the map, visible where the map has no ground or is clipped at the boundary.
    this.box(new Vector3((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, z - t / 2 - 2), new Vector3(w, h, t), 0x3b4436, 0.96);
    // A skirt closes the cut edge so the map reads as a finite slab, not a hole.
    const sk = 512;
    this.box(new Vector3((b.minX + b.maxX) / 2, b.minY, z - sk / 2), new Vector3(w, t, sk), 0x2b3229, 0.96);
    this.box(new Vector3((b.minX + b.maxX) / 2, b.maxY, z - sk / 2), new Vector3(w, t, sk), 0x2b3229, 0.96);
    this.box(new Vector3(b.minX, (b.minY + b.maxY) / 2, z - sk / 2), new Vector3(t, h, sk), 0x2b3229, 0.96);
    this.box(new Vector3(b.maxX, (b.minY + b.maxY) / 2, z - sk / 2), new Vector3(t, h, sk), 0x2b3229, 0.96);
  }

  private drawBounds(b: SpaceBounds): void {
    const z = this.groundLevel(b) + 24;
    const a = new Vector3(b.minX, b.minY, z), c = new Vector3(b.maxX, b.minY, z);
    const d = new Vector3(b.maxX, b.maxY, z), e = new Vector3(b.minX, b.maxY, z);
    for (const [p, q] of [[a, c], [c, d], [d, e], [e, a]] as [Vector3, Vector3][]) this.segment(p, q, 0xf0d060, 0.95);
    // a low translucent strip and corner posts read as a boundary from the RTS camera
    const w = b.maxX - b.minX, h = b.maxY - b.minY;
    const cz = z + 12;
    this.box(new Vector3((b.minX + b.maxX) / 2, b.minY, cz), new Vector3(w, 24, 24), 0xf0d060, 0.2);
    this.box(new Vector3((b.minX + b.maxX) / 2, b.maxY, cz), new Vector3(w, 24, 24), 0xf0d060, 0.2);
    this.box(new Vector3(b.minX, (b.minY + b.maxY) / 2, cz), new Vector3(24, h, 24), 0xf0d060, 0.2);
    this.box(new Vector3(b.maxX, (b.minY + b.maxY) / 2, cz), new Vector3(24, h, 24), 0xf0d060, 0.2);
    for (const p of [a, c, d, e]) this.box(p.clone().add(new Vector3(0, 0, 140)), new Vector3(48, 48, 260), 0xf0d060, 0.22);
    const cx = Math.round((b.maxX - b.minX) / SKETCH_CELL), cy = Math.round((b.maxY - b.minY) / SKETCH_CELL);
    const mx = (b.minX + b.maxX) / 2, my = (b.minY + b.maxY) / 2;
    const metres = `${Math.round((b.maxX - b.minX) * 0.01905)} × ${Math.round((b.maxY - b.minY) * 0.01905)} m`;
    this.label(`Playable · ${cx} × ${cy} cells · ${metres}`, new Vector3(mx, my, z + 260), '#f0d060');
  }

  private drawSpaceOverlay(b: SpaceBounds, canvas: HTMLCanvasElement): void {
    const tex = new CanvasTexture(canvas);
    tex.flipY = false;
    tex.magFilter = NearestFilter;
    tex.minFilter = NearestFilter;
    this.textures.add(tex);
    const w = b.maxX - b.minX, h = b.maxY - b.minY;
    const z = this.groundLevel(b) + 6;
    const plane = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.62, depthWrite: false, depthTest: false, side: DoubleSide }));
    plane.position.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, z);
    plane.renderOrder = 11;
    this.built.add(plane);
  }

  private drawPaths(paths: SpacePath[]): void {
    for (const path of paths) {
      if (path.points.length < 2) continue;
      const points: Vector3[] = [];
      for (const [x, y] of path.points) points.push(new Vector3(x, y, this.groundAt(x, y) + 18));
      const color = path.blocked ? 0xe0524a : path.narrow ? 0xe8a33a : 0x5fd16a;
      const line = new Line(new BufferGeometry().setFromPoints(points), new LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
      line.renderOrder = 14;
      line.frustumCulled = false;
      this.built.add(line);
      if (path.blocked) {
        const mid = points[Math.floor(points.length / 2)];
        this.label('No walkable path', mid.clone().add(new Vector3(0, 0, 90)), '#e0524a');
      }
    }
  }

  private drawSideBranches(state: StudioState): void {
    const main = state.places.filter((p) => p.kind === 'goal' && !p.optional);
    for (const side of state.places.filter((p) => p.kind === 'goal' && p.optional)) {
      const parent = main.find((p) => p.id === side.parent) ?? main[main.length - 1];
      if (!parent) continue;
      const z = Math.min(this.zOf(parent), this.zOf(side)) + 24;
      const a = new Vector3(parent.x, parent.y, z), b = new Vector3(side.x, side.y, z);
      this.segment(a, b, 0x7fd1c1, 0.75);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      this.label('Optional', mid.clone().add(new Vector3(0, 0, 100)), '#7fd1c1');
    }
  }

  private drawRoute(state: StudioState): void {
    const route = state.places.filter((p) => p.kind !== 'enemy' && !p.optional);
    const pos: number[] = [];
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i];
      const az = this.zOf(a) + 24, bz = this.zOf(b) + 24;
      pos.push(a.x, a.y, az, b.x, b.y, bz);
      const mid = new Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (az + bz) / 2 + 60);
      const units = Math.hypot(b.x - a.x, b.y - a.y);
      const metres = Math.round(units * 0.01905);
      const seconds = Math.round((units * 1.15) / 224);
      this.label(`${metres} m  ·  ${seconds} s`, mid, '#d8d6cf');
    }
    if (!pos.length) return;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    const line = new LineSegments(geo, new LineBasicMaterial({ color: ROUTE, depthTest: false, transparent: true, opacity: 0.9 }));
    line.renderOrder = 14;
    line.frustumCulled = false;
    this.built.add(line);
  }

  private drawPlace(p: StudioPlace, selected: boolean): void {
    const z = this.zOf(p);
    const color = placeColor(p);
    this.ring(p.x, p.y, z + 3, p.radius, color);
    if (selected) this.ring(p.x, p.y, z + 6, p.radius + 24, 0xffffff);
    // a small disc and a post at the pin
    const disc = new Mesh(new CircleGeometry(p.kind === 'enemy' ? 26 : 32, 24), new MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false, side: DoubleSide }));
    disc.position.set(p.x, p.y, z + 5);
    disc.renderOrder = 13;
    this.built.add(disc);
    this.segment(new Vector3(p.x, p.y, z), new Vector3(p.x, p.y, z + 220), color, 0.8);
    this.label(`${letterOf(p)}  ${p.name}${p.optional ? ' · optional' : ''}`, new Vector3(p.x, p.y, z + 270), selected ? '#ffffff' : '#ece9e2', true);
  }

  private box(center: Vector3, size: Vector3, color: number, opacity = 0.35): void {
    const geo = new BoxGeometry(size.x, size.y, size.z);
    const mesh = new Mesh(geo, new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    mesh.position.copy(center);
    mesh.renderOrder = 12;
    this.built.add(mesh);
    const edges = new LineSegments(new EdgesGeometry(geo), new LineBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false }));
    edges.position.copy(center);
    edges.renderOrder = 14;
    this.built.add(edges);
  }

  private drawScale(state: StudioState, selectedId: string | null): void {
    const anchor = (selectedId ? state.places.find((p) => p.id === selectedId) : undefined) ?? state.places.find((p) => p.kind === 'start') ?? state.places[0];
    if (!anchor) return;
    const z = this.zOf(anchor);
    const originX = anchor.x + 320, originY = anchor.y - 320;
    // 10 m grid (10 m = 524.9 units)
    const step = 10 * METRE, half = 40 * METRE;
    const pos: number[] = [], col: number[] = [];
    const c = new Color(0x6f8a9e);
    for (let i = -4; i <= 4; i++) {
      const o = i * step;
      pos.push(originX - half, originY + o, z + 2, originX + half, originY + o, z + 2);
      pos.push(originX + o, originY - half, z + 2, originX + o, originY + half, z + 2);
      const a = i === 0 ? 0.5 : 0.22;
      for (let k = 0; k < 4; k++) col.push(c.r * a, c.g * a, c.b * a);
    }
    const grid = new BufferGeometry();
    grid.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    grid.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    const lines = new LineSegments(grid, new LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.8 }));
    lines.renderOrder = 12;
    lines.frustumCulled = false;
    this.built.add(lines);
    this.label('10 m grid', new Vector3(originX, originY - half - 80, z + 40), '#8fb8d8');
    // a 1.8 m person, a 4.5 m car and a 15 x 10 m building footprint, in units
    const px = originX + 320, py = originY;
    const personH = 1.8 * METRE;
    const body = new Mesh(new BoxGeometry(20, 20, personH * 0.72), new MeshBasicMaterial({ color: 0xe0b070, transparent: true, opacity: 0.9, depthTest: false }));
    body.position.set(px, py, z + personH * 0.36);
    body.renderOrder = 13;
    this.built.add(body);
    const head = new Mesh(new SphereGeometry(9, 12, 8), new MeshBasicMaterial({ color: 0xe0b070, depthTest: false }));
    head.position.set(px, py, z + personH * 0.88);
    head.renderOrder = 13;
    this.built.add(head);
    this.label('1.8 m person', new Vector3(px, py, z + personH + 70), '#e0b070');
    const carX = originX + 900, carY = originY;
    this.box(new Vector3(carX, carY, z + 1.5 * METRE / 2), new Vector3(4.5 * METRE, 1.8 * METRE, 1.5 * METRE), 0x6b9ac4, 0.55);
    this.label('4.5 m car', new Vector3(carX, carY, z + 1.5 * METRE + 70), '#6b9ac4');
    const bx = originX + 1700, by = originY + 200;
    this.box(new Vector3(bx, by, z + 3 * METRE), new Vector3(15 * METRE, 10 * METRE, 6 * METRE), 0xc7a06a, 0.18);
    this.label('15 × 10 m building', new Vector3(bx, by, z + 6 * METRE + 70), '#c7a06a');
  }

  /** Frames all route places and, when given, the playable boundary. */
  overview(state: StudioState, bounds?: SpaceBounds): void {
    const route = state.places.filter((p) => p.kind !== 'enemy');
    if (!route.length && !bounds) return;
    const box = new Box3();
    for (const p of route) {
      const z = this.zOf(p), pad = Math.max(1000, p.radius + 600);
      box.union(new Box3(new Vector3(p.x - pad, p.y - pad, z - 200), new Vector3(p.x + pad, p.y + pad, z + 600)));
    }
    if (bounds) {
      const z = this.groundLevel(bounds);
      box.union(new Box3(new Vector3(bounds.minX, bounds.minY, z - 200), new Vector3(bounds.maxX, bounds.maxY, z + 600)));
    }
    const size = box.getSize(new Vector3());
    const grow = new Vector3(Math.max(0, 3600 - size.x) / 2, Math.max(0, 3600 - size.y) / 2, 0);
    this.editor.frameBox(box.expandByVector(grow));
  }

  /** The game's RTS camera, looking at a place. */
  gameView(p: StudioPlace): void {
    const z = this.zOf(p);
    const target = new Vector3(p.x, p.y, z + 64);
    this.editor.gameViewAt(target, 1200 / Math.sin((GAME_VIEW.pitchDeg * Math.PI) / 180));
  }

  focus(p: StudioPlace): void {
    const z = this.zOf(p);
    this.editor.frameBox(new Box3(new Vector3(p.x - 1600, p.y - 1600, z - 200), new Vector3(p.x + 1600, p.y + 1600, z + 800)));
  }
}
