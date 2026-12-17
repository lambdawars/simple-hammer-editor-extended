/**
 * The sheet in the manner of the maps the rebels pin up: a painted poster (hatched ground you cannot cross, black
 * pictures of what stands there, red marker) and a grey survey sheet (contour lines, thin roads, red lambdas).
 */
import { CLEAR, ZONE, across, areaAt, hash, type Fill, type Layout, type Point, type XY } from './model.ts';
import { outline, type Building, type Grown, type Mark } from './fill.ts';
import { borders, clipTo, ringsPath, stroke, walls, type Ctx, type To, type WallInk } from './pen.ts';

type Look = (c: Ctx, l: Layout, grown: Grown, marked: () => void, small: boolean) => void;

const HAND = '"Segoe Print", "Comic Sans MS", cursive';
const PRINT = '"Courier New", monospace';

const frameOf = (c: Ctx, l: Layout) => {
  const s = c.canvas.width, k = s / l.size, u = s / 1024;
  const to: To = (x, y) => [(x + l.size / 2) * k, (l.size / 2 - y) * k];
  return { s, k, u, to };
};

/** Aged paper: made once for each look and size. */
const sheets = new Map<string, HTMLCanvasElement>();
function paper(s: number, base: string, stain: string, key: string): HTMLCanvasElement {
  const id = `${key}-${s}`;
  let sheet = sheets.get(id);
  if (sheet) return sheet;
  sheet = document.createElement('canvas');
  sheet.width = sheet.height = s;
  const c = sheet.getContext('2d')!;
  c.fillStyle = base; c.fillRect(0, 0, s, s);
  for (let i = 0; i < 60; i++) {
    const x = hash(i, 1) * s, y = hash(i, 2) * s, r = s * (0.04 + hash(i, 3) * 0.16);
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${i % 2 ? stain : '255,252,235'},0.1)`); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < (s * s) / 60; i++) { c.fillStyle = i % 2 ? 'rgba(255,252,238,0.25)' : `rgba(${stain},0.16)`; c.fillRect(hash(i, 4) * s, hash(i, 5) * s, 1.5, 1.5); }
  sheets.set(id, sheet);
  return sheet;
}

/** Scratches and a browned edge over the drawing. */
const wears = new Map<string, HTMLCanvasElement>();
function wear(s: number, edge: string): HTMLCanvasElement {
  const id = `${edge}-${s}`;
  let over = wears.get(id);
  if (over) return over;
  over = document.createElement('canvas');
  over.width = over.height = s;
  const c = over.getContext('2d')!, u = s / 1024;
  c.lineCap = 'round';
  for (let i = 0; i < 70; i++) {
    const x = hash(i, 11) * s, y = hash(i, 12) * s, len = (4 + hash(i, 13) * 40) * u, a = 1.2 + hash(i, 14) * 0.7;
    c.strokeStyle = `rgba(255,250,232,${0.2 + hash(i, 15) * 0.4})`; c.lineWidth = (0.6 + hash(i, 16) * 1.6) * u;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); c.stroke();
  }
  const g = c.createRadialGradient(s / 2, s / 2, s * 0.5, s / 2, s / 2, s * 0.74);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, edge);
  c.fillStyle = g; c.fillRect(0, 0, s, s);
  wears.set(id, over);
  return over;
}

/** A letter or two of red marker, or a name, with the paper showing round it so that it reads over anything. */
function marker(c: Ctx, text: string, x: number, y: number, size: number, colour: string, halo: string, tilt = -0.05): void {
  c.save();
  c.font = `bold ${size}px ${HAND}`;
  // (A name near the edge is moved in, not cut off.)
  const half = c.measureText(text).width / 2 + size * 0.6;
  c.translate(Math.max(half, Math.min(c.canvas.width - half, x)), Math.max(size, Math.min(c.canvas.height - size, y))); c.rotate(tilt);
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
  c.lineWidth = size * 0.22; c.strokeStyle = halo; c.strokeText(text, 0, 0);
  c.fillStyle = colour; c.fillText(text, 0, 0);
  c.restore();
}

/** A circle gone round twice by hand. */
function ringed(c: Ctx, x: number, y: number, r: number, width: number, colour: string, k: number, dash: number[] = []): void {
  c.strokeStyle = colour; c.lineWidth = width; c.setLineDash(dash);
  for (const i of [0, 1]) {
    c.beginPath();
    for (let n = 0; n <= 18; n++) {
      const a = (n / 18) * Math.PI * 2 + i, wobble = 1 + (hash(k, n % 18, i) - 0.5) * 0.1;
      const px = x + Math.cos(a) * r * wobble, py = y + Math.sin(a) * r * wobble;
      if (n) c.lineTo(px, py); else c.moveTo(px, py);
    }
    c.stroke();
  }
  c.setLineDash([]);
}

/** The points with their names: what a capture point stands in says what it is called. */
const NAMES: Record<Fill, string> = {
  none: 'Outpost', houses: 'Hamlet', blocks: 'Compound', sheds: 'Works', ruins: 'Ruins', woods: 'Woods', fields: 'Farm', square: 'Square', water: 'Dock', open: 'Post',
};
function named(l: Layout): { p: Point; name: string; fill: Fill }[] {
  const flags = l.points.filter((p) => p.kind === 'capture'), mid = l.size / 8;
  const all = flags.map((p) => { const fill = areaAt(l, p.x, p.y).fill; return { p, fill, name: NAMES[fill] }; });
  // Two of a name are told apart by where they lie.
  const twice = new Set(all.map((a) => a.name).filter((n, i, list) => list.indexOf(n) !== i));
  const used = new Set<string>();
  for (const a of all) {
    if (!twice.has(a.name)) continue;
    const where = [a.p.y > mid ? 'North' : a.p.y < -mid ? 'South' : '', a.p.x > mid ? 'East' : a.p.x < -mid ? 'West' : ''].filter(Boolean).join('-') || 'Mid';
    let name = `${where} ${a.name}`;
    for (let n = 2; used.has(name); n++) name = `${where} ${a.name} ${n}`;
    used.add(name);
    a.name = name;
  }
  return all;
}

/** Corners of the sheet with nothing drawn there, so that lettering hides no part of the layout. */
function bare(l: Layout, x0: number, y0: number, x1: number, y1: number): boolean {
  const h = l.size / 2;
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) if (areaAt(l, -h + l.size * (x0 + ((x1 - x0) * i) / 4), h - l.size * (y0 + ((y1 - y0) * j) / 4)).id) return false;
  return true;
}

// --- The poster -----------------------------------------------------------------------------------------------

const P = { paper: '#e9dcab', ground: 'rgba(188,200,140,0.62)', blocked: 'rgba(214,158,84,0.5)', hatch: 'rgba(182,88,34,0.72)', line: '#4a2a16', ink: '#33241a', red: '#a8261a' };
const POSTER_WALLS: WallInk = { ink: P.ink, margin: 'rgba(237,226,180,0.85)', barrier: '#8a3a18' };

/** The ground one can cross, outlined: everything drawn but the woods. Once for each filling of the sheet. */
const grounds = new WeakMap<Grown, XY[][]>();
function crossable(l: Layout, grown: Grown): XY[][] {
  let rings = grounds.get(grown);
  if (!rings) {
    const fill = new Map(l.areas.map((a) => [a.id, a.fill]));
    rings = outline(l, (k) => l.cells[k] !== 0 && fill.get(l.cells[k]) !== 'woods');
    grounds.set(grown, rings);
  }
  return rings;
}

function hatched(c: Ctx, s: number, u: number): void {
  c.fillStyle = P.blocked; c.fillRect(0, 0, s, s);
  c.strokeStyle = P.hatch; c.lineWidth = 2.6 * u; c.lineCap = 'butt';
  c.beginPath();
  for (let p = 8 * u; p < s * 2; p += 11 * u) { c.moveTo(p, 0); c.lineTo(p - s, s); }
  c.stroke();
}

function posterMark(c: Ctx, m: Mark, to: To, k: number, u: number): void {
  const [x, y] = to(m.x, m.y);
  c.strokeStyle = 'rgba(74,52,28,0.55)'; c.lineWidth = 1.2 * u;
  if (m.kind === 'cobble') c.strokeRect(x - 3 * u, y - 2 * u, 6 * u, 4 * u);
  else if (m.kind === 'tuft') { c.beginPath(); c.moveTo(x - 4 * u, y - 3 * u); c.lineTo(x - u, y + 2 * u); c.moveTo(x + u, y - 5 * u); c.lineTo(x + u, y + 2 * u); c.moveTo(x + 6 * u, y - 3 * u); c.lineTo(x + 3 * u, y + 2 * u); c.stroke(); }
  else if (m.kind === 'parcel') {
    c.save(); c.translate(x, y); c.rotate(-m.angle);
    const w = m.w * k - 5 * u, d = m.d * k - 5 * u;
    c.strokeRect(-w / 2, -d / 2, w, d);
    c.beginPath();
    for (let v = -d / 2 + 7 * u; v < d / 2 - 2 * u; v += 9 * u) { c.moveTo(-w / 2 + 3 * u, v); c.lineTo(w / 2 - 3 * u, v); }
    c.stroke();
    c.restore();
  }
}

/** A building as a solid dark shape seen from above, with the ridge of its roof picked out. */
function silhouette(c: Ctx, b: Building, to: To, k: number, u: number): void {
  const [x, y] = to(b.x, b.y), w = b.w * k, d = b.d * k, lot = (n: number) => hash(Math.round(b.x), Math.round(b.y), n);
  c.save(); c.translate(x, y); c.rotate(-b.angle);
  c.lineCap = 'butt'; c.lineJoin = 'miter';
  c.strokeStyle = P.ink;
  if (b.look === 'ruin') {
    // What is left of the walls, and rubble.
    c.fillStyle = 'rgba(51,36,26,0.22)'; c.fillRect(-w / 2, -d / 2, w, d);
    c.lineWidth = 5 * u;
    c.beginPath();
    c.moveTo(-w / 2, d * 0.1); c.lineTo(-w / 2, -d / 2); c.lineTo(-w / 2 + w * (0.4 + lot(1) * 0.3), -d / 2);
    c.moveTo(w / 2, -d * 0.1); c.lineTo(w / 2, d / 2); c.lineTo(w / 2 - w * (0.3 + lot(2) * 0.3), d / 2);
    c.stroke();
    c.fillStyle = P.ink;
    for (let i = 0; i < 12; i++) c.fillRect((lot(i + 20) - 0.5) * w * 0.9, (lot(i + 40) - 0.5) * d * 0.9, 3.5 * u, 3.5 * u);
  } else {
    c.fillStyle = P.ink; c.fillRect(-w / 2, -d / 2, w, d);
    c.strokeStyle = 'rgba(233,220,171,0.8)'; c.lineWidth = 1.4 * u;
    c.beginPath();
    if (b.look === 'shed') {
      // A saw-toothed roof.
      for (let i = 1; i < 6; i++) { c.moveTo(-w / 2 + (w * i) / 6, -d / 2 + 3 * u); c.lineTo(-w / 2 + (w * i) / 6, d / 2 - 3 * u); }
    } else {
      // A ridge with hips to the corners.
      const hip = Math.min(w, d) / 2;
      c.moveTo(-w / 2, -d / 2); c.lineTo(-w / 2 + hip, 0); c.lineTo(-w / 2, d / 2);
      c.moveTo(-w / 2 + hip, 0); c.lineTo(w / 2 - hip, 0);
      c.moveTo(w / 2, -d / 2); c.lineTo(w / 2 - hip, 0); c.lineTo(w / 2, d / 2);
    }
    c.stroke();
    if (b.look === 'compound') { c.strokeStyle = P.ink; c.lineWidth = 2 * u; c.strokeRect(-w / 2 - 5 * u, -d / 2 - 5 * u, w + 10 * u, d + 10 * u); }
  }
  c.restore();
}

/** Pictures of what stands somewhere, seen from the side as the posters draw them. Drawn about (0,0), 40 wide. */
export function pictogram(c: Ctx, what: Fill | 'tank' | 'base' | 'monument'): void {
  c.fillStyle = c.strokeStyle = P.ink;
  c.lineCap = 'butt'; c.lineJoin = 'miter';
  const poly = (...p: number[]) => { c.beginPath(); for (let i = 0; i < p.length; i += 2) { if (i) c.lineTo(p[i], p[i + 1]); else c.moveTo(p[i], p[i + 1]); } c.closePath(); c.fill(); };
  const lines = (width: number, ...p: number[]) => { c.lineWidth = width; c.beginPath(); for (let i = 0; i < p.length; i += 4) { c.moveTo(p[i], p[i + 1]); c.lineTo(p[i + 2], p[i + 3]); } c.stroke(); };
  if (what === 'sheds') {
    // The saw blade.
    c.beginPath();
    for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2, r = i % 2 ? 15 : 20; if (i) c.lineTo(Math.cos(a) * r, Math.sin(a) * r); else c.moveTo(r, 0); }
    c.closePath(); c.fill();
    c.fillStyle = P.paper; c.beginPath(); c.arc(0, 0, 4, 0, 7); c.fill();
  } else if (what === 'tank' || what === 'water') {
    // The water tower.
    poly(-13, -20, 0, -27, 13, -20);
    c.fillRect(-12, -20, 24, 17);
    lines(3, -9, -3, -15, 24, 9, -3, 15, 24);
    lines(1.8, -12, 12, 11, 3, 12, 12, -11, 3, -13, 13, 13, 13);
  } else if (what === 'base') {
    // The twin masts.
    for (const x of [-13, 13]) { lines(2.6, x - 4, 24, x - 2, -24, x + 4, 24, x + 2, -24); lines(1.4, x - 4, 12, x + 3, 0, x + 4, 12, x - 3, 0, x - 3, -12, x + 3, -12, x, -24, x, -34); }
    lines(3, -13, -4, 13, -4);
  } else if (what === 'monument') {
    poly(-4, 14, -2, -22, 0, -27, 2, -22, 4, 14);
    c.fillRect(-10, 14, 20, 6);
  } else if (what === 'woods') {
    poly(-8, -22, 4, 6, -2, 6, -2, 14, -14, 14, -14, 6, -20, 6);
    poly(10, -16, 20, 8, 13, 8, 13, 16, 7, 16, 7, 8, 0, 8);
  } else if (what === 'fields') {
    // A barn and its silo.
    poly(-20, 16, -20, -2, -9, -13, 2, -2, 2, 16);
    c.fillRect(6, -10, 12, 26);
    c.beginPath(); c.arc(12, -10, 6, Math.PI, 0); c.fill();
  } else if (what === 'ruins') {
    poly(-18, 16, -18, -14, -12, -6, -8, -10, -6, 2, 2, -2, 6, 8, 12, -12, 18, -8, 18, 16);
  } else if (what === 'square') {
    lines(3, -16, 16, 16, 16, 0, 16, 0, -6);
    lines(2, 0, -6, -10, 2, 0, -6, 10, 2);
    c.beginPath(); c.arc(0, -10, 4, 0, 7); c.fill();
  } else {
    // A house, or a long hall behind a wall for a compound.
    const wide = what === 'blocks' ? 22 : 16;
    poly(-wide, 14, -wide, -4, 0, -18, wide, -4, wide, 14);
    c.fillStyle = P.paper; c.fillRect(-3, 4, 6, 10);
    if (what === 'blocks') { c.fillRect(-15, 1, 6, 5); c.fillRect(9, 1, 6, 5); }
  }
}

/** Draw one of the poster's ink pictograms onto another canvas (mission beat markers). */
export function layoutPictogram(c: Ctx, what: Fill | 'tank' | 'base' | 'monument', x: number, y: number, scale: number): void {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  pictogram(c, what);
  c.restore();
}

export const poster: Look = (c, l, grown, marked, small) => {
  const { s, k, u, to } = frameOf(c, l);
  c.drawImage(paper(s, P.paper, '150,108,52', 'poster'), 0, 0);
  // Hatched all over; the ground one can cross is painted out of it, and outlined heavily.
  hatched(c, s, u);
  const land = crossable(l, grown);
  c.save();
  clipTo(c, land, to);
  c.drawImage(paper(s, P.paper, '150,108,52', 'poster'), 0, 0);
  c.fillStyle = P.ground; c.fillRect(0, 0, s, s);
  c.restore();
  c.lineJoin = c.lineCap = 'round';
  c.strokeStyle = P.line; c.lineWidth = 5 * u;
  ringsPath(c, land, to, 2.5 * u);
  c.stroke();

  for (const patch of grown.patches) {
    if (patch.area.fill !== 'water') continue;
    c.save();
    clipTo(c, patch.rings, to);
    c.fillStyle = '#94ab9f'; c.fillRect(0, 0, s, s);
    c.strokeStyle = 'rgba(240,234,200,0.6)'; c.lineWidth = 1.6 * u;
    for (let y = 16 * u; y < s; y += 30 * u) for (let x = hash(Math.round(y)) * 60 * u; x < s; x += 82 * u) { c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + 7 * u, y - 5 * u, x + 14 * u, y); c.quadraticCurveTo(x + 21 * u, y + 5 * u, x + 28 * u, y); c.stroke(); }
    c.restore();
    for (const ring of patch.rings) stroke(c, ring, to, 4 * u, P.line, 2.5 * u, 5, true);
  }
  for (const patch of grown.patches) {
    c.save();
    clipTo(c, patch.reach, to);
    for (const m of patch.marks) posterMark(c, m, to, k, u);
    c.restore();
  }
  borders(l, grown, (run, patch) => { if (patch.area.fill !== 'water' && patch.area.fill !== 'woods') stroke(c, run, to, 1.3 * u, 'rgba(74,42,22,0.4)', 0, 0, false, [3 * u, 7 * u]); });

  const laid = grown.roads.filter((r) => r.kind !== 'none');
  c.lineCap = c.lineJoin = 'round';
  for (const r of laid) if (r.kind === 'road') stroke(c, r.pts, to, r.width * k + 4 * u, P.line, 1.6 * u, 2);
  for (const r of laid) if (r.kind === 'road') stroke(c, r.pts, to, Math.max(2 * u, r.width * k - 2 * u), '#efe4b8');
  for (const r of laid) if (r.kind === 'dirt') stroke(c, r.pts, to, 3 * u, P.line, 3 * u, 4, false, [10 * u, 8 * u]);

  for (const v of grown.cover) {
    const [x, y] = to(v.x, v.y);
    c.save(); c.translate(x, y); c.rotate(-v.angle); c.fillStyle = P.ink;
    if (v.rubble) for (let i = 0; i < 5; i++) c.fillRect((hash(Math.round(v.x), i) - 0.5) * v.w * k, (hash(Math.round(v.y), i) - 0.5) * v.d * k, 3.5 * u, 3.5 * u);
    else c.fillRect((-v.w * k) / 2, -2.5 * u, v.w * k, 5 * u);
    c.restore();
  }
  marked();
  walls(c, grown.walls, to, u, POSTER_WALLS);
  for (const b of grown.buildings) silhouette(c, b, to, k, u);
  for (const t of grown.rounds) {
    const [x, y] = to(t.x, t.y), size = (t.r * k) / 20;
    c.save(); c.translate(x, y); c.scale(size, size); pictogram(c, t.monument ? 'monument' : 'tank'); c.restore();
  }
  for (const t of [...grown.trees].sort((a, b) => b.y - a.y)) {
    const [x, y] = to(t.x, t.y), r = Math.max(4 * u, t.r * k);
    c.fillStyle = 'rgba(74,52,28,0.8)';
    c.beginPath();
    if (t.pine) { c.moveTo(x, y - r * 1.4); c.lineTo(x + r * 0.8, y + r * 0.6); c.lineTo(x - r * 0.8, y + r * 0.6); c.closePath(); }
    else c.arc(x, y, r * 0.75, 0, 7);
    c.fill();
    c.fillRect(x - u, y + r * 0.5, 2 * u, r * 0.5);
  }
  c.drawImage(wear(s, 'rgba(150,100,30,0.35)'), 0, 0);

  if (l.show.points) {
    const halo = 'rgba(237,226,180,0.95)';
    for (const { p, name, fill } of named(l)) {
      const [x, y] = to(p.x, p.y);
      // (Its circle is its zone: what stands in it is held with it. Broken while only a suggestion.)
      ringed(c, x, y, ZONE * k, 2.2 * u, 'rgba(168,38,26,0.6)', p.id, p.auto ? [10 * u, 9 * u] : []);
      c.save(); c.translate(x, y - 10 * u); c.scale(1.2 * u, 1.2 * u); pictogram(c, fill === 'none' ? 'houses' : fill); c.restore();
      marker(c, name, x, y + 36 * u, 24 * u, P.red, halo);
    }
    let team = 0;
    for (const p of l.points) {
      if (p.kind !== 'spawn') continue;
      const [x, y] = to(p.x, p.y), letter = 'AB'[team++ % 2];
      c.fillStyle = 'rgba(237,226,180,0.6)'; c.beginPath(); c.arc(x, y - 6 * u, CLEAR.spawn * k * 0.62, 0, 7); c.fill();
      c.save(); c.translate(x, y - 8 * u); c.scale(1.5 * u, 1.5 * u); pictogram(c, 'base'); c.restore();
      marker(c, `Base ${letter}`, x, y + 44 * u, 34 * u, P.red, halo, -0.08);
      stroke(c, [[p.x - 46 * (u / k), p.y - 70 * (u / k)], [p.x + 52 * (u / k), p.y - 62 * (u / k)]], to, 3 * u, P.red, 3 * u, 9);
    }
  }
  if (small) return;
  // The printed frame, the north arrow, and a corner of small print where nothing is drawn.
  c.lineJoin = 'miter';
  c.strokeStyle = P.line; c.lineWidth = 3 * u; c.strokeRect(9 * u, 9 * u, s - 18 * u, s - 18 * u);
  c.lineWidth = u; c.strokeRect(15 * u, 15 * u, s - 30 * u, s - 30 * u);
  c.save(); c.translate(s - 52 * u, 52 * u);
  c.fillStyle = P.paper; c.strokeStyle = P.ink; c.lineWidth = 2.4 * u;
  c.beginPath(); c.moveTo(0, -24 * u); c.lineTo(20 * u, -4 * u); c.lineTo(14 * u, -4 * u); c.lineTo(14 * u, 22 * u); c.lineTo(-14 * u, 22 * u); c.lineTo(-14 * u, -4 * u); c.lineTo(-20 * u, -4 * u); c.closePath(); c.fill(); c.stroke();
  c.fillStyle = P.ink; c.font = `bold ${22 * u}px ${PRINT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('N', 0, 8 * u);
  c.restore();
  if (bare(l, 0.03, 0.84, 0.24, 0.97)) {
    const x = 30 * u, y = s - 130 * u;
    c.fillStyle = P.paper; c.fillRect(x - 8 * u, y - 18 * u, 220 * u, 118 * u);
    c.fillStyle = P.ink; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.font = `bold ${17 * u}px ${PRINT}`; c.fillText('SECTOR PLAN', x, y);
    for (let i = 0; i < 6; i++) c.fillRect(x, y + (20 + i * 9) * u, (90 + hash(i, 31) * 100) * u, 2 * u);
    c.font = `${12 * u}px ${PRINT}`; c.fillText('1 square = 1024 units', x, y + 88 * u);
  }
};

// --- The survey sheet -----------------------------------------------------------------------------------------

const S = { paper: '#dddcd5', water: '#a3a49d', line: '#34332f', contour: 'rgba(78,76,70,0.34)', road: '#4c4a45', red: '#a3241c' };
const SURVEY_WALLS: WallInk = { ink: '#262521', margin: 'rgba(225,224,216,0.85)', barrier: '#77736a' };

/** Smooth noise, 0 to 1. */
function noise(x: number, y: number, salt: number): number {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, ease = (t: number) => t * t * (3 - 2 * t);
  const at = (a: number, b: number) => hash(a, b, salt), mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return mix(mix(at(i, j), at(i + 1, j), ease(fx)), mix(at(i, j + 1), at(i + 1, j + 1), ease(fx)), ease(fy));
}

/** The lie of the land as contour lines: it rises from the water, and into the woods. Once for each filling. */
const hills = new WeakMap<Grown, HTMLCanvasElement>();
function contours(l: Layout, grown: Grown, s: number): HTMLCanvasElement {
  let out = hills.get(grown);
  if (out && out.width === s) return out;
  const n = across(l), fill = new Map(l.areas.map((a) => [a.id, a.fill]));
  // How far each cell is from water, and how wooded it is, evened out.
  const far = new Float32Array(n * n).fill(30), wood = new Float32Array(n * n);
  const queue: number[] = [];
  l.cells.forEach((id, k) => { if (fill.get(id) === 'water') { far[k] = 0; queue.push(k); } if (fill.get(id) === 'woods') wood[k] = 1; });
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q];
    for (const m of [k % n ? k - 1 : -1, k % n < n - 1 ? k + 1 : -1, k - n, k + n]) if (m >= 0 && m < n * n && far[m] > far[k] + 1) { far[m] = far[k] + 1; queue.push(m); }
  }
  const even = (a: Float32Array) => {
    const b = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      let sum = 0, count = 0;
      for (let v = -3; v <= 3; v++) for (let w = -3; w <= 3; w++) if (i + w >= 0 && i + w < n && j + v >= 0 && j + v < n) { sum += a[(j + v) * n + i + w]; count++; }
      b[j * n + i] = sum / count;
    }
    return b;
  };
  const rise = even(far), high = even(wood);
  const G = 160, height = new Float32Array((G + 1) * (G + 1));
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
    const k = Math.min(n - 1, ((j / G) * n) | 0) * n + Math.min(n - 1, ((i / G) * n) | 0);
    const x = (i / G) * (l.size / 2400), y = (j / G) * (l.size / 2400);
    height[j * (G + 1) + i] = Math.min(rise[k], 14) / 26 + high[k] * 0.3 + noise(x, y, 41) * 0.75 + noise(x * 2.6, y * 2.6, 43) * 0.22;
  }
  out = document.createElement('canvas');
  out.width = out.height = s;
  const c = out.getContext('2d')!, step = s / G, u = s / 1024;
  c.strokeStyle = S.contour; c.lineCap = 'round';
  let level = 0;
  for (let h = 0.12; h < 1.9; h += 0.085, level++) {
    c.lineWidth = (level % 5 ? 1 : 2) * u;
    c.beginPath();
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const a = height[j * (G + 1) + i], b = height[j * (G + 1) + i + 1], d = height[(j + 1) * (G + 1) + i + 1], e = height[(j + 1) * (G + 1) + i];
      // Where the level crosses each side of the square, in the order top, right, bottom, left.
      const cross: [number, number][] = [];
      if (a < h !== b < h) cross.push([i + (h - a) / (b - a), j]);
      if (b < h !== d < h) cross.push([i + 1, j + (h - b) / (d - b)]);
      if (e < h !== d < h) cross.push([i + (h - e) / (d - e), j + 1]);
      if (a < h !== e < h) cross.push([i, j + (h - a) / (e - a)]);
      // (Rows of the grid run north from the bottom of the sheet.)
      for (let p = 0; p + 1 < cross.length; p += 2) { c.moveTo(cross[p][0] * step, s - cross[p][1] * step); c.lineTo(cross[p + 1][0] * step, s - cross[p + 1][1] * step); }
    }
    c.stroke();
  }
  hills.set(grown, out);
  return out;
}

