import { Vector2, Vector3 } from 'three';
import { centreline, smoothLine } from './roads.ts';

/**
 * A neighbourhood's ground as displacement quads that share their edges: streets, junctions, the lots beside them and
 * the blocks between. Nothing is painted and nothing overlaps; every patch is a flat-based quad whose four corners are
 * points other patches use too, so the surface is closed.
 *
 * Streets are edges of a graph (nodes are junctions and dead ends). Across an edge the ground is made of bands that
 * each become their own patches (and so their own full-resolution textures): the carriageway, the kerb (a ramp), the
 * pavement and then a lot band reaching back from the pavement; each side may have its own kerb and pavement widths (or
 * none). Where streets meet, the bands of neighbouring streets end where their matching offset lines meet and the road
 * between the streets' ends is a polygon cut into quads; with a kerb-return radius the corners are arcs, each band
 * curving round it. A dead end is closed by a half circle of bands. The blocks between the streets are the faces of the
 * graph: the back line of their lot bands encloses a polygon that is cut into convex pieces, and each piece into quads,
 * which meet the lots along collinear edges at one height.
 */

export interface SideProfile {
  /** Kerb and pavement widths on this side, overriding the profile's. */
  kerb?: number;
  pave?: number;
  /** A sidewalk of this width painted on as overlays over the lot's own ground (see `sidewalk` below); 0: none on this side. */
  sidewalk?: number;
}

export interface GroundProfile {
  /** Half the carriageway. */
  half: number;
  /** Kerb width and height (the kerb is a ramp from the road up to the pavement). */
  kerb: number;
  kerbH: number;
  pave: number;
  /**
   * A sidewalk made of overlays instead of pavement patches (`pave` is then 0): a strip of this width along the kerb's outer
   * edge on the ground at pavement height, with its own soft, irregular edge into the lawn. It saves a band of patches
   * along every street, and the overlays are made by `groundDetail.ts`.
   */
  sidewalk?: number;
  /** Either side of the street (seen in the direction a to b) may differ: no pavement, a wider one. */
  left?: SideProfile;
  right?: SideProfile;
}

export const defaultProfile = (): GroundProfile => ({ half: 128, kerb: 8, kerbH: 8, pave: 64 });

/** How worn a street is: it picks the road's materials, how faded its markings are and how much the detail tool adds. */
export type Condition = 'new' | 'worn' | 'poor';

export type CentreMarking = 'dash' | 'double' | 'solid' | 'none';

/** The paint and wear on the roads: centre lines, crosswalks and manholes, and large soft marks by each street's condition. */
export interface DetailConfig {
  /** Lines and crosswalks (default on). */
  paint?: boolean;
  /** Dirt along the gutters and cracks on the road: 0 none, 1 as the street's condition says, more is worse. */
  wear?: number;
  drains?: boolean;
  manholes?: boolean;
  seed?: number;
}

/** What a lot is for (a lot is a parcel along a street or a block's middle: see lotParcels.ts). Parks, plazas and parking have no driveway. */
export type LotType = 'house' | 'yard' | 'park' | 'plaza' | 'parking' | 'empty';
export const LOT_TYPE_NO_DRIVEWAY: ReadonlySet<LotType> = new Set<LotType>(['park', 'plaza', 'parking']);

/** A capture zone: a convex outline (counter-clockwise) and the flag inside it. `id` stays with the zone; it is never reused while the zone exists. */
export interface ZoneDef {
  id: number;
  name?: string;
  flag: [number, number];
  poly: [number, number][];
}

/** What is set on one lot (only lots that were given something have an entry; `at` is where it was, to find it again after a rebuild). */
export interface LotSettings {
  at: [number, number];
  type?: LotType;
  name?: string;
  /** false: no driveway to this lot. */
  driveway?: boolean;
  /** What stands on each side of the lot: a key of `FENCE_MODELS` or `brush:` and a key of `FENCE_STYLES` (fences.ts). */
  walls?: { front?: string; left?: string; right?: string; back?: string };
  /** The uids of the fences built for the walls, and the lot shape they were built for (they are rebuilt when it changes). */
  fences?: string[];
  wallSig?: string;
  /** The height of the lot's brush walls (none: each style's own). */
  wallHeight?: number;
  /** This lot's own depth, back from the pavement (none: as deep as the lot ground goes). */
  depth?: number;
  /** Older maps: one style for the sides and back, and one fence. */
  boundary?: string;
  fence?: string;
  /** The uid of the house the lot's tools built, to rebuild or remove it. */
  house?: string;
}

/** The distance along a street, from its first end, of the middle of lot slot `n` on a side (the right side's lots are offset half a lot). */
export const lotSlot = (n: number, side: 'L' | 'R', lotW: number): number => 450 + (n + 0.5) * lotW + (side === 'R' ? lotW * 0.5 : 0);

/** A lot's stretch of a street side: its number, where it starts and ends along the street, and its middle. */
export interface LotStretch { n: number; a0: number; a1: number; mid: number }

/** The lots' stretches along one side of a street `total` long: between the boundaries set by hand, else even slots of `lotW`. */
export function lotStretches(cuts: number[] | undefined, side: 'L' | 'R', lotW: number, total: number): LotStretch[] {
  const out: LotStretch[] = [];
  if (cuts) {
    for (let n = 0; n + 1 < cuts.length; n++) {
      const a0 = Math.max(300, cuts[n]), a1 = Math.min(cuts[n + 1], total - 300);
      if (a1 - a0 >= 160) out.push({ n, a0, a1, mid: (a0 + a1) / 2 });
    }
    return out;
  }
  for (let n = 0; ; n++) {
    // A slot is there while its middle is 450 from the street's end; its ends stay clear of the junctions.
    const mid = lotSlot(n, side, lotW), a0 = Math.max(300, mid - lotW / 2), a1 = Math.min(mid + lotW / 2, total - 300);
    if (mid > total - 450) return out;
    if (a1 - a0 >= lotW * 0.4) out.push({ n, a0, a1, mid });
  }
}

/** What the street dressing lays (see streetDress.ts). A street's own settings override the network's. */
export type DressKind = 'lamp' | 'tree' | 'bush' | 'car' | 'bin' | 'bench';
export interface DressConfig {
  /** A multiplier on everything (1: the default mix, 0: nothing). */
  amount?: number;
  seed?: number;
  /** Which side(s) of the street get props. */
  sides?: 'both' | 'left' | 'right';
  /** Per kind: a multiplier on how many (0 or `off`: none) and the models to choose from instead of the defaults. */
  kinds?: Partial<Record<DressKind, { amount?: number; off?: boolean; models?: string[] }>>;
}

export interface GroundEdge {
  /** Lot boundaries set by hand, per side, as distances along the street (none: even slots of the lot width). */
  lotCuts?: { L?: number[]; R?: number[] };
  /** Street dressing for this street, over the network's. */
  dress?: DressConfig;
  /** The standard size it was made from (`streetWidths.ts`), for the panel. */
  size?: string;
  a: number;
  b: number;
  /** Points the street passes through between its two nodes (the curve is smooth through them). */
  via?: [number, number][];
  profile?: GroundProfile;
  name?: string;
  condition?: Condition;
  /** Stretches of the street (distances along it from node a) that were resurfaced or left to wear differently from the rest. */
  repaves?: { from: number; to: number; condition?: Condition }[];
  /** The paint on the road (see `groundDetail.ts`): the centre line (default: dashes), lines along both kerbs, crosswalks at junctions. */
  centre?: CentreMarking;
  edgeLines?: boolean;
  crosswalks?: boolean;
}

