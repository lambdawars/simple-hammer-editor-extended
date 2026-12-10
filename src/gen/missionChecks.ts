import { areaNames, areaObjectives, boundsHalf, mapHeight, mapWidth, routeIndexes, type MissionArea, type MissionOptions } from './missionLayout.ts';
import { areaGoalSeconds, estimateMission } from './missionTime.ts';
import { CELL_METRES } from './missionBounds.ts';
import { decompose, hasBranches } from './missionGraph.ts';

type Pt = [number, number];

export interface LayoutIssue {
  /** A problem makes the mission wrong or ugly; a tip is only advice. */
  level: 'problem' | 'tip';
  text: string;
  /** The point it is about. */
  area?: number;
  /** A fix the panel can offer. */
  fix?: 'fit';
}

/** Whether two convex polygons overlap (separating axis test). */
export function polygonsOverlap(a: Pt[], b: Pt[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const nx = -(q[1] - p[1]), ny = q[0] - p[0];
      const range = (pts: Pt[]) => { let lo = Infinity, hi = -Infinity; for (const [x, y] of pts) { const d = x * nx + y * ny; lo = Math.min(lo, d); hi = Math.max(hi, d); } return [lo, hi]; };
      const [a0, a1] = range(a), [b0, b1] = range(b);
      if (a1 < b0 || b1 < a0) return false;
    }
  }
  return true;
}

/**
 * Plain-language things to look at in a layout, with what to do about them: points off the map, areas on top of each other
 * or sticking out, points with no goal, a route that doesn't cross the map or is too short. `polys` are the areas' shapes
 * when they are known.
 */
export function layoutChecks(opts: MissionOptions, areas: MissionArea[], polys: Pt[][] | null): LayoutIssue[] {
  const out: LayoutIssue[] = [];
  const names = areaNames(areas), route = routeIndexes(areas);
  const [hx, hy] = boundsHalf(opts);
  const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  areas.forEach((a, i) => {
    if (Math.abs(a.center[0]) > hx || Math.abs(a.center[1]) > hy) out.push({ level: 'problem', text: names[i] + ' is outside the map.', area: i, fix: 'fit' });
    else if (polys?.[i]?.some(([x, y]) => Math.abs(x) > hx || Math.abs(y) > hy)) out.push({ level: 'problem', text: names[i] + ' sticks out past the edge of the map: move it in or make the map bigger.', area: i, fix: 'fit' });
  });
  if (polys) {
    for (let i = 0; i < polys.length; i++) for (let j = i + 1; j < polys.length; j++) {
      if (polys[i] && polys[j] && polygonsOverlap(polys[i], polys[j])) out.push({ level: 'problem', text: names[i] + ' and ' + names[j] + ' overlap: drag one of them away.', area: j });
    }
  }
  areas.forEach((a, i) => {
    if (a.role !== 'start' && a.role !== 'optional' && areaObjectives(a).length === 0) out.push({ level: 'problem', text: names[i] + ' has no goals, so nothing happens there. Add one.', area: i });
  });
  // forks and merges: what does not fit, and what is done one after the other
  if (hasBranches(areas)) {
    const dec = decompose(areas, names);
    for (const p of dec.problems) out.push({ level: 'problem', text: p.text, area: p.area });
    // a choice where one way is far easier than the other: nobody will take the hard one
    for (const s of dec.segments) if (s.kind === 'parallel' && s.rule === 'any') {
      const cost = s.branches.map((b) => b.reduce((n, a) => n + areaGoalSeconds(opts, areas, a), 0));
      const hi = Math.max(...cost), lo = Math.min(...cost);
      if (hi >= 60 && lo <= hi * 0.3) out.push({ level: 'tip', text: names[s.branches[cost.indexOf(lo)][0]] + ' is far easier than ' + names[s.branches[cost.indexOf(hi)][0]] + ': most players will always take it. Give the ways similar goals, or a reward for the harder one.', area: s.branches[cost.indexOf(lo)][0] });
    }
    for (const s of dec.segments) if (s.kind === 'parallel' && s.rule === 'all' && s.need < s.branches.length) {
      const cost = s.branches.map((b) => b.reduce((n, a) => n + areaGoalSeconds(opts, areas, a), 0));
      if (Math.max(...cost) >= 60 && Math.min(...cost) <= Math.max(...cost) * 0.3) out.push({ level: 'tip', text: 'Any ' + s.need + ' of ' + s.branches.length + ' will do, and ' + names[s.branches[cost.indexOf(Math.min(...cost))][0]] + ' is much less work than ' + names[s.branches[cost.indexOf(Math.max(...cost))][0]] + ': players will skip the hard one.', area: s.branches[cost.indexOf(Math.min(...cost))][0] });
    }
    for (const s of dec.segments) if (s.kind === 'parallel' && s.rule === 'all') {
      const odd = s.branches.flat().filter((a) => areas[a].role === 'defend' || s.branches.some((b) => b.length > 1 && b.includes(a)));
      if (odd.length) out.push({ level: 'tip', text: names[odd[0]] + ' is a hold or a chain inside a "do all of them" part: it can\'t run at the same time as the others, so it is done after them.', area: odd[0] });
    }
  }
  for (let r = 1; r < route.length; r++) {
    if (hasBranches(areas)) break;   // the legs of a route with forks are not between neighbours in the list
    const a = areas[route[r - 1]], b = areas[route[r]], m = dist(a.center, b.center) * 0.01905;
    if (m < 22) out.push({ level: 'tip', text: names[route[r - 1]] + ' and ' + names[route[r]] + ' are only ' + Math.round(m) + ' m apart: they will feel like one place.', area: route[r] });
  }
  if (route.length >= 2) {
    const span = dist(areas[route[0]].center, areas[route[route.length - 1]].center), diag = Math.hypot(hx * 2, hy * 2);
    if (span < diag * 0.35) out.push({ level: 'tip', text: 'The start and the exit are close together (' + Math.round(span * 0.01905) + ' m). Moving them apart makes the route a journey.' });
  }
  const est = estimateMission(opts, areas);
  if (est.total < 150) out.push({ level: 'tip', text: 'The mission takes about ' + Math.round(est.total / 60 * 10) / 10 + ' minutes. Add a Hold goal, or use Fit holds, to make it longer.' });
  const across = Math.min(mapWidth(opts), mapHeight(opts)) * CELL_METRES;
  if (across < 90) out.push({ level: 'tip', text: 'The map is only ' + Math.round(across) + ' m across at its narrowest: tight for a mission.' });
  return out;
}
