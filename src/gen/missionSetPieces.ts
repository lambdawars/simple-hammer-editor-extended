/**
 * Set pieces: ready-made places to drop onto the plan, like the prefabs of other level editors. A set piece is a point type
 * with its goals, a kind of place, a size and shape, what its sides are made of and a line of briefing, all chosen together so
 * it looks and plays like what its name says. You can also keep any area you have built as a set piece of your own.
 */
import { addGoal, areaId, areaObjectives, planMission, type AreaGoal, type GoalPreset, type MissionArea, type MissionOptions } from './missionLayout.ts';
import { POINT_TEMPLATES, applyTemplate } from './missionPoints.ts';
import { ZONE_SIZES, ZONE_SHAPES, sideKinds, zonePoly, zoneSizeOf, type ZoneShape, type ZoneSides, type ZoneSize } from './missionZones.ts';
import type { TerritorySettings } from './battlefield.ts';
import { missionTerritorySettings } from './missionLayout.ts';

type Pt = [number, number];

export interface SetPiece {
  id: string; label: string; icon: string; hint: string;
  /** The point type it is built from (see POINT_TEMPLATES). */
  template: string;
  place?: string; size?: ZoneSize; shape?: ZoneShape; sides?: ZoneSides;
  /** Goals added to the template's (clear, capture, hold, ...), and a number of guards. */
  goals?: GoalPreset[]; guards?: number;
  briefing?: string;
  /** Set for a piece the user kept: the whole goal of the area it came from. */
  goal?: AreaGoal;
  custom?: boolean;
}

export const SET_PIECES: SetPiece[] = [
  { id: 'checkpoint', label: 'Checkpoint', icon: '🚧', hint: 'A road barricade with guards: take it to open the way', template: 'capture', place: 'crossroads', size: 'small', shape: 'wide', sides: 'rubble', guards: 5, briefing: 'A checkpoint blocks the road. Take it.' },
  { id: 'prison', label: 'Prison yard', icon: '⛓', hint: 'Walled yard with guards and prisoners to get out alive', template: 'rescue', place: 'barracks', size: 'medium', shape: 'square', sides: 'walled', briefing: 'The prisoners are held in the yard. Get them out alive.' },
  { id: 'nest', label: 'Sniper nest', icon: '🎯', hint: 'A tower with a few guards and a target on top', template: 'destroy', place: 'tower', size: 'small', shape: 'round', sides: 'open', guards: 3, briefing: 'A sniper has the road covered. Take the tower out.' },
  { id: 'depot', label: 'Supply depot', icon: '📦', hint: 'A walled storehouse with something to blow up', template: 'destroy', place: 'depot', size: 'medium', shape: 'wide', sides: 'walled', briefing: 'The enemy keeps its supplies here. Destroy them.' },
  { id: 'laststand', label: 'Last stand', icon: '🛡', hint: 'A bunker on open ground to hold against waves', template: 'hold', place: 'bunker', size: 'large', shape: 'round', sides: 'rubble', briefing: 'Dig in at the bunker. They are coming.' },
  { id: 'barn', label: 'Farm raid', icon: '🏡', hint: 'A walled farmhouse yard full of guards', template: 'compound', place: 'farmhouse', size: 'medium', shape: 'corner', sides: 'walled', guards: 7, briefing: 'The farm is a strongpoint. Clear it.' },
];

/**
 * Turns area `index` into the set piece: its point type and goals, its place, its size and shape (kept as an outline of its own
 * in `st`), its sides and its briefing. The area must already exist (addPoint made it).
 */
export function applySetPiece(opts: MissionOptions, areas: MissionArea[], st: TerritorySettings, index: number, piece: SetPiece): void {
  const a = areas[index];
  if (piece.goal) {
    // a kept area: its role and its whole goal, with the names that carry an area number pointed at this area
    const tpl = POINT_TEMPLATES.find((t) => t.id === piece.template);
    if (tpl) a.role = tpl.role;
    a.goal = retargetGoal(piece.goal, areaId(index));
  } else {
    applyTemplate(opts, areas, index, piece.template);
    for (const g of piece.goals ?? []) addGoal(opts, areas, index, g);
    if (piece.guards !== undefined) (a.goal ??= {}).guards = piece.guards;
    if (piece.briefing) (a.goal ??= {}).briefing = piece.briefing;
  }
  a.fixedRole = true;
  if (piece.place) { a.place = piece.place; delete a.placeAuto; }
  if (piece.size || piece.shape) {
    const poly = zonePoly(a.center, piece.shape ?? 'square', piece.size ?? 'medium');
    st.polys = { ...(st.polys ?? {}), [index]: poly };
    for (const key of Object.keys(st.overrides)) if (key.startsWith(index + ':')) delete st.overrides[key];
  }
  if (piece.sides) {
    // the sides need the roads: plan once, and make every side that is not a gate what the piece asks for
    try {
      const plan = planMission(opts, areas, { ...missionTerritorySettings(areas, st), polys: st.polys });
      const t = plan.territories.territories[index], ends = plan.territories.roads.flatMap((l) => [l[0], l[l.length - 1]] as Pt[]);
      sideKinds(t.poly, ends, piece.sides, (opts.size * 128) / 16384).forEach((kind, j) => (st.overrides[index + ':' + j] = kind));
    } catch { /* the plan could not be made: the sides stay as generated */ }
  }
}

/** A goal with every name that carries an area number (a4_t1, a4_wave_1) moved to another area. */
export function retargetGoal(goal: AreaGoal, id: string): AreaGoal {
  const g: AreaGoal = JSON.parse(JSON.stringify(goal));
  const fix = (s: string | undefined) => (s ? s.replace(/^a\d+_/, id + '_') : s);
  for (const o of g.objectives ?? []) if (o.target) o.target = fix(o.target);
  for (const e of g.events ?? []) if (e.target) e.target = fix(e.target);
  for (const t of g.targets ?? []) t.name = fix(t.name)!;
  return g;
}

/** Keeps an area as a set piece of your own: what it asks of the player and what kind of place it is. */
export function pieceFromArea(areas: MissionArea[], index: number, label: string, poly?: Pt[]): SetPiece {
  const a = areas[index];
  const template = POINT_TEMPLATES.find((t) => t.role === a.role)?.id ?? 'capture';
  return {
    id: 'custom_' + Math.floor(Math.random() * 1e9).toString(36), label: label.trim() || 'My set piece', icon: '⭐', hint: 'Kept from your own plan', template, custom: true,
    ...(a.place ? { place: a.place } : {}), ...(poly ? { size: zoneSizeOf(poly) } : {}),
    goal: a.goal ? JSON.parse(JSON.stringify(a.goal)) : { objectives: areaObjectives(a) },
  };
}

/** Sizes and shapes the built-in pieces use must exist. */
export const checkSetPieces = (): string[] => SET_PIECES.flatMap((p) => [
  !POINT_TEMPLATES.some((t) => t.id === p.template) ? p.id + ': no point type ' + p.template : '',
  p.size && !ZONE_SIZES[p.size] ? p.id + ': no size ' + p.size : '',
  p.shape && !ZONE_SHAPES[p.shape] ? p.id + ': no shape ' + p.shape : '',
]).filter(Boolean);

