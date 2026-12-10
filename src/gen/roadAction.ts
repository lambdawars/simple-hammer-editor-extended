import { Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import type { MapEntity, VmfDocument } from '../vmf/map.ts';
import { ROAD_STYLES, buildRoads, kerbWidth, keepJoined, offsetLine, roadEntityNode, roadLine, roadOf, setRoadSolids, type RoadSpec } from './roads.ts';
import { dab, readDisp, setGroundMaterial, vertexPos, writeRows, type Disp } from '../edit/terrain.ts';
import { writeBlendRows } from '../edit/multiblend.ts';
import { streetBlend, terrainGoal, terrainReach } from './streetTerrain.ts';
import { groundReach, groundTarget } from './streetGround.ts';

/**
 * Levels the terrain under roads (see `streetGround.ts`): their streets, kerbs, pavements and banks end up at the
 * height of the centre line, and the ground grades back towards its old height beyond them. Done once per road
 * when it is drawn, or by the road panel's button (the grade creeps a little each time it is repeated). Part of the
 * caller's undo step. Returns how many terrain patches changed.
 */
export function shapeGround(editor: Editor, roads: RoadSpec[]): number {
  const shaped = roads.filter((r) => r.points.length >= 2);
  const box = groundReach(shaped);
  if (!box) return 0;
  const disps = editor.doc.allSolids().filter((s) => s.isDisplacement).map(readDisp).filter((d): d is Disp => !!d)
    .filter((d) => d.bounds.max.x >= box[0] && d.bounds.min.x <= box[2] && d.bounds.max.y >= box[1] && d.bounds.min.y <= box[3]);
  if (!disps.length) return 0;
  const goal = groundTarget(shaped);
  const end = editor.history.begin('Shape ground along roads', disps.map((d) => d.solid));
  let changed = 0;
  for (const d of disps) {
    let touched = false;
    for (let i = 0; i < d.size * d.size; i++) {
      const p = vertexPos(d, i);
      const g = goal(p.x, p.y);
      if (!g) continue;
      const nz = d.normals[i * 3 + 2] || 1;
      const move = ((g.z - p.z) * g.w) / nz;
      if (Math.abs(move) < 0.05) continue;
      d.dists[i] += move;
      touched = true;
    }
    if (!touched) continue;
    writeRows(d.node, 'distances', d.size, 1, d.dists);
    d.solid.reload();
    changed++;
  }
  end();
  return changed;
}

/**
 * Paints the terrain's second texture (dirt, mud, ...) along a road: a worn verge along both outer edges,
 * or the whole width under a dirt track. One undo step. Returns how many terrain patches changed.
 */
export function blendRoadIntoGround(editor: Editor, road: RoadSpec): number {
  const disps = editor.doc.allSolids().filter((s) => s.isDisplacement).map(readDisp).filter((d): d is Disp => !!d);
  if (!disps.length) return 0;
  const line = roadLine(road);
  const st = ROAD_STYLES[road.style];
  const edge = road.width / 2 + ((road.kerbs ?? st.kerb) ? kerbWidth(road) : 0) + road.pavement;
  // Terrain vertices are 64 apart, so the dabs must be wide enough to catch two rows of them.
  const passes: [number, number, number][] = st.kerb ? [[edge + 48, 128, 0.75], [-edge - 48, 128, 0.75]] : [[0, edge + 64, 0.9]];
  const touched = new Set<Disp>();
  const end = editor.history.begin('Blend road into ground', disps.map((d) => d.solid));
  for (const [offset, radius, strength] of passes) {
    const pts = offsetLine(line, offset);
    for (let i = 0; i + 1 < pts.length; i++) {
      const n = Math.max(1, Math.ceil(pts[i].distanceTo(pts[i + 1]) / (radius * 0.4)));
      for (let k = 0; k <= n; k++) {
        const p = pts[i].clone().lerp(pts[i + 1], k / n);
        for (const d of dab(disps, new Vector3(p.x, p.y, 0), { mode: 'paint', radius, strength })) touched.add(d);
      }
    }
  }
  for (const d of touched) d.solid.reload();
  end();
  editor.changed();
  return touched.size;
}

/**
 * Lays streets that lie in the terrain (`surface: 'terrain'`): the patches under them become the street's MultiBlend
 * material (road, road edge, pavement and lawn layers; a patch's earlier paint is dropped), their vertices are set
 * to the road bed, the pavement level and the lawn, and the layers are painted by distance from the centre line. Part
 * of the caller's undo step. Returns how many patches changed (0: no terrain under the streets).
 */
export function shapeTerrainStreets(editor: Editor, roads: RoadSpec[]): number {
  const mine = roads.filter((r) => r.surface === 'terrain' && r.points.length >= 2);
  const box = terrainReach(mine);
  if (!box) return 0;
  const disps = editor.doc.allSolids().filter((s) => s.isDisplacement).map(readDisp).filter((d): d is Disp => !!d)
    .filter((d) => d.bounds.max.x >= box[0] && d.bounds.min.x <= box[2] && d.bounds.max.y >= box[1] && d.bounds.min.y <= box[3]);
  if (!disps.length) return 0;
  const blend = streetBlend(mine[0]);
  const end = editor.history.begin('Lay streets in terrain', disps.map((d) => d.solid));
  let changed = 0;
  for (const d of disps) {
    const goal = terrainGoal(mine, d.step);
    const goals = Array.from({ length: d.size * d.size }, (_, i) => { const p = vertexPos(d, i); return goal(p.x, p.y); });
    if (!goals.some((g) => g && g.w >= 1)) continue;
    // Streets are painted with their own blend; paint from another blend means something else, so it starts again.
    const side = d.solid.sides.find((sd) => sd.dispinfo);
    if (side && side.material.toUpperCase() !== blend) { d.blend.fill(0); setGroundMaterial(d, blend, true); }
    for (let i = 0; i < d.size * d.size; i++) {
      const g = goals[i];
      if (!g) continue;
      const p = vertexPos(d, i);
      const nz = d.normals[i * 3 + 2] || 1;
      d.dists[i] += ((g.z - p.z) * g.w) / nz;
      if (g.w >= 1) { d.blend[i * 4] = g.weights[0]; d.blend[i * 4 + 1] = g.weights[1]; d.blend[i * 4 + 2] = g.weights[2]; d.blend[i * 4 + 3] = 1; }
    }
    writeRows(d.node, 'distances', d.size, 1, d.dists);
    writeBlendRows(d.node, d.size, d.blend);
    d.solid.reload();
    changed++;
  }
  end();
  return changed;
}

/** Road entities in document order, with their definitions. */
export function roadEntities(doc: VmfDocument): { entity: MapEntity; road: RoadSpec }[] {
  const out: { entity: MapEntity; road: RoadSpec }[] = [];
  for (const e of doc.entities) {
    const road = roadOf(e);
    if (road) out.push({ entity: e, road });
  }
  return out;
}

/**
 * Rebuilds every road (crossings depend on all of them), optionally adding new roads or replacing one road's
 * definition; roads that ended on the replaced road's centre line (T junctions) move with it. One undo step.
 * Returns the first new road's entity, if any.
 */
export function rebuildRoads(editor: Editor, label: string, change: { add?: RoadSpec | RoadSpec[]; replace?: [MapEntity, RoadSpec]; shape?: boolean } = {}): MapEntity | null {
  const doc = editor.doc;
  const existing = roadEntities(doc);
  let specs = existing.map((r) => (change.replace && r.entity === change.replace[0] ? change.replace[1] : r.road));
  const replaced = change.replace ? existing.findIndex((r) => r.entity === change.replace![0]) : -1;
  if (replaced >= 0) specs = keepJoined(specs, replaced, existing[replaced].road);
  const added = change.add ? (Array.isArray(change.add) ? change.add : [change.add]) : [];
  specs.push(...added);
  let created: MapEntity | null = null;
  editor.history.group(label, () => {
    const fresh = [...added, ...(change.replace ? [change.replace[1]] : [])];
    shapeTerrainStreets(editor, fresh);
    if (change.shape) shapeGround(editor, fresh.filter((r) => r.surface !== 'terrain'));
    const solids = buildRoads(doc, specs);
    const end = editor.history.begin('Rebuild roads', [], existing.map((r) => r.entity));
    existing.forEach((r, i) => {
      setRoadSolids(r.entity.node, specs[i], solids[i]);
      r.entity.reload();
    });
    end();
    added.forEach((road, k) => {
      const e = doc.addEntity(roadEntityNode(doc, road, solids[existing.length + k]));
      editor.history.added('Add road', [], [e]);
      created ??= e;
    });
  });
  editor.changed();
  return created;
}
