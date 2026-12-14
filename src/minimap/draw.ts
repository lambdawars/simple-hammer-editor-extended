/** The plain minimap style (tactical), and the bounds and capture zones that styles share. Dressed styles: looks.ts. */
import { toPixel, type Frame } from './frame.ts';
import type { MapShapes, Surface } from './mapShapes.ts';

export type Style = 'tactical' | 'photo' | 'combine' | 'lab' | 'resistance' | 'hologram' | 'recon';
export interface DrawOptions { zones: boolean; outside: 'fade' | 'line' | 'none' }

type RGB = [number, number, number];
const TACTICAL: Record<Surface, RGB> = { ground: [112, 108, 96], road: [74, 76, 80], paved: [138, 134, 124], grass: [98, 112, 74], dirt: [132, 112, 84], water: [58, 92, 112] };
const BACK = '#0f1112';

const rgb = ([r, g, b]: RGB, k = 1, a = 1) => `rgba(${Math.round(Math.min(255, r * k))},${Math.round(Math.min(255, g * k))},${Math.round(Math.min(255, b * k))},${a})`;

type Ctx = CanvasRenderingContext2D;

function path(c: Ctx, pts: (readonly number[])[], to: (x: number, y: number) => [number, number], dx = 0, dy = 0): void {
  c.beginPath();
  pts.forEach((p, i) => { const [x, y] = to(p[0], p[1]); if (i) c.lineTo(x + dx, y + dy); else c.moveTo(x + dx, y + dy); });
  c.closePath();
}

/** Darkens what lies outside the playable area (feathered), or draws its edge. */
export function drawBounds(c: Ctx, m: MapShapes, f: Frame, mode: DrawOptions['outside'], accent = 'rgba(232,214,170,0.55)'): void {
  if (mode === 'none') return;
  const to = toPixel(f), [x0, y0] = to(m.bounds.x0, m.bounds.y1), [x1, y1] = to(m.bounds.x1, m.bounds.y0);
  if (mode === 'fade') {
    c.save();
    c.beginPath();
    c.rect(0, 0, f.size, f.size);
    c.rect(x0, y0, x1 - x0, y1 - y0);
    c.clip('evenodd');
    c.fillStyle = 'rgba(9,11,12,0.66)';
    c.fillRect(0, 0, f.size, f.size);
    // A soft edge: the dark thickens away from the bounds.
    c.shadowColor = 'rgba(9,11,12,0.9)';
    c.shadowBlur = 28;
    c.lineWidth = 2;
    c.strokeStyle = 'rgba(9,11,12,0.9)';
    c.strokeRect(x0 - 2, y0 - 2, x1 - x0 + 4, y1 - y0 + 4);
    c.restore();
  }
  c.strokeStyle = accent;
  c.lineWidth = mode === 'line' ? 2 : 1.25;
  c.strokeRect(x0, y0, x1 - x0, y1 - y0);
}

export function drawZones(c: Ctx, m: MapShapes, f: Frame, hex = '#ff7a18'): void {
  const n = parseInt(hex.slice(1), 16), colour: RGB = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const to = toPixel(f);
  for (const z of m.zones) {
    path(c, z.pts, to);
    c.fillStyle = rgb(colour, 1, 0.16);
    c.fill();
    c.strokeStyle = rgb(colour, 1, 0.9);
    c.lineWidth = 2.5;
    c.stroke();
    const [x, y] = to(z.flag[0], z.flag[1]);
    c.beginPath();
    c.arc(x, y, 7, 0, Math.PI * 2);
    c.fillStyle = rgb(colour);
    c.fill();
    c.strokeStyle = 'rgba(10,10,10,0.8)';
    c.lineWidth = 2;
    c.stroke();
  }
}

export function drawTactical(c: Ctx, m: MapShapes, f: Frame, o: DrawOptions): void {
  const to = toPixel(f);
  c.fillStyle = BACK;
  c.fillRect(0, 0, f.size, f.size);
  const [x0, y0] = to(m.bounds.x0, m.bounds.y1), [x1, y1] = to(m.bounds.x1, m.bounds.y0);
  c.fillStyle = rgb(TACTICAL.ground, 0.8);
  c.fillRect(x0, y0, x1 - x0, y1 - y0);
  for (const face of m.faces) {
    // Higher ground a little lighter, slopes a little darker.
    const k = (1 + Math.max(-0.22, Math.min(0.3, (face.z - m.ground) / 900))) * (0.62 + 0.38 * Math.max(0, face.up));
    path(c, face.pts, to);
    c.fillStyle = rgb(TACTICAL[face.surface], k);
    c.fill();
    // (A hairline in the same colour closes the seams between triangles.)
    c.strokeStyle = c.fillStyle;
    c.lineWidth = 0.6;
    c.stroke();
  }
  // Shadows first, then what throws them: towards the south-east, longer the taller.
  c.fillStyle = 'rgba(12,12,14,0.34)';
  for (const b of m.blocks) {
    const len = Math.min(34, (b.top - b.base) / f.scale * 0.5);
    for (let s = len; s > 0; s -= Math.max(2, len / 4)) { path(c, b.pts, to, s, s); c.fillStyle = 'rgba(12,12,14,0.11)'; c.fill(); }
  }
  for (const b of m.blocks) {
    const h = b.top - b.base, k = 0.78 + Math.min(0.42, h / 1200);
    path(c, b.pts, to);
    c.fillStyle = rgb([168, 158, 142], k);
    c.fill();
    c.strokeStyle = 'rgba(30,28,26,0.7)';
    c.lineWidth = 1;
    c.stroke();
  }
  for (const t of m.things) {
    const [x, y] = to(t.x, t.y);
    if (t.kind === 'tree') {
      const r = Math.max(2.5, Math.min(16, t.w / 2 / f.scale * 0.7));
      c.beginPath(); c.arc(x + r * 0.4, y + r * 0.4, r, 0, Math.PI * 2); c.fillStyle = 'rgba(10,12,10,0.3)'; c.fill();
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = 'rgba(66,86,52,0.95)'; c.fill();
    } else {
      c.save();
      c.translate(x, y);
      c.rotate((-t.yaw * Math.PI) / 180);
      c.fillStyle = 'rgba(58,56,54,0.95)';
      c.fillRect(-t.w / 2 / f.scale, -t.d / 2 / f.scale, t.w / f.scale, t.d / f.scale);
      c.restore();
    }
  }
  drawBounds(c, m, f, o.outside);
  if (o.zones) drawZones(c, m, f);
}
