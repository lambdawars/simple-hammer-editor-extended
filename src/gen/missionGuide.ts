/**
 * What to do next, and whether the mission works. Both read what is already in the plan, so there is nothing to learn first:
 * `nextStep` names the one most useful thing to do now (a problem to fix, then what is still undecided, then advice), and
 * `proveMission` plays the flowchart through by itself and checks the layout, the way Super Mario Maker makes you clear your
 * own course before you share it. (It proves the flow and the layout; it does not walk a unit across the built map.)
 */
import { areaNames, areaObjectives, routeIndexes, type MissionArea, type MissionOptions } from './missionLayout.ts';
import { layoutChecks } from './missionChecks.ts';
import { estimateMission } from './missionTime.ts';
import { decompose } from './missionGraph.ts';
import type { MissionGraph } from '../lw/mission.ts';
import { simNeeds, simStart, simTake, simWaiting } from '../lw/missionSim.ts';

type Pt = [number, number];

export type GuideAction = 'setting' | 'goals' | 'between' | 'length' | 'fix' | 'review' | 'continue';
export interface GuideStep { id: string; text: string; action: GuideAction; area?: number }

export interface ChecklistItem { id: string; label: string; done: boolean }

/** The things a first mission needs, and which are done, for a short progress line. */
export function checklist(opts: MissionOptions, areas: MissionArea[], polys: Pt[][] | null, fixedLayout = false): ChecklistItem[] {
  const route = routeIndexes(areas), issues = layoutChecks(opts, areas, polys);
  const goalsEverywhere = areas.every((a) => a.role === 'start' || a.role === 'optional' || areaObjectives(a).length > 0);
  const total = estimateMission(opts, areas).total;
  return [
    { id: 'setting', label: 'A setting', done: !!opts.setting || fixedLayout },
    { id: 'route', label: 'A route of three places or more', done: route.length >= 3 },
    { id: 'goals', label: 'A goal in every place', done: goalsEverywhere },
    { id: 'between', label: 'What is between the places', done: !!opts.between || fixedLayout },
    { id: 'length', label: 'A length of three minutes or more', done: total >= 180 },
    { id: 'checks', label: 'No problems', done: !issues.some((i) => i.level === 'problem') },
  ];
}

/** The one thing to do next. `fixedLayout`: the map or sketch under the plan is not made by the tool, so setting and between are not asked for. */
export function nextStep(opts: MissionOptions, areas: MissionArea[], polys: Pt[][] | null, fixedLayout = false): GuideStep {
  const names = areaNames(areas), issues = layoutChecks(opts, areas, polys);
  const problem = issues.find((i) => i.level === 'problem');
  if (problem) return { id: 'problem', text: problem.text, action: problem.area !== undefined && /no goals/.test(problem.text) ? 'goals' : 'fix', area: problem.area };
  if (!opts.setting && !fixedLayout) return { id: 'setting', text: 'Pick a setting. It names the places and chooses the architecture.', action: 'setting' };
  const bare = areas.findIndex((a) => a.role !== 'start' && a.role !== 'optional' && areaObjectives(a).length === 0);
  if (bare >= 0) return { id: 'goals', text: 'Give ' + names[bare] + ' something to do.', action: 'goals', area: bare };
  if (!opts.between && !fixedLayout) return { id: 'between', text: 'Choose what fills the space between the places.', action: 'between' };
  const total = estimateMission(opts, areas).total;
  if (total < 180) return { id: 'length', text: 'This takes about ' + Math.max(1, Math.round(total / 60)) + ' min. Add a Hold goal, or let it stretch the holds.', action: 'length' };
  const tip = issues.find((i) => i.level === 'tip');
  if (tip) return { id: 'tip', text: tip.text, action: 'fix', area: tip.area };
  return { id: 'ready', text: 'Looks ready. Check the blockout, then continue.', action: 'review' };
}

export interface ProofItem { ok: boolean; text: string; area?: number }
export interface Proof { ok: boolean; items: ProofItem[] }

/**
 * Plays the flowchart through (always taking the way that goes on, never a way that loses) and checks that every stage can be
 * reached, that nothing leads nowhere and that the layout has no problems.
 */
export function proveMission(opts: MissionOptions, areas: MissionArea[], polys: Pt[][] | null, graph: MissionGraph): Proof {
  const items: ProofItem[] = [];
  const ids = new Set(graph.stages.map((s) => s.id));
  // every transition leads somewhere
  const dangling = graph.stages.flatMap((s) => s.transitions.filter((t) => t.to !== 'victory' && t.to !== 'defeat' && !ids.has(t.to)).map((t) => s.title + ' → ' + t.to));
  items.push({ ok: !dangling.length, text: dangling.length ? 'A stage leads to a stage that does not exist: ' + dangling[0] : 'Every stage leads somewhere' });
  // every stage but the failure ones can be reached from the start
  const seen = new Set<string>([graph.start]), todo = [graph.start];
  while (todo.length) {
    const cur = todo.pop()!;
    for (const t of graph.stages.find((s) => s.id === cur)?.transitions ?? []) if (ids.has(t.to) && !seen.has(t.to)) { seen.add(t.to); todo.push(t.to); }
  }
  const lost = graph.stages.filter((s) => !seen.has(s.id) && !/_fail$|_help$/.test(s.id));
  items.push({ ok: !lost.length, text: lost.length ? lost[0].title + ' can never be reached' : 'Every stage can be reached' });
  // play it through
  let st = simStart(graph), steps = 0, stuck = '';
  while (st.stage && steps++ < 400) {
    const waiting = simWaiting(graph, st);
    const t = waiting.find((x) => x.completes && x.to !== 'defeat') ?? waiting.find((x) => x.to !== 'defeat');
    if (!t) { stuck = graph.stages.find((s) => s.id === st.stage)?.title ?? st.stage; break; }
    const here = st.stage;
    for (let guard = 0; guard < 60 && st.stage === here; guard++) {
      st = t.condition.kind === 'all'
        ? t.condition.conditions.reduce((acc, c, k) => { let s2 = acc; for (let n = 0; n < simNeeds(c) && s2.stage === here; n++) s2 = simTake(graph, s2, t.id, k); return s2; }, st)
        : simTake(graph, st, t.id);
    }
    if (st.stage === here) { stuck = graph.stages.find((s) => s.id === here)?.title ?? here; break; }
  }
  items.push({ ok: st.result === 'victory', text: st.result === 'victory' ? 'Played through to victory in ' + st.path.length + ' stages' : stuck ? 'The play-through gets stuck at ' + stuck : 'The play-through does not reach victory' });
  // the layout
  const problems = layoutChecks(opts, areas, polys).filter((i) => i.level === 'problem');
  items.push({ ok: !problems.length, text: problems.length ? problems[0].text : 'Nothing overlaps, sticks out or is left without a goal', area: problems[0]?.area });
  // forks and merges that do not fit
  if (decompose(areas).problems.length) items.push({ ok: false, text: decompose(areas).problems[0].text, area: decompose(areas).problems[0].area });
  return { ok: items.every((i) => i.ok), items };
}
