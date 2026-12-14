/**
 * Draws a layout as a resistance field map: worn paper, ink and pencil, grease pencil round what matters. Also turns it
 * into the shapes the 3D hologram draws.
 */
import { CLEAR, ZONE, across, areaAt, areaById, hash, type Fill, type Inside, type Layout, type XY } from './model.ts';
import { planHouse, planRuin } from './interiors.ts';
import { borders, clipTo, shake, stroke, walls, type Ctx, type To, type WallInk } from './pen.ts';
import { poster, survey } from './looks.ts';
import { cellsOf, type Building, type Grown, type Mark, type Patch } from './fill.ts';
import type { MapShapes } from '../minimap/mapShapes.ts';

const INK = 'rgba(46,34,22,0.9)', PENCIL = 'rgba(62,52,40,0.55)';
const FIELD_WALLS: WallInk = { ink: '#1d150d', margin: 'rgba(240,228,196,0.75)', barrier: '#9a4520' };
/** A thin wash of colour that tells the fillings apart without shouting. */
const WASH: Record<Fill, string> = {
  none: 'rgba(0,0,0,0)', houses: 'rgba(150,92,48,0.14)', blocks: 'rgba(128,70,44,0.2)', sheds: 'rgba(74,74,82,0.18)', ruins: 'rgba(92,58,42,0.2)',
  woods: 'rgba(78,96,44,0.24)', fields: 'rgba(196,152,52,0.18)', square: 'rgba(245,232,200,0.35)', water: 'rgba(72,112,128,0.46)', open: 'rgba(132,128,64,0.13)',
};

let random = 1;
const rnd = () => ((random = (random * 16807) % 2147483647) / 2147483647);

