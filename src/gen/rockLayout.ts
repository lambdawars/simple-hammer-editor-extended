import { MODEL_BOUNDS } from './poi/models.ts';

/**
 * The size steps of the Size slider. Every arctic rock is compiled at all five (arctic_<rock>_s0 .. _s4, see
 * scripts/build-arctic-kit.py), scaled by NORM so that, at one step, every rock of a kind (boulder, rock, stone, pebble)
 * has the same overall size whichever model is picked.
 */
export const ROCK_SIZES = [0.6, 1, 1.6, 2.4, 3.4];
const NORM: Record<string, number> = {
  boulder_a: 0.853, boulder_b: 0.921, boulder_c: 0.971, rock_a: 0.77, rock_b: 0.992, slab_a: 0.769,
  stone_a: 0.702, stone_b: 0.768, stone_c: 1.273, pebble_a: 0.888, pebble_b: 0.902,
  spires: 1, ridge: 1, columns: 1, blocks: 1, twin: 1, fang: 1, arch: 1,
  craggy: 1, split: 1, flat: 1, outcrop: 1, crag: 1, pair: 1,
};
const ARC_PREFIX = 'she/arctic/arctic_';

// (a size step is the same mesh scaled about the origin, so its box is the plain one's, scaled)
for (const [name, norm] of Object.entries(NORM)) {
  const b = MODEL_BOUNDS[ARC_PREFIX + name];
  if (b) ROCK_SIZES.forEach((st, k) => { const sc = norm * st; MODEL_BOUNDS[`${ARC_PREFIX}${name}_s${k}`] ??= [b[0] * sc, b[1] * sc, b[2] * sc, b[3] * sc, b[4] * sc, b[5] * sc, b[6]]; });
}

/** What the Scatter tool's Size, Rubble and Reach sliders say, for the arctic theme (set at the start of each run). */
export const rockStyle = { size: 1, spread: 1, rubble: 1 };
export function setRockStyle(size = 1, spread = 1, rubble = 1): void { rockStyle.size = size; rockStyle.spread = spread; rockStyle.rubble = rubble; }

/** The compiled size step of an arctic rock that the Size slider says. */
export function sized(model: string): string {
  if (!model.startsWith(ARC_PREFIX) || !(model.slice(ARC_PREFIX.length) in NORM)) return model;
  let k = 0;
  ROCK_SIZES.forEach((st, i) => { if (Math.abs(Math.log(st / rockStyle.size)) < Math.abs(Math.log(ROCK_SIZES[k] / rockStyle.size))) k = i; });
  return `${model}_s${k}`;
}

/** Every size of every arctic rock (for the packing at compile and the checks that they are measured). */
export const rockVariants = (): string[] => Object.keys(NORM).flatMap((n) => ROCK_SIZES.map((_, k) => `${ARC_PREFIX}${n}_s${k}`));

/** The half sizes of a model's box once turned by `yaw` degrees. */
export function reach(model: string, yaw: number): { hx: number; hy: number } {
  const b = MODEL_BOUNDS[model];
  const w = b ? b[3] - b[0] : 32, d = b ? b[4] - b[1] : 32;
  const c = Math.abs(Math.cos((yaw * Math.PI) / 180)), s = Math.abs(Math.sin((yaw * Math.PI) / 180));
  return { hx: (w * c + d * s) / 2, hy: (w * s + d * c) / 2 };
}

/** An arctic rock `off` size steps above or below the one the Size slider says (held to the five compiled). */
export function step(name: string, off: number): string {
  const k = Number(sized(`${ARC_PREFIX}${name}`).slice(-1));
  return `${ARC_PREFIX}${name}_s${Math.max(0, Math.min(ROCK_SIZES.length - 1, k + off))}`;
}

/** One rock of a pile: where its middle is, how far its bottom is above the ground (below when negative), and how it sits. */
export interface PilePiece { model: string; x: number; y: number; yaw: number; lift: number; pitch: number; roll: number }

