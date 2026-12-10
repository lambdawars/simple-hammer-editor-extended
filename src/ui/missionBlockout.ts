/**
 * The blockout view of a mission plan: the same plan seen as a model, with every building, wall and tree standing up so the
 * space and the architecture can be judged before anything is built. It is drawn from the data the generator will use (the
 * areas' plots and sides, the roads, what is built between the areas and the landmark of each place), as an oblique view from the
 * south: heights are drawn upwards, nearer things in front. `buildBlockout` works the geometry out once and `paintBlockout`
 * draws it, so a walk along the route can repaint cheaply.
 */
import { betweenLayout, resolveBetween } from '../gen/missionBetween.ts';
import { betweenSeed, boundsHalf, areaZone, type MissionArea, type MissionOptions, type MissionPlan } from '../gen/missionLayout.ts';
import { PLACES, SETTINGS, landmarkLots } from '../gen/missionPlaces.ts';
import { SKETCH_CELL } from '../gen/sketch.ts';

type Pt = [number, number];
const METERS = 0.01905;
const FLOOR = 3.2 / METERS;

/** A thing standing in the model: a box or a prism with a footprint, a height and a colour role. */
export interface Drawable {
  kind: 'box' | 'prism' | 'tree';
  /** The footprint, counter-clockwise, in world units. */
  foot: Pt[];
  /** Height in world units. */
  height: number;
  /** wall: the setting's wall colour with a roof on top; landmark: the same, brighter. */
  role: 'building' | 'landmark' | 'wall' | 'rubble' | 'tree';
  /** Where in the plan it is (the nearest point to the viewer decides the draw order). */
  depth: number;
}

export interface Blockout {
  drawables: Drawable[];
  streets: { rects: [number, number, number, number][] };
  roads: Pt[][];
  plots: Pt[][];
  ground: string; wall: string; roof: string;
  half: number;
  names: string[]; icons: string[];
  centers: Pt[]; zones: number[];
}

const hash = (a: number, b: number) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

const rectFoot = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** A thick segment as a counter-clockwise quad. */
const stroke = (a: Pt, b: Pt, th: number): Pt[] => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = (-dy / l) * th, ny = (dx / l) * th;
  const q: Pt[] = [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]];
  // make it counter-clockwise
  let area = 0; q.forEach((p, i) => { const r = q[(i + 1) % 4]; area += p[0] * r[1] - r[0] * p[1]; });
  return area < 0 ? q.reverse() : q;
};

