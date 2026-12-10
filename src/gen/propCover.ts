/**
 * Cover compositions: arrangements of larger props that read from an RTS camera and work as cover — a staggered line of
 * barriers, a nest of low pieces round a point, a container yard, a wrecked vehicle with debris, a rubble pile. Each is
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
  /** Stands on the member at this index (x and y are then where its middle is, in the group's frame). */
  onTop?: number;
  /** Left out when there is no room, without the group failing. */
  optional?: boolean;
  /** Small debris round the group; how many are laid follows the dressing amount. */
  halo?: boolean;
}

export interface CoverCtx {
  /** A number in [0, 1) for this slot, the same every time for the same group. */
  r: (slot: number) => number;
  /** A model for a role, or null when the theme has none. */
  pick: (role: string, slot: number) => string | null;
  /** The dressing amount as a share of its largest (0..1): how much debris gathers round the group. */
  detail: number;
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
  build: (c: CoverCtx) => Member[] | null;
}

/** A model's size for layout: its long side, its short side, its height, and the turn that puts the long side along x. */
export function dims(model: string): { len: number; dep: number; h: number; lenYaw: number } {
  const b = MODEL_BOUNDS[model];
  if (!b) return { len: 32, dep: 32, h: 32, lenYaw: 0 };
  const ex = b[3] - b[0], ey = b[4] - b[1];
  return ex >= ey ? { len: ex, dep: ey, h: b[5] - b[2], lenYaw: 0 } : { len: ey, dep: ex, h: b[5] - b[2], lenYaw: 90 };
}

/** A member whose long side runs along x (turned `yaw` more). */
const mem = (model: string, x: number, y: number, yaw = 0, extra: Partial<Member> = {}): Member => ({ model, x, y, yaw: dims(model).lenYaw + yaw, ...extra });

/** Moves a set of members so the group is centred on the origin along x. */
const centre = (ms: Member[], from: number, to: number): Member[] => {
  const shift = -(from + to) / 2;
  return ms.map((m) => ({ ...m, x: m.x + shift }));
};

/** Most of a group is one model, a few another of the same role. */
const mostly = (c: CoverCtx, role: string, slot: number): string | null => {
  const main = c.pick(role, slot);
  return main ? (c.r(slot + 50) < 0.75 ? main : (c.pick(role, slot + 1) ?? main)) : null;
};

/** A staggered line of 3–5 barriers with a lane through it, cones or drums at the ends. */
const line = (id: string, label: string, role: string, height: CoverHeight): Composition => ({
  id, label, height, shape: 'linear', roles: [role, 'accent'],
  line: (c, length) => {
    const out: Member[] = [];
    let x = 0, i = 0, run = 0, nextLane = 3 + Math.floor(c.r(4) * 4);
    const staggered = c.r(3) < 0.55;
    while (x < length && i < 60) {
      const model = mostly(c, role, 10 + i);
      if (!model) return null;
      const d = dims(model);
      if (x > 0 && x + d.len * 0.5 > length) break;
      if (run === nextLane && x > 0) { x += 104; run = 0; nextLane = 3 + Math.floor(c.r(100 + i) * 4); if (x + d.len * 0.5 > length) break; }
      out.push(mem(model, x + d.len / 2, staggered ? (i % 2 ? 1 : -1) * d.dep * 0.7 : 0, (c.r(200 + i) - 0.5) * 12));
      x += d.len + (c.r(300 + i) < 0.4 ? 8 : 0);
      run++;
      i++;
    }
    if (!out.length) return null;
    const ms = out.map((m) => ({ ...m, x: m.x + (length - x) / 2 }));
    const accent = c.pick('accent', 40);
    if (accent) for (const side of [0, 1]) ms.push(mem(accent, side ? length + 36 : -36, 0, c.r(41 + side) * 360, { optional: true }));
    return ms;
  },
  build: (c) => {
    const n = 3 + Math.floor(c.r(2) * 3);
    const staggered = c.r(3) < 0.55;
    const lane = c.r(4) < 0.6 ? 1 + Math.floor(c.r(5) * (n - 1)) : -1;
    const out: Member[] = [];
    let x = 0;
    for (let i = 0; i < n; i++) {
      const model = mostly(c, role, 10 + i);
      if (!model) return null;
      const d = dims(model);
      if (i === lane) x += 104;
      out.push(mem(model, x + d.len / 2, staggered ? (i % 2 ? 1 : -1) * d.dep * 0.7 : 0, (c.r(20 + i) - 0.5) * 12));
      x += d.len + (c.r(30 + i) < 0.4 ? 8 : 0);
    }
    const accent = c.pick('accent', 40);
    const ms = centre(out, 0, x);
    if (accent) for (const side of [-1, 1]) ms.push(mem(accent, side * (x / 2 + 36), 0, c.r(41 + side) * 360, { optional: true }));
    return ms;
  },
});

