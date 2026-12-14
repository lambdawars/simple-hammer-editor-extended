/**
 * The dressed minimap styles, after the game's world: a Combine terminal, Kleiner's lab monitor, a resistance field map,
 * a hologram table and a Civil Protection scanner picture. All of it (frames, paper, scanlines) is drawn here.
 */
import { drawBounds, type DrawOptions } from './draw.ts';
import { toPixel, type Frame } from './frame.ts';
import { openWater, type MapShapes, type Zone } from './mapShapes.ts';

export interface LookOptions {
  zones: boolean;
  outside: DrawOptions['outside'];
  zoneColour: string;
  /** The style's surround: terminal frame, monitor case, tape and folds. */
  frame: boolean;
  title: boolean;
  titleText: string;
  numbers: boolean;
  /** Height lines of the terrain. */
  terrain: boolean;
  /** What to call capture points, by their number (none: the number). */
  names: Record<string, string>;
}

/** The chosen colour at an opacity, made lighter (`shift` above 0) or darker (below). */
export const zoneColour = (hex: string) => {
  const n = parseInt(hex.replace('#', ''), 16) || 0xff7a18;
  return (alpha: number, shift = 0): string => {
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(shift > 0 ? v + (255 - v) * shift : v * (1 + shift)));
    return `rgba(${r},${g},${b},${alpha})`;
  };
};

type C = CanvasRenderingContext2D;
type To = (x: number, y: number) => [number, number];

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function path(c: C, pts: (readonly number[])[], to: To, dx = 0, dy = 0, wobble = 0) {
  c.beginPath();
  pts.forEach((p, i) => {
    const [x, y] = to(p[0], p[1]);
    const wx = wobble ? (rnd() - 0.5) * wobble : 0, wy = wobble ? (rnd() - 0.5) * wobble : 0;
    if (i) c.lineTo(x + dx + wx, y + dy + wy); else c.moveTo(x + dx + wx, y + dy + wy);
  });
  c.closePath();
}

/** The number a capture point goes by: the digits of its control point's name, else the name. */
export const zoneKey = (name: string): string => { const d = name.replace(/\D/g, ''); return d ? d.padStart(2, '0') : name || '?'; };

/** One entry per capture point: its polygons and what to call it. */
export function sectors(m: MapShapes, names: Record<string, string> = {}) {
  const by = new Map<string, Zone[]>();
  for (const z of m.zones) (by.get(z.name) ?? by.set(z.name, []).get(z.name)!).push(z);
  return [...by.entries()].sort().map(([name, list]) => { const key = zoneKey(name); return { key, n: names[key]?.trim() || key, list, flag: list[0].flag }; });
}

function contours(c: C, m: MapShapes, to: To, step = 64) {
  c.beginPath();
  for (const f of m.faces) {
    if (f.pts.length !== 3 || f.surface === 'water') continue;
    const z = f.pts.map((p) => p[2] - m.ground);
    for (let h = Math.floor((Math.min(...z) - 32) / step) * step + 32 + step; h < Math.max(...z); h += step) {
      const cut: [number, number][] = [];
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3;
        if ((z[i] < h) !== (z[j] < h)) { const t = (h - z[i]) / (z[j] - z[i]); cut.push(to(f.pts[i][0] + (f.pts[j][0] - f.pts[i][0]) * t, f.pts[i][1] + (f.pts[j][1] - f.pts[i][1]) * t)); }
      }
      if (cut.length === 2) { c.moveTo(...cut[0]); c.lineTo(...cut[1]); }
    }
  }
  c.stroke();
}

function water(c: C, m: MapShapes, to: To, f: Frame, fill: string) {
  c.fillStyle = fill;
  for (const w of openWater(m)) { const [x, y] = to(w.x, w.y + w.size); c.fillRect(x, y, w.size / f.scale + 0.8, w.size / f.scale + 0.8); }
}