function surveyMark(c: Ctx, m: Mark, to: To, k: number, u: number): void {
  const [x, y] = to(m.x, m.y);
  c.strokeStyle = 'rgba(72,70,62,0.5)'; c.lineWidth = u;
  if (m.kind === 'cobble') c.strokeRect(x - 2.5 * u, y - 2 * u, 5 * u, 4 * u);
  else if (m.kind === 'tuft') { c.beginPath(); c.moveTo(x - 3 * u, y); c.lineTo(x + 3 * u, y); c.moveTo(x, y - 3 * u); c.lineTo(x, y); c.stroke(); }
  else if (m.kind === 'parcel') {
    c.save(); c.translate(x, y); c.rotate(-m.angle);
    const w = m.w * k - 5 * u, d = m.d * k - 5 * u;
    c.strokeRect(-w / 2, -d / 2, w, d);
    c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.clip();
    c.beginPath();
    for (let v = -w / 2 - d; v < w / 2; v += 11 * u) { c.moveTo(v, d / 2); c.lineTo(v + d, -d / 2); }
    c.stroke();
    c.restore();
  }
}

export const survey: Look = (c, l, grown, marked, small) => {
  const { s, k, u, to } = frameOf(c, l);
  c.drawImage(paper(s, S.paper, '96,94,86', 'survey'), 0, 0);
  c.drawImage(contours(l, grown, s), 0, 0);
  // Water, with lines of depth that follow the shore.
  for (const patch of grown.patches) {
    if (patch.area.fill !== 'water') continue;
    c.save();
    clipTo(c, patch.rings, to);
    c.fillStyle = S.water; c.fillRect(0, 0, s, s);
    c.lineJoin = 'round';
    for (const off of [46, 30, 17, 7]) {
      for (const ring of patch.rings) { stroke(c, ring, to, off * 2 * u, 'rgba(96,95,88,0.55)', 0, 0, true); stroke(c, ring, to, (off * 2 - 2.4) * u, S.water, 0, 0, true); }
    }
    c.restore();
    for (const ring of patch.rings) stroke(c, ring, to, 3.2 * u, S.line, 2.5 * u, 5, true);
  }
  for (const patch of grown.patches) {
    c.save();
    clipTo(c, patch.reach, to);
    for (const m of patch.marks) surveyMark(c, m, to, k, u);
    if (patch.area.fill === 'woods') {
      c.fillStyle = 'rgba(104,108,88,0.16)'; c.fillRect(0, 0, s, s);
    }
    c.restore();
  }
  c.lineCap = c.lineJoin = 'round';
  borders(l, grown, (run, patch) => {
    if (patch.area.fill === 'water') return;
    stroke(c, run, to, 1.3 * u, 'rgba(70,68,60,0.55)', 2 * u, 3, false, patch.area.fill === 'woods' ? [2 * u, 5 * u] : [9 * u, 4 * u, 2 * u, 4 * u]);
  });

  const laid = grown.roads.filter((r) => r.kind !== 'none');
  for (const r of laid) if (r.kind === 'road') stroke(c, r.pts, to, Math.max(5 * u, r.width * k * 0.6), S.road, 2 * u, 2);
  for (const r of laid) if (r.kind === 'road') stroke(c, r.pts, to, Math.max(1.6 * u, r.width * k * 0.6 - 4.4 * u), '#cbcac2', 2 * u, 2);
  for (const r of laid) if (r.kind === 'dirt') stroke(c, r.pts, to, 2.2 * u, S.road, 3 * u, 4);

  for (const t of grown.trees) {
    const [x, y] = to(t.x, t.y), r = Math.max(2.6 * u, t.r * k * 0.6);
    c.strokeStyle = 'rgba(62,66,52,0.75)'; c.lineWidth = u;
    c.beginPath(); c.arc(x, y, r, 0, 7); c.stroke();
    c.fillStyle = 'rgba(62,66,52,0.75)'; c.fillRect(x - u, y - u, 2 * u, 2 * u);
  }
  c.fillStyle = S.line;
  for (const v of grown.cover) {
    const [x, y] = to(v.x, v.y);
    c.save(); c.translate(x, y); c.rotate(-v.angle); c.fillRect((-v.w * k) / 2, -1.5 * u, v.w * k, 3 * u); c.restore();
  }
  marked();
  walls(c, grown.walls, to, u, SURVEY_WALLS);
  c.lineJoin = 'miter';
  for (const b of grown.buildings) {
    const [x, y] = to(b.x, b.y), w = b.w * k, d = b.d * k;
    c.save(); c.translate(x, y); c.rotate(-b.angle);
    c.strokeStyle = S.line; c.lineWidth = 2 * u;
    if (b.look === 'ruin') { c.setLineDash([6 * u, 4 * u]); c.fillStyle = 'rgba(110,106,98,0.3)'; } else c.fillStyle = b.look === 'shed' ? '#8d8a81' : '#726e66';
    c.fillRect(-w / 2, -d / 2, w, d); c.strokeRect(-w / 2, -d / 2, w, d);
    c.setLineDash([]);
    if (b.look === 'compound') { c.lineWidth = u; c.strokeRect(-w / 2 - 5 * u, -d / 2 - 5 * u, w + 10 * u, d + 10 * u); }
    c.restore();
  }
  for (const t of grown.rounds) {
    const [x, y] = to(t.x, t.y), r = t.r * k;
    c.fillStyle = '#8d8a81'; c.strokeStyle = S.line; c.lineWidth = 1.8 * u;
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.stroke();
    c.beginPath(); c.arc(x, y, r * 0.35, 0, 7); c.stroke();
  }
  c.drawImage(wear(s, 'rgba(90,86,70,0.3)'), 0, 0);

  if (l.show.points) {
    const halo = 'rgba(225,224,216,0.92)';
    const lambda = (x: number, y: number, r: number, id: number) => {
      c.fillStyle = 'rgba(225,224,216,0.85)'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
      ringed(c, x, y, r, 3 * u, S.red, id);
      marker(c, 'λ', x, y - 2 * u, r * 1.3, S.red, 'rgba(0,0,0,0)', 0);
    };
    for (const { p, name } of named(l)) {
      const [x, y] = to(p.x, p.y);
      ringed(c, x, y, ZONE * k, 1.6 * u, 'rgba(163,36,28,0.45)', p.id, p.auto ? [8 * u, 9 * u] : []);
      lambda(x, y, 19 * u, p.id);
      marker(c, name.toUpperCase(), x, y - 36 * u, 21 * u, S.red, halo, -0.07);
    }
    let team = 0;
    for (const p of l.points) {
      if (p.kind !== 'spawn') continue;
      const [x, y] = to(p.x, p.y), letter = 'AB'[team++ % 2];
      lambda(x, y, 28 * u, p.id);
      marker(c, `BASE ${letter}`, x, y - 50 * u, 30 * u, S.red, halo, -0.08);
    }
  }
  if (small) return;
  // The ruled border, and the key with its scale in a fixed corner: it must stay put while the sheet is edited.
  c.lineJoin = 'miter';
  c.strokeStyle = 'rgba(52,51,47,0.85)'; c.lineWidth = 2 * u; c.strokeRect(10 * u, 10 * u, s - 20 * u, s - 20 * u);
  const w = 196 * u, tall = 132 * u, edge = 22 * u;
  const x = edge, y = edge;
  c.fillStyle = 'rgba(228,228,218,0.94)'; c.fillRect(x, y, w, tall);
  c.lineWidth = 1.4 * u; c.strokeRect(x, y, w, tall);
  const row = (i: number) => y + (16 + i * 18) * u;
  const key: [string, () => void][] = [
    ['ROAD', () => { c.fillStyle = S.road; c.fillRect(x + 10 * u, row(0) - 3 * u, 40 * u, 6 * u); }],
    ['TRACK', () => { c.fillStyle = S.road; c.fillRect(x + 10 * u, row(1) - u, 40 * u, 2 * u); }],
    ['WALL', () => { c.fillStyle = SURVEY_WALLS.ink; c.fillRect(x + 10 * u, row(2) - 4 * u, 40 * u, 8 * u); }],
    ['FENCE', () => { c.fillStyle = SURVEY_WALLS.ink; c.fillRect(x + 10 * u, row(3) - u, 40 * u, 2 * u); for (let i = 0; i < 4; i++) c.fillRect(x + (10 + i * 12) * u, row(3) - 3.5 * u, 4 * u, 7 * u); }],
    ['BUILDING', () => { c.fillStyle = '#726e66'; c.fillRect(x + 20 * u, row(4) - 6 * u, 20 * u, 12 * u); }],
  ];
  c.textAlign = 'left'; c.textBaseline = 'middle'; c.font = `${13 * u}px ${PRINT}`;
  key.forEach(([label, sign], i) => { sign(); c.fillStyle = S.line; c.fillText(label, x + 62 * u, row(i)); });
  // (Pick a scale step whose two alternating bars and label fit inside the key.)
  const maxBar = (w - 64 * u) / 2;
  const steps = [128, 256, 512, 1024, 2048, 4096];
  let units = steps[0];
  for (const step of steps) if (step * k <= maxBar) units = step;
  const bar = units * k;
  for (let i = 0; i < 2; i++) { c.fillStyle = i % 2 ? S.paper : S.line; c.fillRect(x + 10 * u + i * bar, row(5) + 2 * u, bar, 6 * u); }
  c.strokeRect(x + 10 * u, row(5) + 2 * u, bar * 2, 6 * u);
  c.fillStyle = S.line; c.fillText(String(units * 2), x + 16 * u + bar * 2, row(5) + 5 * u);
};
