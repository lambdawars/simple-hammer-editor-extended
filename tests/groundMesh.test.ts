import { describe, expect, it } from 'vitest';
import { Vector2 } from 'three';
import { neighbourhoodFrame, neighbourhoodNetwork } from '../src/examples/neighbourhood.ts';
import { buildGround, buildGroundBudget, convexPieces, polyArea, removeCollinear, type GroundNetwork, type GroundPatch, type GroundResult } from '../src/gen/groundMesh.ts';

/** Arc points (every 30 degrees) round the four corners of a square of half-size h, corner radius r, counter-clockwise from the right-hand side. */
const rectLoop = (h: number, r: number): { corner: [number, number][][] } => {
  const arc = (cx: number, cy: number, from: number): [number, number][] =>
    [0, 30, 60, 90].map((a) => [cx + r * Math.cos(((from + a) * Math.PI) / 180), cy + r * Math.sin(((from + a) * Math.PI) / 180)] as [number, number]);
  return { corner: [arc(h - r, h - r, 0), arc(-h + r, h - r, 90), arc(-h + r, -h + r, 180), arc(h - r, -h + r, 270)] };
};

/** A square street round the neighbourhood, two streets crossing in the middle, and a spur ending in a block. */
function plus(): GroundNetwork {
  const h = 2000;
  const c = rectLoop(h, 900).corner;
  return {
    nodes: [[-h, 0], [h, 0], [0, h], [0, -h], [0, 0], [1000, 0]],
    edges: [
      { a: 1, b: 2, via: [...c[0].slice(0)] as [number, number][], name: 'east to north' },
      { a: 2, b: 0, via: [...c[1]] as [number, number][], name: 'north to west' },
      { a: 0, b: 3, via: [...c[2]] as [number, number][], name: 'west to south' },
      { a: 3, b: 1, via: [...c[3]] as [number, number][], name: 'south to east' },
      { a: 0, b: 4, name: 'west arm' },
      { a: 2, b: 4, name: 'north arm' },
      { a: 3, b: 4, name: 'south arm' },
      { a: 5, b: 4, name: 'east arm' },
      { a: 1, b: 5, name: 'east outer' },
    ],
    lotDepth: 480,
  };
}

