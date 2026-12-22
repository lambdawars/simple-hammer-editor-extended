import { pile, rockStyle, sized, step, type PilePiece, type PileTier } from './rockLayout.ts';
/**
 * Cover compositions: arrangements of larger props that read from an RTS camera and work as cover — a line of barriers
 * end to end, a firing position with its supplies, a container yard, a wrecked vehicle, a rubble pile. Pieces that make
 * a wall touch, lines are straight and corners square, so a group looks built rather than strewn. Each is
 * laid out in terms of the real size of the models it is given (their length and depth), so any model of the right role
 * makes a coherent group; a theme (propScatter.ts) says which models play which role.
 *
 * Pure: a composition is a list of members in a local frame (x along the group, y across it, degrees for yaw) that the
 * placement code turns, mirrors, fits to the ground and tests for room.
 */
import { MODEL_BOUNDS } from './poi/models.ts';

/** Whether units can fire over it (low) or it blocks sight (high). */
export type CoverHeight = 'low' | 'high';

export interface Member {
  model: string;
  /** Where its middle stands, in the group's frame. */
  x: number;
  y: number;
  /** Turn about the vertical, degrees, in the group's frame (its long side along x is already taken care of). */
  yaw: number;
  pitch?: number;
  roll?: number;
  /** How far its bottom is above the ground (sunk into it when negative): a rock heaped on other rocks. */
  lift?: number;
  /** Settles onto the ground under it however high or steep that is, rather than dropping out (a rock of a heap). */
  follow?: boolean;
  /** Stands on the member at this index (x and y are then where its middle is, in the group's frame). */
  onTop?: number;
  /** Left out when there is no room, without the group failing. */
  optional?: boolean;
  /**
   * Along a path: the length it occupies along x. It is then laid along the chord of that stretch of the path, so a stroke
   * that wobbles or bends does not turn each piece a different way.
   */
  span?: number;
  /** The yaw to use when the group is mirrored, where turning it the other way would put its front on the same side (a gate). */
  flipYaw?: number;
}

export interface CoverCtx {
  /** A number in [0, 1) for this slot, the same every time for the same group. */
  r: (slot: number) => number;
  /** A model for a role, or null when the theme has none. */
  pick: (role: string, slot: number) => string | null;
}

/** The shape a composition suits: laid along a line (a barricade line) or round a point (a heap). */
export type CoverShape = 'linear' | 'round';

export interface Composition {
  id: string;
  label: string;
  height: CoverHeight;
  shape: CoverShape;
  /** Linear compositions: the same group laid out along a path of this length (x runs from 0 to the length). */
  line?: (c: CoverCtx, length: number) => Member[] | null;
  /** The roles it needs first, and the optional ones after. */
  roles: string[];
  /** Has a front: laid facing one way only (never turned about or mirrored to make it fit), so a stroke or brush stays coherent. */
  oriented?: boolean;
  build: (c: CoverCtx) => Member[] | null;
}

/** A model's size for layout: its long side, its short side, its height, and the turn that puts the long side along x. */
export function dims(model: string): { len: number; dep: number; h: number; lenYaw: number } {
  const b = MODEL_BOUNDS[model];
  if (!b) return { len: 32, dep: 32, h: 32, lenYaw: 0 };
  const ex = b[3] - b[0], ey = b[4] - b[1];
  // (A Combine barricade's wall runs along y even where the feet make it deeper than wide.)
  return ex >= ey && !model.startsWith('props_combine/combine_barricade') ? { len: ex, dep: ey, h: b[5] - b[2], lenYaw: 0 } : { len: ey, dep: ex, h: b[5] - b[2], lenYaw: 90 };
}

/**
 * Where each Combine wall piece's actual wall stands inside its box, measured from the meshes: how far to move a piece
 * across the line (y, towards the front) so that its wall plane lies on y = 0, whatever its box looks like. A slab's wall
 * is on the +x side of its box (a grate shelf reaches back the other way), a gate's on its -y side (its scanner arms reach +y; it is turned round so they face the slabs' back), a booth's front is on its +x side. Without this, slabs, gates and booths of one line stand in different rows.
 */
const PLATE_Y: Record<string, number> = {
  'props_combine/combine_barricade_tall01a': -33,
  'props_combine/combine_barricade_med01a': -33,
  'combine_gate_citizen': -41,
  'combine_gate_vehicle': -41,
  'props_combine/combine_booth_short01a': -34,
};
/** How far behind its wall plane a slab reaches (its shelf), and a gate in front of it (its arms). */
const SLAB_BEHIND = 104;