/** Relief: each terrain triangle lighter or darker by how it faces a north-west light and how high it is. */
function relief(c: C, m: MapShapes, to: To, shade: (k: number) => string) {
  for (const f of m.faces) {
    if (f.surface === 'water') continue;
    let light = 0;
    if (f.pts.length === 3) {
      const [a, b, d] = f.pts;
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      n = n.map((q) => (q / len) * (n[2] < 0 ? -1 : 1));
      light = (-n[0] + n[1]) * 0.8;
    }
    const k = Math.max(-1, Math.min(1, light + (f.z - m.ground) / 500));
    path(c, f.pts, to);
    c.fillStyle = c.strokeStyle = shade(k);
    c.lineWidth = 0.8;
    c.fill();
    c.stroke();
  }
}

function scanlines(c: C, s: number, gap: number, a: number) {
  c.fillStyle = `rgba(0,0,0,${a})`;
  for (let y = 0; y < s; y += gap) c.fillRect(0, y, s, Math.ceil(gap / 2));
}
function vignette(c: C, s: number, colour: string, from = 0.45) {
  const g = c.createRadialGradient(s / 2, s / 2, s * from, s / 2, s / 2, s * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, colour);
  c.fillStyle = g;
  c.fillRect(0, 0, s, s);
}
function grain(c: C, s: number, n: number, light: string, dark: string, size = 1.5) {
  for (let i = 0; i < n; i++) { c.fillStyle = i % 2 ? light : dark; c.fillRect(rnd() * s, rnd() * s, size, size); }
}
/** A rectangle with its corners cut off. */
function chamfer(c: C, x: number, y: number, w: number, h: number, k: number) {
  c.beginPath();
  c.moveTo(x + k, y); c.lineTo(x + w - k, y); c.lineTo(x + w, y + k); c.lineTo(x + w, y + h - k);
  c.lineTo(x + w - k, y + h); c.lineTo(x + k, y + h); c.lineTo(x, y + h - k); c.lineTo(x, y + k); c.closePath();
}

// ---------------------------------------------------------------------------------------------------------------

export function combine(c: C, m: MapShapes, f: Frame, o: LookOptions) {
  const Z = zoneColour(o.zoneColour), zoned = o.zones ? sectors(m, o.names) : [];
  const s = f.size, to = toPixel(f);
  c.fillStyle = '#06141f'; c.fillRect(0, 0, s, s);
  relief(c, m, to, (k) => `rgb(${11 + k * 6},${36 + k * 15},${54 + k * 20})`);
  water(c, m, to, f, '#020a12');
  c.strokeStyle = 'rgba(90,190,235,0.3)'; c.lineWidth = 1; if (o.terrain) contours(c, m, to);
  c.strokeStyle = 'rgba(120,200,255,0.09)';
  for (let p = 0; p <= s; p += 64) { c.beginPath(); c.moveTo(p, 0); c.lineTo(p, s); c.moveTo(0, p); c.lineTo(s, p); c.stroke(); }
  c.save(); c.shadowColor = 'rgba(120,215,255,0.9)'; c.shadowBlur = 8;
  for (const b of m.blocks) {
    path(c, b.pts, to);
    c.fillStyle = b.top - b.base > 120 ? 'rgba(176,232,255,0.9)' : 'rgba(96,170,215,0.75)';
    c.fill();
  }
  c.restore();
  c.font = 'bold 19px Consolas, monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const sec of zoned) {
    for (const z of sec.list) {
      path(c, z.pts, to);
      c.fillStyle = Z(0.2); c.fill();
      c.strokeStyle = Z(1); c.lineWidth = 2.5; c.stroke();
    }
    if (!o.numbers) continue;
    const [x, y] = to(...sec.flag), w = Math.max(48, c.measureText(sec.n).width + 18);
    chamfer(c, x - w / 2, y - 13, w, 26, 8);
    c.fillStyle = Z(1); c.fill();
    c.fillStyle = '#180a00'; c.fillText(sec.n, x, y + 1);
  }
  drawBounds(c, m, f, o.outside, 'rgba(95,196,242,0.5)');
  // The terminal's frame.
  if (o.frame) {
  c.fillStyle = '#02070c';
  c.beginPath(); c.rect(0, 0, s, s); chamfer2(c, 26, 54, s - 52, s - 96, 46); c.fill('evenodd');
  chamfer(c, 26, 54, s - 52, s - 96, 46); c.strokeStyle = '#5fc4f2'; c.lineWidth = 3; c.stroke();
  chamfer(c, 18, 46, s - 36, s - 80, 52); c.strokeStyle = 'rgba(95,196,242,0.35)'; c.lineWidth = 1.5; c.stroke();
  c.textAlign = 'right'; c.fillStyle = Z(1); c.font = 'bold 22px Consolas, monospace'; c.fillText(`${sectors(m).length} CONTEST ZONES`, s - 76, 27);
  c.textAlign = 'left'; c.fillStyle = 'rgba(168,228,255,0.6)'; c.font = '15px Consolas, monospace';
  c.fillText('STATUS: ANTICITIZEN ACTIVITY DETECTED · CONTAINMENT PENDING', 76, s - 20);
  }
  if (o.title) {
    c.fillStyle = '#a8e4ff'; c.textAlign = 'left'; c.font = 'bold 22px Consolas, monospace';
    c.fillText(`OVERWATCH // ${o.titleText.toUpperCase()}`, 76, 27);
  }
  scanlines(c, s, 4, 0.2);
}
function chamfer2(c: C, x: number, y: number, w: number, h: number, k: number) {
  c.moveTo(x + k, y); c.lineTo(x + w - k, y); c.lineTo(x + w, y + k); c.lineTo(x + w, y + h - k);
  c.lineTo(x + w - k, y + h); c.lineTo(x + k, y + h); c.lineTo(x, y + h - k); c.lineTo(x, y + k); c.closePath();
}

