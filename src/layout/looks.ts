/**
 * The sheet in the manner of the maps the rebels pin up: a painted poster (hatched ground you cannot cross, black
 * pictures of what stands there, red marker) and a grey survey sheet (contour lines, thin roads, red lambdas).
 */
import { handWidth, handWrite } from './handwriting.ts';
import { CELL, CLEAR, ZONE, areaAt, hash, type Fill, type Layout, type Point, type XY } from './model.ts';
import { outline, type Building, type Grown, type Mark } from './fill.ts';
import { drawBeyond } from './beyond.ts';
import { RUIN_WALLS, planHouse } from './interiors.ts';
import { makeRelief } from './relief.ts';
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

/**
 * Text as a hand writes it with a marker: every letter a little off the line, turned, and a little too big or small, the stroke
 * gone over twice. The same text always shakes the same way, so that nothing crawls while it is drawn.
 */
export function handText(c: Ctx, text: string, x: number, y: number, size: number, colour: string, halo: string, align: CanvasTextAlign = 'center', tilt = 0, bold = true): void {
  if (handWrite(c, text, x, y, size, colour, halo, align, tilt)) return;
  c.save();
  c.font = `${bold ? 'bold ' : ''}${size}px ${HAND}`;
  c.textBaseline = 'middle'; c.textAlign = 'left'; c.lineJoin = 'round';
  const chars = [...text], adv = chars.map((ch) => c.measureText(ch).width);
  const total = adv.reduce((p, q) => p + q, 0) * 0.97;
  let seed = 0;
  for (const ch of chars) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  c.translate(x, y); c.rotate(tilt);
  let px = align === 'center' ? -total / 2 : align === 'right' ? -total : 0;
  chars.forEach((ch, i) => {
    const j = (n: number) => hash(i + 1, seed, n) - 0.5, w = adv[i] * 0.97;
    c.save();
    c.translate(px + w / 2 + j(4) * size * 0.06, j(2) * size * 0.14);
    c.rotate(j(1) * 0.2);
    c.scale(1 + j(3) * 0.2, 1 + j(5) * 0.18);
    if (halo) { c.lineWidth = Math.max(3, size * 0.22); c.strokeStyle = halo; c.strokeText(ch, -w / 2, 0); }
    c.fillStyle = colour; c.fillText(ch, -w / 2, 0);
    c.globalAlpha = 0.55; c.fillText(ch, -w / 2 + size * 0.025, size * 0.012);
    c.restore();
    px += w * (1 + j(6) * 0.12);
  });
  c.restore();
}