/** A member whose long side runs along x (turned `yaw` more). */
const mem = (model: string, x: number, y: number, yaw = 0, extra: Partial<Member> = {}): Member => ({ model, x, y, yaw: dims(model).lenYaw + yaw, ...extra });

/** Moves a set of members so the group is centred on the origin along x. */
const centre = (ms: Member[], from: number, to: number): Member[] => {
  const shift = -(from + to) / 2;
  return ms.map((m) => ({ ...m, x: m.x + shift }));
};

/** How many pieces of this length make up a stretch of about `want`. */
const count = (want: number, len: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(want / len)));

/** Pieces end to end from `x`, along x at `y`. */
const run = (model: string, n: number, x: number, y = 0): Member[] => {
  const { len } = dims(model);
  return Array.from({ length: n }, (_, i) => mem(model, x + len / 2 + i * (len + 1), y));
};

/** A line of one kind of barrier, end to end, with a lane through a long one and a marker at each end. */
const line = (id: string, label: string, role: string, height: CoverHeight): Composition => ({
  id, label, height, shape: 'linear', roles: [role, 'accent'],
  line: (c, length) => {
    const model = c.pick(role, 10);
    if (!model) return null;
    const { len } = dims(model);
    const each = count(400, len, 2, 6);
    const out: Member[] = [];
    let x = 0;
    for (let i = 0; i < 60; i++) {
      if (i && i % each === 0) x += 104;
      if (x > 0 && x + len * 0.5 > length) break;
      out.push(mem(model, x + len / 2, 0));
      x += len + 1;
    }
    const ms = out.map((m) => ({ ...m, x: m.x + (length - x) / 2 }));
    const accent = c.pick('accent', 40);
    // tucked in behind its two ends
    if (accent) {
      const back = -(dims(model).dep / 2 + dims(accent).dep / 2 + 8), from = (length - x) / 2;
      for (const end of [Math.max(0, from) + 24, Math.min(length, from + x) - 24]) ms.push(mem(accent, end, back, 0, { optional: true }));
    }
    return ms;
  },
  build: (c) => {
    const model = c.pick(role, 10);
    if (!model) return null;
    const { len } = dims(model);
    const n = count(400 + c.r(2) * 120, len, 2, 5);
    // a long one has a lane in the middle
    const lane = n >= 4 && c.r(4) < 0.7 ? Math.floor(n / 2) : n;
    const first = run(model, lane, 0);
    const second = run(model, n - lane, lane * (len + 1) + 104);
    const end = n * (len + 1) + (n > lane ? 104 : 0);
    const ms = centre([...first, ...second], 0, end);
    const accent = c.pick('accent', 40);
    if (accent) {
      const side = c.r(41) < 0.5 ? -1 : 1, a = dims(accent);
      for (let i = 0; i < 2; i++) ms.push(mem(accent, side * (end / 2 + a.len / 2 + 6 + i * (a.len + 14)), 0, 0, { optional: true }));
    }
    return ms;
  },
});

/** A firing position: a straight front, a wing turned back from one end (or both), supplies stacked in the corner. */
const nest = (id: string, label: string, role: string): Composition => ({
  id, label, height: 'low', shape: 'round', roles: [role, 'crate', 'accent'],
  build: (c) => {
    const model = c.pick(role, 3);
    if (!model) return null;
    const d = dims(model);
    const n = count(220, d.len, 1, 4), wn = count(110, d.len, 1, 3);
    const wide = n * (d.len + 1) - 1;
    const side = c.r(4) < 0.5 ? 1 : -1;
    const wings = c.r(5) < 0.35 ? [side, -side] : [side];
    const out = run(model, n, -wide / 2);
    for (const w of wings) for (let i = 0; i < wn; i++) out.push(mem(model, w * (wide / 2 - d.dep / 2), -(d.dep / 2 + 1 + d.len / 2 + i * (d.len + 1)), w > 0 ? -90 : 90));
    const inner = wide / 2 - d.dep - 4;
    // supplies only where the corner has room for them
    let free = wide - wings.length * d.dep - 8;
    const crate = c.pick('crate', 20);
    if (crate && dims(crate).len <= free) {
      const k = dims(crate);
      const x = side * (inner - k.len / 2), y = -(d.dep / 2 + k.dep / 2 + 4);
      const at = out.length;
      out.push(mem(crate, x, y, 0, { optional: true }));
      if (2 * k.len + 2 <= free) { out.push(mem(crate, x - side * (k.len + 2), y, 0, { optional: true })); free -= k.len + 2; }
      free -= k.len;
      out.push(mem(crate, x, y, (c.r(23) - 0.5) * 10, { onTop: at, optional: true }));
    }
    const accent = c.pick('accent', 21);
    if (accent && wings.length === 1 && dims(accent).len + 6 <= free) {
      const a = dims(accent);
      out.push(mem(accent, -side * (wide / 2 - a.len / 2 - 2), -(d.dep / 2 + a.dep / 2 + 6), 0, { optional: true }));
    }
    return out;
  },
});