export interface GroundNetwork {
  /** Junctions and ends; a third number is that junction's kerb-return radius (default `cornerRadius`; 0: square corners). */
  nodes: ([number, number] | [number, number, number])[];
  edges: GroundEdge[];
  /** How far the lot bands reach back from the pavements (shrunk where a block is too narrow). */
  lotDepth?: number;
  /**
   * Width of the verge: the strip of each lot band beside the pavement (default 48, 0: none). It is a displacement of its
   * own, narrow, so the ground's paint changes over a few units there, and painting beside a sidewalk stays in the strip.
   */
  verge?: number;
  /**
   * How much higher the lots lie than the pavement (default 0): the ground rises from the pavement's edge by this much, smoothly
   * (a smoothstep, flat at both ends), over `riseWidth` units, and stays up beyond. A lot a little above the street reads as a
   * front lawn.
   */
  lotRise?: number;
  riseWidth?: number;
  /**
   * Driveways along the streets, one to a lot: the kerb drops to the road across it (flaring in and out over `wing` units), the
   * pavement and the verge are the driveway's concrete there, so the straight kerb is broken up the way a real street's is.
   * `lotWidth` is the spacing along a street side (the side's driveways alternate with the other's); `every` keeps one slot in n
   * (the budget loop thins them when the map would hold too many patches).
   */
  driveways?: { lotWidth?: number; width?: number; wing?: number; every?: number };
  /** Longest chord of a street's centre line (lots and bands are cut at the chords' ends). */
  chord?: number;
  /** How far a chord may stray from the curve. */
  tolerance?: number;
  /** Kerb-return radius at junctions (to the carriageway's edge). */
  cornerRadius?: number;
  /** How much higher the middle of a carriageway is than its edges. */
  crown?: number;
  /** Street dressing for the whole network. */
  dress?: DressConfig;
  /** The width of a lot along a street (default: the driveways', else 1100). */
  lotWidth?: number;
  /** What was set on individual lots, by lot id (`edge:side:slot`, or `core:x:y` for a block's middle). */
  lots?: Record<string, LotSettings>;
  /** Capture areas an older network kept in itself (they are kept in the map now: see captureStore.ts). */
  zones?: ZoneDef[];
  /** The paint and wear on the roads (overlays: see groundDetail.ts). */
  detail?: DetailConfig;
  /** The road and pavement textures (a preset of `SURFACES` in groundBuild.ts; default: the city's). */
  surface?: string;
  /** Textures picked by hand for single surfaces (they replace the preset's), as game material names; see `TextureRole`. */
  textures?: Partial<Record<TextureRole, string>>;
  /** How much larger (above 1) or smaller a texture is drawn than by default, per surface (unset: 1). */
  texScale?: Partial<Record<TextureRole, number>>;
  /** Dirt worn into the grass along the pavement's edge, 0 (none) to 1 (strong): the lawn's blend texture shows through. */
  edgeWear?: number;
  /**
   * The tightest radius a street's bend may have along its centre line (0 or unset: a street's own width, pavements and kerbs plus a
   * margin, so the inside of the bend keeps a pavement). Sharper bends the street is drawn through are rounded to it.
   */
  bendRadius?: number;
}

/** The surfaces whose texture and size can be chosen: the road, the kerb, the pavement, driveways, and the lawn and lot ground. */
export type TextureRole = 'road' | 'kerb' | 'pavement' | 'driveway' | 'lot';

export type PatchKind = 'road' | 'kerb' | 'pavement' | 'lot' | 'verge' | 'core' | 'driveway';

export interface GroundPatch {
  kind: PatchKind;
  /** Four corners, counter-clockwise from above. */
  corners: Vector2[];
  /** Height at each corner; the patch's heights are interpolated between them. */
  z: number[];
  /** The street edge it belongs to, or -1 (a junction's road, a block's core). */
  edge: number;
  /** Direction along the street at the patch, for its texture. */
  along: Vector2;
  /** For street bands: how far along the street the patch's first row is, and the centre line's point there. */
  arc?: number;
  centre?: Vector2;
  /** Where a lot's, verge's or block's ground lies at a point: the ground's height there (its corners' `z` are this at the corners). */
  heightAt?: (x: number, y: number) => number;
  /** How worn the surface is here (street bands and junction roads). */
  condition?: Condition;
  /**
   * A pavement patch that also holds the kerb: the share (0 to 1) of its width, from the road's edge, over which it climbs to
   * its full height (its corners say the heights as if it rose evenly across).
   */
  ramp?: number;
  /** A pavement band on a side that has no pavement: it is the lot's grass (still raised from the road by the kerb ramp). */
  bare?: boolean;
  /** A lot or verge patch whose first two corners lie along the pavement (the row the grass starts from). */
  front?: boolean;
  /** A carriageway's crown: how high the middle is above its edges at the patch's first and second row (the corners are in row order). */
  crown?: [number, number];
}

/** A sidewalk strip made of overlays: the line it runs along, the kerb's edge beside it and its width. */
export interface SidewalkLine {
  edge: number;
  /** The middle of the strip, and the kerb edge it starts from (same number of points, pairwise across the strip). */
  points: Vector2[];
  inner: Vector2[];
  width: number;
  /** Height of the ground it lies on. */
  z: number;
}

/** A street as built: the rows its bands run between, for the markings. */
export interface StreetInfo {
  edge: number;
  name: string;
  condition: Condition;
  /** Resurfaced stretches (distances from the street's first end) and the condition each has. */
  repaves: { from: number; to: number; condition: Condition }[];
  half: number;
  /** Rows from one end to the other: the centre line and the carriageway's two edges. */
  rows: { C: Vector2; L: Vector2; R: Vector2 }[];
}

/** One street's end at a junction. */
export interface Arm {
  node: number;
  edge: number;
  /** Where the centre line crosses the end of the road, the direction away from the junction, and the road's edges there. */
  at: Vector2;
  dir: Vector2;
  left: Vector2;
  right: Vector2;
  half: number;
}

export interface GroundResult {
  patches: GroundPatch[];
  /** Blocks (faces of the street graph) the lots and cores were made for. */
  blocks: number;
  /** The lot depth each block got (0: none fit). */
  depths: number[];
  warnings: string[];
  /** Why the deeper lot depths were turned down, block by block. */
  notes: string[];
  streets: StreetInfo[];
  arms: Arm[];
  sidewalks: SidewalkLine[];
  /** The pavement's outer edge round each block. */
  frontages: Vector2[][];
}

// --- Small geometry ---------------------------------------------------------------------------------------------

const v2 = (x: number, y: number) => new Vector2(x, y);
const cross2 = (o: Vector2, a: Vector2, b: Vector2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

export function polyArea(p: Vector2[]): number {
  let s = 0;
  p.forEach((a, i) => { const b = p[(i + 1) % p.length]; s += a.x * b.y - b.x * a.y; });
  return s / 2;
}

/** The line offset sideways by `d` (positive: to the left), mitred at the joints. */
function offsetPoly(pts: Vector2[], d: number): Vector2[] {
  const n = pts.length;
  const normal = (i: number) => {
    const dir = pts[i + 1].clone().sub(pts[i]).normalize();
    return v2(-dir.y, dir.x);
  };
  return pts.map((p, i) => {
    if (i === 0) return p.clone().addScaledVector(normal(0), d);
    if (i === n - 1) return p.clone().addScaledVector(normal(n - 2), d);
    const n1 = normal(i - 1), n2 = normal(i);
    const m = n1.clone().add(n2).normalize();
    const k = Math.min(3, 1 / Math.max(0.35, m.dot(n2)));
    return p.clone().addScaledVector(m, d * k);
  });
}

function segX(p: Vector2, q: Vector2, r: Vector2, s: Vector2): { t: number; u: number } | null {
  const d1 = q.clone().sub(p), d2 = s.clone().sub(r);
  const den = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(den) < 1e-9) return null;
  const w = r.clone().sub(p);
  const t = (w.x * d2.y - w.y * d2.x) / den, u = (w.x * d1.y - w.y * d1.x) / den;
  const e = 1e-7;
  return t >= -e && t <= 1 + e && u >= -e && u <= 1 + e ? { t, u } : null;
}

interface PolyHit { p: Vector2; ia: number; ib: number }

/** The first crossing of two lines that both start at a node: the one with the smallest sum of positions along them. */
function polyX(a: Vector2[], b: Vector2[]): PolyHit | null {
  let best: (PolyHit & { key: number }) | null = null;
  for (let i = 0; i + 1 < a.length; i++) {
    for (let j = 0; j + 1 < b.length; j++) {
      const h = segX(a[i], a[i + 1], b[j], b[j + 1]);
      if (!h) continue;
      const key = i + h.t + j + h.u;
      if (!best || key < best.key) best = { p: a[i].clone().lerp(a[i + 1], h.t), ia: i, ib: j, key };
    }
  }
  return best;
}

/** Whether two segments properly cross (not merely touch). */
function cross(a: Vector2, b: Vector2, c: Vector2, d: Vector2): boolean {
  const d1 = cross2(a, b, c), d2 = cross2(a, b, d), d3 = cross2(c, d, a), d4 = cross2(c, d, b);
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}

function simple(poly: Vector2[]): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (cross(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n])) return false;
    }
  }
  return true;
}

function inside(poly: Vector2[], p: Vector2): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

