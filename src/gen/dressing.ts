/**
 * Dressing surfaces: decals and overlays laid by rule on brush faces, to break the repetition of walls and floors.
 * A preset is a few layers; each layer says what goes where on a face (along the base, hanging from the top, at eye
 * level, anywhere, near the ends, or on floors), how many per 256 units, how big and which may not overlap. Pure
 * geometry: `dressFaces` turns faces into placements; `src/edit/dress.ts` makes the entities.
 *
 * Every material here is in the game's content (decals/ and overlays/, checked against the asset index).
 */
import { Vector2, Vector3 } from 'three';

export type DressWhere = 'base' | 'top' | 'eye' | 'any' | 'ends' | 'floor';

export interface DressLayer {
  id: string;
  /** Where on a face: walls (base, top, eye, any, ends) or floors. */
  where: DressWhere;
  materials: string[];
  /** How many per 256 units of a wall's width, or per 256 x 256 of floor (at intensity 1). */
  per: number;
  /** Width in units. */
  width: [number, number];
  /** Height in units; missing: the texture's aspect. */
  height?: [number, number];
  /** Turned this many degrees (180: upside down), plus up to `jitter` either way. */
  turn?: number;
  jitter?: number;
  /** Floors: any turn. */
  spin?: boolean;
  /** Mirrored at random. */
  mirror?: boolean;
  /**
   * The textures' own edges don't matter (posters, signs, drains: the paper or object ends there). Otherwise a texture
   * cut off at its border (DRESS_CUTS) is placed so that edge meets the face's edge.
   */
  free?: boolean;
  /** Placements of one group on a face may not overlap (each keeps `gap` units clear round it). */
  group: string;
  gap?: number;
}

export interface DressPreset { id: string; label: string; icon: string; hint: string; layers: DressLayer[] }

const RUNOFF = ['decals/decalstain001a', 'decals/decalstain002a', 'decals/decalstain011a', 'decals/decalstain012a', 'decals/decalstain015a', 'decals/wallstain01a', 'overlays/stains_05a'];
const BLOTCH = ['decals/decalstain005a', 'decals/decalstain006a', 'decals/decalstain009a', 'decals/decalstain010a', 'overlays/stains_05c', 'overlays/stains_05d'];
const GROUND_STAIN = ['overlays/stains_05b', 'overlays/stains_05c', 'decals/decalstain009a', 'decals/decalstain010a'];
const SCORCH = ['decals/scorch1', 'decals/scorch2', 'decals/burn01a', 'decals/burn02a', 'overlays/combineburn001a'];
const CRACKS = ['overlays/concrete_crack01', 'overlays/concreteartifacts01a', 'overlays/concreteartifacts01b'];
const DEBRIS = ['decals/debris_concrete001a', 'decals/debris_concrete001b', 'decals/rubble01a'];
const GRAFFITI = ['decals/decalgraffiti003a', 'decals/decalgraffiti005a', 'decals/decalgraffiti010a', 'decals/decalgraffiti020a', 'decals/decalgraffiti036a', 'decals/decalgraffiti050a',
  'overlays/ghetto_spray01', 'overlays/ghetto_spray03a', 'overlays/ghetto_spray05', 'overlays/ep2_graffiti01'];
const LAMBDA = ['decals/lambdaspray_1a', 'decals/lambdaspray_2a'];
const RESISTANCE_POSTERS = ['overlays/ghetto_poster01', 'decals/props/paperposter001b', 'decals/bills01a', 'decals/bills03a', 'decals/decal_posters001a', 'decals/decal_posters002a'];
const PROPAGANDA = ['decals/combinepropaganda01a', 'decals/combinepropaganda01b', 'decals/combinepropaganda01c', 'decals/combinepropaganda01d', 'decals/decal_posterbreen'];
const SIGNS = ['decals/decal_signprotection009a', 'decals/decalsigndanger001c', 'overlays/ghetto_sign01'];
const LEAVES = ['decals/leaves_ground01', 'decals/leaves_ground02', 'overlays/leaves_ground03'];
const TRASH = ['decals/trashdecal01a', 'decals/trashdecal02a', 'decals/trashdecal03a'];

