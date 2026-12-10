/**
 * The minimal mission designer's model: a mission is a short, ordered list of objectives on the map.
 *
 * An objective is a goal (Capture, Clear, Hold, Reach, Destroy, Protect) placed anywhere. The stage graph,
 * objective text, guard groups, targets, VIPs and markers are all derived, so the UI never asks for a transition,
 * a condition or an area role. Location dressing is optional (`stamp`/Look), never the mission type.
 */
import { Feature, SKETCH_CELL, Surface, type Sketch, type SketchMarker } from './sketch.ts';
import { Rng } from './rng.ts';
import type { Condition, MissionGraph, Stage, StageAction } from '../lw/mission.ts';

type Pt = [number, number];

export type StudioTool = 'select' | 'start' | 'place' | 'world' | 'enemy' | 'exit' | 'erase';
export type PlaceKind = 'start' | 'goal' | 'enemy' | 'exit';
export type PlaceStamp = 'outpost' | 'village' | 'compound' | 'checkpoint' | 'flag' | 'relay' | 'forest';
export type GoalKind = 'capture' | 'clear' | 'hold' | 'reach' | 'destroy' | 'protect';
export type Difficulty = 'easy' | 'normal' | 'hard';
export type MissionLength = 'short' | 'normal' | 'long';
export type StudioEnemy = 'combine' | 'zombies' | 'mixed';

export interface StudioPlace {
  id: string;
  kind: PlaceKind;
  stamp?: PlaceStamp;
  /** World position in Hammer units. */
  x: number;
  y: number;
  /** Footprint radius in Hammer units. */
  radius: number;
  name: string;
  goal: GoalKind;
  /** Guards before the mission's difficulty is applied. */
  guards: number;
  /** Seconds to hold, for a hold goal. */
  hold: number;
  /** An optional side objective: it does not block the main route. */
  optional?: boolean;
  /** The main objective this side objective hangs off. */
  parent?: string;
  message?: string;
}

export interface StudioState {
  places: StudioPlace[];
  difficulty: Difficulty;
  length: MissionLength;
  enemy: StudioEnemy;
  seed: number;
  nextId: number;
  intro: string;
}

export interface GoalInfo {
  label: string;
  letter: string;
  color: string;
  /** One line under the palette button. */
  subtitle: string;
  hint: string;
  /** The name a new place gets when the user does not type one. */
  defaultName: string;
}

export const GOAL_INFO: Record<GoalKind, GoalInfo> = {
  capture: { label: 'Capture', letter: 'C', color: '#ffa630', subtitle: 'take the point', hint: 'The player must take a flag or control point here', defaultName: 'Flag' },
  clear: { label: 'Clear', letter: 'K', color: '#c0663f', subtitle: 'defeat the guards', hint: 'The guards in the area must be destroyed', defaultName: 'Enemy post' },
  hold: { label: 'Hold', letter: 'H', color: '#a05ad0', subtitle: 'survive a timer', hint: 'The player reaches the area and survives while waves arrive', defaultName: 'Defence' },
  reach: { label: 'Reach', letter: 'R', color: '#5f9bd1', subtitle: 'get there', hint: 'The player walks into the area', defaultName: 'Rally point' },
  destroy: { label: 'Destroy', letter: 'D', color: '#d07030', subtitle: 'break the target', hint: 'A target in the area must be destroyed', defaultName: 'Target' },
  protect: { label: 'Protect', letter: 'P', color: '#7fd1c1', subtitle: 'keep it alive', hint: 'The player must keep a friendly unit alive; losing it fails the mission', defaultName: 'VIP' },
};

export const GOAL_ORDER: GoalKind[] = ['capture', 'clear', 'hold', 'reach', 'destroy', 'protect'];

export const GOAL_RADIUS: Record<GoalKind, number> = { capture: 480, clear: 700, hold: 800, reach: 520, destroy: 500, protect: 480 };
const GOAL_GUARDS: Record<GoalKind, number> = { capture: 2, clear: 4, hold: 4, reach: 0, destroy: 0, protect: 0 };

export const DIFFICULTY_INFO: Record<Difficulty, { label: string; factor: number }> = {
  easy: { label: 'Easy', factor: 0.7 },
  normal: { label: 'Normal', factor: 1 },
  hard: { label: 'Hard', factor: 1.45 },
};

