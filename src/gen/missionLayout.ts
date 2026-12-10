/**
 * Singleplayer layout planner for the Battlefield tab. Where the annihilation planner balances flags between two
 * spawns, a mission is a route: the player starts at one end, passes a chain of areas (each with a job) and leaves at
 * the other. This module plans that route and the enemy approach lanes, reuses the territory planner for the shape and
 * sides of each area, and turns the result into an ordinary Sketch (terrain, roads, walls) plus:
 *   - markers the mission kits understand (player start, enemy groups, waves, capture points, scrap), and
 *   - a draft mission flowchart (one stage per job) that the Mission flow panel opens and edits.
 * Everything is additive: the annihilation planner in battlefield.ts is unchanged apart from optional parameters.
 */
import { Rng } from './rng.ts';
import { SKETCH_CELL, Feature, type Sketch, type SketchMarker } from './sketch.ts';
import { applyBetween, betweenLayout } from './missionBetween.ts';
import { decompose, fanBranches, hasBranches, routeEdges } from './missionGraph.ts';
import { applyLandmarks, landmarkLots } from './missionPlaces.ts';
import { cropSketch } from './missionBounds.ts';
import {
  dist, generateBattlefield, inConvex, inPolygon, planTerritories,
  type BattlefieldOptions, type CapturePlan, type TerritoryPlan, type TerritorySettings,
} from './battlefield.ts';
import { abilityLabel, newId, type Condition, type MissionGraph, type Stage, type StageAction, type Transition } from '../lw/mission.ts';

type Pt = [number, number];

/** What an area is for in the mission. */
export type AreaRole = 'start' | 'objective' | 'infiltrate' | 'defend' | 'extract' | 'optional';
export const AREA_ROLES: Record<AreaRole, { label: string; letter: string; color: string; hint: string }> = {
  start: { label: 'Start', letter: 'S', color: '#8fe0ff', hint: 'Where the player and the starting squad begin' },
  objective: { label: 'Capture', letter: 'C', color: '#ffa630', hint: 'A guarded flag to capture' },
  infiltrate: { label: 'Compound', letter: 'I', color: '#c0663f', hint: 'A walled compound with gates: break in and clear the guards' },
  defend: { label: 'Defence', letter: 'D', color: '#a05ad0', hint: 'Hold the area for a set time while waves come down their lanes' },
  extract: { label: 'Extraction', letter: 'X', color: '#5fd16a', hint: 'The way out: reaching it wins the mission' },
  optional: { label: 'Side area', letter: 'O', color: '#d8c040', hint: 'Off the route: scrap and a few guards, no objective' },
};
/** Roles a user may give a middle area. */
export const MIDDLE_ROLES: AreaRole[] = ['objective', 'infiltrate', 'defend', 'optional'];

export type EnemyKind = 'combine' | 'zombies' | 'mixed';
export const ENEMY_KINDS: Record<EnemyKind, string> = { combine: 'Combine', zombies: 'Zombies', mixed: 'Mixed' };

/**
 * What kind of mission the route is. Each one changes which jobs the middle areas get and what the draft flowchart
 * asks of the player, so two maps of different types play differently, not just look different.
 */
export type MissionType = 'assault' | 'escort' | 'timed' | 'raid' | 'hold';
export const MISSION_TYPES: Record<MissionType, { label: string; hint: string }> = {
  assault: { label: 'Assault', hint: 'Capture flags, clear compounds, hold one position, reach the exit' },
  escort: { label: 'Escort', hint: 'A civilian walks with your squad; if they die the mission fails' },
  timed: { label: 'Timed push', hint: 'Every leg has a time limit: no stopping to rest' },
  raid: { label: 'Raid', hint: 'Walled compounds only: break in, clear them, get out. No flags to hold' },
  hold: { label: 'Hold out', hint: 'One flag, then defence after defence: dig in and survive' },
};

export const MIN_AREAS = 3, MAX_AREAS = 10, DEFAULT_AREAS = 6;

export interface MissionOptions {
  /** Map size in cells (square). */
  size: number;
  seed: number;
  /** Areas on the route, the start and the extraction included. */
  areas: number;
  /** Extra areas off the route. */
  side: number;
  enemy: EnemyKind;
  /** How long a defence lasts, in seconds. */
  defendSeconds: number;
  /** Units in a wave. */
  waveSize: number;
  /** The kind of mission; missing means 'assault'. */
  type?: MissionType;
  /** Lock the squad's upgrades at the start and unlock one per finished area; missing means on. */
  unlocks?: boolean;
  /** The playable width and height in cells, up to the square of size (missing: the whole square). Multiples of 16 keep the crop centred. */
  width?: number;
  height?: number;
  /** What is built in the space between the areas (missing: nothing, bare ground). */
  between?: import('./missionBetween.ts').BetweenSettings;
  /** How long the mission should take, in minutes: the length panel fits the hold goals to it (missing: 8). */
  minutes?: number;
  /** Extra roads between two areas (by index) that change nothing about what opens after what: a flank, a loop. */
  extraLinks?: [number, number][];
  /** What the mission looks like: names the places and sets the architecture, ground and what is built between the areas (missing: none). */
  setting?: import('./missionPlaces.ts').SettingId;
  /** A message shown with the briefing, and one shown in a closing stage before victory. */
  intro?: string;
  outro?: string;
}
export const defaultMissionOptions = (): MissionOptions => ({ size: 128, seed: 1, areas: DEFAULT_AREAS, side: 1, enemy: 'combine', defendSeconds: 180, waveSize: 8, type: 'assault', unlocks: true });

/** What an objective asks of the player. Protect is a failure condition, the rest complete the stage. */
export type ObjectiveKind = 'capture' | 'clear' | 'reach' | 'survive' | 'destroy' | 'protect';
export const OBJECTIVE_KINDS: Record<ObjectiveKind, { label: string; hint: string; target?: boolean; seconds?: boolean }> = {
  capture: { label: 'Capture the flag', hint: "The area's flag is taken by the player" },
  clear: { label: 'Clear the guards', hint: 'Every guard group in the area is destroyed' },
  reach: { label: 'Reach the area', hint: 'Units walk into the middle of the area' },
  survive: { label: 'Survive', hint: 'A timer runs down', seconds: true },
  destroy: { label: 'Destroy a target', hint: 'A target you placed, or any named unit group', target: true },
  protect: { label: 'Protect a target', hint: 'If it dies the stage fails', target: true },
};
export interface AreaObjective { id: string; kind: ObjectiveKind; text?: string; target?: string; seconds?: number }

/** Something that happens in an area: when its stage starts (after a delay) or when it is finished (the next stage starts). */
export type EventWhen = 'start' | 'finish';
export type EventKind = 'enable' | 'disable' | 'input' | 'message' | 'unlock' | 'scene';
export const EVENT_KINDS: Record<EventKind, string> = { enable: 'Enable', disable: 'Disable', input: 'Send input', message: 'Show message', unlock: 'Unlock upgrade', scene: 'Play scene' };
export interface AreaEvent { id: string; when: EventWhen; delay: number; kind: EventKind; target?: string; input?: string; param?: string; text?: string; ability?: string }

/** A unit you place in an area so objectives can point at it: a prisoner to protect, a gun to destroy. */
export interface AreaTarget { id: string; name: string; unit: string; owner: '1' | '2'; at: Pt }

/** What a failure other than losing every unit does: lose, soldier on, or call reinforcements and try again. */
export type FailureKind = 'defeat' | 'continue' | 'reinforce';
export const FAILURE_KINDS: Record<FailureKind, { label: string; hint: string }> = {
  defeat: { label: 'Mission lost', hint: 'The mission ends' },
  continue: { label: 'Press on', hint: 'A message, then the mission goes on to the next area' },
  reinforce: { label: 'Reinforcements', hint: 'Friendly units arrive and the area starts again' },
};
export interface EnemyGroup { unit?: string; count: number }

/**
 * Settings of one area set in the Areas stage. All optional: what is missing takes the map-wide value or the role's
 * default, so an area nobody touched behaves exactly as before.
 */