/** Dark grime along the base of a wall: a gradient turned upside down, stretched thin. */
const baseGrime = (per: number): DressLayer => ({ id: 'base', where: 'base', materials: ['overlays/stain_01'], per, width: [224, 352], height: [28, 56], turn: 180, mirror: true, group: 'base' });
const runoff = (per: number): DressLayer => ({ id: 'runoff', where: 'top', materials: RUNOFF, per, width: [72, 176], mirror: true, group: 'runoff', gap: 24 });
const floorStains = (per: number): DressLayer => ({ id: 'floor', where: 'floor', materials: GROUND_STAIN, per, width: [96, 224], spin: true, group: 'floor', gap: 32 });

export const DRESS_PRESETS: DressPreset[] = [
  {
    id: 'weathered', label: 'Weathered', icon: '🌧', hint: 'Rain runoff from the top, grime along the base, a few stains; stains on floors.',
    layers: [runoff(1), baseGrime(0.9), { id: 'blotch', where: 'any', materials: BLOTCH, per: 0.45, width: [48, 128], mirror: true, jitter: 20, group: 'blotch', gap: 32 }, floorStains(0.35)],
  },
  {
    id: 'wartorn', label: 'War-torn', icon: '💥', hint: 'Scorch marks and blast damage, cracks near the ends, rubble and craters on floors.',
    layers: [
      { id: 'scorch', where: 'any', materials: SCORCH, per: 0.5, width: [64, 176], jitter: 180, mirror: true, group: 'scorch', gap: 48 },
      { id: 'cracks', where: 'ends', materials: CRACKS, per: 0.6, width: [64, 144], jitter: 180, group: 'damage', gap: 16 },
      { id: 'damage', where: 'any', materials: CRACKS, per: 0.3, width: [48, 112], jitter: 180, group: 'damage', gap: 16 },
      runoff(0.35), baseGrime(0.6),
      { id: 'debris', where: 'floor', materials: DEBRIS, per: 0.5, width: [96, 192], spin: true, group: 'floor', gap: 24 },
      { id: 'crater', where: 'floor', materials: ['decals/decal_crater001a', 'decals/scorch2'], per: 0.12, width: [128, 224], spin: true, group: 'crater', gap: 96 },
    ],
  },
  {
    id: 'combine', label: 'Combine-occupied', icon: '🛡', hint: 'Propaganda posters and warning signs at eye level, light weathering.',
    layers: [
      { id: 'propaganda', free: true, where: 'eye', materials: PROPAGANDA, per: 0.3, width: [40, 64], group: 'art', gap: 64 },
      { id: 'signs', free: true, where: 'eye', materials: SIGNS, per: 0.15, width: [32, 48], group: 'art', gap: 48 },
      runoff(0.5), baseGrime(0.7), floorStains(0.2),
    ],
  },
  {
    id: 'resistance', label: 'Resistance', icon: 'λ', hint: 'Graffiti and lambda sprays low on the walls, torn posters and notices.',
    layers: [
      { id: 'graffiti', where: 'eye', materials: GRAFFITI, per: 0.45, width: [72, 160], jitter: 6, group: 'art', gap: 24 },
      { id: 'lambda', where: 'eye', materials: LAMBDA, per: 0.12, width: [48, 80], jitter: 10, group: 'art', gap: 48 },
      { id: 'posters', free: true, where: 'eye', materials: RESISTANCE_POSTERS, per: 0.2, width: [40, 96], jitter: 4, group: 'art', gap: 24 },
      runoff(0.5), baseGrime(0.8), { id: 'trash', where: 'floor', materials: TRASH, per: 0.25, width: [64, 128], spin: true, group: 'floor', gap: 32 },
    ],
  },
  {
    id: 'abandoned', label: 'Abandoned', icon: '🌿', hint: 'Ivy hanging from the top and climbing from the base, heavy runoff and grime, leaves on floors.',
    layers: [
      { id: 'ivy', where: 'top', materials: ['decals/ivy01', 'decals/ivy02'], per: 0.35, width: [128, 256], mirror: true, group: 'ivy', gap: 32 },
      { id: 'climb', where: 'base', materials: ['decals/ivy03'], per: 0.3, width: [96, 176], mirror: true, group: 'climb', gap: 48 },
      runoff(1.3), baseGrime(1.1), { id: 'blotch', where: 'any', materials: BLOTCH, per: 0.5, width: [48, 128], mirror: true, jitter: 20, group: 'blotch', gap: 24 },
      { id: 'leaves', where: 'floor', materials: LEAVES, per: 0.5, width: [128, 256], spin: true, group: 'floor', gap: 16 },
      { id: 'trash', where: 'floor', materials: TRASH, per: 0.15, width: [64, 128], spin: true, group: 'trash', gap: 32 },
    ],
  },
  {
    id: 'street', label: 'Street', icon: '🛣', hint: 'For ground: dirt, stains, litter and the odd drain; grime along the base of walls.',
    layers: [
      baseGrime(0.8),
      { id: 'dirt', where: 'floor', materials: [...GROUND_STAIN, 'overlays/concreteartifacts01b'], per: 0.45, width: [128, 256], spin: true, group: 'floor', gap: 16 },
      { id: 'litter', where: 'floor', materials: [...TRASH, ...LEAVES.slice(0, 2)], per: 0.2, width: [64, 160], spin: true, group: 'litter', gap: 32 },
      { id: 'drain', free: true, where: 'floor', materials: ['decals/decalconcretedrain001a', 'decals/decalconcretedrain002a'], per: 0.04, width: [40, 56], spin: true, group: 'drain', gap: 256 },
    ],
  },
];