export function labCrt(c: C, m: MapShapes, f: Frame, o: LookOptions) {
  const Z = zoneColour(o.zoneColour), zoned = o.zones ? sectors(m, o.names) : [];
  const s = f.size, to = toPixel(f);
  c.fillStyle = '#07130b'; c.fillRect(0, 0, s, s);
  water(c, m, to, f, 'rgba(40,130,110,0.28)');
  c.save(); c.shadowColor = '#4dff8c'; c.shadowBlur = 5;
  c.strokeStyle = 'rgba(90,230,130,0.34)'; c.lineWidth = 1.2; if (o.terrain) contours(c, m, to);
  for (const b of m.blocks) {
    path(c, b.pts, to);
    c.fillStyle = 'rgba(60,200,100,0.3)'; c.fill();
    c.strokeStyle = 'rgba(150,255,180,0.95)'; c.lineWidth = 1.6; c.stroke();
  }
  c.shadowColor = Z(1); c.shadowBlur = 10;
  c.font = 'bold 24px "Courier New", monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const sec of zoned) {
    for (const z of sec.list) {
      path(c, z.pts, to);
      c.fillStyle = Z(0.22); c.fill();
      c.setLineDash([9, 6]); c.strokeStyle = Z(1); c.lineWidth = 2.5; c.stroke(); c.setLineDash([]);
    }
    const [x, y] = to(...sec.flag);
    if (o.numbers) { c.lineWidth = 5; c.strokeStyle = 'rgba(3,12,6,0.92)'; c.strokeText(sec.n, x, y); c.fillStyle = Z(1, 0.5); c.fillText(sec.n, x, y); }
  }
  c.restore();
  drawBounds(c, m, f, o.outside, 'rgba(120,255,170,0.5)');
  scanlines(c, s, 5, 0.3);
  vignette(c, s, 'rgba(0,0,0,0.85)', 0.4);
  c.save(); c.fillStyle = '#b4ffc8'; c.shadowColor = '#4dff8c'; c.shadowBlur = 6; c.font = 'bold 24px "Courier New", monospace'; c.textBaseline = 'middle';
  if (o.title) { c.textAlign = 'left'; c.fillText(`> FIELD SURVEY: ${o.titleText.toUpperCase()}_`, 66, 70); }
  if (o.frame) { c.textAlign = 'right'; c.fillText('BLACK MESA EAST LINK: OK', s - 66, s - 62); }
  c.restore();
  // The monitor's beige case.
  if (!o.frame) return;
  c.fillStyle = '#8d8266';
  c.beginPath(); c.rect(0, 0, s, s); c.roundRect(34, 34, s - 68, s - 68, 58); c.fill('evenodd');
  c.beginPath(); c.roundRect(34, 34, s - 68, s - 68, 58); c.strokeStyle = '#2b261c'; c.lineWidth = 10; c.stroke();
  c.fillStyle = '#4dff8c'; c.beginPath(); c.arc(s - 62, s - 17, 5, 0, 7); c.fill();
  c.fillStyle = '#2b261c'; c.font = 'bold 16px Arial'; c.textAlign = 'left'; c.fillText('KLEINER LABS', 66, s - 16);
}

