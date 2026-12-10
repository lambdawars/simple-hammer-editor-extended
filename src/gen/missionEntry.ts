/**
 * Ways into the mission designer other than a ready route: a mission put on the sketch already made, or on a finished map that
 * is open in the editor. In both the layout is not made here, so the plan only has to know the frame it lives in. The plan's
 * coordinates are centred on the middle of the frame: for a sketch that is the world's origin (a generated sketch is centred
 * there), for a map it is the middle of what is built, which `center` records in world units.
 */
import { SKETCH_CELL, type Sketch, type SketchMarker } from './sketch.ts';
import { missionMarkers, type MissionOptions, type MissionPlan } from './missionLayout.ts';
import type { Condition, MissionGraph } from '../lw/mission.ts';

type Pt = [number, number];

export interface BaseFrame {
  kind: 'sketch' | 'map';
  /** The size in cells. */
  w: number; h: number;
  /** World position of the plan's origin: zero for a sketch. */
  center: Pt;
}

export const frameFromSketch = (s: { w: number; h: number }): BaseFrame => ({ kind: 'sketch', w: s.w, h: s.h, center: [0, 0] });

/** The frame that holds a map's built area (world units) with a margin: even cell counts, the middle snapped to a grid step. */
export function frameFromExtent(minX: number, minY: number, maxX: number, maxY: number, margin = 512): BaseFrame {
  const C = SKETCH_CELL, even = (v: number) => Math.max(32, Math.ceil(v / C / 2) * 2);
  return {
    kind: 'map', w: even(maxX - minX + margin * 2), h: even(maxY - minY + margin * 2),
    center: [Math.round((minX + maxX) / 2 / 64) * 64, Math.round((minY + maxY) / 2 / 64) * 64],
  };
}

/** Puts the frame's size into the options (the playable part is the whole frame). */
export function applyFrame(opts: MissionOptions, f: BaseFrame): void {
  opts.width = f.w; opts.height = f.h; opts.size = Math.max(f.w, f.h);
}

/** The mission's markers in the cells of a sketch of the frame's size (the plan works in a square of `size` cells). */
export function markersForSketch(opts: MissionOptions, plan: MissionPlan, f: BaseFrame): SketchMarker[] {
  const ox = (opts.size - f.w) / 2, oy = (opts.size - f.h) / 2, r2 = (v: number) => Math.round(v * 100) / 100;
  return missionMarkers(opts, plan).map((m) => ({ ...m, x: r2(m.x - ox), y: r2(m.y - oy) }));
}

/** A copy of the sketch with the mission's markers and draft flowchart; an earlier application of the tool is replaced. */
export function applyMissionToSketch(sketch: Sketch, markers: SketchMarker[], mission: MissionGraph): Sketch {
  const keep = sketch.missionFrom !== undefined ? sketch.markers.slice(0, sketch.missionFrom) : sketch.markers;
  return { ...sketch, markers: [...keep, ...markers.map((m) => ({ ...m, ...(m.params ? { params: { ...m.params } } : {}) }))], missionFrom: keep.length, missionDraft: mission as Sketch['missionDraft'] };
}

/** World position of cell (0, 0) of the virtual square sketch the plan's markers are in, for a map's frame. */
export const mapShift = (opts: MissionOptions, f: BaseFrame): Pt => {
  const half = (opts.size * SKETCH_CELL) / 2;
  return [f.center[0] - half, f.center[1] - half];
};

/** A copy of the flowchart with every arrival box moved by (dx, dy): the plan's coordinates become a map's world coordinates. */
export function translateMission(g: MissionGraph, dx: number, dy: number): MissionGraph {
  const out: MissionGraph = JSON.parse(JSON.stringify(g));
  const move = (c: Condition): void => {
    if (c.kind === 'reach' && c.area) c.area = [c.area[0] + dx, c.area[1] + dy, c.area[2] + dx, c.area[3] + dy];
    else if (c.kind === 'all') c.conditions.forEach(move);
  };
  for (const s of out.stages) for (const t of s.transitions) move(t.condition);
  return out;
}