export interface AreaGoal {
  /** The objective line of the area's single default objective (kept for older plans; see objectives). */
  objective?: string;
  /** The message shown when the area's stage starts (replaces the generated one). */
  briefing?: string;
  /** Defence: seconds to hold. */
  seconds?: number;
  /** Defence: units per wave. */
  waveSize?: number;
  /** Capture, compound, side area: guards. */
  guards?: number;
  /** Capture: seconds to take the flag. */
  captureTime?: number;
  /** What the player must do here (missing: the role's default). In a side area these are optional bonus goals. */
  objectives?: AreaObjective[];
  /** Several objectives: all of them, or any one. */
  mode?: 'all' | 'any';
  events?: AreaEvent[];
  targets?: AreaTarget[];
  /** Seconds the area may take; running out is a failure. 0 or missing: no limit. */
  timeLimit?: number;
  failure?: FailureKind;
  failureText?: string;
  /** Guard groups: unit types and counts (missing: the map's enemy, `guards` of them). */
  enemies?: EnemyGroup[];
  /** Waves: a unit type, extra size of each later lane in per cent, and seconds between lanes. */
  waveUnit?: string;
  waveGrowth?: number;
  waveDelay?: number;
  /** The upgrade unlocked when this area starts: an ability name, 'none', or missing for the next in the default order. */
  unlock?: string;
  /** Side area: what completing its objectives gives. */
  reward?: { ability?: string; message?: string };
  /** Radius in units of the area's objective zone: the capture radius, and the box that counts as having arrived. Missing: worked out from the shape. */
  zone?: number;
}
export interface MissionArea {
  role: AreaRole; center: Pt; locked?: boolean; goal?: AreaGoal;
  /** The role and goals were chosen (by a recipe) and survive "suggest a layout", which still moves the point. */
  fixedRole?: boolean;
  /** The route areas (earlier, by index) that must be done before this one opens; none given: the one before it. See missionGraph.ts. */
  needs?: number[];
  /** With several needs: 'all' of them (any order, the default) or 'any' one (the player picks a way). */
  join?: 'all' | 'any';
  /** A name for the place (missing: the role's, numbered), and a kind of place (see missionPlaces.ts); `...Auto` when the setting chose it, so changing the setting changes it. */
  name?: string; nameAuto?: boolean;
  place?: string; placeAuto?: boolean;
  /** With three or more needs and no `join: 'any'`: this many of them are enough (missing: all). */
  count?: number;
}

export function defaultObjectives(role: AreaRole): AreaObjective[] {
  const k: Partial<Record<AreaRole, ObjectiveKind>> = { objective: 'capture', infiltrate: 'clear', defend: 'survive', extract: 'reach' };
  return k[role] ? [{ id: 'o1', kind: k[role]! }] : [];
}
/** The objectives an area has: its own list, else the role's default (with the older single objective text). */
export function areaObjectives(a: MissionArea): AreaObjective[] {
  if (a.goal?.objectives) return a.goal.objectives;
  const d = defaultObjectives(a.role);
  if (d[0] && a.goal?.objective?.trim()) d[0].text = a.goal.objective.trim();
  return d;
}

/** The values an area actually uses: its own settings, else the role's default, else the map-wide option. */
export function areaSettings(opts: MissionOptions, a: MissionArea) {
  const g = a.goal ?? {};
  const num = (v: number | undefined, d: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number.isFinite(v) ? (v as number) : d)));
  const roleGuards = a.role === 'infiltrate' ? 6 : a.role === 'objective' ? 4 : a.role === 'optional' ? 3 : 0;
  const mixed = (g.enemies ?? []).filter((e) => e.count > 0).map((e) => ({ unit: e.unit?.trim() || undefined, count: num(e.count, 1, 1, 30) }));
  const guards = mixed.length ? mixed.reduce((n, e) => n + e.count, 0) : num(g.guards, roleGuards, 0, 30);
  return {
    seconds: num(g.seconds, opts.defendSeconds, 10, 3600),
    waveSize: num(g.waveSize, opts.waveSize, 1, 40),
    guards,
    groups: (mixed.length ? mixed : guards ? [{ unit: undefined, count: guards }] : []) as EnemyGroup[],
    captureTime: num(g.captureTime, 15, 1, 300),
    objective: g.objective?.trim() || '',
    briefing: g.briefing?.trim() || '',
    timeLimit: num(g.timeLimit, 0, 0, 3600),
    failure: g.failure ?? 'defeat',
    failureText: g.failureText?.trim() || '',
    waveUnit: g.waveUnit?.trim() || '',
    waveGrowth: num(g.waveGrowth, 0, 0, 300),
    waveDelay: num(g.waveDelay, 4, 1, 120),
  };
}
/** Target names of an area's guard groups: a2_guards, a2_guards_b, ... */
export const guardNames = (i: number, groups: EnemyGroup[]) => groups.map((_, n) => (n ? `${areaId(i)}_guards_${String.fromCharCode(97 + n)}` : `${areaId(i)}_guards`));

const snap = (v: number, g: number) => Math.round(v / g) * g;
const clampTo = (v: number, l: number) => Math.max(-l, Math.min(l, v));
const norm = (a: Pt): Pt => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const rotv = (p: Pt, a: number): Pt => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
const scale = (size: number) => (size * SKETCH_CELL) / 16384;

/** The playable area in cells: the width and height set, up to the square of size (missing: the whole square). */
export const mapWidth = (o: MissionOptions) => Math.max(16, Math.min(o.size, o.width ?? o.size));
export const mapHeight = (o: MissionOptions) => Math.max(16, Math.min(o.size, o.height ?? o.size));
/** Half the playable area's width and height, in world units. */
export const boundsHalf = (o: MissionOptions): [number, number] => [(mapWidth(o) * SKETCH_CELL) / 2, (mapHeight(o) * SKETCH_CELL) / 2];
/** The seed of the filler between the areas, shared by the map and the preview on the plan. */
export const betweenSeed = (o: MissionOptions) => o.seed * 2713 + 5;
/** How far from the middle the planner puts points: 78% of the way out, as it always did. */
export const usableHalf = (o: MissionOptions): [number, number] => { const [x, y] = boundsHalf(o); return [x * 0.78125, y * 0.78125]; };

/** Roles of the middle areas: capture, compound and defence in turn, so a route has variety without two the same in a row. */
export function middleRoles(count: number, seed: number, type: MissionType = 'assault'): AreaRole[] {
  if (type === 'raid') return Array.from({ length: count }, () => 'infiltrate' as AreaRole);
  if (type === 'hold') return Array.from({ length: count }, (_, i) => (i === 0 ? 'objective' : 'defend') as AreaRole);
  const cycle: AreaRole[] = ['objective', 'infiltrate', 'defend'];
  return Array.from({ length: count }, (_, i) => cycle[(i + seed) % 3]);
}

/**
 * Stage one: the route. Areas sit along a gentle curve from one edge of the map to the opposite one. Locked areas
 * (dragged by hand) keep their place and role on a reroll; side areas hang off the middle of the route.
 */