function convexQuad(q: Vector2[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross2(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
    // A corner that is all but straight would come out of the brush as a three-cornered face.
    if (Math.abs(c) < 1e-4 * q[i].distanceTo(q[(i + 1) % 4]) * q[(i + 1) % 4].distanceTo(q[(i + 2) % 4])) return false;
    const s = Math.sign(c);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

// --- The graph --------------------------------------------------------------------------------------------------

/** No kerb is narrower than this: a vertical step between the road and the pavement would be a hole. */
const MIN_KERB = 6;
/** A side without a pavement keeps this much of one, in the lot's own grass: bands that tapered to nothing would be triangles. */
const MIN_PAVE = 10;
/** Segments in the half circle that closes a dead end (and in a kerb return, per 90 degrees). */
const CAP_SEGMENTS = 6;

interface Geo {
  edge: GroundEdge;
  kerbH: number;
  half: number;
  /** Level distances from the centre line on each side: carriageway edge, kerb outer edge, pavement outer edge. */
  lvL: number[];
  lvR: number[];
  /** Whether each side has no real pavement (its band is grass, flat at the pavement's height). */
  bareL: boolean;
  bareR: boolean;
  /** The overlay sidewalk's width on each side (0: none). */
  swL: number;
  swR: number;
  pts: Vector2[];
  left: Vector2[][];
  right: Vector2[][];
}

interface Half {
  id: number;
  edge: number;
  /** 0: from a to b, 1: from b to a. */
  dir: 0 | 1;
  from: number;
  to: number;
  /** Direction leaving the node, for ordering. */
  angle: number;
}

/** What one end of a street looks like at a node: the points of its end row. */
interface StartRow {
  L: Vector2[];
  R: Vector2[];
  m: Vector2;
  /** First station (outward index) the street's own rows may use. */
  first: number;
}

/** The corner between a half-edge (its left side) and the next one round the node (its right side). */
interface Corner {
  /** The points on the first street's left lines and on the second street's right lines, for levels 0 to 2 (equal at a square corner). */
  pi: Vector2[];
  pj: Vector2[];
  /** Chord of each of those lines the points lie on. */
  ci: number[];
  cj: number[];
  /** For a kerb return: the arc of each level from the first street to the second. */
  arc?: Vector2[][];
  /** Its circle: centre, the angle it starts at and sweeps, and the radius at each end for each level. */
  circle?: { c: Vector2; a0: number; d: number; ri: number[]; rj: number[] };
}

/** The point of a polyline nearest to `p`, with the chord it lies on. */
function nearestOn(poly: Vector2[], p: Vector2): { p: Vector2; i: number } {
  let best = { p: poly[0].clone(), i: 0 }, bd = Infinity;
  for (let i = 0; i + 1 < poly.length; i++) {
    const ab = poly[i + 1].clone().sub(poly[i]);
    const t = Math.max(0, Math.min(1, p.clone().sub(poly[i]).dot(ab) / (ab.lengthSq() || 1)));
    const q = poly[i].clone().addScaledVector(ab, t);
    const d = q.distanceToSquared(p);
    if (d < bd) { bd = d; best = { p: q, i }; }
  }
  return best;
}

/** Length of a polyline up to a point on chord `i` (the point's distance from the start along it). */
function lengthTo(poly: Vector2[], at: { p: Vector2; i: number }): number {
  let s = 0;
  for (let k = 0; k < at.i; k++) s += poly[k].distanceTo(poly[k + 1]);
  return s + poly[at.i].distanceTo(at.p);
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function buildGround(net: GroundNetwork): GroundResult {
  const warnings: string[] = [];
  const patches: GroundPatch[] = [];
  const chord = net.chord ?? 320, tol = net.tolerance ?? 4;
  const lotDepth = net.lotDepth ?? 480;
  const vergeW = net.verge ?? 48;
  const rise = net.lotRise ?? 0, riseW = Math.max(1, net.riseWidth ?? 160);
  const drive = net.driveways;
  const crownAmp = net.crown ?? 2;
  const nodes = net.nodes.map((n) => v2(n[0], n[1]));
  const radiusAt = (v: number) => net.nodes[v][2] ?? net.cornerRadius ?? 0;

  // Street geometry.
  const geo: Geo[] = net.edges.map((edge) => {
    const prof = edge.profile ?? defaultProfile();
    const through = [nodes[edge.a], ...(edge.via ?? []).map(([x, y]) => v2(x, y)), nodes[edge.b]].map((p) => new Vector3(p.x, p.y, 0));
    // A sharp bend is rounded first, wide enough that the inside of it keeps its kerb and pavement (a curve drawn through a sharp
    // corner would pinch the inner edge to nothing).
    const widest = Math.max(prof.pave, prof.left?.pave ?? 0, prof.right?.pave ?? 0), kerbMax = Math.max(prof.kerb, prof.left?.kerb ?? 0, prof.right?.kerb ?? 0);
    const bend = net.bendRadius && net.bendRadius > 0 ? net.bendRadius : prof.half + widest + kerbMax + 96;
    /** The tightest radius along a line (the circle through three neighbouring points), and where. */
    const tightest = (line: Vector2[]): { r: number; at: Vector2 } | null => {
      let best: { r: number; at: Vector2 } | null = null;
      for (let k = 1; k + 1 < line.length; k++) {
        const p = line[k - 1], q = line[k], r = line[k + 1];
        const la = q.distanceTo(r), lb = p.distanceTo(r), lc = p.distanceTo(q);
        const twice = Math.abs((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
        if (twice > 1e-6 && lc > 8 && la > 8) { const rad = (la * lb * lc) / (2 * twice); if (!best || rad < best.r) best = { r: rad, at: q }; }
      }
      return best;
    };
    const need = prof.half + widest;
    let smooth = smoothLine(through, tol, chord).map((p) => v2(p.x, p.y));
    if ((tightest(smooth)?.r ?? Infinity) < bend || (net.bendRadius ?? 0) > 0) {
      const radii = through.map((p, k) => {
        if (k === 0 || k === through.length - 1) return 0;
        const a = through[k - 1], c = through[k + 1];
        const d1 = new Vector2(p.x - a.x, p.y - a.y).normalize(), d2 = new Vector2(c.x - p.x, c.y - p.y).normalize();
        // Gentle turns are left to the smooth curve; only real corners are rounded.
        return Math.abs(Math.atan2(d1.x * d2.y - d1.y * d2.x, d1.dot(d2))) > 0.45 ? bend : 0;
      });
      smooth = smoothLine(centreline(through, 0, radii), tol, chord).map((p) => v2(p.x, p.y));
    }
    // A bend that is still tighter than the inside of the street allows (short stretches beside it leave no room to round it).
    const t = tightest(smooth);
    if (t && t.r < need) warnings.push(`street ${edge.name ?? `${edge.a}-${edge.b}`}: a bend near ${Math.round(t.at.x)}, ${Math.round(t.at.y)} is tighter than the street is wide (move its points apart or straighten it)`);
    const side = (s?: SideProfile) => {
      // A street whose sidewalks are overlays has no pavement band at all: its lot band starts at the kerb. (Streets of one
      // map should all do so, or all not: a band that is there on one street and not on the next tapers to a triangle.)
      // (Sidewalks made of overlays were dropped: the game has no sidewalk overlay, so `sidewalk` is ignored and pavements are bands.)
      const overlay = false;
      const sw = Math.max(0, s?.sidewalk ?? prof.sidewalk ?? 0);
      const k = Math.max(MIN_KERB, s?.kerb ?? prof.kerb), pv = overlay ? 0 : Math.max(0, s?.pave ?? prof.pave);
      return { lv: [prof.half, prof.half + k, prof.half + k + (overlay ? 0 : Math.max(pv, MIN_PAVE))], bare: pv < MIN_PAVE, sw };
    };
    const sl = side(prof.left), sr = side(prof.right);
    const lvL = sl.lv, lvR = sr.lv;
    return {
      edge, kerbH: prof.kerbH, half: prof.half, lvL, lvR, bareL: sl.bare, bareR: sr.bare, swL: sl.sw, swR: sr.sw, pts: smooth,
      left: lvL.map((d) => offsetPoly(smooth, d)), right: lvR.map((d) => offsetPoly(smooth, -d)),
    };
  });

  const halves: Half[] = [];
  net.edges.forEach((e, i) => {
    for (const dir of [0, 1] as const) {
      const g = geo[i];
      const out = dir === 0 ? g.pts : [...g.pts].reverse();
      // The direction a short way out, so a curve's start does not decide it.
      let k = 1;
      while (k + 1 < out.length && out[k].distanceTo(out[0]) < 60) k++;
      const d = out[k].clone().sub(out[0]);
      halves.push({ id: 2 * i + dir, edge: i, dir, from: dir === 0 ? e.a : e.b, to: dir === 0 ? e.b : e.a, angle: Math.atan2(d.y, d.x) });
    }
  });
  const twin = (h: Half) => halves[h.id ^ 1];
  const outPts = (h: Half) => (h.dir === 0 ? geo[h.edge].pts : [...geo[h.edge].pts].reverse());
  const outDir = (h: Half) => { const p = outPts(h); return p[1].clone().sub(p[0]).normalize(); };
  /** Level distances of a half-edge's left (1) or right (-1) side. */
  const lvSide = (h: Half, side: 1 | -1): number[] => {
    const g = geo[h.edge];
    return (side === 1) === (h.dir === 0) ? g.lvL : g.lvR;
  };
  /** Offset line `j` (0..2) of a half-edge's left (+1) or right (-1) side, leaving its node. */
  const outLine = (h: Half, side: 1 | -1, j: number): Vector2[] => {
    const g = geo[h.edge];
    const left = side === 1 ? h.dir === 0 : h.dir === 1;
    const line = left ? g.left[j] : g.right[j];
    return h.dir === 0 ? line : [...line].reverse();
  };
  const around = net.nodes.map((_, v) => halves.filter((h) => h.from === v).sort((p, q) => p.angle - q.angle));
  const next = (h: Half) => { const ring = around[h.from]; return ring[(ring.indexOf(h) + 1) % ring.length]; };
  const prev = (h: Half) => { const ring = around[h.from]; return ring[(ring.indexOf(h) + ring.length - 1) % ring.length]; };

  const cornerCache = new Map<string, Corner>();
  const corner = (hi: Half, hj: Half): Corner => {
    const key = `${hi.id}:${hj.id}`;
    const hit = cornerCache.get(key);
    if (hit) return hit;
    const pi: Vector2[] = [], pj: Vector2[] = [], ci: number[] = [], cj: number[] = [];
    for (let j = 0; j < 3; j++) {
      const a = outLine(hi, 1, j), b = outLine(hj, -1, j);
      const x = polyX(a, b);
      if (x) { pi.push(x.p); pj.push(x.p); ci.push(x.ia); cj.push(x.ib); }
      else { const m = a[0].clone().lerp(b[0], 0.5); pi.push(m); pj.push(m); ci.push(0); cj.push(0); }
    }
    let c: Corner = { pi, pj, ci, cj };
    // A kerb return: an arc tangent to both streets' carriageway edges, with the other levels concentric to it.
    const ring = around[hi.from];
    const R = radiusAt(hi.from);
    const di = outDir(hi), dj = outDir(hj);
    let gap = Math.atan2(dj.y, dj.x) - Math.atan2(di.y, di.x);
    gap = ((gap % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    if (R > 0 && ring.length >= 3 && hi !== hj && gap > 0.61 && gap < 2.62) {
      const lvi = lvSide(hi, 1), lvj = lvSide(hj, -1);
      const centre = polyX(offsetPoly(outLine(hi, 1, 0), R), offsetPoly(outLine(hj, -1, 0), -R));
      if (centre) {
        const ti = [0, 1, 2].map((j) => nearestOn(outLine(hi, 1, j), centre.p));
        const tj = [0, 1, 2].map((j) => nearestOn(outLine(hj, -1, j), centre.p));
        const radii = [...ti, ...tj].map((t) => t.p.distanceTo(centre.p));
        // Radii at the outer levels must stay positive, and the tangent points must lie well within both streets.
        const reach = Math.max(lengthTo(outLine(hi, 1, 0), ti[0]), lengthTo(outLine(hj, -1, 0), tj[0]));
        const room = Math.min(geo[hi.edge].pts.length, geo[hj.edge].pts.length) > 0
          ? Math.min(polyLength(outPts(hi)), polyLength(outPts(hj))) * 0.45 : 0;
        if (Math.min(...radii) >= 14 && reach <= room && lvi[2] > 0 && lvj[2] > 0) {
          const a0 = Math.atan2(ti[0].p.y - centre.p.y, ti[0].p.x - centre.p.x);
          let d = Math.atan2(tj[0].p.y - centre.p.y, tj[0].p.x - centre.p.x) - a0;
          d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
          const n = Math.max(2, 2 * Math.ceil(Math.abs(d) / (Math.PI / 4)));
          const arc = [0, 1, 2].map((j) => {
            const ri = ti[j].p.distanceTo(centre.p), rj = tj[j].p.distanceTo(centre.p);
            return Array.from({ length: n + 1 }, (_, k) => {
              const a = a0 + (d * k) / n, r = lerp(ri, rj, k / n);
              return k === 0 ? ti[j].p.clone() : k === n ? tj[j].p.clone() : v2(centre.p.x + Math.cos(a) * r, centre.p.y + Math.sin(a) * r);
            });
          });
          c = {
            pi: ti.map((t) => t.p), pj: tj.map((t) => t.p), ci: ti.map((t) => t.i), cj: tj.map((t) => t.i), arc,
            circle: { c: centre.p, a0, d, ri: ti.map((t) => t.p.distanceTo(centre.p)), rj: tj.map((t) => t.p.distanceTo(centre.p)) },
          };
        }
      }
    }
    cornerCache.set(key, c);
    return c;
  };

  /** The corner `depth` beyond the pavement's edge: lines of the two half-edges (parallel ones meet halfway between their starts). */
  const backCorner = (hi: Half, hj: Half, depth: number): { p: Vector2; ia: number; ib: number } => {
    const lineA = offsetPoly(outPts(hi), lvSide(hi, 1)[2] + depth);
    const lineB = offsetPoly(outPts(hj), -(lvSide(hj, -1)[2] + depth));
    return polyX(lineA, lineB) ?? { p: lineA[0].clone().lerp(lineB[0], 0.5), ia: 0, ib: 0 };
  };

  /**
   * The half circle that closes a dead end, for the half-edge leaving it: for each level (0..2, and a 3rd `depth` beyond
   * the pavement) the points from the right-hand side round the back to the left-hand side.
   */
  const capArcs = (h: Half, depth: number): Vector2[][] => {
    const n0 = outPts(h)[0], d = outDir(h), nl = v2(-d.y, d.x);
    const lr = lvSide(h, -1), ll = lvSide(h, 1);
    const levels = [0, 1, 2, 3].map((j) => [j < 3 ? lr[j] : lr[2] + depth, j < 3 ? ll[j] : ll[2] + depth]);
    return levels.map(([r, l]) => Array.from({ length: CAP_SEGMENTS + 1 }, (_, k) => {
      const psi = (Math.PI * k) / CAP_SEGMENTS, rad = lerp(r, l, k / CAP_SEGMENTS);
      return n0.clone().addScaledVector(nl, -Math.cos(psi) * rad).addScaledVector(d, -Math.sin(psi) * rad);
    }));
  };

  // The ends of the streets.
  const starts = new Map<number, StartRow>();
  for (const h of halves) {
    const ring = around[h.from];
    if (ring.length === 1) {
      const arcs = capArcs(h, 0);
      starts.set(h.id, { L: [0, 1, 2].map((j) => arcs[j][CAP_SEGMENTS]), R: [0, 1, 2].map((j) => arcs[j][0]), m: outPts(h)[0].clone(), first: 1 });
      continue;
    }
    const left = corner(h, next(h)), right = corner(prev(h), h);
    const pts = outPts(h);
    let first = 1;
    for (let j = 0; j < 3; j++) first = Math.max(first, left.ci[j] + 1, right.cj[j] + 1);
    // The centre line crosses the end of the road where? (The end runs from the right corner to the left one.)
    const a = right.pj[0], b = left.pi[0];
    let m = a.clone().lerp(b, 0.5);
    for (let i = 0; i + 1 < pts.length; i++) {
      const x = segX(pts[i], pts[i + 1], a, b);
      if (x) { m = pts[i].clone().lerp(pts[i + 1], x.t); first = Math.max(first, i + 1); break; }
    }
    // The street's own rows must not start on top of the end row's points (a tangent point can lie on a station).
    const near = (k: number) => [0, 1, 2].some((j) => outLine(h, 1, j)[k].distanceTo(left.pi[j]) < 3 || outLine(h, -1, j)[k].distanceTo(right.pj[j]) < 3);
    while (first < pts.length - 1 && near(first)) first++;
    starts.set(h.id, { L: left.pi, R: right.pj, m, first });
  }

  const alongOf = (a: Vector2, b: Vector2) => b.clone().sub(a).normalize();
  const edgeCondition = (edge: number, arc?: number): Condition => {
    const e = net.edges[edge];
    const r = arc === undefined ? undefined : e.repaves?.find((q) => arc >= q.from && arc <= q.to);
    return r ? (r.condition ?? 'new') : e.condition ?? 'worn';
  };
  const worse = (a: Condition, b: Condition): Condition => (['new', 'worn', 'poor'].indexOf(a) >= ['new', 'worn', 'poor'].indexOf(b) ? a : b);
  const patch = (kind: PatchKind, edge: number, corners: Vector2[], z: number[], along: Vector2, extra: { arc?: number; centre?: Vector2; crown?: [number, number]; condition?: Condition; at?: number; ramp?: number; bare?: boolean; heightAt?: (x: number, y: number) => number; front?: boolean } = {}) => {
    let c = corners, zz = z;
    if (polyArea(c) < 0) { c = [...corners].reverse(); zz = [...z].reverse(); }
    if (Math.abs(polyArea(c)) < 4) return;
    if (extra.heightAt) zz = c.map((q) => extra.heightAt!(q.x, q.y));
    const condition = extra.condition ?? (edge >= 0 && kind !== 'lot' && kind !== 'verge' && kind !== 'core' ? edgeCondition(edge, extra.at ?? extra.arc) : undefined);
    patches.push({
      kind, corners: c.map((p) => p.clone()), z: zz, edge, along,
      ...(extra.arc !== undefined ? { arc: extra.arc, centre: extra.centre!.clone() } : {}), ...(extra.crown ? { crown: extra.crown } : {}), ...(extra.ramp ? { ramp: extra.ramp } : {}), ...(extra.heightAt ? { heightAt: extra.heightAt } : {}), ...(extra.bare ? { bare: true } : {}), ...(extra.front ? { front: true } : {}), ...(condition ? { condition } : {}),
    });
  };

  // Rows along each street: start row, stations, end row.
  interface Row { C: Vector2; L: Vector2[]; R: Vector2[] }
  const rowsOf: Row[][] = net.edges.map(() => []);
  const buildRows = () => {
    net.edges.forEach((_, i) => {
      const g = geo[i];
      const s0 = starts.get(2 * i)!, s1 = starts.get(2 * i + 1)!;
      const last = g.pts.length - 1;
      const lo = s0.first, hi = last - s1.first;
      if (lo > hi + 1) { rowsOf[i] = []; return; }
      const rows: Row[] = [{ C: s0.m, L: s0.L, R: s0.R }];
      for (let k = lo; k <= hi; k++) rows.push({ C: g.pts[k], L: [0, 1, 2].map((j) => g.left[j][k]), R: [0, 1, 2].map((j) => g.right[j][k]) });
      rows.push({ C: s1.m, L: s1.R, R: s1.L });
      rowsOf[i] = rows;
    });
  };
  buildRows();

  // The faces of the graph: each cycle of half-edges keeps its block on the left.
  const cycles: Half[][] = [];
  {
    const seenHalf = new Set<number>();
    for (const h0 of halves) {
      if (seenHalf.has(h0.id)) continue;
      const cycle: Half[] = [];
      let h = h0;
      for (let guard = 0; guard < halves.length + 2; guard++) {
        seenHalf.add(h.id);
        cycle.push(h);
        // At the end of h, turn to the half-edge that comes next clockwise from the way back.
        h = prev(twin(h));
        if (h === h0) break;
      }
      cycles.push(cycle);
    }
  }
  // (Filled in once the streets' rows are settled, below; empty while the lots are worked out.)
  interface Drive { c: number; t0: number; t1: number }
  const drives = new Map<string, Drive[]>();
  const driveFor = (edge: number, side: 'L' | 'R', c: number): Drive[] => (drives.get(`${edge}:${side}`) ?? []).filter((d) => d.c === c).sort((p, q) => p.t0 - q.t0);
  const DEPTHS = [1, 0.7, 0.5, 0.3, 0.15].map((f) => lotDepth * f);
  let fail = '';

  /** Whether a lot ring of this depth fits its block: the checks, and the ring itself. */
  const fits = (cycle: Half[], frontage: Vector2[], depth: number, record?: Map<number, number>, notes?: string[], label = ''): ReturnType<typeof lotRing> => {
    const why = (r: string) => { notes?.push(`${label} depth ${Math.round(depth)}: ${r}`); return null; };
    const ring = lotRing(cycle, depth, false, record);
    if (!ring) return why(`no corner: ${fail}`);
    const back = ring.back;
    if (polyArea(back) <= 0) return why('back line reversed');
    if (!simple(back)) return why('back line crosses itself');
    if (!back.every((p) => inside(frontage, p))) return why('back line outside the frontage');
    if (crossesPoly(back, frontage)) return why('back line crosses the frontage');
    if (!ring.quads.every((q) => convexQuad(q.corners))) return why('a lot is not convex');
    return ring;
  };

  // Lots need their back corners before the first station of each street: find out how far each street's rows must
  // start for the depths the blocks can use, and start them there.
  {
    const base = new Map(halves.map((h) => [h.id, starts.get(h.id)!.first]));
    const need = new Map<number, number>();
    for (const cycle of cycles) {
      const frontage = faceLine(cycle);
      if (!frontage || polyArea(frontage) <= 0) continue;
      for (const depth of DEPTHS) {
        const record = new Map<number, number>();
        if (!fits(cycle, frontage, depth, record)) continue;
        // The streets must keep room for the rows they are asked to start later.
        const want = (id: number) => Math.max(base.get(id)!, need.get(id) ?? 0, record.get(id) ?? 0);
        if ([...record.keys()].some((id) => want(id & ~1) + want(id | 1) > geo[id >> 1].pts.length)) continue;
        for (const [id, f] of record) need.set(id, Math.max(need.get(id) ?? 0, f));
        break;
      }
    }
    for (const [id, f] of need) {
      const st = starts.get(id)!;
      st.first = Math.max(st.first, f);
    }
    buildRows();
  }

  // Driveways: where along each street side, as a chord of its rows and the stretch of it (fractions) the drive itself takes.
  // Driveways lead to lots, and lots are the ground round a block: only the sides of a street that face a block (a face of the graph)
  // get any (the outside of an outer ring of streets, and an open street, have no block).
  const blockSides = new Set<string>();
  for (const cycle of cycles) {
    const outline = cycle.flatMap((h) => { const pts = rowsOf[h.edge].map((r) => r.C); return h.dir === 0 ? pts : [...pts].reverse(); });
    if (outline.length >= 3 && polyArea(outline) > 0) for (const h of cycle) blockSides.add(`${h.edge}:${h.dir === 0 ? 'L' : 'R'}`);
  }
  if (drive) {
    const lotW = net.lotWidth ?? drive.lotWidth ?? 1100, dw = drive.width ?? 144, wing = drive.wing ?? 36, every = Math.max(1, drive.every ?? 1);
    net.edges.forEach((_, i) => {
      const rows = rowsOf[i];
      if (rows.length < 2) return;
      const cum = [0];
      for (let k = 1; k < rows.length; k++) cum.push(cum[k - 1] + rows[k].C.distanceTo(rows[k - 1].C));
      const total = cum[cum.length - 1];
      for (const side of ['L', 'R'] as const) {
        if (!blockSides.has(`${i}:${side}`)) continue;
        const list: Drive[] = [];
        const jitter = (n: number) => ((Math.imul(i * 31 + n * 17 + (side === 'L' ? 0 : 7), 2654435761) >>> 8) % 1000) / 1000 - 0.5;
        const cuts = net.edges[i].lotCuts?.[side];
        const places: [number, number][] = [];
        if (cuts) for (const q of lotStretches(cuts, side, lotW, total)) {
          if (q.a1 - q.a0 >= dw + wing * 2 + 48) places.push([q.n, q.mid + jitter(q.n) * (q.a1 - q.a0) * 0.3]);
        } else for (let n = 0; ; n++) {
          const s = lotSlot(n, side, lotW) + jitter(n) * lotW * 0.3;
          if (s > total - 450) break;
          places.push([n, s]);
        }
        for (const [n, s] of places) {
          if (n % every) continue;
          // A lot without a driveway (set on the lot, or a park, plaza or parking lot).
          const lot = net.lots?.[`${i}:${side}:${n}`];
          if (lot && (lot.driveway === false || (lot.type && LOT_TYPE_NO_DRIVEWAY.has(lot.type)))) continue;
          let c = 0;
          while (c + 2 < cum.length && cum[c + 1] < s) c++;
          const len = cum[c + 1] - cum[c];
          const half = dw / 2 + wing + 24;
          if (len < half * 2) continue;
          const t = Math.max(half / len, Math.min(1 - half / len, (s - cum[c]) / len));
          list.push({ c, t0: t - dw / 2 / len, t1: t + dw / 2 / len });
        }
        if (list.length) drives.set(`${i}:${side}`, list);
      }
    });
  }
  const wingW = drive?.wing ?? 36;

  // The streets: the carriageway (with its crown), the kerb ramps, the pavements.
  const streets: StreetInfo[] = [];
  net.edges.forEach((e, i) => {
    const g = geo[i];
    const rows = rowsOf[i];
    if (!rows.length) { warnings.push(`street ${e.name ?? i} is too short between its junctions`); return; }
    const { kerbH } = g;
    let arc = 0;
    for (let k = 0; k + 1 < rows.length; k++) {
      const a = rows[k], b = rows[k + 1];
      const al = alongOf(a.C, b.C);
      const tex = { arc, centre: a.C, at: arc + a.C.distanceTo(b.C) / 2 };
      patch('road', i, [a.R[0], b.R[0], b.L[0], a.L[0]], [0, 0, 0, 0], al, { ...tex, crown: [k === 0 ? 0 : crownAmp, k + 2 === rows.length ? 0 : crownAmp] });
      // A side with a pavement is one band from the road's edge to the pavement's: the kerb is the first few units of it (a ramp).
      const rampL = (g.lvL[1] - g.lvL[0]) / (g.lvL[2] - g.lvL[0]), rampR = (g.lvR[1] - g.lvR[0]) / (g.lvR[2] - g.lvR[0]);
      // The pavement band of each side, whole, or cut round a driveway: before it, the drive with the kerb flaring down to the road
      // across it, after it.
      const band = (side: 'L' | 'R', ramp: number, bare: boolean) => {
        const inner = side === 'L' ? [a.L[0], b.L[0]] : [a.R[0], b.R[0]], outer = side === 'L' ? [a.L[2], b.L[2]] : [a.R[2], b.R[2]];
        const at = (t: number) => ({ i: inner[0].clone().lerp(inner[1], t), o: outer[0].clone().lerp(outer[1], t) });
        const quad = (t0: number, t1: number) => {
          const p = at(t0), q = at(t1);
          return side === 'L' ? [p.i, q.i, q.o, p.o] : [p.o, q.o, q.i, p.i];
        };
        const zs = side === 'L' ? [0, 0, kerbH, kerbH] : [kerbH, kerbH, 0, 0];
        const ds = driveFor(i, side, k);
        if (!ds.length) { patch('pavement', i, quad(0, 1), zs, al, { ...tex, ramp, bare }); return; }
        const len = a.C.distanceTo(b.C), wf = wingW / len;
        const step = (x: number) => { const y = Math.max(0, Math.min(1, x)); return y * y * (3 - 2 * y); };
        let from = 0;
        for (const d of ds) {
          const ta = d.t0 - wf, tb = d.t1 + wf;
          if (ta > from + 1e-4) patch('pavement', i, quad(from, ta), zs, al, { ...tex, ramp, bare });
          const A0 = at(ta).i, B0 = at(tb).i, A2 = at(ta).o;
          const e1 = B0.clone().sub(A0), e2 = A2.clone().sub(A0), det = e1.x * e2.y - e1.y * e2.x || 1;
          const wu = wingW / (len * (tb - ta));
          patch('driveway', i, quad(ta, tb), zs, al, {
            ...tex,
            heightAt: (x, y) => {
              const px = x - A0.x, py = y - A0.y;
              const u = (px * e2.y - py * e2.x) / det, v = (e1.x * py - e1.y * px) / det;
              const flare = u < wu ? step(u / wu) : u > 1 - wu ? step((1 - u) / wu) : 1;
              const r = ramp + (1 - ramp) * Math.max(0, Math.min(1, flare));
              return kerbH * Math.max(0, Math.min(1, v / r));
            },
          });
          from = tb;
        }
        if (from < 1 - 1e-4) patch('pavement', i, quad(from, 1), zs, al, { ...tex, ramp, bare });
      };
      band('L', rampL, g.bareL);
      band('R', rampR, g.bareR);
      arc += a.C.distanceTo(b.C);
    }
    streets.push({ edge: i, name: e.name ?? `street ${i}`, condition: e.condition ?? 'worn', repaves: (e.repaves ?? []).map((q) => ({ from: q.from, to: q.to, condition: q.condition ?? 'new' })), half: g.half, rows: rows.map((r) => ({ C: r.C, L: r.L[0], R: r.R[0] })) });
  });

  // Junction roads: the polygon of the carriageways' edges between the streets' ends (round the kerb returns), in quads.
  const arms: Arm[] = [];
  around.forEach((ring, v) => {
    if (ring.length < 3) return;
    const poly: Vector2[] = [];
    ring.forEach((h, k) => {
      const c = corner(h, ring[(k + 1) % ring.length]);
      poly.push(...(c.arc ? c.arc[0] : [c.pi[0]]));
      const s = starts.get(h.id)!;
      arms.push({ node: v, edge: h.edge, at: s.m, dir: outDir(h), left: s.L[0], right: s.R[0], half: geo[h.edge].half });
    });
    const clean = removeCollinear(polyArea(poly) < 0 ? [...poly].reverse() : poly);
    if (clean.length < 3) return;
    for (const piece of convexPieces(clean)) {
      const pc = removeCollinear(piece);
      if (pc.length < 3) continue;
      for (const q of quadrangulate(pc)) {
        if (!convexQuad(q)) { warnings.push(`junction ${v}: a road piece is not convex`); continue; }
        patch('road', -1, q, [0, 0, 0, 0], alongOf(q[0], q[1]), { condition: ring.map((h) => edgeCondition(h.edge)).reduce(worse) });
      }
    }
  });

  // Dead ends: a half circle of road, then of kerb and pavement.
  halves.forEach((h) => {
    if (around[h.from].length !== 1) return;
    const g = geo[h.edge];
    const arcs = capArcs(h, 0);
    const road = removeCollinear([...arcs[0]]);
    for (const q of quadrangulate(road)) patch('road', h.edge, q, [0, 0, 0, 0], alongOf(q[0], q[1]), { condition: edgeCondition(h.edge) });
    for (let k = 0; k < CAP_SEGMENTS; k++) {
      const al = alongOf(arcs[0][k], arcs[0][k + 1]);
      const ramp = (g.lvL[1] - g.lvL[0] + g.lvR[1] - g.lvR[0]) / (g.lvL[2] - g.lvL[0] + g.lvR[2] - g.lvR[0]);
      patch('pavement', h.edge, [arcs[0][k], arcs[0][k + 1], arcs[2][k + 1], arcs[2][k]], [0, 0, g.kerbH, g.kerbH], al, { ramp, bare: g.bareL && g.bareR });
    }
  });

  // The kerb returns: the kerb and pavement round each arc.
  around.forEach((ring) => {
    if (ring.length < 3) return;
    ring.forEach((h, k) => {
      const c = corner(h, ring[(k + 1) % ring.length]);
      if (!c.arc) return;
      const kerbH = geo[h.edge].kerbH;
      const hj0 = ring[(k + 1) % ring.length];
      const bareBoth = ((h.dir === 0) ? geo[h.edge].bareL : geo[h.edge].bareR) && ((hj0.dir === 0) ? geo[hj0.edge].bareR : geo[hj0.edge].bareL);
      const lvi = lvSide(h, 1), lvj = lvSide(hj0, -1);
      const ramp = (lvi[1] - lvi[0] + lvj[1] - lvj[0]) / (lvi[2] - lvi[0] + lvj[2] - lvj[0]);
      for (let m = 0; m + 1 < c.arc[0].length; m++) {
        const al = alongOf(c.arc[0][m], c.arc[0][m + 1]);
        patch('pavement', -1, [c.arc[0][m], c.arc[0][m + 1], c.arc[2][m + 1], c.arc[2][m]], [0, 0, kerbH, kerbH], al, { ramp, bare: bareBoth });
      }
    });
  });

  // Blocks: each with its lots and its core.
  const allNotes: string[] = [];
  const depths: number[] = [];
  let blocks = 0;
  const frontages: Vector2[][] = [];
  /** The ground of the block being built: kerb height at the pavement's edge, rising by `lotRise` over `riseWidth` beyond it. */
  let groundOf: ((x: number, y: number) => number) | undefined;
  for (const cycle of cycles) {
    const frontage = faceLine(cycle);
    if (!frontage || polyArea(frontage) <= 0) continue;
    blocks++;
    frontages.push(frontage);
    const base = geo[cycle[0].edge].kerbH;
    groundOf = rise > 0 ? (x, y) => {
      let d = Infinity;
      for (let i = 0; i < frontage.length; i++) {
        const a = frontage[i], b = frontage[(i + 1) % frontage.length];
        const abx = b.x - a.x, aby = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / (abx * abx + aby * aby || 1)));
        d = Math.min(d, Math.hypot(x - (a.x + abx * t), y - (a.y + aby * t)));
      }
      const t = Math.min(1, d / riseW);
      return base + rise * t * t * (3 - 2 * t);
    } : undefined;
    const notes: string[] = [];
    let done = false;
    for (const depth of DEPTHS) {
      const ring = fits(cycle, frontage, depth, undefined, notes, `block ${blocks}`);
      if (!ring) continue;
      for (const q of ring.quads) patch(q.kind, q.edge, q.corners, Array(4).fill(q.z), q.along, { heightAt: groundOf, front: q.front });
      fillBlock(ring.back, geo[cycle[0].edge].kerbH);
      depths.push(depth);
      allNotes.push(...notes);
      done = true;
      break;
    }
    if (!done) {
      // No lots fit: the frontage itself is filled.
      fillBlock(frontage, geo[cycle[0].edge].kerbH);
      depths.push(0);
      warnings.push(`block ${blocks}: too narrow for lots`, ...notes);
    }
  }

  /** The line round a face at the pavement's outer edge (corners rounded where the streets' are). */
  function faceLine(cycle: Half[]): Vector2[] | null {
    const ring = lotRing(cycle, 0, true);
    return ring ? ring.back : null;
  }

  interface RingQuad { corners: Vector2[]; z: number; edge: number; along: Vector2; kind: 'lot' | 'verge' | 'driveway'; front?: boolean }

  /** The lot band round a face: its quads and the back line (or just the pavement's edge when `frontOnly`). */
  function lotRing(cycle: Half[], depth: number, frontOnly = false, record?: Map<number, number>): { quads: RingQuad[]; back: Vector2[] } | null {
    const quads: RingQuad[] = [];
    const n = cycle.length;
    const withLots = depth > 0 && !frontOnly;
    // What lies at the start of each half-edge, between it and the one before: a corner, or a dead end.
    interface At { startF: Vector2; endF: Vector2; arcRev: Vector2[]; startB: Vector2; endB: Vector2; backArc: Vector2[]; ia: number; ib: number }
    const at: At[] = [];
    for (let m = 0; m < n; m++) {
      const h = cycle[m];
      const arriving = cycle[(m + n - 1) % n];
      if (twin(arriving) === h) {
        // Dead end: the half circle, from the arriving street's side round to this one's.
        const arcs = capArcs(h, withLots ? depth : 0);
        const a2 = arcs[2], a3 = withLots ? arcs[3] : [a2[0], a2[CAP_SEGMENTS]];
        at.push({ startF: a2[CAP_SEGMENTS], endF: a2[0], arcRev: a2, startB: a3[a3.length - 1], endB: a3[0], backArc: withLots ? a3 : [a2[0]], ia: 0, ib: 0 });
        continue;
      }
      const c = corner(h, twin(arriving));
      const arcRev = c.arc ? [...c.arc[2]].reverse() : [c.pi[2]];
      let y = c.pi[2], ia = 0, ib = 0;
      if (withLots) {
        const x = backCorner(h, twin(arriving), depth);
        // The corner must lie before the first station each street uses (or the streets are asked to start later).
        if (record) {
          const t = twin(arriving);
          record.set(h.id, Math.max(record.get(h.id) ?? 0, x.ia + 1));
          record.set(t.id, Math.max(record.get(t.id) ?? 0, x.ib + 1));
        } else if (x.ia + 1 > starts.get(h.id)!.first || x.ib + 1 > starts.get(twin(arriving).id)!.first) {
          fail = `corner chord ${x.ia}/${x.ib} vs first ${starts.get(h.id)!.first}/${starts.get(twin(arriving).id)!.first} at node ${h.from} (${net.edges[h.edge].name}, ${net.edges[twin(arriving).edge].name})`;
          return null;
        }
        y = x.p; ia = x.ia; ib = x.ib;
      }
      at.push({ startF: c.pi[2], endF: c.pj[2], arcRev, startB: y, endB: y, backArc: [y], ia, ib });
    }
    const fronts: Vector2[] = [], backs: Vector2[] = [];
    for (let m = 0; m < n; m++) {
      const h = cycle[m], g = geo[h.edge];
      const rows = rowsOf[h.edge];
      if (!rows.length) { fail = 'a street has no rows'; return null; }
      const s = at[m], e = at[(m + 1) % n];
      const endsAtDeadEnd = twin(h) === cycle[(m + 1) % n];
      // When working out what the streets must allow for (`record`), the stations before the back corners are left out.
      const dropS = record ? Math.max(0, s.ia + 1 - starts.get(h.id)!.first) : 0;
      const dropE = record && !endsAtDeadEnd ? Math.max(0, e.ib + 1 - starts.get(twin(h).id)!.first) : 0;
      // This half-edge's stations in its own direction.
      const st = rows.slice(1, -1);
      const idx = st.map((_, k) => k);
      const ordered = (h.dir === 0 ? st : [...st].reverse()).slice(dropS, Math.max(dropS, st.length - dropE));
      const stationIdx = (h.dir === 0 ? idx : [...idx].reverse()).slice(dropS, Math.max(dropS, st.length - dropE));
      const sideDist = lvSide(h, 1)[2] + depth;
      const lineBack = withLots ? offsetPoly(g.pts, h.dir === 0 ? sideDist : -sideDist) : null;
      const firstSt = starts.get(2 * h.edge)!.first;
      const sideOf = (row: Row) => (h.dir === 0 ? row.L[2] : row.R[2]);
      const frontPts = ordered.map(sideOf);
      const backPts = stationIdx.map((k) => (lineBack ? lineBack[firstSt + k] : sideOf(rows[1 + k])));
      const rowF = [s.startF, ...frontPts, e.endF];
      const rowB = [s.startB, ...backPts, e.endB];
      fronts.push(...rowF.slice(0, -1), ...e.arcRev.slice(0, -1));
      backs.push(...rowB.slice(0, -1), ...e.backArc.slice(0, -1));
      if (withLots) {
        // The verge: the strip beside the pavement is cut off each lot quad along a line the same distance in from the front edge
        // at both ends of the quad (where the lot is deep enough to keep some of it behind).
        const cut = vergeW > 0 && depth > vergeW * 1.6 ? rowF.map((f, k2) => f.clone().addScaledVector(rowB[k2].clone().sub(f).normalize(), vergeW)) : null;
        for (let k = 0; k + 1 < rowF.length; k++) {
          const along = alongOf(rowF[k], rowF[k + 1]);
          if (cut) {
            // (A driveway cuts the pavement only: behind it the verge and the lot stay grass.)
            quads.push({ corners: [rowF[k], rowF[k + 1], cut[k + 1], cut[k]], z: g.kerbH, edge: h.edge, along, kind: 'verge', front: true });
            quads.push({ corners: [cut[k], cut[k + 1], rowB[k + 1], rowB[k]], z: g.kerbH, edge: h.edge, along, kind: 'lot' });
          } else quads.push({ corners: [rowF[k], rowF[k + 1], rowB[k + 1], rowB[k]], z: g.kerbH, edge: h.edge, along, kind: 'lot', front: true });
        }
        const z = g.kerbH;
        if (endsAtDeadEnd) {
          for (let k = 0; k < CAP_SEGMENTS; k++) quads.push({ corners: [e.arcRev[k], e.arcRev[k + 1], e.backArc[k + 1], e.backArc[k]], z, edge: h.edge, along: alongOf(e.arcRev[k], e.arcRev[k + 1]), kind: 'lot' });
        } else if (e.arcRev.length > 2) {
          // A kerb return: fan the lots round its arc from the back corner.
          for (let k = 0; k + 2 < e.arcRev.length; k += 2) quads.push({ corners: [e.startB, e.arcRev[k], e.arcRev[k + 1], e.arcRev[k + 2]], z, edge: h.edge, along: alongOf(e.arcRev[k], e.arcRev[k + 1]), kind: 'lot' });
        }
      }
    }
    return { quads, back: frontOnly ? fronts : backs };
  }

  /** Fills a block's polygon: convex pieces, each cut into as few quads as it takes. */
  function fillBlock(poly: Vector2[], z: number): void {
    const clean = removeCollinear(poly);
    for (const piece of convexPieces(clean)) {
      const pc = removeCollinear(piece);
      if (pc.length < 3) continue;
      for (const q of quadrangulate(pc)) {
        if (!convexQuad(q)) { warnings.push('a block piece is not convex'); continue; }
        patch('core', -1, q, [z, z, z, z], alongOf(q[0], q[1]), { heightAt: groundOf });
      }
    }
  }

  // Sidewalks made of overlays: strips along each street's kerb, round the kerb returns and the dead ends.
  const sidewalks: SidewalkLine[] = [];
  net.edges.forEach((_, i) => {
    const g = geo[i], rows = rowsOf[i];
    if (rows.length < 2) return;
    for (const side of [1, -1] as const) {
      const w = side === 1 ? g.swL : g.swR;
      if (w <= 0) continue;
      const inner = rows.map((r) => (side === 1 ? r.L[1] : r.R[1]));
      sidewalks.push({ edge: i, points: offsetPoly(inner, side * (w / 2)), inner, width: w, z: g.kerbH });
    }
  });
  const sideWidth = (h: Half, side: 1 | -1) => ((side === 1) === (h.dir === 0) ? geo[h.edge].swL : geo[h.edge].swR);
  around.forEach((ring) => {
    if (ring.length < 3) return;
    ring.forEach((h, k) => {
      const hj = ring[(k + 1) % ring.length];
      const c = corner(h, hj);
      if (!c.circle) return;
      const w = Math.min(sideWidth(h, 1), sideWidth(hj, -1));
      if (w <= 0) return;
      const { c: centre, a0, d, ri, rj } = c.circle;
      const n = Math.max(4, Math.ceil(Math.abs(d) / (Math.PI / 8)));
      const at = (k2: number, off: number) => {
        const a = a0 + (d * k2) / n, r = lerp(ri[1], rj[1], k2 / n) - off;
        return v2(centre.x + Math.cos(a) * r, centre.y + Math.sin(a) * r);
      };
      sidewalks.push({
        edge: h.edge, points: Array.from({ length: n + 1 }, (_, k2) => at(k2, w / 2)), inner: Array.from({ length: n + 1 }, (_, k2) => at(k2, 0)), width: w, z: geo[h.edge].kerbH,
      });
    });
  });
  halves.forEach((h) => {
    if (around[h.from].length !== 1) return;
    const g = geo[h.edge];
    const wl = sideWidth(h, 1), wr = sideWidth(h, -1);
    const w = Math.min(wl, wr);
    if (w <= 0) return;
    const n0 = outPts(h)[0], dd = outDir(h), nl = v2(-dd.y, dd.x), lr = lvSide(h, -1), ll = lvSide(h, 1);
    const ring2 = (off: number) => Array.from({ length: 13 }, (_, k) => {
      const psi = (Math.PI * k) / 12, rad = lerp(lr[1], ll[1], k / 12) + off;
      return n0.clone().addScaledVector(nl, -Math.cos(psi) * rad).addScaledVector(dd, -Math.sin(psi) * rad);
    });
    sidewalks.push({ edge: h.edge, points: ring2(w / 2), inner: ring2(0), width: w, z: g.kerbH });
  });

  return { patches, blocks, depths, warnings, notes: allNotes, streets, arms, sidewalks, frontages };
}

/** How many displacements a map can hold (the engine's limit is about 2,048; some room is left for the rest of the map). */
export const PATCH_BUDGET = 1900;

/**
 * The ground with the smoothest curves that fit the patch budget: the street's chords are loosened step by step
 * (`tolerance`: how far a chord may stray from the curve) until the patches fit. `result.tolerance` says what it took.
 */
export function buildGroundBudget(net: GroundNetwork, budget = PATCH_BUDGET): GroundResult & { tolerance: number; driveEvery: number } {
  const start = net.tolerance ?? 2;
  let last: (GroundResult & { tolerance: number; driveEvery: number }) | null = null;
  // The curves stay as fine as they can up to a tolerance of 10 units; if the map is still too big, driveways are thinned (every
  // second lot, then third...) and the curves loosened again, before the driveways are given up.
  const first = net.driveways?.every ?? 1;
  const thins = net.driveways ? [first, ...[2, 3, 4, 6, 8, 12, 16].filter((t) => t > first), 0] : [0];
  for (const thin of thins) {
    const finals = thin === 0;
    for (const tolerance of [start, 3, 4, 5, 6, 8, 10, 12, 16, 24].filter((t) => t >= start && (finals || t <= 12))) {
      const driveways = thin ? { ...net.driveways, every: thin } : undefined;
      const g = buildGround({ ...net, tolerance, driveways });
      last = { ...g, tolerance, driveEvery: thin };
      if (g.patches.length <= budget) return last;
    }
  }
  return last!;
}

function polyLength(p: Vector2[]): number {
  let s = 0;
  for (let i = 0; i + 1 < p.length; i++) s += p[i].distanceTo(p[i + 1]);
  return s;
}


/**
 * A convex polygon as quads: a triangle from its centre (three quads), anything else as a fan of quads from its first
 * corner (a polygon with an odd number of corners gets an extra corner halfway along its longest edge, which sits on
 * a straight run and leaves that edge's neighbour unchanged).
 */
export function quadrangulate(pc: Vector2[]): Vector2[][] {
  if (pc.length === 3) {
    const c = pc.reduce((s, p) => s.add(p), v2(0, 0)).divideScalar(3);
    const mids = pc.map((p, i) => p.clone().lerp(pc[(i + 1) % 3], 0.5));
    return pc.map((p, i) => [mids[(i + 2) % 3], p, mids[i], c]);
  }
  let p = pc;
  if (p.length % 2 === 1) {
    let at = 0, best = -1;
    p.forEach((a, i) => { const d = a.distanceTo(p[(i + 1) % p.length]); if (d > best) { best = d; at = i; } });
    const mid = p[at].clone().lerp(p[(at + 1) % p.length], 0.5);
    // The fan starts at the new corner: it lies on a straight run, so it must not be the middle of a quad's three corners.
    p = [mid, ...p.slice(at + 1), ...p.slice(0, at + 1)];
  }
  if (p.length === 4) return [p];
  // A fan of quads from one corner; the corner is chosen to keep the quads' sharpest angle as wide as it can be (a long polygon
  // fanned from the wrong corner is all slivers, which the brush builder cannot make).
  const fan = (apex: number): Vector2[][] => {
    const r = [...p.slice(apex), ...p.slice(0, apex)];
    const quads: Vector2[][] = [];
    for (let k = 1; k + 2 < r.length; k += 2) quads.push([r[0], r[k], r[k + 1], r[k + 2]]);
    return quads;
  };
  const sharpest = (quads: Vector2[][]) => {
    let worst = Infinity;
    for (const q of quads) {
      for (let i = 0; i < 4; i++) {
        const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
        const u = a.clone().sub(b).normalize(), v = c.clone().sub(b).normalize();
        // The sine: a corner near 0 or near 180 degrees is as bad as the other.
        worst = Math.min(worst, Math.abs(u.x * v.y - u.y * v.x));
      }
    }
    return worst;
  };
  let best = fan(0), bestAngle = sharpest(best);
  for (let apex = 1; apex < p.length; apex++) {
    // (The inserted corner, if any, is index 0 of `p`: it must stay an apex, never the middle of three.)
    if (pc.length % 2 === 1 && apex % 2 === 0) continue;
    const q = fan(apex), a = sharpest(q);
    if (a > bestAngle) { best = q; bestAngle = a; }
  }
  return best;
}

/** Whether any edge of `a` crosses any edge of `b`. */
function crossesPoly(a: Vector2[], b: Vector2[]): boolean {
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) if (cross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
  }
  return false;
}

/**
 * Drops repeated points and points on a straight run: no dropped point lies more than 0.15 units off the line that
 * replaces it (so a long gentle curve is kept), which is less than the gap any neighbour's edge could show.
 */
export function removeCollinear(poly: Vector2[]): Vector2[] {
  const p = poly.filter((v, i) => v.distanceTo(poly[(i + 1) % poly.length]) > 0.5);
  if (p.length <= 3) return p;
  const TOL = 0.15;
  const dist = (a: Vector2, b: Vector2, q: Vector2) => Math.abs(cross2(a, b, q)) / Math.max(a.distanceTo(b), 1e-9);
  const keep = new Set<number>();
  // Split the closed polygon at its first point and the point farthest from it, then simplify each side.
  let far = 1;
  for (let i = 1; i < p.length; i++) if (p[i].distanceTo(p[0]) > p[far].distanceTo(p[0])) far = i;
  const run = (a: number, b: number) => {
    // a to b along the polygon (indices modulo its length, b after a).
    keep.add(a % p.length); keep.add(b % p.length);
    if (b - a < 2) return;
    let worst = -1, wd = -1;
    for (let k = a + 1; k < b; k++) { const d = dist(p[a % p.length], p[b % p.length], p[k % p.length]); if (d > wd) { wd = d; worst = k; } }
    if (wd > TOL) { run(a, worst); run(worst, b); }
  };
  run(0, far);
  run(far, p.length);
  const out = p.filter((_, i) => keep.has(i));
  return out.length >= 3 ? out : p;
}

/** Convex pieces of a simple counter-clockwise polygon (ear clipping, then merging triangles while the result stays convex). */
export function convexPieces(poly: Vector2[]): Vector2[][] {
  if (poly.length < 3) return [];
  const idx = poly.map((_, i) => i);
  const tris: number[][] = [];
  const isEar = (list: number[], k: number) => {
    const a = poly[list[(k + list.length - 1) % list.length]], b = poly[list[k]], c = poly[list[(k + 1) % list.length]];
    if (cross2(a, b, c) <= 1e-9) return false;
    return list.every((i) => {
      const p = poly[i];
      if (p === a || p === b || p === c) return true;
      return !(cross2(a, b, p) >= 0 && cross2(b, c, p) >= 0 && cross2(c, a, p) >= 0);
    });
  };
  let list = idx;
  let guard = 0;
  while (list.length > 3 && guard++ < 10000) {
    // The ear whose triangle has the widest sharpest angle (a polygon's first ear is often a sliver, and slivers cannot be brushes).
    let k = -1, bestQ = -1;
    list.forEach((_, i) => {
      if (!isEar(list, i)) return;
      const a = poly[list[(i + list.length - 1) % list.length]], b = poly[list[i]], c = poly[list[(i + 1) % list.length]];
      const sine = (o: Vector2, p: Vector2, q: Vector2) => Math.abs(cross2(o, p, q)) / (o.distanceTo(p) * o.distanceTo(q) || 1);
      const quality = Math.min(sine(a, b, c), sine(b, a, c), sine(c, a, b));
      if (quality > bestQ) { bestQ = quality; k = i; }
    });
    if (k < 0) k = list.findIndex((_, i) => cross2(poly[list[(i + list.length - 1) % list.length]], poly[list[i]], poly[list[(i + 1) % list.length]]) > 1e-9);
    if (k < 0) break;
    tris.push([list[(k + list.length - 1) % list.length], list[k], list[(k + 1) % list.length]]);
    list = list.filter((_, i) => i !== k);
  }
  if (list.length === 3) tris.push([...list]);
  // Merge neighbours across shared diagonals while the union is convex.
  let pieces = tris.map((t) => [...t]);
  const convex = (ids: number[]) => ids.every((_, i) => cross2(poly[ids[(i + ids.length - 1) % ids.length]], poly[ids[i]], poly[ids[(i + 1) % ids.length]]) > -1e-9);
  for (let merged = true; merged;) {
    merged = false;
    outer: for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        const m = mergePieces(pieces[i], pieces[j]);
        if (m && convex(m)) { pieces[i] = m; pieces = pieces.filter((_, k) => k !== j); merged = true; break outer; }
      }
    }
  }
  return pieces.map((ids) => ids.map((i) => poly[i]));
}

/** Two polygons (as point index lists, both counter-clockwise) joined along an edge they share, or null. */
function mergePieces(a: number[], b: number[]): number[] | null {
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      if (b[j] === q && b[(j + 1) % b.length] === p) {
        // All of a, from q round to p, then the rest of b (after p, up to the point before q).
        const res: number[] = [];
        for (let k = 0; k < a.length; k++) res.push(a[(i + 1 + k) % a.length]);
        for (let k = 2; k < b.length; k++) res.push(b[(j + k) % b.length]);
        return res;
      }
    }
  }
  return null;
}