export function buildBlockout(opts: MissionOptions, areas: MissionArea[], plan: MissionPlan, names: string[]): Blockout {
  const set = opts.setting ? SETTINGS[opts.setting] : null;
  const C = SKETCH_CELL, N = opts.size, HALF = (N * C) / 2;
  const polys = plan.territories.territories.map((t) => t.poly);
  const drawables: Drawable[] = [];
  const streets: [number, number, number, number][] = [];
  // between the areas: the buildings with floors that vary a little, the streets and the trees
  if (opts.between) {
    const L = betweenLayout({ polys, roads: plan.roads }, N, boundsHalf(opts), opts.between, betweenSeed(opts));
    const [f0, f1] = resolveBetween(opts.between).floors;
    for (let i = 0; i < L.streets.length; i++) if (L.streets[i]) { const cx = i % L.n, cy = Math.floor(i / L.n); streets.push([cx * C - HALF, cy * C - HALF, (cx + 1) * C - HALF, (cy + 1) * C - HALF]); }
    for (const l of L.lots) {
      const x0 = l.x * C - HALF, y0 = l.y * C - HALF, x1 = (l.x + l.w) * C - HALF, y1 = (l.y + l.h) * C - HALF;
      if (l.kind === 'rubble') drawables.push({ kind: 'box', foot: rectFoot(x0, y0, x1, y1), height: 0.7 / METERS, role: 'rubble', depth: y0 });
      else drawables.push({ kind: 'box', foot: rectFoot(x0, y0, x1, y1), height: (f0 + Math.floor(hash(l.x, l.y) * (f1 - f0 + 1))) * FLOOR, role: 'building', depth: y0 });
    }
    for (const [x, y] of L.trees) {
      const cx = (x + 0.5) * C - HALF, cy = (y + 0.5) * C - HALF, r = C * (0.3 + 0.25 * hash(x, y));
      drawables.push({ kind: 'tree', foot: rectFoot(cx - r, cy - r, cx + r, cy + r), height: (4 + 5 * hash(y, x)) / METERS, role: 'tree', depth: cy - r });
    }
  }
  // the landmark of each place
  const zoneOf = (i: number) => areaZone(areas[i], polys[i]);
  for (const l of landmarkLots(areas, polys, N, zoneOf, opts.seed)) {
    const x0 = l.x * C - HALF, y0 = l.y * C - HALF, x1 = (l.x + l.w) * C - HALF, y1 = (l.y + l.h) * C - HALF;
    const floors = l.place === 'tower' ? 5 : l.place === 'chapel' ? 3.5 : l.place === 'bunker' ? 1.2 : l.place === 'depot' || l.place === 'garage' || l.place === 'shed' ? 1.4 : 2.4;
    drawables.push({ kind: 'box', foot: rectFoot(x0, y0, x1, y1), height: floors * FLOOR, role: 'landmark', depth: y0 });
  }
  // the sides of every area: walls, a ring of buildings, low rubble (gates are open and have nothing)
  plan.territories.territories.forEach((t) => t.poly.forEach((a, j) => {
    const b = t.poly[(j + 1) % t.poly.length], kind = t.edges[j];
    if (kind === 'open') return;
    const th = kind === 'building' ? 120 : kind === 'wall' ? 24 : 50;
    const height = kind === 'building' ? 2 * FLOOR : kind === 'wall' ? 2.4 / METERS : 0.8 / METERS;
    drawables.push({ kind: 'prism', foot: stroke(a, b, th), height, role: kind === 'building' ? 'building' : kind === 'wall' ? 'wall' : 'rubble', depth: Math.min(a[1], b[1]) });
  }));
  drawables.sort((p, q) => q.depth - p.depth);   // far (high y) first
  return {
    drawables, streets: { rects: streets }, roads: plan.territories.roads, plots: polys,
    ground: set?.ground ?? '#4d5a3a', wall: set?.wall ?? '#a89a7c', roof: set?.roof ?? '#7a5a4a',
    half: (N * C) / 2, names,
    icons: areas.map((a) => (a.place && PLACES[a.place] ? PLACES[a.place].icon : '')),
    centers: areas.map((a) => a.center), zones: areas.map((_, i) => zoneOf(i)),
  };
}

export interface BlockoutView { cx: number; cy: number; zoom: number }
export interface Walker { at: Pt; label: string; trail: Pt[] }

