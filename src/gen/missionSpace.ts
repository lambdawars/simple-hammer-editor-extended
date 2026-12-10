/**
 * A coarse walkability grid over the playable area, used by the Mission Studio's Space layer.
 *
 * It is deliberately geometric, not a navmesh: tall brushes and solid props block cells, and a distance
 * transform marks cells close to a wall as narrow. That is enough to show empty ground, walls, corridors and
 * whether the route can actually be walked before the map is compiled.
 */
import type { Editor } from '../editor.ts';
import type { Box3 } from 'three';
import { solidBounds } from '../edit/brushes.ts';

type Pt = [number, number];

export interface SpaceBounds { minX: number; minY: number; maxX: number; maxY: number }

/** 0 walkable, 1 narrow, 2 blocked. */
export type SpaceKind = 0 | 1 | 2;

export interface SpacePath {
  points: Pt[];
  blocked: boolean;
  narrow: boolean;
}

export interface SpaceGrid {
  bounds: SpaceBounds;
  cell: number;
  w: number;
  h: number;
  cells: Uint8Array;
  /** Cells from the nearest blocked cell (0 = blocked). */
  clearance: Uint16Array;
  /** World position of a cell's centre. */
  centre(x: number, y: number): Pt;
  atWorld(x: number, y: number): SpaceKind;
  clearanceAt(x: number, y: number): number;
}

const MAX_CELLS = 180_000;
const MIN_BLOCK_HEIGHT = 40; // a floor slab is walkable; a curb-height brush is not a wall
const MAX_BLOCK_HEIGHT = 2400;

const kindOf = (v: number): SpaceKind => (v >= 2 ? 2 : v === 1 ? 1 : 0);

/** Mark a world-space box in the grid (its footprint; rotated brushes are approximated by their bounds). */
function markBox(grid: { bounds: SpaceBounds; cell: number; w: number; h: number; cells: Uint8Array }, box: Box3): void {
  const height = box.max.z - box.min.z;
  if (height < MIN_BLOCK_HEIGHT || height > MAX_BLOCK_HEIGHT || box.max.z > 5000) return;
  // A large flat slab is ground or a raised platform, not a wall. Thin low brushes are still fences and block.
  const spanX = box.max.x - box.min.x, spanY = box.max.y - box.min.y;
  if (height <= 192 && spanX >= 512 && spanY >= 512) return;
  const { bounds, cell, w, h, cells } = grid;
  const x0 = Math.max(0, Math.floor((box.min.x - bounds.minX) / cell));
  const x1 = Math.min(w - 1, Math.floor((box.max.x - bounds.minX) / cell));
  const y0 = Math.max(0, Math.floor((box.min.y - bounds.minY) / cell));
  const y1 = Math.min(h - 1, Math.floor((box.max.y - bounds.minY) / cell));
  if (x1 < x0 || y1 < y0) return;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells[y * w + x] = 2;
}

/** Builds the grid from the current document. Cache it; it does not change with the cursor. */
export function buildSpaceGrid(editor: Editor, bounds: SpaceBounds, requestedCell = 64): SpaceGrid {
  const width = Math.max(1, bounds.maxX - bounds.minX), height = Math.max(1, bounds.maxY - bounds.minY);
  let cell = Math.max(16, requestedCell);
  while ((width / cell) * (height / cell) > MAX_CELLS) cell *= 2;
  const w = Math.max(1, Math.ceil(width / cell)), h = Math.max(1, Math.ceil(height / cell));
  const cells = new Uint8Array(w * h);
  const grid = { bounds, cell, w, h, cells };
  for (const solid of editor.doc.allSolids()) {
    const e = solid.entity;
    if (e && /^(trigger_|func_areaportal|func_illusionary|func_viscluster|func_map_boundary|sky_camera)/i.test(e.classname)) continue;
    const box = solidBounds(solid);
    if (!box.isEmpty()) markBox(grid, box);
  }
  for (const e of editor.doc.entities) {
    if (e.solids.length || !/^prop_/i.test(e.classname) || e.get('solid') === '0') continue;
    const box = editor.entities.entityBounds(e);
    if (!box.isEmpty()) markBox(grid, box);
  }
  // Multi-source BFS from the blocked cells: how many cells to the nearest wall.
  const clearance = new Uint16Array(w * h).fill(65535);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  for (let i = 0; i < cells.length; i++) if (cells[i] === 2) { clearance[i] = 0; queue[tail++] = i; }
  while (head < tail) {
    const i = queue[head++], x = i % w, y = Math.floor(i / w), d = clearance[i] + 1;
    if (x > 0 && clearance[i - 1] > d) { clearance[i - 1] = d; queue[tail++] = i - 1; }
    if (x + 1 < w && clearance[i + 1] > d) { clearance[i + 1] = d; queue[tail++] = i + 1; }
    if (y > 0 && clearance[i - w] > d) { clearance[i - w] = d; queue[tail++] = i - w; }
    if (y + 1 < h && clearance[i + w] > d) { clearance[i + w] = d; queue[tail++] = i + w; }
  }
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === 2) continue;
    cells[i] = clearance[i] <= 1 ? 1 : 0;
  }
  const centre = (x: number, y: number): Pt => [bounds.minX + (x + 0.5) * cell, bounds.minY + (y + 0.5) * cell];
  const cellAt = (x: number, y: number): { x: number; y: number; i: number } | null => {
    const cx = Math.floor((x - bounds.minX) / cell), cy = Math.floor((y - bounds.minY) / cell);
    if (cx < 0 || cy < 0 || cx >= w || cy >= h) return null;
    return { x: cx, y: cy, i: cy * w + cx };
  };
  return {
    bounds, cell, w, h, cells, clearance, centre,
    atWorld: (x, y) => { const c = cellAt(x, y); return c ? kindOf(cells[c.i]) : 2; },
    clearanceAt: (x, y) => { const c = cellAt(x, y); return c ? clearance[c.i] : 0; },
  };
}