const halves = (model: string): { r: number; h: number; hx: number; hy: number } => {
  const b = MODEL_BOUNDS[model];
  const hx = b ? (b[3] - b[0]) / 2 : 16, hy = b ? (b[4] - b[1]) / 2 : 16;
  return { r: Math.sqrt(hx * hy), h: b ? b[5] - b[2] : 16, hx, hy };
};

/** A rock of the central mass, placed by hand: where it stands and how it leans (it may fuse into the others). */
export interface PileCore { model: string; x: number; y: number; yaw: number; pitch?: number; roll?: number; lift?: number }

/**
 * One tier of what lies round the central mass, biggest first. `size` is a rock's radius as a share of the main rock's, so
 * the proportions hold at any Size. `how`: 'lean' rocks slide in until they touch what is already there, in a few clumps;
 * 'fill' the same all round; 'top' rest on a rock already laid; 'strew' lie where they fell, clear of the others.
 */
export interface PileTier { how: 'lean' | 'fill' | 'top' | 'strew'; n: number; names: string[]; size: number; out?: [number, number]; tilt: number; loose: number }

interface Laid { x: number; y: number; yaw: number; hx: number; hy: number; h: number; core?: boolean }

/** How far a rock's footprint (an ellipse) reaches towards a direction. */
const toward = (q: Laid, a: number): number => {
  const t = a - (q.yaw * Math.PI) / 180;
  return 1 / Math.hypot(Math.cos(t) / q.hx, Math.sin(t) / q.hy);
};
/** Whether two footprints overlap by more than rocks resting against each other do. */
const clips = (p: Laid, q: Laid): boolean => {
  // (too far apart to touch whichever way they are turned)
  const reachOf = Math.max(p.hx, p.hy) + Math.max(q.hx, q.hy), dx = q.x - p.x, dy = q.y - p.y;
  if (dx * dx + dy * dy > reachOf * reachOf) return false;
  const a = Math.atan2(q.y - p.y, q.x - p.x);
  // (a footprint is the rock at its widest: near the ground, and all the more for a spire, rocks meet well inside it)
  return Math.hypot(q.x - p.x, q.y - p.y) < (toward(p, a) + toward(q, a + Math.PI)) * (p.core || q.core ? 0.66 : q.core === false ? 0.74 : 0.84);
};

/** A rock of one of `names`, at whichever compiled size comes nearest to `radius`. */
function fit(names: string[], radius: number, u: number): string {
  const all = names.flatMap((n) => ROCK_SIZES.map((_, k) => `${ARC_PREFIX}${n}_s${k}`))
    .map((model) => ({ model, off: Math.abs(Math.log(halves(model).r / radius)) }));
  const best = Math.min(...all.map((a) => a.off));
  const near = all.filter((a) => a.off <= best + 0.22);
  return near[Math.floor(u * near.length) % near.length].model;
}

/** Layouts already worked out: a preview asks for the same one at every move of the cursor. */
const piles = new Map<string, PilePiece[]>();

