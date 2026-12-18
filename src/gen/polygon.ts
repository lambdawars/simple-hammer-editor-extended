/** Small 2D polygon helpers for the play area and the 3D skybox edge (world x, y; any winding). */

export type Pt = [number, number];
export interface Box2 { x0: number; y0: number; x1: number; y1: number }

export function boxOf(poly: Pt[]): Box2 {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of poly) { b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); }
  return b;
}

export const rectOf = (b: Box2): Pt[] => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];

/** Even-odd test: whether a point lies inside the polygon. */
export function inside(poly: Pt[], x: number, y: number): boolean {
  let in_ = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) in_ = !in_;
  }
  return in_;
}

/** Distance from a point to the polygon's outline (never negative). */
export function edgeDistance(poly: Pt[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i];
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

/** How far outside the polygon a point is (positive), or how far inside (negative). */
export const signedOutside = (poly: Pt[], x: number, y: number): number => (inside(poly, x, y) ? -edgeDistance(poly, x, y) : edgeDistance(poly, x, y));

/** How far from (cx, cy) the ray at `angle` last crosses the outline (0 when it never does). */
export function rayExit(poly: Pt[], cx: number, cy: number, angle: number): number {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  let best = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i];
    const ex = bx - ax, ey = by - ay, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((ax - cx) * ey - (ay - cy) * ex) / den, u = ((ax - cx) * dy - (ay - cy) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1) best = Math.max(best, t);
  }
  return best;
}

/**
 * Where the outline lies along a scan line: for `axis` 'x' the line is horizontal at y = `at` and the result is the
 * largest (`max`) or smallest x the outline reaches on it; for 'y' it is the vertical line at x = `at`. Null when the
 * line misses the polygon.
 */
export function scanExtent(poly: Pt[], axis: 'x' | 'y', at: number, max: boolean): number | null {
  let best: number | null = null;
  const a = axis === 'x' ? 1 : 0, b = axis === 'x' ? 0 : 1;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const p = poly[j], q = poly[i];
    if ((p[a] > at) === (q[a] > at)) continue;
    const v = p[b] + ((at - p[a]) / (q[a] - p[a])) * (q[b] - p[b]);
    if (best === null || (max ? v > best : v < best)) best = v;
  }
  return best;
}

/** Douglas-Peucker on a closed loop: drops points that lie within `tol` of the line between their neighbours. */
export function simplify(loop: Pt[], tol: number): Pt[] {
  if (loop.length < 5) return loop;
  const dist = (p: Pt, a: Pt, b: Pt) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  };
  const run = (pts: Pt[]): Pt[] => {
    if (pts.length < 3) return pts;
    let worst = 0, at = 0;
    for (let i = 1; i < pts.length - 1; i++) { const d = dist(pts[i], pts[0], pts[pts.length - 1]); if (d > worst) { worst = d; at = i; } }
    if (worst <= tol) return [pts[0], pts[pts.length - 1]];
    return [...run(pts.slice(0, at + 1)).slice(0, -1), ...run(pts.slice(at))];
  };
  // Split the loop at its two farthest-apart corners so neither half starts on a point that must stay.
  let a = 0, b = 0, far = -1;
  for (let i = 0; i < loop.length; i++) for (let j = i + 1; j < loop.length; j++) {
    const d = Math.hypot(loop[i][0] - loop[j][0], loop[i][1] - loop[j][1]);
    if (d > far) { far = d; a = i; b = j; }
  }
  const first = loop.slice(a, b + 1), second = [...loop.slice(b), ...loop.slice(0, a + 1)];
  return [...run(first).slice(0, -1), ...run(second).slice(0, -1)];
}

