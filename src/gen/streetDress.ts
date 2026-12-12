/**
 * Street dressing: the things that stand along a street, laid by rule from the ground the generator built — lamp posts on the
 * pavement, trees in the grass verge, parked cars at the kerb (where the street is wide enough for them), bins and benches
 * where the pavement is. Each street's condition changes the mix: a new street is lit and treed, a poor one has fewer lamps and
 * more cars and rubbish. Driveways, junctions and street ends are kept clear. Pure: it only reads the ground.
 */
import { Vector2 } from 'three';
import { defaultProfile, type DressConfig, type DressKind, type GroundNetwork, type GroundPatch, type GroundResult } from './groundMesh.ts';
import { MODEL_BOUNDS } from './poi/models.ts';

export interface StreetProp {
  model: string;
  x: number;
  y: number;
  z: number;
  /** Yaw in degrees (the angle about the vertical axis). */
  yaw: number;
  kind: DressKind;
  edge: number;
}

export interface DressOptions extends DressConfig {
  /** Only these kinds (all by default); settings in `kinds` can still switch one off. */
  only?: DressKind[];
  /** Only these streets (by edge index; all by default), for dressing one street again. */
  streets?: number[];
}

/** A street's settings: the network's, then the street's, then the call's, each over the one before. */
function merge(...cs: (DressConfig | undefined)[]): DressConfig {
  const out: DressConfig = {};
  for (const c of cs) {
    if (!c) continue;
    if (c.amount !== undefined) out.amount = c.amount;
    if (c.seed !== undefined) out.seed = c.seed;
    if (c.sides) out.sides = c.sides;
    for (const [k, v] of Object.entries(c.kinds ?? {})) out.kinds = { ...out.kinds, [k]: { ...out.kinds?.[k as DressKind], ...v } };
  }
  return out;
}

const CARS = ['props_vehicles/car001a_hatchback', 'props_vehicles/car002a', 'props_vehicles/car003a', 'props_vehicles/car004a', 'props_vehicles/car005a', 'props_vehicles/van001a'];
const TREES = ['props_foliage/tree_deciduous_01a', 'props_foliage/tree_deciduous_03a', 'props_foliage/tree_deciduous_02a'];
const LAMP = 'props_c17/lamppost03a_off';
const BIN = 'props_junk/trashbin01a';
const BENCH = 'props_trainstation/benchoutdoor01a';
const BUSH = 'props_foliage/mall_bush01';

/** A car is about 150 to 230 units long and 80 wide; a lamp post's arm reaches 100 units out from its foot. */
const CAR_SLOT = 340, EDGE_CLEAR = 700;