/** Two or three containers side by side with a lane, or in an L, one stacked on top and turned a little. */
const containers: Composition = {
  id: 'containers', label: 'Container yard', height: 'high', shape: 'linear', roles: ['container', 'accent'],
  line: (c, length) => {
    const out: Member[] = [];
    let x = 0, i = 0;
    while (x < length && i < 30) {
      const model = c.r(2 + i) < 0.7 ? c.pick('container', 1) : (c.pick('container', 3 + i) ?? c.pick('container', 1));
      if (!model) return null;
      const d = dims(model);
      if (x > 0 && x + d.len * 0.5 > length) break;
      const k = out.length;
      out.push(mem(model, x + d.len / 2, (c.r(10 + i) - 0.5) * 8, (c.r(20 + i) - 0.5) * 3));
      if (c.r(30 + i) < 0.4) out.push(mem(c.pick('container', 40 + i) ?? model, x + d.len / 2 + (c.r(50 + i) - 0.5) * 24, (c.r(60 + i) - 0.5) * 10, (c.r(70 + i) < 0.5 ? -1 : 1) * (6 + c.r(80 + i) * 10), { onTop: k, optional: true }));
      // a lane through the row every two containers
      x += d.len + (i % 2 ? 128 : 10);
      i++;
    }
    return out.length ? out.map((m) => ({ ...m, x: m.x + (length - x) / 2 })) : null;
  },
  build: (c) => {
    const a = c.pick('container', 1), b = c.r(2) < 0.7 ? a : c.pick('container', 3);
    if (!a || !b) return null;
    const da = dims(a), db = dims(b);
    const out = [mem(a, 0, 0, (c.r(4) - 0.5) * 4)];
    if (c.r(5) < 0.55) {
      // side by side, a lane between, shifted along each other
      out.push(mem(b, (c.r(6) - 0.5) * da.len * 0.5, (da.dep / 2 + 128 + db.dep / 2) * (c.r(7) < 0.5 ? 1 : -1), (c.r(8) - 0.5) * 6));
    } else {
      // an L: the second across the end of the first, a lane's width clear
      out.push(mem(b, da.len / 2 + 128 + db.dep / 2, (db.len - da.dep) / 2 * (c.r(9) < 0.5 ? 1 : -1), 90));
    }
    if (c.r(10) < 0.6) out.push(mem(c.pick('container', 11) ?? a, (c.r(12) - 0.5) * 30, (c.r(13) - 0.5) * 20, (c.r(14) < 0.5 ? -1 : 1) * (8 + c.r(15) * 12), { onTop: 0, optional: true }));
    const accent = c.pick('accent', 16);
    if (accent) out.push(mem(accent, da.len / 2 + 40, da.dep / 2 + 30, c.r(17) * 360, { optional: true }));
    return out;
  },
};

const STONES = ['stone_a', 'stone_b', 'stone_c', 'rock_a', 'rock_b'];
const GRAVEL = ['stone_a', 'stone_b', 'stone_c', 'pebble_a', 'pebble_b'];
const GRIT = ['pebble_a', 'pebble_b', 'stone_c'];