/** A small binary heap for A*, keyed by f. */
class Heap {
  private items: { i: number; f: number }[] = [];
  get size() { return this.items.length; }
  push(i: number, f: number): void {
    const a = this.items;
    a.push({ i, f });
    let n = a.length - 1;
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (a[p].f <= a[n].f) break;
      [a[p], a[n]] = [a[n], a[p]];
      n = p;
    }
  }
  pop(): { i: number; f: number } | undefined {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0], last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let n = 0;
      for (;;) {
        const l = n * 2 + 1, r = l + 1;
        let best = n;
        if (l < a.length && a[l].f < a[best].f) best = l;
        if (r < a.length && a[r].f < a[best].f) best = r;
        if (best === n) break;
        [a[best], a[n]] = [a[n], a[best]];
        n = best;
      }
    }
    return top;
  }
}

/** Nearest free cell to a world point, so a goal inside a footprint still gets a path endpoint. */
function freeCell(grid: SpaceGrid, x: number, y: number): { x: number; y: number } | null {
  const cx = Math.max(0, Math.min(grid.w - 1, Math.floor((x - grid.bounds.minX) / grid.cell)));
  const cy = Math.max(0, Math.min(grid.h - 1, Math.floor((y - grid.bounds.minY) / grid.cell)));
  if (grid.cells[cy * grid.w + cx] !== 2) return { x: cx, y: cy };
  for (let r = 1; r <= 10; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= grid.w || ny >= grid.h) continue;
      if (grid.cells[ny * grid.w + nx] !== 2) return { x: nx, y: ny };
    }
  }
  return null;
}

/** A* between two world points. Returns null when there is no route through free cells. */
export function findSpacePath(grid: SpaceGrid, from: Pt, to: Pt): SpacePath | null {
  const a = freeCell(grid, from[0], from[1]), b = freeCell(grid, to[0], to[1]);
  if (!a || !b) return null;
  const { w, h, cells } = grid;
  const start = a.y * w + a.x, goal = b.y * w + b.x;
  const dist = new Float32Array(w * h).fill(Infinity);
  const prev = new Int32Array(w * h).fill(-1);
  const seen = new Uint8Array(w * h);
  const heap = new Heap();
  const hf = (i: number) => {
    const x = i % w, y = Math.floor(i / w);
    return Math.hypot(x - b.x, y - b.y);
  };
  dist[start] = 0;
  heap.push(start, hf(start));
  const neighbours = [[-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1], [-1, -1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [1, 1, 1.414]] as const;
  while (heap.size) {
    const cur = heap.pop()!;
    if (seen[cur.i]) continue;
    seen[cur.i] = 1;
    if (cur.i === goal) break;
    const x = cur.i % w, y = Math.floor(cur.i / w);
    for (const [dx, dy, move] of neighbours) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = ny * w + nx;
      if (cells[ni] === 2) continue;
      const step = move * (cells[ni] === 1 ? 4 : 1);
      const nd = dist[cur.i] + step;
      if (nd >= dist[ni]) continue;
      dist[ni] = nd;
      prev[ni] = cur.i;
      heap.push(ni, nd + hf(ni));
    }
  }
  if (!seen[goal]) return null;
  const points: Pt[] = [];
  let narrow = false;
  for (let i = goal; i >= 0; i = prev[i]) {
    const x = i % w, y = Math.floor(i / w);
    if (cells[i] === 1) narrow = true;
    points.push(grid.centre(x, y));
    if (i === start) break;
  }
  return { points: points.reverse(), blocked: false, narrow };
}

/** Paths for each leg of the route; a leg that cannot be walked is marked blocked and drawn straight. */
export function routePaths(grid: SpaceGrid, route: { x: number; y: number }[]): SpacePath[] {
  const out: SpacePath[] = [];
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const p = findSpacePath(grid, [a.x, a.y], [b.x, b.y]);
    out.push(p ?? { points: [[a.x, a.y], [b.x, b.y]], blocked: true, narrow: false });
  }
  return out;
}