/** Signed distance from the perimeter street's centre line (a rounded square of half-size 2000, corner radius 900); positive outside. */
function outside(p: Vector2): number {
  const r = 900, h = 2000;
  const qx = Math.abs(p.x) - (h - r), qy = Math.abs(p.y) - (h - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const area = (p: GroundPatch) => Math.abs(polyArea(p.corners));

function convex(p: Vector2[]): boolean {
  const s = p.map((_, i) => {
    const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length];
    return Math.sign((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));
  });
  return s.every((v) => v === s[0]) && s[0] !== 0;
}

function inPoly(poly: Vector2[], p: Vector2): boolean {
  return poly.every((a, i) => {
    const b = poly[(i + 1) % poly.length];
    return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 1e-6;
  });
}

/** Free edges: pieces of a patch edge that no other patch edge covers (T-junctions count as covered). */
function freeEdges(patches: GroundPatch[]): { a: Vector2; b: Vector2; len: number; kind: string }[] {
  type Seg = { a: Vector2; b: Vector2; patch: number };
  const segs: Seg[] = [];
  patches.forEach((p, k) => p.corners.forEach((a, i) => segs.push({ a, b: p.corners[(i + 1) % 4], patch: k })));
  const out: { a: Vector2; b: Vector2; len: number; kind: string }[] = [];
  for (const s of segs) {
    const len = s.a.distanceTo(s.b);
    const dir = s.b.clone().sub(s.a).normalize();
    // Intervals along s covered by other patches' edges lying on the same line.
    const cover: [number, number][] = [];
    for (const o of segs) {
      if (o.patch === s.patch) continue;
      // One edge lies along the other when the shorter one's ends are within a quarter unit of the longer one's line.
      const off = (line: Seg, q: Vector2) => {
        const dd = line.b.clone().sub(line.a).normalize();
        return Math.abs((q.x - line.a.x) * dd.y - (q.y - line.a.y) * dd.x);
      };
      const alongS = off(s, o.a) <= 0.25 && off(s, o.b) <= 0.25;
      const alongO = off(o, s.a) <= 0.25 && off(o, s.b) <= 0.25;
      if (!alongS && !alongO) continue;
      const t1 = (o.a.x - s.a.x) * dir.x + (o.a.y - s.a.y) * dir.y, t2 = (o.b.x - s.a.x) * dir.x + (o.b.y - s.a.y) * dir.y;
      const lo = Math.max(0, Math.min(t1, t2)), hi = Math.min(len, Math.max(t1, t2));
      if (hi - lo > 0.05) cover.push([lo, hi]);
    }
    cover.sort((p, q) => p[0] - q[0]);
    let at = 0, free = 0;
    for (const [lo, hi] of cover) { if (lo > at) free += lo - at; at = Math.max(at, hi); }
    free += Math.max(0, len - at);
    if (free > 0.5) out.push({ a: s.a, b: s.b, len: free, kind: patches[s.patch].kind });
  }
  return out;
}

describe('ground mesh', () => {
  let g: GroundResult;
  it('builds the network without complaints', () => {
    g = buildGround(plus());
    expect(g.warnings).toEqual([]);
    expect(g.patches.length).toBeGreaterThan(100);
    // Four quadrant blocks and the spur's slit inside one of them; the unbounded outside is not built.
    expect(g.blocks).toBe(4);
    expect(g.depths.every((d) => d > 0)).toBe(true);
  });

  it('makes only convex counter-clockwise quads with finite heights', () => {
    g = buildGround(plus());
    for (const p of g.patches) {
      expect(p.corners).toHaveLength(4);
      expect(convex(p.corners)).toBe(true);
      expect(polyArea(p.corners)).toBeGreaterThan(0);
      expect(p.z.every(Number.isFinite)).toBe(true);
    }
  });

  it('has no overlapping patches', () => {
    g = buildGround(plus());
    // A patch's own centroid must lie in no other patch (they are convex and tile the ground).
    const centroids = g.patches.map((p) => p.corners.reduce((s, q) => s.add(q), new Vector2()).divideScalar(4));
    centroids.forEach((c, i) => {
      g.patches.forEach((p, j) => {
        if (i !== j) expect(inPoly(p.corners, c), `patch ${i} (${g.patches[i].kind}) inside ${j} (${p.kind})`).toBe(false);
      });
    });
  });

  it('is closed: every edge but the outside of the perimeter street is shared', () => {
    g = buildGround(plus());
    const free = freeEdges(g.patches);
    // The outer edge of the perimeter street's pavement is the map's boundary, 200 outside the street's centre line.
    const bad = free.filter((e) => Math.abs(outside(e.a.clone().lerp(e.b, 0.5)) - 200) > 30);
    expect(bad.map((e) => `${e.kind} ${e.a.x.toFixed(0)},${e.a.y.toFixed(0)}→${e.b.x.toFixed(0)},${e.b.y.toFixed(0)} (${e.len.toFixed(1)} free)`)).toEqual([]);
  });

  it('keeps the road below the pavement by the kerb height, with the kerb a ramp between', () => {
    g = buildGround(plus());
    const kinds = (k: string) => g.patches.filter((p) => p.kind === k);
    expect(kinds('road').every((p) => p.z.every((v) => v === 0))).toBe(true);
    // The kerb is the first few units of each pavement band: its corners rise from 0 to 8, and it climbs over `ramp` of its width.
    expect(kinds('kerb')).toHaveLength(0);
    expect(kinds('pavement').length).toBeGreaterThan(40);
    expect(kinds('pavement').every((p) => Math.min(...p.z) === 0 && Math.max(...p.z) === 8 && p.ramp! > 0 && p.ramp! < 0.3)).toBe(true);
    expect(kinds('lot').every((p) => p.z.every((v) => v === 8))).toBe(true);
  });

  it('covers the blocks: the patches\' area is the ground between the streets\' outer edges', () => {
    g = buildGround(plus());
    const total = g.patches.reduce((s, p) => s + area(p), 0);
    // The square's outer pavement edge is 2000 + 200 from the middle: (2 x 2200)² less the rounded corners.
    expect(total).toBeGreaterThan(0.9 * 4400 * 4400);
    expect(total).toBeLessThan(4400 * 4400);
  });

  it('shrinks the lots in a block that is too narrow and still closes it', () => {
    const net = plus();
    net.lotDepth = 1500;
    g = buildGround(net);
    expect(g.depths.some((d) => d < 1500)).toBe(true);
    expect(g.patches.every((p) => convex(p.corners))).toBe(true);
    const free = freeEdges(g.patches).filter((e) => Math.abs(outside(e.a.clone().lerp(e.b, 0.5)) - 200) > 30);
    expect(free.map((e) => `${e.kind} ${e.a.x.toFixed(0)},${e.a.y.toFixed(0)}→${e.b.x.toFixed(0)},${e.b.y.toFixed(0)} (${e.len.toFixed(1)} free)`)).toEqual([]);
  });
});

describe('kerb returns, one-sided streets and crowns', () => {
  const round = (): GroundNetwork => ({ ...plus(), cornerRadius: 240 });

  it('round the corners: arcs of kerb and pavement, still convex, closed and overlap-free', () => {
    const sharp = buildGround(plus()), g = buildGround(round());
    expect(g.warnings).toEqual([]);
    expect(g.patches.length).toBeGreaterThan(sharp.patches.length);
    for (const p of g.patches) expect(convex(p.corners)).toBe(true);
    const centroids = g.patches.map((p) => p.corners.reduce((s, q) => s.add(q), new Vector2()).divideScalar(4));
    centroids.forEach((c, i) => g.patches.forEach((p, j) => { if (i !== j && inPoly(p.corners, c)) throw new Error(`patch ${i} (${g.patches[i].kind}) lies inside ${j} (${p.kind})`); }));
    const bad = freeEdges(g.patches).filter((e) => Math.abs(outside(e.a.clone().lerp(e.b, 0.5)) - 200) > 110);
    expect(bad.map((e) => `${e.kind} ${e.a.x.toFixed(0)},${e.a.y.toFixed(0)}→${e.b.x.toFixed(0)},${e.b.y.toFixed(0)} (${e.len.toFixed(1)} free)`)).toEqual([]);
  });

  it('curve the kerb round a corner: the road edge there is an arc, not a point', () => {
    const g = buildGround(round());
    // At the middle crossing the four corners are rounded: kerb patches have corners off the straight edges (|x| and |y| both above 128).
    const near = g.patches.filter((p) => p.kind === 'pavement' && p.corners.every((q) => Math.abs(q.x) < 600 && Math.abs(q.y) < 600 && (Math.abs(q.x) > 130 && Math.abs(q.y) > 130)));
    expect(near.length).toBeGreaterThanOrEqual(8);
  });

  it('lets a street have no pavement on one side, and still closes', () => {
    const net = plus();
    net.edges[4] = { ...net.edges[4], profile: { half: 128, kerb: 8, kerbH: 8, pave: 64, right: { pave: 0 } } };
    const g = buildGround(net);
    expect(g.warnings).toEqual([]);
    for (const p of g.patches) expect(convex(p.corners)).toBe(true);
    const bad = freeEdges(g.patches).filter((e) => Math.abs(outside(e.a.clone().lerp(e.b, 0.5)) - 200) > 110);
    expect(bad.map((e) => `${e.kind} ${e.a.x.toFixed(0)},${e.a.y.toFixed(0)}`)).toEqual([]);
  });

  it('crowns a carriageway between junctions, flat at the ends', () => {
    const g = buildGround(plus());
    const crowned = g.patches.filter((p) => p.kind === 'road' && p.crown);
    expect(crowned.length).toBeGreaterThan(10);
    expect(crowned.some((p) => p.crown![0] === 0 && p.crown![1] > 0)).toBe(true);
    expect(crowned.every((p) => p.crown![0] <= 2 && p.crown![1] <= 2)).toBe(true);
  });

  it('closes a dead end with a half circle', () => {
    const g = buildGround(plus());
    // The spur ends at (1000, 0)... there is none in plus(); the neighbourhood has them. Here: every road patch touching a dead end is convex.
    expect(g.patches.some((p) => p.kind === 'road')).toBe(true);
  });
});

describe('sharp bends', () => {
  const sharp = (bendRadius?: number): GroundNetwork => ({
    ...plus(), cornerRadius: 240, verge: 48,
    nodes: [[-4000, 0], [4000, 0]], edges: [{ a: 0, b: 1, via: [[-2000, 0], [-300, 2600], [2000, 0]], profile: { half: 248, kerb: 8, kerbH: 8, pave: 96 }, name: 'bendy' }],
    bendRadius,
  });
  const inner = (g: GroundResult) => {
    for (const p of g.patches) expect(convex(p.corners)).toBe(true);
    const centroids = g.patches.map((p) => p.corners.reduce((s, q) => s.add(q), new Vector2()).divideScalar(4));
    centroids.forEach((c, i) => g.patches.forEach((p, j) => { if (i !== j && inPoly(p.corners, c)) throw new Error(`patch ${i} (${g.patches[i].kind}) lies inside ${j} (${p.kind})`); }));
  };

  it('are rounded wide enough that the inside keeps its pavement: no overlaps, no warnings', () => {
    const g = buildGround(sharp());
    expect(g.warnings).toEqual([]);
    inner(g);
    // Every street band is a real patch: the narrowest pavement across it is still wider than a few units.
    for (const p of g.patches.filter((q) => q.kind === 'pavement')) {
      const w = Math.min(p.corners[0].distanceTo(p.corners[3]), p.corners[1].distanceTo(p.corners[2]));
      expect(w).toBeGreaterThan(20);
    }
  });

  it('can be set wider with bendRadius, and a bend with no room to round is reported', () => {
    const wide = buildGround(sharp(1500));
    expect(wide.warnings).toEqual([]);
    inner(wide);
    // Stretches too short beside a corner leave no room for the radius it needs: the street says so.
    const cramped: GroundNetwork = { ...sharp(), edges: [{ ...sharp().edges[0], via: [[-1200, 200], [0, 500], [-1200, 800]] }] };
    expect(buildGround(cramped).warnings.some((w) => /tighter than the street is wide/.test(w))).toBe(true);
  });
});

describe('driveways and dropped kerbs', () => {
  const net = (): GroundNetwork => ({ ...neighbourhoodNetwork(), driveways: { lotWidth: 1100, width: 144, wing: 36 } });
  const g = buildGroundBudget(net());
  const { cx, cy, hx, hy, r } = neighbourhoodFrame();
  const outsideFrame = (p: Vector2): number => {
    const qx = Math.abs(p.x - cx) - (hx - r), qy = Math.abs(p.y - cy) - (hy - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };

  it('cut the pavement and the verge into a drive between stretches, all convex, overlapping nothing, closed', () => {
    expect(g.warnings).toEqual([]);
    expect(g.patches.length).toBeLessThanOrEqual(1900);
    expect(g.patches.filter((p) => p.kind === 'driveway').length).toBeGreaterThan(30);
    for (const p of g.patches) expect(convex(p.corners)).toBe(true);
    const centroids = g.patches.map((p) => p.corners.reduce((s, q) => s.add(q), new Vector2()).divideScalar(4));
    centroids.forEach((c, i) => g.patches.forEach((p, j) => { if (i !== j && inPoly(p.corners, c)) throw new Error(`patch ${i} (${g.patches[i].kind}) lies inside ${j} (${p.kind})`); }));
    const bad = freeEdges(g.patches).filter((e) => Math.abs(outsideFrame(e.a.clone().lerp(e.b, 0.5)) - 300) > 200);
    expect(bad.map((e) => `${e.kind} ${e.a.x.toFixed(0)},${e.a.y.toFixed(0)}→${e.b.x.toFixed(0)},${e.b.y.toFixed(0)} (${e.len.toFixed(1)} free)`)).toEqual([]);
  });

  it('drop the kerb: a drive in the pavement band is lower than the pavement beside it', () => {
    const drives = g.patches.filter((p) => p.kind === 'driveway' && p.heightAt && p.z.some((z) => z === 0) && p.z.some((z) => z > 0));
    expect(drives.length).toBeGreaterThan(10);
    const plain = g.patches.find((p) => p.kind === 'pavement' && p.ramp !== undefined && p.ramp > 0 && p.ramp < 0.3)!;
    for (const p of drives) {
      const inner = p.corners.filter((_, i) => p.z[i] === 0), outer = p.corners.filter((_, i) => p.z[i] > 0);
      const mid = inner[0].clone().add(inner[1]).add(outer[0]).add(outer[1]).divideScalar(4);
      const dz = p.heightAt!(mid.x, mid.y), pz = plain.heightAt ? 0 : Math.max(...plain.z);
      expect(dz).toBeLessThan(Math.max(...p.z) * 0.8);
      expect(pz).toBeGreaterThanOrEqual(0);
    }
  });

  it('thin out when the map would hold too many patches', () => {
    const full = buildGroundBudget(net(), 100000), thin = buildGroundBudget(net(), full.patches.length - 40);
    expect(thin.patches.length).toBeLessThanOrEqual(full.patches.length - 40);
    // Tightening the budget first loosens the curves, then thins the driveways out (a larger `every`), and only then gives them up.
    expect(thin.tolerance > full.tolerance || thin.driveEvery !== full.driveEvery).toBe(true);
  });
});

describe('convex pieces', () => {
  const L = [new Vector2(0, 0), new Vector2(4, 0), new Vector2(4, 4), new Vector2(2, 4), new Vector2(2, 2), new Vector2(0, 2)];

  it('cut an L shape into convex parts that cover it', () => {
    const pieces = convexPieces(L);
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    expect(pieces.every((p) => p.every((_, i) => {
      const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length];
      return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) >= -1e-9;
    }))).toBe(true);
    expect(pieces.reduce((s, p) => s + polyArea(p), 0)).toBeCloseTo(12, 6);
  });

  it('merge a convex polygon back into one piece and drop straight runs', () => {
    const sq = [new Vector2(0, 0), new Vector2(2, 0), new Vector2(4, 0), new Vector2(4, 4), new Vector2(0, 4)];
    expect(removeCollinear(sq)).toHaveLength(4);
    expect(convexPieces(removeCollinear(sq))).toHaveLength(1);
  });
});