const sheets = new Map<number, [HTMLCanvasElement, HTMLCanvasElement]>();
/** The paper, and what lies over the drawing (folds, wear): made once for each size of canvas. */
function paper(s: number): [HTMLCanvasElement, HTMLCanvasElement] {
  let pair = sheets.get(s);
  if (pair) return pair;
  const make = () => { const c = document.createElement('canvas'); c.width = c.height = s; return c; };
  const under = make(), over = make(), u = under.getContext('2d')!, o = over.getContext('2d')!;
  random = 11;
  u.fillStyle = '#d3c19b'; u.fillRect(0, 0, s, s);
  for (let i = 0; i < 90; i++) {
    const x = rnd() * s, y = rnd() * s, r = s * (0.03 + rnd() * 0.15);
    const g = u.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${i % 3 ? '120,90,48' : '240,228,196'},0.13)`); g.addColorStop(1, 'rgba(0,0,0,0)');
    u.fillStyle = g; u.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (const [a, col] of [[0, 'rgba(70,50,25,0.22)'], [2, 'rgba(255,248,225,0.4)']] as const) {
    o.strokeStyle = col; o.lineWidth = 2;
    for (const p of [s / 3, (2 * s) / 3]) { o.beginPath(); o.moveTo(p + a, 0); o.lineTo(p + a, s); o.moveTo(0, p + a); o.lineTo(s, p + a); o.stroke(); }
  }
  for (let i = 0; i < (s * s) / 40; i++) { o.fillStyle = i % 2 ? 'rgba(255,246,220,0.2)' : 'rgba(60,42,20,0.16)'; o.fillRect(rnd() * s, rnd() * s, 1.5, 1.5); }
  const g = o.createRadialGradient(s / 2, s / 2, s * 0.45, s / 2, s / 2, s * 0.76);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(78,50,20,0.5)');
  o.fillStyle = g; o.fillRect(0, 0, s, s);
  pair = [under, over];
  sheets.set(s, pair);
  return pair;
}

/** The washes, a cell to a pixel and drawn smoothly over the sheet, so that a transition shades from one to the other. */
function washes(c: Ctx, l: Layout, grown: Grown): void {
  const n = across(l), small = document.createElement('canvas');
  small.width = small.height = n;
  const ctx = small.getContext('2d')!, img = ctx.createImageData(n, n);
  const rgba = new Map(l.areas.map((a) => [a.id, WASH[a.fill].match(/[\d.]+/g)!.map(Number)]));
  for (let k = 0; k < n * n; k++) {
    const own = rgba.get(l.cells[k]) ?? [0, 0, 0, 0], t = grown.blend.share[k] ?? 0, next = t ? rgba.get(grown.blend.from[k]) ?? own : own;
    // (Mixed by how strong each is, so that a faint wash does not muddy a strong one.)
    const a = own[3] * (1 - t) + next[3] * t;
    const mix = (i: number) => (a ? (own[i] * own[3] * (1 - t) + next[i] * next[3] * t) / a : 0);
    img.data.set([mix(0), mix(1), mix(2), a * 255], ((n - 1 - ((k / n) | 0)) * n + (k % n)) * 4);
  }
  ctx.putImageData(img, 0, 0);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(small, 0, 0, c.canvas.width, c.canvas.height);
}

/** Ground marks of one area. */
function ground(c: Ctx, patch: Patch, to: To, k: number, u: number): void {
  c.save();
  clipTo(c, patch.reach, to);
  if (patch.area.fill === 'water') {
    const s = c.canvas.width;
    c.strokeStyle = 'rgba(30,62,78,0.22)'; c.lineWidth = u;
    c.beginPath();
    for (let p = 0; p < s; p += 8 * u) { c.moveTo(p, 0); c.lineTo(p, s); c.moveTo(0, p); c.lineTo(s, p); }
    c.stroke();
    c.strokeStyle = 'rgba(225,238,236,0.65)'; c.lineWidth = 1.6 * u;
    for (let y = 18 * u; y < s; y += 34 * u) {
      for (let x = (hash(Math.round(y)) * 40) * u; x < s; x += 76 * u) { c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + 7 * u, y - 6 * u, x + 14 * u, y); c.quadraticCurveTo(x + 21 * u, y + 6 * u, x + 28 * u, y); c.stroke(); }
    }
    // The shore, shaded along the water's side.
    for (const ring of patch.rings) { stroke(c, ring, to, 14 * u, 'rgba(38,76,92,0.28)', 0, 0, true); stroke(c, ring, to, 6 * u, 'rgba(38,76,92,0.35)', 0, 0, true); }
  }
  for (const m of patch.marks) mark(c, m, to, k, u);
  c.restore();
}

function mark(c: Ctx, m: Mark, to: To, k: number, u: number): void {
  const [x, y] = to(m.x, m.y);
  if (m.kind === 'cobble') {
    c.strokeStyle = 'rgba(80,60,38,0.45)'; c.lineWidth = u;
    c.strokeRect(x - 3.5 * u + shake(m.x, m.y, 1, 3 * u), y - 2.5 * u + shake(m.x, m.y, 2, 3 * u), 7 * u, 5 * u);
  } else if (m.kind === 'tuft') {
    c.strokeStyle = 'rgba(72,70,36,0.7)'; c.lineWidth = 1.1 * u;
    c.beginPath(); c.moveTo(x - 4 * u, y - 4 * u); c.lineTo(x - u, y + 2 * u); c.moveTo(x + u, y - 6 * u); c.lineTo(x + u, y + 2 * u); c.moveTo(x + 6 * u, y - 4 * u); c.lineTo(x + 3 * u, y + 2 * u); c.stroke();
  } else if (m.kind === 'parcel') {
    c.save(); c.translate(x, y); c.rotate(-m.angle);
    const w = m.w * k - 4 * u, d = m.d * k - 4 * u, tone = hash(Math.round(m.x), Math.round(m.y));
    c.fillStyle = `rgba(${tone < 0.5 ? '186,146,60' : '140,132,64'},${0.1 + tone * 0.14})`; c.fillRect(-w / 2, -d / 2, w, d);
    c.strokeStyle = 'rgba(98,70,32,0.5)'; c.lineWidth = u;
    c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.clip();
    c.beginPath();
    for (let v = -d / 2 + 4 * u; v < d / 2; v += 7 * u) { c.moveTo(-w / 2, v); c.quadraticCurveTo(0, v + shake(m.x, v, 3, 5 * u), w / 2, v); }
    c.stroke();
    c.restore();
    c.save(); c.translate(x, y); c.rotate(-m.angle); c.strokeStyle = PENCIL; c.lineWidth = 1.3 * u; c.strokeRect(-w / 2, -d / 2, w, d); c.restore();
  }
}

/** A building as a plan of it: a single storey, its walls with the ways in left open, and what divides it inside. */
function building(c: Ctx, b: Building, to: To, k: number, u: number, inside: Inside): void {
  const [x, y] = to(b.x, b.y), w = b.w * k, d = b.d * k, drop = 6 * u;
  const lot = (n: number) => hash(Math.round(b.x), Math.round(b.y), n);
  c.save(); c.translate(x + drop, y + drop); c.rotate(-b.angle); c.fillStyle = 'rgba(58,40,20,0.3)'; c.fillRect(-w / 2, -d / 2, w, d); c.restore();
  c.save(); c.translate(x, y); c.rotate(-b.angle);
  c.lineCap = 'butt'; c.lineJoin = 'miter';
  c.fillStyle = b.look === 'shed' ? '#b9b09a' : b.look === 'ruin' ? '#c3b291' : b.look === 'compound' ? '#cfa878' : '#dcc18e';
  c.fillRect(-w / 2, -d / 2, w, d);
  c.strokeStyle = INK;
  /** A line of the plan, in the building's own measure (its y runs up the sheet). */
  const line = (a: [number, number], e: [number, number], from: number, till: number) => {
    const len = Math.hypot(e[0] - a[0], e[1] - a[1]) || 1, at = (s: number): [number, number] => [(a[0] + ((e[0] - a[0]) * s) / len) * k, -(a[1] + ((e[1] - a[1]) * s) / len) * k];
    c.moveTo(...at(from)); c.lineTo(...at(till));
  };
  if (b.look === 'ruin') {
    c.lineWidth = 4.5 * u;
    c.beginPath();
    for (const s of planRuin(b).stubs) line(s.a, s.b, 0, Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]));
    c.stroke();
    c.fillStyle = INK;
    for (let i = 0; i < 14; i++) c.fillRect((lot(i + 60) - 0.5) * w, (lot(i + 80) - 0.5) * d, 3 * u, 3 * u);
  } else {
    const plan = planHouse(b, inside);
    for (const wall of plan.walls) {
      // (Doors are gaps; windows do not show from above.)
      const gaps = wall.openings.filter((o) => o.z0 === 0).sort((p, q) => p.from - q.from);
      const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
      c.lineWidth = (wall.outer ? 4.5 : 2.6) * u;
      c.beginPath();
      let done = 0;
      for (const g of gaps) { line(wall.a, wall.b, done, g.from); done = g.to; }
      line(wall.a, wall.b, done, len);
      c.stroke();
    }
    c.fillStyle = INK;
    for (const [px, py] of plan.posts) c.fillRect(px * k - 2 * u, -py * k - 2 * u, 4 * u, 4 * u);
  }
  c.restore();
}

function woodland(c: Ctx, trees: Grown['trees'], to: To, k: number, u: number): void {
  // Southern trees overlap northern ones.
  for (const t of [...trees].sort((a, b) => b.y - a.y)) {
    const [x, y] = to(t.x, t.y), r = Math.max(4 * u, t.r * k);
    c.fillStyle = 'rgba(58,44,20,0.22)'; c.beginPath(); c.ellipse(x + r * 0.5, y + r * 0.5, r, r * 0.55, 0, 0, 7); c.fill();
    c.strokeStyle = 'rgba(42,48,24,0.95)'; c.lineWidth = 1.2 * u;
    c.fillStyle = hash(Math.round(t.x), Math.round(t.y)) < 0.5 ? '#8b8c58' : '#7a8050';
    c.beginPath();
    if (t.pine) {
      c.moveTo(x, y - r * 1.5); c.lineTo(x + r * 0.55, y - r * 0.45); c.lineTo(x + r * 0.3, y - r * 0.45); c.lineTo(x + r, y + r * 0.55); c.lineTo(x - r, y + r * 0.55); c.lineTo(x - r * 0.3, y - r * 0.45); c.lineTo(x - r * 0.55, y - r * 0.45); c.closePath();
    } else {
      for (let i = 0; i <= 7; i++) {
        const a = (i / 7) * Math.PI * 2, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
        if (!i) c.moveTo(px, py);
        else { const m = a - Math.PI / 7; c.quadraticCurveTo(x + Math.cos(m) * r * 1.35, y + Math.sin(m) * r * 1.35, px, py); }
      }
    }
    c.fill(); c.stroke();
    c.beginPath(); c.moveTo(x, y + (t.pine ? r * 0.55 : r * 0.1)); c.lineTo(x, y + r * (t.pine ? 1 : 0.7)); c.stroke();
  }
}

export interface ViewOptions {
  /** The area chosen, and the one under the pointer. */
  selected?: number;
  hover?: number;
  /** The stretch of road chosen or under the pointer. */
  road?: string;
  brush?: { x: number; y: number; r: number; erase: boolean } | null;
  /** The outline being drawn. */
  lasso?: XY[];
  /** A small picture: no frame or lettering. */
  small?: boolean;
  look?: Look;
}

export type Look = 'field' | 'poster' | 'survey';
export const LOOKS: [Look, string, string][] = [
  ['poster', 'Poster', 'A painted poster: hatched ground, black buildings, red marker'],
  ['survey', 'Survey', 'A grey survey sheet: contour lines, thin roads, red lambdas'],
  ['field', 'Field map', 'A worn field map with building plans'],
];

export function drawLayout(c: Ctx, l: Layout, grown: Grown, o: ViewOptions = {}): void {
  const s = c.canvas.width, k = s / l.size, u = s / 1024;
  const to: To = (x, y) => [(x + l.size / 2) * k, (l.size / 2 - y) * k];
  /** The area chosen and the one under the pointer. */
  const marked = () => {
    for (const [id, width, colour] of [[o.hover, 2.4, 'rgba(190,60,24,0.5)'], [o.selected, 3.4, 'rgba(190,60,24,0.92)']] as const) {
      const patch = id ? grown.patches.find((p) => p.area.id === id) : undefined;
      // (Broken, so that it is not taken for something standing.)
      for (const ring of patch?.rings ?? []) stroke(c, ring, to, width * u, colour, 3 * u, 11, true, [12 * u, 9 * u]);
    }
  };
  c.save();
  c.lineCap = c.lineJoin = 'round';
  if (o.look === 'poster') poster(c, l, grown, marked, !!o.small);
  else if (o.look === 'survey') survey(c, l, grown, marked, !!o.small);
  else field(c, l, grown, marked, !!o.small);
  c.restore();
  c.lineCap = c.lineJoin = 'round';

  // The road chosen, gone over in red.
  const chosen = grown.roads.find((r) => r.key === o.road);
  if (chosen) stroke(c, chosen.pts, to, (chosen.kind === 'none' ? 3 : 4) * u, 'rgba(190,60,24,0.9)', 3 * u, 6, false, chosen.kind === 'none' ? [8 * u, 8 * u] : []);
  if (o.lasso && o.lasso.length > 1) {
    stroke(c, o.lasso, to, 3 * u, 'rgba(40,30,20,0.95)', 2.5 * u, 8);
    stroke(c, [o.lasso[o.lasso.length - 1], o.lasso[0]], to, 1.6 * u, PENCIL, 0, 0, false, [8 * u, 8 * u]);
  }
  if (o.brush) {
    const [x, y] = to(o.brush.x, o.brush.y);
    c.beginPath(); c.arc(x, y, o.brush.r * k, 0, 7);
    c.setLineDash([9 * u, 6 * u]); c.lineWidth = 2.4 * u; c.strokeStyle = o.brush.erase ? 'rgba(150,30,30,0.9)' : INK; c.stroke(); c.setLineDash([]);
  }
}

function field(c: Ctx, l: Layout, grown: Grown, marked: () => void, small: boolean): void {
  const s = c.canvas.width, k = s / l.size, u = s / 1024;
  const to: To = (x, y) => [(x + l.size / 2) * k, (l.size / 2 - y) * k];
  const [under, over] = paper(s);
  c.drawImage(under, 0, 0);
  // Pencilled grid, as on a survey sheet.
  if (!small) {
    c.strokeStyle = 'rgba(96,74,44,0.14)'; c.lineWidth = u;
    c.beginPath();
    for (let p = -l.size / 2; p <= l.size / 2; p += 1024) { const [x, y] = to(p, p); c.moveTo(x, 0); c.lineTo(x, s); c.moveTo(0, y); c.lineTo(s, y); }
    c.stroke();
  }
  c.lineCap = c.lineJoin = 'round';
  if (grown.patches.length) washes(c, l, grown);
  for (const patch of grown.patches) ground(c, patch, to, k, u);
  // Where one area stops and the next begins: a faint broken line, not to be taken for something built.
  borders(l, grown, (run, patch) => {
    if (patch.area.fill === 'water') stroke(c, run, to, 1.8 * u, 'rgba(34,66,82,0.75)', 3 * u);
    else stroke(c, run, to, 1.2 * u, 'rgba(62,52,40,0.3)', 0, 0, false, [5 * u, 7 * u]);
  });

  // Roads: two inked edges with the paper showing between; where they meet they run into each other.
  const laid = grown.roads.filter((r) => r.kind !== 'none');
  for (const r of laid) if (r.kind === 'road') stroke(c, r.pts, to, r.width * k + 4 * u, INK, 1.6 * u, 2);
  for (const r of laid) if (r.kind === 'road') stroke(c, r.pts, to, Math.max(2 * u, r.width * k - u), '#e2d2ac', 0, 0);
  for (const r of laid) {
    if (r.kind === 'road') stroke(c, r.pts, to, 1.2 * u, 'rgba(96,74,44,0.55)', 2 * u, 9, false, [10 * u, 9 * u]);
    else {
      stroke(c, r.pts, to, r.width * k * 0.7, 'rgba(146,108,62,0.28)');
      stroke(c, r.pts, to, 2.4 * u, 'rgba(84,58,30,0.9)', 3 * u, 4, false, [11 * u, 8 * u]);
    }
  }

  for (const v of grown.cover) {
    const [x, y] = to(v.x, v.y), w = v.w * k, d = v.d * k;
    c.save(); c.translate(x, y); c.rotate(-v.angle);
    c.strokeStyle = INK; c.lineWidth = 1.1 * u; c.fillStyle = v.rubble ? 'rgba(120,98,72,0.75)' : '#9c8660';
    if (v.rubble) {
      c.beginPath();
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2, r = 0.5 + hash(Math.round(v.x), i) * 0.6; const px = Math.cos(a) * w / 2 * r, py = Math.sin(a) * d / 2 * r; if (i) c.lineTo(px, py); else c.moveTo(px, py); }
      c.closePath(); c.fill(); c.stroke();
    } else {
      // A row of sandbags.
      const bags = Math.max(2, Math.round(w / (6 * u)));
      for (let i = 0; i < bags; i++) { c.beginPath(); c.ellipse(-w / 2 + ((i + 0.5) * w) / bags, 0, w / bags / 1.7, Math.max(2.4 * u, d / 2), 0, 0, 7); c.fill(); c.stroke(); }
    }
    c.restore();
  }
  // (The chosen area's line goes under the walls, which stand on it.)
  marked();
  // Walls before buildings: where one runs up to a house, the house stands over its thick end.
  walls(c, grown.walls, to, u, FIELD_WALLS);
  for (const b of grown.buildings) building(c, b, to, k, u, areaAt(l, b.x, b.y).inside ?? 'mixed');
  for (const t of grown.rounds) {
    const [x, y] = to(t.x, t.y), r = t.r * k;
    c.strokeStyle = INK; c.lineWidth = 1.8 * u;
    c.fillStyle = 'rgba(58,40,20,0.28)'; c.beginPath(); c.arc(x + 5 * u, y + 5 * u, r, 0, 7); c.fill();
    c.fillStyle = t.monument ? '#d8c69c' : '#9d937c'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.stroke();
    c.beginPath(); c.arc(x, y, r * 0.6, 0, 7); c.stroke();
    c.beginPath();
    if (t.monument) for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; c.moveTo(x, y); c.lineTo(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55); }
    else { c.moveTo(x - r, y); c.lineTo(x + r, y); c.moveTo(x, y - r); c.lineTo(x, y + r); }
    c.lineWidth = u; c.stroke();
  }
  woodland(c, grown.trees, to, k, u);

  c.drawImage(over, 0, 0);

  if (l.show.points) {
    // Grease pencil: the capture points circled and numbered, the two bases boxed.
    let flag = 0, team = 0;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const p of l.points) {
      // (A capture point's circle is its zone: what stands in it is held with it.)
      const [x, y] = to(p.x, p.y), spawn = p.kind === 'spawn', r = (spawn ? CLEAR.spawn : ZONE) * k;
      const colour = spawn ? (team % 2 ? '150,30,30' : '34,70,120') : '196,78,18';
      c.fillStyle = `rgba(${colour},${spawn ? 0.13 : 0.08})`; c.strokeStyle = `rgba(${colour},0.85)`;
      const ring = spawn ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : Array.from({ length: 14 }, (_, i) => [Math.cos((i / 14) * Math.PI * 2), Math.sin((i / 14) * Math.PI * 2)]);
      for (const i of [0, 1]) {
        c.beginPath();
        ring.forEach(([dx, dy], n) => { const px = x + dx * r * (spawn ? 0.8 : 1) + shake(p.x + n, p.y, i, 8 * u), py = y + dy * r * (spawn ? 0.8 : 1) + shake(p.x, p.y + n, i + 3, 8 * u); if (n) c.lineTo(px, py); else c.moveTo(px, py); });
        c.closePath();
        // (Broken while it is only a suggestion.)
        c.setLineDash(p.auto ? [14 * u, 7 * u] : []);
        c.lineWidth = 2.8 * u;
        if (!i) c.fill();
        c.stroke();
      }
      c.setLineDash([]);
      const label = spawn ? 'AB'[team++ % 2] : String(++flag).padStart(2, '0');
      c.font = `bold ${(spawn ? 40 : 30) * u}px "Segoe Print", "Comic Sans MS", cursive`;
      c.lineWidth = 6 * u; c.strokeStyle = 'rgba(224,210,172,0.95)'; c.strokeText(label, x, y);
      c.fillStyle = `rgb(${colour})`; c.fillText(label, x, y);
    }
  }

  if (!small) {
    c.save(); c.translate(44 * u, 26 * u); c.rotate(-0.55); c.fillStyle = 'rgba(232,222,178,0.75)'; c.fillRect(-70 * u, -16 * u, 140 * u, 32 * u); c.restore();
    c.fillStyle = '#3b2a16'; c.font = `bold ${22 * u}px "Segoe Print", cursive`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('N', s - 36 * u, 26 * u);
    c.beginPath(); c.moveTo(s - 36 * u, 40 * u); c.lineTo(s - 46 * u, 72 * u); c.lineTo(s - 36 * u, 63 * u); c.lineTo(s - 26 * u, 72 * u); c.closePath(); c.fill();
  }
}

/** The layout as the 3D hologram draws maps. */
export function layoutShapes(l: Layout, grown: Grown): MapShapes {
  const h = l.size / 2;
  const faces: MapShapes['faces'] = [];
  for (const patch of grown.patches) {
    if (areaById(l, patch.area.id)?.fill !== 'water') continue;
    for (const [x, y] of cellsOf(l, patch.area.id)) faces.push({ pts: [[x - 64, y - 64, 0], [x + 64, y - 64, 0], [x + 64, y + 64, 0], [x - 64, y + 64, 0]], surface: 'water', z: 0, up: 1 });
  }
  for (const r of grown.roads) {
    if (r.kind === 'none') continue;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, ay] = r.pts[i - 1], [bx, by] = r.pts[i];
      const len = Math.hypot(bx - ax, by - ay) || 1, nx = (-(by - ay) / len) * (r.width / 2), ny = ((bx - ax) / len) * (r.width / 2);
      faces.push({ pts: [[ax + nx, ay + ny, 0], [ax - nx, ay - ny, 0], [bx - nx, by - ny, 0], [bx + nx, by + ny, 0]], surface: 'road', z: 0, up: 1 });
    }
  }
  const rect = (x: number, y: number, w: number, d: number, angle: number): [number, number][] => {
    const c = Math.cos(angle), s = Math.sin(angle);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]): [number, number] => [x + (u * w * c - v * d * s) / 2, y + (u * w * s + v * d * c) / 2]);
  };
  const round = (x: number, y: number, r: number) => Array.from({ length: 10 }, (_, i): [number, number] => [x + Math.cos((i / 10) * Math.PI * 2) * r, y + Math.sin((i / 10) * Math.PI * 2) * r]);
  const blocks = [
    ...grown.buildings.map((b) => ({ pts: rect(b.x, b.y, b.w, b.d, b.angle), base: 0, top: b.look === 'ruin' ? b.h * 0.55 : b.h })),
    ...grown.walls.map((w) => ({
      pts: rect((w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2, Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), w.kind === 'fence' ? 40 : 96, Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0])),
      base: 0, top: w.kind === 'wall' ? 176 : w.kind === 'fence' ? 72 : 56,
    })),
    ...grown.cover.map((v) => ({ pts: rect(v.x, v.y, v.w, v.d, v.angle), base: 0, top: 56 })),
    ...grown.rounds.map((t) => ({ pts: round(t.x, t.y, t.r), base: 0, top: t.monument ? 160 : 320 })),
  ];
  const zones = (l.show.points ? l.points.filter((p) => p.kind === 'capture') : []).map((p, i) => ({
    name: String(i + 1), flag: [p.x, p.y] as [number, number],
    pts: round(p.x, p.y, 800),
  }));
  const things = grown.trees.map((t) => ({ kind: 'tree' as const, x: t.x, y: t.y, yaw: 0, w: t.r * 2, d: t.r * 2, h: t.r * 2.6 }));
  const bases = (l.show.points ? l.points.filter((p) => p.kind === 'spawn') : []).map((p, i) => ({ at: [p.x, p.y] as [number, number], tone: (i % 2 ? 'b' : 'a') as 'a' | 'b' }));
  return { bounds: { x0: -h, y0: -h, x1: h, y1: h }, ground: 0, faces, blocks, zones, things, bases, routes: routes(l, grown) };
}

/** The shortest way by road from one base to the other, in two halves: each side's run at the middle. */
function routes(l: Layout, grown: Grown): NonNullable<MapShapes['routes']> {
  const [a, b] = l.points.filter((p) => p.kind === 'spawn');
  if (!l.show.points || !a || !b) return [];
  const legs = grown.roads.filter((r) => r.kind !== 'none').map((r) => {
    const [from, to] = r.key.split('-').map(Number);
    return { from, to, pts: r.pts, length: r.pts.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - r.pts[i - 1][0], p[1] - r.pts[i - 1][1]) : 0), 0) };
  });
  const best = new Map<number, { length: number; pts: [number, number][] }>([[a.id, { length: 0, pts: [] }]]), done = new Set<number>();
  for (;;) {
    const next = [...best].filter(([id]) => !done.has(id)).sort((p, q) => p[1].length - q[1].length)[0];
    if (!next) return [];
    const [id, at] = next;
    if (id === b.id) break;
    done.add(id);
    for (const leg of legs) {
      if (leg.from !== id && leg.to !== id) continue;
      const other = leg.from === id ? leg.to : leg.from, length = at.length + leg.length;
      if ((best.get(other)?.length ?? Infinity) > length) best.set(other, { length, pts: [...at.pts, ...(leg.from === id ? leg.pts : [...leg.pts].reverse())] });
    }
  }
  const pts = best.get(b.id)!.pts, half = pts.length >> 1;
  return [{ pts: pts.slice(0, half + 1), tone: 'a' }, { pts: pts.slice(half), tone: 'b' }];
}
