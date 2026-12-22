/**
 * The minimal mission designer's model: a mission is a short, ordered list of objectives on the map.
 *
 * An objective is a goal (Capture, Clear, Hold, Reach, Destroy, Protect) placed anywhere. The stage graph,
 * objective text, guard groups, targets, VIPs and markers are all derived, so the UI never asks for a transition,
 * a condition or an area role. Location dressing is optional (`stamp`/Look), never the mission type.
 */
import { Feature, SKETCH_CELL, Surface, type Sketch, type SketchMarker } from './sketch.ts';
import { Rng } from './rng.ts';
import { describeCondition, type Condition, type MissionGraph, type Stage, type StageAction } from '../lw/mission.ts';
import type { ParamValue } from '../lw/kits.ts';
import { UNITS } from '../lw/units.ts';

type Pt = [number, number];

export type StudioTool = 'select' | 'start' | 'place' | 'grow' | 'world' | 'enemy' | 'exit' | 'erase';
/** `ally` is a group of the player's own units standing at a spot on the map. */
export type PlaceKind = 'start' | 'goal' | 'enemy' | 'exit' | 'ally';
export type PlaceStamp = 'outpost' | 'village' | 'compound' | 'checkpoint' | 'flag' | 'relay' | 'forest';
export type GoalKind = 'capture' | 'clear' | 'hold' | 'reach' | 'destroy' | 'protect';
export type Difficulty = 'easy' | 'normal' | 'hard';
export type MissionLength = 'short' | 'normal' | 'long';
export type StudioEnemy = 'combine' | 'zombies' | 'mixed';
export type BeatKind =
  | 'assault' | 'defend' | 'capture' | 'traverse' | 'explore' | 'story' | 'hub' | 'setpiece'
  | 'clear' | 'holdout' | 'escort' | 'scout' | 'retrieve' | 'sabotage' | 'escape';
export type DialogueSlot = 'approach' | 'start' | 'escalate' | 'success' | 'failure';
export type MissionTone = 'grim' | 'urgent' | 'defensive' | 'mysterious' | 'dark-comic';

/** Another way out of a place: when the condition is met the mission goes on to `to` (a place's id, 'victory' or 'defeat'). */
export interface PlaceExit { id: string; condition: Condition; to: string }
/** Anything else placed at a place: a kit (units, a wave, a message, a capture point...) with its settings. */
export interface PlaceExtra { id: string; kit: string; params: Record<string, ParamValue> }
/**
 * What was changed in the flowchart: kept apart from the route so the Mission creator can keep regenerating the
 * stages while the mapper's own edits (a changed transition, a stage of their own, a moved card) stay.
 */
export interface FlowEdits {
  /** Fields of a stage that differ from what the route makes. */
  stages: Record<string, Partial<Stage>>;
  /** Stages that are not part of the route. */
  added: Stage[];
  /** Route stages that were taken out. */
  removed: string[];
}

export interface StudioPlace {
  id: string;
  /** What completes the place, if not the beat's own rule: any condition the flowchart knows. */
  condition?: Condition;
  /** Other ways out of the place, besides the next one on the route. */
  exits?: PlaceExit[];
  /** Inputs fired at entities when the place's stage starts. */
  actions?: StageAction[];
  /** Anything else placed here. */
  extras?: PlaceExtra[];
  kind: PlaceKind;
  stamp?: PlaceStamp;
  /** World position in Hammer units. */
  x: number;
  y: number;
  /** Footprint radius in Hammer units. */
  radius: number;
  name: string;
  goal: GoalKind;
  /** Player-facing beat archetype; derived from the goal when omitted. */
  beat?: BeatKind;
  /** The chosen mini-game preset for the beat (e.g. Scout in Jeep, Clear guards). */
  preset?: string;
  /** Objective requires the player to be in a vehicle for this beat. */
  requiresVehicle?: boolean;
  /** Marked scout spots this objective asks the player to visit (world units). */
  scoutPoints?: [number, number][];
  /** How many scout spots the current preset/Inspector asks for. */
  scoutPointGoal?: number;
  /** Actual game units defending this objective (or the whole enemy group for an enemy place). */
  enemyUnits?: LoadoutUnit[];
  /** Units that arrive in waves for a multi-wave hold objective. */
  waveUnits?: LoadoutUnit[];
  /** Where the attack waves come from (world units); defaults to the west edge of the objective. */
  waveFrom?: [number, number];
  /** Spots the waves march to, one after another; with none they attack the objective itself. */
  defendPoints?: [number, number][];
  /** Actual unit used as the destroy target for Destroy/Sabotage objectives. */
  targetUnit?: string;
  /** Actual unit escorted/protected for Escort objectives. */
  escortUnit?: string;
  /** Guards before the mission's difficulty is applied. */
  guards: number;
  /** Seconds to hold, for a hold goal. */
  hold: number;
  /** An optional side objective: it does not block the main route. */
  optional?: boolean;
  /** The main objective this side objective hangs off. */
  parent?: string;
  /** Kept when rerolling the mission around locked pieces. */
  locked?: boolean;
  /** Message shown when the stage starts (legacy single-message field). */
  message?: string;
  /** Who says the beat's lines. */
  speaker?: string;
  /** Extra dialogue slots attached to this beat. */
  dialogue?: Partial<Record<DialogueSlot, string>>;
}

