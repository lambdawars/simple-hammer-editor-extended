/**
 * Out of bounds ground on the sheet, in the manner of each look: a dark hatched tone in the rebels' maps with what lies
 * there drawn small on it (trees for woods, contour rings for hills, ticks down the slope for cliffs) and the limit of
 * the playable ground drawn as a broken line along its rim.
 */
import { CELL, areaAt, hash, type Area, type Layout, type XY } from './model.ts';
import { clipTo, stroke, type Ctx, type To } from './pen.ts';
import type { Grown, Patch } from './fill.ts';

export type Manner = 'poster' | 'survey';

const TONE: Record<Manner, { fill: string; hatch: string; ink: string; limit: string; paper: string }> = {
  poster: { fill: 'rgba(120,60,30,0.1)', hatch: 'rgba(60,32,18,0.55)', ink: '#33241a', limit: '#a8261a', paper: '#e9dcab' },
  survey: { fill: 'rgba(110,108,98,0.5)', hatch: 'rgba(60,58,50,0.5)', ink: '#34332f', limit: '#a3241c', paper: '#c9c8bf' },
};

const beyondOf = (a: Area) => a.beyond ?? 'woods';

/** A small tree, as the look draws one. */
function tree(c: Ctx, m: Manner, x: number, y: number, r: number, pine: boolean, u: number): void {
  const t = TONE[m];
  if (m === 'survey') {
    c.strokeStyle = t.ink; c.lineWidth = u;
    c.beginPath(); c.arc(x, y, r, 0, 7); c.stroke();
    c.fillStyle = t.ink; c.fillRect(x - 0.7 * u, y - 0.7 * u, 1.4 * u, 1.4 * u);
    return;
  }
  c.fillStyle = 'rgba(74,52,28,0.85)';
  c.strokeStyle = t.ink; c.lineWidth = u;
  c.beginPath();
  if (pine) { c.moveTo(x, y - r * 1.4); c.lineTo(x + r * 0.8, y + r * 0.6); c.lineTo(x - r * 0.8, y + r * 0.6); c.closePath(); }
  else c.arc(x, y, r * 0.8, 0, 7);
  c.fill();
}

/** Draws every out of bounds area. The caller has drawn the paper and the ground washes already. */
export function drawBeyond(c: Ctx, l: Layout, grown: Grown, m: Manner, to: To, k: number, u: number): void {
  const t = TONE[m], s = c.canvas.width;
  for (const patch of grown.patches) {
    if (patch.area.fill !== 'outside') continue;
    const kind = beyondOf(patch.area);
    c.save();
    clipTo(c, patch.rings, to);
    c.fillStyle = t.fill; c.fillRect(0, 0, s, s);
    // Hatching, close and a little uneven, as a hand shades what must be kept off.
    c.strokeStyle = t.hatch; c.lineWidth = (m === 'poster' ? 2 : 1.1) * u; c.lineCap = 'butt';
    c.beginPath();
    const step = (m === 'poster' ? 11 : 9) * u;
    for (let p = 8 * u; p < s * 2; p += step) { c.moveTo(p, 0); c.lineTo(p - s, s); }
    c.stroke();
    if (kind === 'hills') contourRings(c, patch, to, m, u);
    else if (kind === 'woods') treeField(c, l, patch.area, to, k, m, u);
    c.restore();
    if (kind === 'cliffs') ticks(c, l, patch, to, k, m, u);
    if (m === 'survey') continue; // (the survey sheet shows the edge by its hatching alone)
    for (const ring of patch.rings) {
      // The limit of the playable ground: a heavy broken line, with a pale margin so that it reads over anything.
      stroke(c, ring, to, 5 * u, 'rgba(233,222,185,0.7)', 0, 0, true);
      stroke(c, ring, to, 2.4 * u, t.limit, 2.2 * u, 5, true, [12 * u, 7 * u]);
    }
  }
}

/** Hill shading: bands that darken towards the rim, like the steps of a hillside seen from above. */
function contourRings(c: Ctx, patch: Patch, to: To, m: Manner, u: number): void {
  c.lineJoin = 'round';
  for (const off of [48, 36, 25, 15, 7]) {
    for (const ring of patch.rings) stroke(c, ring, to, off * 2 * u, m === 'survey' ? 'rgba(70,68,60,0.1)' : 'rgba(60,40,24,0.11)', 0, 0, true);
  }
  // A thin line at the first step in, as a contour is drawn.
}

/** Trees on a ragged lattice, thinner in the clearings the noise leaves. */
function treeField(c: Ctx, l: Layout, a: Area, to: To, k: number, m: Manner, u: number): void {
  const step = CELL * 1.3, h = l.size / 2;
  for (let y = -h; y < h; y += step) {
    for (let x = -h; x < h; x += step) {
      const px = x + (hash(a.seed, Math.round(x), Math.round(y), 1) - 0.5) * step * 0.9, py = y + (hash(a.seed, Math.round(x), Math.round(y), 2) - 0.5) * step * 0.9;
      if (areaAt(l, px, py).id !== a.id || hash(a.seed, Math.round(x), Math.round(y), 3) > 0.8) continue;
      const [cx, cy] = to(px, py), r = Math.max(2.5 * u, (60 + hash(a.seed, Math.round(x), Math.round(y), 4) * 40) * k);
      tree(c, m, cx, cy, r, hash(a.seed, Math.round(x), Math.round(y), 5) < 0.55, u);
    }
  }
}

/** Short strokes down the slope from the rim, in hachure. */
function ticks(c: Ctx, l: Layout, patch: Patch, to: To, k: number, m: Manner, u: number): void {
  const t = TONE[m];
  c.save();
  clipTo(c, patch.rings, to);
  c.strokeStyle = t.ink; c.lineWidth = 1.2 * u; c.lineCap = 'round';
  c.beginPath();
  for (const ring of patch.rings) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length], len = Math.hypot(bx - ax, by - ay) || 1;
      // The way into the area: whichever side of the rim lies in it.
      const nx = -(by - ay) / len, ny = (bx - ax) / len, mx = (ax + bx) / 2, my = (ay + by) / 2;
      const into = areaAt(l, mx + nx * CELL, my + ny * CELL).id === patch.area.id ? 1 : -1;
      const count = Math.max(1, Math.round((len * k) / (7 * u)));
      for (let j = 0; j < count; j++) {
        const f = (j + 0.5) / count, x = ax + (bx - ax) * f, y = ay + (by - ay) * f;
        const long = (0.4 + hash(Math.round(x), Math.round(y), 9) * 0.7) * CELL * (j % 2 ? 0.5 : 1);
        const [p, q] = [to(x, y), to(x + nx * into * long, y + ny * into * long)];
        c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]);
      }
    }
  }
  c.stroke();
  c.restore();
}

export type { XY };
