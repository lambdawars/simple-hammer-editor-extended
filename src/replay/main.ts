// 3D replay viewer for Lambda Wars AI traces (replay.html). Reads a replay JSON made by lw_train/tools/trace_to_replay.py,
// the map as a decompiled VMF, and draws both with the editor's own renderers and the game's textures and models.
import {
  AmbientLight, BufferGeometry, Float32BufferAttribute, Line, LineBasicMaterial, LineDashedMaterial, OctahedronGeometry, RingGeometry, BoxGeometry, CircleGeometry, Color, CylinderGeometry, DirectionalLight, HemisphereLight, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, LineSegments, OrthographicCamera, WebGLRenderTarget, CanvasTexture, Vector2, type Material, MeshLambertMaterial, PerspectiveCamera, PlaneGeometry, Quaternion, Scene, Vector3, WebGLRenderer, Euler,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VmfDocument } from '../vmf/map.ts';
import { WorldRenderer } from '../render/worldRenderer.ts';
import { EntityRenderer } from '../render/entityRenderer.ts';
import { MaterialLibrary } from '../render/materials.ts';
import { loadModel, type SourceModel } from '../assets/mdl.ts';
import { UNIT_CATALOG } from '../lw/unitCatalog.ts';

const REPLAY_DIR = '/@fs/C:/antigravity/rts model/lw_train/docs/replays/';
const MAP_DIR = '/@fs/C:/lambda wars/bspsrc-windows/mapsrc/';
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const PCOL = ['#4aa3ff', '#ff5b5b', '#4cd08a', '#ffb454'];

interface Replay {
  name: string; map: string; types: string[]; players: Record<string, { name: string; faction: string; ai?: string }>; owners: number[];
  cost: Record<string, number>; bmodels: Record<string, string>; frames: [number, number[][], Record<string, [string, string[], number][]>?, (number[] | null)[]?][]; T: number; flags?: number[][]; watchRadii?: number[];
  unitOrders?: Record<string, [number, number, number, number, string][]>; unitIds?: number[][];
  beliefs?: Record<string, Record<string, any>[]>;
  vo?: number[]; army?: Record<string, { pos: [number, string, number, number, number, number | null, number | null, string, number[] | null, number | null, number | null][]; orders: [number, string, number, number, number][]; duty?: unknown[][] } | string | Record<string, unknown>>;
  series: Record<string, number[][]>; builds: Record<string, [number, string, string, number, number, number, number][]>;
  battles: { name: string; t0: number; t1: number; x: number; y: number; n: number; lost: Record<string, number>; units: Record<string, Record<string, number>> }[];
}
// frame row: [id, kind, type, owner, x, y, hp, prog, yaw, vis]
const ATX = 10, ATY = 11; // unit rows: where the enemy it is shooting at stands
const CAPP = 10, CAPBY = 11; // flag rows: capture progress 0..1 and the owner number capturing
const ID = 0, KIND = 1, TYPE = 2, OWN = 3, X = 4, Y = 5, HP = 6, PROG = 7, YAW = 8;
// series row: [t, req, inc, pop, cap, flags, lvl, units, army, armyValue, buildings]

const fmt = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const pretty = (n: string) => n.replace(/^build_(reb|comb)_/, '').replace(/^unit_(rebel_|combine_)?/, '').replace(/_/g, ' ');
const msg = (t: string | null) => { const m = $('#msg'); if (t == null) m.style.display = 'none'; else { m.style.display = 'flex'; m.textContent = t; } };

const aiLabel = (a?: string | null) => (a === 'cpu_wars_macro' ? 'new macro AI' : a === 'cpu_wars_veryhard' ? 'old Very Hard AI' : a === 'cpu_wars_default' ? 'default AI' : a ? a.replace('cpu_wars_', '') : '');

/** Replay list: every converted game, longest first, with who played whom. */
async function landing(): Promise<void> {
  type Ent = { name: string; map: string; T: number; battles: number; army: boolean; mtime: number; raid_on?: boolean | null; raids?: number; guards?: number; players: { owner: number; name: string; faction: string; ai?: string }[] };
  let idx: Ent[] = [];
  try { idx = await (await fetch(`${REPLAY_DIR}index.json`)).json(); } catch { /* none yet */ }
  idx.sort((a, b) => b.mtime - a.mtime);
  const m = $('#msg'); m.style.display = 'block'; m.style.overflow = 'auto'; m.style.whiteSpace = 'normal'; m.style.textAlign = 'left'; m.style.padding = '28px 40px'; m.style.color = '#d4deee';
  const ago = (t: number) => { const s = Date.now() / 1000 - t; return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 86400 ? `${(s / 3600).toFixed(1)} h ago` : `${Math.round(s / 86400)} d ago`; };
  let filter = 'all';
  const draw = () => {
    const list = idx.filter((e) => filter === 'all' || (filter === 'raids' && (e.raids ?? 0) > 0) || (filter === 'army' && e.army) || (filter === 'long' && e.T >= 600));
    const rows = list.map((e) => `<a class="rpc" href="?r=${e.name}"><div class="rt">${fmt(e.T)}<span class="ago">${ago(e.mtime)}</span></div><div class="rm">${e.map}</div>
      <div class="rp">${e.players.map((p, i) => `<span style="color:${PCOL[i % 4]}">${p.faction} <small>${aiLabel(p.ai)}</small></span>`).join(' <i>vs</i> ')}</div>
      <div class="rs2">${e.battles} fights${e.army ? ' · army overlay' : ''}${e.raid_on === true ? ' · <b class="rdb">raids + guards ON</b>' : e.raid_on === false ? ' · raids off' : ''}${e.raids ? ` · ${e.raids} raids, ${e.guards ?? 0} guard sends` : ''}<br>${new Date(e.mtime * 1000).toLocaleString()} · <code>${e.name}</code></div></a>`).join('');
    m.innerHTML = `<h2 style="margin:0 0 4px;font-weight:600">Replays</h2><div style="color:#7f8da3;margin-bottom:10px">Most recent first. Add a game with <code>python tools/open_replay.py TRACE_NAME</code> in lw_train.</div>
      <div class="rfil">${[['all', 'All'], ['raids', 'With raids / guards'], ['army', 'Army overlay'], ['long', '10 min +']].map(([k, l]) => `<button data-f="${k}" class="${filter === k ? 'on' : ''}">${l}</button>`).join('')} <span style="color:#7f8da3">${list.length} replays</span></div>
      <div class="rgrid">${rows || 'No replays match.'}</div>`;
    m.querySelectorAll<HTMLElement>('.rfil button').forEach((bt) => bt.onclick = () => { filter = bt.dataset.f!; draw(); });
  };
  draw();
}

