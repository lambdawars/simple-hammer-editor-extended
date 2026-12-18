/**
 * Draws a layout as a resistance field map: worn paper, ink and pencil, grease pencil round what matters. Also turns it
 * into the shapes the 3D hologram draws.
 */
import { areaById, type Layout, type XY } from './model.ts';
import { stroke, type Ctx, type To } from './pen.ts';
import { poster, survey } from './looks.ts';
import { cellsOf, type Grown } from './fill.ts';
import type { MapShapes } from '../minimap/mapShapes.ts';

const INK = 'rgba(46,34,22,0.9)', PENCIL = 'rgba(62,52,40,0.55)';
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

export type Look = 'poster' | 'survey';
export const LOOKS: [Look, string, string][] = [
  ['poster', 'Poster', 'A painted poster: hatched ground, black buildings, red marker'],
  ['survey', 'Survey', 'A grey survey sheet: contour lines, thin roads, red lambdas'],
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
  if (o.look === 'survey') survey(c, l, grown, marked, !!o.small);
  else poster(c, l, grown, marked, !!o.small);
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