export interface LoadoutUnit {
  /** Actual unit id from the Lambda Wars unit catalog (e.g. rebel, unit_rebel_scout, unit_jeep). */
  unit: string;
  count: number;
  /** For an attack wave: seconds after the objective starts before it arrives. */
  delay?: number;
}
export interface StudioLoadout {
  units: LoadoutUnit[];
  resources: number;
}
const FACTION_ORDER = [
  ['rebels', 'Rebels'], ['other', 'Other'], ['combine', 'Combine'], ['citizens', 'Citizens'],
  ['zombies', 'Zombies'], ['antlions', 'Antlions'], ['mission', 'Mission'],
] as const;
const startUnits = UNITS.filter((u) => !u.variant && !/destroyhq|^tutorial_|_test$|^enemy_unit_/.test(u.id));
/** Every real unit in the game's catalog, grouped by faction, for the Start roster picker. */
export const START_UNIT_GROUPS: { faction: string; label: string; units: { id: string; label: string }[] }[] =
  FACTION_ORDER.map(([faction, label]) => ({
    faction, label,
    units: startUnits.filter((u) => u.faction === faction)
      .map((u) => ({ id: u.id, label: u.label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  })).filter((g) => g.units.length > 0);
export const defaultLoadout = (): StudioLoadout => ({ units: [{ unit: 'rebel', count: 4 }], resources: 100 });
export function setLoadout(s: StudioState, units: LoadoutUnit[], resources?: number): void {
  s.loadout = {
    units: units.filter((u) => u.unit && u.count > 0).map((u) => ({ unit: u.unit, count: Math.max(1, Math.min(999, Math.round(u.count))) })),
    resources: resources ?? s.loadout?.resources ?? 100,
  };
}
export function loadoutOf(s: StudioState): StudioLoadout {
  if (!s.loadout) s.loadout = defaultLoadout();
  return s.loadout;
}
const loadoutUnitLabel = (id: string): string =>
  UNITS.find((u) => u.id === id || u.unittype === id)?.label ?? id;
export function loadoutSummary(s: StudioState): string {
  const l = loadoutOf(s);
  const parts = l.units.filter((u) => u.count > 0).map((u) => `${u.count}× ${loadoutUnitLabel(u.unit)}`);
  return `${parts.length ? parts.join(', ') : 'No starting units'} · ${l.resources} scrap`;
}
export function loadoutSquad(s: StudioState): string {
  const l = loadoutOf(s);
  return l.units.filter((u) => u.count > 0 && loadoutUnitLabel(u.unit) !== u.unit)
    .map((u) => `${u.unit}:${Math.round(u.count)}`).join(', ');
}

export interface StudioState {
  places: StudioPlace[];
  loadout: StudioLoadout;
  difficulty: Difficulty;
  length: MissionLength;
  enemy: StudioEnemy;
  seed: number;
  nextId: number;
  intro: string;
  /** Mission brief, kept alongside the route. */
  title?: string;
  premise?: string;
  tone?: MissionTone;
  /** Global reroll locks. Per-place locks live on StudioPlace.locked. */
  locks?: { beats?: boolean; story?: boolean };
  /** The mapper's own edits in the flowchart. */
  flow?: FlowEdits;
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

export interface BeatPreset {
  id: string;
  label: string;
  /** Plain-language rule lines shown in the Objective Inspector. */
  playerDoes: string;
  winWhen: string;
  failsIf: string;
  whenDone: string;
  /** Optional overrides for existing goal/guard/hold/radius machinery. */
  goal?: GoalKind;
  guards?: number;
  hold?: number;
  radius?: number;
  requiresVehicle?: boolean;
  /** Number of marked spots the player visits for a scout objective. */
  scoutPoints?: number;
}
export interface BeatInfo {
  id: BeatKind;
  label: string;
  icon: string;
  color: string;
  goal: GoalKind;
  guards: number;
  radius: number;
  subtitle: string;
  hint: string;
  defaultName: string;
  category: 'combat' | 'traverse' | 'explore' | 'story' | 'hub';
  intensity: number;
  presets: BeatPreset[];
}

const preset = (
  id: string, label: string, playerDoes: string, winWhen: string, failsIf: string, whenDone: string,
  extra: Partial<BeatPreset> = {},
): BeatPreset => ({ id, label, playerDoes, winWhen, failsIf, whenDone, ...extra });

/** Player-facing mini-game cards. Each card maps onto the existing goal/guard/radius machinery. */
export const BEAT_INFO: Record<BeatKind, BeatInfo> = {
  clear: {
    id: 'clear', label: 'Clear', icon: '⚔', color: '#c0663f', goal: 'clear', guards: 4, radius: 300, subtitle: 'clear the area',
    hint: 'Destroy the marked guards or a target in the area', defaultName: 'Outpost', category: 'combat', intensity: 4,
    presets: [
      preset('guards', 'Clear guards', 'Move into the area and destroy every marked guard.', 'No marked guards remain.', 'All player units are lost.', 'The next objective unlocks.',
        { goal: 'clear', guards: 4, radius: 300 }),
      preset('target', 'Destroy target', 'Fight through the guards and destroy the marked target.', 'The marked target is destroyed.', 'All player units are lost.', 'The next objective unlocks.',
        { goal: 'destroy', guards: 2, radius: 280 }),
    ],
  },
  capture: {
    id: 'capture', label: 'Capture', icon: '⚑', color: '#ffa630', goal: 'capture', guards: 2, radius: 260, subtitle: 'take the point',
    hint: 'Take and hold the control point', defaultName: 'Flag', category: 'combat', intensity: 3,
    presets: [
      preset('take', 'Take flag', 'Push to the point, clear nearby guards and capture the flag.', 'The flag is secured.', 'All player units are lost.', 'The next objective unlocks.',
        { goal: 'capture', guards: 2, radius: 260 }),
      preset('hold', 'Keep the point', 'Capture the point, then keep control while the enemy counter-attacks.', 'The point stays captured through the counter-attack.', 'The enemy takes the point back.', 'Reinforcements arrive and the next objective unlocks.',
        { goal: 'capture', guards: 4, radius: 280, hold: 90 }),
    ],
  },
  holdout: {
    id: 'holdout', label: 'Hold out', icon: '🛡', color: '#a05ad0', goal: 'hold', guards: 4, radius: 320, subtitle: 'defend until relief',
    hint: 'Defend the area for a timer while waves attack', defaultName: 'Defence', category: 'combat', intensity: 5,
    presets: [
      preset('timer', 'Survive timer', 'Reach the point, dig in and survive the timer while waves attack.', 'The timer reaches zero.', 'All player units are lost.', 'Reinforcements arrive and the next objective unlocks.',
        { goal: 'hold', guards: 4, radius: 320 }),
      preset('relief', 'Defend until relief', 'Hold the point long enough for the relief column to arrive.', 'The relief timer completes.', 'The defenders are overrun.', 'The relief column opens the next route.',
        { goal: 'hold', guards: 5, radius: 340 }),
    ],
  },
  escort: {
    id: 'escort', label: 'Escort', icon: '🚚', color: '#5f9bd1', goal: 'protect', guards: 2, radius: 260, subtitle: 'keep it moving',
    hint: 'Protect a convoy or VIP until it reaches the destination', defaultName: 'Convoy', category: 'traverse', intensity: 3,
    presets: [
      preset('convoy', 'Convoy', 'Keep the convoy alive while it moves along the route.', 'The convoy reaches the destination.', 'The convoy is destroyed.', 'The next objective unlocks.',
        { goal: 'protect', guards: 2, radius: 260 }),
      preset('jeep', 'Jeep escort', 'Keep the Jeep and its crew alive on the way to the destination.', 'The Jeep reaches the destination.', 'The Jeep is destroyed.', 'The route opens and the next objective unlocks.',
        { goal: 'protect', guards: 2, radius: 260, requiresVehicle: true }),
    ],
  },
  scout: {
    id: 'scout', label: 'Scout', icon: '🔎', color: '#7fd1c1', goal: 'reach', guards: 0, radius: 300, subtitle: 'visit marked points',
    hint: 'Visit the marked scout points and report back', defaultName: 'Scout route', category: 'explore', intensity: 2,
    presets: [
      preset('foot', 'On foot', 'Move to the area and visit every marked scout point.', 'All scout points are visited.', 'The squad is lost.', 'The scout report unlocks the next objective.',
        { goal: 'reach', guards: 0, radius: 300, scoutPoints: 3 }),
      preset('jeep', 'In Jeep', 'Drive the Jeep along the coast and visit every marked scout point.', 'All scout points are visited with the Jeep.', 'The Jeep is destroyed.', 'The scout report unlocks the next objective.',
        { goal: 'reach', guards: 0, radius: 320, requiresVehicle: true, scoutPoints: 3 }),
      preset('silent', 'Stay unseen', 'Sneak to each marked point without raising the alarm.', 'All scout points are visited without an alarm.', 'The alarm is raised or the squad is lost.', 'The quiet report unlocks the next objective.',
        { goal: 'reach', guards: 1, radius: 300, scoutPoints: 3 }),
    ],
  },
  retrieve: {
    id: 'retrieve', label: 'Retrieve', icon: '📦', color: '#e8c45a', goal: 'reach', guards: 1, radius: 260, subtitle: 'grab and bring back',
    hint: 'Pick up the cache or vehicle and bring it back', defaultName: 'Cache', category: 'explore', intensity: 2,
    presets: [
      preset('cache', 'Recover cache', 'Reach the cache, pick it up and carry it to the drop-off.', 'The cache reaches the drop-off.', 'All player units are lost.', 'The recovered supplies unlock the next objective.',
        { goal: 'reach', guards: 1, radius: 260 }),
      preset('vehicle', 'Recover vehicle', 'Reach the abandoned vehicle and bring it back to the rendezvous.', 'The vehicle reaches the rendezvous.', 'The vehicle is destroyed.', 'The recovered vehicle helps with the next objective.',
        { goal: 'reach', guards: 2, radius: 280 }),
    ],
  },
  sabotage: {
    id: 'sabotage', label: 'Sabotage', icon: '✹', color: '#d07030', goal: 'destroy', guards: 3, radius: 260, subtitle: 'destroy the target',
    hint: 'Destroy a specific target or relay', defaultName: 'Relay', category: 'combat', intensity: 4,
    presets: [
      preset('relay', 'Destroy relay', 'Fight to the marked relay and destroy it.', 'The relay is destroyed.', 'All player units are lost.', 'The sabotage unlocks the next objective.',
        { goal: 'destroy', guards: 3, radius: 260 }),
      preset('charges', 'Plant charges', 'Clear the target area and plant charges on the marked installation.', 'The charges detonate and the target is destroyed.', 'The charges are defused or the squad is lost.', 'The explosion opens the next route.',
        { goal: 'destroy', guards: 4, radius: 280 }),
    ],
  },
  escape: {
    id: 'escape', label: 'Escape', icon: '🏃', color: '#8fcf98', goal: 'reach', guards: 1, radius: 260, subtitle: 'get out under pressure',
    hint: 'Break out to the extraction point under pressure', defaultName: 'Escape route', category: 'traverse', intensity: 3,
    presets: [
      preset('fire', 'Escape under fire', 'Break through the guards and get the survivors to Extraction.', 'The survivors reach Extraction.', 'All player units are lost.', 'Mission complete.',
        { goal: 'reach', guards: 1, radius: 260 }),
      preset('breakout', 'Breakout', 'Push through the cordon before it closes and reach Extraction.', 'The squad breaks out to Extraction.', 'The cordon closes or the squad is lost.', 'Mission complete.',
        { goal: 'reach', guards: 4, radius: 280 }),
    ],
  },
  // Older beat ids stay valid for saved drafts and tests.
  assault: { id: 'assault', label: 'Assault', icon: '⚔', color: '#c0663f', goal: 'clear', guards: 4, radius: 700, subtitle: 'push in and clear', hint: 'Push into the area and clear the guards', defaultName: 'Strongpoint', category: 'combat', intensity: 4,
    presets: [preset('standard', 'Clear guards', 'Move into the area and clear the guards.', 'No guards remain.', 'All player units are lost.', 'The next objective unlocks.', { goal: 'clear', guards: 4, radius: 700 })] },
  defend: { id: 'defend', label: 'Defend', icon: '🛡', color: '#a05ad0', goal: 'hold', guards: 4, radius: 800, subtitle: 'hold out', hint: 'Reach the area, hold it and survive the timer while waves arrive', defaultName: 'Defence', category: 'combat', intensity: 5,
    presets: [preset('standard', 'Hold out', 'Reach the area, hold it and survive the timer while waves arrive.', 'The timer reaches zero.', 'All player units are lost.', 'The next objective unlocks.', { goal: 'hold', guards: 4, radius: 800 })] },
  traverse: { id: 'traverse', label: 'Traverse', icon: '➜', color: '#5f9bd1', goal: 'reach', guards: 0, radius: 520, subtitle: 'get through', hint: 'Move through a route, chokepoint or open stretch', defaultName: 'Crossing', category: 'traverse', intensity: 1,
    presets: [preset('standard', 'Move through', 'Move through the area and keep the route open.', 'The area is reached.', 'All player units are lost.', 'The next objective unlocks.', { goal: 'reach', guards: 0, radius: 520 })] },
  explore: { id: 'explore', label: 'Explore', icon: '🔎', color: '#7fd1c1', goal: 'reach', guards: 0, radius: 620, subtitle: 'search and find', hint: 'Search an area for a cache, route or clue', defaultName: 'Search area', category: 'explore', intensity: 2,
    presets: [preset('standard', 'Search area', 'Search the area for a cache, route or clue.', 'The area is searched.', 'All player units are lost.', 'The clue unlocks the next objective.', { goal: 'reach', guards: 0, radius: 620 })] },
  story: { id: 'story', label: 'Story', icon: '💬', color: '#c77ddb', goal: 'reach', guards: 0, radius: 440, subtitle: 'arrive and listen', hint: 'A quiet narrative beat: arrival, radio message, reveal or listen', defaultName: 'Radio source', category: 'story', intensity: 1,
    presets: [preset('standard', 'Radio moment', 'Move to the area and listen to the radio message.', 'The message is received.', 'All player units are lost.', 'The next objective unlocks.', { goal: 'reach', guards: 0, radius: 440 })] },
  hub: { id: 'hub', label: 'Hub', icon: '⌂', color: '#e8c45a', goal: 'reach', guards: 0, radius: 560, subtitle: 'regroup and resupply', hint: 'A safe pause: resupply, heal, regroup or talk', defaultName: 'Safehouse', category: 'hub', intensity: 1,
    presets: [preset('standard', 'Resupply', 'Fall back to the safehouse, regroup and resupply.', 'The squad regroups and resupplies.', 'All player units are lost.', 'The next objective unlocks.', { goal: 'reach', guards: 0, radius: 560 })] },
  setpiece: { id: 'setpiece', label: 'Set piece', icon: '✹', color: '#d07030', goal: 'destroy', guards: 5, radius: 760, subtitle: 'climax or breakthrough', hint: 'A major encounter: destroy a target, break a line or trigger a spectacle', defaultName: 'Strongpoint', category: 'combat', intensity: 5,
    presets: [preset('standard', 'Break the position', 'Break the strongpoint and destroy the marked target.', 'The position is broken.', 'All player units are lost.', 'The next objective unlocks.', { goal: 'destroy', guards: 5, radius: 760 })] },
};

export const BEAT_ORDER: BeatKind[] = ['clear', 'capture', 'holdout', 'escort', 'scout', 'retrieve', 'sabotage', 'escape'];

export const presetOf = (beat: BeatKind, id?: string): BeatPreset => {
  const b = BEAT_INFO[beat];
  return b.presets.find((p) => p.id === id) ?? b.presets[0];
};

const enemyPair = (enemy: StudioEnemy): { primary: string; secondary: string } =>
  enemy === 'zombies' ? { primary: 'zombie', secondary: 'fastzombie' }
  : enemy === 'mixed' ? { primary: 'combine', secondary: 'zombie' }
  : { primary: 'combine', secondary: 'metropolice' };

/** Real default enemy force for a mini-game beat, using the Lambda Wars unit catalog. */
export function defaultEnemyRoster(beat: BeatKind, presetId: string | undefined, enemy: StudioEnemy = 'combine', legacyGuards = 0): LoadoutUnit[] {
  const { primary, secondary } = enemyPair(enemy);
  switch (beat) {
    case 'clear': return presetId === 'target'
      ? [{ unit: primary, count: 2 }, { unit: secondary, count: 1 }]
      : [{ unit: primary, count: 3 }, { unit: secondary, count: 1 }];
    case 'capture': return presetId === 'hold'
      ? [{ unit: primary, count: 2 }, { unit: secondary, count: 1 }]
      : [{ unit: secondary, count: 2 }];
    case 'holdout': return [{ unit: primary, count: 3 }, { unit: secondary, count: 1 }];
    case 'escort': return [{ unit: primary, count: 2 }, { unit: secondary, count: 1 }];
    case 'scout': return presetId === 'silent' ? [{ unit: secondary, count: 1 }] : [];
    case 'retrieve': return [{ unit: secondary, count: 1 }];
    case 'sabotage': return [{ unit: primary, count: 2 }, { unit: secondary, count: 1 }];
    case 'escape': return [{ unit: primary, count: 2 }];
    default: return legacyGuards > 0 ? [{ unit: primary, count: legacyGuards }] : [];
  }
}

export function defaultWaveRoster(beat: BeatKind, _presetId: string | undefined, enemy: StudioEnemy = 'combine'): LoadoutUnit[] {
  if (beat !== 'holdout') return [];
  const { primary, secondary } = enemyPair(enemy);
  // (The second wave arrives half a minute after the first.)
  return [{ unit: primary, count: 4, delay: 0 }, { unit: secondary, count: 2, delay: 30 }];
}

export function defaultTargetUnit(beat: BeatKind, enemy: StudioEnemy = 'combine'): string {
  if (enemy === 'zombies') return 'unit_poisonzombie';
  if (beat === 'setpiece') return 'unit_strider';
  if (enemy === 'mixed') return 'unit_hunter';
  return 'unit_hunter';
}

export function defaultEscortUnit(requiresVehicle?: boolean): string {
  return requiresVehicle ? 'unit_jeep' : 'rebel';
}

export function ensureEnemyRoster(s: StudioState, p: StudioPlace): LoadoutUnit[] {
  if (!p.enemyUnits) {
    const b = beatInfoFor(p).id;
    p.enemyUnits = p.kind === 'goal'
      ? defaultEnemyRoster(b, p.preset, s.enemy, Math.max(0, p.guards))
      : [{ unit: enemyPair(s.enemy).primary, count: Math.max(1, p.guards || 4) }];
    p.guards = p.enemyUnits.reduce((n, u) => n + u.count, 0);
  }
  return p.enemyUnits;
}
export function ensureWaveRoster(s: StudioState, p: StudioPlace): LoadoutUnit[] {
  if (!p.waveUnits) p.waveUnits = defaultWaveRoster(beatInfoFor(p).id, p.preset, s.enemy);
  return p.waveUnits;
}
export function ensureTargetUnit(s: StudioState, p: StudioPlace): string {
  if (!p.targetUnit) p.targetUnit = defaultTargetUnit(beatInfoFor(p).id, s.enemy);
  return p.targetUnit;
}
export function ensureEscortUnit(p: StudioPlace): string {
  if (!p.escortUnit) p.escortUnit = defaultEscortUnit(p.requiresVehicle);
  return p.escortUnit;
}
export function scaledUnits(s: StudioState, units: LoadoutUnit[]): LoadoutUnit[] {
  const f = DIFFICULTY_INFO[s.difficulty]?.factor ?? 1;
  return units.map((u) => ({ unit: u.unit, count: Math.max(0, Math.round(u.count * f)) })).filter((u) => u.count > 0);
}

/** Apply a beat preset to a place, updating its derived goal, guards, hold time and requirements. */
export function applyPresetToPlace(s: StudioState, p: StudioPlace, beat: BeatKind, presetId?: string, keepRadius = false): void {
  const b = BEAT_INFO[beat];
  const pr = presetOf(beat, presetId ?? p.preset);
  p.beat = beat;
  p.preset = pr.id;
  p.goal = pr.goal ?? b.goal;
  p.guards = pr.guards ?? b.guards;
  p.hold = pr.hold ?? LENGTH_INFO[s.length].hold;
  if (!keepRadius) p.radius = pr.radius ?? b.radius;
  p.requiresVehicle = pr.requiresVehicle ? true : undefined;
  if (BEAT_ORDER.includes(beat)) {
    p.enemyUnits = defaultEnemyRoster(beat, pr.id, s.enemy);
    p.waveUnits = defaultWaveRoster(beat, pr.id, s.enemy);
    p.guards = p.enemyUnits.reduce((n, u) => n + u.count, 0);
    if (p.goal === 'destroy') p.targetUnit = defaultTargetUnit(beat, s.enemy); else p.targetUnit = undefined;
    if (p.goal === 'protect') p.escortUnit = defaultEscortUnit(p.requiresVehicle); else p.escortUnit = undefined;
  }
  if (pr.scoutPoints) {
    p.scoutPointGoal = pr.scoutPoints;
    p.scoutPoints = (p.scoutPoints ?? []).slice(0, pr.scoutPoints);
    scatterScoutPoints(p, pr.scoutPoints);
  } else {
    p.scoutPoints = undefined;
    p.scoutPointGoal = undefined;
  }
}

/** Fill missing scout points around a place in a readable arc, so a Scout beat is usable straight away. */
export function scatterScoutPoints(p: StudioPlace, count: number): void {
  const target = Math.max(0, Math.min(8, count));
  const points = p.scoutPoints ?? [];
  while (points.length < target) {
    const i = points.length;
    const angle = -Math.PI * 0.75 + (i / Math.max(1, target - 1)) * Math.PI * 1.5;
    // (Spread well out from the objective so the route reads as a route, not a knot of dots.)
    const r = Math.max(720, p.radius * 2.8) * (0.85 + (i % 2) * 0.3);
    points.push([Math.round(p.x + Math.cos(angle) * r), Math.round(p.y + Math.sin(angle) * r)]);
  }
  p.scoutPoints = points.slice(0, target);
}

/** The current rules for a place, in plain language. */
export function placeRules(p: StudioPlace): Pick<BeatPreset, 'playerDoes' | 'winWhen' | 'failsIf' | 'whenDone'> {
  const pr = presetOf(beatInfoFor(p).id, p.preset);
  return { playerDoes: pr.playerDoes, winWhen: pr.winWhen, failsIf: pr.failsIf, whenDone: pr.whenDone };
}

/** Short line under a bottom-bar objective card. */
export function beatCardLine(s: StudioState, p: StudioPlace): string {
  const b = beatInfoFor(p);
  if (p.kind !== 'goal') return b.subtitle;
  const pr = presetOf(b.id, p.preset);
  const parts: string[] = [b.label];
  const pl = pr.label.toLowerCase(), bl = b.label.toLowerCase();
  if (pr.label && !pl.includes(bl) && !bl.includes(pl)) parts.push(pr.label);
  if (p.requiresVehicle && !parts.some((x) => /jeep/i.test(x))) parts.push('Jeep');
  if (p.scoutPoints?.length) parts.push(`${p.scoutPoints.length} point${p.scoutPoints.length === 1 ? '' : 's'}`);
  if (p.enemyUnits?.length) {
    const active = p.enemyUnits.filter((u) => u.count > 0);
    const total = active.reduce((n, u) => n + u.count, 0);
    if (active.length === 1) parts.push(`${active[0].count}× ${loadoutUnitLabel(active[0].unit)}`);
    else if (total > 0) parts.push(`${total} enemies`);
  }
  if (p.optional) parts.push(`Optional${p.parent ? ` after ${s.places.find((q) => q.id === p.parent)?.name ?? ''}` : ''}`);
  if (parts.length === 1) return `${b.label} · ${b.subtitle}`;
  return parts.join(' · ');
}

export const TONE_INFO: Record<MissionTone, { label: string; hint: string }> = {
  grim: { label: 'Grim', hint: 'Terse, exhausted, low on hope' },
  urgent: { label: 'Urgent', hint: 'Fast, clipped, under pressure' },
  defensive: { label: 'Defensive', hint: 'Protective, steady, matter-of-fact' },
  mysterious: { label: 'Mysterious', hint: 'Unclear signals, fragments, unease' },
  'dark-comic': { label: 'Darkly comic', hint: 'Dry understatement in a bleak situation' },
};

export const toneInfo = (t: MissionTone | undefined): { label: string; hint: string } => TONE_INFO[t ?? 'grim'] ?? TONE_INFO.grim;

export const beatInfoFor = (p: Pick<StudioPlace, 'beat' | 'goal'>): BeatInfo => {
  if (p.beat) return BEAT_INFO[p.beat];
  switch (p.goal) {
    case 'clear': return BEAT_INFO.assault;
    case 'hold': return BEAT_INFO.defend;
    case 'capture': return BEAT_INFO.capture;
    case 'destroy': return BEAT_INFO.setpiece;
    case 'protect': return BEAT_INFO.hub;
    default: return BEAT_INFO.traverse;
  }
};

/** What the player actually does at this place, in one plain sentence. */
export function playerLoopText(s: StudioState, p: StudioPlace): string {
  if (p.kind === 'start') return 'Spawn with the starting squad and get oriented.';
  if (p.kind === 'exit') return 'Reach the extraction point and leave the area.';
  if (p.kind === 'enemy') return `Fight the extra enemy group guarding the route (${effectiveGuards(s, p)}).`;
  if (p.kind === 'ally') return 'Your own units wait here from the start.';
  const b = beatInfoFor(p);
  const guards = effectiveGuards(s, p);
  if (b.id === 'scout') {
    const n = p.scoutPoints?.length ?? 3;
    return `${p.requiresVehicle ? 'Drive the Jeep to' : 'Move to'} ${p.name}, visit the ${n} marked scout point${n === 1 ? '' : 's'}, and report back.`;
  }
  if (b.id === 'escort') return `Keep the convoy alive on the way to ${p.name} and clear the route ahead.`;
  if (b.id === 'holdout') return `Reach ${p.name}, dig in and hold it for ${mmss(p.hold)} while the defenders push back.`;
  if (b.id === 'retrieve') return `Reach ${p.name}, recover the cache and carry it back to the drop-off.`;
  if (b.id === 'sabotage') return `Fight to ${p.name}, reach the marked target and destroy it.`;
  if (b.id === 'escape') return `Break through the guards at ${p.name} and get the survivors to Extraction.`;
  if (b.id === 'clear') return `Move into ${p.name} and clear ${guards > 0 ? `${guards} guard${guards === 1 ? '' : 's'}` : 'the area'}.`;
  switch (p.goal) {
    case 'capture': return `Push to ${p.name}, clear ${guards > 0 ? `${guards} guard${guards === 1 ? '' : 's'}` : 'the point'}, then capture the flag and keep it.`;
    case 'clear': return `Move into ${p.name}, clear ${guards > 0 ? `${guards} guard${guards === 1 ? '' : 's'}` : 'the area'}${b.id === 'setpiece' ? ' and break the strongpoint' : ''}.`;
    case 'hold': return `Reach ${p.name}, dig in and hold it for ${mmss(p.hold)} while the defenders push back.`;
    case 'reach': {
      if (b.id === 'story') return `Move to ${p.name}, listen to the story beat and pick up the next lead.`;
      if (b.id === 'hub') return `Fall back to ${p.name}, take a breath, resupply and regroup before moving on.`;
      if (b.id === 'explore') return `Search ${p.name} for a cache, route or clue, then continue.`;
      return `Move through ${p.name} and keep the route open.`;
    }
    case 'destroy': return `Fight to ${p.name}, reach the marked target and destroy it.`;
    case 'protect': return `Reach ${p.name} and keep the friendly target alive while under attack.`;
  }
}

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
  places: [], loadout: defaultLoadout(), difficulty: 'normal', length: 'normal', enemy: 'combine', seed: 1, nextId: 1, intro: '',
  title: '', premise: '', tone: 'grim', locks: {},
});

export const studioRoute = (s: StudioState): StudioPlace[] => s.places.filter((p) => p.kind !== 'enemy' && p.kind !== 'ally');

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
export function addPlace(s: StudioState, kind: PlaceKind, at: Pt, goal: GoalKind = 'capture', stamp?: PlaceStamp, beat?: BeatKind): StudioPlace {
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
  const b = beat ? BEAT_INFO[beat] : null;
  const actualGoal = b ? b.goal : goal;
  const info = GOAL_INFO[actualGoal];
  const place: StudioPlace = {
    id: 'p' + s.nextId++,
    kind, stamp, x: Math.round(at[0]), y: Math.round(at[1]), beat: isGoal ? beat : undefined,
    radius: kind === 'enemy' || kind === 'ally' ? 320 : isGoal ? (b?.radius ?? GOAL_RADIUS[actualGoal]) : 480,
    name: kind === 'start' ? 'Start' : kind === 'exit' ? 'Extraction' : kind === 'enemy' ? placeName(s, 'Guards') : kind === 'ally' ? placeName(s, 'Squad') : placeName(s, b?.defaultName ?? info.defaultName),
    goal: kind === 'start' || kind === 'exit' || kind === 'enemy' || kind === 'ally' ? 'reach' : actualGoal,
    guards: kind === 'enemy' ? 4 : isGoal ? (b?.guards ?? GOAL_GUARDS[actualGoal]) : 0,
    hold: LENGTH_INFO[s.length].hold,
    ...(isGoal ? { speaker: 'Commander' } : {}),
  };
  if (kind === 'enemy' || kind === 'ally') s.places.push(place);
  else {
    const exitAt = s.places.findIndex((p) => p.kind === 'exit');
    if (exitAt >= 0) s.places.splice(exitAt, 0, place);
    else s.places.push(place);
  }
  if (isGoal && beat) applyPresetToPlace(s, place, beat, undefined);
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
  if (!p || p.optional || p.kind === 'enemy' || p.kind === 'ally' || p.kind === 'start' || p.kind === 'exit') return;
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
  p.enemyUnits?.length
    ? scaledUnits(s, p.enemyUnits).reduce((n, u) => n + u.count, 0)
    : Math.max(0, Math.round(p.guards * DIFFICULTY_INFO[s.difficulty].factor));

export const objectiveText = (s: StudioState, p: StudioPlace): string => {
  if (p.condition && p.kind !== 'start') { const t = describeCondition(p.condition); return t.charAt(0).toUpperCase() + t.slice(1); }
  if (p.kind === 'start') return 'Start here';
  if (p.kind === 'exit') return 'Reach the extraction point';
  if (p.kind === 'enemy') return `Clear the guards (${effectiveGuards(s, p)})`;
  const n = p.name || 'the place';
  if (p.beat === 'scout') return `Scout ${n}`;
  if (p.beat === 'escort') return `Escort the convoy to ${n}`;
  if (p.beat === 'holdout') return `Hold ${n} for ${mmss(p.hold)}`;
  if (p.beat === 'retrieve') return `Recover the cache at ${n}`;
  if (p.beat === 'sabotage') return `Sabotage ${n}`;
  if (p.beat === 'escape') return `Escape through ${n}`;
  if (p.goal === 'reach') {
    if (p.beat === 'explore') return `Search ${n}`;
    if (p.beat === 'hub') return `Regroup at ${n}`;
    if (p.beat === 'story') return `Reach ${n}`;
  }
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
  return applyFlow(deriveMission(s, sketch), s.flow);
}

/** The stages the route makes, before the mapper's own flowchart edits. */
export function deriveMission(s: StudioState, sketch?: Sketch): MissionGraph {
  const route = studioRoute(s);
  let mainGoals = route.filter((p) => p.kind === 'goal' && !p.optional);
  let sides = route.filter((p) => p.kind === 'goal' && p.optional);
  // If someone made only side objectives, treat them as the main route rather than orphaning them.
  if (!mainGoals.length && sides.length) { mainGoals = sides; sides = []; }
  const exit = route.find((p) => p.kind === 'exit');
  const chain: StudioPlace[] = [...mainGoals, ...(exit ? [exit] : [])];
  const stageId = (p: StudioPlace) => 's_' + p.id;
  const known = new Set([...chain, ...sides].map(stageId));
  /** The place's own branches: to another place's stage, or to the end. */
  const exitTransitions = (p: StudioPlace): Stage['transitions'] => (p.exits ?? [])
    .filter((x) => x.to === 'victory' || x.to === 'defeat' || known.has('s_' + x.to))
    .map((x) => ({ id: stageId(p) + '_x_' + x.id, condition: x.condition, to: x.to === 'victory' || x.to === 'defeat' ? x.to : 's_' + x.to, completes: x.to !== 'defeat' }));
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
      transitions.splice(1, 0, ...exitTransitions(side));
      if (side.goal === 'protect') transitions.push({ id: stageId(side) + '_vip', condition: { kind: 'lost', target: side.id + '_vip' }, to: 'defeat', completes: false });
      if (parent.goal === 'protect') transitions.push({ id: stageId(side) + '_pvip', condition: { kind: 'lost', target: parent.id + '_vip' }, to: 'defeat', completes: false });
      sideStages.push({
        id: stageId(side), title: `Optional · ${side.name}`, x: 390, y: 90 + parentIndex * 200,
        messages: side.message?.trim() ? [{ text: side.message.trim(), speaker: 'Commander' }] : [],
        objectives: [
          { id: stageId(side) + '_o1', text: objectiveText(s, parent) },
          { id: stageId(side) + '_o2', text: objectiveText(s, side) },
        ],
        actions: (side.actions ?? []).map((a) => ({ ...a })), gates: [], transitions,
      });
    }
  }
  const stages: Stage[] = chain.map((p, i) => {
    const next = i + 1 < chain.length ? stageId(chain[i + 1]) : 'victory';
    const messages: Stage['messages'] = [];
    if (i === 0 && s.intro.trim()) messages.push({ text: s.intro.trim(), speaker: 'Commander' });
    const speaker = p.speaker ?? 'Commander';
    if (p.dialogue?.approach?.trim()) messages.push({ text: p.dialogue.approach.trim(), speaker });
    if (p.message?.trim()) messages.push({ text: p.message.trim(), speaker });
    if (p.goal === 'hold' && p.dialogue?.escalate?.trim()) messages.push({ text: p.dialogue.escalate.trim(), speaker });
    if (p.dialogue?.success?.trim()) messages.push({ text: p.dialogue.success.trim(), speaker });
    const actions: StageAction[] = [];
    if (p.goal === 'hold') {
      const waves = Math.max(1, (p.waveUnits ?? []).filter((u) => u.count > 0).length);
      for (let w = 0; w < waves; w++) {
        const wait = p.waveUnits?.[w]?.delay;
        actions.push({ id: stageId(p) + '_enable_' + w, target: p.id + '_wave_' + (w + 1), input: 'Enable', param: '', delay: Math.max(0.5, wait ?? 0.5) });
      }
    }
    for (const a of p.actions ?? []) actions.push({ ...a });
    const transitions: Stage['transitions'] = [
      { id: stageId(p) + '_t', condition: conditionFor(s, p, sketch), to: next, completes: true },
      ...exitTransitions(p),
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
  if (p.condition) return p.condition;
  const r = Math.round(p.radius);
  const reach: Condition = { kind: 'reach', area: [p.x - r, p.y - r, p.x + r, p.y + r], z: 0, owner: '2' };
  if (p.kind === 'exit') return reach;
  if (p.beat === 'scout' && p.scoutPoints?.length) {
    return {
      kind: 'all',
      conditions: p.scoutPoints.map(([x, y]) => ({
        kind: 'reach', area: [x - 220, y - 220, x + 220, y + 220], z: 0, owner: '2',
      })),
    };
  }
  const enemyTargets = p.enemyUnits ? p.enemyUnits.filter((u) => u.count > 0).map((_, i) => `${p.id}_guards_${i}`) : [];
  if (enemyTargets.length && (p.kind === 'enemy' || p.goal === 'clear')) {
    const conditions: Condition[] = enemyTargets.map((target) => ({ kind: 'destroy', target }));
    return conditions.length === 1 ? conditions[0] : { kind: 'all', conditions };
  }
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
  const unitOwner = (unit: string): string => /zombie|fastzombie|poison|headcrab|antlion|zombieboss/i.test(unit) ? '1' : '3';
  const markerKind = (unit: string): 'combine' | 'zombies' => unitOwner(unit) === '1' ? 'zombies' : 'combine';
  const rosterMarkers = (p: StudioPlace, units: LoadoutUnit[], prefix: string, at: Pt) => {
    scaledUnits(s, units).forEach((u, i) => {
      const owner = unitOwner(u.unit);
      add(markerKind(u.unit), at, { name: `${p.id}_${prefix}_${i}`, count: u.count, owner, unit: u.unit });
    });
  };
  let n = 0;
  for (const p of s.places) {
    const at: Pt = [p.x, p.y];
    const unit = enemyUnit(s, n++);
    if (p.kind === 'start') {
      add('sp_start', at, { faction: 'rebels', squad: loadoutSquad(s), resources: loadoutOf(s).resources });
      continue;
    }
    if (p.kind === 'exit') {
      add('capture_point', at, { name: p.id + '_flag', radius: p.radius, owner: '0', time: 15 });
      continue;
    }
    if (p.kind === 'ally') {
      (p.enemyUnits ?? []).forEach((u, i) => add('rebels', at, { name: `${p.id}_squad_${i}`, count: u.count, owner: '2', unit: u.unit }));
      continue;
    }
    if (p.kind === 'enemy') {
      if (p.enemyUnits?.length) rosterMarkers(p, p.enemyUnits, 'guards', at);
      else add(unit.owner === '3' ? 'combine' : 'zombies', at, { name: p.id + '_guards', count: effectiveGuards(s, p), owner: unit.owner, unit: unit.unit });
      continue;
    }
    if (p.goal === 'capture') {
      add('capture_point', at, { name: p.id + '_flag', radius: p.radius, owner: '0', time: 15 });
    }
    if (p.goal === 'destroy') {
      const tUnit = p.targetUnit ?? unit.unit;
      add(markerKind(tUnit), at, { name: p.id + '_target', count: 1, owner: unitOwner(tUnit), unit: tUnit });
    }
    if (p.goal === 'protect') {
      add('rebels', at, { name: p.id + '_vip', count: 1, owner: '2', unit: p.escortUnit ?? defaultEscortUnit(p.requiresVehicle) });
    }
    if (p.enemyUnits?.length) {
      const away: Pt = guardSpawn(p);
      rosterMarkers(p, p.enemyUnits, 'guards', away);
    } else {
      const guards = effectiveGuards(s, p);
      if (guards > 0) {
        const away: Pt = guardSpawn(p);
        add(unit.owner === '3' ? 'combine' : 'zombies', away, { name: p.id + '_guards', count: guards, owner: unit.owner, unit: unit.unit });
      }
    }
    if (p.goal === 'hold') {
      const from: Pt = waveSource(p);
      if (p.waveUnits?.length) {
        scaledUnits(s, p.waveUnits).forEach((u, i) => {
          const count = u.count;
          // Each wave marches to the next spot to defend, taking them in turn.
          const dest: Pt = p.defendPoints?.length ? p.defendPoints[i % p.defendPoints.length] : [p.x, p.y];
          add('combine_wave', from, {
            name: `${p.id}_wave_${i + 1}`, unit: u.unit, count, live: Math.max(2, Math.round(count / 2)), freq: 4,
            owner: unitOwner(u.unit), goal: Math.round(dest[0] - from[0]), goaly: Math.round(dest[1] - from[1]), disabled: true,
          });
        });
      } else {
        const count = Math.max(4, effectiveGuards(s, p) * 2);
        add('combine_wave', from, {
          name: p.id + '_wave_1', unit: unit.unit, count, live: Math.max(2, Math.round(count / 2)), freq: 4,
          owner: unit.owner, goal: Math.round(p.x - from[0]), goaly: Math.round(p.y - from[1]), disabled: true,
        });
      }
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
    if (p.kind === 'enemy' || p.kind === 'ally') continue;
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

// ---------- Mission layout creator: drafts, brief, dialogue, survey ----------

export interface StudioBounds { minX: number; minY: number; maxX: number; maxY: number }

const TITLES = ['Last Convoy', 'The Canal Line', 'Signal Lost', 'No Clean Exit', 'The Long Cordon', 'Cold Receipt', 'Half-Light', 'Borrowed Time', 'The Quiet Sector', 'Blackout Protocol', 'Holding Pattern', 'Last Light'];

const PLACE_NAMES: Record<BeatKind, string[]> = {
  clear: ['Outpost', 'Checkpoint', 'Pump station', 'Depot', 'Toll gate'],
  holdout: ['Bridge', 'Canal lock', 'Pump station', 'Old yard', 'Crossing'],
  escort: ['Convoy route', 'Bridge road', 'Supply road', 'Canal crossing', 'Lighthouse road'],
  scout: ['Coast road', 'Headland', 'Overlook', 'Lighthouse', 'Fishing village'],
  retrieve: ['Supply shed', 'Crash site', 'Depot', 'Train yard', 'Flooded cellar'],
  sabotage: ['Relay tower', 'Signal mast', 'Checkpoint', 'Pump station', 'Radio source'],
  escape: ['Escape road', 'Underpass', 'Rail cut', 'Canal path', 'Service road'],
  assault: ['Checkpoint', 'Pump station', 'Guard post', 'Depot', 'Toll gate'],
  defend: ['Bridge', 'Canal lock', 'Pump station', 'Old yard', 'Crossing'],
  capture: ['Flag', 'Square', 'Overlook', 'Signal mast', 'Rooftop'],
  traverse: ['Alley', 'Underpass', 'Canal path', 'Rail cut', 'Service road'],
  explore: ['Storehouse', 'Ruined block', 'Back lot', 'Tunnel mouth', 'Flooded cellar'],
  story: ['Radio source', 'Relay tower', 'Safehouse', 'Dead drop', 'Civilian shelter'],
  hub: ['Safehouse', 'Workshop', 'Cellar', 'Clinic', 'Hideout'],
  setpiece: ['Strongpoint', 'Train yard', 'Cordon gate', 'Combine post', 'Tower base'],
};

const BEAT_STAMPS: Record<BeatKind, PlaceStamp[]> = {
  clear: ['checkpoint', 'outpost', 'relay'],
  holdout: ['outpost', 'checkpoint', 'flag'],
  escort: ['flag', 'village', 'checkpoint'],
  scout: ['forest', 'flag', 'relay'],
  retrieve: ['relay', 'forest', 'village'],
  sabotage: ['relay', 'outpost', 'compound'],
  escape: ['checkpoint', 'village', 'flag'],
  assault: ['checkpoint', 'outpost', 'relay'],
  defend: ['outpost', 'checkpoint', 'flag'],
  capture: ['flag', 'village', 'relay'],
  traverse: ['checkpoint', 'flag', 'village'],
  explore: ['forest', 'relay', 'flag'],
  story: ['relay', 'village', 'flag'],
  hub: ['village', 'flag', 'outpost'],
  setpiece: ['compound', 'outpost', 'checkpoint'],
};

const BEAT_SEQUENCES: BeatKind[][] = [
  ['scout', 'clear', 'capture', 'holdout'],
  ['escort', 'clear', 'holdout', 'escape'],
  ['scout', 'retrieve', 'capture', 'escape'],
  ['clear', 'sabotage', 'holdout', 'escape'],
  ['capture', 'holdout', 'escort', 'escape'],
  ['scout', 'retrieve', 'sabotage', 'escape'],
];

const pickFrom = <T>(arr: readonly T[], r: number): T => arr[Math.floor(r * arr.length) % arr.length];

const TONE_INTRO: Record<MissionTone, string[]> = {
  grim: ['Command to ground team: we are out of time and out of favours. Move.', 'No reinforcements. No clean way out. Get it done.'],
  urgent: ['All units, we are short on time. Move now and keep the channel open.', 'They are closing the cordon. Every minute counts.'],
  defensive: ['Ground team, the corridor is in your hands. Hold what matters and bring everyone back.', 'Keep the line steady. We have people behind you.'],
  mysterious: ['The signal is coming from inside the sector. Find it before it moves again.', 'There is something wrong with the readings. Proceed carefully.'],
  'dark-comic': ['We have a plan, a schedule and no spare parts. Try to look surprised.', 'Command says this is straightforward. Command is also very far away.'],
};

/** Generate a title, one-line premise, opening radio line and tone from the current beats. */
export function missionBrief(s: StudioState, seed = s.seed): { title: string; premise: string; intro: string; tone: MissionTone } {
  const rng = new Rng(seed * 7919 + 17);
  const tone = (Object.keys(TONE_INFO) as MissionTone[])[rng.int(0, Object.keys(TONE_INFO).length - 1)];
  const main = mainRoute(s).filter((p) => p.kind === 'goal');
  const first = main[0], last = main[main.length - 1];
  const exit = studioRoute(s).find((p) => p.kind === 'exit');
  const title = TITLES[rng.int(0, TITLES.length - 1)];
  let premise: string;
  if (!first) {
    premise = 'A new operation in a decaying sector. Decide what the player does here.';
  } else {
    const at = last?.name ?? first.name;
    const out = exit?.name ? ` then reach ${exit.name}` : '';
    switch (last ? beatInfoFor(last).id : null) {
      case 'holdout': case 'defend':
        premise = `Hold ${at} while the last convoy loads, then fall back${out || ' before the cordon seals'}.`; break;
      case 'capture':
        premise = `Take ${at} long enough to move the civilians through${out || ' and get out'}.`; break;
      case 'escort':
        premise = `Keep the convoy alive through ${at}${out || ' and get it out of the sector'}.`; break;
      case 'scout':
        premise = `Take the Jeep along the coast, scout the marked points around ${at}${out || ', and report back'}.`; break;
      case 'retrieve':
        premise = `Recover the cache at ${at}${out || ' before the occupation moves it'}.`; break;
      case 'sabotage': case 'setpiece': case 'clear': case 'assault':
        premise = `Break ${at} and its defences${out || ' before the Combine can regroup'}.`; break;
      case 'escape':
        premise = `Break out through ${at}${out || ' while the cordon closes'}.`; break;
      default:
        premise = `Move through ${at}${out || ''} while the occupation closes in.`;
    }
  }
  const intro = pickFrom(TONE_INTRO[tone], rng.next());
  return { title, premise, intro, tone };
}

const DIALOGUE: Record<DialogueSlot, Partial<Record<BeatKind, string[]>> & { default: string[] }> = {
  approach: {
    assault: ['{name} is crawling with patrols. Keep low until you are on top of them.', 'Eyes on {name}. They have not seen us yet.'],
    defend: ['{name} is the only crossing we have. Get there before they do.', 'We need {name} held, not just visited.'],
    capture: ['The flag at {name} is still down. Change that.', 'Get to {name} and plant our colours.'],
    traverse: ['Keep moving through {name}; do not stop for the view.', 'The route through {name} is open for now.'],
    explore: ['There is something in {name} the scanners cannot explain. Look closely.', 'Check {name}. The last team did not report back.'],
    story: ['Pick up the signal at {name}.', 'Someone is broadcasting from {name}. Listen before you move.'],
    hub: ['{name} is quiet for now. Take five.', 'You are clear to regroup at {name}.'],
    setpiece: ['{name} is the hard part. They know we are coming.', 'All units: {name} is the lock on this whole sector.'],
    default: ['Move to {name}.'],
  },
  start: {
    assault: ['Clear {name} and keep the pressure on.', '{obj}.'],
    defend: ['Dig in at {name}. They will come in waves.', '{obj}. Get set before the first push.'],
    capture: ['Get the flag up at {name}.', '{obj}.'],
    traverse: ['Keep the route open through {name}.', '{obj}.'],
    explore: ['Sweep {name} and report what you find.', '{obj}.'],
    story: ['Keep the channel open and listen.', '{obj}.'],
    hub: ['Take a breath. Check your kit.', '{obj}.'],
    setpiece: ['Break the position at {name}.', '{obj}.'],
    default: ['{obj}.'],
  },
  escalate: {
    assault: ['More of them from the north side! Keep pushing.', 'They are digging in. Do not let them reset.'],
    defend: ['Movement at the perimeter. Here they come.', 'They are pushing the east side. Hold the line!'],
    capture: ['They are trying to take the flag back. Keep it.', 'Reinforcements inbound. Hold the point.'],
    setpiece: ['Everything they have left is converging on {name}.', 'The position is waking up. Finish it before it locks down.'],
    default: ['Pressure is building. Stay sharp.'],
  },
  success: {
    assault: ['{name} is clear. Move before they regroup.', 'Guards down. {name} is ours for now.'],
    defend: ['They are falling back. {name} held.', 'The line is still standing. Good work.'],
    capture: ['Flag is up. {name} is ours.', 'Point secured. Keep moving.'],
    traverse: ['You are through {name}. Do not get comfortable.', 'Route is open. Advance.'],
    explore: ['That is what we needed from {name}.', 'Signal located. Keep it close.'],
    story: ['Message received. Keep moving.', 'That explains a few things. Move on.'],
    hub: ['Resupply done. Back to work.', 'Time is up. Move out when ready.'],
    setpiece: ['The position is down. Get clear before the response arrives.', 'That broke their line. Move while they are still deaf.'],
    default: ['{name} is done. Move on.'],
  },
  failure: {
    default: ['We lost {name}. Pull back and try again.', '{name} is not secure. Regroup and retry.'],
  },
};

/** A generated line for one dialogue slot of a beat. */
export function dialogueLine(s: StudioState, p: StudioPlace, slot: DialogueSlot, variant = 0): string {
  const beat = beatInfoFor(p).id;
  const table = DIALOGUE[slot];
  const list = table[beat] ?? table.default;
  const rng = new Rng(s.seed * 131 + (p.id.length * 17 + p.id.charCodeAt(p.id.length - 1)) * 31 + slot.length * 7 + variant * 97);
  const raw = list[rng.int(0, list.length - 1)];
  return raw.replaceAll('{name}', p.name || 'the area').replaceAll('{obj}', objectiveText(s, p)).replaceAll('{guards}', String(effectiveGuards(s, p))).replaceAll('{hold}', mmss(p.hold));
}

/** Fill all empty dialogue slots on a place from the brief's tone and its beat type. */
export function fillDialogue(s: StudioState, p: StudioPlace, variant = 0): void {
  if (p.kind !== 'goal') return;
  const d = p.dialogue ?? (p.dialogue = {});
  if (!p.speaker) p.speaker = 'Commander';
  if (!p.message?.trim()) p.message = dialogueLine(s, p, 'start', variant);
  if (!d.approach?.trim()) d.approach = dialogueLine(s, p, 'approach', variant);
  if (!d.success?.trim()) d.success = dialogueLine(s, p, 'success', variant);
  if (!d.failure?.trim()) d.failure = dialogueLine(s, p, 'failure', variant);
  if ((p.goal === 'hold' || p.goal === 'clear' || p.goal === 'capture') && !d.escalate?.trim()) d.escalate = dialogueLine(s, p, 'escalate', variant);
}

/** Build a complete playable mission draft across the playable bounds. */
export function generateMissionDraft(bounds: StudioBounds, opts: Partial<Pick<StudioState, 'difficulty' | 'length' | 'enemy' | 'tone'>> & { seed?: number; story?: boolean } = {}): StudioState {
  const seed = opts.seed ?? Math.floor(Math.random() * 1e6) + 1;
  const rng = new Rng(seed);
  const s = emptyStudio();
  s.seed = seed;
  const starter = rng.int(0, 3);
  const rosters: LoadoutUnit[][] = [
    [{ unit: 'rebel', count: 4 }],
    [{ unit: 'unit_rebel_scout', count: 2 }, { unit: 'unit_jeep', count: 1 }],
    [{ unit: 'unit_rebel_engineer', count: 1 }, { unit: 'rebel', count: 2 }],
    [{ unit: 'rebel', count: 2 }, { unit: 'unit_jeep', count: 1 }],
  ];
  setLoadout(s, rosters[starter], 100 + starter * 25);
  s.difficulty = opts.difficulty ?? 'normal';
  s.length = opts.length ?? 'normal';
  s.enemy = opts.enemy ?? (rng.chance(0.18) ? 'mixed' : 'combine');
  const tone = opts.tone ?? (Object.keys(TONE_INFO) as MissionTone[])[rng.int(0, Object.keys(TONE_INFO).length - 1)];
  const w = bounds.maxX - bounds.minX, hgt = bounds.maxY - bounds.minY;
  const marginX = Math.max(600, w * 0.12), marginY = Math.max(500, hgt * 0.16);
  const x0 = bounds.minX + marginX, x1 = bounds.maxX - marginX;
  const cy = (bounds.minY + bounds.maxY) / 2;
  const spanY = Math.max(0, hgt / 2 - marginY);
  const seqAll = BEAT_SEQUENCES[rng.int(0, BEAT_SEQUENCES.length - 1)];
  // A small playable area gets a compact draft: fewer beats and smaller footprints so labels do not pile up.
  const seq = Math.min(w, hgt) < 6000 ? seqAll.slice(0, 2) : seqAll;
  const radiusScale = Math.max(0.4, Math.min(1, Math.min(w, hgt) / 9000));
  const steps = seq.length + 2;
  const routePoint = (i: number, lane = 0): Pt => {
    const t = i / (steps - 1);
    const y = cy + Math.sin(t * Math.PI * 1.4 + rng.next() * 0.7) * spanY * 0.55 + lane * spanY * 0.55;
    return [Math.round(x0 + (x1 - x0) * t), Math.round(Math.max(bounds.minY + marginY, Math.min(bounds.maxY - marginY, y)))];
  };
  addPlace(s, 'start', routePoint(0));
  const main: StudioPlace[] = [];
  for (let i = 0; i < seq.length; i++) {
    const beat = seq[i];
    const p = addPlace(s, 'goal', routePoint(i + 1), BEAT_INFO[beat].goal, BEAT_STAMPS[beat][rng.int(0, BEAT_STAMPS[beat].length - 1)], beat);
    p.radius = Math.max(160, Math.round((BEAT_INFO[beat].radius * radiusScale) / 16) * 16);
    p.name = PLACE_NAMES[beat][rng.int(0, PLACE_NAMES[beat].length - 1)];
    // Avoid duplicate names in the same draft.
    const used = new Set(s.places.filter((q) => q.id !== p.id).map((q) => q.name.toLowerCase()));
    for (let n = 2; used.has(p.name.toLowerCase()); n++) p.name = `${PLACE_NAMES[beat][rng.int(0, PLACE_NAMES[beat].length - 1)]} ${n}`;
    main.push(p);
  }
  const exit = addPlace(s, 'exit', routePoint(seq.length + 1));
  // One optional detour hanging off a middle beat.
  const parent = main[Math.min(main.length - 1, rng.int(0, Math.max(0, main.length - 2)))] ?? main[0];
  if (parent) {
    const sideBeat: BeatKind = pickFrom(['explore', 'story', 'hub', 'assault'] as const, rng.next());
    const at = routePoint(Math.min(seq.length, 1 + rng.int(0, Math.max(0, seq.length - 1))), rng.chance(0.5) ? 1 : -1);
    const side = addPlace(s, 'goal', at, BEAT_INFO[sideBeat].goal, BEAT_STAMPS[sideBeat][0], sideBeat);
    side.radius = Math.max(160, Math.round((BEAT_INFO[sideBeat].radius * radiusScale) / 16) * 16);
    side.name = PLACE_NAMES[sideBeat][rng.int(0, PLACE_NAMES[sideBeat].length - 1)];
    side.optional = true;
    side.parent = parent.id;
    main.push(side);
  }
  if (opts.story !== false) {
    const brief = missionBrief(s, seed);
    s.title = brief.title; s.premise = brief.premise; s.intro = brief.intro; s.tone = opts.tone ?? brief.tone;
    for (const p of s.places) fillDialogue(s, p, 0);
  } else {
    s.title = ''; s.premise = ''; s.intro = ''; s.tone = tone;
  }
  void exit;
  return s;
}

export type MissionTemplateId = 'coastal-scout' | 'convoy-run' | 'breakout' | 'prisoner-rescue';
export interface MissionTemplateInfo { id: MissionTemplateId; label: string; hint: string }
export const MISSION_TEMPLATES: MissionTemplateInfo[] = [
  { id: 'coastal-scout', label: 'Coastal Scout', hint: 'Jeep scout along the coast, capture the village, hold until the ferry arrives' },
  { id: 'convoy-run', label: 'Convoy Run', hint: 'Escort a convoy across the bridge, clear the ambush and get it out' },
  { id: 'breakout', label: 'Breakout', hint: 'Sabotage a relay, hold until the charges blow and break out' },
  { id: 'prisoner-rescue', label: 'Prisoner Rescue', hint: 'Scout the prison, protect the prisoners and escape with them' },
];

/** Build a complete playable starter mission from one of the mission blueprints. */
export function missionFromTemplate(id: MissionTemplateId, bounds: StudioBounds, seed = 7717): StudioState {
  const s = emptyStudio();
  s.seed = seed;
  s.difficulty = 'normal';
  s.length = 'normal';
  s.enemy = 'combine';
  const w = bounds.maxX - bounds.minX, hgt = bounds.maxY - bounds.minY;
  const mx = Math.max(420, w * 0.09), my = Math.max(380, hgt * 0.12);
  const at = (fx: number, fy: number): Pt => [
    Math.round(bounds.minX + mx + (w - mx * 2) * fx),
    Math.round(bounds.minY + my + (hgt - my * 2) * fy),
  ];
  const put = (kind: PlaceKind, fx: number, fy: number, opts: { beat?: BeatKind; preset?: string; name?: string; optional?: boolean; parent?: string } = {}): StudioPlace => {
    const [x, y] = at(fx, fy);
    const p = addPlace(s, kind, [x, y], opts.beat ? BEAT_INFO[opts.beat].goal : 'capture', opts.beat ? BEAT_STAMPS[opts.beat][0] : undefined, opts.beat);
    if (opts.beat && kind === 'goal') applyPresetToPlace(s, p, opts.beat, opts.preset);
    if (opts.name) p.name = opts.name;
    if (opts.optional) { p.optional = true; p.parent = opts.parent; }
    return p;
  };
  if (id === 'coastal-scout') {
    setLoadout(s, [{ unit: 'unit_rebel_scout', count: 2 }, { unit: 'unit_jeep', count: 1 }], 150);
    put('start', 0.06, 0.35, { name: 'Start' });
    const scout = put('goal', 0.32, 0.52, { beat: 'scout', preset: 'jeep', name: 'Scout the coast' });
    scout.requiresVehicle = true;
    scout.scoutPoints = [at(0.25, 0.72), at(0.4, 0.78), at(0.54, 0.64)];
    put('goal', 0.62, 0.4, { beat: 'capture', preset: 'take', name: 'Capture the fishing village' });
    const hold = put('goal', 0.78, 0.6, { beat: 'holdout', preset: 'relief', name: 'Hold until the ferry arrives' });
    hold.hold = 120;
    put('exit', 0.92, 0.76, { name: 'Extraction' });
    scout.scoutPointGoal = 3;
    s.title = 'Coastal Scout';
    s.premise = 'Take the Jeep along the coast, visit three landing spots, capture the fishing village and hold it until the ferry arrives.';
    s.intro = 'Command to ground team: the Jeep is fueled. Keep to the coast road and find us a landing.';
    s.tone = 'urgent';
  } else if (id === 'convoy-run') {
    setLoadout(s, [{ unit: 'rebel', count: 2 }, { unit: 'unit_jeep', count: 1 }], 200);
    put('start', 0.06, 0.48, { name: 'Start' });
    const escort = put('goal', 0.3, 0.46, { beat: 'escort', preset: 'convoy', name: 'Escort the convoy to the bridge' });
    escort.requiresVehicle = true;
    put('goal', 0.52, 0.58, { beat: 'clear', preset: 'guards', name: 'Clear the ambush' });
    put('goal', 0.76, 0.46, { beat: 'escape', preset: 'fire', name: 'Get the convoy out' });
    put('exit', 0.92, 0.52, { name: 'Extraction' });
    s.title = 'Convoy Run';
    s.premise = 'Keep the convoy alive through the bridge, break the ambush and get the supplies back to Extraction.';
    s.intro = 'Convoy is rolling. They will hit it on the bridge road. Keep it moving and keep it alive.';
    s.tone = 'urgent';
  } else if (id === 'breakout') {
    setLoadout(s, [{ unit: 'unit_rebel_engineer', count: 1 }, { unit: 'rebel', count: 3 }], 150);
    put('start', 0.06, 0.32, { name: 'Start' });
    put('goal', 0.3, 0.46, { beat: 'sabotage', preset: 'charges', name: 'Sabotage the relay' });
    const hold = put('goal', 0.54, 0.36, { beat: 'holdout', preset: 'timer', name: 'Hold until the charges blow' });
    hold.hold = 120;
    put('goal', 0.76, 0.62, { beat: 'escape', preset: 'breakout', name: 'Break out to Extraction' });
    put('exit', 0.92, 0.66, { name: 'Extraction' });
    s.title = 'Breakout';
    s.premise = 'Sabotage the relay, hold the yard until the charges detonate, then break out through the cordon.';
    s.intro = 'Charges are set. Hold the yard until they blow, then get out before the cordon closes.';
    s.tone = 'grim';
  } else {
    setLoadout(s, [{ unit: 'unit_rebel_scout', count: 2 }, { unit: 'unit_jeep', count: 1 }], 150);
    put('start', 0.06, 0.65, { name: 'Start' });
    const scout = put('goal', 0.28, 0.56, { beat: 'scout', preset: 'foot', name: 'Find the prison' });
    scout.scoutPoints = [at(0.23, 0.34), at(0.35, 0.38)];
    scout.scoutPointGoal = 2;
    const scoutId = scout.id;
    put('goal', 0.36, 0.8, { beat: 'retrieve', preset: 'cache', name: 'Grab medical supplies', optional: true, parent: scoutId });
    put('goal', 0.54, 0.42, { beat: 'escort', preset: 'convoy', name: 'Protect the prisoners' });
    put('goal', 0.76, 0.58, { beat: 'escape', preset: 'fire', name: 'Escape with the prisoners' });
    put('exit', 0.92, 0.55, { name: 'Extraction' });
    s.title = 'Prisoner Rescue';
    s.premise = 'Scout the prison, protect the prisoners on the way out and escape with them through the cordon.';
    s.intro = 'The prisoners are still inside. Find a way in, keep them alive and bring them home.';
    s.tone = 'defensive';
  }
  for (const p of s.places) fillDialogue(s, p, 0);
  return s;
}

/** Re-roll the brief and all unlocked dialogue, keeping the beats. */
export function rerollStory(s: StudioState, seed = Math.floor(Math.random() * 1e6) + 1): void {
  s.seed = seed;
  const brief = missionBrief(s, seed);
  s.title = brief.title; s.premise = brief.premise; s.intro = brief.intro; s.tone = brief.tone;
  for (const p of s.places) {
    if (p.locked || p.kind !== 'goal') continue;
    p.message = '';
    p.dialogue = {};
    fillDialogue(s, p, 1);
  }
}

/** Re-roll one beat's details while keeping it in place. */
export function rerollBeat(s: StudioState, p: StudioPlace, seed = Math.floor(Math.random() * 1e6) + 1): void {
  if (p.kind !== 'goal') return;
  const rng = new Rng(seed);
  const beat = beatInfoFor(p).id;
  p.name = PLACE_NAMES[beat][rng.int(0, PLACE_NAMES[beat].length - 1)];
  for (let n = 2; s.places.some((q) => q.id !== p.id && q.name.toLowerCase() === p.name.toLowerCase()); n++) p.name = `${PLACE_NAMES[beat][rng.int(0, PLACE_NAMES[beat].length - 1)]} ${n}`;
  p.stamp = BEAT_STAMPS[beat][rng.int(0, BEAT_STAMPS[beat].length - 1)];
  p.radius = Math.round(BEAT_INFO[beat].radius * (0.85 + rng.next() * 0.3) / 16) * 16;
  p.guards = Math.max(0, Math.round(BEAT_INFO[beat].guards * (0.7 + rng.next() * 0.7)));
  p.message = ''; p.dialogue = {};
  fillDialogue(s, p, rng.int(1, 5));
}

/** Deep copy of a mission draft for A/B/C variants. */
export function cloneStudio(s: StudioState): StudioState {
  return JSON.parse(JSON.stringify(s)) as StudioState;
}

export interface BeatSurvey {
  id: string; name: string; beat: BeatKind; label: string; color: string; category: BeatInfo['category'];
  seconds: number; intensity: number; optional: boolean;
}

export interface MissionSurvey {
  beats: BeatSurvey[];
  seconds: number;
  minutes: number;
  mix: Record<BeatInfo['category'], number>;
  warnings: string[];
}

/** Rough playtime, category mix, intensity and warnings for the survey/pacing view. */
export function missionSurvey(s: StudioState): MissionSurvey {
  const route = studioRoute(s);
  const beats: BeatSurvey[] = [];
  const mix: Record<BeatInfo['category'], number> = { combat: 0, traverse: 0, explore: 0, story: 0, hub: 0 };
  let seconds = 0;
  let prev: StudioPlace | null = null;
  for (const p of route) {
    let t = 0;
    if (prev) {
      const dist = Math.hypot(p.x - prev.x, p.y - prev.y);
      t += (dist * 1.15) / 224;
    }
    const b = p.kind === 'start' ? { id: 'traverse' as BeatKind, label: 'Start', color: '#8fe0ff', category: 'traverse' as const, intensity: 1 } : p.kind === 'exit' ? { id: 'traverse' as BeatKind, label: 'Exit', color: '#8fcf98', category: 'traverse' as const, intensity: 1 } : p.kind === 'enemy' ? { id: 'assault' as BeatKind, label: 'Enemy', color: '#e0524a', category: 'combat' as const, intensity: 3 } : beatInfoFor(p);
    if (p.kind === 'goal') {
      const g = effectiveGuards(s, p);
      switch (p.goal) {
        case 'hold': t += p.hold + g * 4; break;
        case 'clear': t += 12 + g * 9; break;
        case 'capture': t += 18 + g * 8; break;
        case 'destroy': t += 14 + g * 7; break;
        case 'protect': t += 26 + g * 7; break;
        case 'reach': t += p.beat === 'explore' ? 24 : p.beat === 'hub' ? 14 : p.beat === 'story' ? 12 : 6; break;
      }
    } else if (p.kind === 'enemy') t += 18;
    t = Math.round(t);
    seconds += t;
    const category = p.kind === 'goal' ? beatInfoFor(p).category : b.category;
    mix[category] += t;
    beats.push({ id: p.id, name: p.name, beat: b.id, label: b.label, color: b.color, category, seconds: t, intensity: b.intensity, optional: !!p.optional });
    prev = p;
  }
  const warnings: string[] = [];
  const main = route.filter((p) => !p.optional);
  if (!main.some((p) => p.kind === 'start')) warnings.push('No player start placed.');
  if (!main.some((p) => p.kind === 'goal')) warnings.push('No objective beat placed.');
  if (!main.some((p) => p.kind === 'exit')) warnings.push('No extraction point placed.');
  for (let i = 1; i < main.length; i++) {
    const a = main[i - 1], b = main[i];
    const gap = (Math.hypot(b.x - a.x, b.y - a.y) * 1.15) / 224;
    if (gap > 25) warnings.push(`${Math.round(gap)} s walk between ${a.name} and ${b.name}: consider a traverse or story beat between them.`);
  }
  for (let i = 1; i < main.length; i++) {
    if (main[i - 1].goal === 'hold' && main[i].goal === 'hold') warnings.push('Two hold/defend beats back to back: add breathing room before the next one.');
  }
  const mainGoals = main.filter((p) => p.kind === 'goal');
  if (mainGoals.length && !mainGoals.some((p) => p.beat === 'story' || p.dialogue?.approach || p.message)) warnings.push('No story/dialogue beat on the main route.');
  const optional = route.filter((p) => p.optional).length;
  if (optional > mainGoals.length) warnings.push('More optional beats than main beats: the mission may feel diffuse.');
  if (!s.title?.trim() || !s.premise?.trim()) warnings.push('Mission brief has no title or premise yet.');
  return { beats, seconds, minutes: Math.max(1, Math.round(seconds / 60)), mix, warnings };
}

export const beatSuggestedNames = (beat: BeatKind): string[] => PLACE_NAMES[beat];


/** The derived graph with the mapper's flowchart edits laid over it. */
export function applyFlow(g: MissionGraph, flow?: FlowEdits): MissionGraph {
  if (!flow) return g;
  const gone = new Set(flow.removed);
  const stages: Stage[] = g.stages.filter((st) => !gone.has(st.id)).map((st) => ({ ...st, ...JSON.parse(JSON.stringify(flow.stages[st.id] ?? {})), id: st.id }));
  stages.push(...flow.added.map((st) => JSON.parse(JSON.stringify(st)) as Stage));
  const ids = new Set(stages.map((st) => st.id));
  // (A way to a stage that is gone is dropped.)
  for (const st of stages) st.transitions = st.transitions.filter((t) => t.to === 'victory' || t.to === 'defeat' || ids.has(t.to));
  return { ...g, stages, start: ids.has(g.start) ? g.start : stages[0]?.id ?? g.start };
}

const FLOW_FIELDS = ['title', 'messages', 'objectives', 'actions', 'gates', 'transitions', 'x', 'y'] as const;

/**
 * Takes what was changed in the flowchart: a stage field that differs from what the route makes is kept, a stage the
 * route does not have is kept whole, and a route stage that is gone stays gone.
 */
export function reconcileFlow(s: StudioState, graph: MissionGraph): void {
  const base = deriveMission(s);
  const mine = new Map(base.stages.map((st) => [st.id, st]));
  const flow: FlowEdits = { stages: {}, added: [], removed: [] };
  for (const st of graph.stages) {
    const was = mine.get(st.id);
    if (!was) { flow.added.push(JSON.parse(JSON.stringify(st))); continue; }
    const diff: Record<string, unknown> = {};
    for (const f of FLOW_FIELDS) if (JSON.stringify(st[f] ?? null) !== JSON.stringify(was[f] ?? null)) diff[f] = JSON.parse(JSON.stringify(st[f] ?? null));
    if (Object.keys(diff).length) flow.stages[st.id] = diff as Partial<Stage>;
  }
  const kept = new Set(graph.stages.map((st) => st.id));
  for (const id of mine.keys()) if (!kept.has(id)) flow.removed.push(id);
  if (Object.keys(flow.stages).length || flow.added.length || flow.removed.length) s.flow = flow; else delete s.flow;
}

/** Where an objective's attack waves appear: the spot chosen for them, else a way off to the west of the objective. */
export function waveSource(p: StudioPlace): [number, number] {
  return p.waveFrom ?? [p.x - Math.max(p.radius * 0.9, 640), p.y];
}

/** Where an objective's guards are spawned: off to one side of its centre (a guard group stands at its own spot). */
export function guardSpawn(p: StudioPlace): [number, number] {
  return p.kind === 'goal' ? [p.x + p.radius * 0.38, p.y - p.radius * 0.22] : [p.x, p.y];
}

export interface EnemyPreset { id: string; label: string; hint: string; units: LoadoutUnit[] }
const ENEMY_PRESET_LIST: EnemyPreset[] = [
  { id: 'patrol', label: 'Patrol', hint: 'A few light troops: a nuisance on the road', units: [{ unit: 'metropolice', count: 6 }] },
  { id: 'squad', label: 'Combine squad', hint: 'A standard squad of soldiers with some AR2s', units: [{ unit: 'combine', count: 8 }, { unit: 'unit_combine_ar2', count: 3 }] },
  { id: 'elite', label: 'Elite team', hint: 'Elites with snipers behind them', units: [{ unit: 'combine_elite', count: 4 }, { unit: 'unit_combine_sniper', count: 2 }] },
  { id: 'armour', label: 'Hunters', hint: 'Armour: hunters with manhacks', units: [{ unit: 'unit_hunter', count: 2 }, { unit: 'unit_manhack', count: 6 }] },
  { id: 'strider', label: 'Strider', hint: 'A strider with an escort', units: [{ unit: 'unit_strider', count: 1 }, { unit: 'combine', count: 6 }] },
  { id: 'horde', label: 'Zombie horde', hint: 'A big crowd of zombies with fast ones in front', units: [{ unit: 'zombie', count: 24 }, { unit: 'fastzombie', count: 8 }] },
  { id: 'poison', label: 'Poison pack', hint: 'Poison zombies with headcrabs', units: [{ unit: 'poisonzombie', count: 3 }, { unit: 'zombie', count: 12 }, { unit: 'headcrab', count: 10 }] },
  { id: 'headcrabs', label: 'Headcrabs', hint: 'A scuttling pack of headcrabs', units: [{ unit: 'headcrab', count: 12 }] },
  { id: 'antlions', label: 'Antlion swarm', hint: 'A swarm of antlions with workers', units: [{ unit: 'unit_antlion', count: 20 }, { unit: 'unit_antlionworker', count: 6 }] },
  { id: 'guards', label: 'Antlion guards', hint: 'Two guards with antlions around them', units: [{ unit: 'unit_antlionguard', count: 2 }, { unit: 'unit_antlion', count: 10 }] },
];
/** Hostile groups to drop on the map, each made of real game units (a preset naming a unit the catalog lacks is left out). */
export const ENEMY_PRESETS: EnemyPreset[] = ENEMY_PRESET_LIST.filter((p) => p.units.every((u) => UNITS.some((x) => x.id === u.unit)));
/** A preset's units as a fresh roster. */
export const presetRoster = (p: EnemyPreset): LoadoutUnit[] => p.units.map((u) => ({ ...u }));
