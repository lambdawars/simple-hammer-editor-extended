/** The strokes every look of the sheet is drawn with. */
import { CELL, cellIndex, hash, type Layout, type XY } from './model.ts';
import type { Grown, Patch } from './fill.ts';

export type Ctx = CanvasRenderingContext2D;
export type To = (x: number, y: number) => [number, number];

/** A shaky hand: the same shake for the same place, so that nothing crawls while drawing. */
export const shake = (x: number, y: number, k: number, by: number) => (hash(Math.round(x), Math.round(y), k) - 0.5) * by;

export function trace(c: Ctx, pts: XY[], to: To, wobble = 0, k = 0, close = false): void {
  pts.forEach((p, i) => {
    const [x, y] = to(p[0], p[1]), wx = wobble ? shake(p[0], p[1], k, wobble) : 0, wy = wobble ? shake(p[0], p[1], k + 1, wobble) : 0;
    if (i) c.lineTo(x + wx, y + wy); else c.moveTo(x + wx, y + wy);
  });
  if (close) c.closePath();
}

export function stroke(c: Ctx, pts: XY[], to: To, width: number, colour: string, wobble = 0, k = 0, close = false, dash: number[] = []): void {
  c.beginPath();
  trace(c, pts, to, wobble, k, close);
  c.lineWidth = width;
  c.strokeStyle = colour;
  c.setLineDash(dash);
  c.stroke();
  c.setLineDash([]);
}

export const ringsPath = (c: Ctx, rings: XY[][], to: To, wobble = 0) => { c.beginPath(); for (const ring of rings) trace(c, ring, to, wobble, 5, true); };
export const clipTo = (c: Ctx, rings: XY[][], to: To) => { ringsPath(c, rings, to); c.clip('evenodd'); };

/** The stretches of each area's edge that are hard ones: where areas go over into each other there is no line. */
export function borders(l: Layout, grown: Grown, each: (run: XY[], patch: Patch) => void): void {
  const soft = ([x, y]: XY) => [-CELL, CELL].some((dx) => [-CELL, CELL].some((dy) => (grown.blend.share[cellIndex(l, x + dx / 2, y + dy / 2)] ?? 0) > 0.2));
  for (const patch of grown.patches) {
    for (const ring of patch.rings) {
      const runs: XY[][] = [[]];
      for (const p of [...ring, ring[0]]) { if (soft(p)) runs.push([]); else runs[runs.length - 1].push(p); }
      for (const run of runs) if (run.length >= 8) each(run, patch);
    }
  }
}

/** What walls, fences and barriers are drawn in. */
export interface WallInk { ink: string; margin: string; barrier: string }

/** Walls, fences and barriers: the bones of a layout, so drawn heavier than anything else on the sheet. */
export function walls(c: Ctx, list: Grown['walls'], to: To, u: number, col: WallInk): void {
  // Segments that follow on from each other are one run, so that its corners are clean and its posts evenly spaced.
  const runs: { kind: Grown['walls'][number]['kind']; pts: [number, number][] }[] = [];
  for (const w of list) {
    const a = to(...w.a), b = to(...w.b), last = runs[runs.length - 1], end = last?.pts[last.pts.length - 1];
    if (last && last.kind === w.kind && Math.hypot(end[0] - a[0], end[1] - a[1]) < 0.5) last.pts.push(b);
    else runs.push({ kind: w.kind, pts: [a, b] });
  }
  const line = (pts: [number, number][], width: number, colour: string) => {
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.lineWidth = width; c.strokeStyle = colour; c.stroke();
  };
  /** Places evenly spaced along a run, with the way it runs there. */
  const along = (pts: [number, number][], every: number, each: (x: number, y: number, angle: number, n: number) => void) => {
    let due = 0, n = 0;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], len = Math.hypot(bx - ax, by - ay), angle = Math.atan2(by - ay, bx - ax);
      for (; due <= len; due += every) each(ax + ((bx - ax) * due) / (len || 1), ay + ((by - ay) * due) / (len || 1), angle, n++);
      due -= len;
    }
  };
  const block = (x: number, y: number, angle: number, w: number, d: number, fill: string) => {
    c.save(); c.translate(x, y); c.rotate(angle);
    c.fillStyle = fill; c.fillRect(-w / 2, -d / 2, w, d);
    c.strokeStyle = col.ink; c.lineWidth = 1.6 * u; c.strokeRect(-w / 2, -d / 2, w, d);
    c.restore();
  };
  c.save();
  c.lineCap = 'square'; c.lineJoin = 'miter';
  for (const { kind, pts } of runs) {
    // A pale margin lifts it off whatever it crosses.
    line(pts, 19 * u, col.margin);
    if (kind === 'wall') {
      line(pts, 12 * u, col.ink);
      for (const [x, y] of pts) block(x, y, 0, 16 * u, 16 * u, col.ink);
    } else if (kind === 'fence') {
      line(pts, 4 * u, col.ink);
      along(pts, 30 * u, (x, y, angle) => block(x, y, angle, 11 * u, 11 * u, col.ink));
    } else {
      along(pts, 19 * u, (x, y, angle, n) => block(x, y, angle + (n % 2 ? 0.6 : -0.6), 15 * u, 10 * u, col.barrier));
    }
  }
  c.restore();
}
