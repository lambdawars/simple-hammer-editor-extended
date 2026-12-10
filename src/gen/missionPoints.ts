import {
  MAX_AREAS, MIN_AREAS, addGoal, areaId, areaObjectives, boundsHalf, missionTerritorySettings, planMission, planRoute, routeIndexes,
  type AreaRole, type GoalPreset, type MissionArea, type MissionOptions, type MissionType,
} from './missionLayout.ts';
import type { EdgeKind } from './battlefield.ts';
import { fanBranches, insertNeeds, removeNeeds, shiftExtraRoads } from './missionGraph.ts';
import { polygonsOverlap } from './missionChecks.ts';

type Pt = [number, number];

/** The most side areas a route has (the planner's own limit). */
export const MAX_SIDE = 3;

/**
 * Points you can place by hand: a role and the goals it starts with. A template with `goals` adds them to what the role
 * has by default; `blank` starts from nothing, so the point is only what the goals make it.
 */
export interface PointTemplate {
  id: string;
  label: string;
  icon: string;
  hint: string;
  role: AreaRole;
  goals: GoalPreset[];
  /** Start with no goals at all, then add `goals`. */
  blank?: boolean;
  /** Guards the point starts with (the role's own number when missing). */
  guards?: number;
}

export const POINT_TEMPLATES: PointTemplate[] = [
  { id: 'capture', label: 'Capture', icon: '⚑', hint: 'A guarded flag to take', role: 'objective', goals: [] },
  { id: 'compound', label: 'Compound', icon: '🏚', hint: 'A walled compound: break in and clear the guards', role: 'infiltrate', goals: [] },
  { id: 'hold', label: 'Hold', icon: '🛡', hint: 'Hold the position while enemy waves come in', role: 'defend', goals: [] },
  { id: 'rescue', label: 'Rescue', icon: '🧑', hint: 'Clear the guards and keep the prisoner alive', role: 'infiltrate', goals: ['protect'] },
  { id: 'destroy', label: 'Destroy', icon: '💥', hint: 'Guards, and an enemy target to take out', role: 'infiltrate', goals: ['destroy'] },
  { id: 'checkpoint', label: 'Checkpoint', icon: '📍', hint: 'Just a place the squad must reach', role: 'objective', goals: ['reach'], blank: true, guards: 0 },
  { id: 'side', label: 'Side area', icon: '◇', hint: 'Off the route: scrap, a few guards and optional goals', role: 'optional', goals: [] },
];

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Gives area `index` a template's role and starting goals (what addPoint does after placing it). */
export function applyTemplate(opts: MissionOptions, areas: MissionArea[], index: number, templateId: string): void {
  const tpl = POINT_TEMPLATES.find((t) => t.id === templateId)!;
  const a = areas[index];
  a.role = tpl.role;
  delete a.goal;
  if (tpl.blank) (a.goal ??= {}).objectives = [];
  if (tpl.guards !== undefined) (a.goal ??= {}).guards = tpl.guards;
  for (const g of tpl.goals) addGoal(opts, areas, index, g);
}

/**
 * A whole route to start from, so a first mission is a few clicks: the types of the points between the start and the exit,
 * the mission type and how many side areas. Every point is a template, so it is all editable afterwards.
 */
