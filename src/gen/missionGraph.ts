/**
 * A route that is not a single chain. Every route area (not the side areas) waits for the areas in its `needs` list; with no
 * list it waits for the one before it on the route, which is the old straight chain, so nothing changes until a list is set.
 * A fork is where several areas wait for the same area; a merge is an area that waits for all the ends of a fork:
 *
 *   start ─┬─ A ──┬─ join       `join: 'any'`: the player picks a way (the first of A or B entered), the others are skipped
 *          └─ B ──┘              `join: 'all'`: A and B (in any order) before the join opens
 *
 * Branches may be chains (A1 then A2). Anything else (a branch that leads nowhere, a merge that does not take every branch)
 * is reported as a problem and treated as the straight chain, so a mission can always be built.
 */
export interface GraphArea { role: string; needs?: number[]; join?: 'all' | 'any'; count?: number }

/** How many of a merge's ways have to be done: 1 for 'any', `count` when it is between, else all of them. */
export const joinNeed = (a: { join?: 'all' | 'any'; count?: number }, ways: number): number =>
  ways <= 1 ? Math.max(1, ways) : a.join === 'any' ? 1 : a.count !== undefined ? Math.max(1, Math.min(ways, Math.round(a.count))) : ways;

export const routeOf = (areas: GraphArea[]): number[] => areas.map((a, i) => (a.role === 'optional' ? -1 : i)).filter((i) => i >= 0);

/** The route areas that area i waits for: its own list (earlier route areas only), else the one before it. */
export function needsOf(areas: GraphArea[], i: number): number[] {
  const route = routeOf(areas), pos = route.indexOf(i);
  if (pos <= 0) return [];
  const own = areas[i].needs?.filter((n) => n >= 0 && n < i && areas[n] && areas[n].role !== 'optional');
  return own && own.length ? [...new Set(own)].sort((a, b) => a - b) : [route[pos - 1]];
}

/** True when some area waits for something other than the area before it. */
export const hasBranches = (areas: GraphArea[]): boolean => routeOf(areas).some((i) => {
  const n = needsOf(areas, i), route = routeOf(areas), pos = route.indexOf(i);
  return pos > 0 && (n.length !== 1 || n[0] !== route[pos - 1]);
});

/** Every link of the route as [from, to]: the lines drawn between the areas. */
export function routeEdges(areas: GraphArea[]): [number, number][] {
  return routeOf(areas).flatMap((i) => needsOf(areas, i).map((n) => [n, i] as [number, number]));
}

export type Segment =
  | { kind: 'one'; area: number }
  /** `need` of the branches have to be done: 1 is a choice ('any'), all of them is 'all', in between is "at least N of them". */
  | { kind: 'parallel'; from: number; branches: number[][]; rule: 'any' | 'all'; need: number; join: number };

export interface Decomposition { segments: Segment[]; problems: { text: string; area?: number }[] }

/**
 * Cuts the route into a sequence of single areas and parallel parts. A parallel segment is followed by its join, which is a
 * single area. Areas it cannot place are put in the straight chain and listed in `problems`.
 */
export function decompose(areas: GraphArea[], names: string[] = []): Decomposition {
  const route = routeOf(areas), segments: Segment[] = [], problems: Decomposition['problems'] = [];
  const nm = (i: number) => names[i] ?? 'Area ' + (i + 1);
  if (!route.length) return { segments, problems };
  segments.push({ kind: 'one', area: route[0] });
  let anchor = route[0];
  let open: number[][] = [];
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, n) => v === b[n]);
  for (const q of route.slice(1)) {
    const n = needsOf(areas, q);
    const tails = open.map((b) => b[b.length - 1]);
    if (!open.length && same(n, [anchor])) {
      // the next area after the last single one: but if the one after also waits for the anchor, this is a fork head
      const sibling = route.some((r) => r > q && same(needsOf(areas, r), [anchor]) && !same(needsOf(areas, r), [q]));
      if (sibling) { open = [[q]]; continue; }
      segments.push({ kind: 'one', area: q }); anchor = q; continue;
    }
    if (open.length && same(n, [anchor])) { open.push([q]); continue; }
    if (open.length && n.length === 1 && tails.includes(n[0])) { open[tails.indexOf(n[0])].push(q); continue; }
    if (open.length && n.length >= 2 && same([...n].sort((a, b) => a - b), [...tails].sort((a, b) => a - b))) {
      const need = joinNeed(areas[q], open.length);
      segments.push({ kind: 'parallel', from: anchor, branches: open, rule: need === 1 ? 'any' : 'all', need, join: q });
      segments.push({ kind: 'one', area: q }); anchor = q; open = [];
      continue;
    }
    // does not fit: say so and carry on as the straight chain
    problems.push({ text: nm(q) + ' waits for ' + n.map(nm).join(' and ') + ', which does not fit a fork and a merge. It is placed after the previous area instead.', area: q });
    if (open.length) { problems.push({ text: 'A way out of ' + nm(anchor) + ' (' + open.map((b) => nm(b[b.length - 1])).join(', ') + ') never merges back.', area: open[0][0] }); for (const b of open) for (const a of b) segments.push({ kind: 'one', area: a }); open = []; }
    segments.push({ kind: 'one', area: q }); anchor = q;
  }
  if (open.length) {
    problems.push({ text: open.map((b) => nm(b[b.length - 1])).join(' and ') + ' lead' + (open.length === 1 ? 's' : '') + ' nowhere: a way out has to join again before the exit.', area: open[0][0] });
    for (const b of open) for (const a of b) segments.push({ kind: 'one', area: a });
  }
  return { segments, problems };
}