/** A letter or two of red marker, or a name, with the paper showing round it so that it reads over anything. */
function marker(c: Ctx, text: string, x: number, y: number, size: number, colour: string, halo: string, tilt = -0.05): void {
  // (A name near the edge is moved in, not cut off.)
  c.save();
  c.font = `bold ${size}px ${HAND}`;
  const half = (handWidth(text, size, colour) ?? c.measureText(text).width) / 2 + size * 0.6;
  c.restore();
  handText(c, text, Math.max(half, Math.min(c.canvas.width - half, x)), Math.max(size, Math.min(c.canvas.height - size, y)), size, colour, halo, 'center', tilt);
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
  none: 'Outpost', houses: 'Hamlet', blocks: 'Compound', sheds: 'Works', ruins: 'Ruins', woods: 'Woods', fields: 'Farm', square: 'Square', water: 'Dock', open: 'Post', outside: 'Outpost',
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
    rings = outline(l, (k) => l.cells[k] !== 0 && fill.get(l.cells[k]) !== 'woods' && fill.get(l.cells[k]) !== 'outside');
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

/** A building as its plan, in the poster's black ink on pale ground. */
function silhouette(c: Ctx, l: Layout, b: Building, to: To, k: number, u: number): void {
  const [x, y] = to(b.x, b.y);
  c.save(); c.translate(x, y); c.rotate(-b.angle);
  floorPlan(c, l, b, k, u, P.ink, b.look === 'ruin' ? 'rgba(51,36,26,0.14)' : 'rgba(237,226,180,0.92)');
  const w = b.w * k, d = b.d * k;
  if (b.look === 'compound') { c.strokeStyle = P.ink; c.lineWidth = 2 * u; c.strokeRect(-w / 2 - 5 * u, -d / 2 - 5 * u, w + 10 * u, d + 10 * u); }
  c.restore();
}

/**
 * A building as a plan seen from above: its walls drawn as lines of the workshop's plan (outer walls and inner ones) with
 * the doorways simply left open, over a light floor. Seen in the building's own frame: the caller has moved and turned
 * the canvas to its middle. A ruin is its two stretches of wall; what lies between them is the way in.
 */
/** Walls, fences and low walls on the survey sheet, in pencil: tall walls solid and dark, low walls in dashes, fences as a thin line with crosses. */
function penFree(c: Ctx, list: Grown['walls'], to: To, u: number): void {
  const runs: { kind: Grown['walls'][number]['kind']; pts: [number, number][] }[] = [];
  for (const w of list) {
    const a = to(...w.a), b = to(...w.b), last = runs[runs.length - 1], end = last?.pts[last.pts.length - 1];
    if (last && last.kind === w.kind && Math.hypot(end[0] - a[0], end[1] - a[1]) < 0.5) last.pts.push(b);
    else runs.push({ kind: w.kind, pts: [a, b] });
  }
  const path = (pts: [number, number][]) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); };
  const tall: [number, number][][] = [];
  for (const { kind, pts } of runs) {
    if (kind === 'wall') {
      // One path with round joins, so that a bend or a meeting of two walls is one clean shape.
      tall.push(pts);
    } else if (kind === 'fence') {
      c.save(); c.lineCap = 'round'; c.strokeStyle = 'rgba(38,37,33,0.85)'; c.lineWidth = 1.3 * u;
      path(pts); c.stroke();
      c.lineWidth = 1.1 * u; c.beginPath();
      let due = 0;
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i], len = Math.hypot(bx - ax, by - ay);
        for (; due <= len; due += 13 * u) { const x = ax + ((bx - ax) * due) / (len || 1), y = ay + ((by - ay) * due) / (len || 1); c.moveTo(x - 3.2 * u, y - 3.2 * u); c.lineTo(x + 3.2 * u, y + 3.2 * u); c.moveTo(x + 3.2 * u, y - 3.2 * u); c.lineTo(x - 3.2 * u, y + 3.2 * u); }
        due -= len;
      }
      c.stroke(); c.restore();
    } else {
      // A low wall is one unbroken strip (so that bends and meetings join), marked across with short ticks.
      c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
      c.strokeStyle = 'rgba(38,37,33,0.8)'; c.lineWidth = 7.4 * u; path(pts); c.stroke();
      c.strokeStyle = '#b0ada2'; c.lineWidth = 4.8 * u; path(pts); c.stroke();
      c.strokeStyle = 'rgba(38,37,33,0.7)'; c.lineWidth = 0.9 * u; c.lineCap = 'butt'; c.beginPath();
      let due = 5 * u;
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i], len = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / len, ny = (bx - ax) / len;
        for (; due < len - 1.5 * u; due += 9 * u) { const x = ax + ((bx - ax) * due) / len, y = ay + ((by - ay) * due) / len; c.moveTo(x - nx * 3 * u, y - ny * 3 * u); c.lineTo(x + nx * 3 * u, y + ny * 3 * u); }
        due -= len;
      }
      c.stroke();
      c.restore();
    }
  }
  if (tall.length) {
    c.save(); c.lineJoin = 'round'; c.lineCap = 'square';
    for (const [width, col] of [[10.4 * u, '#2a2925'], [7.6 * u, '#4d4a44']] as [number, string][]) {
      c.strokeStyle = col; c.lineWidth = width;
      for (const pts of tall) { path(pts); c.stroke(); }
    }
    c.restore();
  }
}