export function planRoute(opts: MissionOptions, keep: MissionArea[] = []): MissionArea[] {
  const rng = new Rng(opts.seed * 7919 + 31);
  const k = scale(opts.size), [lx, ly] = usableHalf(opts), limit = Math.min(lx, ly);
  const clampXY = (x: number, y: number): Pt => [clampTo(x, lx), clampTo(y, ly)];
  // an area dragged by hand may sit nearer the edge than the planner puts points, but not outside
  const [bx, by] = boundsHalf(opts);
  const clampKept = (a: MissionArea): MissionArea => ({ ...a, center: [clampTo(a.center[0], bx - 300), clampTo(a.center[1], by - 300)] });
  const n = Math.max(MIN_AREAS, Math.min(MAX_AREAS, Math.round(opts.areas)));
  const a0 = rng.range(0, Math.PI * 2);
  const p0: Pt = clampXY(Math.cos(a0) * lx * 0.85, Math.sin(a0) * ly * 0.85);
  const p2: Pt = [-p0[0] + rng.range(-600, 600) * k, -p0[1] + rng.range(-600, 600) * k];
  const dir = norm([p2[0] - p0[0], p2[1] - p0[1]]), perp: Pt = [-dir[1], dir[0]];
  const bend = rng.range(-0.9, 0.9) * limit * 2;
  const p1: Pt = [(p0[0] + p2[0]) / 2 + perp[0] * bend, (p0[1] + p2[1]) / 2 + perp[1] * bend];
  const at = (t: number): Pt => [(1 - t) ** 2 * p0[0] + 2 * t * (1 - t) * p1[0] + t * t * p2[0], (1 - t) ** 2 * p0[1] + 2 * t * (1 - t) * p1[1] + t * t * p2[1]];
  const mid = middleRoles(n - 2, opts.seed, opts.type ?? 'assault');
  const out: MissionArea[] = [];
  for (let i = 0; i < n; i++) {
    const role: AreaRole = i === 0 ? 'start' : i === n - 1 ? 'extract' : mid[i - 1];
    const kept = keep[i]?.locked ? keep[i] : null;
    if (kept) { out.push(clampKept(kept)); continue; }
    let best: Pt = at(i / (n - 1)), bestGap = -1;
    for (let t = 0; t < 40; t++) {
      const jitter = i === 0 || i === n - 1 ? 0 : 1;
      const base = at(Math.max(0, Math.min(1, i / (n - 1) + rng.range(-0.04, 0.04) * jitter)));
      const side = rng.range(-1, 1) * 700 * k * jitter;
      const p: Pt = clampXY(snap(base[0] + perp[0] * side, 64), snap(base[1] + perp[1] * side, 64));
      const gap = Math.min(Infinity, ...out.map((o) => dist(o.center, p)));
      if (gap > bestGap) { bestGap = gap; best = p; }
      if (gap >= 2400 * k) break;
    }
    out.push(keep[i]?.fixedRole && i > 0 && i < n - 1 ? { ...keep[i], center: best, locked: false } : { role, center: best, ...(keep[i]?.needs ? { needs: keep[i].needs } : {}), ...(keep[i]?.join ? { join: keep[i].join } : {}), ...(keep[i]?.count ? { count: keep[i].count } : {}), ...(keep[i]?.name ? { name: keep[i].name, nameAuto: keep[i].nameAuto } : {}), ...(keep[i]?.place ? { place: keep[i].place, placeAuto: keep[i].placeAuto } : {}) });
  }
  // the ways of a fork are spread out across the route, not strung along it
  fanBranches(out, [bx - 300, by - 300]);
  // side areas hang off the middle of the route, on alternating sides
  const routeLen = out.length;
  for (let s = 0; s < Math.max(0, Math.min(3, opts.side)); s++) {
    const idx = keep[routeLen + s]?.locked ? -1 : 1 + ((s * 2 + opts.seed) % Math.max(1, routeLen - 2));
    if (idx < 0) { out.push(clampKept(keep[routeLen + s])); continue; }
    const from = out[Math.min(idx, routeLen - 2)].center;
    let placed: Pt | null = null;
    for (let t = 0; t < 30 && !placed; t++) {
      const sign = (s + t) % 2 ? 1 : -1;
      const p: Pt = clampXY(snap(from[0] + perp[0] * sign * rng.range(2200, 3200) * k + dir[0] * rng.range(-500, 500) * k, 64), snap(from[1] + perp[1] * sign * rng.range(2200, 3200) * k + dir[1] * rng.range(-500, 500) * k, 64));
      if (out.every((o) => dist(o.center, p) > 1700 * k)) placed = p;
    }
    const old = keep[routeLen + s];
    if (placed) out.push({ role: 'optional', center: placed, ...(old?.name ? { name: old.name, nameAuto: old.nameAuto } : {}), ...(old?.place ? { place: old.place, placeAuto: old.placeAuto } : {}) });
  }
  return out;
}

/** Route order of the areas that carry the mission (everything but side areas). */
export const routeIndexes = (areas: MissionArea[]) => areas.map((a, i) => (a.role === 'optional' ? -1 : i)).filter((i) => i >= 0);

/** A name for each area, numbered within its role: "Start", "Compound 2", "Extraction". */
export function areaNames(areas: MissionArea[]): string[] {
  const seen: Partial<Record<AreaRole, number>> = {};
  const total: Partial<Record<AreaRole, number>> = {};
  areas.forEach((a) => (total[a.role] = (total[a.role] ?? 0) + 1));
  return areas.map((a) => {
    seen[a.role] = (seen[a.role] ?? 0) + 1;
    if (a.name?.trim()) return a.name.trim();
    return total[a.role]! > 1 ? `${AREA_ROLES[a.role].label} ${seen[a.role]}` : AREA_ROLES[a.role].label;
  });
}
/** Entity-safe id of an area: a1, a2, ... in the order of the plan. */
export const areaId = (i: number) => `a${i + 1}`;

/** The capture-plan the territory planner expects: areas stand in for flags; the spawns are far outside the map. */
export function missionCapturePlan(opts: MissionOptions, areas: MissionArea[]): CapturePlan {
  const far: Pt = [scale(opts.size) * 40000, scale(opts.size) * 40000];
  return { teams: [{ center: far, slots: [] }, { center: far, slots: [] }], flags: areas.map((a) => a.center), balance: 0 };
}

export interface MissionTerritorySettings extends TerritorySettings { enclosures: number[] }
/** Territory settings for the areas: a compound is closed in, a defence open to its lanes, the rest as the global slider says. */
export function missionTerritorySettings(areas: MissionArea[], base?: TerritorySettings): MissionTerritorySettings {
  const seeds = areas.map((_, i) => base?.seeds[i] ?? i + 1);
  const scales = areas.map((_, i) => base?.scales[i] ?? 0.8);
  const enclosure = base?.enclosure ?? 0.7;
  return {
    enclosure, seeds, scales, overrides: base?.overrides ?? {}, ...(base?.polys ? { polys: base.polys } : {}),
    enclosures: areas.map((a) => (a.role === 'infiltrate' ? 1 : a.role === 'defend' ? Math.min(enclosure, 0.35) : a.role === 'optional' ? Math.min(enclosure, 0.5) : enclosure)),
  };
}

/** A road between two areas, bowed a little, trimmed to start at each area's edge. */
function roadBetween(a: Pt, b: Pt, pa: Pt[], pb: Pt[], k: number, bow: number): Pt[] {
  const d = dist(a, b), n = norm([b[0] - a[0], b[1] - a[1]]);
  const mid: Pt = [(a[0] + b[0]) / 2 - n[1] * d * bow, (a[1] + b[1]) / 2 + n[0] * d * bow];
  const steps = Math.max(3, Math.floor(d / (100 * k)));
  let line: Pt[] = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    line.push([(1 - t) ** 2 * a[0] + 2 * t * (1 - t) * mid[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * t * (1 - t) * mid[1] + t * t * b[1]]);
  }
  while (line.length > 2 && inConvex(line[0], pa, -90 * k)) line = line.slice(1);
  while (line.length > 2 && inConvex(line[line.length - 1], pb, -90 * k)) line = line.slice(0, -1);
  return line;
}

/** The route as roads: each route area to the next, and every side area to the nearest route area. */
export function routeRoads(opts: MissionOptions, areas: MissionArea[], polys: Pt[][]): Pt[][] {
  const k = scale(opts.size), rng = new Rng(opts.seed * 104729 + 3), roads: Pt[][] = [];
  const route = routeIndexes(areas);
  for (const [a, b] of routeEdges(areas)) roads.push(roadBetween(areas[a].center, areas[b].center, polys[a], polys[b], k, rng.range(-0.1, 0.1)));
  areas.forEach((s, i) => {
    if (s.role !== 'optional') return;
    const near = route.reduce((best, j) => (dist(areas[j].center, s.center) < dist(areas[best].center, s.center) ? j : best), route[0]);
    roads.push(roadBetween(areas[near].center, s.center, polys[near], polys[i], k, rng.range(-0.1, 0.1)));
  });
  for (const [a, b] of opts.extraLinks ?? []) if (areas[a] && areas[b] && polys[a] && polys[b]) roads.push(roadBetween(areas[a].center, areas[b].center, polys[a], polys[b], k, rng.range(-0.1, 0.1)));
  return roads.filter((l) => l.length > 1 && dist(l[0], l[l.length - 1]) > 120 * k);
}