/** The rubble round a monolith, sizes as shares of its own: a few blocks against the foot, ever more and smaller stone. */
const APRON: PileTier[] = [
  { how: 'lean', n: 5, names: STONES, size: 0.34, tilt: 14, loose: 0.02 },
  { how: 'fill', n: 14, names: STONES, size: 0.22, tilt: 20, loose: 0.1 },
  { how: 'top', n: 6, names: STONES, size: 0.17, tilt: 20, loose: 0 },
  { how: 'fill', n: 34, names: GRAVEL, size: 0.12, tilt: 24, loose: 0.25 },
  { how: 'strew', n: 24, names: GRIT, size: 0.07, out: [0, 0.3], tilt: 24, loose: 0.45 },
];
const RUBBLE: PileTier[] = [
  { how: 'fill', n: 6, names: GRAVEL, size: 0.7, tilt: 24, loose: 0.5 },
  { how: 'strew', n: 14, names: GRAVEL, size: 0.45, out: [0, 2.5], tilt: 24, loose: 0.5 },
  { how: 'strew', n: 25, names: GRIT, size: 0.2, out: [0, 3.5], tilt: 24, loose: 0.5 },
];

/** A heap's pieces as members: the middle rock holds the group, the rest drop out where there is no room. */
const heaped = (pieces: PilePiece[]): Member[] => pieces.map((p, i) => ({ ...p, follow: true, ...(i ? { optional: true } : {}) }));

/** How much rubble the Rubble slider asks for: each tier's count times it. */
const rubbled = (tiers: PileTier[]): PileTier[] => tiers.map((t) => ({ ...t, n: Math.round(t.n * rockStyle.rubble) })).filter((t) => t.n > 0);

/**
 * One monolith, the model asked for at the size asked for, sunk so that it stands out of the ground rather than on it,
 * with rubble banked close round its foot. Only the rubble differs from one layout to the next.
 */
const monolith = (id: string, label: string, name: string, height: CoverHeight): Composition => ({
  id, label, height, shape: 'round', roles: ['boulder', 'rock', 'stone', 'pebble'],
  build: (c) => {
    const model = sized(`she/arctic/arctic_${name}`), b = MODEL_BOUNDS[model];
    const core = [{ model, x: 0, y: 0, yaw: 0, lift: -(b ? b[5] - b[2] : 0) * 0.14 }];
    return heaped(pile((n) => c.r(1000 + n), core, rubbled(APRON)));
  },
});
const MONOLITHS: Composition[] = [
  monolith('rockCraggy', 'Angular boulder', 'craggy', 'high'), monolith('rockSplit', 'Split boulder', 'split', 'high'), monolith('rockFlat', 'Flat-topped rock', 'flat', 'low'), monolith('rockOutcrop', 'Layered outcrop', 'outcrop', 'low'), monolith('rockCrag', 'Craggy mound', 'crag', 'high'), monolith('rockPair', 'Boulder pair', 'pair', 'high'),
  monolith('rockPillar', 'Pillar', 'boulder_c', 'high'), monolith('rockRound', 'Round boulder', 'boulder_a', 'high'),
  monolith('rockBroad', 'Broad boulder', 'boulder_b', 'high'), monolith('rockSlab', 'Slab', 'slab_a', 'low'),
  monolith('rockSpires', 'Granite spires', 'spires', 'high'), monolith('rockRidge', 'Tilted ridge', 'ridge', 'high'),
  monolith('rockColumns', 'Basalt columns', 'columns', 'high'), monolith('rockBlocks', 'Stacked blocks', 'blocks', 'high'),
  monolith('rockTwin', 'Twin peaks', 'twin', 'high'), monolith('rockFang', 'Fang', 'fang', 'high'), monolith('rockArch', 'Arch', 'arch', 'high'),
];

/** A patch of loose rubble, no rock among it. */
const stoneScatter: Composition = {
  id: 'stoneScatter', label: 'Rubble patch', height: 'low', shape: 'round', roles: ['stone', 'pebble'],
  build: (c) => {
    const m = c.pick('stone', 1);
    return m ? heaped(pile((n) => c.r(1000 + n), [{ model: step(m.split('arctic_')[1], 0), x: 0, y: 0, yaw: c.r(2) * 360 }], rubbled(RUBBLE))) : null;
  },
};