export function rnd(seed: number, a: number, b: number, c: number): number {
  let h = Math.imul(seed ^ 0x9e3779b1, 2654435761) ^ Math.imul(a + 1, 40503) ^ Math.imul(b + 7, 2246822519) ^ Math.imul(c + 3, 3266489917);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function inQuad(q: Vector2[], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (Math.abs(c) < 1e-6) continue;
    const s = c > 0 ? 1 : -1;
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

/** Finds the ground patch under a point, and the ground's height there. */
export function groundAt(patches: GroundPatch[], x: number, y: number): { patch: GroundPatch; z: number } | null {
  for (const p of patches) {
    if (!inQuad(p.corners, x, y)) continue;
    if (p.heightAt) return { patch: p, z: p.heightAt(x, y) };
    // A street band: its low edge is the road's, its high edge the pavement's; heights beyond the kerb are the top.
    return { patch: p, z: p.kind === 'road' ? Math.min(...p.z) : Math.max(...p.z) };
  }
  return null;
}

export function dressStreets(net: GroundNetwork, result: GroundResult, options: DressOptions = {}): StreetProp[] {
  const only = options.only ? new Set(options.only) : null;
  const { only: _o, streets: only_streets, ...call } = options;
  const out: StreetProp[] = [];
  const patches = result.patches;
  /** The origin height that stands the model's lowest point on the ground at z (a model's origin is often its middle). */
  const reach = (model: string, z: number) => { const b = MODEL_BOUNDS[model]; return b ? z - b[2] - 1 : z; };

  for (const st of result.streets) {
    if (only_streets && !only_streets.includes(st.edge)) continue;
    const e = net.edges[st.edge];
    const cfg = merge(net.dress, e.dress, call);
    const seed = cfg.seed ?? 1;
    /** How many of a kind relative to the default (0: none). */
    const amt = (k: DressKind): number => { const c = cfg.kinds?.[k]; return only && !only.has(k) || c?.off ? 0 : Math.max(0, (cfg.amount ?? 1) * (c?.amount ?? 1)); };
    const pick = (k: DressKind, defaults: string[], r: number): string => { const m = cfg.kinds?.[k]?.models; const list = m && m.length ? m : defaults; return list[Math.floor(r * list.length) % list.length]; };
    const kinds = { has: (k: DressKind) => amt(k) > 0 };
    const rows = st.rows;
    if (rows.length < 2) continue;
    const cum = [0];
    for (let k = 1; k < rows.length; k++) cum.push(cum[k - 1] + rows[k].C.distanceTo(rows[k - 1].C));
    const total = cum[cum.length - 1];
    if (total < EDGE_CLEAR * 2 + 200) continue;
    /** The centre line, its direction and the left road-edge point at a distance along the street. */
    const at = (s: number) => {
      let k = 0;
      while (k + 2 < cum.length && cum[k + 1] < s) k++;
      const t = Math.max(0, Math.min(1, (s - cum[k]) / (cum[k + 1] - cum[k] || 1)));
      const C = rows[k].C.clone().lerp(rows[k + 1].C, t), L = rows[k].L.clone().lerp(rows[k + 1].L, t), R = rows[k].R.clone().lerp(rows[k + 1].R, t);
      const dir = rows[k + 1].C.clone().sub(rows[k].C).normalize();
      return { C, L, R, dir };
    };
    const prof = e.profile ?? defaultProfile();
    const cond = st.condition;
    const lampGap = (cond === 'new' ? 1500 : cond === 'worn' ? 2100 : 3600) / Math.max(0.2, amt('lamp'));
    const carChance = (cond === 'new' ? 0.22 : cond === 'worn' ? 0.35 : 0.5) * amt('car');
    const wide = prof.half * 2 >= 440;

    for (const side of ['L', 'R'] as const) {
      if (cfg.sides === 'left' && side === 'R' || cfg.sides === 'right' && side === 'L') continue;
      const pave = side === 'L' ? (prof.left?.pave ?? prof.pave) : (prof.right?.pave ?? prof.pave);
      const edgeOf = (a: ReturnType<typeof at>) => (side === 'L' ? a.L : a.R);
      /** The outward direction (away from the road) on this side. */
      const outward = (a: ReturnType<typeof at>) => edgeOf(a).clone().sub(a.C).normalize();
      const sideNo = side === 'L' ? 0 : 1;

      // Lamp posts, alternating the sides so each side has one every other gap.
      if (kinds.has('lamp') && pave >= 48) {
        let s = EDGE_CLEAR + lampGap * (sideNo ? 0.5 : 0) * 0.5 + rnd(seed, st.edge, sideNo, 1) * 200;
        for (let n = 0; s < total - EDGE_CLEAR; n++, s += lampGap * (0.9 + rnd(seed, st.edge, sideNo, 10 + n) * 0.2)) {
          const a = at(s), o = outward(a), p = edgeOf(a).clone().addScaledVector(o, pave - 20);
          const g = groundAt(patches, p.x, p.y);
          if (!g || g.patch.kind !== 'pavement') continue;
          // The arm (the model's +y) reaches over the road.
          const yaw = (Math.atan2(o.x, -o.y) * 180) / Math.PI;
          out.push({ model: pick('lamp', [LAMP], 0), x: p.x, y: p.y, z: reach(pick('lamp', [LAMP], 0), g.z), yaw, kind: 'lamp', edge: st.edge });
        }
      }

      // Trees in the grass strip beside the pavement; bushes between them.
      if (kinds.has('tree') && net.verge && net.verge >= 32) {
        const gap = (cond === 'new' ? 760 : cond === 'worn' ? 1000 : 1700) / Math.max(0.2, amt('tree'));
        let s = EDGE_CLEAR * 0.8 + rnd(seed, st.edge, sideNo, 2) * gap;
        for (let n = 0; s < total - EDGE_CLEAR * 0.8; n++, s += gap * (0.8 + rnd(seed, st.edge, sideNo, 20 + n) * 0.4)) {
          const a = at(s), o = outward(a), p = edgeOf(a).clone().addScaledVector(o, pave + net.verge * 0.5);
          const g = groundAt(patches, p.x, p.y);
          if (!g || (g.patch.kind !== 'verge' && g.patch.kind !== 'lot')) continue;
          const model = pick('tree', TREES, rnd(seed, st.edge, sideNo, 40 + n));
          out.push({ model, x: p.x, y: p.y, z: reach(model, g.z), yaw: rnd(seed, st.edge, sideNo, 50 + n) * 360, kind: 'tree', edge: st.edge });
          if (kinds.has('bush') && rnd(seed, st.edge, sideNo, 60 + n) < 0.45 * Math.min(1, amt('bush'))) {
            const b = edgeOf(at(Math.min(total - EDGE_CLEAR, s + gap * 0.45))).clone();
            const a2 = at(Math.min(total - EDGE_CLEAR, s + gap * 0.45)), q = b.addScaledVector(outward(a2), pave + net.verge * 0.5);
            const g2 = groundAt(patches, q.x, q.y);
            if (g2 && (g2.patch.kind === 'verge' || g2.patch.kind === 'lot')) out.push({ model: pick('bush', [BUSH], 0), x: q.x, y: q.y, z: reach(pick('bush', [BUSH], 0), g2.z), yaw: rnd(seed, st.edge, sideNo, 70 + n) * 360, kind: 'bush', edge: st.edge });
          }
        }
      }

      // Parked cars along the kerb, in slots, skipping driveways.
      if (kinds.has('car') && wide) {
        for (let n = 0, s = EDGE_CLEAR; s < total - EDGE_CLEAR; n++, s += CAR_SLOT) {
          if (rnd(seed, st.edge, sideNo, 100 + n) > carChance) continue;
          const model = pick('car', CARS, rnd(seed, st.edge, sideNo, 120 + n));
          const bd = MODEL_BOUNDS[model];
          const half = bd ? (bd[3] - bd[0]) / 2 : 80, width = bd ? (bd[4] - bd[1]) / 2 : 40;
          const a = at(s + (rnd(seed, st.edge, sideNo, 140 + n) - 0.5) * 40), o = outward(a);
          const centre = edgeOf(a).clone().addScaledVector(o, -(width + 10 + rnd(seed, st.edge, sideNo, 160 + n) * 6));
          // Clear if the kerb beside both ends of the car is plain kerb, not a drive, and the road lies under it.
          const ends = [-half, half].map((d) => edgeOf(a).clone().addScaledVector(a.dir, d).addScaledVector(o, 12));
          const ok = ends.every((q) => { const g = groundAt(patches, q.x, q.y); return !!g && g.patch.kind === 'pavement'; })
            && [-half, half].every((d) => { const q = centre.clone().addScaledVector(a.dir, d); const g = groundAt(patches, q.x, q.y); return !!g && g.patch.kind === 'road'; });
          if (!ok) continue;
          const g = groundAt(patches, centre.x, centre.y)!;
          const along = (Math.atan2(a.dir.y, a.dir.x) * 180) / Math.PI;
          // Cars park facing the way the traffic on their side goes (the right side with the direction, the left against it).
          const yaw = along + (side === 'R' ? 0 : 180) + (rnd(seed, st.edge, sideNo, 180 + n) - 0.5) * 3;
          out.push({ model, x: centre.x, y: centre.y, z: reach(model, g.z), yaw, kind: 'car', edge: st.edge });
        }
      }

      // Bins at the back of the pavement; the odd bench on a worn or new street.
      if ((kinds.has('bin') || kinds.has('bench')) && pave >= 64) {
        const gap = (cond === 'poor' ? 1500 : 2400) / Math.max(0.2, Math.max(amt('bin'), amt('bench')));
        let s = EDGE_CLEAR + rnd(seed, st.edge, sideNo, 3) * gap;
        for (let n = 0; s < total - EDGE_CLEAR; n++, s += gap * (0.8 + rnd(seed, st.edge, sideNo, 200 + n) * 0.4)) {
          const a = at(s), o = outward(a), p = edgeOf(a).clone().addScaledVector(o, pave - 14);
          const g = groundAt(patches, p.x, p.y);
          if (!g || g.patch.kind !== 'pavement') continue;
          const bench = kinds.has('bench') && cond !== 'poor' && rnd(seed, st.edge, sideNo, 220 + n) < 0.3 * Math.min(1, amt('bench'));
          const benchModel = pick('bench', [BENCH], 0), binModel = pick('bin', [BIN], rnd(seed, st.edge, sideNo, 230 + n));
          if (bench) out.push({ model: benchModel, x: p.x, y: p.y, z: reach(benchModel, g.z), yaw: (Math.atan2(-o.y, -o.x) * 180) / Math.PI, kind: 'bench', edge: st.edge });
          else if (kinds.has('bin')) out.push({ model: binModel, x: p.x, y: p.y, z: reach(binModel, g.z), yaw: rnd(seed, st.edge, sideNo, 240 + n) * 360, kind: 'bin', edge: st.edge });
        }
      }
    }
  }
  return out;
}