/** Low pieces round a point on an arc, open on one side: a firing position. */
const nest = (id: string, label: string, role: string): Composition => ({
  id, label, height: 'low', shape: 'round', roles: [role, 'crate', 'accent'],
  build: (c) => {
    const n = 5 + Math.floor(c.r(2) * 3);
    const model = c.pick(role, 3);
    if (!model) return null;
    const d = dims(model);
    const arc = 280;
    const R = Math.max(90, (n * (d.len + 6)) / ((arc * Math.PI) / 180));
    const out: Member[] = [];
    for (let i = 0; i < n; i++) {
      const th = 40 + (i * arc) / (n - 1);
      const a = (th * Math.PI) / 180;
      out.push(mem(i % 4 === 3 ? (c.pick(role, 8 + i) ?? model) : model, R * Math.cos(a), R * Math.sin(a), th + 90));
    }
    const crate = c.pick('crate', 20), accent = c.pick('accent', 21);
    if (crate) out.push(mem(crate, -R * 0.35, (c.r(22) - 0.5) * R * 0.5, c.r(23) * 360, { optional: true }));
    if (accent) out.push(mem(accent, -R * 0.1, (c.r(24) - 0.5) * R * 0.6, c.r(25) * 360, { optional: true }));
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

/** A wrecked vehicle (sometimes on its side) with barriers dragged round it and debris. */
const wreck: Composition = {
  id: 'wreck', label: 'Wreck', height: 'high', shape: 'round', roles: ['vehicle', 'barrier', 'debris', 'accent'],
  build: (c) => {
    const v = c.pick('vehicle', 1);
    if (!v) return null;
    const d = dims(v);
    const out = [mem(v, 0, 0, (c.r(2) - 0.5) * 24, d.lenYaw === 0 && c.r(3) < 0.3 ? { roll: 90 } : {})];
    const barrier = c.pick('barrier', 4);
    if (barrier) {
      const db = dims(barrier);
      out.push(mem(barrier, d.len * 0.7, d.dep * 0.9 + db.dep, 30 + c.r(5) * 30, { optional: true }));
      out.push(mem(barrier, -d.len * 0.6, -(d.dep * 0.9 + db.dep), -(30 + c.r(6) * 30), { optional: true }));
    }
    const accent = c.pick('accent', 7);
    if (accent) out.push(mem(accent, d.len * 0.6, -d.dep * 1.1, c.r(8) * 360, { optional: true }));
    return out;
  },
};

/** A heap of rocks or scrap with chunks fallen round it: low cover. */
const rubble: Composition = {
  id: 'rubble', label: 'Rubble pile', height: 'low', shape: 'round', roles: ['rubbleBig', 'chunk'],
  build: (c) => {
    const big = c.pick('rubbleBig', 1);
    if (!big) return null;
    const out = [mem(big, 0, 0, c.r(2) * 360)];
    if (c.r(3) < 0.5) {
      const d = dims(big);
      out.push(mem(c.pick('rubbleBig', 4) ?? big, d.len * 0.55, (c.r(5) - 0.5) * d.dep, c.r(6) * 360));
    }
    const n = 4 + Math.floor(c.r(7) * 4);
    for (let i = 0; i < n; i++) {
      const chunk = c.pick('chunk', 10 + i);
      if (!chunk) break;
      const a = c.r(20 + i) * Math.PI * 2, r = 70 + c.r(30 + i) * 70;
      out.push(mem(chunk, Math.cos(a) * r, Math.sin(a) * r, c.r(40 + i) * 360, { optional: true }));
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
    for (let i = 0; i < base; i++) out.push(mem(model, (i - (base - 1) / 2) * (d.len + 4), (c.r(10 + i) - 0.5) * 6, (c.r(20 + i) - 0.5) * 8));
    if (c.r(3) < 0.75) {
      for (let i = 0; i < base - 1; i++) out.push(mem(model, (i - (base - 2) / 2) * (d.len + 4), 0, (c.r(30 + i) - 0.5) * 10, { onTop: i, optional: i > 0 }));
      if (base === 3 && c.r(4) < 0.6) out.push(mem(model, 0, 0, (c.r(40) - 0.5) * 14, { onTop: 3, optional: true }));
    }
    return out;
  },
};

/** A generator or tank with pipes laid beside it and drums at its feet. */
const machinery: Composition = {
  id: 'machinery', label: 'Machinery', height: 'high', shape: 'round', roles: ['machine', 'pipe', 'accent'],
  build: (c) => {
    const m = c.pick('machine', 1);
    if (!m) return null;
    const d = dims(m);
    const out = [mem(m, 0, 0, (c.r(2) - 0.5) * 6)];
    const pipe = c.pick('pipe', 3);
    if (pipe) {
      const dp = dims(pipe);
      const n = 1 + Math.floor(c.r(4) * 2);
      for (let i = 0; i < n; i++) out.push(mem(pipe, (c.r(5 + i) - 0.5) * d.len * 0.4, (d.dep / 2 + dp.dep / 2 + 14 + i * (dp.dep + 8)) * (c.r(8) < 0.5 ? 1 : -1), (c.r(9 + i) - 0.5) * 8, { optional: true }));
    }
    const accent = c.pick('accent', 12);
    if (accent) for (let i = 0; i < 2; i++) out.push(mem(accent, (i ? 1 : -1) * (d.len / 2 + 30), (c.r(13 + i) - 0.5) * d.dep, c.r(15 + i) * 360, { optional: true }));
    return out;
  },
};

/** A broken line of wall pieces at different angles with rubble at their feet. */
const ruin: Composition = {
  id: 'ruin', label: 'Ruined wall', height: 'high', shape: 'linear', roles: ['wall', 'chunk'],
  line: (c, length) => {
    const out: Member[] = [];
    let x = 0, i = 0;
    while (x < length && i < 40) {
      const model = c.pick('wall', 1 + i);
      if (!model) return null;
      const d = dims(model);
      if (x > 0 && x + d.len * 0.5 > length) break;
      out.push(mem(model, x + d.len / 2, (c.r(100 + i) - 0.5) * 36, (c.r(200 + i) - 0.5) * 22));
      x += d.len + c.r(300 + i) * 56;
      i++;
    }
    if (!out.length) return null;
    const ms = out.map((m) => ({ ...m, x: m.x + (length - x) / 2 }));
    const n = Math.max(2, Math.round(length / 150));
    for (let j = 0; j < n; j++) {
      const chunk = c.pick('chunk', 400 + j);
      if (chunk) ms.push(mem(chunk, c.r(500 + j) * length, (c.r(550 + j) < 0.5 ? -1 : 1) * (40 + c.r(600 + j) * 40), c.r(650 + j) * 360, { optional: true }));
    }
    return ms;
  },
  build: (c) => {
    const out: Member[] = [];
    let x = 0;
    for (let i = 0; i < 3; i++) {
      const model = c.pick('wall', 1 + i);
      if (!model) return null;
      const d = dims(model);
      out.push(mem(model, x + d.len / 2, (c.r(10 + i) - 0.5) * 36, (c.r(20 + i) - 0.5) * 22));
      x += d.len + c.r(30 + i) * 56;
    }
    const ms = centre(out, 0, x);
    for (let i = 0; i < 4; i++) {
      const chunk = c.pick('chunk', 40 + i);
      if (chunk) ms.push(mem(chunk, (c.r(50 + i) - 0.5) * x, (c.r(55 + i) < 0.5 ? -1 : 1) * (40 + c.r(60 + i) * 40), c.r(65 + i) * 360, { optional: true }));
    }
    return ms;
  },
};

/** Two vehicles slewed across the road, barriers behind them: a checkpoint. */
const checkpoint: Composition = {
  id: 'checkpoint', label: 'Checkpoint', height: 'high', shape: 'linear', roles: ['vehicle', 'barrier', 'accent'],
  line: (c, length) => {
    const out: Member[] = [];
    let x = 0, i = 0, side = 1;
    while (x < length && i < 40) {
      const vehicle = i % 3 === 0;
      const model = vehicle ? c.pick('vehicle', 1 + i) : c.pick('barrier', 100 + i);
      if (!model) return null;
      const d = dims(model);
      if (x > 0 && x + d.len * 0.5 > length) break;
      if (vehicle) { side = -side; out.push(mem(model, x + d.len / 2, side * (d.dep * 0.6 + 14), side * (16 + c.r(200 + i) * 14))); }
      else out.push(mem(model, x + d.len / 2, (c.r(300 + i) - 0.5) * 10, (c.r(400 + i) - 0.5) * 8));
      x += d.len + 20;
      i++;
    }
    if (!out.length) return null;
    const accent = c.pick('accent', 6);
    const ms = out.map((m) => ({ ...m, x: m.x + (length - x) / 2 }));
    if (accent) for (const e of [-40, length + 40]) ms.push(mem(accent, e, 0, c.r(7) * 360, { optional: true }));
    return ms;
  },
  build: (c) => {
    const a = c.pick('vehicle', 1), b = c.pick('vehicle', 2) ?? a;
    if (!a || !b) return null;
    const da = dims(a), db = dims(b);
    const out = [
      mem(a, -da.len * 0.35, -(da.dep * 0.9 + 20), -(20 + c.r(3) * 14)),
      mem(b, db.len * 0.35, db.dep * 0.9 + 20, 20 + c.r(4) * 14),
    ];
    const barrier = c.pick('barrier', 5);
    if (barrier) {
      const dd = dims(barrier);
      for (const side of [-1, 1]) out.push(mem(barrier, (da.len + db.len) * 0.55, side * (dd.len / 2 + 60), 90, { optional: true }));
    }
    const accent = c.pick('accent', 6);
    if (accent) for (const side of [-1, 1]) out.push(mem(accent, side * (da.len * 0.9), side * 20, c.r(7 + side) * 360, { optional: true }));
    return out;
  },
};

export const COMPOSITIONS: Composition[] = [
  line('barricadeLine', 'Barricade line', 'barrier', 'low'),
  line('hedgerow', 'Hedgerow', 'hedge', 'low'),
  nest('nest', 'Low nest', 'low'),
  containers, wreck, rubble, crates, machinery, ruin, checkpoint,
];

export const composition = (id: string): Composition | undefined => COMPOSITIONS.find((x) => x.id === id);

/** A composition's roles that a theme must have for it to be laid. */
export const needsRole = (comp: Composition): string => comp.roles[0];