/**
 * Height over width of the materials whose texture isn't square (read from their VTFs), so a layout never depends on
 * which textures the editor has loaded yet.
 */
export const DRESS_ASPECT: Record<string, number> = {
  'decals/decalstain015a': 4,
  'decals/wallstain01a': 2,
  'overlays/stain_01': 0.5,
  'decals/burn02a': 2,
  'decals/decalgraffiti010a': 0.5,
  'decals/decalgraffiti050a': 0.5,
  'overlays/ghetto_spray01': 0.5,
  'overlays/ghetto_spray03a': 0.5,
  'overlays/ghetto_spray05': 2,
  'overlays/ep2_graffiti01': 0.5,
  'decals/props/paperposter001b': 2,
  'decals/bills03a': 0.5,
  'decals/decal_posters001a': 0.5,
  'decals/decal_posters002a': 0.5,
  'decals/decalconcretedrain002a': 2,
};

/**
 * Which borders of a texture its picture runs off (t, b, l, r): measured from the textures' alpha (a border is cut when
 * more than a third of it is covered). Moss along the bottom of a stain has to sit on the ground, runoff cut off at the
 * top has to hang from the top, a streak cut along its side has to meet the end of the wall; on floors a cut texture
 * would show a straight edge, so floors don't use them.
 */
export const DRESS_CUTS: Record<string, string> = {
  'decals/decalstain001a': 'b', 'decals/decalstain002a': 't', 'decals/decalstain011a': 't', 'decals/decalstain012a': 'r',
  'decals/decalstain015a': 't', 'overlays/stains_05a': 't', 'overlays/stain_01': 't',
  'decals/ivy01': 't', 'decals/ivy02': 't', 'decals/ivy03': 'b',
  'decals/combinepropaganda01c': 'tb', 'decals/combinepropaganda01d': 'tb', 'decals/decal_signprotection009a': 'tbl',
  'decals/decalsigndanger001c': 'blr', 'decals/props/paperposter001b': 'tblr', 'decals/decal_posters001a': 'r', 'decals/decal_posters002a': 'l',
  'overlays/road_dirt_01a': 'tb', 'overlays/road_dirt_01b': 't', 'decals/decalconcretedrain002a': 'b',
};