/** The badge of each area inside a parallel part ("A", "B", ...), for the plan. */
export function branchLetters(areas: GraphArea[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const s of decompose(areas).segments) if (s.kind === 'parallel') s.branches.forEach((b, n) => b.forEach((a) => out.set(a, String.fromCharCode(65 + n))));
  return out;
}

/** A line of words for the structure, for the plan's status: "Start, then A or B, then Exit". */
export function describeStructure(areas: GraphArea[], names: string[]): string {
  const { segments } = decompose(areas, names);
  return segments.map((s) => (s.kind === 'one' ? names[s.area] : '(' + s.branches.map((b) => b.map((a) => names[a]).join(' → ')).join(s.rule === 'any' ? ' or ' : ' and ') + (s.rule === 'all' && s.need < s.branches.length ? ', any ' + s.need : '') + ')')).join(', then ');
}

/** After an area was inserted at `at` (call after the splice): lists that pointed at it or beyond move up one. */
export function insertNeeds(areas: GraphArea[], at: number): void {
  areas.forEach((a, i) => { if (i !== at && a.needs) a.needs = a.needs.map((n) => (n >= at ? n + 1 : n)); });
}

/**
 * Before area `at` is removed (call before the splice): whoever waited for it waits for what it waited for, and lists that point
 * beyond it move down one. The area's own list goes with it.
 */
export function removeNeeds(areas: GraphArea[], at: number): void {
  const parents = needsOf(areas, at);
  areas.forEach((a, i) => {
    if (i === at || !a.needs) return;
    const next = a.needs.flatMap((n) => (n === at ? parents : [n])).filter((n) => n !== at).map((n) => (n > at ? n - 1 : n));
    a.needs = [...new Set(next)].sort((x, y) => x - y);
    if (!a.needs.length) delete a.needs;
  });
}

/** Drops every list and join rule: back to the straight chain. */
export function clearGraph(areas: GraphArea[]): void { for (const a of areas) { delete a.needs; delete a.join; delete a.count; } }

/** The label of every route area on the plan: its step number, with a letter for the ways of a fork ("1", "2A", "2B", "3"). */
export function stepLabels(areas: GraphArea[]): Map<number, string> {
  const out = new Map<number, string>(), route = routeOf(areas);
  if (!hasBranches(areas)) { route.forEach((i, n) => out.set(i, String(n + 1))); return out; }
  let step = 0;
  for (const s of decompose(areas).segments) {
    if (s.kind === 'one') { if (!out.has(s.area)) { step++; out.set(s.area, String(step)); } continue; }
    let end = step;
    s.branches.forEach((b, n) => b.forEach((a, m) => { out.set(a, step + 1 + m + String.fromCharCode(65 + n)); end = Math.max(end, step + 1 + m); }));
    step = end;
  }
  return out;
}

/**
 * Spreads the ways of every fork out between the area they leave and the one they join, side by side across the line between
 * them (a chain's areas one after the other along its way), so a fork reads as a fork instead of a row. Areas placed by hand
 * (`locked`) stay where they are. `limit` is the half extent the centres must stay within.
 */