/** A wrecked vehicle with a short line of barriers drawn up alongside it. */
const wreck: Composition = {
  id: 'wreck', label: 'Wreck', height: 'high', shape: 'round', roles: ['vehicle', 'barrier', 'debris', 'accent'],
  build: (c) => {
    const v = c.pick('vehicle', 1);
    if (!v) return null;
    const d = dims(v);
    const out = [mem(v, 0, 0, (c.r(2) - 0.5) * 8)];
    const barrier = c.pick('barrier', 4);
    if (barrier) {
      const b = dims(barrier);
      const n = count(d.len, b.len, 1, 3), wide = n * (b.len + 1) - 1;
      out.push(...run(barrier, n, -wide / 2, d.dep / 2 + b.dep / 2 + 44).map((m) => ({ ...m, optional: true })));
    }
    const accent = c.pick('accent', 7);
    if (accent) {
      const a = dims(accent);
      for (let i = 0; i < 2; i++) out.push(mem(accent, (c.r(8) < 0.5 ? -1 : 1) * (d.len / 2 + a.len / 2 + 16), d.dep / 4 - i * (a.dep + 6), 0, { optional: true }));
    }
    return out;
  },
};

/** A heap of rocks or scrap with what has slid off it, to one side: low cover. */
const rubble: Composition = {
  id: 'rubble', label: 'Rubble pile', height: 'low', shape: 'round', roles: ['rubbleBig', 'chunk'],
  build: (c) => {
    const big = c.pick('rubbleBig', 1);
    if (!big) return null;
    const d = dims(big);
    const out = [mem(big, 0, 0, (c.r(2) - 0.5) * 40)];
    const reach = d.len / 2 + 22;
    if (c.r(3) < 0.5) {
      const second = c.pick('rubbleBig', 4) ?? big, e = dims(second);
      // the two lie against each other
      out.push(mem(second, (d.len + e.len) / 2 + 2, (c.r(5) - 0.5) * d.dep * 0.5, (c.r(6) - 0.5) * 40, { optional: true }));
    }
    const chunk = c.pick('chunk', 10);
    if (chunk) {
      const k = dims(chunk);
      const n = 3 + Math.floor(c.r(7) * 3), from = Math.PI * (0.6 + c.r(8) * 0.4);
      for (let i = 0; i < n; i++) {
        const a = from + i * 0.6, r = reach + k.len / 2 + 4 + c.r(30 + i) * 16;
        out.push(mem(chunk, Math.cos(a) * r, Math.sin(a) * r, c.r(40 + i) * 360, { optional: true }));
      }
    }
    return out;
  },
};

/** Crates stacked in a pyramid: 3 below, 2 on them, 1 on top (fewer at random). */
const crates: Composition = {
  id: 'crates', label: 'Crate stack', height: 'low', shape: 'round', roles: ['crate'],
  build: (c) => {
    const model = c.pick('crate', 1);
    if (!model) return null;
    const d = dims(model);
    const base = c.r(2) < 0.5 ? 3 : 2;
    const out: Member[] = [];
    for (let i = 0; i < base; i++) out.push(mem(model, (i - (base - 1) / 2) * (d.len + 2), 0, (c.r(20 + i) - 0.5) * 4));
    if (c.r(3) < 0.75) {
      for (let i = 0; i < base - 1; i++) out.push(mem(model, (i - (base - 2) / 2) * (d.len + 2), 0, (c.r(30 + i) - 0.5) * 6, { onTop: i, optional: i > 0 }));
      if (base === 3 && c.r(4) < 0.6) out.push(mem(model, 0, 0, (c.r(40) - 0.5) * 8, { onTop: 3, optional: true }));
    }
    return out;
  },
};

/** A generator or tank with pipes laid beside it and drums in a row at one end. */
const machinery: Composition = {
  id: 'machinery', label: 'Machinery', height: 'high', shape: 'round', roles: ['machine', 'pipe', 'accent'],
  build: (c) => {
    const m = c.pick('machine', 1);
    if (!m) return null;
    const d = dims(m);
    const out = [mem(m, 0, 0)];
    const pipe = c.pick('pipe', 3);
    if (pipe) {
      const p = dims(pipe);
      const n = 1 + Math.floor(c.r(4) * 2), side = c.r(8) < 0.5 ? 1 : -1;
      for (let i = 0; i < n; i++) out.push(mem(pipe, 0, side * (d.dep / 2 + p.dep / 2 + 14 + i * (p.dep + 4)), 0, { optional: true }));
    }
    const accent = c.pick('accent', 12);
    if (accent) {
      const a = dims(accent), end = c.r(13) < 0.5 ? 1 : -1;
      for (let i = 0; i < 3; i++) out.push(mem(accent, end * (d.len / 2 + a.len / 2 + 12), (i - 1) * (a.dep + 3), 0, { optional: true }));
    }
    return out;
  },
};