/** One stretch of wall for the hand-drawn plan: from (x0,y0) to (x1,y1), t thick. */
type Seg = [number, number, number, number, number, number?];

/**
 * Walls as an architect's pencil draws them: each is two thin wobbly lines with the thickness of the wall between them,
 * lightly shaded, the lines gone over twice. Walls that meet merge into one outline, and a wall that ends at a doorway is closed off.
 */
function penWalls(c: Ctx, segs: Seg[], u: number, ink: string, core: string): void {
  if (!segs.length) return;
  const route = (g: Seg, grow: number, wob: number, salt: number, cut0 = 0, cut1 = 0): [number, number][] => {
    const [x0, y0, x1, y1] = g, len = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / len, uy = (y1 - y0) / len;
    const n = Math.max(1, Math.round(len / (16 * u))), out: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const along = (i / n) * (len + 2 * grow + cut0 + cut1) - grow - cut0, off = (hash(Math.round(x0 + y1), Math.round(y0 + x1), i * 7 + salt) - 0.5) * 2 * wob;
      out.push([x0 + ux * along - uy * off, y0 + uy * along + ux * off]);
    }
    return out;
  };
  const draw = (g: Seg, width: number, grow: number, wob: number, salt: number, cut0 = 0, cut1 = 0) => {
    const p = route(g, grow, wob, salt, cut0, cut1);
    c.lineWidth = width; c.beginPath(); p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
  };
  c.save();
  c.lineCap = 'butt'; c.lineJoin = 'round';
  c.strokeStyle = ink;
  c.globalAlpha = 0.5;
  for (const g of segs) draw(g, g[4] + 2.6 * u, 1.3 * u, 0.5 * u, 1);
  c.globalAlpha = 0.85;
  for (const g of segs) draw(g, g[4] + 1.5 * u, 0.6 * u, 0.35 * u, 2);
  c.globalAlpha = 1;
  c.strokeStyle = core;
  // (The fill stops a little short of a corner it runs into, so that it leaves the other wall's outline whole.)
  for (const g of segs) draw(g, g[4] - 1.2 * u, 0, 0, 3, (g[5] ?? 0) & 1 ? -0.7 * u : 0, (g[5] ?? 0) & 2 ? -0.7 * u : 0);
  // Faint hatching across the thicker walls.
  c.strokeStyle = ink; c.globalAlpha = 0.3; c.lineWidth = 0.7 * u;
  for (const g of segs) {
    if (g[4] < 6.5 * u) continue;
    const [x0, y0, x1, y1, t] = g, len = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / len, uy = (y1 - y0) / len, h = t / 2 - 1.2 * u;
    c.beginPath();
    for (let q = 3 * u; q < len - 2 * u; q += 4.5 * u) {
      const bx = x0 + ux * q, by = y0 + uy * q;
      c.moveTo(bx - uy * h - ux * h, by + ux * h - uy * h); c.lineTo(bx + uy * h + ux * h, by - ux * h + uy * h);
    }
    c.stroke();
  }
  c.restore();
}

