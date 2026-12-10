import { decompose, hasBranches } from './missionGraph.ts';
import { areaNames, areaObjectives, areaSettings, routeIndexes, walkSeconds, type AreaRole, type MissionArea, type MissionOptions } from './missionLayout.ts';

/**
 * How long a mission takes, estimated from its plan. Walking uses the squad's speed over the straight legs (see
 * `walkSeconds`). A goal takes the time it is set to: a hold or survive is exact and a capture takes its capture time;
 * clearing guards and destroying a target are guesses (GUARD_SECONDS a guard, DESTROY_SECONDS), since how long a fight
 * lasts depends on the player. Briefings, messages and the scenes' camera time are not counted.
 */
export const GUARD_SECONDS = 5;
export const DESTROY_SECONDS = 10;

export interface TimeSegment {
  kind: 'walk' | 'goal';
  seconds: number;
  /** What it is: "walk to Capture", "hold Defence". */
  label: string;
  /** The area the segment ends at or happens in. */
  area: number;
  role: AreaRole;
  /** True when the time is a guess rather than a number set in the plan. */
  guess?: boolean;
}

export interface MissionTime {
  segments: TimeSegment[]; total: number; walk: number; goals: number;
  /** A route with choices: `total` is the longest way through, this the shortest. Absent on a straight route. */
  fastest?: number;
}

/** What is done in area i: its goals, one segment each. */
function goalSegments(opts: MissionOptions, areas: MissionArea[], i: number, names: string[]): TimeSegment[] {
  const a = areas[i], out: TimeSegment[] = [];
  if (a.role === 'start') return out;
  const as = areaSettings(opts, a);
  for (const o of areaObjectives(a)) {
    switch (o.kind) {
      case 'capture': out.push({ kind: 'goal', seconds: as.captureTime, label: 'capture ' + names[i], area: i, role: a.role }); break;
      case 'clear': if (as.guards) out.push({ kind: 'goal', seconds: as.guards * GUARD_SECONDS, label: 'clear ' + names[i], area: i, role: a.role, guess: true }); break;
      case 'survive': out.push({ kind: 'goal', seconds: o.seconds ?? as.seconds, label: 'hold ' + names[i], area: i, role: a.role }); break;
      case 'destroy': out.push({ kind: 'goal', seconds: DESTROY_SECONDS, label: 'destroy at ' + names[i], area: i, role: a.role, guess: true }); break;
      default: break;
    }
  }
  return out;
}

const walkSeg = (areas: MissionArea[], from: number, to: number, names: string[]): TimeSegment => {
  const p = areas[from].center, a = areas[to];
  return { kind: 'walk', seconds: walkSeconds(Math.hypot(a.center[0] - p[0], a.center[1] - p[1])), label: 'walk to ' + names[to], area: to, role: a.role };
};
const sum = (segs: TimeSegment[]) => segs.reduce((n, x) => n + x.seconds, 0);

/**
 * The estimate for a route: a walk to each area on the route, and what is done there. A route with choices counts the longest
 * way through as the total (and gives the shortest as `fastest`): where the player picks one of several ways the longest one
 * counts, where all of them have to be done they are walked one after the other in the order they are numbered.
 */