/** A heap of rock: the central mass, then tier on tier of ever smaller rock banked against it. */
export function pile(r: (slot: number) => number, core: PileCore[], tiers: PileTier[]): PilePiece[] {
  const key = JSON.stringify([rockStyle.spread, r(20), r(21), r(22), core, tiers]);
  const done = piles.get(key);
  if (done) return done;
  const out: PilePiece[] = [], laid: Laid[] = [];
  const main = halves(core[0].model), R = main.r;
  core.forEach((k, i) => {
    const h = halves(k.model);
    out.push({ model: k.model, x: k.x, y: k.y, yaw: k.yaw, lift: k.lift ?? 0, pitch: k.pitch ?? 0, roll: k.roll ?? 0 });
    laid.push({ x: k.x, y: k.y, yaw: k.yaw, hx: h.hx, hy: h.hy, h: h.h, core: i === 0 ? true : false });
  });
  // the mass's middle, and how far it reaches from there
  const mx = core.reduce((a, k) => a + k.x, 0) / core.length, my = core.reduce((a, k) => a + k.y, 0) / core.length;
  const foot = Math.max(...laid.map((q) => Math.hypot(q.x - mx, q.y - my) + Math.max(q.hx, q.hy)));
  let slot = 20;
  // the sides the big blocks have tumbled to
  const clumps = [0, 1, 2].map((i) => r(slot++) * 0.9 + (i * Math.PI * 2) / 3);
  // Reach: how far from the foot the small stones may lie (0: all against it)
  const loosen = Math.max(0, rockStyle.spread - 1);
  for (const tier of tiers) {
    for (let i = 0; i < tier.n; i++) {
      const u = [r(slot++), r(slot++), r(slot++), r(slot++), r(slot++), r(slot++)];
      const model = fit(tier.names, R * tier.size * (0.8 + u[0] * 0.45), u[1]), h = halves(model);
      const p: Laid = { x: 0, y: 0, yaw: u[2] * 360, hx: h.hx, hy: h.hy, h: h.h };
      const spot = (a: number, d: number): void => { p.x = mx + Math.cos(a) * d; p.y = my + Math.sin(a) * d; };
      let lift = 0;
      if (tier.how === 'top') {
        const big = laid.filter((q) => q.core === undefined && Math.hypot(q.hx, q.hy) > Math.hypot(p.hx, p.hy) * 1.15);
        const q = big[Math.floor(u[3] * big.length)];
        if (!q) continue;
        const a = Math.atan2(my - q.y, mx - q.x) + (u[4] - 0.5);
        p.x = q.x + Math.cos(a) * toward(q, a) * 0.4; p.y = q.y + Math.sin(a) * toward(q, a) * 0.4;
        lift = q.h;
      } else {
        // several ways in are tried and the one that comes to rest closest against the mass is taken, so gaps fill first
        const near = (): number => Math.min(...laid.filter((q) => q.core !== undefined).map((q) => Math.hypot(p.x - q.x, p.y - q.y) - Math.min(q.hx, q.hy)));
        const tries = tier.how === 'strew' ? 8 : tier.how === 'lean' ? 6 : 12;
        let best: { x: number; y: number; d: number } | null = null;
        for (let attempt = 0; attempt < tries && !(best && tier.how === 'strew'); attempt++) {
          const v = (u[3] + attempt * 0.618) % 1, w = (u[4] + attempt * 0.381) % 1;
          const a = tier.how === 'lean' ? clumps[i % 3] + (v - 0.5) * 1.5 : v * Math.PI * 2;
          // slides in from outside until the next step would put it into something
          const stride = Math.max(2, Math.min(h.hx, h.hy) * 0.15);
          let d = foot + R;
          spot(a, d);
          if (laid.some((q) => clips(p, q))) continue;
          while (d > stride) { spot(a, d - stride); if (laid.some((q) => clips(p, q))) break; d -= stride; }
          // (strewn pieces then lie out from there, thinning with distance; Spread lets the small ones drift further)
          const fell = tier.how === 'strew' ? R * tier.out![1] * w * w * rockStyle.spread : 0;
          spot(a, d + fell + loosen * tier.loose * R * u[5]);
          if (laid.some((q) => clips(p, q))) continue;
          const score = near();
          if (!best || score < best.d) best = { x: p.x, y: p.y, d: score };
        }
        const found = !!best;
        if (best) { p.x = best.x; p.y = best.y; }
        if (!found) continue;
      }
      laid.push(p);
      out.push({ model, x: p.x, y: p.y, yaw: p.yaw, lift, pitch: (r(slot++) - 0.5) * tier.tilt, roll: (r(slot++) - 0.5) * tier.tilt });
    }
  }
  if (piles.size > 64) piles.clear();
  piles.set(key, out);
  return out;
}
