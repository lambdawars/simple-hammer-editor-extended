/**
 * Real handwriting: letters cut from scanned sheets of red marker and blue ballpoint (public/ui/hand), turned into ink on
 * transparent paper and set one after another, each letter one of a few different ways of writing it.
 * Everything here answers `false` until the sheets have loaded, so that the caller can fall back to a typeface.
 */
import { hash } from './model.ts';

/** x, y, width, height on the sheet; the pen sheet adds a fifth number, the line the letter stands on, counted down from its top. */
type Box = [number, number, number, number, number?];
interface Atlas { marker: Record<string, Box[]>; ballpoint: Record<string, Box[]>; labels: Record<string, Box>; pen?: Record<string, Box[]>; penCap?: number }
type Ink = 'marker' | 'ballpoint' | 'pen';
/** Ask for this colour to write in the thin, scratchy blue pen: mixed case, every letter. */
export const PEN_INK = '#101a3c';

const BASE = 'ui/hand/';
let atlas: Atlas | null = null;
const sheets: Partial<Record<'marker' | 'ballpoint' | 'labels' | 'pen', HTMLImageElement>> = {};
const waiting = new Set<() => void>();
let started = false;

const load = (src: string): Promise<HTMLImageElement> => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

function start(): void {
  if (started) return;
  started = true;
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  Promise.all([
    fetch(`${base}${BASE}atlas.json`).then((r) => r.json() as Promise<Atlas>),
    load(`${base}${BASE}marker.jpg`), load(`${base}${BASE}ballpoint.jpg`), load(`${base}${BASE}labels.jpg`), load(`${base}${BASE}pen.jpg`),
  ]).then(([a, m, b, l, p]) => {
    atlas = a; sheets.marker = m; sheets.ballpoint = b; sheets.labels = l; sheets.pen = p;
    waiting.forEach((f) => f()); waiting.clear();
  }).catch(() => { /* the typeface stays */ });
}

/** Called once, when the handwriting has loaded (straight away if it already has). */
export function onHandReady(f: () => void): void { start(); if (atlas) f(); else waiting.add(f); }

const REF_CAP: Record<Ink, number> = { marker: 100, ballpoint: 50, pen: 100 };
/** Letters the ballpoint sheet has none of are made from the nearest: [letter to use, how big]. */
const BORROW: Record<string, [string, number]> = { d: ['D', 0.95], i: ['l', 0.62], j: ['J', 0.8], '×': ['x', 1], '·': ['.', 1], '’': ["'", 1], '–': ['-', 1], '—': ['-', 1], '?': ['!', 1] };
const DESCEND = new Set(['g', 'p', 'q', 'y']);

function inkOf(colour: string): Ink {
  if (colour === PEN_INK) return 'pen';
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour);
  if (!m) return 'marker';
  const r = parseInt(m[1], 16), g = parseInt(m[2], 16), b = parseInt(m[3], 16);
  return r > g * 1.5 && r > b * 1.5 ? 'marker' : 'ballpoint';
}

const cuts = new Map<string, HTMLCanvasElement>();
/** One cut-out, as ink on nothing, in the colour asked for. */
function cut(sheet: 'marker' | 'ballpoint' | 'labels' | 'pen', box: Box, colour: string): HTMLCanvasElement {
  const key = `${sheet}:${box.join(',')}:${colour}`;
  const had = cuts.get(key);
  if (had) return had;
  const [x, y, w, h] = box, pad = 3;
  const cv = document.createElement('canvas'); cv.width = w + pad * 2; cv.height = h + pad * 2;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(sheets[sheet]!, x - pad, y - pad, w + pad * 2, h + pad * 2, 0, 0, w + pad * 2, h + pad * 2);
  const im = g.getImageData(0, 0, cv.width, cv.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const dark = Math.min(d[i], d[i + 1], d[i + 2]);
    d[i + 3] = Math.max(0, Math.min(255, ((205 - dark) / 115) * 255));
  }
  g.putImageData(im, 0, 0);
  g.globalCompositeOperation = 'source-in'; g.fillStyle = colour; g.fillRect(0, 0, cv.width, cv.height);
  cuts.set(key, cv);
  return cv;
}

interface Piece { canvas: HTMLCanvasElement | null; w: number; dw: number; dh: number; top: number; ch: string }