export function fanBranches(areas: (GraphArea & { center: [number, number]; locked?: boolean })[], limit: [number, number]): void {
  const snap = (v: number) => Math.round(v / 64) * 64;
  for (const seg of decompose(areas).segments) {
    if (seg.kind !== 'parallel') continue;
    const F = areas[seg.from].center, J = areas[seg.join].center;
    const dx = J[0] - F[0], dy = J[1] - F[1], L = Math.hypot(dx, dy) || 1, p: [number, number] = [-dy / L, dx / L];
    const n = seg.branches.length, sep = Math.max(2800, Math.min(5200, L * 0.45));
    seg.branches.forEach((b, bi) => {
      const off = (bi - (n - 1) / 2) * sep;
      b.forEach((a, m) => {
        if (areas[a].locked) return;
        const f = (m + 1) / (b.length + 1);
        areas[a].center = [Math.max(-limit[0], Math.min(limit[0], snap(F[0] + dx * f + p[0] * off))), Math.max(-limit[1], Math.min(limit[1], snap(F[1] + dy * f + p[1] * off)))];
      });
    });
  }
}

/** What a link tool did: the words for a toast when it did nothing. */
export type LinkResult = { ok: true } | { ok: false; why: string };

const asDefault = (areas: GraphArea[], i: number) => {
  const route = routeOf(areas), pos = route.indexOf(i), n = areas[i].needs;
  if (n && n.length === 1 && pos > 0 && n[0] === route[pos - 1]) { delete areas[i].needs; delete areas[i].join; delete areas[i].count; }
};

/**
 * A link dragged from one area to another: the later one (by number) opens after the earlier. An area that still follows the
 * one before it is moved to follow this one instead (that is how a fork is made); one that already has its own list gets this
 * one added (that is how a merge is made).
 */
export function linkNeeds(areas: GraphArea[], a: number, b: number): LinkResult {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  if (lo === hi) return { ok: false, why: 'Drag from one area to another' };
  if (areas[lo]?.role === 'optional' || areas[hi]?.role === 'optional') return { ok: false, why: 'A side area is off the route: join it with an extra road instead' };
  const now = needsOf(areas, hi);
  if (now.includes(lo)) return { ok: false, why: 'Those two are already linked' };
  const explicit = !!areas[hi].needs;
  areas[hi].needs = explicit ? [...now, lo].sort((x, y) => x - y) : [lo];
  asDefault(areas, hi);
  return { ok: true };
}

/** Takes a link away: the later area stops waiting for the earlier. It has to keep at least one thing to wait for. */
export function unlinkNeeds(areas: GraphArea[], a: number, b: number): LinkResult {
  const lo = Math.min(a, b), hi = Math.max(a, b), now = needsOf(areas, hi);
  if (!now.includes(lo)) return { ok: false, why: 'Those two are not linked' };
  if (now.length <= 1) return { ok: false, why: 'Every area has to follow something: drag a new link to it to move it' };
  areas[hi].needs = now.filter((n) => n !== lo);
  asDefault(areas, hi);
  return { ok: true };
}

/** Extra roads between two areas that do not change what opens after what: a flank, a loop, a way round. */
export type ExtraLinks = [number, number][];

/** Adds an extra road (kept as [lower, higher]); refuses a pair that is already joined by a link or a road. */
export function addExtraRoad(links: ExtraLinks, areas: GraphArea[], a: number, b: number): LinkResult {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  if (lo === hi || !areas[lo] || !areas[hi]) return { ok: false, why: 'Drag from one area to another' };
  if (links.some(([x, y]) => x === lo && y === hi)) return { ok: false, why: 'There is already a road between those two' };
  if (routeEdges(areas).some(([x, y]) => (x === lo && y === hi) || (x === hi && y === lo))) return { ok: false, why: 'Those two are already linked: the route runs between them' };
  links.push([lo, hi]);
  return { ok: true };
}

/** Extra roads after an area was inserted at `at` (delta 1) or removed (delta -1): the ones that touched a removed area go. */
export function shiftExtraRoads(links: ExtraLinks | undefined, at: number, delta: 1 | -1): ExtraLinks | undefined {
  if (!links) return undefined;
  const next = delta === 1
    ? links.map(([x, y]) => [x >= at ? x + 1 : x, y >= at ? y + 1 : y] as [number, number])
    : links.filter(([x, y]) => x !== at && y !== at).map(([x, y]) => [x > at ? x - 1 : x, y > at ? y - 1 : y] as [number, number]);
  return next.length ? next : undefined;
}