/** A texture's cut borders as placed on the face: turned (0 or 180) and mirrored left to right. */
export function placedCuts(cuts: string, turn: number, mirror: boolean): string {
  const half = Math.round(((turn % 360) + 360) % 360) === 180;
  const swap: Record<string, string> = { t: half ? 'b' : 't', b: half ? 't' : 'b', l: half !== mirror ? 'r' : 'l', r: half !== mirror ? 'l' : 'r' };
  return [...cuts].map((c) => swap[c]).sort().join('');
}

export const dressPreset = (id: string): DressPreset => DRESS_PRESETS.find((p) => p.id === id) ?? DRESS_PRESETS[0];

/** Every material the presets use. */
export const dressMaterials = (): string[] => [...new Set(DRESS_PRESETS.flatMap((p) => p.layers.flatMap((l) => l.materials)))];

/** A brush face to dress, in world units. */
export interface DressFace {
  /** The side's id (what a placement refers to). */
  id: number;
  /** What seeds the face's randomness (missing: `faceKey`, from where the face is, so a rebuilt brush keeps it). */
  key?: number;
  verts: Vector3[];
  normal: Vector3;
  /** Where the ground meets a wall face (missing: the face's bottom). */
  ground?: number;
}

export interface DressPlacement {
  face: number;
  layer: string;
  material: string;
  center: Vector3;
  normal: Vector3;
  w: number;
  h: number;
  /** Degrees about the normal (0: upright on walls). */
  rotation: number;
  mirror: boolean;
}

export interface DressOptions {
  seed: number;
  /** Scales every layer's count (1: as the preset says). */
  intensity: number;
  /** A material's texture size in pixels (for its aspect); missing: DRESS_ASPECT. */
  size?: (material: string) => { width: number; height: number } | undefined;
}

export type FaceKind = 'wall' | 'floor' | null;

/** Walls are near upright, floors face up; ceilings and steep slopes are left alone. */
export function faceKind(n: Vector3): FaceKind {
  if (Math.abs(n.z) < 0.35) return 'wall';
  if (n.z > 0.7) return 'floor';
  return null;
}

/** A face's own 2D frame: walls along their width (x) and up (y = z); floors in plan. */
function frame(face: DressFace, kind: 'wall' | 'floor') {
  const n = face.normal.clone().normalize();
  const along = kind === 'wall' ? new Vector3(-n.y, n.x, 0).normalize() : new Vector3(1, 0, 0);
  const to2 = (p: Vector3) => (kind === 'wall' ? new Vector2(p.dot(along), p.z) : new Vector2(p.x, p.y));
  const poly = face.verts.map(to2);
  const min = new Vector2(Math.min(...poly.map((p) => p.x)), Math.min(...poly.map((p) => p.y)));
  const max = new Vector2(Math.max(...poly.map((p) => p.x)), Math.max(...poly.map((p) => p.y)));
  // back to 3D: a point of the plane for (x, y)
  const p0 = face.verts[0];
  const from2 = (q: Vector2): Vector3 => {
    if (kind === 'wall') {
      const base = p0.clone().addScaledVector(along, q.x - p0.dot(along));
      base.z = q.y;
      return base;
    }
    // the floor's height at (x, y) on its plane
    const z = Math.abs(n.z) > 1e-6 ? p0.z - (n.x * (q.x - p0.x) + n.y * (q.y - p0.y)) / n.z : p0.z;
    return new Vector3(q.x, q.y, z);
  };
  return { n, poly, min, max, from2 };
}

function inside(poly: Vector2[], p: Vector2): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** A face's area in square units. */
function area(poly: Vector2[]): number {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
  return Math.abs(s) / 2;
}