export interface Recipe {
  id: string; label: string; icon: string; hint: string; type: MissionType; points: string[]; side?: number;
  /** For a route that is not a chain: what an area waits for (indices into the areas: 0 is the start, 1 the first point). */
  links?: { at: number; needs: number[]; join?: 'all' | 'any'; count?: number }[];
  /** A message for an area (index as in `links`), shown when it starts. */
  notes?: Record<number, string>;
  /** Goals for the side areas the recipe has, and whether finishing them weakens the last hold. */
  sideGoals?: GoalPreset[];
  weaken?: boolean;
}
export const RECIPES: Recipe[] = [
  { id: 'blank', label: 'Blank', icon: '▫', hint: 'A start, one checkpoint and the exit: build the rest by hand', type: 'assault', points: ['checkpoint'] },
  { id: 'assault', label: 'Assault', icon: '⚔', hint: 'Take a flag, clear a compound, hold a position, take another flag, reach the exit', type: 'assault', points: ['capture', 'compound', 'hold', 'capture'], side: 1 },
  { id: 'rescue', label: 'Rescue', icon: '🧑', hint: 'Fight to the prisoners, get them out and hold the way', type: 'assault', points: ['compound', 'rescue', 'hold'] },
  { id: 'raid', label: 'Raid', icon: '🏚', hint: 'Break into compound after compound, destroy the target and get out', type: 'raid', points: ['compound', 'compound', 'destroy'] },
  { id: 'hold', label: 'Hold out', icon: '🛡', hint: 'Take one flag, then survive wave after wave', type: 'hold', points: ['capture', 'hold', 'hold'] },
  { id: 'escort', label: 'Escort', icon: '🚚', hint: 'Walk a civilian across the district, past a compound', type: 'escort', points: ['checkpoint', 'compound', 'checkpoint'] },
  // routes with choices: see missionGraph.ts
  { id: 'twoofthree', label: 'Two of three', icon: '②', hint: 'Three jobs and any two open the way: the player chooses the easiest', type: 'raid', points: ['capture', 'compound', 'destroy', 'hold'],
    links: [{ at: 2, needs: [0] }, { at: 3, needs: [0] }, { at: 4, needs: [1, 2, 3], count: 2 }] },
  { id: 'key', label: 'Gate and key', icon: '🗝', hint: 'A flag, then a compound that guards the gate and a relay that opens it, then a hold', type: 'assault', points: ['capture', 'compound', 'destroy', 'hold'],
    links: [{ at: 3, needs: [1] }, { at: 4, needs: [2, 3], join: 'all' }],
    notes: { 2: 'This compound guards the gate. Clear it.', 3: 'The gate opens from the relay. Find it and take it out.' } },
  { id: 'help', label: 'Optional help', icon: '🆘', hint: 'An assault where clearing the side area gives the last defence fewer waves', type: 'assault', points: ['capture', 'compound', 'hold', 'capture'], side: 1, sideGoals: ['clear'], weaken: true },
  { id: 'twoways', label: 'Two ways in', icon: '🔀', hint: 'Take the flag or break into the compound: either way leads to the same defence', type: 'assault', points: ['capture', 'compound', 'hold', 'capture'],
    links: [{ at: 2, needs: [0] }, { at: 3, needs: [1, 2], join: 'any' }] },
  { id: 'hub', label: 'Three targets', icon: '✳', hint: 'Take a flag, clear a compound and destroy a target in any order, then hold the way out', type: 'raid', points: ['capture', 'compound', 'destroy', 'hold'],
    links: [{ at: 2, needs: [0] }, { at: 3, needs: [0] }, { at: 4, needs: [1, 2, 3], join: 'all' }] },
  { id: 'open', label: 'Open district', icon: '🏙', hint: 'Take a flag, then roam a district for three jobs in any order, then hold the way out', type: 'assault', points: ['capture', 'compound', 'capture', 'destroy', 'hold'],
    links: [{ at: 3, needs: [1] }, { at: 4, needs: [1] }, { at: 5, needs: [2, 3, 4], join: 'all' }] },
];

/** The areas of a recipe, laid out by the planner; sets the options' area count, side count and mission type to match. */
export function recipeAreas(opts: MissionOptions, recipeId: string): MissionArea[] {
  return areasFromRecipe(opts, RECIPES.find((x) => x.id === recipeId)!);
}

/** The areas of any recipe (one of the ready ones, or one made from a list of objectives). */
export function areasFromRecipe(opts: MissionOptions, r: Recipe): MissionArea[] {
  opts.areas = r.points.length + 2;
  opts.side = r.side ?? 0;
  delete opts.extraLinks;
  opts.type = r.type;
  const areas = planRoute(opts);
  r.points.forEach((t, n) => { applyTemplate(opts, areas, n + 1, t); areas[n + 1].fixedRole = true; });
  for (const l of r.links ?? []) { areas[l.at].needs = l.needs; if (l.join) areas[l.at].join = l.join; if (l.count) areas[l.at].count = l.count; }
  for (const [at, text] of Object.entries(r.notes ?? {})) if (areas[Number(at)]) (areas[Number(at)].goal ??= {}).briefing = text;
  if (r.links) { const [hx, hy] = boundsHalf(opts); fanBranches(areas, [hx - 300, hy - 300]); }
  separateAreas(opts, areas);
  areas.forEach((a, i) => { if (a.role !== 'optional') return; for (const p of r.sideGoals ?? []) addGoal(opts, areas, i, p); if (r.weaken) setWeakensFinale(opts, areas, i, true); });
  return areas;
}

/**
 * Which leg of the route a new point on the route belongs to: the leg k is between route area k-1 and route area k, and
 * the best one adds the least walking. The start stays first and the exit last, so a point is only ever between two.
 */
