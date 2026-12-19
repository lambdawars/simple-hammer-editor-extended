/**
 * The Resistance briefing room, as the game has it: the basement under New Little Odessa (d2_coast_03) rebuilt in
 * `maps/briefing_room.vmf` with its own brushes, textures, props and lights, drawn by the editor's own renderers.
 * The camera looks straight at the wall map; the dialog lays its editable sheet over the paper (see `onSheet`).
 */
import {
  ACESFilmicToneMapping, AmbientLight, Color, HemisphereLight, Mesh, MeshLambertMaterial, PerspectiveCamera, PlaneGeometry,
  AdditiveBlending, CanvasTexture, PointLight, Scene, Sprite, SpriteMaterial, SpotLight, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';

import { VmfDocument } from '../vmf/map.ts';
import { MaterialLibrary } from '../render/materials.ts';
import { WorldRenderer } from '../render/worldRenderer.ts';
import { EntityRenderer } from '../render/entityRenderer.ts';
import { lightSources } from '../render/lightingPreview.ts';
import type { Layout } from './model.ts';
import type { Grown } from './fill.ts';

const ROOM = 'repo:briefing_room.vmf';
/** The wall map of the room: where the game's `canalmap001` hangs (centre of the paper) and how big the paper is, in Source units. */
const PAPER = { x: 8552, y: 4237.2, z: 316, w: 74, h: 74 };
/** The printed map on the sheet: a square with a narrow margin at the sides and top and a deeper one below, where the sheet is lettered. */
const MAP = { side: 70.6, left: 1.7, top: 0.9 };
const MAP_DZ = PAPER.h / 2 - MAP.top - MAP.side / 2;
/** The tube light of the fixture over the map (its prop origin). */
const TUBE = { x: 8549.4, y: 4236.4, z: 357 };
/** How far the camera stands from the wall when the whole map is shown, and the closest it may go. */
const TILE = 2;
const STAND = 170;
const CLOSEST = 42;

export interface SheetRect { x: number; y: number; w: number; h: number }

export class BriefingView {
  readonly canvas: HTMLCanvasElement;
  readonly isLooking = false;
  /** Told where the paper is on screen (CSS pixels of the canvas) whenever that changes. */
  onSheet: (r: SheetRect) => void = () => {};
  private renderer: WebGLRenderer;
  private tubeLit = false;
  private scene = new Scene();
  private camera = new PerspectiveCamera(34, 1, 2, 6000);
  private materials = new MaterialLibrary();
  private world = new WorldRenderer(this.materials);
  private entities = new EntityRenderer(this.materials);
  private hidden = new Set<object>();
  private width = 1;
  private height = 1;
  private frame = 0;
  private running = false;
  private disposed = false;
  private last = '';
  /** The camera: its distance from the wall and where it is across it. */
  private dist = STAND;
  private paper = new MeshLambertMaterial({ color: 0xf2ede0 });
  private paperLeft = '';
  private paperRight = '';
  private cx = PAPER.x;
  private cz = PAPER.z + 10;
  /** Told the zoom (1 = the whole map) when it changes. */
  onZoom: (z: number) => void = () => {};

  constructor() {
    this.renderer = new WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.canvas = this.renderer.domElement;
    this.scene.background = new Color(0x050505);
    this.camera.up.set(0, 0, 1);
    this.world.hidden = this.entities.hidden = this.hidden;
    this.entities.showMarkers = false;
    this.materials.onKindChange = () => this.world.applyVisibility();
    this.scene.add(this.world.group, this.entities.group, new HemisphereLight(0xffe9cf, 0x2a241d, 0.45), new AmbientLight(0xffffff, 0.08));
    // A plain lit sheet laid over the game's map prop: the dialog's own sheet is multiplied over it, so the room's light falls on it.
    const sheet = new Mesh(new PlaneGeometry(PAPER.w, PAPER.h), this.paper);
    sheet.rotation.x = Math.PI / 2;
    sheet.rotation.y = Math.PI;
    sheet.position.set(PAPER.x, PAPER.y, PAPER.z);
    this.scene.add(sheet);
    this.glow();
    this.letter();
    this.place();
    void this.load();
  }

  /** What is written along the bottom edge of the sheet, left and right. */
  setCaption(left: string, right: string): void {
    if (left === this.paperLeft && right === this.paperRight) return;
    this.paperLeft = left;
    this.paperRight = right;
    this.letter();
  }

  private gritSheet: HTMLCanvasElement | null = null;

  /** Worn, grainy paper like the game's own map sheet: stains, blotches, fine grain and fibres. Made once. */
  private grit(S: number): HTMLCanvasElement {
    if (this.gritSheet) return this.gritSheet;
    let seed = 7;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d')!;
    g.fillStyle = '#bdb9ac';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 46; i++) {
      const x = rnd() * S, y = rnd() * S, r = S * (0.05 + rnd() * 0.2);
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      const dark = rnd() < 0.6;
      grad.addColorStop(0, dark ? 'rgba(88,76,58,' + (0.07 + rnd() * 0.1) + ')' : 'rgba(255,252,238,' + (0.08 + rnd() * 0.1) + ')');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 1400; i++) {
      const x = rnd() * S, y = rnd() * S, r = S * (0.002 + rnd() * 0.012);
      g.fillStyle = rnd() < 0.55 ? 'rgba(70,62,50,' + rnd() * 0.1 + ')' : 'rgba(255,252,240,' + rnd() * 0.12 + ')';
      g.beginPath();
      g.ellipse(x, y, r, r * (0.4 + rnd() * 0.8), rnd() * 3, 0, 7);
      g.fill();
    }
    g.lineCap = 'round';
    for (let i = 0; i < 1500; i++) {
      const x = rnd() * S, y = rnd() * S, len = S * (0.004 + rnd() * 0.03), a = rnd() * 6.3;
      g.strokeStyle = rnd() < 0.5 ? 'rgba(60,54,44,' + (0.05 + rnd() * 0.12) + ')' : 'rgba(255,252,240,' + (0.08 + rnd() * 0.14) + ')';
      g.lineWidth = 0.6 + rnd() * 1.4;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      g.stroke();
    }
    const img = g.getImageData(0, 0, S, S), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() + rnd() - 1) * 34;
      d[i] += n; d[i + 1] += n; d[i + 2] += n * 0.9;
    }
    g.putImageData(img, 0, 0);
    this.gritSheet = c;
    return c;
  }

  /** The sheet itself: the worn stock, darker at the edges, with the lettering in the margin under the map. */
  private letter(): void {
    const S = 2048, k = S / PAPER.w;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d')!;
    g.drawImage(this.grit(S), 0, 0);
    // The map is printed on this same stock, so the margin takes the print's own tone and mottling.
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = '#e8e8e3';
    const mx = MAP.left * k, my = MAP.top * k, ms = MAP.side * k;
    g.fillRect(0, 0, S, my);
    g.fillRect(0, my + ms, S, S - my - ms);
    g.fillRect(0, my, mx, ms);
    g.fillRect(mx + ms, my, S - mx - ms, ms);
    g.globalCompositeOperation = 'source-over';
    const y = (MAP.top + MAP.side + (PAPER.h - MAP.top - MAP.side) / 2) * k;
    g.fillStyle = 'rgba(40,42,52,0.75)';
    g.font = Math.round(1.05 * k) + 'px "Courier New", monospace';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(this.paperLeft, MAP.left * k + 4, y);
    g.textAlign = 'right';
    g.fillText(this.paperRight, (MAP.left + MAP.side) * k - 4, y);
    const old = this.paper.map;
    const map = new CanvasTexture(c);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 4;
    this.paper.map = map;
    this.paper.color.set(0xf4f2ee);
    this.paper.needsUpdate = true;
    old?.dispose();
  }

  /** The light spills out of the tube: a soft white bloom along it and warm ends, as in the game. */
  private glow(): void {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,248,225,0.55)');
    grad.addColorStop(1, 'rgba(255,240,200,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const map = new CanvasTexture(c);
    map.colorSpace = SRGBColorSpace;
    const bloom = (x: number, w: number, h: number, color: number, opacity: number) => {
      const sp = new Sprite(new SpriteMaterial({ map, color, opacity, blending: AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false }));
      sp.position.set(x, TUBE.y + 6, TUBE.z - 4.6);
      sp.scale.set(w, h, 1);
      sp.renderOrder = 10;
      this.scene.add(sp);
    };
    // Kept small: the game's tube is a bright strip with only a faint haze, and orange caps at both ends.
    bloom(TUBE.x, 96, 20, 0xfff0d0, 0.28);
    for (const side of [-1, 1]) bloom(TUBE.x + side * 28.5, 11, 11, 0xff8a30, 0.7);
  }

  private async load(): Promise<void> {
    const res = await fetch(`/api/map?id=${encodeURIComponent(ROOM)}`);
    if (!res.ok || this.disposed) return;
    const doc = VmfDocument.parse(await res.text());
    for (const e of doc.entities) if (/canalmap|weapon_rpg|npc_/i.test(`${e.get('model') ?? ''} ${e.classname}`)) this.hidden.add(e);
    this.world.sync(doc);
    this.entities.sync(doc);
    // The wood is low resolution for how close the camera comes: tile it finer so that it looks sharper (nothing else in the room is changed).
    this.world.group.traverse((o) => {
      const uv = /wood|board|plank|ply/i.test(o.name) ? (o as Mesh).geometry?.getAttribute?.('uv') : undefined;
      if (uv) { for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * TILE, uv.getY(i) * TILE); uv.needsUpdate = true; }
    });
    // The game's light is soft: the compiled map spreads it with bounces that this view does not have, so it is kept gentle.
    for (const s of lightSources(doc.entities)) {
      s.intensity *= 0.45;
      if (s.kind === 'point') {
        const l = new PointLight(s.color, s.intensity, s.distance, s.decay);
        l.position.copy(s.position);
        this.scene.add(l);
      } else {
        const l = new SpotLight(s.color, s.intensity, s.distance, s.angle, s.penumbra, s.decay);
        l.position.copy(s.position);
        l.target.position.copy(s.position).addScaledVector(s.direction!, 256);
        this.scene.add(l, l.target);
      }
    }
  }

  get zoom(): number { return STAND / this.dist; }

  private place(): void {
    // Squarely at the wall: the camera only slides and moves in, so the paper stays flat to the screen.
    this.camera.position.set(this.cx, PAPER.y + this.dist, this.cz);
    this.camera.lookAt(new Vector3(this.cx, PAPER.y, this.cz));
    this.camera.updateMatrixWorld();
    this.announce();
    this.onZoom(this.zoom);
  }

  private keepOn(): void {
    const reach = Math.max(0, PAPER.w / 2 * (1 - 1 / this.zoom)) + 6;
    this.cx = Math.max(PAPER.x - reach, Math.min(PAPER.x + reach, this.cx));
    this.cz = Math.max(PAPER.z + 10 - reach, Math.min(PAPER.z + 10 + reach, this.cz));
  }

  /** Moves the camera in or out (factor > 1 goes closer), towards a point on the paper given as fractions of its width and height. */
  dolly(factor: number, ax = 0.5, ay = 0.5): void {
    const next = Math.max(CLOSEST, Math.min(STAND, this.dist / factor));
    const s = next / this.dist;
    const wx = PAPER.x - (ax - 0.5) * MAP.side, wz = PAPER.z + MAP_DZ + (0.5 - ay) * MAP.side;
    this.cx = wx + (this.cx - wx) * s;
    this.cz = wz + (this.cz - wz) * s;
    this.dist = next;
    this.keepOn();
    this.place();
  }

  /** Slides the camera along the wall by a drag of the pointer, in screen pixels. */
  pan(dx: number, dy: number): void {
    const perPixel = (2 * this.dist * Math.tan((this.camera.fov * Math.PI) / 360)) / this.height;
    this.cx += dx * perPixel;
    this.cz += dy * perPixel;
    this.keepOn();
    this.place();
  }

  /** Where the paper falls on the canvas, in CSS pixels. */
  private sheetRect(): SheetRect {
    const corner = (dx: number, dz: number) => {
      const v = new Vector3(PAPER.x + dx, PAPER.y, PAPER.z + MAP_DZ + dz).project(this.camera);
      return [((v.x + 1) / 2) * this.width, ((1 - v.y) / 2) * this.height];
    };
    const [x0, y0] = corner(-MAP.side / 2, MAP.side / 2), [x1, y1] = corner(MAP.side / 2, -MAP.side / 2);
    return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
  }

  resize(w: number, h: number): void {
    this.width = Math.max(1, Math.floor(w));
    this.height = Math.max(1, Math.floor(h));
    this.renderer.setSize(this.width, this.height);
    this.camera.aspect = this.width / this.height;
    // Wide windows keep the paper's height; narrow ones keep its width.
    this.camera.fov = this.camera.aspect < 1.1 ? 34 * (1.1 / this.camera.aspect) : 34;
    this.camera.updateProjectionMatrix();
    this.place();
  }

  private announce(): void {
    const r = this.sheetRect();
    const key = [r.x, r.y, r.w, r.h].map(Math.round).join(',');
    if (key === this.last) return;
    this.last = key;
    this.onSheet(r);
  }

  show(_layout: Layout, _grown: Grown): void { /* the sheet is drawn by the dialog itself */ }
  home(): void { this.dist = STAND; this.cx = PAPER.x; this.cz = PAPER.z + 10; this.place(); }
  keyDown(_e?: KeyboardEvent): boolean { return false; }

  start(): void {
    if (this.running || this.disposed) return;
    this.running = true;
    const tick = () => {
      if (!this.running) return;
      this.frame = requestAnimationFrame(tick);
      this.lightTube();
      this.renderer.render(this.scene, this.camera);
    };
    tick();
  }

  /** The fixture's lit skin glows by itself (the game's `$selfillum`): drive its picture as light, brighter than anything else in the room. */
  private lightTube(): void {
    if (this.tubeLit) return;
    const info = this.materials.getModel('models/props_wasteland/prison_objects004_on');
    const mat = info.material as MeshLambertMaterial;
    if (!info.loaded || !mat.map) return;
    // The metal stays lit by the room (and a little dim); only the tube, which the texture's alpha marks, gives light of its own.
    mat.color.set(0x6a6a6a);
    mat.emissive.set(0xffffff);
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#ifdef USE_EMISSIVEMAP\n vec4 emissiveColor = texture2D( emissiveMap, vEmissiveMapUv );\n totalEmissiveRadiance *= emissiveColor.rgb * emissiveColor.a;\n#endif');
    };
    mat.emissiveMap = mat.map;
    mat.emissiveIntensity = 1.8;
    mat.needsUpdate = true;
    this.tubeLit = true;
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