/** A number in [0, 1) from integers: the same seed, face and slot always give the same layout. */
export function hash01(...k: number[]): number {
  let h = 0x811c9dc5;
  for (const v of k) {
    h ^= Math.floor(v) | 0;
    h = Math.imul(h, 16777619);
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return (h >>> 0) / 4294967296;
}

/**
 * A face's key from where it is and which way it faces (rounded to 4 units), so the same wall rebuilt (new brushes,
 * new side ids) gets the same dressing, and a face elsewhere a different one.
 */
export function faceKey(face: Pick<DressFace, 'verts' | 'normal'>): number {
  const c = face.verts.reduce((s, v) => s.add(v), new Vector3()).divideScalar(face.verts.length);
  const n = face.normal;
  return Math.floor(hash01(Math.round(c.x / 4), Math.round(c.y / 4), Math.round(c.z / 4), Math.round(n.x * 16), Math.round(n.y * 16), Math.round(n.z * 16)) * 2147483647);
}

/** The most the amount goes to (the panel's slider): wall slots are laid out for it. */
export const MAX_INTENSITY = 2;

/** Faces smaller than this (units) on either side are skipped: wall tops, thin trims. */
export const MIN_FACE = 40;
/** Floors narrower than this in either direction (the top of a wall) get nothing. */
export const MIN_FLOOR = 96;

/**
 * Placements for a preset on faces. Counts are stochastic (a layer with 0.4 per 256 puts one on about four 256-wide
 * faces in ten), positions spread in even slots along a wall, and a placement that would overlap one of its group
 * (with its gap) on the same face is tried again or dropped.
 */
export function dressFaces(faces: DressFace[], preset: DressPreset, o: DressOptions): DressPlacement[] {
  const out: DressPlacement[] = [];
  faces.forEach((face) => {
    const kind = faceKind(face.normal.clone().normalize());
    if (!kind) return;
    const f = frame(face, kind);
    const width = f.max.x - f.min.x, tall = f.max.y - f.min.y;
    if (width < MIN_FACE || tall < MIN_FACE) return;
    if (kind === 'floor' && Math.min(width, tall) < MIN_FLOOR) return;
    const bottom = kind === 'wall' ? Math.min(f.max.y - MIN_FACE, Math.max(f.min.y, face.ground ?? f.min.y)) : f.min.y;
    const top = f.max.y;
    const taken = new Map<string, { x0: number; x1: number; y0: number; y1: number }[]>();
    preset.layers.forEach((layer, li) => {
      if ((layer.where === 'floor') !== (kind === 'floor')) return;
      const fk = face.key ?? faceKey(face);
      const r = (k: number, slot: number) => hash01(o.seed, fk, li, slot, k);
      // ends: `per` at each end of the face, whatever its width
      const amount = layer.per * o.intensity * (layer.where === 'ends' ? 2 : kind === 'wall' ? width / 256 : area(f.poly) / 65536);
      const count = Math.floor(amount) + (r(0, -1) < amount - Math.floor(amount) ? 1 : 0);
      const list = taken.get(layer.group) ?? [];
      taken.set(layer.group, list);
      // Slots for the most the amount can ask for, switched on in an order of their own: more amount only adds
      // placements, the ones already there stay where they are.
      const slots = Math.max(count, Math.ceil((amount / Math.max(o.intensity, 1e-6)) * MAX_INTENSITY));
      const order = Array.from({ length: slots }, (_, i) => i).sort((a, b) => r(9, a) - r(9, b)).slice(0, count);
      for (const slot of order) {
        for (let attempt = 0; attempt < 4; attempt++) {
          const k = attempt * 16;
          const material = layer.materials[Math.floor(r(k + 1, slot) * layer.materials.length)];
          const tex = o.size?.(material);
          const aspect = tex && tex.width > 0 ? tex.height / tex.width : DRESS_ASPECT[material] ?? 1;
          const mirror = !!layer.mirror && r(k + 8, slot) < 0.5;
          // A texture cut off at its border must meet the face's edge there; turned only as the layer says.
          const turn = layer.turn ?? 0;
          const cut = layer.free ? '' : placedCuts(DRESS_CUTS[material] ?? '', turn, mirror);
          if (cut && (kind === 'floor' || layer.spin)) continue;
          let w = layer.width[0] + r(k + 2, slot) * (layer.width[1] - layer.width[0]);
          let h = layer.height ? layer.height[0] + r(k + 3, slot) * (layer.height[1] - layer.height[0]) : w * aspect;
          const span = top - bottom;
          // cut at both ends of an axis: it spans the face that way
          if (cut.includes('t') && cut.includes('b')) { h = span; if (!layer.height) w = h / aspect; }
          if (cut.includes('l') && cut.includes('r')) { w = width; if (!layer.height && !(cut.includes('t') && cut.includes('b'))) h = w * aspect; }
          // never wider or taller than the face (keeps the aspect unless the layer sets its own height)
          const fitW = kind === 'wall' ? width : Math.min(width, tall);
          const fitH = kind === 'wall' ? span : Math.min(width, tall);
          const s = Math.min(1, fitW / w, layer.height ? 1 : fitH / h);
          if (s < 0.5) continue;
          w *= s;
          if (!layer.height) h *= s;
          else h = Math.min(h, fitH);
          let x: number, y: number;
          if (kind === 'floor') {
            x = f.min.x + w / 2 + r(k + 4, slot) * Math.max(0, width - w);
            y = f.min.y + h / 2 + r(k + 5, slot) * Math.max(0, tall - h);
            if (!inside(f.poly, new Vector2(x, y))) continue;
          } else {
            if (cut.includes('l') || cut.includes('r')) {
              // at the face's end on that side (the texture's left runs to the face's lower end, unless mirrored)
              x = cut.includes('l') ? f.min.x + w / 2 : f.max.x - w / 2;
            } else if (layer.where === 'ends') {
              const atEnd = r(k + 6, slot) < 0.5;
              const d = w / 2 + r(k + 4, slot) * Math.min(width * 0.15, 48);
              x = atEnd ? f.min.x + d : f.max.x - d;
            } else {
              // even slots along the wall, jittered inside each
              const sw = width / slots;
              x = f.min.x + sw * slot + sw / 2 + (r(k + 4, slot) - 0.5) * Math.max(0, sw - w);
            }
            x = Math.min(f.max.x - w / 2, Math.max(f.min.x + w / 2, x));
            if (cut.includes('t') && cut.includes('b')) y = bottom + span / 2;
            else if (cut.includes('b')) y = bottom + h / 2 - 1;
            else if (cut.includes('t')) y = top - h / 2;
            else if (layer.where === 'base') y = bottom + h / 2 - h * 0.12;
            else if (layer.where === 'top') y = top - h / 2 + h * 0.04;
            else if (layer.where === 'eye') {
              // on a low wall the art shrinks to fit and sits in the middle
              const room = span - 16;
              if (h > room) {
                if (room / h < 0.5) break;
                w *= room / h;
                h = room;
              }
              y = bottom + 48 + r(k + 5, slot) * 56;
              y = Math.min(top - h / 2 - 8, Math.max(bottom + h / 2 + 8, y));
            } else y = bottom + h / 2 + r(k + 5, slot) * Math.max(0, span - h);
            if (!inside(f.poly, new Vector2(x, Math.min(top - 1, Math.max(bottom + 1, y))))) continue;
          }
          const gap = layer.gap ?? 0;
          const box = { x0: x - w / 2 - gap, x1: x + w / 2 + gap, y0: y - h / 2 - gap, y1: y + h / 2 + gap };
          if (list.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) continue;
          list.push(box);
          const rotation = layer.spin ? r(k + 7, slot) * 360 : cut ? turn : (turn + (r(k + 7, slot) - 0.5) * 2 * (layer.jitter ?? 0) + 360) % 360;
          out.push({
            face: face.id, layer: layer.id, material, center: f.from2(new Vector2(x, y)), normal: f.n.clone(),
            w: Math.round(w), h: Math.round(h), rotation: Math.round(rotation), mirror,
          });
          break;
        }
      }
    });
  });
  return out;
}
