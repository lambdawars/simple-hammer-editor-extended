/**
 * Objectives first: a mission written as a list of what it asks (take this flag, clear that compound, hold the bridge) becomes
 * the places of a plan. Objectives next to each other that share a group number can be done in any order (all of them, any one
 * or a number of them); the rest are done in the order written. Side jobs are optional and hang off the route.
 */
import { MAX_AREAS, type MissionArea, type MissionOptions } from './missionLayout.ts';
import { MAX_SIDE, areasFromRecipe, type Recipe } from './missionPoints.ts';
import { setAreaName } from './missionPlaces.ts';

export type ObjectiveKind = 'capture' | 'clear' | 'destroy' | 'hold' | 'rescue' | 'reach' | 'side';

/** What each kind of objective is: the words, and the point type it is built from. */
export const OBJECTIVE_KINDS: Record<ObjectiveKind, { label: string; icon: string; template: string; hint: string }> = {
  capture: { label: 'Take a flag', icon: '⚑', template: 'capture', hint: 'A guarded flag to capture' },
  clear: { label: 'Clear a compound', icon: '🏚', template: 'compound', hint: 'A walled compound full of guards' },
  destroy: { label: 'Destroy a target', icon: '💥', template: 'destroy', hint: 'Guards, and something to take out' },
  hold: { label: 'Hold a position', icon: '🛡', template: 'hold', hint: 'Survive enemy waves for a while' },
  rescue: { label: 'Rescue prisoners', icon: '🧑', template: 'rescue', hint: 'Clear the guards and keep the prisoner alive' },
  reach: { label: 'Reach a place', icon: '📍', template: 'checkpoint', hint: 'Just get the squad there' },
  side: { label: 'Optional side job', icon: '◇', template: 'side', hint: 'Off the route: a bonus the player may skip' },
};

/** How many of a group have to be done: all of them, any one, or a number. */
export type GroupRule = 'all' | 'any' | number;

export interface MissionObjective {
  kind: ObjectiveKind;
  /** The place's name (missing: its role's). */
  title?: string;
  /** What the briefing says when it starts (missing: the generated line). */
  text?: string;
  /** Objectives next to each other with the same group number (1, 2, ...) can be done in any order. */
  group?: number;
}
export interface ObjectiveList { items: MissionObjective[]; rules?: Record<number, GroupRule> }

export interface ObjectivePlan {
  recipe: Recipe;
  /** Things that did not fit and what was done about them, in words. */
  problems: string[];
  /** The area index each objective becomes (-1: left out). */
  areaOf: number[];
}

/** Works out the recipe a list of objectives makes: the points, the links of any-order groups and the side jobs. */
export function planObjectives(list: ObjectiveList): ObjectivePlan {
  const problems: string[] = [], items = list.items;
  const route: number[] = [], side: number[] = [];
  items.forEach((o, i) => (o.kind === 'side' ? side : route).push(i));
  if (!route.length) problems.push('Add at least one objective on the way, not only side jobs.');
  const maxRoute = MAX_AREAS - 2;
  if (route.length > maxRoute) { problems.push('A route holds at most ' + maxRoute + ' objectives: the last ' + (route.length - maxRoute) + ' are left out.'); route.length = maxRoute; }
  if (side.length > MAX_SIDE) { problems.push('At most ' + MAX_SIDE + ' side jobs: the last ' + (side.length - MAX_SIDE) + ' are left out.'); side.length = MAX_SIDE; }
  const areaOf = items.map(() => -1);
  route.forEach((i, r) => (areaOf[i] = r + 1));
  side.forEach((i, s) => (areaOf[i] = route.length + 2 + s));

  // groups: runs of route objectives with one number, each followed by the objective that waits for all of them
  const links: NonNullable<Recipe['links']> = [];
  const groups = [...new Set(route.map((i) => items[i].group).filter((g): g is number => !!g))]
    .map((g) => ({ g, pos: route.map((i, r) => (items[i].group === g ? r : -1)).filter((r) => r >= 0) }))
    .sort((a, b) => a.pos[0] - b.pos[0]);
  let lastEnd = -2;
  for (const { g, pos } of groups) {
    if (pos.length < 2) { problems.push('Group ' + g + ' needs two or more objectives.'); continue; }
    if (!pos.every((p, k) => k === 0 || p === pos[k - 1] + 1)) { problems.push('The objectives of group ' + g + ' have to be next to each other.'); continue; }
    const a0 = pos[0] + 1, a1 = pos[pos.length - 1] + 1;
    if (a0 <= lastEnd + 1) { problems.push('Group ' + g + ' follows another group directly: put one ordinary objective between them. It is done in order instead.'); continue; }
    for (let a = a0 + 1; a <= a1; a++) links.push({ at: a, needs: [a0 - 1] });
    const rule = list.rules?.[g] ?? 'all', members = pos.length;
    const need = rule === 'any' ? 1 : rule === 'all' ? members : Math.max(1, Math.min(members, Math.round(rule)));
    links.push({ at: a1 + 1, needs: Array.from({ length: members }, (_, k) => a0 + k), ...(need === 1 ? { join: 'any' as const } : need < members ? { count: need } : {}) });
    lastEnd = a1;
  }
  const notes: Record<number, string> = {};
  route.forEach((i) => { const t = items[i].text?.trim(); if (t) notes[areaOf[i]] = t; });
  const recipe: Recipe = {
    id: 'objectives', label: 'Your objectives', icon: '📝', hint: 'Made from the list of objectives', type: 'assault',
    points: route.map((i) => OBJECTIVE_KINDS[items[i].kind].template), side: side.length,
    ...(links.length ? { links } : {}), ...(Object.keys(notes).length ? { notes } : {}), ...(side.length ? { sideGoals: ['clear' as const] } : {}),
  };
  return { recipe, problems, areaOf };
}

/** The areas a list of objectives makes, named as written, with the problems found. */
export function areasFromObjectives(opts: MissionOptions, list: ObjectiveList): { areas: MissionArea[]; problems: string[] } {
  const { recipe, problems, areaOf } = planObjectives(list);
  const areas = areasFromRecipe(opts, recipe);
  list.items.forEach((o, i) => {
    const a = areas[areaOf[i]];
    if (!a) return;
    if (o.title?.trim()) setAreaName(a, o.title);
    if (o.kind === 'side' && o.text?.trim()) (a.goal ??= {}).briefing = o.text.trim();
  });
  return { areas, problems };
}

/** A starting list with a little of everything, so the screen is not empty. */
export const starterObjectives = (): ObjectiveList => ({
  items: [{ kind: 'capture', title: '' }, { kind: 'clear', title: '' }, { kind: 'hold', title: '' }],
});
