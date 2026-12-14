/**
 * The map as a table projection, after the resistance's one in Half-Life: Alyx: a fine street plan lying on a cloth
 * topped table, buildings as see-through combs of upright lines, routes and target rings glowing over them, and the
 * projector's light coming down from above. All of it is drawn here.
 */
import {
  AdditiveBlending, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, Points, PointsMaterial,
} from 'three';
import { openWater, type MapShapes } from './mapShapes.ts';

type V = [number, number, number];

const LINE = 0x9ff4ee, DIM = 0x4fbcc0, FILL = 0x1b8c94, WATER = 0x2f86d8, CLOTH = 0x0c272b, ZONE = 0xff5a3c;
const ROUTE = { a: 0xffd23e, b: 0xff5a4c };

export function tableGroup(m: MapShapes, o: { height: number; zones: boolean }): Group {
  const g = new Group();
  const { x0, y0, x1, y1 } = m.bounds, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const hw = (x1 - x0) / 2, hh = (y1 - y0) / 2, span = Math.max(x1 - x0, y1 - y0);
  const rel = (x: number, y: number, z: number): V => [x - cx, y - cy, z * o.height];
  const inside = (x: number, y: number) => x >= x0 - 256 && x <= x1 + 256 && y >= y0 - 256 && y <= y1 + 256;
  let seed = 9;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const geometry = (pos: number[]) => { const geo = new BufferGeometry(); geo.setAttribute('position', new Float32BufferAttribute(pos, 3)); return geo; };
  const mesh = (pos: number[], colour: number, opacity: number, glow = true) => {
    if (pos.length) g.add(new Mesh(geometry(pos), new MeshBasicMaterial({ color: colour, transparent: opacity < 1, opacity, side: DoubleSide, depthWrite: !glow && opacity >= 1, ...(glow ? { blending: AdditiveBlending } : {}) })));
  };
  const lines = (pos: number[], colour: number, opacity: number, glow = false, onTop = false) => {
    if (!pos.length) return;
    const l = new LineSegments(geometry(pos), new LineBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false, depthTest: !onTop, ...(glow ? { blending: AdditiveBlending } : {}) }));
    if (onTop) l.renderOrder = 6;
    g.add(l);
  };
  const fan = (out: number[], pts: V[]) => { for (let i = 1; i + 1 < pts.length; i++) out.push(...pts[0], ...pts[i], ...pts[i + 1]); };
  const ring = (out: number[], x: number, y: number, z: number, r: number, parts = 32, broken = false) => {
    for (let i = 0; i < parts; i++) {
      if (broken && i % 4 === 3) continue;
      const a = (i / parts) * Math.PI * 2, b = ((i + 1) / parts) * Math.PI * 2;
      out.push(x + Math.cos(a) * r, y + Math.sin(a) * r, z, x + Math.cos(b) * r, y + Math.sin(b) * r, z);
    }
  };

  // The table: a cloth top a little wider than the map, its corners taken off, and a skirt hanging from it.
  const lip = span * 0.07, k = span * 0.04, w = hw + lip, d = hh + lip;
  const top: V[] = [[-w + k, -d, -30], [w - k, -d, -30], [w, -d + k, -30], [w, d - k, -30], [w - k, d, -30], [-w + k, d, -30], [-w, d - k, -30], [-w, -d + k, -30]];
  const slab: number[] = [], skirt: number[] = [], hem: number[] = [];
  fan(slab, top);
  top.forEach((p, i) => {
    const q = top[(i + 1) % top.length], low = -span * 0.09;
    fan(skirt, [p, q, [q[0], q[1], low], [p[0], p[1], low]]);
    hem.push(...p, ...q);
  });
  mesh(slab, CLOTH, 1, false);
  mesh(skirt, 0x061518, 1, false);
  lines(hem, DIM, 0.35);
  // The weave of the cloth.
  const weave: number[] = [];
  for (let i = 0; i < 9000; i++) weave.push((rnd() * 2 - 1) * w, (rnd() * 2 - 1) * d, -28);
  g.add(new Points(geometry(weave), new PointsMaterial({ color: 0x3c6d70, size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0.18, depthWrite: false })));

  // The street plan lying on it: a fine tracery of lots and lanes over the whole sheet.
  const tracery: number[] = [], lanes: number[] = [];
  const cell = span / 40;
  const wet = openWater(m), isWet = (x: number, y: number) => wet.some((s) => x >= s.x && x < s.x + s.size && y >= s.y && y < s.y + s.size);
  for (let i = 0; i < Math.round((2 * hw) / cell); i++) {
    for (let j = 0; j < Math.round((2 * hh) / cell); j++) {
      const x = -hw + i * cell, y = -hh + j * cell;
      if (isWet(x + cx + cell / 2, y + cy + cell / 2)) continue;
      for (let n = 0; n < 3; n++) {
        if (rnd() > 0.5) continue;
        const a = x + rnd() * cell * 0.6, b = y + rnd() * cell * 0.6, u = cell * (0.12 + rnd() * 0.3), v = cell * (0.12 + rnd() * 0.3);
        tracery.push(a, b, -20, a + u, b, -20, a + u, b, -20, a + u, b + v, -20, a + u, b + v, -20, a, b + v, -20, a, b + v, -20, a, b, -20);
      }
      if (rnd() < 0.16) lanes.push(x, y, -20, x + cell, y + (rnd() - 0.5) * cell * 0.3, -20);
      if (rnd() < 0.16) lanes.push(x, y, -20, x + (rnd() - 0.5) * cell * 0.3, y + cell, -20);
    }
  }
  const frame: number[] = [-hw, -hh, -18, hw, -hh, -18, hw, -hh, -18, hw, hh, -18, hw, hh, -18, -hw, hh, -18, -hw, hh, -18, -hw, -hh, -18];
  lines(tracery, DIM, 0.1);
  lines(lanes, DIM, 0.13);
  lines(frame, LINE, 0.35);

  // Roads: a kerb line each side.
  const paving: number[] = [], kerbs: number[] = [];
  for (const f of m.faces) {
    if (f.surface !== 'road' || !inside(f.pts[0][0], f.pts[0][1])) continue;
    const pts = f.pts.map((p) => rel(p[0], p[1], p[2] - m.ground + 2));
    fan(paving, pts);
    if (pts.length === 4) kerbs.push(...pts[0], ...pts[3], ...pts[1], ...pts[2]);
  }
  mesh(paving, FILL, 0.3);
  lines(kerbs, LINE, 0.75);

  const water: number[] = [], ripples: number[] = [];
  for (const s of wet) {
    if (!inside(s.x, s.y)) continue;
    const z = s.z - m.ground - 6;
    fan(water, [rel(s.x, s.y, z), rel(s.x + s.size, s.y, z), rel(s.x + s.size, s.y + s.size, z), rel(s.x, s.y + s.size, z)]);
    ripples.push(...rel(s.x + s.size * 0.2, s.y + s.size / 2, z), ...rel(s.x + s.size * 0.8, s.y + s.size / 2, z));
  }
  mesh(water, WATER, 0.28);
  lines(ripples, WATER, 0.6);

  // What stands: no solid faces, only upright lines close together with the top edge drawn firmly.
  const skin: number[] = [], comb: number[] = [], caps: number[] = [], firm: number[] = [];
  for (const b of m.blocks) {
    if (!inside(b.pts[0][0], b.pts[0][1])) continue;
    const xs = b.pts.map((p) => p[0]), ys = b.pts.map((p) => p[1]);
    const narrow = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (narrow < 24) continue;
    const lo = b.base - m.ground, hi = b.top - m.ground;
    const bottom = b.pts.map((p) => rel(p[0], p[1], lo)), up = b.pts.map((p) => rel(p[0], p[1], hi));
    // (A long thin one is a wall or fence: its top is drawn firmly, so that it stands out.)
    const longest = Math.max(...up.map((p, i) => Math.hypot(up[(i + 1) % up.length][0] - p[0], up[(i + 1) % up.length][1] - p[1])));
    const wall = longest > narrow * 3.5;
    fan(skin, up);
    up.forEach((p, i) => {
      const j = (i + 1) % up.length, q = up[j], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      fan(skin, [bottom[i], bottom[j], q, p]);
      (wall ? firm : caps).push(...p, ...q);
      caps.push(...bottom[i], ...bottom[j]);
      for (let t = 0, step = Math.max(1, Math.round(len / (wall ? 56 : 80))); t < step; t++) {
        const f = t / step;
        comb.push(bottom[i][0] + (bottom[j][0] - bottom[i][0]) * f, bottom[i][1] + (bottom[j][1] - bottom[i][1]) * f, bottom[i][2], p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2]);
      }
    });
  }
  // (A dark body behind the lines, so that the plan and what lies beyond do not show through and muddle the shape.)
  mesh(skin, 0x0a3a40, 0.72, false);
  mesh(skin, FILL, 0.1);
  lines(comb, LINE, 0.34, true);
  lines(caps, LINE, 0.85);
  lines(firm, 0xeafffd, 1);

  const trees: number[] = [];
  for (const t of m.things) {
    if (t.kind !== 'tree' || !inside(t.x, t.y)) continue;
    const [x, y] = rel(t.x, t.y, 0), h = t.h * o.height, r = t.w * 0.4;
    trees.push(x, y, 0, x, y, h);
    for (const at of [0.35, 0.65]) ring(trees, x, y, h * at, r * (1 - at * 0.7), 6);
  }
  lines(trees, DIM, 0.2);

  // Routes, one from each base, lifted over the buildings so that they can be followed.
  for (const route of m.routes ?? []) {
    const path: number[] = [], glow: number[] = [];
    for (let i = 1; i < route.pts.length; i++) {
      const a = route.pts[i - 1], b = route.pts[i];
      path.push(...rel(a[0], a[1], 60), ...rel(b[0], b[1], 60));
      for (const off of [-14, 14]) glow.push(...rel(a[0] + off, a[1], 60), ...rel(b[0] + off, b[1], 60), ...rel(a[0], a[1] + off, 60), ...rel(b[0], b[1] + off, 60));
    }
    // (Plain colour, not light added to light: added up it turns white and the two sides look alike.)
    lines(path, ROUTE[route.tone], 1, false, true);
    lines(glow, ROUTE[route.tone], 0.8, false, true);
  }

  // Capture points: target rings, a marker hanging over each, and a tall fine spire.
  if (o.zones) {
    const targets: number[] = [], posts: number[] = [], hubs: number[] = [];
    for (const z of m.zones) {
      const [x, y] = rel(z.flag[0], z.flag[1], 0);
      const r = Math.max(...z.pts.map((p) => Math.hypot(p[0] - z.flag[0], p[1] - z.flag[1])));
      ring(targets, x, y, 24, r, 48, true);
      ring(targets, x, y, 40, r * 0.36, 28);
      ring(targets, x, y, 48, r * 0.16, 20);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; fan(hubs, [[x, y, 56], [x + Math.cos(a) * r * 0.07, y + Math.sin(a) * r * 0.07, 56], [x + Math.cos(a + 1.05) * r * 0.07, y + Math.sin(a + 1.05) * r * 0.07, 56]]); }
      posts.push(x, y, 0, x, y, span * 0.11);
      ring(targets, x, y, span * 0.11, r * 0.1, 4);
    }
    lines(targets, ZONE, 0.95, true, true);
    lines(posts, ZONE, 0.35, true);
    mesh(hubs, ZONE, 0.9);
  }

  // The two bases: an arrow head standing over each, pointing down at it.
  for (const base of m.bases ?? []) {
    const [x, y] = rel(base.at[0], base.at[1], 0), s = span * 0.028, z = span * 0.055;
    const arrow: number[] = [], edge: number[] = [];
    const tip: V = [x, y, z], l: V = [x - s, y, z + s * 1.3], r: V = [x + s, y, z + s * 1.3], notch: V = [x, y, z + s * 0.7];
    fan(arrow, [tip, l, notch]);
    fan(arrow, [tip, notch, r]);
    edge.push(...tip, ...l, ...l, ...notch, ...notch, ...r, ...r, ...tip);
    ring(edge, x, y, 30, s * 1.4, 24);
    mesh(arrow, ROUTE[base.tone], 0.75);
    lines(edge, ROUTE[base.tone], 1, true, true);
  }

  // Loose bits of the projection: small squares hanging in the air, and a few aerials.
  const bits: number[] = [], aerials: number[] = [];
  for (let i = 0; i < 220; i++) bits.push((rnd() * 2 - 1) * hw, (rnd() * 2 - 1) * hh, 200 + rnd() * rnd() * span * 0.16);
  g.add(new Points(geometry(bits), new PointsMaterial({ color: new Color(LINE), size: 2, sizeAttenuation: false, transparent: true, opacity: 0.25, depthWrite: false })));
  for (let i = 0; i < 22; i++) {
    const x = (rnd() * 2 - 1) * hw * 0.9, y = (rnd() * 2 - 1) * hh * 0.9, z = span * (0.05 + rnd() * 0.08);
    aerials.push(x, y, 0, x + (rnd() - 0.5) * 300, y, z);
  }
  lines(aerials, LINE, 0.09, true);

  // The projector's light: fine streaks falling from one point high above, fading out before they reach the table.
  const apex: V = [0, hh * 0.15, span * 1.25], beam: number[] = [], shade: number[] = [];
  const faint = new Color(LINE);
  for (let i = 0; i < 520; i++) {
    const x = (rnd() * 2 - 1) * hw, y = (rnd() * 2 - 1) * hh;
    const from = 0.04 + rnd() * 0.3, to = from + 0.25 + rnd() * 0.4;
    for (const [t, lit] of [[from, 0.03], [to, 0.2]]) {
      beam.push(x + (apex[0] - x) * t, y + (apex[1] - y) * t, apex[2] * t);
      shade.push(faint.r * lit, faint.g * lit, faint.b * lit);
    }
  }
  const streaks = geometry(beam);
  streaks.setAttribute('color', new Float32BufferAttribute(shade, 3));
  g.add(new LineSegments(streaks, new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.17, depthWrite: false, blending: AdditiveBlending })));
  return g;
}
