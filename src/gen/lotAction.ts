import { Vector2 } from 'three';
import type { Editor } from '../editor.ts';
import type { MapEntity } from '../vmf/map.ts';
import { groundAt } from '../edit/pathPins.ts';
import type { BuildingOptions } from './buildings.ts';
import { BLOCK_KEY, blockOf, newBlockUid, type BlockSpec } from './buildingStore.ts';
import { applyBlock, regenerateBlock } from './buildingAction.ts';
import { roadEntities } from './roadAction.ts';
import { encodeCuts } from './sketchShapes.ts';
import { layLots, nearestFrontage, type Lot, type LotKind, type LotOptions } from './streetLots.ts';
import { splitAngle } from './turn.ts';

/**
 * Houses on lots along streets. A lot is a stretch of the street's frontage with a width and a depth; a house on it
 * is a block (see `buildingStore.ts`) whose footprint is the lot, turned to follow the street and given the street in
 * front of it as a cut, so its front wall faces the pavement. Blocks already on a lot keep it from getting another.
 */

const COMMON = { alleys: false, roofProps: true, weathering: 0.5, detail: 2 as const, quality: 'high' as const, roofs: 'mixed' as const, towers: true, annexes: true };

/** What a lot of each kind builds. */
export function lotBuilding(kind: LotKind): Omit<BuildingOptions, 'seed'> {
  if (kind === 'townhouse') return { ...COMMON, architecture: 'mixed', minFloors: 3, maxFloors: 4, courtyards: false, layout: 'single' };
  return { ...COMMON, architecture: 'village', minFloors: 1, maxFloors: 1, furnish: 'full', interiorLights: true, cutHeight: 112, courtyards: true, layout: 'house' };
}

/**
 * A block's footprint (the nearest quarter turn) and fine angle for a rectangle `along` × `across` whose long axis
 * runs in the direction `tangent`, centred on `centre`.
 */
export function turnedFootprint(centre: Vector2, tangent: Vector2, along: number, across: number): Pick<BlockSpec, 'rect' | 'angle'> {
  const heading = (Math.atan2(tangent.y, tangent.x) * 180) / Math.PI;
  const { quarter, fine } = splitAngle(heading);
  const [w, h] = quarter % 180 ? [across, along] : [along, across];
  const x0 = Math.round(centre.x - w / 2), y0 = Math.round(centre.y - h / 2);
  return { rect: { x0, y0, x1: x0 + Math.round(w), y1: y0 + Math.round(h) }, angle: fine };
}

/** Blocks that stand where a lot would go: centres inside the lot's outline, or a block's footprint holding the lot's centre. */
function taken(editor: Editor, lot: Lot): boolean {
  for (const e of editor.doc.entities) {
    if (!e.get(BLOCK_KEY)) continue;
    const b = blockOf(e);
    if (!b) continue;
    const r = b.rect, pad = 48;
    if (lot.centre.x > r.x0 - pad && lot.centre.x < r.x1 + pad && lot.centre.y > r.y0 - pad && lot.centre.y < r.y1 + pad) return true;
  }
  return false;
}

/** The lots a road would get with these options, without the ones that already have a block. */
export function lotsOfRoad(editor: Editor, entity: MapEntity, o: LotOptions): { lots: Lot[]; taken: number } {
  const roads = roadEntities(editor.doc);
  const index = roads.findIndex((r) => r.entity === entity);
  if (index < 0) return { lots: [], taken: 0 };
  const all = layLots(roads.map((r) => r.road), [index], o);
  const free = all.filter((l) => !taken(editor, l));
  return { lots: free, taken: all.length - free.length };
}

/** Builds a house on each free lot of the road (one undo step). Returns how many it built and how many lots were taken. */
export function layHouses(editor: Editor, entity: MapEntity, o: LotOptions, seed = Date.now() % 100000): { built: number; taken: number } {
  const { lots, taken } = lotsOfRoad(editor, entity, o);
  if (!lots.length) return { built: 0, taken };
  const group = newBlockUid();
  const building = lotBuilding(o.kind);
  const made: MapEntity[] = [];
  editor.history.group('Lay lots', () => {
    lots.forEach((lot, i) => {
      const z = groundAt(editor, lot.centre.x, lot.centre.y) ?? lot.z;
      const spec: BlockSpec = {
        uid: newBlockUid(), group, street: 'none', groupSeed: seed,
        ...turnedFootprint(lot.centre, lot.tangent, lot.width, lot.depth), z: Math.round(z),
        options: { ...building, seed: seed + i * 7919, cut: encodeCuts([lot.street]) },
      };
      made.push(applyBlock(editor, spec, 'Lay lot', null, false).detail);
    });
  });
  editor.changed();
  return { built: made.length, taken };
}

/**
 * Moves a block onto the frontage nearest it and turns it to face the street: its long side along the street, its
 * front edge on the pavement's edge. Returns false when no street is near.
 */
export function snapBlockToStreet(editor: Editor, detail: MapEntity, max = 1200): boolean {
  const b = blockOf(detail);
  if (!b) return false;
  const roads = roadEntities(editor.doc).map((r) => r.road);
  const r = b.rect;
  const centre = new Vector2((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2);
  const hit = nearestFrontage(roads, centre, max);
  if (!hit) return false;
  const w = r.x1 - r.x0, h = r.y1 - r.y0;
  // Its long side runs along the street, whichever way the stored footprint (a quarter turn swaps its sides) lies.
  const long = Math.max(w, h), short = Math.min(w, h);
  const spot = new Vector2(hit.at.x, hit.at.y).addScaledVector(hit.out, short / 2);
  const street = [
    new Vector2(hit.at.x, hit.at.y).addScaledVector(hit.tangent, -long / 2),
    new Vector2(hit.at.x, hit.at.y).addScaledVector(hit.tangent, long / 2),
    new Vector2(hit.at.x, hit.at.y).addScaledVector(hit.tangent, long / 2).addScaledVector(hit.out, -256),
    new Vector2(hit.at.x, hit.at.y).addScaledVector(hit.tangent, -long / 2).addScaledVector(hit.out, -256),
  ];
  const z = groundAt(editor, spot.x, spot.y) ?? hit.at.z;
  regenerateBlock(editor, detail, { ...turnedFootprint(spot, hit.tangent, long, short), z: Math.round(z), options: { cut: encodeCuts([street]) } }, 'Snap buildings to the street');
  return true;
}