export function resistance(c: C, m: MapShapes, f: Frame, o: LookOptions) {
  const Z = zoneColour(o.zoneColour), zoned = o.zones ? sectors(m, o.names) : [];
  seed = 11;
  const s = f.size, to = toPixel(f);
  c.fillStyle = '#cbb892'; c.fillRect(0, 0, s, s);
  for (let i = 0; i < 90; i++) {
    const x = rnd() * s, y = rnd() * s, r = 30 + rnd() * 150;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${i % 3 ? '120,90,48' : '236,222,190'},0.13)`); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  water(c, m, to, f, 'rgba(78,116,130,0.55)');
  c.strokeStyle = 'rgba(112,82,46,0.45)'; c.lineWidth = 1; if (o.terrain) contours(c, m, to);
  for (const b of m.blocks) {
    path(c, b.pts, to, 0, 0, 1.6);
    c.fillStyle = 'rgba(70,56,40,0.5)'; c.fill();
    c.strokeStyle = 'rgba(40,30,20,0.9)'; c.lineWidth = 1.3; c.stroke();
  }
  c.strokeStyle = 'rgba(60,62,36,0.85)'; c.lineWidth = 1.2;
  for (const t of m.things) {
    if (t.kind !== 'tree') continue;
    const [x, y] = to(t.x, t.y);
    c.beginPath(); c.moveTo(x - 5, y + 4); c.lineTo(x, y - 7); c.lineTo(x + 5, y + 4); c.moveTo(x, y + 4); c.lineTo(x, y + 8); c.stroke();
  }
  // Capture points: circled in grease pencil, twice over.
  c.font = 'bold 27px "Segoe Print", "Comic Sans MS", cursive'; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const sec of zoned) {
    for (const z of sec.list) {
      path(c, z.pts, to); c.fillStyle = Z(0.14, -0.15); c.fill();
      for (let k = 0; k < 2; k++) { path(c, z.pts, to, 0, 0, 7); c.strokeStyle = Z(0.85, -0.22); c.lineWidth = 2.6; c.lineJoin = 'round'; c.stroke(); }
    }
    if (!o.numbers) continue;
    const [x, y] = to(...sec.flag);
    c.lineWidth = 5; c.strokeStyle = 'rgba(214,198,162,0.9)'; c.strokeText(sec.n, x, y);
    c.fillStyle = Z(1, -0.45); c.fillText(sec.n, x, y);
  }
  drawBounds(c, m, f, o.outside === 'fade' ? 'line' : o.outside, 'rgba(70,50,25,0.55)');
  if (o.title) {
    c.textAlign = 'left'; c.fillStyle = '#3b2a16'; c.font = 'bold 34px "Segoe Print", cursive';
    c.fillText(o.titleText, o.frame ? 190 : 30, 44); c.textAlign = 'center';
  }
  // Folds, a taped corner, a note and a north arrow.
  if (o.frame) for (const p of [s / 3, (2 * s) / 3]) {
    for (const [a, col] of [[0, 'rgba(70,50,25,0.3)'], [2, 'rgba(255,248,225,0.35)']] as const) {
      c.strokeStyle = col; c.lineWidth = 2;
      c.beginPath(); c.moveTo(p + a, 0); c.lineTo(p + a, s); c.moveTo(0, p + a); c.lineTo(s, p + a); c.stroke();
    }
  }
  if (o.frame) {
  c.save(); c.translate(92, 40); c.rotate(-0.55); c.fillStyle = 'rgba(225,215,170,0.75)'; c.fillRect(-80, -18, 160, 36); c.restore();
  c.save(); c.translate(s - 250, s - 46); c.rotate(-0.03);
  c.fillStyle = '#3b2a16'; c.font = '24px "Segoe Print", cursive'; c.fillText('stay off the open ground!  λ', 0, 0); c.restore();
  c.fillStyle = '#3b2a16'; c.font = 'bold 22px "Segoe Print", cursive'; c.fillText('N', s - 52, 40);
  c.beginPath(); c.moveTo(s - 52, 58); c.lineTo(s - 62, 92); c.lineTo(s - 52, 82); c.lineTo(s - 42, 92); c.closePath(); c.fill();
  }
  grain(c, s, 26000, 'rgba(255,246,220,0.22)', 'rgba(60,42,20,0.18)');
  vignette(c, s, 'rgba(78,50,20,0.65)', 0.45);
}

export function holoTable(c: C, m: MapShapes, f: Frame, o: LookOptions) {
  const Z = zoneColour(o.zoneColour), zoned = o.zones ? sectors(m, o.names) : [];
  const s = f.size, to = toPixel(f);
  const g = c.createRadialGradient(s / 2, s / 2, 60, s / 2, s / 2, s * 0.72);
  g.addColorStop(0, '#0c3b40'); g.addColorStop(1, '#021012');
  c.fillStyle = g; c.fillRect(0, 0, s, s);
  c.fillStyle = 'rgba(110,240,235,0.13)';
  for (let x = 8; x < s; x += 16) for (let y = 8; y < s; y += 16) c.fillRect(x, y, 2, 2);
  water(c, m, to, f, 'rgba(40,130,210,0.35)');
  c.strokeStyle = 'rgba(100,235,225,0.3)'; c.lineWidth = 1; if (o.terrain) contours(c, m, to);
  c.save(); c.shadowColor = '#5ffff0'; c.shadowBlur = 9;
  for (const b of m.blocks) {
    // Raised a little, as if seen from just south of overhead.
    const lift = Math.min(18, (b.top - b.base) / 14);
    c.strokeStyle = 'rgba(120,255,240,0.4)'; c.lineWidth = 1;
    c.beginPath();
    for (const p of b.pts) { const [x, y] = to(p[0], p[1]); c.moveTo(x, y); c.lineTo(x, y - lift); }
    c.stroke();
    path(c, b.pts, to, 0, -lift);
    c.fillStyle = 'rgba(40,150,145,0.42)'; c.fill();
    c.strokeStyle = 'rgba(170,255,245,0.95)'; c.lineWidth = 1.4; c.stroke();
  }
  c.shadowColor = Z(1); c.shadowBlur = 16;
  c.font = 'bold 18px Consolas, monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const sec of zoned) {
    for (const z of sec.list) { path(c, z.pts, to); c.fillStyle = Z(0.24); c.fill(); c.strokeStyle = Z(1, 0.1); c.lineWidth = 2.5; c.stroke(); }
    const [x, y] = to(...sec.flag);
    c.strokeStyle = Z(0.95, 0.35); c.lineWidth = 2;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - 40); c.stroke();
    c.beginPath(); c.ellipse(x, y, 15, 7, 0, 0, 7); c.stroke();
    if (o.numbers) {
      const w = c.measureText(sec.n).width + 14;
      c.save(); c.shadowBlur = 0; c.fillStyle = 'rgba(2,14,16,0.9)'; c.fillRect(x - w / 2, y - 62, w, 23); c.lineWidth = 1.5; c.strokeRect(x - w / 2, y - 62, w, 23);
      c.fillStyle = Z(1, 0.6); c.fillText(sec.n, x, y - 50); c.restore();
    } else { c.fillStyle = Z(1, 0.4); c.beginPath(); c.arc(x, y - 46, 8, 0, 7); c.fill(); }
  }
  c.restore();
  drawBounds(c, m, f, o.outside, 'rgba(140,255,240,0.6)');
  if (o.frame) {
    c.strokeStyle = 'rgba(120,255,240,0.8)'; c.lineWidth = 3;
    const k = 60;
    c.beginPath();
    for (const [x, y, dx, dy] of [[16, 16, 1, 1], [s - 16, 16, -1, 1], [s - 16, s - 16, -1, -1], [16, s - 16, 1, -1]]) { c.moveTo(x + dx * k, y); c.lineTo(x, y); c.lineTo(x, y + dy * k); }
    c.stroke();
  }
  if (o.title) {
    c.fillStyle = '#b8fff6'; c.font = 'bold 24px Consolas, monospace'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(o.titleText.toUpperCase(), 34, 38);
  }
  scanlines(c, s, 3, 0.16);
}

export function surveillance(c: C, m: MapShapes, f: Frame, o: LookOptions) {
  const Z = zoneColour(o.zoneColour), zoned = o.zones ? sectors(m, o.names) : [];
  seed = 23;
  const s = f.size, to = toPixel(f);
  c.fillStyle = '#4a4e4d'; c.fillRect(0, 0, s, s);
  relief(c, m, to, (k) => { const v = 92 + k * 52; return `rgb(${v - 4},${v},${v - 2})`; });
  water(c, m, to, f, '#232a2d');
  for (const b of m.blocks) {
    const len = Math.min(30, (b.top - b.base) / f.scale);
    for (let d = len; d > 0; d -= 3) { path(c, b.pts, to, d, d); c.fillStyle = 'rgba(8,10,10,0.16)'; c.fill(); }
  }
  for (const b of m.blocks) {
    const v = 138 + Math.min(70, (b.top - b.base) / 6);
    path(c, b.pts, to); c.fillStyle = `rgb(${v},${v + 3},${v})`; c.fill();
    c.strokeStyle = 'rgba(15,18,18,0.8)'; c.lineWidth = 1; c.stroke();
  }
  c.fillStyle = 'rgba(28,32,28,0.85)';
  for (const t of m.things) if (t.kind === 'tree') { const [x, y] = to(t.x, t.y); c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill(); }
  grain(c, s, 70000, 'rgba(255,255,255,0.10)', 'rgba(0,0,0,0.16)', 2);
  c.font = 'bold 15px Consolas, monospace'; c.textBaseline = 'middle';
  for (const sec of zoned) {
    const all = sec.list.flatMap((z) => z.pts.map((p) => to(p[0], p[1])));
    const x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0])), y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
    for (const z of sec.list) { path(c, z.pts, to); c.fillStyle = Z(0.3, -0.08); c.fill(); }
    // A targeting box: corners only.
    const k = 16;
    c.strokeStyle = Z(1); c.lineWidth = 3;
    c.beginPath();
    for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x1, y1, -1, -1], [x0, y1, 1, -1]]) { c.moveTo(x + dx * k, y); c.lineTo(x, y); c.lineTo(x, y + dy * k); }
    c.stroke();
    if (!o.numbers) continue;
    const label = sec.n === sec.key ? `OBJ-${sec.n}` : sec.n;
    c.fillStyle = Z(1); c.fillRect(x0, y0 - 20, c.measureText(label).width + 9, 17);
    c.fillStyle = '#140800'; c.textAlign = 'left'; c.fillText(label, x0 + 4, y0 - 11);
  }
  drawBounds(c, m, f, o.outside, 'rgba(232,236,233,0.5)');
  c.fillStyle = '#e8ece9'; c.font = 'bold 20px Consolas, monospace'; c.textAlign = 'left';
  if (o.title) c.fillText(`CP RECON // ${o.titleText.toUpperCase()}`, 30, 34);
  if (o.frame) {
  c.fillStyle = '#ff5a3c'; c.beginPath(); c.arc(s - 168, 34, 7, 0, 7); c.fill();
  c.fillStyle = '#e8ece9'; c.fillText('REC 03:17:45', s - 152, 34);
  c.strokeStyle = 'rgba(232,236,233,0.35)'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(s / 2, 60); c.lineTo(s / 2, s - 60); c.moveTo(60, s / 2); c.lineTo(s - 60, s / 2); c.stroke();
  }
  vignette(c, s, 'rgba(0,0,0,0.7)', 0.42);
}