/** Where enemies come from: a lane per wave, from a spawn point outside the area in, ending at the area's edge. */
export interface Lane { area: number; from: Pt; to: Pt }
export function planLanes(opts: MissionOptions, areas: MissionArea[], polys: Pt[][]): Lane[] {
  const k = scale(opts.size), [hx, hy] = boundsHalf(opts), halfX = hx - 500, halfY = hy - 500;
  const route = routeIndexes(areas);
  const lanes: Lane[] = [];
  areas.forEach((a, i) => {
    if (a.role !== 'defend') return;
    const r = route.indexOf(i), next = areas[route[Math.min(route.length - 1, r + 1)]].center, prev = areas[route[Math.max(0, r - 1)]].center;
    // enemies come from ahead of the player: the side of the area away from where it arrived
    let fwd = norm([next[0] - a.center[0], next[1] - a.center[1]]);
    if (dist(next, a.center) < 1) fwd = norm([a.center[0] - prev[0], a.center[1] - prev[1]]);
    for (const sign of [-1, 1]) {
      let chosen: Lane | null = null;
      for (let t = 0; t < 8 && !chosen; t++) {
        const ang = (sign * (50 + t * 9) * Math.PI) / 180;
        const d = rotv(fwd, ang);
        let exit = 0;
        while (exit < 6000 && inPolygon([a.center[0] + d[0] * exit, a.center[1] + d[1] * exit], polys[i])) exit += 64;
        const from: Pt = [clampTo(a.center[0] + d[0] * (exit + 1800 * k), halfX), clampTo(a.center[1] + d[1] * (exit + 1800 * k), halfY)];
        const clear = polys.every((p, j) => j === i || !inPolygon(from, p)) && dist(from, a.center) > exit + 600 * k;
        if (clear || t === 7) chosen = { area: i, from: [snap(from[0], 64), snap(from[1], 64)], to: [a.center[0] + d[0] * exit, a.center[1] + d[1] * exit] };
      }
      lanes.push(chosen!);
    }
  });
  return lanes;
}

export interface MissionPlan {
  areas: MissionArea[];
  territories: TerritoryPlan;
  lanes: Lane[];
  /** Roads of the route and the lanes, in the form the sketch generator takes. */
  roads: Pt[][];
}

/** Stage two: the territory of every area (shape, walls, gates where the route comes in) and the enemy lanes. */
export function planMission(opts: MissionOptions, areas: MissionArea[], st: TerritorySettings): MissionPlan {
  const cp = missionCapturePlan(opts, areas);
  const bopts: BattlefieldOptions = { preset: 'village', seed: opts.seed, size: opts.size };
  let polys: Pt[][] = [];
  // a map narrower than its square keeps the shapes inside the playable part
  const [hx, hy] = boundsHalf(opts);
  const bounded: TerritorySettings = opts.width || opts.height ? { ...st, bounds: [hx - 300, hy - 300] } : st;
  const territories = planTerritories(bopts, cp, bounded, (p) => { polys = p; return routeRoads(opts, areas, p); });
  const lanes = planLanes(opts, areas, polys);
  const roads = [...territories.roads, ...lanes.map((l) => [l.from, l.to] as Pt[])];
  return { areas, territories: { territories: territories.territories, roads }, lanes, roads };
}

