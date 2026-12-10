import { describe, expect, it } from 'vitest';
import { addGoal, areaObjectives, areaZone, defaultMissionOptions, draftMission, generateMissionLayout, missionTerritorySettings, planMission } from '../src/gen/missionLayout.ts';
import { addPoint, recipeAreas, shiftTerritorySettings } from '../src/gen/missionPoints.ts';
import { SET_PIECES, applySetPiece, checkSetPieces, pieceFromArea, retargetGoal } from '../src/gen/missionSetPieces.ts';
import { proveMission } from '../src/gen/missionGuide.ts';
import { isConvexCcw } from '../src/gen/missionZones.ts';

/** What the dialog does: add the point, move the territory settings with it, then make it the set piece. */
const drop = (pieceId: string, seed = 5) => {
  const o = { ...defaultMissionOptions(), seed };
  const areas = recipeAreas(o, 'assault');
  let st = missionTerritorySettings(areas);
  const mid: [number, number] = [(areas[1].center[0] + areas[2].center[0]) / 2 + 600, (areas[1].center[1] + areas[2].center[1]) / 2 + 600];
  const piece = SET_PIECES.find((p) => p.id === pieceId)!;
  const at = addPoint(o, areas, mid, piece.template);
  st = shiftTerritorySettings(st, at, 1);
  applySetPiece(o, areas, st, at, piece);
  return { o, areas, st, at, piece };
};

describe('set pieces', () => {
  it('every built-in piece names a point type, size and shape that exist', () => {
    expect(checkSetPieces()).toEqual([]);
    expect(new Set(SET_PIECES.map((p) => p.id)).size).toBe(SET_PIECES.length);
  });

  it('each piece makes the point what it says: role, place, briefing, an outline of its size and shape, sides', () => {
    for (const piece of SET_PIECES) {
      const { areas, st, at } = drop(piece.id);
      const a = areas[at];
      expect(a.fixedRole).toBe(true);
      if (piece.place) expect(a.place).toBe(piece.place);
      if (piece.briefing) expect(a.goal?.briefing).toBe(piece.briefing);
      if (piece.guards !== undefined) expect(a.goal?.guards).toBe(piece.guards);
      expect(areaObjectives(a).length).toBeGreaterThan(0);
      const poly = st.polys![at];
      expect(isConvexCcw(poly)).toBe(true);
      if (piece.sides) expect(Object.keys(st.overrides).filter((k) => k.startsWith(at + ':')).length).toBe(poly.length);
    }
  });

  it('a route with a piece dropped in still plans, builds, and passes the proof; the objective zone clears its landmark', () => {
    for (const piece of SET_PIECES) {
      const { o, areas, st, at } = drop(piece.id);
      const plan = planMission(o, areas, { ...missionTerritorySettings(areas, st), polys: st.polys });
      const polys = plan.territories.territories.map((t) => t.poly);
      const proof = proveMission(o, areas, polys, draftMission(o, plan));
      expect(proof.items.slice(0, 3).filter((i) => !i.ok).map((i) => piece.id + ': ' + i.text)).toEqual([]);
      expect(generateMissionLayout(o, plan).mission.stages.length).toBeGreaterThan(3);
      expect(areaZone(areas[at], polys[at])).toBeGreaterThan(0);
    }
  });

  it('a piece kept from an area carries its goal and place, and its names follow the area it lands on', () => {
    const o = { ...defaultMissionOptions(), seed: 5 };
    const areas = recipeAreas(o, 'rescue');
    const src = areas.findIndex((a) => a.goal?.targets?.length);
    expect(src).toBeGreaterThan(0);
    areas[src].place = 'barracks';
    const kept = pieceFromArea(areas, src, '  Prison  ', [[0, 0], [1000, 0], [1000, 1000], [0, 1000]]);
    expect(kept).toMatchObject({ custom: true, label: 'Prison', icon: '⭐', place: 'barracks', size: expect.any(String) });
    // dropped on another route, as the third point
    const o2 = { ...defaultMissionOptions(), seed: 7 };
    const dest = recipeAreas(o2, 'assault');
    const st = missionTerritorySettings(dest);
    const at = addPoint(o2, dest, [0, 0], 'checkpoint');
    applySetPiece(o2, dest, shiftTerritorySettings(st, at, 1), at, kept);
    const g = dest[at].goal!;
    const want = 'a' + (at + 1) + '_';
    expect((g.targets ?? []).every((t) => t.name.startsWith(want))).toBe(true);
    expect((g.objectives ?? []).filter((x) => x.target).every((x) => x.target!.startsWith(want))).toBe(true);
    // the kept piece does not share objects with the area it came from
    g.guards = 99;
    expect(kept.goal!.guards).not.toBe(99);
  });

  it('retargetGoal moves area numbers in targets, objectives and events and leaves other names alone', () => {
    const goal = addGoalCopy();
    const moved = retargetGoal(goal, 'a9');
    expect(moved.targets![0].name).toBe('a9_t1');
    expect(moved.objectives!.find((o) => o.target)!.target).toBe('a9_t1');
    expect(moved.events![0].target).toBe('a9_wave_2');
    expect(moved.events![1].target).toBe('someone');
    expect(goal.targets![0].name).toBe('a4_t1');   // the original is untouched
  });
});

function addGoalCopy() {
  const o = { ...defaultMissionOptions(), seed: 5 };
  const areas = recipeAreas(o, 'assault');
  addGoal(o, areas, 3, 'protect');   // area 3 becomes a4_...
  const g = areas[3].goal!;
  g.events = [{ id: 'e1', when: 'finish', delay: 0, kind: 'disable', target: 'a4_wave_2' }, { id: 'e2', when: 'start', delay: 0, kind: 'enable', target: 'someone' }];
  return g;
}