/** A wall broken through in one place, what fell out of it lying at the gap. */
const ruin: Composition = {
  id: 'ruin', label: 'Ruined wall', height: 'high', shape: 'linear', roles: ['wall', 'chunk'],
  line: (c, length) => {
    const model = c.pick('wall', 1);
    if (!model) return null;
    const { len } = dims(model);
    const out: Member[] = [], gaps: number[] = [];
    let x = 0;
    for (let i = 0; i < 40; i++) {
      if (i && i % 3 === 2) { gaps.push(x + 40); x += 80; }
      if (x > 0 && x + len * 0.5 > length) break;
      out.push(mem(model, x + len / 2, 0));
      x += len + 1;
    }
    const shift = (length - x) / 2;
    const ms = out.map((m) => ({ ...m, x: m.x + shift }));
    const chunk = c.pick('chunk', 400);
    if (chunk) gaps.forEach((g, i) => { for (const y of [-1, 1]) ms.push(mem(chunk, g + shift + y * 14, y * 34, c.r(650 + i + y) * 360, { optional: true })); });
    return ms;
  },
  build: (c) => {
    const model = c.pick('wall', 1);
    if (!model) return null;
    const { len } = dims(model);
    const out = [...run(model, 2, 0), ...run(model, 1, 2 * (len + 1) + 80)];
    const gap = 2 * (len + 1) + 40;
    const ms = centre(out, 0, 3 * (len + 1) + 80);
    const shift = -(3 * (len + 1) + 80) / 2;
    const chunk = c.pick('chunk', 40);
    if (chunk) for (const [x, y] of [[-14, -34], [16, 30], [2, -70]]) ms.push(mem(chunk, gap + shift + x, y, c.r(65 + y) * 360, { optional: true }));
    return ms;
  },
};

/** A checkpoint: barriers either side of a lane, cones marking the way in, a vehicle parked behind one side. */
const checkpoint: Composition = {
  id: 'checkpoint', label: 'Checkpoint', height: 'high', shape: 'linear', roles: ['vehicle', 'barrier', 'accent'],
  line: (c, length) => {
    const barrier = c.pick('barrier', 100), vehicle = c.pick('vehicle', 1);
    if (!barrier || !vehicle) return null;
    const b = dims(barrier), v = dims(vehicle);
    const each = count(260, b.len, 1, 4);
    const out: Member[] = [];
    let x = 0, start = 0, section = 0;
    const park = (): void => {
      // behind every other stretch, parallel to it
      if (section % 2 === 0 && x - start > v.len * 0.7) out.push(mem(vehicle, (start + x) / 2, -(b.dep / 2 + v.dep / 2 + 28)));
    };
    for (let i = 0; i < 60; i++) {
      if (i && i % each === 0) { park(); section++; x += 112; start = x; }
      if (x > 0 && x + b.len * 0.5 > length) break;
      out.push(mem(barrier, x + b.len / 2, 0));
      x += b.len + 1;
    }
    park();
    const ms = out.map((m) => ({ ...m, x: m.x + (length - x) / 2 }));
    const accent = c.pick('accent', 6);
    // cones in front of its two ends (a path has nothing beyond them)
    if (accent) {
      const front = b.dep / 2 + dims(accent).dep / 2 + 10;
      for (const end of [Math.max(0, (length - x) / 2) + 24, Math.min(length, (length + x) / 2) - 24]) ms.push(mem(accent, end, front, 0, { optional: true }));
    }
    return ms;
  },
  build: (c) => {
    const barrier = c.pick('barrier', 5), v = c.pick('vehicle', 1);
    if (!barrier || !v) return null;
    const b = dims(barrier), d = dims(v);
    const n = count(230, b.len, 1, 3), wide = n * (b.len + 1) - 1;
    const half = 72;
    const out = [...run(barrier, n, -half - wide), ...run(barrier, n, half)];
    const side = c.r(3) < 0.5 ? 1 : -1;
    out.push(mem(v, side * (half + wide / 2), -(b.dep / 2 + d.dep / 2 + 30), 0, { optional: true }));
    const accent = c.pick('accent', 6);
    if (accent) for (const x of [-half + 18, half - 18]) for (const y of [0, 64]) out.push(mem(accent, x, b.dep / 2 + 24 + y, 0, { optional: true }));
    return out;
  },
};