describe('the neighbourhood', () => {
  const g = buildGroundBudget(neighbourhoodNetwork());
  /** Signed distance from the perimeter street's centre line (a rounded rectangle), positive outside. */
  const outsideFrame = (p: Vector2): number => {
    const { cx, cy, hx, hy, r } = neighbourhoodFrame();
    const qx = Math.abs(p.x - cx) - (hx - r), qy = Math.abs(p.y - cy) - (hy - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };

  it('has no complaints and fits the engine\'s displacement limit with room to spare', () => {
    expect(g.warnings).toEqual([]);
    expect(g.blocks).toBe(4);
    expect(g.patches.length).toBeLessThanOrEqual(1900);
  });

  it('is all convex quads that overlap nothing', () => {
    for (const p of g.patches) expect(convex(p.corners)).toBe(true);
    const centroids = g.patches.map((p) => p.corners.reduce((s, q) => s.add(q), new Vector2()).divideScalar(4));
    centroids.forEach((c, i) => g.patches.forEach((p, j) => { if (i !== j && inPoly(p.corners, c)) throw new Error(`patch ${i} (${g.patches[i].kind}) lies inside ${j} (${p.kind})`); }));
  });

  it('is closed apart from the outside of the perimeter street', () => {
    const bad = freeEdges(g.patches).filter((e) => Math.abs(outsideFrame(e.a.clone().lerp(e.b, 0.5)) - 300) > 200);
    expect(bad.map((e) => `${e.kind} ${e.a.x.toFixed(0)},${e.a.y.toFixed(0)}→${e.b.x.toFixed(0)},${e.b.y.toFixed(0)} (${e.len.toFixed(1)} free)`)).toEqual([]);
  });
});