export function estimateMission(opts: MissionOptions, areas: MissionArea[]): MissionTime {
  const names = areaNames(areas), route = routeIndexes(areas);
  const finish = (segments: TimeSegment[], fastest?: number): MissionTime => {
    const walk = segments.filter((s) => s.kind === 'walk').reduce((n, s) => n + s.seconds, 0);
    const goals = segments.filter((s) => s.kind === 'goal').reduce((n, s) => n + s.seconds, 0);
    return { segments, total: walk + goals, walk, goals, ...(fastest !== undefined ? { fastest: Math.round(fastest) } : {}) };
  };
  if (!hasBranches(areas)) {
    const segments: TimeSegment[] = [];
    route.forEach((i, r) => {
      if (r > 0) segments.push(walkSeg(areas, route[r - 1], i, names));
      segments.push(...goalSegments(opts, areas, i, names));
    });
    return finish(segments);
  }
  const dec = decompose(areas, names);
  /** The segments of one way through the route, taking the longest or the shortest choice at every fork. */
  const walkThrough = (pick: 'longest' | 'fastest'): TimeSegment[] => {
    const out: TimeSegment[] = [];
    let cursor = route[0];
    const visit = (i: number, into: TimeSegment[]) => { into.push(walkSeg(areas, cursor, i, names), ...goalSegments(opts, areas, i, names)); cursor = i; };
    for (const seg of dec.segments) {
      if (seg.kind === 'one') { if (seg.area !== route[0]) visit(seg.area, out); continue; }
      if (seg.rule === 'all' && seg.need >= seg.branches.length) { for (const b of seg.branches) for (const i of b) visit(i, out); continue; }
      if (seg.rule === 'all') {
        // at least N of them: the N most work (longest) or the N least (fastest), walked one after the other in numbered order
        const from0 = cursor;
        const cost = seg.branches.map((b) => { cursor = from0; const segs: TimeSegment[] = []; for (const i of b) visit(i, segs); return sum(segs); });
        const order = seg.branches.map((_, n) => n).sort((x, y) => (pick === 'longest' ? cost[y] - cost[x] : cost[x] - cost[y])).slice(0, seg.need).sort((x, y) => x - y);
        cursor = from0;
        for (const n of order) for (const i of seg.branches[n]) visit(i, out);
        continue;
      }
      // a choice: work out each way from the same place, keep the longest or the shortest
      const from = cursor;
      let best: { segs: TimeSegment[]; end: number } | null = null;
      for (const b of seg.branches) {
        cursor = from;
        const segs: TimeSegment[] = [];
        for (const i of b) visit(i, segs);
        if (!best || (pick === 'longest' ? sum(segs) > sum(best.segs) : sum(segs) < sum(best.segs))) best = { segs, end: cursor };
      }
      out.push(...best!.segs); cursor = best!.end;
    }
    return out;
  };
  const longest = walkThrough('longest');
  return finish(longest, sum(walkThrough('fastest')));
}

/** The seconds the goals of area i take (walking not counted): how much there is to do there. */
export const areaGoalSeconds = (opts: MissionOptions, areas: MissionArea[], i: number): number => goalSegments(opts, areas, i, areaNames(areas)).reduce((n, x) => n + x.seconds, 0);

/** The hold goals on the route: the ones whose time is set exactly and can be stretched. */
export function holdGoals(opts: MissionOptions, areas: MissionArea[]): { area: number; seconds: number; set(seconds: number): void }[] {
  const out: { area: number; seconds: number; set(seconds: number): void }[] = [];
  for (const i of routeIndexes(areas)) {
    const a = areas[i];
    if (a.role === 'start') continue;
    for (const o of areaObjectives(a)) {
      if (o.kind !== 'survive') continue;
      out.push({
        area: i, seconds: o.seconds ?? areaSettings(opts, a).seconds,
        // a goal with its own time keeps it there; the role's default hold takes the area's hold time
        set: (s) => { if (o.seconds !== undefined) o.seconds = s; else (a.goal ??= {}).seconds = s; },
      });
    }
  }
  return out;
}

export const MIN_HOLD = 30, MAX_HOLD = 1800;

/**
 * Stretches or shortens the hold goals so the estimate comes to `targetSeconds`, sharing the difference between them.
 * Returns how many seconds are still missing (positive) or over (negative) when the holds hit their limits or there
 * are none.
 */
export function fitHolds(opts: MissionOptions, areas: MissionArea[], targetSeconds: number): number {
  const holds = holdGoals(opts, areas);
  const gap = targetSeconds - estimateMission(opts, areas).total;
  if (!holds.length || Math.abs(gap) < 1) return Math.round(gap);
  let left = gap;
  for (let pass = 0; pass < 3 && Math.abs(left) >= 1; pass++) {
    const room = holds.filter((h) => (left > 0 ? h.seconds < MAX_HOLD : h.seconds > MIN_HOLD));
    if (!room.length) break;
    const share = left / room.length;
    for (const h of room) {
      const next = Math.max(MIN_HOLD, Math.min(MAX_HOLD, Math.round(h.seconds + share)));
      left -= next - h.seconds;
      h.set(next);
      h.seconds = next;
    }
  }
  return Math.round(left);
}