export const LENGTH_INFO: Record<MissionLength, { label: string; hold: number }> = {
  short: { label: 'Short', hold: 90 },
  normal: { label: 'Normal', hold: 180 },
  long: { label: 'Long', hold: 300 },
};

export const emptyStudio = (): StudioState => ({
  places: [], difficulty: 'normal', length: 'normal', enemy: 'combine', seed: 1, nextId: 1, intro: '',
});

export const studioRoute = (s: StudioState): StudioPlace[] => s.places.filter((p) => p.kind !== 'enemy');

/** The compulsory route: start, non-optional goals and exit. Side objectives are not in it. */
export const mainRoute = (s: StudioState): StudioPlace[] => studioRoute(s).filter((p) => !p.optional);

export const sideGoals = (s: StudioState): StudioPlace[] => s.places.filter((p) => p.kind === 'goal' && p.optional);

export const placeById = (s: StudioState, id: string | null): StudioPlace | undefined => (id ? s.places.find((p) => p.id === id) : undefined);

/** The last main goal before a side objective, or the first main goal when there is none before it. */
export function previousMainGoal(s: StudioState, p: StudioPlace): StudioPlace | undefined {
  const route = studioRoute(s);
  const at = route.indexOf(p);
  for (let i = at - 1; i >= 0; i--) if (route[i].kind === 'goal' && !route[i].optional) return route[i];
  return route.find((x) => x.kind === 'goal' && !x.optional);
}

/** The place the first click should make. */
export const firstMissing = (s: StudioState): 'start' | 'place' | 'exit' => {
  const route = mainRoute(s);
  if (!route.some((p) => p.kind === 'start')) return 'start';
  if (!route.some((p) => p.kind === 'goal')) return 'place';
  if (!route.some((p) => p.kind === 'exit')) return 'exit';
  return 'exit';
};