function floorPlan(c: Ctx, l: Layout, b: Building, k: number, u: number, ink: string, floor: string, hand = false): void {
  const w = b.w * k, d = b.d * k, t = Math.max(4.6 * u, 26 * k);
  c.save();
  c.lineJoin = 'miter'; c.lineCap = 'butt'; c.strokeStyle = ink;
  c.fillStyle = floor; c.fillRect(-w / 2, -d / 2, w, d);
  const inside = areaAt(l, b.x, b.y).inside ?? 'mixed';
  if (b.look === 'ruin') {
    const rw = Math.round(b.w / 16) * 16 * k, rd = Math.round(b.d / 16) * 16 * k;
    c.lineWidth = t;
    if (hand) {
      const segs: Seg[] = [];
      for (const run of RUIN_WALLS) {
        for (let i = 1; i < run.length; i++) {
          const ax = run[i - 1][0] * rw, ay = -run[i - 1][1] * rd, bx = run[i][0] * rw, by = -run[i][1] * rd, len = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / len, uy = (by - ay) / len, e = t / 2;
          // Each stretch runs on by half its thickness, so that where two meet the outside edges join in a clean corner.
          segs.push([ax - ux * e, ay - uy * e, bx + ux * e, by + uy * e, t, 3]);
        }
      }
      penWalls(c, segs, u, ink, '#c6c3b8');
    } else for (const run of RUIN_WALLS) { c.beginPath(); run.forEach(([su, sv], i) => (i ? c.lineTo(su * rw, -sv * rd) : c.moveTo(su * rw, -sv * rd))); c.stroke(); }
  } else if (inside === 'detailed') {
    if (hand) {
      const x0 = -w / 2 + t / 2, x1 = w / 2 - t / 2, y0 = -d / 2 + t / 2, y1 = d / 2 - t / 2, e = t / 2;
      penWalls(c, [[x0 - e, y0, x1 + e, y0, t], [x0 - e, y1, x1 + e, y1, t], [x0, y0, x0, y1, t], [x1, y0, x1, y1, t]], u, ink, '#c6c3b8');
    } else { c.lineWidth = t; c.strokeRect(-w / 2 + t / 2, -d / 2 + t / 2, w - t, d - t); }
  } else {
    // (Plan coordinates run up the page; the canvas runs down it.)
    const segs: Seg[] = [];
    for (const wall of planHouse(b, inside).walls) {
      const dx = wall.b[0] - wall.a[0], dy = wall.b[1] - wall.a[1], len = Math.hypot(dx, dy) || 1;
      const at = (q: number): [number, number] => [(wall.a[0] + (dx / len) * q) * k, -(wall.a[1] + (dy / len) * q) * k];
      c.lineWidth = wall.outer ? t : t * 0.7;
      let from = 0;
      const half = c.lineWidth / 2 / k;
      const stroke = (p: number, q: number) => {
        if (q - p < 1) return;
        // A wall that ends at a corner runs on by half its thickness, so that the outside edges meet cleanly.
        const [x0, y0] = at(p === 0 ? -half : p), [x1, y1] = at(q === len ? len + half : q);
        if (hand) segs.push([x0, y0, x1, y1, c.lineWidth, (p === 0 ? 1 : 0) | (q === len ? 2 : 0)]);
        else { c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); }
      };
      for (const o of [...wall.openings].filter((o) => o.z0 === 0).sort((p, q) => p.from - q.from)) { stroke(from, o.from); from = o.to; }
      stroke(from, len);
    }
    if (hand) penWalls(c, segs, u, ink, '#c6c3b8');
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
  c.drawImage(contours(l, grown, s, 'rgba(110,56,24,0.5)'), 0, 0);
  drawBeyond(c, l, grown, 'poster', to, k, u);
  borders(l, grown, (run, patch) => { if (patch.area.fill !== 'water' && patch.area.fill !== 'woods' && patch.area.fill !== 'outside') stroke(c, run, to, 1.3 * u, 'rgba(74,42,22,0.4)', 0, 0, false, [3 * u, 7 * u]); });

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
  for (const b of grown.buildings) silhouette(c, l, b, to, k, u);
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

const S = { paper: '#dddcd5', water: '#989896', line: '#34332f', contour: 'rgba(78,76,70,0.34)', road: '#4c4a45', red: '#a3241c' };

/** Smooth noise, 0 to 1. */

/** The lie of the land as contour lines, from the real heights (see relief.ts). Once for each filling and ink. */
const hills = new WeakMap<Grown, Map<string, HTMLCanvasElement>>();
function contours(l: Layout, grown: Grown, s: number, ink: string): HTMLCanvasElement {
  const key = `${s}${ink}`, cache = hills.get(grown) ?? hills.set(grown, new Map()).get(grown)!;
  let out = cache.get(key);
  if (out) return out;
  const relief = makeRelief(l, grown);
  const G = 160, height = new Float32Array((G + 1) * (G + 1));
  let top = 0;
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
    const v = relief.at((i / G - 0.5) * l.size, (j / G - 0.5) * l.size);
    height[j * (G + 1) + i] = v;
    top = Math.max(top, v);
  }
  out = document.createElement('canvas');
  out.width = out.height = s;
  const c = out.getContext('2d')!, step = s / G, u = s / 1024;
  c.strokeStyle = ink; c.lineCap = 'round';
  // A line every 64 units of height, every fifth one heavier.
  for (let level = 1; level * 64 < top; level++) {
    const h = level * 64;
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
  cache.set(key, out);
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
  c.drawImage(contours(l, grown, s, S.contour), 0, 0);
  // Water, with lines of depth that follow the shore.
  for (const patch of grown.patches) {
    if (patch.area.fill !== 'water') continue;
    c.save();
    clipTo(c, patch.rings, to);
    c.fillStyle = S.water; c.fillRect(0, 0, s, s);
    c.lineJoin = 'round';
    for (const off of [46, 30, 17, 7]) {
      for (const ring of patch.rings) { stroke(c, ring, to, off * 2 * u, 'rgba(70,70,68,0.12)', 0, 0, true); stroke(c, ring, to, (off * 2 - 2.4) * u, S.water, 0, 0, true); }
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
  drawBeyond(c, l, grown, 'survey', to, k, u);
  c.lineCap = c.lineJoin = 'round';
  borders(l, grown, (run, patch) => {
    if (patch.area.fill === 'water' || patch.area.fill === 'outside') return;
    // (Where an area runs along the edge of the sheet there is no border to draw: the sheet's own frame is there.)
    const lim = l.size / 2 - 3 * CELL, parts: XY[][] = [[]];
    for (const p of run) { if (Math.abs(p[0]) > lim || Math.abs(p[1]) > lim) parts.push([]); else parts[parts.length - 1].push(p); }
    for (const part of parts) if (part.length >= 3) stroke(c, part, to, 1.3 * u, 'rgba(70,68,60,0.55)', 2 * u, 3, false, patch.area.fill === 'woods' ? [2 * u, 5 * u] : [9 * u, 4 * u, 2 * u, 4 * u]);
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
  penFree(c, grown.walls, to, u);
  c.lineJoin = 'miter';
  for (const b of grown.buildings) {
    const [x, y] = to(b.x, b.y);
    c.save(); c.translate(x, y); c.rotate(-b.angle);
    floorPlan(c, l, b, k, u, S.line, b.look === 'ruin' ? 'rgba(110,106,98,0.2)' : 'rgba(236,235,229,0.95)', true);
    c.restore();
  }
  for (const t of grown.rounds) {
    const [x, y] = to(t.x, t.y), r = t.r * k;
    c.fillStyle = '#8d8a81'; c.strokeStyle = S.line; c.lineWidth = 1.8 * u;
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.stroke();
    c.beginPath(); c.arc(x, y, r * 0.35, 0, 7); c.stroke();
  }
  c.drawImage(wear(s, 'rgba(90,86,70,0)'), 0, 0);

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
  // A frame of two ruled lines, a heavy one close to the edge of the sheet and a fine one inside it.
  // The old two-line frame, moved out to the edge of the print.
  c.strokeStyle = 'rgba(52,51,47,0.62)'; c.lineWidth = 1.9 * u; c.strokeRect(2.5 * u, 2.5 * u, s - 5 * u, s - 5 * u);
  c.strokeStyle = 'rgba(52,51,47,0.45)'; c.lineWidth = 0.9 * u; c.strokeRect(8 * u, 8 * u, s - 16 * u, s - 16 * u);
  c.strokeStyle = 'rgba(52,51,47,0.45)'; c.lineWidth = 0.9 * u; c.strokeRect(11.5 * u, 11.5 * u, s - 23 * u, s - 23 * u);
  const w = 196 * u, tall = 150 * u, edge = 22 * u;
  const x = s - edge - w, y = edge;
  c.fillStyle = 'rgba(228,228,218,0.94)'; c.fillRect(x, y, w, tall);
  c.lineWidth = 1.4 * u; c.strokeRect(x, y, w, tall);
  const row = (i: number) => y + (16 + i * 18) * u;
  const key: [string, () => void][] = [
    ['ROAD', () => { c.fillStyle = S.road; c.fillRect(x + 10 * u, row(0) - 3 * u, 40 * u, 6 * u); }],
    ['TRACK', () => { c.fillStyle = S.road; c.fillRect(x + 10 * u, row(1) - u, 40 * u, 2 * u); }],
    ['WALL', () => { c.fillStyle = '#4d4a44'; c.fillRect(x + 10 * u, row(2) - 4 * u, 40 * u, 8 * u); c.strokeStyle = '#2a2925'; c.lineWidth = u; c.strokeRect(x + 10 * u, row(2) - 4 * u, 40 * u, 8 * u); }],
    ['LOW WALL', () => { c.save(); c.setLineDash([9 * u, 2.5 * u]); c.strokeStyle = 'rgba(38,37,33,0.8)'; c.lineWidth = 7.4 * u; c.beginPath(); c.moveTo(x + 10 * u, row(3)); c.lineTo(x + 50 * u, row(3)); c.stroke(); c.strokeStyle = '#b0ada2'; c.lineWidth = 4.8 * u; c.stroke(); c.restore(); }],
    ['FENCE', () => { c.strokeStyle = 'rgba(38,37,33,0.85)'; c.lineWidth = 1.2 * u; c.beginPath(); c.moveTo(x + 10 * u, row(4)); c.lineTo(x + 50 * u, row(4)); for (let i = 0; i < 4; i++) { const px = x + (16 + i * 12) * u; c.moveTo(px - 3 * u, row(4) - 3 * u); c.lineTo(px + 3 * u, row(4) + 3 * u); c.moveTo(px + 3 * u, row(4) - 3 * u); c.lineTo(px - 3 * u, row(4) + 3 * u); } c.stroke(); }],
    ['BUILDING', () => { c.fillStyle = '#eceae2'; c.strokeStyle = '#2a2925'; c.lineWidth = 1.3 * u; c.fillRect(x + 20 * u, row(5) - 6 * u, 20 * u, 12 * u); c.strokeRect(x + 20 * u, row(5) - 6 * u, 20 * u, 12 * u); c.strokeRect(x + 22 * u, row(5) - 4 * u, 16 * u, 8 * u); }],
  ];
  c.textAlign = 'left'; c.textBaseline = 'middle'; c.font = `${13 * u}px ${PRINT}`;
  key.forEach(([label, sign], i) => { sign(); c.fillStyle = S.line; c.fillText(label, x + 62 * u, row(i)); });
  // (Pick a scale step whose two alternating bars and label fit inside the key.)
  const maxBar = (w - 64 * u) / 2;
  const steps = [128, 256, 512, 1024, 2048, 4096];
  let units = steps[0];
  for (const step of steps) if (step * k <= maxBar) units = step;
  const bar = units * k;
  for (let i = 0; i < 2; i++) { c.fillStyle = i % 2 ? S.paper : S.line; c.fillRect(x + 10 * u + i * bar, row(6) + 2 * u, bar, 6 * u); }
  c.strokeRect(x + 10 * u, row(6) + 2 * u, bar * 2, 6 * u);
  c.fillStyle = S.line; c.fillText(String(units * 2), x + 16 * u + bar * 2, row(6) + 5 * u);
};