/**
 * An occupation wall: one kind of tall Combine slab shoulder to shoulder along the whole line, as the plaza and checkpoint
 * walls are built, a lamp up on some. Pieces touch, so the wall is one straight face (it follows the stroke).
 */
const combineWall: Composition = {
  id: 'combineWall', label: 'Occupation wall', height: 'high', shape: 'linear', roles: ['panel', 'light'], oriented: true,
  line: (c, length) => {
    const model = c.pick('panel', 10);
    if (!model) return null;
    const { len } = dims(model);
    const n = Math.floor((length + 1) / (len + 1));
    if (n < 1) return null;
    const lamp = c.pick('light', 30);
    const start = (length - (n * (len + 1) - 1)) / 2;
    const out: Member[] = [];
    for (let i = 0; i < n; i++) {
      out.push(mem(model, start + len / 2 + i * (len + 1), PLATE_Y[model] ?? 0, 0, { span: len }));
      if (lamp && i % 3 === 1 && c.r(60 + i) < 0.7) out.push(mem(lamp, start + len / 2 + i * (len + 1), PLATE_Y[model] ?? 0, 0, { onTop: out.length - 1, optional: true }));
    }
    return out;
  },
  build: (c) => {
    const ms = combineWall.line!(c, 448);
    return ms && ms.map((m) => ({ ...m, x: m.x - 224 }));
  },
};

/**
 * A checkpoint: a scanner gate (or the wide vehicle gate) in the middle of a wall of slabs, a booth beside the gate
 * and the lane for vehicles, an APC parked behind. Everything stands on one straight line, so it reads as one structure.
 */
const combineCheckpoint: Composition = {
  id: 'combineCheckpoint', label: 'Checkpoint', height: 'high', shape: 'linear', roles: ['gate', 'panel', 'booth', 'vehicle'], oriented: true,
  line: (c, length) => {
    const gate = c.pick('gate', 20), panel = c.pick('panel', 10);
    if (!gate || !panel) return combineWall.line!(c, length);
    const g = dims(gate), w = dims(panel);
    const booth = c.pick('booth', 21);
    const person = g.len < 280;
    // the middle: the gate, and (for people) the lane for vehicles and the booth beside it
    const lane = person ? 192 : 0, b = booth && person ? dims(booth).len : 0;
    const centre = g.len + lane + b;
    const side = Math.floor((length - centre) / 2 / (w.len + 1));
    if (side < 1) return combineWall.line!(c, length);
    const out: Member[] = [];
    let x = (length - (centre + 2 * side * (w.len + 1) - 2)) / 2;
    const slabs = (k: number) => { for (let i = 0; i < k; i++) { out.push(mem(panel, x + w.len / 2, PLATE_Y[panel] ?? 0, 0, { span: w.len })); x += w.len + 1; } };
    slabs(side);
    out.push(mem(gate, x + g.len / 2, PLATE_Y[gate] ?? 0, 180, { span: g.len, flipYaw: 0 }));
    x += g.len;
    if (person) {
      x += lane;
      if (booth) { out.push(mem(booth, x + b / 2, PLATE_Y[booth] ?? 0, 0, { span: b })); x += b; }
    }
    slabs(side);
    const park = c.pick('vehicle', 22);
    if (park) {
      const v = dims(park);
      out.push(mem(park, (length / 2) + (c.r(23) < 0.5 ? -1 : 1) * (g.len / 2 + lane / 2), -(SLAB_BEHIND + v.dep / 2 + 36), 0, { optional: true }));
    }
    return out;
  },
  build: (c) => {
    const ms = combineCheckpoint.line!(c, 880);
    return ms && ms.map((m) => ({ ...m, x: m.x - 440 }));
  },
};

export const COMPOSITIONS: Composition[] = [
  line('barricadeLine', 'Barricade line', 'barrier', 'low'),
  line('hedgerow', 'Hedgerow', 'hedge', 'low'),
  nest('nest', 'Firing position', 'low'),
  containers, wreck, rubble, crates, machinery, ruin, checkpoint, combineWall, combineCheckpoint, ...MONOLITHS, stoneScatter,
];

export const composition = (id: string): Composition | undefined => COMPOSITIONS.find((x) => x.id === id);

/** A composition's roles that a theme must have for it to be laid. */
export const needsRole = (comp: Composition): string => comp.roles[0];