export function insertionLeg(areas: MissionArea[], p: Pt): { k: number; onLeg: boolean } {
  const route = routeIndexes(areas);
  let best = 1, cost = Infinity, onLeg = false;
  for (let k = 1; k < route.length; k++) {
    const a = areas[route[k - 1]].center, b = areas[route[k]].center;
    const extra = dist(a, p) + dist(p, b) - dist(a, b);
    if (extra < cost) { cost = extra; best = k; }
  }
  // a click right on a leg (within a street's width) goes in that leg whatever the cost
  for (let k = 1; k < route.length; k++) {
    const a = areas[route[k - 1]].center, b = areas[route[k]].center;
    const ab: Pt = [b[0] - a[0], b[1] - a[1]], l2 = ab[0] ** 2 + ab[1] ** 2 || 1;
    const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2));
    if (dist(p, [a[0] + ab[0] * u, a[1] + ab[1] * u]) < (14 / 0.01905)) { best = k; onLeg = true; break; }
  }
  return { k: best, onLeg };
}

/** After areas are inserted (delta +1) or removed (-1) at an index, the names that carry an area number follow it: a4_wave_1 becomes a5_wave_1. */
export function shiftAreaRefs(areas: MissionArea[], from: number, delta: number): void {
  const re = /^a(\d+)(_.*)$/;
  const fix = (s: string | undefined): string | undefined => {
    const m = s ? re.exec(s) : null;
    if (!m || Number(m[1]) - 1 < from) return s;
    return 'a' + (Number(m[1]) + delta) + m[2];
  };
  for (const a of areas) {
    const g = a.goal;
    if (!g) continue;
    for (const o of g.objectives ?? []) if (o.target) o.target = fix(o.target);
    for (const e of g.events ?? []) if (e.target) e.target = fix(e.target);
    for (const t of g.targets ?? []) t.name = fix(t.name)!;
  }
}

interface TerritoryLike { seeds: number[]; scales: number[]; overrides: Record<string, EdgeKind>; polys?: Record<number, Pt[]> }

/** Territory settings are kept by area index: an area inserted or removed shifts the ones after it. */
export function shiftTerritorySettings<T extends TerritoryLike>(st: T, at: number, delta: 1 | -1): T {
  const seeds = [...st.seeds], scales = [...st.scales];
  if (delta === 1) { seeds.splice(at, 0, Math.max(0, ...st.seeds) + 1); scales.splice(at, 0, 0.8); }
  else { seeds.splice(at, 1); scales.splice(at, 1); }
  const move = (i: number) => (delta === 1 ? (i >= at ? i + 1 : i) : i === at ? -1 : i > at ? i - 1 : i);
  const overrides: Record<string, EdgeKind> = {};
  for (const [key, v] of Object.entries(st.overrides)) {
    const [i, j] = key.split(':').map(Number);
    const n = move(i);
    if (n >= 0) overrides[n + ':' + j] = v;
  }
  const polys: Record<number, Pt[]> = {};
  for (const [key, v] of Object.entries(st.polys ?? {})) { const n = move(Number(key)); if (n >= 0) polys[n] = v; }
  return { ...st, seeds, scales, overrides, polys };
}

/**
 * Pushes areas whose plots overlap apart (the later one, if it was not placed by hand), a little at a time, so a recipe does not
 * start with a layout problem. Nothing moves when nothing overlaps.
 */
export function separateAreas(opts: MissionOptions, areas: MissionArea[], rounds = 12): void {
  const [hx, hy] = boundsHalf(opts), snap = (v: number) => Math.round(v / 64) * 64;
  for (let round = 0; round < rounds; round++) {
    let polys: Pt[][];
    try { polys = planMission(opts, areas, missionTerritorySettings(areas)).territories.territories.map((t) => t.poly); } catch { return; }
    let moved = false;
    for (let i = 0; i < areas.length; i++) for (let j = i + 1; j < areas.length; j++) {
      if (!polygonsOverlap(polys[i], polys[j])) continue;
      const mover = !areas[j].locked ? j : !areas[i].locked ? i : -1;
      if (mover < 0) continue;
      const other = mover === j ? i : j, dx = areas[mover].center[0] - areas[other].center[0], dy = areas[mover].center[1] - areas[other].center[1], l = Math.hypot(dx, dy) || 1;
      areas[mover].center = [Math.max(-(hx - 300), Math.min(hx - 300, snap(areas[mover].center[0] + (dx / l) * 512))), Math.max(-(hy - 300), Math.min(hy - 300, snap(areas[mover].center[1] + (dy / l) * 512)))];
      moved = true;
    }
    if (!moved) return;
  }
}

/** The last hold on the route (the finale a side area can weaken), or -1. */
export const lastHold = (areas: MissionArea[]): number => routeIndexes(areas).filter((i) => areas[i].role === 'defend').pop() ?? -1;