const bbox = (poly: Pt[]): [number, number, number, number] => {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
/** The box the mission treats as "arrived": the middle 60% of the area's extent. */
export function arrivalBox(poly: Pt[], center: Pt, zone?: number): [number, number, number, number] {
  if (zone) return [Math.round(center[0] - zone), Math.round(center[1] - zone), Math.round(center[0] + zone), Math.round(center[1] + zone)];
  const [x0, y0, x1, y1] = bbox(poly);
  const hx = ((x1 - x0) / 2) * 0.6, hy = ((y1 - y0) / 2) * 0.6;
  return [Math.round(center[0] - hx), Math.round(center[1] - hy), Math.round(center[0] + hx), Math.round(center[1] + hy)];
}

/**
 * How fast the squad walks: the max speed of a basic rebel, 224 units a second (UnitInfo "unit_rebel" in the game's
 * wars_game/units/rebel.py; a Combine soldier is about 215). Other units differ: a medic is 218, a heavy about 156.
 */
export const INFANTRY_SPEED = 224;
/** Routes are not straight lines: the roads bow and the squad walks round things. */
export const WALK_DETOUR = 1.15;
/** About how many seconds the squad needs to walk a distance in units. */
export const walkSeconds = (units: number) => Math.round((units * WALK_DETOUR) / INFANTRY_SPEED);
/** A time for a label: "12 s", or "1 min 25 s" from a minute and a half. */
export const formatWalk = (s: number) => (s < 90 ? s + ' s' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s');

/** The zone radius an area gets when it hasn't been set: about half of the shorter side, between 256 and 1100 units. */
export function defaultZone(poly: Pt[]): number {
  const [x0, y0, x1, y1] = bbox(poly);
  return Math.min(1100, Math.max(256, Math.round((Math.min(x1 - x0, y1 - y0) / 2) * 0.55)));
}
/** The objective zone radius of an area, given its outline (without one, a middling default). */
export function areaZone(a: MissionArea, poly?: Pt[]): number {
  if (a.goal?.zone) return Math.max(96, Math.min(1600, Math.round(a.goal.zone)));
  return poly ? defaultZone(poly) : 500;
}

/** Goals that can be added to a point with one click. */
export type GoalPreset = 'capture' | 'clear' | 'reach' | 'hold' | 'protect' | 'destroy';
export const GOAL_PRESETS: Record<GoalPreset, { label: string; icon: string; hint: string }> = {
  capture: { label: 'Capture', icon: '⚑', hint: 'A flag in the zone that the player must take' },
  clear: { label: 'Clear', icon: '☠', hint: 'Guards in the area that must all be killed' },
  reach: { label: 'Reach', icon: '📍', hint: 'The squad must walk into the zone' },
  hold: { label: 'Hold', icon: '⏱', hint: 'Survive in the area for a while' },
  protect: { label: 'Protect', icon: '🛡', hint: 'A friendly unit that must stay alive' },
  destroy: { label: 'Destroy', icon: '💥', hint: 'An enemy unit or object to take out' },
};
export const OBJECTIVE_ICONS: Record<ObjectiveKind, string> = { capture: '⚑', clear: '☠', reach: '📍', survive: '⏱', destroy: '💥', protect: '🛡' };

/** The objectives an area has, as the chips shown on a point: an icon and a short text each. */
export function goalChips(opts: MissionOptions, a: MissionArea, name: string): { id: string; kind: ObjectiveKind; icon: string; text: string }[] {
  const as = areaSettings(opts, a);
  return areaObjectives(a).map((o) => ({ id: o.id, kind: o.kind, icon: OBJECTIVE_ICONS[o.kind], text: objectiveText(o, a, name, as) }));
}

/** Adds a goal to area i from a preset. The area's own objective list is started from its role's default, so a goal adds to what it had. */
export function addGoal(opts: MissionOptions, areas: MissionArea[], i: number, preset: GoalPreset): void {
  const a = areas[i];
  const g = (a.goal ??= {});
  g.objectives = (g.objectives ?? areaObjectives(a)).map((o) => ({ ...o }));
  const id = areaId(i);
  const k = Math.max(1, ...(g.targets ?? []).map((t) => Number(/_t(\d+)$/.exec(t.name)?.[1] ?? 0) + 1));
  const near = (n: number): Pt => [a.center[0] + 180 * n, a.center[1] + 110];
  switch (preset) {
    case 'capture': g.objectives.push({ id: newId('o'), kind: 'capture' }); break;
    case 'clear': g.objectives.push({ id: newId('o'), kind: 'clear' }); if (!areaSettings(opts, a).guards) g.guards = 4; break;
    case 'reach': g.objectives.push({ id: newId('o'), kind: 'reach' }); break;
    case 'hold': g.objectives.push({ id: newId('o'), kind: 'survive', seconds: opts.defendSeconds }); break;
    case 'protect': case 'destroy': {
      const name = id + '_t' + k;
      (g.targets ??= []).push({ id: newId('t'), name, unit: preset === 'protect' ? 'rebel' : 'combine', owner: preset === 'protect' ? '2' : '1', at: near(k) });
      g.objectives.push({ id: newId('o'), kind: preset, target: name });
      break;
    }
  }
}

/** Takes a goal away; a target that nothing points at any more goes with it. */
export function removeGoal(areas: MissionArea[], i: number, objectiveId: string): void {
  const a = areas[i];
  const g = (a.goal ??= {});
  const list = (g.objectives ?? areaObjectives(a)).map((o) => ({ ...o }));
  const gone = list.find((o) => o.id === objectiveId);
  g.objectives = list.filter((o) => o.id !== objectiveId);
  if (gone?.target && !g.objectives.some((o) => o.target === gone.target)) g.targets = (g.targets ?? []).filter((t) => t.name !== gone.target);
}

const enemyFor = (enemy: EnemyKind, i: number): 'combine' | 'zombies' => (enemy === 'mixed' ? (i % 2 ? 'zombies' : 'combine') : enemy);

/** Markers for the mission kits, in cells. */
export function missionMarkers(opts: MissionOptions, plan: MissionPlan): SketchMarker[] {
  const C = SKETCH_CELL, HALF = (opts.size * C) / 2, k = scale(opts.size);
  const rng = new Rng(opts.seed * 15485863 + 11);
  const cell = (p: Pt) => ({ x: Math.round(((p[0] + HALF) / C) * 100) / 100, y: Math.round(((p[1] + HALF) / C) * 100) / 100 });
  const out: SketchMarker[] = [];
  const mk = (kind: SketchMarker['kind'], p: Pt, params?: SketchMarker['params']) => out.push({ kind, ...cell(p), ...(params ? { params } : {}) });
  /** A point inside the area, away from its middle, for guards and scrap. */
  const away = (i: number, minD: number): Pt => {
    const poly = plan.territories.territories[i].poly, c = plan.areas[i].center;
    for (let t = 0; t < 40; t++) {
      const p: Pt = [snap(c[0] + rng.range(-1, 1) * 900 * k, 64), snap(c[1] + rng.range(-1, 1) * 900 * k, 64)];
      if (dist(p, c) >= minD * k && inConvex(p, poly, 200 * k)) return p;
    }
    return [c[0] + 320 * k, c[1] + 200 * k];
  };
  const radius = (i: number) => areaZone(plan.areas[i], plan.territories.territories[i].poly);
  const route = routeIndexes(plan.areas);
  plan.areas.forEach((a, i) => {
    const id = areaId(i), kind = enemyFor(opts.enemy, i), as = areaSettings(opts, a);
    /** The area's guard groups, each at a place of its own. */
    const guards = (minD: number) => as.groups.forEach((g, n) => mk(kind === 'combine' ? 'combine' : 'zombies', away(i, minD), {
      name: guardNames(i, as.groups)[n], count: g.count, owner: kind === 'combine' ? '3' : '1', ...(g.unit ? { unit: g.unit } : {}),
    }));
    switch (a.role) {
      case 'start':
        mk('sp_start', a.center, { faction: 'rebels', squad: 'rebel:6' });
        if (opts.type === 'escort') mk('rebels', [a.center[0] - 160 * k, a.center[1] + 160 * k], { name: 'vip', count: 1, owner: '2' });
        mk('scrap', away(i, 400)); mk('scrap', away(i, 400));
        break;
      case 'objective':
        mk('capture_point', a.center, { name: id + '_flag', radius: radius(i), owner: '0', time: as.captureTime });
        guards(350);
        break;
      case 'infiltrate':
        guards(250);
        mk('scrap', away(i, 300));
        break;
      case 'defend':
        mk('capture_point', a.center, { name: id + '_flag', radius: radius(i), owner: '2', time: 15 });
        break;
      case 'extract':
        mk('capture_point', a.center, { name: id + '_flag', radius: radius(i), owner: '0', time: 15 });
        break;
      case 'optional':
        mk('scrap', away(i, 250)); mk('scrap', away(i, 250));
        guards(300);
        break;
    }
    // a capture goal in an area whose role has no flag of its own still needs one
    if ((a.role === 'infiltrate' || a.role === 'optional') && areaObjectives(a).some((o) => o.kind === 'capture')) mk('capture_point', a.center, { name: id + '_flag', radius: radius(i), owner: '0', time: as.captureTime });
    // placed targets, and the friendly wave a "reinforcements" failure calls
    for (const t of a.goal?.targets ?? []) mk('rebels', t.at, { name: t.name, count: 1, owner: t.owner, unit: t.unit || 'combine', spacing: 56 });
    if (as.failure === 'reinforce' && a.role !== 'start') {
      const r = route.indexOf(i), from = plan.areas[route[Math.max(0, r - 1)]].center, c = a.center;
      mk('combine_wave', from, { name: id + '_help', unit: 'rebel', owner: '2', count: 6, live: 3, freq: 3, goal: Math.round(c[0] - from[0]), goaly: Math.round(c[1] - from[1]), disabled: true });
    }
  });
  plan.lanes.forEach((l) => {
    const area = plan.areas[l.area], as = areaSettings(opts, area), kind = enemyFor(opts.enemy, l.area), id = areaId(l.area);
    const local = plan.lanes.filter((x) => x.area === l.area).indexOf(l);
    const count = Math.max(1, Math.round(as.waveSize * (1 + (as.waveGrowth / 100) * local)));
    const c = area.center;
    mk('combine_wave', l.from, {
      name: id + '_wave_' + (local + 1), unit: as.waveUnit || (kind === 'combine' ? 'combine' : 'zombie'), owner: kind === 'combine' ? '3' : '1',
      count, live: Math.max(2, Math.round(count / 2)), freq: 3, goal: Math.round(c[0] - l.from[0]), goaly: Math.round(c[1] - l.from[1]), disabled: true,
    });
  });
  return out;
}

/** Upgrades the draft hands out one per finished area, in order: the squad starts without them. */
export const UNLOCK_ORDER: { ability: string; label: string }[] = [
  { ability: 'rebel_transform_sg', label: 'Shotgun' },
  { ability: 'rebel_grenade_upgrade', label: 'Frag grenades' },
  { ability: 'rebel_transform_ar2', label: 'AR2' },
  { ability: 'rebel_steadyposition', label: 'Steady position' },
];

const mmss = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

/** What an objective says, unless the area gives its own text. */
export function objectiveText(o: AreaObjective, a: MissionArea, name: string, as: ReturnType<typeof areaSettings>): string {
  if (o.text?.trim()) return o.text.trim();
  switch (o.kind) {
    case 'capture': return 'Capture the flag at ' + name;
    case 'clear': return a.role === 'infiltrate' ? 'Break into ' + name + ' and clear it' : 'Clear the guards at ' + name;
    case 'reach': return 'Reach ' + name;
    case 'survive': return 'Hold ' + name + ' for ' + mmss(o.seconds ?? as.seconds);
    case 'destroy': return 'Destroy ' + (o.target || 'the target');
    case 'protect': return 'Keep ' + (o.target || 'the target') + ' alive';
  }
}

/** One line per area saying what happens there, for the dialog's mission preview. */
export function describeMission(opts: MissionOptions, plan: MissionPlan): string[] {
  const names = areaNames(plan.areas);
  const out: string[] = [];
  routeIndexes(plan.areas).forEach((i, r) => {
    const a = plan.areas[i], as = areaSettings(opts, a), objs = areaObjectives(a);
    const custom = !!a.goal?.objectives;
    const extra = [(a.goal?.events?.length ?? 0) ? a.goal!.events!.length + ' events' : '', as.timeLimit ? 'limit ' + mmss(as.timeLimit) : '', as.failure !== 'defeat' ? FAILURE_KINDS[as.failure].label.toLowerCase() : ''].filter(Boolean).join(', ');
    const tail = extra ? ' (' + extra + ')' : '';
    switch (a.role) {
      case 'start': out.push((r + 1) + '. ' + names[i] + ': you start with 6 rebels' + (opts.type === 'escort' ? ' and a civilian to protect' : '')); return;
      case 'objective': case 'infiltrate': case 'extract': case 'defend': {
        if (custom || a.goal?.objective) { out.push((r + 1) + '. ' + names[i] + ': ' + (objs.map((o) => objectiveText(o, a, names[i], as)).join(a.goal?.mode === 'any' ? ' or ' : ', ') || 'no objective') + tail); return; }
        if (a.role === 'objective') out.push((r + 1) + '. ' + names[i] + ': capture the flag, ' + as.guards + ' guards' + tail);
        else if (a.role === 'infiltrate') out.push((r + 1) + '. ' + names[i] + ': break in, clear ' + as.guards + ' guards' + tail);
        else if (a.role === 'defend') out.push((r + 1) + '. ' + names[i] + ': hold ' + mmss(as.seconds) + ', ' + plan.lanes.filter((l) => l.area === i).length + ' lanes of ' + as.waveSize + tail);
        else out.push((r + 1) + '. ' + names[i] + ': reach it to win' + (opts.type === 'escort' ? ' with the civilian alive' : '') + tail);
      }
    }
  });
  plan.areas.forEach((a, i) => { if (a.role === 'optional' && areaObjectives(a).length) out.push('Bonus. ' + names[i] + ': ' + areaObjectives(a).map((o) => objectiveText(o, a, names[i], areaSettings(opts, a))).join(', ')); });
  return out;
}

/** A tiny stand-in for the map's entities, so the flowchart checker can look at a draft before the map exists. */
export function markerEntities(markers: SketchMarker[]) {
  return markers.filter((m) => m.params?.name).map((m) => {
    const name = String(m.params!.name).toLowerCase();
    const classname = m.kind === 'capture_point' ? 'control_point' : m.kind === 'combine_wave' ? 'unit_maker' : 'unit_combine';
    return { classname, get: (key: string) => (key === 'targetname' ? name : undefined) };
  });
}

/** One element of the draft's chain: the stages it adds, the one the previous element leads into, and the transitions that lead on. */
interface Link {
  area: number; first: Stage; stages: Stage[]; onward: Transition[];
  /** Where this element leads when it is not the next one in the chain (the end of a branch leads to the join). */
  leadsTo?: Link;
  /** Areas a merged element stands for (a hub), so a side area can still find the element it hangs off. */
  members?: number[];
  /** Place on the flowchart canvas, in columns of stages and rows, for a route that is not a chain. */
  col?: number; row?: number;
}

/**
 * The draft flowchart: a chain with one element per route area (a defence is a reach stage then a hold stage), bonus
 * branches for side areas that have objectives, failure stages where an area asks for them, and an optional
 * closing stage. Defeat comes when the player's units are all dead.
 */
export function draftMission(opts: MissionOptions, plan: MissionPlan): MissionGraph {
  const names = areaNames(plan.areas), route = routeIndexes(plan.areas), type = opts.type ?? 'assault', k = scale(opts.size);
  const reach = (i: number): Condition => ({ kind: 'reach', area: arrivalBox(plan.territories.territories[i].poly, plan.areas[i].center, plan.areas[i].goal?.zone ? areaZone(plan.areas[i]) : undefined), z: 0, owner: '2' });
  const lose = (id: string): Transition => ({ id: id + '_lose', condition: { kind: 'destroy_faction', owner: '2' }, to: 'defeat', completes: false });
  const mkStage = (id: string, title: string, objectives: string[], messages: string[], actions: StageAction[], transitions: Transition[]): Stage => ({
    id, title, x: 0, y: 0, messages: messages.map((text) => ({ text, speaker: 'Commander' })), objectives: objectives.map((text, n) => ({ id: id + '_o' + (n + 1), text })), actions, gates: [], transitions,
  });
  const locks = new Set<string>();
  const gate = (stage: Stage, id: string, op: 'lock' | 'unlock', ability: string) => (stage.gates ??= []).push({ id, op, ability, owner: '2' });
  /** Events that fire as a stage starts: inputs as actions, messages as messages, unlocks as gates. */
  const applyEvents = (stage: Stage, events: { ev: { kind: string; id: string; target?: string; input?: string; param?: string; text?: string; ability?: string; delay: number } }[]) => {
    events.forEach(({ ev }, n) => {
      if (ev.kind === 'message') { if (ev.text?.trim()) stage.messages.push({ text: ev.text.trim(), speaker: 'Commander' }); return; }
      if (ev.kind === 'unlock') { if (ev.ability) { locks.add(ev.ability); gate(stage, stage.id + '_eu' + n, 'unlock', ev.ability); } return; }
      if (!ev.target) return;
      const input = ev.kind === 'enable' ? 'Enable' : ev.kind === 'disable' ? 'Disable' : ev.input || 'Trigger';
      // a scene is played by firing Trigger on its entry relay (built with the mission flowchart)
      if (ev.kind === 'scene') { if (ev.target) stage.actions.push({ id: stage.id + '_ev' + n, target: 'mf_scene_' + ev.target, input: 'Trigger', param: '', delay: Math.max(0, ev.delay) }); return; }
      stage.actions.push({ id: stage.id + '_ev' + n, target: ev.target, input, param: ev.kind === 'input' ? ev.param ?? '' : '', delay: Math.max(0, ev.delay) });
    });
  };

  const chain: Link[] = [];
  let pendingFinish: AreaGoalEvents = [];
  type AreaGoalEvents = { ev: NonNullable<NonNullable<MissionArea['goal']>['events']>[number] }[];
  let unlockN = 0;

  for (const i of route.slice(1)) {
    const a = plan.areas[i], id = areaId(i), name = names[i], as = areaSettings(opts, a);
    const objs = areaObjectives(a);
    const prevArea = chain.length ? chain[chain.length - 1].area : route[0];
    const entering = pendingFinish; pendingFinish = [];
    const stages: Stage[] = [];
    const guardCond = (): Condition | null => {
      const gn = guardNames(i, as.groups);
      if (!gn.length) return null;
      return gn.length === 1 ? { kind: 'destroy', target: gn[0] } : { kind: 'all', conditions: gn.map((target) => ({ kind: 'destroy', target }) as Condition) };
    };
    const condFor = (o: { kind: string; target?: string; seconds?: number }): Condition | null => {
      switch (o.kind) {
        case 'capture': return { kind: 'capture', target: id + '_flag', owner: '2' };
        case 'clear': return guardCond();
        case 'reach': return reach(i);
        case 'survive': return { kind: 'survive', seconds: o.seconds ?? as.seconds };
        case 'destroy': return o.target ? { kind: 'destroy', target: o.target } : null;
        default: return null;
      }
    };
    // an area that wants a way to fail other than death: a message and the mission goes on, or reinforcements and again
    let failTo = 'defeat';
    const failStages: Stage[] = [];
    const onward: Transition[] = [];
    const mainId = a.role === 'defend' ? 's_' + id + 'h' : 's_' + id;
    if (as.failure === 'continue') {
      const st = mkStage('s_' + id + '_fail', name + ': lost', [], [as.failureText || name + ' is lost. Press on.'], [], [{ id: 's_' + id + '_fail_t', condition: { kind: 'survive', seconds: 6 }, to: 'victory', completes: false }, lose('s_' + id + '_fail')]);
      onward.push(st.transitions[0]); failStages.push(st); failTo = st.id;
    } else if (as.failure === 'reinforce') {
      const st = mkStage('s_' + id + '_help', name + ': reinforcements', [], [as.failureText || 'Reinforcements are on their way.'], [{ id: id + '_help_a', target: id + '_help', input: 'Enable', param: '', delay: 1 }], [{ id: 's_' + id + '_help_t', condition: { kind: 'survive', seconds: 10 }, to: mainId, completes: false }, lose('s_' + id + '_help')]);
      failStages.push(st); failTo = st.id;
    }
    const buildMain = (stageId: string, title: string): Stage => {
      const required = objs.filter((o) => o.kind !== 'protect');
      let conds = required.map((o) => ({ o, c: condFor(o) })).filter((x): x is { o: AreaObjective; c: Condition } => !!x.c);
      if (!conds.length) { const d = defaultObjectives(a.role)[0]; const c = d ? condFor(d) : null; if (c) conds = [{ o: d, c }]; }
      const texts = objs.map((o) => objectiveText(o, a, name, as));
      if (!texts.length && conds.length) texts.push(objectiveText(conds[0].o, a, name, as));
      const cond: Transition[] = a.goal?.mode === 'any' && conds.length > 1
        ? conds.map((x, n) => ({ id: stageId + '_t' + (n + 1), condition: x.c, to: 'victory', completes: true }))
        : [{ id: stageId + '_t', condition: conds.length > 1 ? { kind: 'all', conditions: conds.map((x) => x.c) } : conds[0]?.c ?? { kind: 'survive', seconds: 30 }, to: 'victory', completes: true }];
      const st = mkStage(stageId, title, texts, [as.briefing || (a.role === 'objective' ? name + ' ahead. Take the flag.' : a.role === 'infiltrate' ? name + ' is walled in. Find the gate and clear the guards.' : a.role === 'defend' ? 'They are coming. Hold the position.' : name + ' is the way out. Get everyone there.')], [], [...cond, lose(stageId)]);
      onward.push(...cond);
      for (const o of objs.filter((x) => x.kind === 'protect' && x.target)) st.transitions.push({ id: stageId + '_p_' + o.id, condition: { kind: 'lost', target: o.target! }, to: failTo, completes: false });
      if (as.timeLimit) {
        st.transitions.push({ id: stageId + '_lim', condition: { kind: 'survive', seconds: as.timeLimit }, to: failTo, completes: false });
        st.objectives.forEach((x) => (x.text += ' (within ' + mmss(as.timeLimit) + ')'));
      } else if (type === 'timed' && a.role !== 'defend') {
        const seconds = Math.round((dist(plan.areas[prevArea].center, a.center) / k / 90 + 75 + (a.role === 'infiltrate' ? 60 : 0)) / 10) * 10;
        st.transitions.push({ id: stageId + '_time', condition: { kind: 'survive', seconds }, to: failTo, completes: false });
        st.objectives.forEach((x) => (x.text += ' (within ' + mmss(seconds) + ')'));
      }
      if (type === 'escort') st.transitions.push({ id: stageId + '_vip', condition: { kind: 'lost', target: 'vip' }, to: 'defeat', completes: false });
      applyEvents(st, (a.goal?.events ?? []).filter((e) => e.when === 'start').map((ev) => ({ ev })));
      pendingFinish = (a.goal?.events ?? []).filter((e) => e.when === 'finish').map((ev) => ({ ev }));
      if (a.role === 'defend') {
        // waves start with the hold stage, one lane after the other
        plan.lanes.filter((l) => l.area === i).forEach((_, n) => st.actions.push({ id: id + '_w' + n, target: id + '_wave_' + (n + 1), input: 'Enable', param: '', delay: 3 + n * as.waveDelay }));
      }
      return st;
    };
    let first: Stage;
    if (a.role === 'defend') {
      const reachStage = mkStage('s_' + id + 'r', name + ': reach', ['Reach ' + name], [as.briefing || 'Get to ' + name + ' and dig in.'], [], [{ id: 's_' + id + 'r_t', condition: reach(i), to: mainId, completes: true }, lose('s_' + id + 'r')]);
      if (type === 'escort') reachStage.transitions.push({ id: 's_' + id + 'r_vip', condition: { kind: 'lost', target: 'vip' }, to: 'defeat', completes: false });
      const hold = buildMain(mainId, name + ': hold');
      hold.messages = hold.messages.filter((m) => (typeof m === 'string' ? m : m.text) !== as.briefing);
      stages.push(reachStage, hold); first = reachStage;
    } else { first = buildMain(mainId, name); stages.push(first); }
    // events that were waiting for the previous area to finish fire as this one starts
    if (entering.length) applyEvents(first, entering);
    // upgrades: one per area in the default order, unless the area says otherwise
    const main = stages[stages.length - 1];
    if (opts.unlocks !== false && chain.length) {
      const pick = a.goal?.unlock === 'none' ? null : a.goal?.unlock ? { ability: a.goal.unlock, label: abilityLabel(a.goal.unlock) } : UNLOCK_ORDER[unlockN++] ?? null;
      if (pick) { locks.add(pick.ability); gate(main, main.id + '_ul', 'unlock', pick.ability); main.messages.push({ text: 'New upgrade available: ' + pick.label + '.', speaker: 'Commander' }); }
    } else if (a.goal?.unlock && a.goal.unlock !== 'none') { locks.add(a.goal.unlock); gate(main, main.id + '_ul', 'unlock', a.goal.unlock); main.messages.push({ text: 'New upgrade available: ' + abilityLabel(a.goal.unlock) + '.', speaker: 'Commander' }); }
    chain.push({ area: i, first, stages: [...stages, ...failStages], onward: [...onward] });
  }

  // a route with forks: the links built above (one per area) are arranged into a choice stage, a hub or branches
  let branched = false;
  if (hasBranches(plan.areas) && chain.length) {
    const linkOf = new Map<number, Link>(chain.map((l) => [l.area, l]));
    const dec = decompose(plan.areas, names);
    const arranged: Link[] = [];
    let col = 0;
    const place = (l: Link, c: number, r: number) => { l.col = c; l.row = r; };
    for (const seg of dec.segments) {
      if (seg.kind === 'one') {
        const l = linkOf.get(seg.area);
        if (!l) continue;   // the start has no stage of its own
        place(l, col, 0); col += l.stages.length; arranged.push(l);
        continue;
      }
      const mid = (seg.branches.length - 1) / 2;
      const joinLink = linkOf.get(seg.join)!;
      const heads = seg.branches.map((b) => b[0]);
      const simple = seg.branches.every((b) => b.length === 1 && plan.areas[b[0]].role !== 'defend' && linkOf.get(b[0])!.onward.length > 0);
      if (seg.rule === 'all' && simple) {
        // a hub: one stage that asks for every branch, done when all of them are
        const ls = heads.map((h) => linkOf.get(h)!);
        const H = ls[0].first;
        const conds = ls.map((l) => l.onward[0].condition);
        const oldOnward = new Set(ls[0].onward);
        const texts = new Set<string>();
        const messages = ls.flatMap((l) => l.first.messages).filter((m) => { const t = typeof m === 'string' ? m : m.text; if (texts.has(t)) return false; texts.add(t); return true; });
        const objectives = ls.flatMap((l) => l.first.objectives).map((o, n) => ({ ...o, id: H.id + '_o' + (n + 1) }));
        const actions = ls.flatMap((l) => l.first.actions), gates = ls.flatMap((l) => l.first.gates ?? []);
        const tail = H.transitions.filter((t) => !oldOnward.has(t));
        const part = seg.need < heads.length;
        const done: Transition = { id: H.id + '_t', condition: { kind: 'all', conditions: conds, ...(part ? { count: seg.need } : {}) }, to: 'victory', completes: true };
        H.title = (part ? 'Secure any ' + seg.need + ' of ' : 'Secure ') + heads.map((h) => names[h]).join(', ').replace(/, ([^,]*)$/, ' and $1');
        if (part) messages.unshift({ text: 'Any ' + seg.need + ' of these ' + heads.length + ' will do: ' + heads.map((h) => names[h]).join(', ').replace(/, ([^,]*)$/, ' or $1') + '. The rest can be skipped.', speaker: 'Commander' });
        H.messages = messages; H.objectives = objectives; H.actions = actions; H.gates = gates; H.transitions = [done, ...tail];
        const hub: Link = { area: heads[0], first: H, stages: [H, ...ls[0].stages.filter((x) => x !== H)], onward: [done], members: heads };
        place(hub, col, 0); col += 1; arranged.push(hub);
        for (const h of heads) linkOf.set(h, hub);
        continue;
      }
      if (seg.rule === 'any') {
        // a choice: the way the player enters first is the way taken, the others are skipped
        const choice = mkStage('s_choice_' + seg.from + '_' + seg.join, 'Choose a way', ['Head for ' + heads.map((h) => names[h]).join(' or ')],
          ['Two ways forward: ' + heads.map((h) => names[h]).join(' or ') + '. Take whichever you like.'], [],
          [...heads.map((h, n) => ({ id: 's_choice_' + seg.from + '_' + seg.join + '_t' + (n + 1), condition: reach(h), to: linkOf.get(h)!.first.id, completes: true }) as Transition), lose('s_choice_' + seg.from + '_' + seg.join)]);
        const cl: Link = { area: -1, first: choice, stages: [choice], onward: [] };
        place(cl, col, mid); arranged.push(cl);
        const start = col + 1; let end = start;
        seg.branches.forEach((b, n) => {
          let c = start;
          b.forEach((a, m) => { const l = linkOf.get(a)!; place(l, c, n); c += l.stages.length; arranged.push(l); if (m === b.length - 1) l.leadsTo = joinLink; });
          end = Math.max(end, c);
        });
        col = end;
        continue;
      }
      // everything else (a chain inside a hub, a defence in a hub): one branch after the other
      for (const b of seg.branches) for (const a of b) { const l = linkOf.get(a)!; place(l, col, 0); col += l.stages.length; arranged.push(l); }
    }
    // the join's own placement follows in the segments; chain is the arrangement
    chain.length = 0; chain.push(...arranged);
    branched = true;
  }

  // side areas that have objectives become optional branches placed after the route area they hang off
  plan.areas.forEach((a, i) => {
    if (a.role !== 'optional' || !chain.length) return;
    const objs = areaObjectives(a);
    if (!objs.length) return;
    const id = areaId(i), name = names[i], as = areaSettings(opts, a);
    const near = route.reduce((best, j) => (dist(plan.areas[j].center, a.center) < dist(plan.areas[best].center, a.center) ? j : best), route[0]);
    const nearPos = chain.findIndex((l) => l.area === near || !!l.members?.includes(near));
    const p = Math.min(nearPos + 1, chain.length - 1);
    const towards = chain[p - 1]?.leadsTo ?? chain[p];
    const conds = objs.filter((o) => o.kind !== 'protect').map((o) => {
      const gn = guardNames(i, as.groups);
      if (o.kind === 'clear') return gn.length ? ({ kind: 'all', conditions: gn.map((target) => ({ kind: 'destroy', target }) as Condition) } as Condition) : null;
      if (o.kind === 'reach') return reach(i);
      if (o.kind === 'survive') return { kind: 'survive', seconds: o.seconds ?? 60 } as Condition;
      if (o.kind === 'destroy' && o.target) return { kind: 'destroy', target: o.target } as Condition;
      return null;
    }).filter((c): c is Condition => !!c);
    if (!conds.length) return;
    const reward = mkStage('s_' + id + '_rw', name + ': reward', [], [a.goal?.reward?.message || 'Bonus secured.'], [], [{ id: 's_' + id + '_rw_t', condition: { kind: 'survive', seconds: 5 }, to: 'victory', completes: false }, lose('s_' + id + '_rw')]);
    if (a.goal?.reward?.ability) { locks.add(a.goal.reward.ability); gate(reward, reward.id + '_ul', 'unlock', a.goal.reward.ability); reward.messages.push({ text: 'New upgrade available: ' + abilityLabel(a.goal.reward.ability) + '.', speaker: 'Commander' }); }
    const stage = mkStage('s_' + id, name + ': bonus', objs.map((o) => 'Optional: ' + objectiveText(o, a, name, as)), [as.briefing || 'Optional: ' + name + ' is off the route.'], [], [
      { id: 's_' + id + '_t', condition: a.goal?.mode === 'any' || conds.length === 1 ? conds[0] : { kind: 'all', conditions: conds }, to: reward.id, completes: true },
      { id: 's_' + id + '_skip', condition: reach(towards.area >= 0 ? towards.area : chain[p].area), to: 'victory', completes: false },
      lose('s_' + id),
    ]);
    for (const o of objs.filter((x) => x.kind === 'protect' && x.target)) stage.transitions.push({ id: 's_' + id + '_p_' + o.id, condition: { kind: 'lost', target: o.target! }, to: 'defeat', completes: false });
    applyEvents(stage, (a.goal?.events ?? []).filter((e) => e.when === 'start').map((ev) => ({ ev })));
    // what finishing the bonus does (weaken the finale, open a gate) happens as its reward stage starts
    applyEvents(reward, (a.goal?.events ?? []).filter((e) => e.when === 'finish').map((ev) => ({ ev })));
    const bonus: Link = { area: i, first: stage, stages: [stage, reward], onward: [stage.transitions[1], reward.transitions[0]] };
    // after the end of a branch the bonus leads on to the join, and the branch leads into the bonus
    if (branched && chain[p - 1]?.leadsTo) { bonus.leadsTo = chain[p - 1].leadsTo; chain[p - 1].leadsTo = undefined; }
    if (branched && chain[p - 1]?.row !== undefined) { bonus.row = chain[p - 1].row; bonus.col = (chain[p - 1].col ?? 0) + chain[p - 1].stages.length; }
    chain.splice(p, 0, bonus);
  });

  if (!chain.length) {
    const s0 = mkStage('s_x', 'Mission', ['Win'], ['Begin.'], [], [{ id: 's_x_t', condition: { kind: 'survive', seconds: 60 }, to: 'victory', completes: true }, lose('s_x')]);
    chain.push({ area: 0, first: s0, stages: [s0], onward: [] });
  }
  // a closing stage: events that wait for the last area to finish, and the closing message
  if (pendingFinish.length || opts.outro?.trim()) {
    const end = mkStage('s_end', 'Debrief', [], opts.outro?.trim() ? [opts.outro.trim()] : [], [], [{ id: 's_end_t', condition: { kind: 'survive', seconds: 6 }, to: 'victory', completes: true }, lose('s_end')]);
    applyEvents(end, pendingFinish);
    const last = chain[chain.length - 1];
    chain.push({ area: last.area, first: end, stages: [end], onward: [end.transitions[0]] });
  }
  // link: every element leads on to the next, the last to victory
  chain.forEach((l, n) => { const to = l.leadsTo ? l.leadsTo.first.id : n + 1 < chain.length ? chain[n + 1].first.id : 'victory'; for (const t of l.onward) t.to = to; });
  const all = chain.flatMap((l) => l.stages);
  // the squad starts without the upgrades the draft hands out later
  if (opts.unlocks !== false) UNLOCK_ORDER.forEach((u) => locks.add(u.ability));
  if (locks.size && all.length > 0) {
    const g0 = (chain[0].first.gates ??= []);
    [...locks].forEach((ab, n) => g0.push({ id: chain[0].first.id + '_lk' + n, op: 'lock', ability: ab, owner: '2' }));
    // anything unlocked in the very first stage would be locked again by the line above: put its unlocks after
    const ul = g0.filter((x) => x.op === 'unlock'); chain[0].first.gates = [...g0.filter((x) => x.op === 'lock'), ...ul];
  }
  // lay the stages out left to right in chain order
  if (branched) chain.forEach((l) => l.stages.forEach((st, k) => { const c = (l.col ?? 0) + k; st.x = 40 + c * 330; st.y = 60 + (l.row ?? 0) * 170 + (c % 2) * 40; }));
  else all.forEach((st, n) => { st.x = 40 + n * 330; st.y = 60 + (n % 2) * 40; });
  const first = chain[0].first;
  first.messages = [{ text: plan.areas.length + ' areas between you and the way out. Move out.', speaker: 'Commander', hint: 'Draft from the layout tool: edit the stages, messages and objectives freely.' }, ...(opts.intro?.trim() ? [{ text: opts.intro.trim(), speaker: 'Commander' }] : []), ...first.messages];
  return { version: 1, start: first.id, stages: all };
}

/** Stage three, finished: the Sketch with the terrain, roads and walls, the mission markers and the draft flowchart. */
export function generateMissionLayout(opts: MissionOptions, plan: MissionPlan): { sketch: Sketch; mission: MissionGraph } {
  const bopts: BattlefieldOptions = { preset: 'village', seed: opts.seed, size: opts.size };
  const cp = missionCapturePlan(opts, plan.areas);
  const { sketch } = generateBattlefield(bopts, cp, plan.territories, plan.roads);
  const N = opts.size, C = SKETCH_CELL, HALF = (N * C) / 2;
  // the places the player stands or fights in stay clear of the building kits
  plan.areas.forEach((a) => {
    if (a.role === 'optional' || a.role === 'objective' || a.role === 'infiltrate') return;
    const cx = Math.floor((a.center[0] + HALF) / C), cy = Math.floor((a.center[1] + HALF) / C);
    for (let y = cy - 5; y <= cy + 5; y++) for (let x = cx - 5; x <= cx + 5; x++) {
      if (x >= 0 && y >= 0 && x < N && y < N && Math.hypot(x - cx, y - cy) <= 5.5 && sketch.features[y * N + x] === Feature.Building) sketch.features[y * N + x] = Feature.None;
    }
  });
  // the space between the areas, as the options ask for it
  if (opts.between) {
    const layout = betweenLayout({ polys: plan.territories.territories.map((t) => t.poly), roads: plan.roads }, N, boundsHalf(opts), opts.between, betweenSeed(opts));
    applyBetween(sketch, layout, opts.between);
  }
  // landmark buildings of the places that have one, in the area's plot and clear of the objective
  if (plan.areas.some((a) => a.place)) {
    const polys = plan.territories.territories.map((t) => t.poly);
    applyLandmarks(sketch, landmarkLots(plan.areas, polys, N, (i) => areaZone(plan.areas[i], polys[i]), opts.seed));
  }
  sketch.markers = missionMarkers(opts, plan);
  const mission = draftMission(opts, plan);
  // a map narrower than its square is cut down round the middle, everything keeping its place in the world
  const W = mapWidth(opts), H = mapHeight(opts);
  const out = W < N || H < N ? cropSketch(sketch, W, H) : sketch;
  out.missionDraft = mission;
  return { sketch: out, mission };
}