async function main(): Promise<void> {
  const name = new URLSearchParams(location.search).get('r');
  if (!name) { await landing(); return; }
  msg('Loading replay…');
  const rp: Replay = await (await fetch(`${REPLAY_DIR}${name}.json`)).json();
  const col = new Map<number, string>(); rp.owners.forEach((o, i) => col.set(o, PCOL[i % 4]));
  const oi = (o: number) => rp.owners.indexOf(o);
  $('#mapname').textContent = rp.map;
  $('#vs').innerHTML = rp.owners.map((o) => `<span style="color:${col.get(o)}">${rp.players[o]?.name ?? o} (${rp.players[o]?.faction ?? ''}${(rp.players[o] as { ai?: string })?.ai ? ', ' + aiLabel((rp.players[o] as { ai?: string }).ai) : ''})</span>`).join(' <span style="color:#7f8da3">vs</span> ');
  document.title = `${rp.map} replay`;

  // ---- scene
  const host = $('#view');
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  host.appendChild(renderer.domElement);
  const scene = new Scene(); scene.background = new Color(0x070b12);
  scene.add(new HemisphereLight(0xdde6f2, 0x6a6258, 1.9));
  const sun = new DirectionalLight(0xffffff, 2.1); sun.position.set(0.6, -0.8, 1.3); scene.add(sun);
  scene.add(new AmbientLight(0xffffff, 0.35));
  const camera = new PerspectiveCamera(38, 1, 20, 200000); camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.96; controls.zoomToCursor = true;
  // camera as in the editor: WASD flies along the view (like noclip), Q/E down/up, Shift faster; right-drag looks around;
  // left drag orbits, middle drag pans, the wheel zooms to the cursor.
  controls.mouseButtons = { LEFT: 0, MIDDLE: 2, RIGHT: -1 as unknown as 0 };
  const flyKeys = new Set<string>(); let looking = false;
  addEventListener('keydown', (e) => { if ((e.target as HTMLElement)?.tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'range') return; if (e.ctrlKey || e.metaKey || e.altKey) return; flyKeys.add(e.code); });
  addEventListener('keyup', (e) => flyKeys.delete(e.code)); addEventListener('blur', () => flyKeys.clear());
  renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
  renderer.domElement.addEventListener('pointerdown', (e) => { if (e.button === 2) { looking = true; renderer.domElement.setPointerCapture(e.pointerId); } });
  addEventListener('pointerup', (e) => { if (e.button === 2) looking = false; });
  addEventListener('pointermove', (e) => {
    if (!looking) return;
    const d = controls.target.clone().sub(camera.position); const len = d.length();
    d.applyAxisAngle(new Vector3(0, 0, 1), -e.movementX * 0.004);
    const right = new Vector3().crossVectors(d, camera.up).normalize();
    const pitched = d.clone().applyAxisAngle(right, -e.movementY * 0.004);
    if (Math.abs(pitched.z / pitched.length()) < 0.985) d.copy(pitched);
    controls.target.copy(camera.position).addScaledVector(d.normalize(), len);
  });
  const flyStep = (dt: number): void => {
    if (!flyKeys.size) return;
    const f = controls.target.clone().sub(camera.position).normalize(); const right = new Vector3().crossVectors(f, camera.up).normalize();
    const mv = new Vector3();
    if (flyKeys.has('KeyW')) mv.add(f); if (flyKeys.has('KeyS')) mv.sub(f);
    if (flyKeys.has('KeyD')) mv.add(right); if (flyKeys.has('KeyA')) mv.sub(right);
    if (flyKeys.has('KeyE')) mv.z += 1; if (flyKeys.has('KeyQ')) mv.z -= 1;
    if (!mv.lengthSq()) return;
    if (gameCam) { mv.set((flyKeys.has('KeyD') ? 1 : 0) - (flyKeys.has('KeyA') ? 1 : 0), (flyKeys.has('KeyW') ? 1 : 0) - (flyKeys.has('KeyS') ? 1 : 0), 0); if (!mv.lengthSq()) return; }
    followId = null;
    mv.normalize().multiplyScalar(2200 * (flyKeys.has('ShiftLeft') || flyKeys.has('ShiftRight') ? 3 : 1) * dt);
    camera.position.add(mv); controls.target.add(mv); focusing = 0;
  };
  const resize = () => { const w = host.clientWidth - 358, h = host.clientHeight; renderer.setSize(Math.max(100, w), h); renderer.domElement.style.width = `${Math.max(100, w)}px`; camera.aspect = Math.max(100, w) / h; camera.updateProjectionMatrix(); };
  addEventListener('resize', resize); resize();

  // ---- game camera: the angle, lens and controls of the in-game strategic camera (default), or the free editor camera
  const PITCH = 65 * Math.PI / 180, GAME_FOV = 73.74, FREE_FOV = 38, DIST_MIN = 500, DIST_MAX = 3400;
  let gameCam = true, gameDist = 1250;
  let followId: number | null = null;   // the unit the camera stays on
  const applyGameCam = (): void => {
    const g = controls.target;
    camera.position.set(g.x, g.y - Math.cos(PITCH) * gameDist, g.z + Math.sin(PITCH) * gameDist);
    camera.lookAt(g);
  };
  const setCamMode = (game: boolean): void => {
    gameCam = game; controls.enabled = !game; camera.fov = game ? GAME_FOV : FREE_FOV; camera.updateProjectionMatrix();
    $('#cam').textContent = game ? 'Camera: game' : 'Camera: free'; $('#cam').classList.toggle('on', game);
    $('#hint').textContent = game ? 'drag or WASD move · wheel zoom · click the minimap to jump' : 'WASD fly · Q/E down/up · Shift fast · right-drag look · middle-drag pan';
  };
  let dragging = false;
  renderer.domElement.addEventListener('pointerdown', (e) => { if (gameCam) { dragging = true; renderer.domElement.setPointerCapture(e.pointerId); } });
  addEventListener('pointerup', () => { dragging = false; });
  addEventListener('pointermove', (e) => {
    if (!gameCam || !dragging) return;
    const perPx = 2 * Math.tan(GAME_FOV * Math.PI / 360) * gameDist / Math.max(1, renderer.domElement.clientHeight);
    controls.target.x -= e.movementX * perPx; controls.target.y += e.movementY * perPx / Math.sin(PITCH); focusing = 0;
  });
  renderer.domElement.addEventListener('wheel', (e) => { if (!gameCam) return; e.preventDefault(); gameDist = Math.min(DIST_MAX, Math.max(DIST_MIN, gameDist * (e.deltaY > 0 ? 1.12 : 1 / 1.12))); }, { passive: false });

  // ---- world (decompiled VMF)
  const materials = new MaterialLibrary();
  const world = new WorldRenderer(materials); const ents = new EntityRenderer(materials);
  materials.onKindChange = () => world.applyVisibility();
  scene.add(world.group); scene.add(ents.group);
  msg('Loading map…');
  const vres = await fetch(`${MAP_DIR}${rp.map}_d.vmf`);
  if (vres.ok) {
    const doc = VmfDocument.parse(await vres.text());
    world.sync(doc); ents.sync(doc); ents.setVisibility(true, false);
  } else { console.warn('no decompiled VMF for', rp.map); }

  // bounds of the action
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const [, rows] of rp.frames) for (const r of rows) { if (r[X] < x0) x0 = r[X]; if (r[X] > x1) x1 = r[X]; if (r[Y] < y0) y0 = r[Y]; if (r[Y] > y1) y1 = r[Y]; }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, span = Math.max(x1 - x0, y1 - y0) + 1500;
  const fit = () => { controls.target.set(cx, cy, 0); camera.position.set(cx, cy - span * 0.75, span * 0.95); gameDist = DIST_MAX; followId = null; };
  fit();
  $('#fit').onclick = fit;

  // ---- ground height (cached per 64-unit cell)
  const gcache = new Map<number, number>();
  const groundZ = (x: number, y: number): number => {
    const k = (Math.floor(x / 64) + 4096) * 8192 + (Math.floor(y / 64) + 4096);
    let z = gcache.get(k);
    if (z === undefined) {
      const col = world.column(x, y).ups.filter((u) => u.nz > 0.5);
      z = col.length ? Math.max(...col.map((u) => u.z)) : 0;
      gcache.set(k, z);
    }
    return z;
  };

  // ---- per-type views
  const catalog = new Map(UNIT_CATALOG.map((u) => [u.unittype, u]));
  const cap = new Map<number, number>(); // max instances per type
  for (const [, rows] of rp.frames) { const c = new Map<number, number>(); for (const r of rows) c.set(r[TYPE], (c.get(r[TYPE]) ?? 0) + 1); for (const [k, v] of c) cap.set(k, Math.max(cap.get(k) ?? 0, v)); }
  interface TV { name: string; kind: number; model: SourceModel | null; scale: number; air: number; meshes: InstancedMesh[]; box?: InstancedMesh; radius: number }
  const tv = new Map<number, TV>();
  msg('Loading unit and building models…');
  const wanted: { i: number; path: string | null; scale: number; air: number; kind: number }[] = [];
  rp.types.forEach((n, i) => {
    if (n.startsWith('control_point')) return;
    const u = catalog.get(n);
    const isB = n.startsWith('build_');
    const path = isB ? (rp.bmodels[n] ?? rp.bmodels[n.replace(/_(tutorial|destroyhq)$/, '')] ?? null) : (u?.model ?? null);
    wanted.push({ i, path, scale: u?.scale ?? 1, air: u?.air ?? 0, kind: isB ? 1 : 0 });
  });
  const models = await Promise.all(wanted.map((w) => (w.path ? loadModel(w.path).catch(() => null) : Promise.resolve(null))));
  const boxGeo = new BoxGeometry(1, 1, 1); boxGeo.translate(0, 0, 0.5);
  const unitMat = new MeshLambertMaterial({ color: 0xdddddd });
  wanted.forEach((w, k) => {
    const m = models[k]; const n = cap.get(w.i) ?? 0;
    const v: TV = { name: rp.types[w.i], kind: w.kind, model: m, scale: w.scale, air: w.air, meshes: [], radius: 0 };
    if (!n) { tv.set(w.i, v); return; }
    if (m) {
      const skinRow = m.skins[0] ?? [];
      for (const part of m.parts) {
        const mat = materials.getModel(skinRow[part.skinRef] ?? skinRow[0] ?? 'debug/debugempty');
        const im = new InstancedMesh(part.geometry, mat.material, n); im.frustumCulled = false; im.count = 0; scene.add(im); v.meshes.push(im);
      }
      const s = m.bounds.getSize(new Vector3()); v.radius = Math.max(s.x, s.y) / 2 * w.scale; if (!w.kind) v.radius = Math.min(v.radius, 34);
    } else {
      const box = new InstancedMesh(boxGeo, unitMat, n); box.frustumCulled = false; box.count = 0; scene.add(box); v.box = box;
      v.radius = w.kind ? 110 : 26;
    }
    tv.set(w.i, v);
  });
  // team rings, flags, hp bars
  const maxRows = Math.max(...rp.frames.map((f) => f[1].length), 1);
  const ringGeo = new CircleGeometry(1, 28);
  const rings = new InstancedMesh(ringGeo, new MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false }), maxRows);
  rings.frustumCulled = false; rings.renderOrder = 2; scene.add(rings);
  const barGeo = new PlaneGeometry(1, 1);
  const barBg = new InstancedMesh(barGeo, new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.7, depthWrite: false }), maxRows);
  const barFg = new InstancedMesh(barGeo, new MeshBasicMaterial({ color: 0xffffff, depthWrite: false }), maxRows);
  for (const b of [barBg, barFg]) { b.frustumCulled = false; b.renderOrder = 10; (b.material as MeshBasicMaterial).depthTest = false; (b.material as MeshBasicMaterial).transparent = true; scene.add(b); }
  const poleGeo = new CylinderGeometry(14, 14, 1, 8); poleGeo.rotateX(Math.PI / 2); poleGeo.translate(0, 0, 0.5);
  const poles = new InstancedMesh(poleGeo, new MeshLambertMaterial({ color: 0xffffff }), 40); poles.frustumCulled = false; scene.add(poles);
  const bannerGeo = new BoxGeometry(150, 12, 80); bannerGeo.translate(75, 0, -40);
  const banners = new InstancedMesh(bannerGeo, new MeshLambertMaterial({ color: 0xffffff }), 40); banners.frustumCulled = false; scene.add(banners);
  const flagRing = new InstancedMesh(ringGeo, new MeshBasicMaterial({ transparent: true, opacity: 0.22, depthWrite: false }), 40); flagRing.frustumCulled = false; flagRing.renderOrder = 1; scene.add(flagRing);
  // capture zone outline, a base plinth per upgrade level, and gold pips on the pole (one per upgrade level)
  const rimGeo = new RingGeometry(0.955, 1, 64);
  const flagRim = new InstancedMesh(rimGeo, new MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false }), 40); flagRim.frustumCulled = false; flagRim.renderOrder = 3; scene.add(flagRim);
  const plinthGeo = new CylinderGeometry(1, 1.12, 1, 24); plinthGeo.rotateX(Math.PI / 2); plinthGeo.translate(0, 0, 0.5);
  const plinth = new InstancedMesh(plinthGeo, new MeshLambertMaterial({ color: 0xffffff }), 40); plinth.frustumCulled = false; scene.add(plinth);
  const pips = new InstancedMesh(new OctahedronGeometry(34), new MeshBasicMaterial({ color: 0xffd23f }), 80); pips.frustumCulled = false; scene.add(pips);
  const flagIdx = new Map<string, number>(); // flag number by position (F1, F2, ...)
  for (const [, rows] of rp.frames) for (const r of rows) if (r[KIND] === 2) { const k = `${r[X]},${r[Y]}`; if (!flagIdx.has(k)) flagIdx.set(k, flagIdx.size + 1); }
  const ZONE = 380;
  const lvlOf = (n: string) => (n.includes('lvl2') ? 2 : n.includes('lvl1') ? 1 : 0);
  // per flag: [time, owner, level] whenever it changes
  const flagTl = new Map<number, [number, number, number][]>();
  for (const [ft, rows] of rp.frames) for (const r of rows) if (r[KIND] === 2) {
    const id = flagIdx.get(`${r[X]},${r[Y]}`)!; const a = flagTl.get(id) ?? []; const lv = lvlOf(rp.types[r[TYPE]]);
    if (!a.length || a[a.length - 1][1] !== r[OWN] || a[a.length - 1][2] !== lv) a.push([ft, r[OWN], lv]); flagTl.set(id, a);
  }
  const flagPos = new Map<number, [number, number]>(); for (const [k, id] of flagIdx) { const [fx_, fy_] = k.split(',').map(Number); flagPos.set(id, [fx_, fy_]); }
  // capture progress: an arc around the capture zone, filled clockwise from the top in the capturing player's colour
  const arcs: { mesh: Mesh; bucket: number }[] = [];
  for (let i = 0; i < 24; i++) { const m = new Mesh(new RingGeometry(0.8, 0.93, 4, 1, 0, 0.01), new MeshBasicMaterial({ color: 0xffffff, side: 2, transparent: true, opacity: 0.95, depthTest: false })); m.renderOrder = 6; m.visible = false; scene.add(m); arcs.push({ mesh: m, bucket: -1 }); }
  let arcUse = 0;
  function setArc(x: number, y: number, z: number, prog: number, hex: string): void {
    const a = arcs[arcUse++]; if (!a) return;
    const b = Math.round(prog * 48);
    if (b !== a.bucket) { a.mesh.geometry.dispose(); const len = Math.max(0.01, b / 48 * Math.PI * 2); a.mesh.geometry = new RingGeometry(0.8, 0.93, Math.max(2, b), 1, Math.PI / 2 - len, len); a.bucket = b; }
    (a.mesh.material as MeshBasicMaterial).color.set(hex); a.mesh.position.set(x, y, z + 8); a.mesh.scale.set(ZONE, ZONE, 1); a.mesh.visible = true;
  }
  const flagEls = new Map<number, HTMLElement>(); let flagInfo: { id: number; x: number; y: number; z: number; owner: number; lvl: number; busy: boolean; prog: number; by: number; up: number; quiet: number; def: number; en: number }[] = [];


  let fogView = -2; // -2 both players' vision, -1 fog off, 0/1 one player's view
  // ---- fog of war: the map is darkened outside what the players can see. Sight comes from where each player's units,
  // buildings and flags are (radii below are estimates; the trace only records which entities each player sees).
  const SIGHT = { unit: 1150, building: 1500, flag: 800 };
  const FOG = { dark: 0.42, explored: 0.42 }; // same level: no separate "unexplored" blackness, just dimmed ground outside anyone's sight
  const fogRes = 512, fm = 3500;
  const fogMinX = x0 - fm, fogMinY = y0 - fm, fogW = x1 - x0 + 2 * fm, fogH = y1 - y0 + 2 * fm;
  const mkCanvas = () => { const cv = document.createElement('canvas'); cv.width = cv.height = fogRes; const cx = cv.getContext('2d')!; cx.fillStyle = '#000'; cx.fillRect(0, 0, fogRes, fogRes); return { cv, cx }; };
  const visC = mkCanvas(), expC = mkCanvas();
  const visTex = new CanvasTexture(visC.cv), expTex = new CanvasTexture(expC.cv);
  const fogU = { fogVis: { value: visTex }, fogExp: { value: expTex }, fogMin: { value: new Vector2(fogMinX, fogMinY) }, fogSize: { value: new Vector2(fogW, fogH) }, fogOn: { value: 1 }, fogDark: { value: FOG.dark }, fogExpl: { value: FOG.explored } };
  const fogFrag = `uniform sampler2D fogVis; uniform sampler2D fogExp; uniform vec2 fogMin; uniform vec2 fogSize; uniform float fogOn; uniform float fogDark; uniform float fogExpl; varying vec3 vFogPos;`;
  const fogCode = `if (fogOn > 0.5) { vec2 fuv = (vFogPos.xy - fogMin) / fogSize; float inb = step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
    float fv = texture2D(fogVis, fuv).r * inb; float fe = texture2D(fogExp, fuv).r * inb; gl_FragColor.rgb *= max(fv, mix(fogDark, fogExpl, fe)); }`;
  const fogWrapped = new WeakMap<Material, unknown>(); const fogSkip = new Set<Material>();
  function patchFog(mat: Material): void {
    const m = mat as MeshLambertMaterial;
    if (fogSkip.has(mat) || fogWrapped.get(mat) === m.onBeforeCompile) return;
    const prev = m.onBeforeCompile; const prevKey = m.customProgramCacheKey;
    const wrap = (sh: any, r: any) => {
      prev.call(m, sh, r);
      Object.assign(sh.uniforms, fogU);
      sh.vertexShader = 'varying vec3 vFogPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vec4 fwp = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\n fwp = instanceMatrix * fwp;\n#endif\n vFogPos = (modelMatrix * fwp).xyz;');
      sh.fragmentShader = fogFrag + '\n' + sh.fragmentShader.replace('#include <dithering_fragment>', fogCode + '\n#include <dithering_fragment>');
    };
    m.onBeforeCompile = wrap; fogWrapped.set(mat, wrap);
    m.customProgramCacheKey = () => (prevKey ? prevKey.call(m) : '') + '|fog'; m.needsUpdate = true;
  }
  const patchAll = () => scene.traverse((o) => { const mm = (o as Mesh).material as Material | Material[] | undefined; if (!mm) return; for (const x of Array.isArray(mm) ? mm : [mm]) if (x instanceof MeshLambertMaterial) patchFog(x); });
  let fogSrc: number[] = []; // x, y, radius per source this frame
  let expT = -1;
  const fx = (x: number) => (x - fogMinX) / fogW * fogRes, fy = (y: number) => (1 - (y - fogMinY) / fogH) * fogRes;
  const stamp = document.createElement('canvas'); stamp.width = stamp.height = 128;
  { const s = stamp.getContext('2d')!; const g = s.createRadialGradient(64, 64, 64 * 0.45, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)'); s.fillStyle = g; s.fillRect(0, 0, 128, 128); }
  const blob = (cx: CanvasRenderingContext2D, x: number, y: number, r: number) => {
    const prx = r / fogW * fogRes, pry = r / fogH * fogRes; cx.drawImage(stamp, fx(x) - prx, fy(y) - pry, prx * 2, pry * 2);
  };
  const fogPlayers = (): number[] => (fogView === -2 ? rp.owners : fogView >= 0 ? [rp.owners[fogView]] : []);
  const sourcesAt = (rows: number[][], _tt: number, out: number[]) => {
    const own = fogPlayers();
    for (const r of rows) { if (!own.includes(r[OWN])) continue;
      out.push(r[X], r[Y], r[KIND] === 2 ? SIGHT.flag : r[KIND] === 1 ? SIGHT.building : SIGHT.unit); }
  };
  function fogUpdate(tt: number): void {
    fogU.fogOn.value = fogView === -1 ? 0 : 1; if (fogView === -1) return;
    visC.cx.globalCompositeOperation = 'source-over'; visC.cx.fillStyle = '#000'; visC.cx.fillRect(0, 0, fogRes, fogRes); visC.cx.globalCompositeOperation = 'lighten';
    for (let i = 0; i < fogSrc.length; i += 3) blob(visC.cx, fogSrc[i], fogSrc[i + 1], fogSrc[i + 2]);
    visTex.needsUpdate = true;
    if (FOG.dark === FOG.explored) return;             // explored ground looks the same as unexplored: nothing to keep
    // explored memory: grows while playing forward; rebuilt from earlier samples after a seek
    expC.cx.globalCompositeOperation = 'lighten';
    if (expT < 0 || tt < expT - 1 || tt - expT > 40) {
      expC.cx.globalCompositeOperation = 'source-over'; expC.cx.fillStyle = '#000'; expC.cx.fillRect(0, 0, fogRes, fogRes); expC.cx.globalCompositeOperation = 'lighten';
      for (const [ft, rows] of rp.frames) { if (ft > tt) break; if (Math.round(ft) % 15 !== 0) continue; const tmp: number[] = []; sourcesAt(rows, ft, tmp); for (let i = 0; i < tmp.length; i += 3) blob(expC.cx, tmp[i], tmp[i + 1], tmp[i + 2]); }
    }
    for (let i = 0; i < fogSrc.length; i += 3) blob(expC.cx, fogSrc[i], fogSrc[i + 1], fogSrc[i + 2]);
    expT = tt; expTex.needsUpdate = true;
  }

  // ---- combat: attack lines (unit -> the enemy it is shooting), damage pulses (health dropped since the last sample), destroyed markers
  const MAXL = 900, MAXD = 400;
  const segGeo = new BufferGeometry(); segGeo.setAttribute('position', new Float32BufferAttribute(new Float32Array(MAXL * 6), 3)); segGeo.setAttribute('color', new Float32BufferAttribute(new Float32Array(MAXL * 6), 3));
  const segs = new LineSegments(segGeo, new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthTest: false })); segs.frustumCulled = false; segs.renderOrder = 8; scene.add(segs);
  const sparks = new InstancedMesh(new OctahedronGeometry(26), new MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.95 }), MAXL); sparks.frustumCulled = false; sparks.renderOrder = 8; scene.add(sparks);
  const dmgRings = new InstancedMesh(new RingGeometry(0.82, 1, 28), new MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.85, depthTest: false, side: 2 }), maxRows); dmgRings.frustumCulled = false; dmgRings.renderOrder = 7; scene.add(dmgRings);
  const xa = new BoxGeometry(105, 14, 3); xa.rotateZ(Math.PI / 4); const xb = new BoxGeometry(105, 14, 3); xb.rotateZ(-Math.PI / 4);
  const crosses = new InstancedMesh(mergeGeometries([xa, xb])!, new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), MAXD); crosses.frustumCulled = false; crosses.renderOrder = 2; scene.add(crosses);
  // when things disappeared between two samples (destroyed), kept for a few seconds of playback
  const deaths: { t: number; x: number; y: number; kind: number; owner: number }[] = [];
  for (let i = 0; i + 1 < rp.frames.length; i++) {
    const nxt = new Set(rp.frames[i + 1][1].map((r) => r[ID]));
    for (const r of rp.frames[i][1]) if (r[KIND] !== 2 && !nxt.has(r[ID])) deaths.push({ t: rp.frames[i + 1][0], x: r[X], y: r[Y], kind: r[KIND], owner: r[OWN] });
  }
  let showCombat = true, segN = 0, sparkN = 0, dmgN = 0, wall = 0;
  const ATTACK_RANGE = 1700;

  // ---- flag watch: how long each held flag has been without an enemy fighter nearby (replay JSON "fs" per sample: owner, level, own fighters near, enemy fighters near, nearest enemy distance)
  let quietFi = -1; let quietArr: number[] = [];
  const flagQuiet = (fi: number): number[] => {
    if (fi === quietFi) return quietArr;
    quietFi = fi; quietArr = [];
    const nf = rp.flags?.length ?? 0;
    for (let i = 0; i < nf; i++) {
      const cur = rp.frames[fi][3]?.[i]; if (!cur || !cur[0]) { quietArr.push(-1); continue; }
      let k = fi; while (k > 0) { const f = rp.frames[k - 1][3]?.[i]; if (!f || f[0] !== cur[0] || f[3] > 0) break; k--; }
      quietArr.push(rp.frames[fi][0] - rp.frames[k][0] + (cur[3] > 0 ? -1 : 0));
      if (cur[3] > 0) quietArr[i] = 0;
    }
    return quietArr;
  };

  // ---- order lines: from each fighter to where the army last told it to go (runs recorded with army_record)
  const MAXO = 1600;
  const ordersData = rp.unitOrders ?? {}; const hasOrders = Object.keys(ordersData).length > 0;
  let showOrders = hasOrders, showKey = true;
  const ordGeo = new BufferGeometry(); ordGeo.setAttribute('position', new Float32BufferAttribute(new Float32Array(MAXO * 6), 3)); ordGeo.setAttribute('color', new Float32BufferAttribute(new Float32Array(MAXO * 6), 3));
  const ordLines = new LineSegments(ordGeo, new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthTest: false })); ordLines.frustumCulled = false; ordLines.renderOrder = 7; scene.add(ordLines);
  const ordEnds = new InstancedMesh(new RingGeometry(0.55, 1, 4), new MeshBasicMaterial({ color: 0xffffff, side: 2, transparent: true, opacity: 0.9, depthTest: false }), MAXO); ordEnds.frustumCulled = false; ordEnds.renderOrder = 7; scene.add(ordEnds);
  const pickGeo = new BufferGeometry(); pickGeo.setAttribute('position', new Float32BufferAttribute(new Float32Array(6), 3));
  const pickLine = new Line(pickGeo, new LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true })); pickLine.frustumCulled = false; pickLine.renderOrder = 9; scene.add(pickLine);
  const ORDER_COL = ['', '#39e06a', '#ff9d2e']; const ORDER_NAME = ['no order', 'move', 'attack-move'];
  const orderNow = new Map<number, { kind: number; x: number; y: number; reason: string }>(); // by viewer track id
  function orderLines(fi: number, tt: number): void {
    orderNow.clear();
    const pairs = rp.unitIds?.[fi] ?? [];
    const eidOf = new Map<number, number>(); for (let i = 0; i + 1 < pairs.length; i += 2) eidOf.set(pairs[i], pairs[i + 1]);
    let n = 0, ne = 0; const ends = new Set<string>();
    const pa = ordGeo.getAttribute('position') as Float32BufferAttribute, ca = ordGeo.getAttribute('color') as Float32BufferAttribute;
    for (const u of unitsNow) {
      const eid = eidOf.get(u.id); const list = eid == null ? undefined : ordersData[String(eid)];
      if (!list) continue;
      let lo = 0, hi = list.length - 1, k = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid][0] <= tt) { k = mid; lo = mid + 1; } else hi = mid - 1; }
      if (k < 0) continue;
      const [, kind, x, y, reason] = list[k];
      orderNow.set(u.id, { kind, x, y, reason });
      if (!showOrders || !kind || n >= MAXO) continue;
      const z = groundZ(x, y) + 20; c.set(ORDER_COL[kind]); const k6 = n * 6;
      pa.array[k6] = u.x; pa.array[k6 + 1] = u.y; pa.array[k6 + 2] = u.z + 20; pa.array[k6 + 3] = x; pa.array[k6 + 4] = y; pa.array[k6 + 5] = z;
      for (const j of [0, 3]) { ca.array[k6 + j] = c.r; ca.array[k6 + j + 1] = c.g; ca.array[k6 + j + 2] = c.b; }
      n++;
      const key = `${kind},${x},${y}`; if (!ends.has(key)) { ends.add(key); m4.compose(pos.set(x, y, z), q.identity(), sc.set(46, 46, 1)); ordEnds.setMatrixAt(ne, m4); ordEnds.setColorAt(ne, c); ne++; }
    }
    ordGeo.setDrawRange(0, n * 2); pa.needsUpdate = true; ca.needsUpdate = true;
    ordEnds.count = ne; ordEnds.instanceMatrix.needsUpdate = true; if (ordEnds.instanceColor) ordEnds.instanceColor.needsUpdate = true;
    // the unit under the pointer (or followed) has its line picked out
    const id = under ?? followId; const u = id == null ? undefined : unitsNow.find((w) => w.id === id); const o = id == null ? undefined : orderNow.get(id);
    pickLine.visible = !!(showOrders && u && o && o.kind);
    if (pickLine.visible) { const p = pickGeo.getAttribute('position') as Float32BufferAttribute; (p.array as Float32Array).set([u!.x, u!.y, u!.z + 25, o!.x, o!.y, groundZ(o!.x, o!.y) + 25]); p.needsUpdate = true; }
  }

  // ---- army overlay (from the army controller's log): trail, heading to the target, rally point
  type ArmyLog = { pos: [number, string, number, number, number, number | null, number | null, string, number[] | null, number | null, number | null][]; orders: [number, string, number, number, number][] };
  const raidFlags = new Map<number, { by: number; n: number }>();
  const armyOf = (o: number): ArmyLog | null => { const a = rp.army?.[String(o)] as ArmyLog | string | undefined; return a && typeof a !== 'string' && (a as ArmyLog).pos ? (a as ArmyLog) : null; };
  const MODECOL: Record<string, string> = { gather: '#4aa3ff', push: '#ff5b5b', defend: '#ffb454', retreat: '#b48cff', fallback: '#e07bd8' };
  interface Ov { trail: Line; head: Line; tgt: Mesh; rally: Mesh; el: HTMLElement }
  const ov = new Map<number, Ov>();
  const ovLabels = $('#labels');
  rp.owners.forEach((o, i) => {
    if (!armyOf(o)) return;
    const mkLine = (dash: boolean) => { const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute(new Float32Array(3 * 40), 3)); const l = new Line(g, dash ? new LineDashedMaterial({ color: PCOL[i % 4], dashSize: 120, gapSize: 90, depthTest: false, transparent: true, opacity: 0.95 }) : new LineBasicMaterial({ color: PCOL[i % 4], depthTest: false, transparent: true, opacity: 0.8 })); l.frustumCulled = false; l.renderOrder = 9; scene.add(l); return l; };
    const tgt = new Mesh(new RingGeometry(150, 200, 32), new MeshBasicMaterial({ color: PCOL[i % 4], side: 2, depthTest: false, transparent: true, opacity: 0.9 })); tgt.renderOrder = 9; scene.add(tgt);
    const rally = new Mesh(new OctahedronGeometry(90), new MeshBasicMaterial({ color: PCOL[i % 4], depthTest: false, transparent: true, opacity: 0.9 })); rally.renderOrder = 9; scene.add(rally);
    const el = document.createElement('div'); el.className = 'fl'; ovLabels.appendChild(el);
    ov.set(o, { trail: mkLine(false), head: mkLine(true), tgt, rally, el });
  });
  let showArmy = true;
  function armyUpdate(tt: number): void {
    const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
    raidFlags.clear();
    for (const [o, v] of ov) {
      const a = armyOf(o)!; const vis = showArmy && tt >= (a.pos[0]?.[0] ?? 1e9);
      v.tgt.visible = v.rally.visible = vis; v.trail.visible = v.head.visible = vis && !showOrders; v.el.style.display = vis ? 'block' : 'none';
      if (!vis) continue;
      let k = 0; while (k + 1 < a.pos.length && a.pos[k + 1][0] <= tt) k++;
      const p0 = a.pos[k], p1 = a.pos[Math.min(k + 1, a.pos.length - 1)];
      const f = p1[0] > p0[0] ? Math.min(1, (tt - p0[0]) / (p1[0] - p0[0])) : 0;
      const cx = p0[3] + (p1[3] - p0[3]) * f, cy = p0[4] + (p1[4] - p0[4]) * f, cz = groundZ(cx, cy) + 60;
      const col = MODECOL[p0[1]] ?? '#ffffff';
      if (p0[8]) { let best = 0, bd = 400; for (const [fid, fpos] of flagPos) { const dd = Math.hypot(fpos[0] - p0[8]![0], fpos[1] - p0[8]![1]); if (dd < bd) { bd = dd; best = fid; } } if (best) raidFlags.set(best, { by: o, n: p0[9] ?? 0 }); }
      // trail: the last ~100 s of army centres
      const pts: number[] = []; for (let j = Math.max(0, k - 6); j <= k; j++) pts.push(a.pos[j][3], a.pos[j][4], groundZ(a.pos[j][3], a.pos[j][4]) + 60); pts.push(cx, cy, cz);
      const attr = v.trail.geometry.getAttribute('position') as Float32BufferAttribute; attr.array.fill(0); (attr.array as Float32Array).set(pts.slice(-120)); attr.needsUpdate = true; v.trail.geometry.setDrawRange(0, Math.min(40, pts.length / 3));
      // heading
      const hasT = p0[5] != null; v.tgt.visible = hasT; v.head.visible = hasT && !showOrders;
      if (hasT) {
        const tx = p0[5]!, ty = p0[6]!, tz = groundZ(tx, ty) + 40;
        v.tgt.position.set(tx, ty, tz); (v.tgt.material as MeshBasicMaterial).color.set(col);
        const ha = v.head.geometry.getAttribute('position') as Float32BufferAttribute; (ha.array as Float32Array).set([cx, cy, cz, tx, ty, tz]); ha.needsUpdate = true; v.head.geometry.setDrawRange(0, 2); v.head.computeLineDistances();
        (v.head.material as LineDashedMaterial).color.set(col);
      }
      // rally point = the last "stage" order before now
      let rl: ArmyLog['orders'][number] | null = null; for (const od of a.orders) { if (od[0] > tt) break; if (od[1] === 'stage') rl = od; }
      v.rally.visible = !!rl; if (rl) v.rally.position.set(rl[3], rl[4], groundZ(rl[3], rl[4]) + 120);
      pos.set(cx, cy, cz + 160).project(camera);
      v.el.style.left = `${(pos.x * 0.5 + 0.5) * w}px`; v.el.style.top = `${(-pos.y * 0.5 + 0.5) * h}px`; v.el.style.color = col;
      v.el.style.display = pos.z < 1 ? 'block' : 'none';
      v.el.textContent = `${rp.players[o]?.name ?? o}: ${p0[1]} · ${p0[2]} units${hasT ? ' → ' + (p0[7] ?? 'target') : ''}${p0[9] ? ` · RAID ${p0[9]}` : ''}${p0[10] ? ` · guarding ${p0[10]}` : ''}`;
    }
  }
  // ---- what each AI believes: remembered enemy buildings as rings (colour = the believer; white = nothing of theirs stands there now)
  const beliefAt = (o: number, tt: number): Record<string, any> | undefined => { let b: Record<string, any> | undefined; for (const e of rp.beliefs?.[String(o)] ?? []) { if (e.t <= tt) b = e; else break; } return b; };
  const GHOSTS = 60; let showBel = false;
  const ghosts = rp.owners.slice(0, 2).map((_, i) => Array.from({ length: GHOSTS }, () => {
    const m = new Mesh(new RingGeometry(90, 130, 24), new MeshBasicMaterial({ color: PCOL[i % 4], side: 2, depthTest: false, transparent: true, opacity: 0.6 })); m.renderOrder = 8; m.visible = false; scene.add(m); return m;
  }));
  function ghostUpdate(tt: number): void {
    rp.owners.slice(0, 2).forEach((o, i) => {
      const b = showBel ? beliefAt(o, tt) : undefined; const list: [string, number, number][] = b?.bpos ?? [];
      const foe = rp.owners[1 - i]; const rows = rp.frames[frameAt(tt)][1];
      ghosts[i].forEach((m, k) => {
        const g = list[k]; m.visible = !!g; if (!g) return;
        const real = rows.some((r) => r[KIND] === 1 && r[OWN] === foe && Math.hypot(r[X] - g[1], r[Y] - g[2]) < 350);
        m.position.set(g[1], g[2], groundZ(g[1], g[2]) + 30); (m.material as MeshBasicMaterial).color.set(real ? PCOL[i % 4] : '#ffffff');
      });
    });
  }
  const vo = rp.vo ?? rp.owners;

  // ---- playback state
  let t = 0, speed = 8, playing = false, follow = false;
  let unitsNow: { id: number; x: number; y: number; z: number; type: string; owner: number; hp: number }[] = [];
  const m4 = new Matrix4(), q = new Quaternion(), sc = new Vector3(), pos = new Vector3(), c = new Color();
  const E = new Euler();
  const frameAt = (tt: number): number => { let lo = 0, hi = rp.frames.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (rp.frames[mid][0] <= tt) lo = mid; else hi = mid - 1; } return lo; };
  const nextIndex = (fi: number): Map<number, number[]> => { const mm = new Map<number, number[]>(); for (const r of rp.frames[fi][1]) mm.set(r[ID], r); return mm; };
  let cacheFi = -1; let nextMap = new Map<number, number[]>();
  let stats = { units: [0, 0, 0, 0], builds: [0, 0, 0, 0], types: [new Map<string, number>(), new Map<string, number>(), new Map<string, number>(), new Map<string, number>()] };

  function draw(tt: number): void {
    const fi = frameAt(tt);
    const f0 = rp.frames[fi], f1 = rp.frames[Math.min(fi + 1, rp.frames.length - 1)];
    const a = f1[0] > f0[0] ? Math.min(1, Math.max(0, (tt - f0[0]) / (f1[0] - f0[0]))) : 0;
    if (cacheFi !== fi) { nextMap = nextIndex(Math.min(fi + 1, rp.frames.length - 1)); cacheFi = fi; }
    const counts = new Map<number, number>();
    fogSrc = []; flagInfo = []; arcUse = 0; segN = sparkN = dmgN = 0; unitsNow = [];
    let ri = 0, bi = 0, fl = 0;
    stats = { units: [0, 0, 0, 0], builds: [0, 0, 0, 0], types: [new Map(), new Map(), new Map(), new Map()] };
    for (const r of f0[1]) {
      if (fogView >= 0 && r[OWN] !== rp.owners[fogView] && r[KIND] !== 2) { const vi = vo.indexOf(rp.owners[fogView]); const vm = r[9]; if (vi >= 0 && vm !== undefined && vm !== -1 && !(vm & (1 << vi))) continue; }
      const nx = nextMap.get(r[ID]);
      let x = r[X], y = r[Y], yaw = r[YAW];
      if (nx) { x += (nx[X] - x) * a; y += (nx[Y] - y) * a; let d = nx[YAW] - yaw; d = ((d + 540) % 360) - 180; yaw += d * a; }
      if (fogView !== -1 && (fogView === -2 || r[OWN] === rp.owners[fogView])) fogSrc.push(x, y, r[KIND] === 2 ? SIGHT.flag : r[KIND] === 1 ? SIGHT.building : SIGHT.unit);
      const o = oi(r[OWN]); const hex = o >= 0 ? PCOL[o % 4] : '#8a96a8';
      const typeName = rp.types[r[TYPE]];
      if (r[KIND] === 2) { // flag: grey and empty when neutral; owner colour when captured; plinth, taller pole and gold pips per upgrade level
        if (fl >= 40) continue;
        const z = groundZ(x, y); const lvl = lvlOf(typeName); const neutral = o < 0; const h = 300 + lvl * 140;
        const col = neutral ? '#9aa3b2' : hex;
        m4.compose(pos.set(x, y, z), q.identity(), sc.set(1, 1, h)); poles.setMatrixAt(fl, m4); poles.setColorAt(fl, c.set(neutral ? '#6f7887' : '#d8e0ee'));
        m4.compose(pos.set(x, y, z + h), q.identity(), sc.set(neutral ? 0.55 : 1 + lvl * 0.3, 1, neutral ? 0.7 : 1 + lvl * 0.3)); banners.setMatrixAt(fl, m4); banners.setColorAt(fl, c.set(col));
        m4.compose(pos.set(x, y, z + 3), q.identity(), sc.set(ZONE, ZONE, 1)); flagRing.setMatrixAt(fl, m4); flagRing.setColorAt(fl, c.set(col));
        m4.compose(pos.set(x, y, z + 5), q.identity(), sc.set(ZONE, ZONE, 1)); flagRim.setMatrixAt(fl, m4); flagRim.setColorAt(fl, c.set(col));
        const pr = 60 + lvl * 50, ph = lvl ? 18 + lvl * 26 : 1;
        m4.compose(pos.set(x, y, z), q.identity(), sc.set(lvl ? pr : 0.01, lvl ? pr : 0.01, ph)); plinth.setMatrixAt(fl, m4); plinth.setColorAt(fl, c.set(col));
        for (let pi = 0; pi < 2; pi++) { m4.compose(pos.set(x, y, z + h + 80 + pi * 80), q.identity(), sc.set(pi < lvl ? 1 : 0.0001, pi < lvl ? 1 : 0.0001, pi < lvl ? 1 : 0.0001)); pips.setMatrixAt(fl * 2 + pi, m4); }
        let cprog = r[CAPP] ?? 0; const cby = r[CAPBY] ?? 0; if (nx && nx[CAPBY] === cby && nx[CAPP] > cprog && nx[CAPP] < 0.999) cprog += (nx[CAPP] - cprog) * a; const capturing = cprog > 0.004 && cprog < 0.996 && cby > 0;
        if (capturing) { const bo = oi(cby); setArc(x, y, z, cprog, bo >= 0 ? PCOL[bo % 4] : '#ffffff'); }
        flagInfo.push({ id: flagIdx.get(`${r[X]},${r[Y]}`) ?? 0, x, y, z: z + h + 220, owner: r[OWN], lvl, busy: (r[PROG] ?? 100) < 100, prog: capturing ? cprog : 0, by: capturing ? cby : 0, up: Math.min(1, Math.max(0, (r[PROG] ?? 100) / 100)), quiet: flagQuiet(fi)[(flagIdx.get(`${r[X]},${r[Y]}`) ?? 1) - 1] ?? -1, def: f0[3]?.[(flagIdx.get(`${r[X]},${r[Y]}`) ?? 1) - 1]?.[2] ?? 0, en: f0[3]?.[(flagIdx.get(`${r[X]},${r[Y]}`) ?? 1) - 1]?.[3] ?? 0 });
        fl++; continue;
      }
      const v = tv.get(r[TYPE]); if (!v) continue;
      const n = counts.get(r[TYPE]) ?? 0; counts.set(r[TYPE], n + 1);
      const z = groundZ(x, y) + (v.air || 0);
      if (r[KIND] === 0) unitsNow.push({ id: r[ID], x, y, z, type: typeName, owner: r[OWN], hp: r[HP] });
      if (showCombat) {
        const tx = r[ATX], ty = r[ATY];
        if (tx != null && ty != null && segN < MAXL && ((wall * 9 + r[ID]) % 3) < 2) {
          const dx = tx - x, dy = ty - y;
          if (dx * dx + dy * dy < ATTACK_RANGE * ATTACK_RANGE) {
            const tz = groundZ(tx, ty) + 70; const pa = segs.geometry.getAttribute('position') as Float32BufferAttribute, ca = segs.geometry.getAttribute('color') as Float32BufferAttribute;
            c.set(hex); const k6 = segN * 6;
            pa.array[k6] = x; pa.array[k6 + 1] = y; pa.array[k6 + 2] = z + 70; pa.array[k6 + 3] = tx; pa.array[k6 + 4] = ty; pa.array[k6 + 5] = tz;
            ca.array[k6] = c.r; ca.array[k6 + 1] = c.g; ca.array[k6 + 2] = c.b; ca.array[k6 + 3] = 1; ca.array[k6 + 4] = 1; ca.array[k6 + 5] = 1;
            segN++;
            m4.compose(pos.set(tx, ty, tz), q.identity(), sc.set(1, 1, 1)); sparks.setMatrixAt(sparkN, m4); sparks.setColorAt(sparkN, c); sparkN++;
          }
        }
        if (nx && nx[HP] < r[HP] - 0.5 && dmgN < maxRows) {
          const pulse = 1 + 0.18 * Math.sin(wall * 14 + r[ID]); const rad = Math.max(v.radius, 30) * 1.35 * pulse;
          m4.compose(pos.set(x, y, z + 6), q.identity(), sc.set(rad, rad, 1)); dmgRings.setMatrixAt(dmgN++, m4);
        }
      }
      const prog = r[PROG] ?? 100; const grow = r[KIND] === 1 && prog < 100 ? Math.max(0.12, prog / 100) : 1;
      q.setFromEuler(E.set(0, 0, yaw * Math.PI / 180));
      m4.compose(pos.set(x, y, z), q, sc.set(v.scale, v.scale, v.scale * grow));
      for (const im of v.meshes) im.setMatrixAt(n, m4);
      if (v.box) { const s = v.kind ? 200 : 40; m4.compose(pos, q, sc.set(s, s, s * (v.kind ? 0.7 : 1.8) * grow)); v.box.setMatrixAt(n, m4); v.box.setColorAt(n, c.set(hex)); }
      if (r[KIND] === 1) { stats.builds[Math.max(0, o)]++; } else stats.units[Math.max(0, o)]++;
      const tm = stats.types[Math.max(0, o)]; const sn = pretty(typeName); tm.set(sn, (tm.get(sn) ?? 0) + 1);
      // team ring
      m4.compose(pos.set(x, y, z + 3), q.identity(), sc.set(Math.max(v.radius, 22) * 1.05, Math.max(v.radius, 22) * 1.05, 1)); rings.setMatrixAt(ri, m4); rings.setColorAt(ri, c.set(hex)); ri++;
      // hp bar: every unit, and buildings once hurt. Sized with the camera so it reads at any zoom.
      if (r[KIND] === 0 || r[HP] < 99) {
        const far = gameCam ? gameDist : camera.position.distanceTo(pos.set(x, y, z));
        const bh = Math.max(9, far * 0.0105); const w = r[KIND] ? Math.max(v.radius * 1.6, 120) : Math.max(56, far * 0.042);
        const hz = z + (r[KIND] ? 280 : 105); const hp = Math.max(0, Math.min(1, r[HP] / 100));
        q.copy(camera.quaternion);
        m4.compose(pos.set(x, y, hz), q, sc.set(w + bh * 0.35, bh * 1.35, 1)); barBg.setMatrixAt(bi, m4);
        const shift = new Vector3(-(w * (1 - hp)) / 2, 0, 0).applyQuaternion(camera.quaternion); // empties from the right
        m4.compose(pos.set(x, y, hz).add(shift), q, sc.set(Math.max(1, w * hp), bh, 1)); barFg.setMatrixAt(bi, m4);
        barFg.setColorAt(bi, c.setHSL(0.33 * hp, 0.85, 0.5)); bi++;
      }
    }
    for (const [ti, v] of tv) { const n = counts.get(ti) ?? 0; for (const im of v.meshes) { im.count = n; im.instanceMatrix.needsUpdate = true; } if (v.box) { v.box.count = n; v.box.instanceMatrix.needsUpdate = true; if (v.box.instanceColor) v.box.instanceColor.needsUpdate = true; } }
    rings.count = ri; rings.instanceMatrix.needsUpdate = true; if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
    barBg.count = barFg.count = bi; for (const b of [barBg, barFg]) { b.instanceMatrix.needsUpdate = true; if (b.instanceColor) b.instanceColor.needsUpdate = true; }
    for (let ai = arcUse; ai < arcs.length; ai++) arcs[ai].mesh.visible = false;
    // combat layer
    segs.geometry.setDrawRange(0, segN * 2); (segs.geometry.getAttribute('position') as Float32BufferAttribute).needsUpdate = true; (segs.geometry.getAttribute('color') as Float32BufferAttribute).needsUpdate = true;
    sparks.count = sparkN; sparks.instanceMatrix.needsUpdate = true; if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true;
    dmgRings.count = dmgN; dmgRings.instanceMatrix.needsUpdate = true;
    let cn = 0;
    if (showCombat) for (const d of deaths) {
      const age = tt - d.t; if (age < 0 || age > 8 || cn >= MAXD) continue;
      const k = (d.kind === 1 ? 2.6 : 1) * (1.15 - age / 8 * 0.7); const oo = oi(d.owner);
      m4.compose(pos.set(d.x, d.y, groundZ(d.x, d.y) + 5), q.identity(), sc.set(k, k, 1)); crosses.setMatrixAt(cn, m4); crosses.setColorAt(cn, c.set(oo >= 0 ? PCOL[oo % 4] : '#ffffff').lerp(new Color('#ffffff'), 0.5)); cn++;
    }
    crosses.count = cn; crosses.instanceMatrix.needsUpdate = true; if (crosses.instanceColor) crosses.instanceColor.needsUpdate = true;
    segs.visible = sparks.visible = dmgRings.visible = crosses.visible = showCombat;
    pips.count = fl * 2; pips.instanceMatrix.needsUpdate = true;
    for (const im of [poles, banners, flagRing, flagRim, plinth]) { im.count = fl; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  }

  // ---- DOM: cards, resources, tabs
  const series = (o: number, tt: number) => { const s = rp.series[o] ?? []; let r = s[0]; for (const x of s) { if (x[0] <= tt) r = x; else break; } return r; };
  let tab = 'sum';
  const num = (v: number | null | undefined) => (v == null ? '–' : Math.round(v).toLocaleString());
  /** One icon per flag this player holds or is taking: team colour circle, level number inside, rings for progress. */
  function flagRow(o: number, i: number): string {
    // oldest capture first; flags still being taken go last
    const since = (id: number): number => { let at = 1e9, prev = -1; for (const e of flagTl.get(id) ?? []) { if (e[0] > t) break; if (e[1] === o && prev !== o) at = e[0]; if (e[1] !== o) at = 1e9; prev = e[1]; } return at; };
    const mine = [...flagInfo].filter((f) => f.owner === o || (f.by === o && f.prog > 0)).sort((a, b) => (a.owner === o ? since(a.id) : 1e9 + a.id) - (b.owner === o ? since(b.id) : 1e9 + b.id) || a.id - b.id);
    const col = PCOL[i % 4];
    const icons = mine.map((f) => {
      const owned = f.owner === o; const takenBy = owned && f.prog > 0 && f.by !== o ? PCOL[Math.max(0, oi(f.by)) % 4] : '';
      let ring = owned ? col : '#26334b'; let ringP = 100; let inner = col; let innerP = 100; let tip = `F${f.id}: ${f.lvl ? 'level ' + f.lvl : 'base'}`;
      if (!owned) { inner = '#0f1829'; innerP = Math.round(f.prog * 100); ring = '#26334b'; tip = `F${f.id}: being captured ${innerP}%`; }
      else if (takenBy) { ring = takenBy; ringP = Math.round(f.prog * 100); tip += ` · being taken ${ringP}%`; }
      else if (f.busy) { ring = '#ffd23f'; ringP = Math.round(f.up * 100); tip += ` · upgrading to level ${f.lvl + 1} ${ringP}%`; }
      const ringBg = owned && !takenBy && !f.busy ? ring : `conic-gradient(${ring} ${ringP}%, #1b2740 0)`;
      const inBg = owned ? inner : `conic-gradient(${col} ${innerP}%, ${inner} 0)`;
      return `<span class="fi${f.lvl === 2 ? ' l2' : ''}" title="${tip}" style="background:${ringBg}"><span class="in" style="background:${inBg}">${owned ? f.lvl : '·'}</span><small>F${f.id}</small></span>`;
    }).join('');
    return `<div class="flags">${icons || '<span class="nof">no flags</span>'}</div>`;
  }
  /** What each production building is making right now, like the production tab in a spectator view. */
  function prodBlock(o: number, s: number[] | undefined): string {
    const q = rp.frames[frameAt(t)][2]?.[String(o)] ?? [];
    const idle = s?.[18] ?? null;
    const head = `<div class="ph">Production<span>${q.length} building${q.length === 1 ? '' : 's'} busy${idle != null ? ` · <b class="${idle > 0 ? 'idl' : ''}">${idle} idle</b>` : ''}</span></div>`;
    const sorted = [...q].sort((a, b) => a[0].localeCompare(b[0]));
    const rowsHtml = sorted.slice(0, 5).map(([bn, items, prog]) => {
      const cur = items[0] ? pretty(items[0]) : '–'; const rest = items.slice(1); const cnt = new Map<string, number>();
      for (const it of rest) cnt.set(pretty(it), (cnt.get(pretty(it)) ?? 0) + 1);
      const nxt = [...cnt.entries()].map(([n, k]) => (k > 1 ? `${k}× ` : '') + n).join(', ');
      return `<div class="pr"><span class="pbld">${pretty(bn)}</span><span class="pcur">${cur}<span class="pbar"><i style="width:${Math.round((prog || 0) * 100)}%"></i></span></span><span class="pnext" title="${nxt}">${rest.length ? '+' + rest.length : ''}</span></div>`;
    }).join('');
    return head + (rowsHtml || '<div class="pr"><span class="pnext">nothing in production</span></div>') + (sorted.length > 5 ? `<div class="pr"><span class="pnext">+${sorted.length - 5} more buildings</span></div>` : '');
  }
  function cards(): void {
    rp.owners.slice(0, 2).forEach((o, i) => {
      const el = $(`#c${i}`); const tm = stats.types[i]; const s = series(o, t);
      const chips = [...tm.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, k]) => `<span class="chip"><b>${k}</b> ${n}</span>`).join('');
      const res = (lab: string, bank: number | null | undefined, inc: number | null | undefined, capv: number | null | undefined, cls: string) => {
        const dim = !bank && !inc && !capv ? ' dim' : '';
        const pct = capv ? Math.min(100, 100 * (bank ?? 0) / capv) : 0;
        return `<div class="rs ${cls}${dim}"><span class="rl">${lab}</span><b>${num(bank)}${capv ? `<i>/${num(capv)}</i>` : ''}</b><span class="ri">+${num(inc)}/min</span>${capv ? `<div class="bar"><div style="width:${pct}%"></div></div>` : ''}</div>`;
      };
      const sup = s ? `<div class="rs sup"><span class="rl">Supply</span><b>${s[3]}<i>/${s[4]}</i></b><span class="ri">${s[4] ? Math.round(100 * s[3] / s[4]) : 0}%</span><div class="bar"><div style="width:${s[4] ? Math.min(100, 100 * s[3] / s[4]) : 0}%"></div></div></div>` : '';
      el.innerHTML = `<div class="cg"><div class="cc ca"><div class="n" style="color:${PCOL[i]}">${rp.players[o]?.name ?? o} <span style="color:#7f8da3;font-weight:400">${rp.players[o]?.faction ?? ''} · ${aiLabel(rp.players[o]?.ai)}</span></div>`
        + (s ? `<div class="rg">${res('Requisition', s[1], s[2], s[15], 'rq')}${res('Scrap', s[11], s[13], s[16], 'sc')}${res('Power', s[12], s[14], s[17], 'pw')}${sup}</div>` : '') + `<div class="uc">${chips}</div></div>`
        + `<div class="cc cb"><div class="s">Units ${stats.units[i]} · Structures ${stats.builds[i]}</div>${flagRow(o, i)}</div>`
        + `<div class="cc cd prod">${prodBlock(o, s)}</div></div>`;
    });
  }
  const row = (lab: string, vals: (string | number)[]) => `<span class="lab">${lab}</span>` + vals.map((v, i) => `<b class="c${i}">${v}</b>`).join('');
  function chart(sel: (s: number[]) => number, label: string): string {
    const W = 330, H = 70; let mx = 1; for (const o of rp.owners.slice(0, 2)) for (const s of rp.series[o] ?? []) mx = Math.max(mx, sel(s));
    const lines = rp.owners.slice(0, 2).map((o, i) => `<polyline fill="none" stroke="${PCOL[i]}" stroke-width="1.6" points="${(rp.series[o] ?? []).map((s) => `${(s[0] / rp.T * W).toFixed(1)},${(H - 4 - sel(s) / mx * (H - 8)).toFixed(1)}`).join(' ')}"/>`).join('');
    return `<h3>${label}</h3><svg viewBox="0 0 ${W} ${H}" width="100%" style="background:#0a111c;border:1px solid #16233a"><g>${lines}</g><line x1="${t / rp.T * W}" x2="${t / rp.T * W}" y1="0" y2="${H}" stroke="#fff" stroke-width="1"/></svg>`;
  }
  const TECHRE = /munitiondepot|specialops|techcenter|tech_center|triagecenter|vortigauntden|armory|synthfactory/;
  const BASICRE = /^unit_(rebel|rebel_partisan|rebel_partisan_molotov|metropolice|metropolice_smg1|metropolice_riot|combine_citizen|rebel_citizen|citizen|rebel_scout|rebel_engineer)$/;
  /** Share of each army standing in one group (from the AI's own log, every 30 s): low = spread out. */
  function cohChart(): string {
    if (!rp.beliefs) return '';
    const W = 330, H = 70;
    const lines = rp.owners.slice(0, 2).map((o, i) => `<polyline fill="none" stroke="${PCOL[i]}" stroke-width="1.6" points="${(rp.beliefs?.[String(o)] ?? []).filter((e) => e.coh != null).map((e) => `${(e.t / rp.T * W).toFixed(1)},${(H - 4 - e.coh * (H - 8)).toFixed(1)}`).join(' ')}"/>`).join('');
    return `<h3>Army cohesion (share of the army in one group)</h3><svg viewBox="0 0 ${W} ${H}" width="100%" style="background:#0a111c;border:1px solid #16233a"><line x1="0" x2="${W}" y1="${H - 4 - 0.5 * (H - 8)}" y2="${H - 4 - 0.5 * (H - 8)}" stroke="#26334b" stroke-dasharray="3 3"/><g>${lines}</g><line x1="${t / rp.T * W}" x2="${t / rp.T * W}" y1="0" y2="${H}" stroke="#fff" stroke-width="1"/></svg>`;
  }
  // ---- beliefs tab: ahead or behind on army, economy and tech, as the AI reads it and as it really was
  // colour says only how accurate the belief is: green = right, through yellow, to red = far off. `v` is the reading on a
  // log2 scale of "ours to theirs" (tech: -2..2 levels), so two readings compare the same way whichever side is ahead.
  type Stand = { s: 'ahead' | 'even' | 'behind' | 'unknown'; why: string; v: number | null };
  const STANDWORD = { ahead: 'AHEAD', even: 'EVEN', behind: 'BEHIND', unknown: 'UNKNOWN' };
  const NOREAD = '#5f6d84';
  /** 0 = spot on ... 1 = wrong by 4 times or more. */
  const offBy = (think: Stand, real: Stand): number | null => think.v == null || real.v == null ? null : Math.min(1, Math.abs(think.v - real.v) / 2);
  const shade = (e: number | null) => (e == null ? NOREAD : `hsl(${Math.round(135 * (1 - e))}, 68%, 52%)`);
  const openDet = new Set<number>();
  const byRatio = (r: number | null | undefined): Stand => {
    if (r == null || !isFinite(r)) return { s: 'unknown', why: '', v: null };
    const why = r >= 5 ? 'over 5× theirs' : r <= 0.2 ? 'under a fifth of theirs' : `${r.toFixed(1)}× theirs`;
    return { s: r >= 1.25 ? 'ahead' : r <= 0.8 ? 'behind' : 'even', why, v: Math.log2(Math.max(0.2, Math.min(5, r))) };
  };
  const seriesAt = (o: number, tt: number): number[] | undefined => { let x: number[] | undefined; for (const e of rp.series[o] ?? []) { if (e[0] <= tt) x = e; else break; } return x; };
  const techMemo = new Map<string, number>();
  /** 0 = no tech, 1 = a tech building, 2 = tech units on the field (from the replay itself). */
  function techLevel(o: number, tt: number): number {
    const fi = frameAt(tt), key = `${o}:${fi}`;
    let v = techMemo.get(key);
    if (v == null) {
      v = 0;
      for (const r of rp.frames[fi][1]) {
        if (r[OWN] !== o) continue;
        const n = rp.types[r[TYPE]];
        if (r[KIND] === 1 && TECHRE.test(n)) v = Math.max(v, 1);
        else if (r[KIND] === 0 && !BASICRE.test(n) && !/damage|dummy|stalker|scout|engineer/.test(n)) { v = 2; break; }
      }
      techMemo.set(key, v);
    }
    return v;
  }
  const TECHWORD = ['no tech', 'tech building', 'tech units'];
  const byTech = (mine: number, theirs: number): Stand => ({ s: mine > theirs ? 'ahead' : mine < theirs ? 'behind' : 'even', why: `${TECHWORD[mine]} vs ${TECHWORD[theirs]}`, v: mine - theirs });
  const FUND: { label: string; think: (b: Record<string, any>, o: number, tt: number) => Stand; real: (o: number, foe: number, tt: number) => Stand }[] = [
    // the AI's army ratio is a strength index, about the square of the size ratio: its root compares with army value
    { label: 'Army', think: (b) => byRatio(b.ratio == null ? null : Math.sqrt(+b.ratio)),
      real: (o, f, tt) => { const a = seriesAt(o, tt)?.[9] ?? 0, c = seriesAt(f, tt)?.[9] ?? 0; return a || c ? byRatio(a / Math.max(1, c)) : { s: 'even', why: 'no armies', v: 0 }; } },
    { label: 'Economy', think: (b) => byRatio(b.our_inc == null ? null : +b.our_inc),
      real: (o, f, tt) => { const a = seriesAt(o, tt)?.[2] ?? 0, c = seriesAt(f, tt)?.[2] ?? 0; return byRatio(a / Math.max(1, c)); } },
    { label: 'Tech', think: (b, o, tt) => byTech(techLevel(o, tt), b.enemy_tech === 'online' ? 2 : b.enemy_tech === 'investing' ? 1 : 0),
      real: (o, f, tt) => byTech(techLevel(o, tt), techLevel(f, tt)) },
  ];
  // what the player believes matters most right now, and what it actually did about it in the last 90 s. The AI has no
  // rule that picks a comeback plan, so the answer is read from its deeds, not from an intention
  const WINDOW = 90;
  function response(o: number, list: Record<string, any>[], b: Record<string, any>): string {
    const tt = b.t as number;
    const think = FUND.map((f) => f.think(b, o, tt));      // army, economy, tech
    const order: [number, 'behind' | 'ahead'][] = [[1, 'behind'], [0, 'behind'], [1, 'ahead'], [0, 'ahead'], [2, 'behind']];
    const sinceOf = (k: number, s: string): number => {
      let since = tt;
      for (let j = list.indexOf(b); j >= 0 && FUND[k].think(list[j], o, list[j].t).s === s; j--) since = list[j].t;
      return since;
    };
    // a reading that only just appeared gives way to one that has lasted: the estimate flickers
    // while a plan answers an economy gap, that gap is what the card is about
    const top: [number, 'behind' | 'ahead'] | undefined = b.gap ? [1, 'behind']
      : order.find(([k, s]) => think[k].s === s && tt - sinceOf(k, s) >= 30) ?? order.find(([k, s]) => think[k].s === s);
    let title = think[0].v == null && think[1].v == null ? 'No reading of the enemy now' : 'Even game', note = '';
    if (top) {
      const [k, s] = top;
      const since = sinceOf(k, s);
      title = `${s === 'behind' ? 'Behind' : 'Ahead'} on ${FUND[k].label.toLowerCase()}`;
      note = tt - since >= 30 ? `for ${fmt(tt - since)}` : 'just now';
      let old: Record<string, any> | undefined; for (const e of list) { if (e.t <= tt - WINDOW) old = e; else break; }
      const v0 = old ? FUND[k].think(old, o, old.t).v : null, v1 = think[k].v;
      if (k < 2 && v0 != null && v1 != null) {
        const d = (v1 - v0) * (s === 'ahead' ? 1 : -1);
        note += d > 0.25 ? ' · gap growing' : d < -0.25 ? ' · gap closing' : ' · gap steady';
      }
    }
    const s0 = seriesAt(o, Math.max(0, tt - WINDOW)), s1 = seriesAt(o, tt);
    const made = (rp.builds[o] ?? []).filter((e) => e[0] > tt - WINDOW && e[0] <= tt);
    const ups = made.filter((e) => e[1] === 'flag').length;
    const tech = made.some((e) => TECHRE.test(String(e[2])));
    const flags = (s1?.[5] ?? 0) - (s0?.[5] ?? 0);
    const army = s0?.[9] ? (s1?.[9] ?? 0) / s0[9] - 1 : 0;
    const attack = b.mode === 'push';
    const eco = flags > 0 || ups > 0;
    let what: string;
    if (!top) what = attack ? 'Attacking' : eco ? 'Expanding' : 'Holding';
    else if (top[1] === 'ahead') what = attack ? 'Attacking to use the lead' : eco ? 'Growing the lead, not attacking' : army > 0.15 ? 'Building a bigger army first' : 'Sitting on the lead';
    else if (top[0] === 1) what = attack && eco ? 'Attacking and taking flags back' : attack ? 'Attacking, not taking flags back' : eco ? 'Taking flags back' : 'Nothing that closes the gap';
    else if (top[0] === 0) what = attack ? 'Attacking anyway' : army > 0.15 ? 'Rebuilding its army' : 'Nothing that closes the gap';
    else what = tech ? 'Teching up' : attack ? 'Attacking before their tech counts' : 'Not teching';
    // behind on income the AI makes one choice and keeps it: that is the answer, whatever the last 90 s show
    let plan = '';
    if (b.gap) {
      what = b.gap === 'all_in' ? 'Plan: all-in attack' : 'Plan: recover the economy';
      plan = `<div class="rf">${b.gap === 'all_in' ? 'Attack now with the whole army, no upgrades or tech' : 'No attacks: take flags away from their army, upgrade, wait near home'} · chosen at ${fmt(+b.gap_at)}${b.gap_odds == null ? '' : ` on ${Math.round(b.gap_odds * 100)}% odds`}</div>`;
    }
    const facts = [
      `flags ${s0?.[5] ?? 0} → ${s1?.[5] ?? 0}`,
      ups ? `${ups} flag upgrade${ups > 1 ? 's' : ''}` : 'no flag upgrades',
      `army ${army >= 0 ? '+' : ''}${Math.round(army * 100)}%`,
      attack ? `attacking ${b.tkind === 'building' ? 'their base' : 'them'}` : b.mode === 'defend' ? 'defending' : 'not attacking',
    ];
    if (tech) facts.push('new tech building');
    const odds = b.p_win == null ? '' : `<div class="rf">Battle model: ${Math.round(b.p_win * 100)}% to win a fight ${attack ? 'at its target' : 'there now'}</div>`;
    return `<div class="resp"><div class="rt">${title} <small>${note}</small></div><div class="rw">${what}</div>${plan}
      <div class="rf">Last 90 s: ${facts.join(' · ')}</div>${odds}</div>`;
  }
  function side(): void {
    const body = $('#body');
    if (tab === 'sum') {
      const s = rp.owners.slice(0, 2).map((o) => series(o, t));
      if (!s[0]) return;
      body.innerHTML = `<h3>At ${fmt(t)}</h3><div class="kv"><span class="h"></span>${rp.owners.slice(0, 2).map((o, i) => `<span class="h c${i}" style="text-align:right">${rp.players[o]?.name ?? o}</span>`).join('')}
        ${row('Requisition', s.map((x) => `${num(x?.[1])}${x?.[15] ? ' / ' + num(x?.[15]) : ''}`))}${row('Req income / min', s.map((x) => x?.[2]))}${row('Scrap', s.map((x) => `${num(x?.[11])}${x?.[16] ? ' / ' + num(x?.[16]) : ''} (+${num(x?.[13])})`))}${row('Power', s.map((x) => `${num(x?.[12])}${x?.[17] ? ' / ' + num(x?.[17]) : ''} (+${num(x?.[14])})`))}${row('Supply', s.map((x) => `${x?.[3]}/${x?.[4]}`))}${row('Flags held', s.map((x) => x?.[5]))}${row('Flag upgrade levels', s.map((x) => x?.[6]))}${row('Army units', s.map((x) => x?.[8]))}${row('Army value', s.map((x) => x?.[9]))}${row('Structures', s.map((x) => x?.[10]))}</div>`
        + cohChart() + chart((x) => x[9], 'Army value over time') + chart((x) => x[2], 'Income per minute') + chart((x) => x[5], 'Flags held');
    } else if (tab === 'bo') {
      body.innerHTML = rp.owners.slice(0, 2).map((o, i) => {
        const b = rp.builds[o] ?? [];
        return `<h3 class="c${i}">${rp.players[o]?.name ?? o}</h3><table><tr><th>time</th><th>action</th><th class="r">bank</th><th class="r">supply</th><th class="r">flags</th></tr>`
          + b.map((e) => `<tr class="go ${e[0] <= t ? '' : 'future'}" data-t="${e[0]}"><td>${fmt(e[0])}</td><td><span class="pill ${e[1]}">${e[1]}</span>${pretty(e[2])}</td><td class="r">${e[3]}</td><td class="r">${e[4]}/${e[5]}</td><td class="r">${e[6]}</td></tr>`).join('') + '</table>';
      }).join('');
    } else if (tab === 'bel') {
      const mix = (m: Record<string, number> | undefined) => Object.entries(m ?? {}).filter(([, k]) => k > 0).sort((a, b) => b[1] - a[1])
        .map(([n, k]) => `<span class="chip"><b>${k}</b> ${pretty(n)}</span>`).join('') || '<span style="color:#7f8da3">none</span>';
      body.innerHTML = rp.owners.slice(0, 2).map((o, i) => {
        const list = rp.beliefs?.[String(o)] ?? [];
        let b: Record<string, any> | undefined; for (const e of list) { if (e.t <= t) b = e; else break; }
        const name = rp.players[o]?.name ?? o, foe = rp.players[rp.owners[1 - i]]?.name ?? '?';
        if (!b) return `<h3 class="c${i}">${name}</h3><div style="color:#7f8da3">${list.length ? 'nothing yet at this time' : 'no belief log for this replay (make it with the current sim)'}</div>`;
        const foeO = rp.owners[1 - i];
        const rows3 = FUND.map((f) => {
          const think = f.think(b!, o, b!.t ?? t), real = f.real(o, foeO, t);
          const off = offBy(think, real);
          const strip = `<div class="strip"><svg viewBox="0 0 100 6" preserveAspectRatio="none">${list.map((e, k) => { const x0 = e.t / rp.T * 100, x1 = (k + 1 < list.length ? list[k + 1].t : rp.T) / rp.T * 100; return `<rect x="${x0}" y="0" width="${Math.max(0, x1 - x0 + 0.05)}" height="6" fill="${shade(offBy(f.think(e, o, e.t), f.real(o, foeO, e.t)))}"/>`; }).join('')}<line x1="${t / rp.T * 100}" x2="${t / rp.T * 100}" y1="0" y2="6" stroke="#fff" stroke-width="0.6"/></svg></div>`;
          const verdict = off == null ? 'no reading' : off < 0.15 ? 'right' : off < 0.4 ? 'close' : off < 0.75 ? 'off' : 'far off';
          return `<div class="fund"><div class="fh"><span>${f.label}</span><b style="color:${shade(off)}">${STANDWORD[think.s]}</b><small>${think.why}</small></div>
            <div class="fr">${verdict} · really ${STANDWORD[real.s].toLowerCase()}, ${real.why}</div>${strip}</div>`;
        }).join('');
        const ln = (lab: string, v: string) => `<div class="ln"><span>${lab}</span><div>${v}</div></div>`;
        const chips = (x: unknown) => { const l = (Array.isArray(x) ? x : Object.keys((x as object) ?? {})).map((n) => `<span class="chip">${pretty(String(n))}</span>`).join(''); return l ? `<div class="chips2">${l}</div>` : '<span style="color:#7f8da3">none</span>'; };
        return `<div class="bc" style="--pc:#26334b"><div class="bh" style="color:${PCOL[i]}">${name} <small>vs ${foe} · as of ${fmt(b.t)}</small></div>
          ${response(o, list, b)}${rows3}
          <details data-o="${o}" ${openDet.has(o) ? 'open' : ''}><summary>Details</summary>
          ${ln('Plan', `<b>${b.plan ?? '?'}</b>${b.hold ? ' · holding' : ''} · posture ${b.posture ?? '-'}`)}${ln('Main group', b.coh == null ? '-' : `${Math.round(b.coh * 100)}% of the army`)}${ln('T1 units', `expected ${b.t1_exp ?? '?'}, seen at most ${b.seen_peak ?? '?'}`)}${ln('Unexplained $', `${num(b.spare)} of ${num(b.earned)}`)}
          ${ln('Army expected', `<div class="chips2">${mix(b.exp)}</div>`)}${ln('Army seen', `<div class="chips2">${mix(b.seen)}</div>`)}${ln('Buildings seen', chips(b.seen_buildings))}${ln('Proven', chips(b.proven))}</details></div>`;
      }).join('') + `<div class="flegend">Colour = how accurate the belief is<div class="scale" style="background:linear-gradient(90deg,${shade(0)},${shade(0.25)},${shade(0.5)},${shade(0.75)},${shade(1)})"></div><div class="ends"><span>right</span><span>wrong by 4× or more</span></div>Grey = no reading. Each strip runs over the whole game.<br>A card says Plan when the AI has chosen an answer to being behind on economy; otherwise it says what the AI did.</div>`;
      body.querySelectorAll('details').forEach((d) => { d.ontoggle = () => { const o = +(d as HTMLElement).dataset.o!; if (d.open) openDet.add(o); else openDet.delete(o); }; });
    } else if (tab === 'bat') {
      body.innerHTML = '<h3>Battles (deaths clustered in time and place)</h3><table><tr><th>when</th><th>where / what</th><th class="r">lost value</th></tr>'
        + rp.battles.map((b, k) => `<tr class="go ${t >= b.t0 && t <= b.t1 ? 'now' : ''}" data-b="${k}"><td>${fmt(b.t0)}–${fmt(b.t1)}</td><td>${b.name}</td><td class="r">${rp.owners.slice(0, 2).map((o, i) => `<span class="c${i}">${b.lost[o] ?? 0}</span>`).join(' / ')}</td></tr>`).join('') + '</table>';
    } else {
      const W = 330, RH = 22, L = 28, n = flagIdx.size;
      const colOf = (o: number) => (oi(o) >= 0 ? PCOL[oi(o) % 4] : '#4a5568');
      let rows_ = '';
      for (let id = 1; id <= n; id++) {
        const tl_ = flagTl.get(id) ?? []; const y0_ = (id - 1) * RH + 2;
        tl_.forEach((e, k) => {
          const t1 = k + 1 < tl_.length ? tl_[k + 1][0] : rp.T; const hh = 6 + e[2] * 6; const nz = e[1] ? 1 : 0.5;
          rows_ += `<rect x="${L + e[0] / rp.T * (W - L)}" y="${y0_ + (RH - 4 - hh) / 2}" width="${Math.max(1, (t1 - e[0]) / rp.T * (W - L))}" height="${hh}" fill="${colOf(e[1])}" opacity="${nz}"><title>F${id}: ${e[1] ? rp.players[e[1]]?.name ?? e[1] : 'neutral'}, ${e[2] ? 'level ' + e[2] : 'base'} from ${fmt(e[0])}</title></rect>`;
        });
        for (let k = 0; k + 1 < rp.frames.length; k++) { const f_ = rp.frames[k][3]?.[id - 1]; if (f_ && f_[0] && f_[3] > 0) rows_ += `<rect x="${L + rp.frames[k][0] / rp.T * (W - L)}" y="${y0_ - 1}" width="${Math.max(1, (rp.frames[k + 1][0] - rp.frames[k][0]) / rp.T * (W - L))}" height="3" fill="#ff8a4e"/>`; }
        rows_ += `<text x="2" y="${y0_ + 13}" fill="#7f8da3" font-size="10">F${id}</text>`;
      }
      const cur = [...flagInfo].sort((a, b) => a.id - b.id).map((f) => { const o_ = oi(f.owner); const q_ = f.quiet; return `<tr class="go" data-f="${f.id}"><td>F${f.id}</td><td style="color:${o_ >= 0 ? PCOL[o_ % 4] : '#9aa3b2'}">${o_ >= 0 ? rp.players[f.owner]?.name ?? f.owner : 'neutral'}</td><td class="r">${o_ < 0 ? '–' : f.lvl === 0 ? 'base' : 'L' + f.lvl}${f.busy ? '↑' : ''}${f.prog ? ` · ${Math.round(f.prog * 100)}%` : ''}</td><td class="r">${o_ < 0 ? '' : f.def}</td><td class="r" style="${f.en ? 'color:#ff8a4e' : ''}">${o_ < 0 ? '' : f.en}</td><td class="r" style="${q_ >= 120 ? 'color:#ffd23f' : ''}">${o_ < 0 ? '' : q_ >= 0 ? fmt(q_) : '0:00'}</td></tr>`; }).join('');
      body.innerHTML = '<h3>Flags now</h3><table><tr><th>flag</th><th>held by</th><th class="r">level</th><th class="r" title="own fighters within 1300">def</th><th class="r" title="enemy fighters within 2000">enemy</th><th class="r" title="time with no enemy fighter near">quiet</th></tr>' + cur + '</table>'
        + `<h3>Ownership over time (bar height = upgrade level; orange tick on top = an enemy fighter was near, so no tick = nobody came)</h3><svg id="fltl" viewBox="0 0 ${W} ${n * RH + 4}" width="100%" style="background:#0a111c;border:1px solid #16233a;cursor:pointer">${rows_}<line x1="${L + t / rp.T * (W - L)}" x2="${L + t / rp.T * (W - L)}" y1="0" y2="${n * RH + 4}" stroke="#fff"/></svg>`
        + `<div style="margin-top:6px;color:#7f8da3;font-size:11px">Grey = neutral. Colour = the player holding it.</div>`;
      const sv = body.querySelector('#fltl') as SVGSVGElement | null;
      if (sv) sv.onclick = (ev) => { const r_ = sv.getBoundingClientRect(); setT(((ev.clientX - r_.left) / r_.width * W - L) / (W - L) * rp.T); };
      body.querySelectorAll<HTMLElement>('tr[data-f]').forEach((r_) => r_.onclick = () => { const fp = flagPos.get(+r_.dataset.f!); if (fp) focus(fp[0], fp[1]); });
    }
    body.querySelectorAll<HTMLElement>('tr.go').forEach((r) => r.onclick = () => {
      if (r.dataset.b) { const b = rp.battles[+r.dataset.b]; setT(b.t0 - 3); focus(b.x, b.y); } else setT(+r.dataset.t! - 1);
    });
  }
  document.querySelectorAll<HTMLElement>('#tabs button').forEach((b) => b.onclick = () => {
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); tab = b.dataset.t!; side();
  });

  // ---- controls
  const scrub = $<HTMLInputElement>('#scrub'); scrub.max = String(rp.T);
  const tl = $('#tl');
  for (const b of rp.battles) { const d = document.createElement('div'); d.className = 'bm'; d.style.left = `${b.t0 / rp.T * 100}%`; d.title = `${b.name} ${fmt(b.t0)}`; tl.appendChild(d); }
  function setT(v: number): void { t = Math.max(0, Math.min(rp.T, v)); scrub.value = String(t); }
  scrub.oninput = () => { t = +scrub.value; };
  $('#play').onclick = () => { playing = !playing; $('#play').innerHTML = playing ? '&#10074;&#10074;' : '&#9654;'; };
  document.querySelectorAll<HTMLElement>('[data-s]').forEach((b) => b.onclick = () => { speed = +b.dataset.s!; document.querySelectorAll('[data-s]').forEach((x) => x.classList.remove('on')); b.classList.add('on'); });
  $('#combat').onclick = () => { showCombat = !showCombat; $('#combat').classList.toggle('on', showCombat); };
  $('#combat').classList.add('on');
  const toggles = (): void => { $('#orders').classList.toggle('on', showOrders); $('#key').classList.toggle('on', showKey); $('#legend').style.display = showKey ? 'block' : 'none'; };
  $('#orders').onclick = () => { showOrders = hasOrders && !showOrders; toggles(); };
  $('#key').onclick = () => { showKey = !showKey; toggles(); };
  if (!hasOrders) { $('#orders').title = 'This game was not recorded with order data'; $('#legend-none').textContent = 'No order data in this replay.'; }
  toggles();
  $('#bel').onclick = () => { showBel = !showBel; $('#bel').classList.toggle('on', showBel); };
  $('#army').onclick = () => { showArmy = !showArmy; $('#army').classList.toggle('on', showArmy); };
  const fogLabel = () => { $('#fog').textContent = fogView === -2 ? 'Fog: both players' : fogView === -1 ? 'Fog: off' : `Fog: ${rp.players[rp.owners[fogView]]?.name ?? 'P' + (fogView + 1)} only`; $('#fog').classList.toggle('on', fogView !== -1); expT = -1; };
  $('#fog').onclick = () => { fogView = fogView === -2 ? 0 : fogView === 0 && rp.owners.length > 1 ? 1 : fogView === 1 || fogView === 0 ? -1 : -2; fogLabel(); };
  fogLabel();
  $('#army').classList.toggle('on', ov.size > 0); if (!ov.size) { $('#army').title = 'No army log found for this replay'; showArmy = false; }
  $('#follow').onclick = () => { follow = !follow; $('#follow').classList.toggle('on', follow); };
  $('#cam').onclick = () => setCamMode(!gameCam);
  setCamMode(true);
  addEventListener('keydown', (e) => { if (e.code === 'Space') { e.preventDefault(); $('#play').click(); } if (e.code === 'ArrowRight') setT(t + 10); if (e.code === 'ArrowLeft') setT(t - 10); });
  const tgt = new Vector3(), want = new Vector3(); let focusing = 0;
  function focus(x: number, y: number): void { want.set(x, y, groundZ(x, y)); focusing = 40; followId = null; }

  // fight labels
  const labels = $('#labels'); const lblEls = new Map<number, HTMLElement>();
  function placeLabels(): void {
    const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
    const seen = new Set<number>();
    for (const f of flagInfo) {
      seen.add(f.id); let el = flagEls.get(f.id);
      if (!el) { el = document.createElement('div'); el.className = 'fb'; labels.appendChild(el); flagEls.set(f.id, el); }
      const oi_ = oi(f.owner); const colr = oi_ >= 0 ? PCOL[oi_ % 4] : '#9aa3b2'; const nm = oi_ >= 0 ? (rp.players[f.owner]?.name ?? 'P' + (oi_ + 1)) : 'neutral';
      el.style.borderColor = colr; el.style.color = colr; el.className = 'fb' + (f.lvl === 2 ? ' l2' : f.lvl === 1 ? ' l1' : '') + (oi_ < 0 ? ' neutral' : '');
      el.innerHTML = `<b>F${f.id}</b> ${nm}${oi_ >= 0 ? ` <span class="lv">${f.lvl === 0 ? 'base' : 'LEVEL ' + f.lvl}</span><span class="pp">${'▲'.repeat(f.lvl)}${'△'.repeat(2 - f.lvl)}</span>` : ''}${f.busy ? ' <em>upgrading</em>' : ''}${raidFlags.has(f.id) ? ` <span class="rd">⚔ raid ×${raidFlags.get(f.id)!.n} (${rp.players[raidFlags.get(f.id)!.by]?.name ?? ''})</span>` : ''}${oi_ >= 0 && f.quiet >= 60 ? ` <span class="qt">${f.def ? '' : 'undefended · '}quiet ${fmt(f.quiet)}</span>` : ''}${f.prog ? ` <span class="cap" style="color:${PCOL[Math.max(0, oi(f.by)) % 4]}">${f.owner && f.owner !== f.by ? 'taken by' : 'capturing'} ${rp.players[f.by]?.name ?? f.by} ${Math.round(f.prog * 100)}%<span class="pb"><i style="width:${Math.round(f.prog * 100)}%;background:${PCOL[Math.max(0, oi(f.by)) % 4]}"></i></span></span>` : ''}`;
      pos.set(f.x, f.y, f.z).project(camera); el.style.left = `${(pos.x * 0.5 + 0.5) * w}px`; el.style.top = `${(-pos.y * 0.5 + 0.5) * h}px`; el.style.display = pos.z < 1 ? 'block' : 'none';
    }
    for (const [id, el] of flagEls) if (!seen.has(id)) el.style.display = 'none';
    rp.battles.forEach((b, k) => {
      const on = t >= b.t0 - 2 && t <= b.t1 + 4;
      let el = lblEls.get(k);
      if (on && !el) { el = document.createElement('div'); el.className = 'bl'; el.textContent = `${b.name} · lost ${rp.owners.slice(0, 2).map((o) => b.lost[o] ?? 0).join(' vs ')}`; labels.appendChild(el); lblEls.set(k, el); }
      if (!on && el) { el.remove(); lblEls.delete(k); return; }
      if (el) { pos.set(b.x, b.y, groundZ(b.x, b.y) + 150).project(camera); el.style.left = `${(pos.x * 0.5 + 0.5) * w}px`; el.style.top = `${(-pos.y * 0.5 + 0.5) * h}px`; el.style.display = pos.z < 1 ? 'block' : 'none'; }
    });
  }



  // ---- weapon tags: the models look alike whatever a unit carries, so each fighter is labelled. Units of one player
  // with the same weapon that stand close on screen share one tag. Hovering names a unit, clicking it follows it.
  const WEAPON: Record<string, [string, string]> = { // unit type -> [tag, what it is]
    unit_metropolice: ['PISTOL', 'Metrocop, pistol'], unit_metropolice_smg1: ['SMG', 'Metrocop, SMG'], unit_metropolice_riot: ['RIOT', 'Riot metrocop, stunstick'],
    unit_combine: ['SOLDIER', 'Combine soldier, SMG'], unit_combine_sg: ['SG', 'Combine soldier, shotgun'], unit_combine_ar2: ['AR2', 'Combine soldier, pulse rifle'],
    unit_combine_elite: ['ELITE', 'Combine elite'], unit_combine_heavy: ['HEAVY', 'Combine heavy'], unit_combine_sniper: ['SNIPER', 'Combine sniper'],
    unit_rebel_partisan: ['PART', 'Partisan'], unit_rebel_partisan_molotov: ['MOLOTOV', 'Partisan, molotov'], unit_rebel: ['REBEL', 'Rebel'],
    unit_rebel_sg: ['SG', 'Rebel, shotgun'], unit_rebel_ar2: ['AR2', 'Rebel, pulse rifle'], unit_rebel_rpg: ['RPG', 'Rebel, rocket launcher'],
  };
  const NOT_FIGHTERS = /citizen|stalker|engineer|scout/;
  const tagBox = document.createElement('div'); $('#labels').appendChild(tagBox);
  const tagPool: HTMLDivElement[] = []; const tip = $('#tip');
  let showTags = true, mouseAt: [number, number] | null = null, downAt: [number, number] | null = null, under: number | null = null;
  const onScreen = (x: number, y: number, z: number): [number, number] | null => {
    pos.set(x, y, z).project(camera);
    if (pos.z > 1 || pos.x < -1.05 || pos.x > 1.05 || pos.y < -1.05 || pos.y > 1.05) return null;
    return [(pos.x * 0.5 + 0.5) * renderer.domElement.clientWidth, (-pos.y * 0.5 + 0.5) * renderer.domElement.clientHeight];
  };
  function drawTags(): void {
    const groups: { o: number; text: string; x: number; y: number; n: number }[] = [];
    let near: { u: (typeof unitsNow)[number]; d: number; p: [number, number] } | null = null;
    for (const u of unitsNow) {
      const p = onScreen(u.x, u.y, u.z + 60); if (!p) continue;
      if (mouseAt) { const d = Math.hypot(p[0] - mouseAt[0], p[1] - mouseAt[1]); if (d < 26 && (!near || d < near.d)) near = { u, d, p }; }
      const w = WEAPON[u.type]; const text = w ? w[0] : NOT_FIGHTERS.test(u.type) ? '' : pretty(u.type).toUpperCase();
      if (!showTags || !text) continue;
      const g = groups.find((q) => q.o === u.owner && q.text === text && Math.abs(q.x / q.n - p[0]) < 70 && Math.abs(q.y / q.n - p[1]) < 46);
      if (g) { g.x += p[0]; g.y += p[1]; g.n++; } else groups.push({ o: u.owner, text, x: p[0], y: p[1], n: 1 });
    }
    // different weapons in one bunch: stack their tags instead of printing them over each other
    const placed: [number, number][] = [];
    groups.sort((a, b) => a.y / a.n - b.y / b.n);
    let used = 0;
    for (const g of groups) {
      const x = g.x / g.n; let y = g.y / g.n - 16;
      while (placed.some((q) => Math.abs(q[0] - x) < 58 && Math.abs(q[1] - y) < 13)) y -= 13;
      placed.push([x, y]);
      let el = tagPool[used]; if (!el) { el = document.createElement('div'); el.className = 'wt'; tagBox.appendChild(el); tagPool.push(el); }
      used++;
      const i = oi(g.o); el.style.display = 'block'; el.style.left = `${x}px`; el.style.top = `${y}px`; el.style.borderColor = el.style.color = i >= 0 ? PCOL[i % 4] : '#c3ccda';
      const label = g.n > 1 ? `${g.text} ×${g.n}` : g.text; if (el.textContent !== label) el.textContent = label;
    }
    for (let i = used; i < tagPool.length; i++) tagPool[i].style.display = 'none';
    under = near ? near.u.id : null;
    const shown = near ?? (followId != null ? (() => { const u = unitsNow.find((q) => q.id === followId); const p = u && onScreen(u.x, u.y, u.z + 60); return u && p ? { u, p } : null; })() : null);
    if (shown) {
      const u = shown.u, i = oi(u.owner);
      tip.style.display = 'block'; tip.style.left = `${shown.p[0] + 14}px`; tip.style.top = `${shown.p[1] + 58}px`; tip.style.borderColor = i >= 0 ? PCOL[i % 4] : '#c3ccda';
      tip.innerHTML = `<b>${WEAPON[u.type]?.[1] ?? pretty(u.type)}</b><br>${rp.players[u.owner]?.name ?? 'neutral'} · health ${Math.round(u.hp)}%${orderNow.has(u.id) ? `<br>${ORDER_NAME[orderNow.get(u.id)!.kind]}${orderNow.get(u.id)!.reason ? ': ' + orderNow.get(u.id)!.reason.replace(/[_:]/g, ' ') : ''}` : ''}<br><small>${u.id === followId ? 'following · drag to let go' : 'click to follow'}</small>`;
    } else tip.style.display = 'none';
  }
  renderer.domElement.addEventListener('pointermove', (e) => {
    const r = renderer.domElement.getBoundingClientRect(); mouseAt = [e.clientX - r.left, e.clientY - r.top];
    if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) followId = null;
  });
  renderer.domElement.addEventListener('pointerleave', () => { mouseAt = null; });
  renderer.domElement.addEventListener('pointerdown', (e) => { if (e.button === 0) downAt = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (downAt && e.button === 0 && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) <= 6 && under != null) followId = under;
    downAt = null;
  });
  $('#tags').classList.add('on'); $('#tags').onclick = () => { showTags = !showTags; $('#tags').classList.toggle('on', showTags); };
  function followUnit(): void {
    if (followId == null) return;
    const u = unitsNow.find((q) => q.id === followId); if (!u) { followId = null; return; }
    const dx = u.x - controls.target.x, dy = u.y - controls.target.y;
    controls.target.x += dx; controls.target.y += dy; camera.position.x += dx; camera.position.y += dy; focusing = 0;
  }

  // ---- minimap (bottom left): the map seen from above, baked once, with fog, units, flags and the camera's view on top
  const mm = $<HTMLCanvasElement>('#minimap'); const mmx = mm.getContext('2d')!;
  const MM = 256; mm.width = mm.height = MM;
  const mmSize = Math.max(x1 - x0, y1 - y0) + 1800, mmX = cx - mmSize / 2, mmY = cy - mmSize / 2;
  const mmPx = (x: number) => (x - mmX) / mmSize * MM, mmPy = (y: number) => (1 - (y - mmY) / mmSize) * MM;
  const mmBack = document.createElement('canvas'); mmBack.width = mmBack.height = MM;
  const mmTarget = new WebGLRenderTarget(MM, MM);
  const mmCam = new OrthographicCamera(-mmSize / 2, mmSize / 2, mmSize / 2, -mmSize / 2, 10, 100000);
  mmCam.position.set(cx, cy, 40000); mmCam.up.set(0, 1, 0); mmCam.lookAt(cx, cy, 0);
  function bakeMinimap(): void {
    const hidden = scene.children.filter((o) => o.visible && o !== world.group && o !== ents.group && !(o as { isLight?: boolean }).isLight);
    for (const o of hidden) o.visible = false;
    const fogWas = fogU.fogOn.value; fogU.fogOn.value = 0;
    renderer.setRenderTarget(mmTarget); renderer.render(scene, mmCam);
    const buf = new Uint8Array(MM * MM * 4); renderer.readRenderTargetPixels(mmTarget, 0, 0, MM, MM, buf); renderer.setRenderTarget(null);
    fogU.fogOn.value = fogWas; for (const o of hidden) o.visible = true;
    const ctx = mmBack.getContext('2d')!; const img = ctx.createImageData(MM, MM);
    for (let y = 0; y < MM; y++) for (let x = 0; x < MM; x++) {
      const s = ((MM - 1 - y) * MM + x) * 4, d = (y * MM + x) * 4;
      for (let k = 0; k < 3; k++) img.data[d + k] = Math.round(255 * Math.pow(buf[s + k] / 255, 1 / 2.2)); // the target is linear
      img.data[d + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
  const hit = new Vector3();
  const onGround = (nx_: number, ny_: number): Vector3 => {
    hit.set(nx_, ny_, 0.5).unproject(camera).sub(camera.position).normalize();
    const k = hit.z < -0.02 ? (controls.target.z - camera.position.z) / hit.z : mmSize;
    return hit.clone().multiplyScalar(k).add(camera.position);
  };
  function drawMinimap(): void {
    mmx.globalCompositeOperation = 'source-over'; mmx.drawImage(mmBack, 0, 0);
    if (fogView !== -1) { // darken what is out of sight, with the same mask the 3D view uses
      mmFog.getContext('2d')!.drawImage(visC.cv, fx(mmX), fy(mmY + mmSize), mmSize / fogW * fogRes, mmSize / fogH * fogRes, 0, 0, MM, MM);
      mmx.globalCompositeOperation = 'multiply'; mmx.drawImage(mmFog, 0, 0); mmx.globalCompositeOperation = 'source-over';
    }
    const rows = rp.frames[frameAt(t)][1];
    for (const r of rows) {
      if (fogView >= 0 && r[OWN] !== rp.owners[fogView] && r[KIND] !== 2) { const vi = vo.indexOf(rp.owners[fogView]); const vm = r[9]; if (vi >= 0 && vm !== undefined && vm !== -1 && !(vm & (1 << vi))) continue; }
      const o = oi(r[OWN]); mmx.fillStyle = o >= 0 ? PCOL[o % 4] : '#c3ccda';
      const x = mmPx(r[X]), y = mmPy(r[Y]);
      if (r[KIND] === 2) { mmx.beginPath(); mmx.arc(x, y, 5, 0, Math.PI * 2); mmx.fill(); mmx.lineWidth = 1.5; mmx.strokeStyle = '#000'; mmx.stroke(); }
      else if (r[KIND] === 1) { mmx.fillRect(x - 3.5, y - 3.5, 7, 7); }
      else mmx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    for (const b of rp.battles) if (t >= b.t0 && t <= b.t1) { mmx.beginPath(); mmx.arc(mmPx(b.x), mmPy(b.y), 9, 0, Math.PI * 2); mmx.lineWidth = 2; mmx.strokeStyle = '#ffd23f'; mmx.stroke(); }
    mmx.beginPath(); // what the camera sees
    [[-1, 1], [1, 1], [1, -1], [-1, -1]].forEach(([a, b], i) => { const p = onGround(a, b); if (i) mmx.lineTo(mmPx(p.x), mmPy(p.y)); else mmx.moveTo(mmPx(p.x), mmPy(p.y)); });
    mmx.closePath(); mmx.lineWidth = 1.5; mmx.strokeStyle = '#fff'; mmx.stroke();
  }
  const mmFog = document.createElement('canvas'); mmFog.width = mmFog.height = MM;
  let mmDrag = false;
  const mmJump = (e: PointerEvent): void => {
    const r = mm.getBoundingClientRect();
    const x = mmX + (e.clientX - r.left) / r.width * mmSize, y = mmY + (1 - (e.clientY - r.top) / r.height) * mmSize;
    const d = new Vector3(x, y, groundZ(x, y)).sub(controls.target); controls.target.add(d); camera.position.add(d); focusing = 0; followId = null;
  };
  mm.addEventListener('pointerdown', (e) => { mmDrag = true; mm.setPointerCapture(e.pointerId); mmJump(e); });
  mm.addEventListener('pointermove', (e) => { if (mmDrag) mmJump(e); });
  mm.addEventListener('pointerup', () => { mmDrag = false; });

  // ---- loop
  let last = performance.now(), uiT = 0, patchT = 0, mmT = 0, bakeT = 0, bakes = 0;
  fogSkip.add(poles.material as Material); fogSkip.add(banners.material as Material); patchAll();
  msg(null);
  const loop = (now: number): void => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing) { t += dt * speed; if (t >= rp.T) { t = rp.T; playing = false; $('#play').innerHTML = '&#9654;'; } scrub.value = String(t); }
    if (follow && playing) { const b = rp.battles.find((x) => t >= x.t0 && t <= x.t1 + 5); if (b) focus(b.x, b.y); }
    if (focusing > 0) { focusing--; const k = 0.12; tgt.copy(controls.target); const d = want.clone().sub(tgt).multiplyScalar(k); controls.target.add(d); camera.position.add(d); }
    wall = now / 1000; flyStep(dt);
    if (gameCam) { controls.target.z += (groundZ(controls.target.x, controls.target.y) - controls.target.z) * Math.min(1, dt * 4); applyGameCam(); } else controls.update();
    draw(t);
    followUnit(); if (gameCam) applyGameCam();
    camera.updateMatrixWorld(); orderLines(frameAt(t), t); drawTags();
    if (now - uiT > 200) { uiT = now; cards(); side(); $('#time').textContent = `${fmt(t)} / ${fmt(rp.T)}`; }
    armyUpdate(t); ghostUpdate(t); placeLabels();
    fogUpdate(t);
    if (now - patchT > 1000) { patchT = now; patchAll(); }
    renderer.render(scene, camera);
    if (bakes < 4 && now - bakeT > 2500) { bakeT = now; bakes++; bakeMinimap(); }   // again while textures arrive
    if (now - mmT > 60) { mmT = now; drawMinimap(); }
    requestAnimationFrame(loop);
  };
  // deep link: ?r=NAME&t=145&x=-1000&y=-3000 opens at that time and place
  const qp = new URLSearchParams(location.search);
  if (qp.get('t')) setT(+qp.get('t')!);
  if (qp.get('x') && qp.get('y')) { const gx = +qp.get('x')!, gy = +qp.get('y')!; controls.target.set(gx, gy, groundZ(gx, gy)); camera.position.set(gx, gy - 1700, groundZ(gx, gy) + 1400); gameDist = 1250; }
  else gameDist = 2200;
  requestAnimationFrame(loop);
}

main().catch((e) => { console.error(e); msg('Failed to load: ' + (e?.message ?? e)); });