const WEAKEN_ID = 'ev_weaken';
/** Whether finishing side area i switches off one of the last hold's waves. */
export const weakensFinale = (areas: MissionArea[], i: number): boolean => !!areas[i]?.goal?.events?.some((e) => e.id === WEAKEN_ID);

/**
 * Makes finishing side area i weaken the finale: when it is done, the last lane of the last hold's waves is switched off, so
 * the defence faces fewer waves. A side area with no goals gets a clear-the-guards goal, so there is something to finish.
 * `lanes` is how many lanes the hold has (2 unless the plan says otherwise). Returns why not, or null.
 */
export function setWeakensFinale(opts: MissionOptions, areas: MissionArea[], i: number, on: boolean, lanes = 2): string | null {
  const a = areas[i];
  if (!a || a.role !== 'optional') return 'Only a side area can weaken the finale';
  const g = (a.goal ??= {});
  g.events = (g.events ?? []).filter((e) => e.id !== WEAKEN_ID);
  if (!on) { if (!g.events.length) delete g.events; return null; }
  const d = lastHold(areas);
  if (d < 0) { if (!g.events.length) delete g.events; return 'There is no hold to weaken: add one first'; }
  if (lanes < 2) return 'The last hold has only one lane of waves';
  g.events.push({ id: WEAKEN_ID, when: 'finish', delay: 0, kind: 'disable', target: areaId(d) + '_wave_' + lanes });
  if (!areaObjectives(a).length) addGoal(opts, areas, i, 'clear');
  g.reward = { ...(g.reward ?? {}), message: g.reward?.message || 'Done. The last defence will face fewer waves.' };
  return null;
}

const syncCounts = (opts: MissionOptions, areas: MissionArea[]) => {
  opts.areas = routeIndexes(areas).length;
  opts.side = areas.filter((a) => a.role === 'optional').length;
};

/** Why a point of this template can't be added now, or null. */
export function cannotAdd(areas: MissionArea[], templateId: string): string | null {
  const tpl = POINT_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) return 'Unknown point type';
  if (tpl.role === 'optional') return areas.filter((a) => a.role === 'optional').length >= MAX_SIDE ? 'A route has at most ' + MAX_SIDE + ' side areas' : null;
  return routeIndexes(areas).length >= MAX_AREAS ? 'A route has at most ' + MAX_AREAS + ' points' : null;
}

/**
 * Places a point from a template at `p` and returns its index in `areas` (-1 if it can't be added). A route point goes into
 * the leg it is closest to; a side area goes at the end. The point is marked as placed by hand, so a reroll keeps it, and
 * the area numbers in names after it are moved up one.
 */
export function addPoint(opts: MissionOptions, areas: MissionArea[], p: Pt, templateId: string): number {
  if (cannotAdd(areas, templateId)) return -1;
  const tpl = POINT_TEMPLATES.find((t) => t.id === templateId)!;
  const [hx, hy] = boundsHalf(opts);
  const center: Pt = [Math.max(-(hx - 300), Math.min(hx - 300, Math.round(p[0] / 64) * 64)), Math.max(-(hy - 300), Math.min(hy - 300, Math.round(p[1] / 64) * 64))];
  const route = routeIndexes(areas);
  const index = tpl.role === 'optional' ? areas.length : route[insertionLeg(areas, center).k];
  shiftAreaRefs(areas, index, 1);
  areas.splice(index, 0, { role: tpl.role, center, locked: true });
  insertNeeds(areas, index);
  if (opts.extraLinks) { opts.extraLinks = shiftExtraRoads(opts.extraLinks, index, 1); if (!opts.extraLinks) delete opts.extraLinks; }
  applyTemplate(opts, areas, index, templateId);
  syncCounts(opts, areas);
  return index;
}

/** Takes a point away (never the start or the exit, and a route keeps its minimum). Returns why not, or null when done. */
export function removePoint(opts: MissionOptions, areas: MissionArea[], i: number): string | null {
  const a = areas[i];
  if (!a) return 'Nothing there';
  if (a.role === 'start' || a.role === 'extract') return 'The start and the exit stay';
  if (a.role !== 'optional' && routeIndexes(areas).length <= MIN_AREAS) return 'A route needs at least ' + MIN_AREAS + ' points';
  removeNeeds(areas, i);
  if (opts.extraLinks) { opts.extraLinks = shiftExtraRoads(opts.extraLinks, i, -1); if (!opts.extraLinks) delete opts.extraLinks; }
  areas.splice(i, 1);
  shiftAreaRefs(areas, i + 1, -1);
  syncCounts(opts, areas);
  return null;
}