const shade = (hex: string, f: number): string => {
  const n = parseInt(hex.slice(1), 16), c = (v: number) => Math.max(0, Math.min(255, Math.round(v * f))).toString(16).padStart(2, '0');
  return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`;
};

export function paintBlockout(g: CanvasRenderingContext2D, size: number, bo: Blockout, opts: MissionOptions, selected: number, view: BlockoutView = { cx: 0, cy: 0, zoom: 1 }, walker?: Walker): void {
  const s = (size / (bo.half * 2)) * view.zoom;
  const X = (x: number) => (x - view.cx) * s + size / 2, Y = (y: number) => size / 2 - (y - view.cy) * s;
  const Z = (z: number) => z * s * 0.6;
  g.fillStyle = shade(bo.ground, 0.55); g.fillRect(0, 0, size, size);
  // the playable part
  const [bx, by] = boundsHalf(opts);
  g.fillStyle = shade(bo.ground, 0.8); g.fillRect(X(-bx), Y(by), (bx * 2) * s, (by * 2) * s);
  // plots
  g.fillStyle = shade(bo.ground, 1.05);
  for (const poly of bo.plots) { g.beginPath(); poly.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.closePath(); g.fill(); }
  // roads and streets
  g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#46463f'; g.lineWidth = Math.max(3, (10 / METERS) * s);
  for (const l of bo.roads) { g.beginPath(); l.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.stroke(); }
  g.fillStyle = '#4c4c46';
  for (const [x0, y0, x1, y1] of bo.streets.rects) g.fillRect(X(x0), Y(y1), (x1 - x0) * s + 0.6, (y1 - y0) * s + 0.6);
  // objective zones, flat on the ground
  bo.centers.forEach((c, i) => { g.beginPath(); g.arc(X(c[0]), Y(c[1]), bo.zones[i] * s, 0, 6.3); g.strokeStyle = i === selected ? '#ffffffcc' : '#ffffff55'; g.lineWidth = i === selected ? 2 : 1; g.setLineDash([5, 4]); g.stroke(); g.setLineDash([]); });
  // everything that stands up, far to near
  for (const d of bo.drawables) {
    const H = Z(d.height);
    if (d.kind === 'tree') {
      const cx = (d.foot[0][0] + d.foot[2][0]) / 2, cy = (d.foot[0][1] + d.foot[2][1]) / 2, r = ((d.foot[2][0] - d.foot[0][0]) / 2) * s;
      g.fillStyle = '#3a2d20'; g.fillRect(X(cx) - 1, Y(cy) - H * 0.5, 2, H * 0.5);
      g.fillStyle = '#3f7a3f'; g.beginPath(); g.moveTo(X(cx), Y(cy) - H); g.lineTo(X(cx) + r * 1.3, Y(cy) - H * 0.3); g.lineTo(X(cx) - r * 1.3, Y(cy) - H * 0.3); g.closePath(); g.fill();
      continue;
    }
    const base = d.role === 'rubble' ? '#7a6a58' : d.role === 'landmark' ? shade(bo.wall, 1.15) : bo.wall;
    const roof = d.role === 'rubble' ? '#6a5a4a' : d.role === 'wall' ? shade(bo.wall, 1.1) : d.role === 'landmark' ? shade(bo.roof, 1.25) : bo.roof;
    const f = d.foot;
    // the faces that look south
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length], ny = -(b[0] - a[0]);   // outward normal's y for a counter-clockwise outline
      if (ny >= 0) continue;
      g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1])); g.lineTo(X(b[0]), Y(b[1]) - H); g.lineTo(X(a[0]), Y(a[1]) - H); g.closePath();
      g.fillStyle = shade(base, 0.82); g.fill(); g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 0.6; g.stroke();
    }
    g.beginPath(); f.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1]) - H) : g.moveTo(X(p[0]), Y(p[1]) - H))); g.closePath();
    g.fillStyle = roof; g.fill(); g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 0.6; g.stroke();
  }
  // names and icons
  g.textAlign = 'center'; g.textBaseline = 'bottom'; g.font = '11px sans-serif';
  bo.centers.forEach((c, i) => {
    const x = X(c[0]), y = Y(c[1]) - 6;
    const text = (bo.icons[i] ? bo.icons[i] + ' ' : '') + (bo.names[i] ?? '');
    const w = g.measureText(text).width + 8;
    g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(x - w / 2, y - 14, w, 15);
    g.fillStyle = i === selected ? '#fff' : '#e8dcc0'; g.fillText(text, x, y);
  });
  if (walker) {
    g.strokeStyle = '#8fd0ff'; g.lineWidth = 3; g.setLineDash([2, 5]); g.beginPath(); walker.trail.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#8fd0ff'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(X(walker.at[0]), Y(walker.at[1]), 6, 0, 6.3); g.fill(); g.stroke();
    g.font = '12px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
    const w = g.measureText(walker.label).width + 16;
    g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(10, size - 34, w, 24); g.fillStyle = '#fff'; g.fillText(walker.label, 18, size - 22);
  }
}

/** Points along the route's walk (area centres in route order) with the distance travelled at each, for the walk preview. */
export function routePath(areas: MissionArea[], route: number[]): { pts: Pt[]; dist: number[]; total: number; area: number[] } {
  const pts: Pt[] = route.map((i) => areas[i].center), dist = [0];
  for (let i = 1; i < pts.length; i++) dist.push(dist[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, dist, total: dist[dist.length - 1] || 1, area: route };
}

/** Where on the path a distance falls, and which stretch it is on. */
export function atDistance(path: ReturnType<typeof routePath>, d: number): { at: Pt; leg: number; trail: Pt[] } {
  const t = Math.max(0, Math.min(path.total, d));
  let leg = 0;
  while (leg + 1 < path.dist.length - 1 && path.dist[leg + 1] < t) leg++;
  const a = path.pts[leg], b = path.pts[Math.min(path.pts.length - 1, leg + 1)], span = (path.dist[leg + 1] ?? path.dist[leg]) - path.dist[leg] || 1;
  const u = Math.max(0, Math.min(1, (t - path.dist[leg]) / span));
  const at: Pt = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  return { at, leg, trail: [...path.pts.slice(0, leg + 1), at] };
}