/** A set of grid cells over a box: the way outlines are traced, grown and compared. */
export class Mask {
  readonly w: number;
  readonly h: number;
  readonly cells: Uint8Array;
  constructor(readonly x0: number, readonly y0: number, readonly cell: number, w: number, h: number) {
    this.w = w;
    this.h = h;
    this.cells = new Uint8Array(w * h);
  }
  static over(box: Box2, cell: number, margin = 0): Mask {
    const x0 = Math.floor((box.x0 - margin) / cell) * cell, y0 = Math.floor((box.y0 - margin) / cell) * cell;
    return new Mask(x0, y0, cell, Math.ceil((box.x1 + margin - x0) / cell) + 1, Math.ceil((box.y1 + margin - y0) / cell) + 1);
  }
  at(i: number, j: number): boolean { return i >= 0 && j >= 0 && i < this.w && j < this.h && this.cells[j * this.w + i] === 1; }
  set(i: number, j: number, v = true): void { if (i >= 0 && j >= 0 && i < this.w && j < this.h) this.cells[j * this.w + i] = v ? 1 : 0; }
  /** Marks every cell a box touches. */
  fillBox(b: Box2): void {
    // (A box ending exactly on a cell line does not reach into the next cell.)
    const i0 = Math.floor((b.x0 - this.x0) / this.cell), i1 = Math.floor((b.x1 - this.x0 - 1e-6) / this.cell);
    const j0 = Math.floor((b.y0 - this.y0) / this.cell), j1 = Math.floor((b.y1 - this.y0 - 1e-6) / this.cell);
    for (let j = Math.max(0, j0); j <= Math.min(this.h - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(this.w - 1, i1); i++) this.cells[j * this.w + i] = 1;
  }
  /** Marks the cells whose middle lies inside a polygon. */
  fillPoly(poly: Pt[]): void {
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) if (inside(poly, this.x0 + (i + 0.5) * this.cell, this.y0 + (j + 0.5) * this.cell)) this.cells[j * this.w + i] = 1;
  }
  /** Fills holes: every unmarked cell that the outside cannot reach becomes marked. */
  closeHoles(): void {
    const reach = new Uint8Array(this.w * this.h), stack: number[] = [];
    const push = (i: number, j: number) => { if (i >= 0 && j >= 0 && i < this.w && j < this.h && !reach[j * this.w + i] && !this.cells[j * this.w + i]) { reach[j * this.w + i] = 1; stack.push(j * this.w + i); } };
    for (let i = 0; i < this.w; i++) { push(i, 0); push(i, this.h - 1); }
    for (let j = 0; j < this.h; j++) { push(0, j); push(this.w - 1, j); }
    while (stack.length) {
      const k = stack.pop()!, i = k % this.w, j = (k - i) / this.w;
      push(i + 1, j); push(i - 1, j); push(i, j + 1); push(i, j - 1);
    }
    for (let k = 0; k < this.cells.length; k++) if (!reach[k]) this.cells[k] = 1;
  }
  /** Keeps only the biggest 4-connected blob. */
  keepLargest(): void {
    const seen = new Uint8Array(this.w * this.h);
    let best: number[] = [];
    for (let s = 0; s < this.cells.length; s++) {
      if (!this.cells[s] || seen[s]) continue;
      const blob: number[] = [], stack = [s];
      seen[s] = 1;
      while (stack.length) {
        const k = stack.pop()!, i = k % this.w, j = (k - i) / this.w;
        blob.push(k);
        for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
          if (a < 0 || b < 0 || a >= this.w || b >= this.h) continue;
          const n = b * this.w + a;
          if (this.cells[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
        }
      }
      if (blob.length > best.length) best = blob;
    }
    this.cells.fill(0);
    for (const k of best) this.cells[k] = 1;
  }
  /** A copy grown by `r` world units in every direction (round corners). */
  grown(r: number): Mask {
    const out = new Mask(this.x0, this.y0, this.cell, this.w, this.h), n = Math.ceil(r / this.cell);
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) {
      if (!this.cells[j * this.w + i]) continue;
      for (let b = -n; b <= n; b++) for (let a = -n; a <= n; a++) if (Math.hypot(a, b) * this.cell <= r + this.cell * 0.5) out.set(i + a, j + b);
    }
    return out;
  }
  /** The outline of the biggest blob as a closed loop of world points, simplified to within `tol`. */
  outline(tol: number): Pt[] {
    // Directed edges with the marked side on the left; each starts at a grid vertex.
    const edges = new Map<string, [number, number][]>();
    const add = (ax: number, ay: number, bx: number, by: number) => {
      const k = `${ax},${ay}`, list = edges.get(k);
      if (list) list.push([bx, by]); else edges.set(k, [[bx, by]]);
    };
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) {
      if (!this.at(i, j)) continue;
      if (!this.at(i, j - 1)) add(i, j, i + 1, j);
      if (!this.at(i + 1, j)) add(i + 1, j, i + 1, j + 1);
      if (!this.at(i, j + 1)) add(i + 1, j + 1, i, j + 1);
      if (!this.at(i - 1, j)) add(i, j + 1, i, j);
    }
    let best: Pt[] = [];
    while (edges.size) {
      const [startKey] = edges.keys();
      const [sx, sy] = startKey.split(',').map(Number);
      const loop: Pt[] = [];
      let cx = sx, cy = sy, dir: [number, number] | null = null;
      for (let guard = 0; guard < 1e6; guard++) {
        const key = `${cx},${cy}`, list = edges.get(key);
        if (!list?.length) break;
        // Several ways out of a vertex (two blobs touching at a corner): turn the same way each time.
        let pick = 0;
        if (list.length > 1 && dir) {
          const turn = (e: [number, number]) => dir![0] * (e[1] - cy) - dir![1] * (e[0] - cx);
          pick = list.reduce((m, e, i) => (turn(e) > turn(list[m]) ? i : m), 0);
        }
        const [nx, ny] = list.splice(pick, 1)[0];
        if (!list.length) edges.delete(key);
        loop.push([cx, cy]);
        dir = [nx - cx, ny - cy];
        cx = nx; cy = ny;
        if (cx === sx && cy === sy) break;
      }
      if (loop.length > best.length) best = loop;
    }
    const world: Pt[] = best.map(([i, j]) => [this.x0 + i * this.cell, this.y0 + j * this.cell]);
    return simplify(world, tol);
  }
}