/** A free name for a new place: "Flag", then "Flag 2", ... */
function placeName(s: StudioState, base: string): string {
  const used = new Set(s.places.map((p) => p.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/** Adds a place in route order: start first, the exit last, goals before the exit, enemies at the end. */
export function addPlace(s: StudioState, kind: PlaceKind, at: Pt, goal: GoalKind = 'capture', stamp?: PlaceStamp): StudioPlace {
  const existingStart = s.places.find((p) => p.kind === 'start');
  const existingExit = s.places.find((p) => p.kind === 'exit');
  // One start and one exit: placing another moves the one there is.
  if (kind === 'start' && existingStart) {
    existingStart.x = at[0]; existingStart.y = at[1];
    return existingStart;
  }
  if (kind === 'exit' && existingExit) {
    existingExit.x = at[0]; existingExit.y = at[1];
    return existingExit;
  }
  const isGoal = kind === 'goal';
  const info = GOAL_INFO[goal];
  const place: StudioPlace = {
    id: 'p' + s.nextId++,
    kind, stamp, x: Math.round(at[0]), y: Math.round(at[1]),
    radius: kind === 'enemy' ? 320 : isGoal ? GOAL_RADIUS[goal] : 480,
    name: kind === 'start' ? 'Start' : kind === 'exit' ? 'Extraction' : kind === 'enemy' ? placeName(s, 'Guards') : placeName(s, info.defaultName),
    goal: kind === 'start' || kind === 'exit' || kind === 'enemy' ? 'reach' : goal,
    guards: kind === 'enemy' ? 4 : isGoal ? GOAL_GUARDS[goal] : 0,
    hold: LENGTH_INFO[s.length].hold,
  };
  if (kind === 'enemy') s.places.push(place);
  else {
    const exitAt = s.places.findIndex((p) => p.kind === 'exit');
    if (exitAt >= 0) s.places.splice(exitAt, 0, place);
    else s.places.push(place);
  }
  return place;
}

export function removePlace(s: StudioState, id: string): void {
  s.places = s.places.filter((p) => p.id !== id);
  // A side objective whose parent was removed hangs off the nearest remaining main goal.
  for (const side of s.places) if (side.optional && side.parent === id) side.parent = previousMainGoal(s, side)?.id;
}

/** Moves a route place in the strip; the start stays first and the exit last. */
export function moveRoutePlace(s: StudioState, id: string, delta: number): void {
  const p = s.places.find((x) => x.id === id);
  if (!p || p.optional || p.kind === 'enemy' || p.kind === 'start' || p.kind === 'exit') return;
  const route = studioRoute(s);
  const at = route.findIndex((x) => x.id === id);
  const goals = route.filter((x) => x.kind === 'goal' && !x.optional);
  const gi = goals.findIndex((x) => x.id === id);
  const next = goals[gi + delta];
  if (!next) return;
  const allAt = s.places.findIndex((x) => x.id === id);
  const nextAt = s.places.findIndex((x) => x.id === next.id);
  if (allAt < 0 || nextAt < 0 || at < 0) return;
  [s.places[allAt], s.places[nextAt]] = [s.places[nextAt], s.places[allAt]];
}

export const effectiveGuards = (s: StudioState, p: StudioPlace): number =>
  Math.max(0, Math.round(p.guards * DIFFICULTY_INFO[s.difficulty].factor));

export const objectiveText = (s: StudioState, p: StudioPlace): string => {
  if (p.kind === 'start') return 'Start here';
  if (p.kind === 'exit') return 'Reach the extraction point';
  if (p.kind === 'enemy') return `Clear the guards (${effectiveGuards(s, p)})`;
  const n = p.name || 'the place';
  switch (p.goal) {
    case 'capture': return `Capture ${n}`;
    case 'clear': return effectiveGuards(s, p) > 0 ? `Clear ${n}` : `Reach ${n}`;
    case 'hold': return `Hold ${n} for ${mmss(p.hold)}`;
    case 'reach': return `Reach ${n}`;
    case 'destroy': return `Destroy ${n}`;
    case 'protect': return `Protect ${n}`;
  }
};

export const mmss = (seconds: number): string => Math.floor(seconds / 60) + ':' + String(Math.round(seconds % 60)).padStart(2, '0');

/** Route length in Hammer units and walking seconds (a basic rebel's 224 u/s, plus 15% for bends). */
export function routeMetrics(s: StudioState): { units: number; metres: number; seconds: number; walkClock: number } {
  const route = mainRoute(s);
  let units = 0;
  for (let i = 1; i < route.length; i++) units += Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y);
  const seconds = units * 1.15 / 224;
  return { units, metres: units * 0.01905, seconds, walkClock: seconds };
}

/**
 * The stage graph derived from the route. The main route is a chain; optional side objectives are bonus
 * detours that sit beside one main stage. They never block the main route: if the main goal is reached first,
 * the side stage is skipped. If the side goal is done first, the flow enters the side stage, which then carries
 * the parent's main objective and rejoins the route.
 */
export function studioMission(s: StudioState, sketch?: Sketch): MissionGraph {
  const route = studioRoute(s);
  let mainGoals = route.filter((p) => p.kind === 'goal' && !p.optional);
  let sides = route.filter((p) => p.kind === 'goal' && p.optional);
  // If someone made only side objectives, treat them as the main route rather than orphaning them.
  if (!mainGoals.length && sides.length) { mainGoals = sides; sides = []; }
  const exit = route.find((p) => p.kind === 'exit');
  const chain: StudioPlace[] = [...mainGoals, ...(exit ? [exit] : [])];
  const stageId = (p: StudioPlace) => 's_' + p.id;
  const nextAfter = (p: StudioPlace): string => {
    const i = chain.indexOf(p);
    return i >= 0 && i + 1 < chain.length ? stageId(chain[i + 1]) : 'victory';
  };
  const sidesByParent = new Map<string, StudioPlace[]>();
  for (const side of sides) {
    const parent = mainGoals.find((p) => p.id === side.parent) ?? previousMainGoal(s, side) ?? mainGoals[mainGoals.length - 1];
    if (!parent) continue;
    if (!sidesByParent.has(parent.id)) sidesByParent.set(parent.id, []);
    sidesByParent.get(parent.id)!.push(side);
  }
  const sideStages: Stage[] = [];
  for (const [parentId, list] of sidesByParent) {
    const parent = mainGoals.find((p) => p.id === parentId)!;
    const next = nextAfter(parent);
    const parentIndex = mainGoals.indexOf(parent);
    for (const side of list) {
      const transitions: Stage['transitions'] = [
        { id: stageId(side) + '_t', condition: conditionFor(s, parent, sketch), to: next, completes: true },
        { id: stageId(side) + '_lose', condition: { kind: 'destroy_faction', owner: '2' }, to: 'defeat', completes: false },
      ];
      if (side.goal === 'protect') transitions.push({ id: stageId(side) + '_vip', condition: { kind: 'lost', target: side.id + '_vip' }, to: 'defeat', completes: false });
      if (parent.goal === 'protect') transitions.push({ id: stageId(side) + '_pvip', condition: { kind: 'lost', target: parent.id + '_vip' }, to: 'defeat', completes: false });
      sideStages.push({
        id: stageId(side), title: `Optional · ${side.name}`, x: 390, y: 90 + parentIndex * 200,
        messages: side.message?.trim() ? [{ text: side.message.trim(), speaker: 'Commander' }] : [],
        objectives: [
          { id: stageId(side) + '_o1', text: objectiveText(s, parent) },
          { id: stageId(side) + '_o2', text: objectiveText(s, side) },
        ],
        actions: [], gates: [], transitions,
      });
    }
  }
  const stages: Stage[] = chain.map((p, i) => {
    const next = i + 1 < chain.length ? stageId(chain[i + 1]) : 'victory';
    const messages: Stage['messages'] = [];
    if (i === 0 && s.intro.trim()) messages.push({ text: s.intro.trim(), speaker: 'Commander' });
    if (p.message?.trim()) messages.push({ text: p.message.trim(), speaker: 'Commander' });
    const actions: StageAction[] = [];
    if (p.goal === 'hold') actions.push({ id: stageId(p) + '_enable', target: p.id + '_wave_1', input: 'Enable', param: '', delay: 0.5 });
    const transitions: Stage['transitions'] = [
      { id: stageId(p) + '_t', condition: conditionFor(s, p, sketch), to: next, completes: true },
      ...(sidesByParent.get(p.id) ?? []).map((side) => ({
        id: stageId(p) + '_side_' + side.id,
        condition: conditionFor(s, side, sketch),
        to: stageId(side),
        completes: false,
      })),
      { id: stageId(p) + '_lose', condition: { kind: 'destroy_faction', owner: '2' }, to: 'defeat', completes: false },
    ];
    if (p.goal === 'protect') transitions.push({ id: stageId(p) + '_vip', condition: { kind: 'lost', target: p.id + '_vip' }, to: 'defeat', completes: false });
    return {
      id: stageId(p), title: p.name || 'Objective', x: 100, y: 90 + i * 200,
      messages,
      objectives: [{ id: stageId(p) + '_o1', text: objectiveText(s, p) }],
      actions, gates: [], transitions,
    };
  });
  stages.push(...sideStages);
  if (!stages.length) {
    stages.push({
      id: 's_start', title: 'Mission', x: 100, y: 90,
      messages: s.intro.trim() ? [{ text: s.intro.trim(), speaker: 'Commander' }] : [],
      objectives: [], actions: [], gates: [],
      transitions: [{ id: 's_start_t', condition: { kind: 'survive', seconds: 1 }, to: 'victory', completes: true }],
    });
  }
  return { version: 1, start: stages[0].id, stages };
}

/** The condition that completes a place. A hold is reach plus a timer; waves are enabled by the stage. */
export function conditionFor(s: StudioState, p: StudioPlace, _sketch?: Sketch): Condition {
  const r = Math.round(p.radius);
  const reach: Condition = { kind: 'reach', area: [p.x - r, p.y - r, p.x + r, p.y + r], z: 0, owner: '2' };
  if (p.kind === 'exit') return reach;
  switch (p.goal) {
    case 'capture': return { kind: 'capture', target: p.id + '_flag', owner: '2' };
    case 'clear': return effectiveGuards(s, p) > 0 ? { kind: 'destroy', target: p.id + '_guards' } : reach;
    case 'reach': return p.kind === 'enemy' ? { kind: 'destroy', target: p.id + '_guards' } : reach;
    case 'hold': return { kind: 'all', conditions: [reach, { kind: 'survive', seconds: p.hold }] };
    case 'destroy': return { kind: 'destroy', target: p.id + '_target' };
    case 'protect': return reach;
  }
}

const enemyUnit = (s: StudioState, i: number): { unit: string; owner: string } => {
  if (s.enemy === 'zombies') return { unit: 'zombie', owner: '1' };
  if (s.enemy === 'mixed') return i % 2 ? { unit: 'zombie', owner: '1' } : { unit: 'combine', owner: '3' };
  return { unit: 'combine', owner: '3' };
};

/** Markers in the sketch's cell coordinates, tagged so the studio replaces its own markers and not hand-painted ones. */
export function studioMarkers(s: StudioState, sketch: Sketch): SketchMarker[] {
  const C = SKETCH_CELL, hx = (sketch.w * C) / 2, hy = (sketch.h * C) / 2;
  const cell = (x: number, y: number): Pick<SketchMarker, 'x' | 'y'> => ({
    x: Math.round(((x + hx) / C) * 100) / 100,
    y: Math.round(((y + hy) / C) * 100) / 100,
  });
  const out: SketchMarker[] = [];
  const studio = { she_studio: 1 };
  const add = (kind: SketchMarker['kind'], at: Pt, params: Record<string, string | number | boolean>) =>
    out.push({ kind, ...cell(at[0], at[1]), params: { ...params, ...studio } });
  let n = 0;
  for (const p of s.places) {
    const at: Pt = [p.x, p.y];
    const unit = enemyUnit(s, n++);
    if (p.kind === 'start') {
      add('sp_start', at, { faction: 'rebels', squad: 'rebel:6' });
      continue;
    }
    if (p.kind === 'exit') {
      add('capture_point', at, { name: p.id + '_flag', radius: p.radius, owner: '0', time: 15 });
      continue;
    }
    if (p.kind === 'enemy') {
      add(unit.owner === '3' ? 'combine' : 'zombies', at, { name: p.id + '_guards', count: effectiveGuards(s, p), owner: unit.owner, unit: unit.unit });
      continue;
    }
    if (p.goal === 'capture') {
      add('capture_point', at, { name: p.id + '_flag', radius: p.radius, owner: '0', time: 15 });
    }
    if (p.goal === 'destroy') {
      add(unit.owner === '3' ? 'combine' : 'zombies', at, { name: p.id + '_target', count: 1, owner: unit.owner, unit: unit.unit });
    }
    if (p.goal === 'protect') {
      add('rebels', at, { name: p.id + '_vip', count: 1, owner: '2', unit: 'rebel' });
    }
    const guards = effectiveGuards(s, p);
    if (guards > 0) {
      const away: Pt = [p.x + p.radius * 0.38, p.y - p.radius * 0.22];
      add(unit.owner === '3' ? 'combine' : 'zombies', away, { name: p.id + '_guards', count: guards, owner: unit.owner, unit: unit.unit });
    }
    if (p.goal === 'hold') {
      const from: Pt = [p.x - p.radius * 0.9, p.y];
      const count = Math.max(4, effectiveGuards(s, p) * 2);
      add('combine_wave', from, {
        name: p.id + '_wave_1', unit: unit.unit, count, live: Math.max(2, Math.round(count / 2)), freq: 4,
        owner: unit.owner, goal: Math.round(p.x - from[0]), goaly: Math.round(p.y - from[1]), disabled: true,
      });
    }
    if (p.stamp === 'outpost' || p.stamp === 'compound') add('scrap', [p.x - p.radius * 0.3, p.y + p.radius * 0.3], {});
  }
  return out;
}

/** Replaces the studio's own markers on the sketch with the state's, leaving hand-placed markers alone. */
export function applyStudioToSketch(s: StudioState, sketch: Sketch): MissionGraph {
  const keep = sketch.markers.filter((m) => m.params?.she_studio !== 1);
  sketch.markers = [...keep, ...studioMarkers(s, sketch)];
  paintStudioFeatures(s, sketch);
  const mission = studioMission(s, sketch);
  sketch.missionDraft = mission;
  return mission;
}

/**
 * Paints a readable footprint for each place so a generated map has a real outpost, village or checkpoint to
 * stand in. It is deliberately coarse: the world generator turns these cells into brushes and props.
 */
export function paintStudioFeatures(s: StudioState, sketch: Sketch): void {
  const C = SKETCH_CELL, hx = (sketch.w * C) / 2, hy = (sketch.h * C) / 2;
  const cx = (x: number) => Math.floor((x + hx) / C), cy = (y: number) => Math.floor((y + hy) / C);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < sketch.w && y < sketch.h;
  const put = (x: number, y: number, feature: Feature, surface?: Surface) => {
    if (!inside(x, y)) return;
    const i = y * sketch.w + x;
    sketch.features[i] = feature;
    if (surface !== undefined) sketch.surface[i] = surface;
  };
  const square = (p: StudioPlace, feature: Feature, surface?: Surface) => {
    const r = Math.max(2, Math.round(p.radius / C));
    const x0 = cx(p.x), y0 = cy(p.y);
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) put(x0 + x, y0 + y, feature, surface);
  };
  const ring = (p: StudioPlace, feature: Feature, surface?: Surface) => {
    const r = Math.max(3, Math.round(p.radius / C));
    const x0 = cx(p.x), y0 = cy(p.y);
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      if (Math.max(Math.abs(x), Math.abs(y)) !== r) continue;
      // a two-cell gate on the south side
      if ((x === 0 || x === 1) && y === -r) continue;
      put(x0 + x, y0 + y, feature, surface);
    }
    for (let y = -r + 1; y <= r - 1; y++) for (let x = -r + 1; x <= r - 1; x++) put(x0 + x, y0 + y, Feature.None, surface ?? Surface.Paved);
  };
  const rng = new Rng(s.seed * 9176 + 3);
  for (const p of s.places) {
    if (p.kind === 'start' || p.kind === 'exit') continue;
    if (p.kind === 'enemy') continue;
    switch (p.stamp) {
      case 'outpost':
      case 'compound': {
        ring(p, Feature.Wall, Surface.Paved);
        // towers at the corners
        const r = Math.max(3, Math.round(p.radius / C)), x0 = cx(p.x), y0 = cy(p.y);
        for (const [dx, dy] of [[-r, -r], [r, -r], [-r, r], [r, r], [-r, 0], [r, 0]]) {
          put(x0 + dx, y0 + dy, Feature.Wall);
          put(x0 + dx, y0 + dy + 1, Feature.Wall);
        }
        break;
      }
      case 'checkpoint': {
        const r = Math.max(3, Math.round(p.radius / C)), x0 = cx(p.x), y0 = cy(p.y);
        for (let x = -r; x <= r; x++) {
          if (Math.abs(x) < 2) continue;
          put(x0 + x, y0, Feature.Wall, Surface.Road);
          put(x0 + x, y0 + 1, Feature.Wall, Surface.Road);
        }
        break;
      }
      case 'village': {
        square(p, Feature.None, Surface.Paved);
        const r = Math.max(4, Math.round(p.radius / C)), x0 = cx(p.x), y0 = cy(p.y);
        for (const [dx, dy] of [[-r + 1, -r + 1], [r - 2, -r + 1], [-r + 1, r - 2], [r - 2, r - 2], [-r + 1, 0], [r - 2, 0]]) {
          for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) put(x0 + dx + x, y0 + dy + y, Feature.Building);
        }
        break;
      }
      case 'relay': {
        const x0 = cx(p.x), y0 = cy(p.y);
        for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) put(x0 + x, y0 + y, Feature.Building, Surface.Paved);
        break;
      }
      case 'forest': {
        const r = Math.max(5, Math.round(p.radius / C)), x0 = cx(p.x), y0 = cy(p.y);
        for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
          if (Math.hypot(x, y) > r || Math.hypot(x, y) < 2) continue;
          if (rng.chance(0.32)) put(x0 + x, y0 + y, Feature.Trees);
        }
        break;
      }
      case 'flag':
        square(p, Feature.None, Surface.Paved);
        break;
    }
  }
}

/** One line for the top bar. */
export function studioSummary(s: StudioState): string {
  const route = studioRoute(s);
  const main = route.filter((p) => !p.optional);
  const side = route.filter((p) => p.optional).length;
  const fights = main.filter((p) => p.kind === 'goal').length;
  const m = routeMetrics(s);
  const minutes = Math.max(1, Math.round((m.seconds + fights * 35) / 60));
  return `${main.length} place${main.length === 1 ? '' : 's'}${side ? ` + ${side} optional` : ''}  ·  ~${minutes} min  ·  ${fights} fight${fights === 1 ? '' : 's'}`;
}

/** The next friendly hint, one action at a time. */
export function studioHint(s: StudioState): string {
  const route = mainRoute(s);
  if (!route.some((p) => p.kind === 'start')) return 'Click the map to place the player start.';
  if (!route.some((p) => p.kind === 'goal')) return 'Now place the first objective: Capture, Clear, Hold, Reach, Destroy or Protect.';
  if (!route.some((p) => p.kind === 'exit')) return 'Add another objective, or place the exit at the far side.';
  return 'Ready. Press Play, or select a place to tune it.';
}

/** A stable seed from the state, so previews and markers agree. */
export const studioSeed = (s: StudioState): number => s.seed;