/** The letters of a text as pieces to set, with their sizes already scaled. */
function pieces(text: string, ink: Ink, size: number, colour: string, seed: number): Piece[] {
  const a = atlas!, set = (ink === 'pen' ? a.pen : a[ink]) ?? {}, out: Piece[] = [];
  const cap = size * 0.78, k = cap / (ink === 'pen' ? a.penCap ?? 100 : REF_CAP[ink]);
  [...text].forEach((raw, i) => {
    if (raw === ' ') { out.push({ canvas: null, w: size * 0.42, dw: 0, dh: 0, top: 0, ch: ' ' }); return; }
    let ch = raw, extra = 1;
    if (ink === 'marker') ch = ch.toUpperCase();
    if (ch === '·') { ch = '.'; }
    if (ch === '×') ch = 'x';
    if (ink === 'pen') { if (ch === '’') ch = "'"; else if (ch === '–' || ch === '—') ch = '-'; }
    if (!set[ch] && ink === 'ballpoint' && BORROW[ch]) { extra = BORROW[ch][1]; ch = BORROW[ch][0]; }
    if (!set[ch] && ink === 'marker') {
      const lower = ch.toLowerCase();
      if (set[lower]) ch = lower;
    }
    let list = set[ch];
    if (!list && ink === 'ballpoint' && set[ch.toUpperCase()]) { list = set[ch.toUpperCase()]; extra = 0.78; }
    if (!list) { out.push({ canvas: null, w: size * 0.5, dw: 0, dh: 0, top: 0, ch: raw }); return; }
    const box = list[Math.floor(hash(i + 1, seed, 7) * list.length) % list.length];
    const s = k * extra;
    const cv = cut(ink, box, colour);
    const dw = cv.width * s, dh = cv.height * s;
    // Where the line sits in the cut: letters that hang below it, marks that float above it.
    let baseline = box[4] ?? box[3];
    const hung = box[4] !== undefined;
    if (hung) { /* the sheet says where the line is */ }
    else if (DESCEND.has(ch)) baseline = box[3] * 0.64;
    else if (ch === ',' || ch === ';') baseline = box[3] * 0.55;
    else if (ch === '(' || ch === ')' || ch === '/') baseline = box[3] * 0.84;
    const raise = hung ? 0 : ch === '-' ? cap * 0.33 : ch === '+' ? cap * 0.12 : ch === "'" ? cap - box[3] * s : raw === '·' ? cap * 0.3 : 0;
    out.push({ canvas: cv, w: dw - 6 * s, dw, dh, top: cap / 2 - (3 + baseline) * s - raise, ch: raw });
  });
  return out;
}

const GAP = 0.07;

/** How wide the text comes out at this size, in pixels; undefined until the handwriting has loaded. */
export function handWidth(text: string, size: number, colour: string): number | undefined {
  start();
  if (!atlas) return undefined;
  const ink = inkOf(colour);
  return pieces(text, ink, size, colour, 1).reduce((p, q) => p + (q.canvas ? q.w + size * GAP : q.w), 0);
}

/** Writes `text` by hand at (x, y), the middle of the line. Returns false when the handwriting is not there to use. */
export function handWrite(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, colour: string, halo: string, align: CanvasTextAlign = 'center', tilt = 0): boolean {
  start();
  if (!atlas) return false;
  const ink = inkOf(colour);
  let seed = 0;
  for (const ch of text) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  const label = ink === 'marker' ? atlas.labels[text.trim().toUpperCase()] : undefined;
  c.save();
  c.translate(x, y); c.rotate(tilt);
  // Ink sinks into the paper rather than sitting on it: it darkens what is under it, a little thinned.
  c.globalCompositeOperation = 'multiply'; c.globalAlpha = 0.86;
  void halo;
  const stamp = (cv: HTMLCanvasElement, dx: number, dy: number, w: number, h: number): void => {
    c.drawImage(cv, dx, dy, w, h);
  };
  if (label) {
    const cv = cut('labels', label, colour);
    const s = (size * 0.8) / 82, w = cv.width * s, h = cv.height * s;
    const left = align === 'center' ? -w / 2 : align === 'right' ? -w : 0;
    stamp(cv, left, -h / 2, w, h);
    c.restore();
    return true;
  }
  const list = pieces(text, ink, size, colour, seed);
  const total = list.reduce((p, q) => p + (q.canvas ? q.w + size * GAP : q.w), 0);
  let px = align === 'center' ? -total / 2 : align === 'right' ? -total : 0;
  list.forEach((p, i) => {
    if (!p.canvas) {
      if (p.ch !== ' ' && p.w > 0) {
        c.save(); c.font = `${size}px "Segoe Print", "Comic Sans MS", cursive`; c.textBaseline = 'middle'; c.fillStyle = colour;
        c.fillText(p.ch, px, 0); c.restore();
      }
      px += p.w; return;
    }
    const j = (n: number) => hash(i + 1, seed, n) - 0.5;
    c.save();
    c.translate(px + p.w / 2, j(2) * size * 0.07);
    c.rotate(j(1) * 0.07);
    stamp(p.canvas, -p.dw / 2, p.top, p.dw, p.dh);
    c.restore();
    px += p.w + size * GAP * (1 + j(6) * 0.5);
  });
  c.restore();
  return true;
}

