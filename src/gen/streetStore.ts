import { VmfDocument, type MapEntity, type MapSolid } from '../vmf/map.ts';
import type { Editor } from '../editor.ts';
import { idTest } from './buildingStore.ts';
import { STREETS_KEY, STREETS_WORLD_KEY, decodeNetwork, encodeNetwork, readSums, readStreets, storeNode, streetsEntity } from './streetData.ts';
import { applySculpt, heightSums, sculptDeltas } from './streetSculpt.ts';
import { parcelsOf, reconcileLots } from './lotParcels.ts';
export { STREETS_KEY, STREETS_WORLD_KEY, decodeNetwork, encodeNetwork, readStreets, storeNode, streetsEntity };
import { addGround, addStreetProps } from './groundMap.ts';
import { buildGroundBudget, type GroundNetwork } from './groundMesh.ts';
import { dressStreets } from './streetDress.ts';

/**
 * Street networks kept in the map. The network (nodes, streets and their settings) is stored on one `info_target`
 * (`she_streets`) as JSON in base64, in chunks small enough for a key; the ground it made is ordinary world displacement
 * brushes (their ids listed in `she_streets_world`), and its notes and props carry `she_ground` / `she_dress`, so a rebuild
 * replaces exactly what the streets made and leaves everything else in the map alone.
 */
/** Everything the streets made: the displacement brushes, and the notes, overlays and props. */
export function streetMembers(doc: VmfDocument): { solids: MapSolid[]; entities: MapEntity[]; props: MapEntity[] } {
  const store = streetsEntity(doc);
  const has = idTest(store?.get(STREETS_WORLD_KEY));
  const solids = store?.get(STREETS_WORLD_KEY) ? doc.worldEntity.solids.filter((s) => has(Number(s.node.get('id')))) : [];
  const props = doc.entities.filter((e) => e.get('she_dress') !== undefined && e.get('she_street') !== undefined);
  const entities = doc.entities.filter((e) => e !== store && (e.get('she_ground') !== undefined || e.classname === 'info_overlay' && e.get('she_ground_overlay') !== undefined));
  return { solids, entities, props };
}

/**
 * Builds a network into the map, replacing what the streets made before (one undo step). Props placed by hand and everything
 * else in the map stay. Returns how many displacement brushes and props were made.
 */
export function applyStreets(editor: Editor, net: GroundNetwork, label = 'Build streets'): { brushes: number; props: number; patches: number; tolerance: number; driveEvery: number; warnings: string[]; sculpted: number; lotsDropped: number } {
  const doc = editor.doc;
  let out = { brushes: 0, props: 0, patches: 0, tolerance: 0, driveEvery: 1, warnings: [] as string[], sculpted: 0, lotsDropped: 0 };
  editor.history.group(label, () => {
    const old = streetMembers(doc);
    const store = streetsEntity(doc);
    // Ground the user sculpted by hand: found by comparing it with what the generator makes for the old network (only when its
    // heights are not the ones last generated), and put back on the new ground where the vertices are in the same place.
    let deltas: Map<string, number> | null = null;
    const oldNet = readStreets(doc);
    if (old.solids.length && oldNet) {
      const stored = readSums(store), now = heightSums(old.solids);
      if (!(stored && stored.length === now.length && stored.every((s, i) => s === now[i]))) {
        deltas = sculptDeltas(old.solids, addGround(VmfDocument.empty(), oldNet, { markings: false, dress: false }).solids);
      }
    }
    const gone = [...old.entities, ...old.props, ...(store ? [store] : [])];
    if (old.solids.length || gone.length) editor.history.remove('Remove old streets', old.solids, gone);
    if (net.edges.length) {
      const added = addGround(doc, net);
      const sums = heightSums(added.solids);
      const sculpted = deltas?.size ? applySculpt(added.solids, deltas) : 0;
      // What was set on lots goes to the lots the new network has.
      let lotsDropped = 0;
      if (net.lots && Object.keys(net.lots).length) {
        const rec = reconcileLots(net.lots, parcelsOf(net, added.result));
        net.lots = Object.keys(rec.lots).length ? rec.lots : undefined;
        lotsDropped = rec.dropped;
      }
      const keep = doc.addEntity(storeNode(doc, net, added.solids, sums));
      editor.history.added('Add streets', added.solids, [...added.entities, keep]);
      out = { brushes: added.brushes, props: added.props.length, patches: added.result.patches.length, tolerance: added.result.tolerance, driveEvery: added.result.driveEvery, warnings: added.result.warnings, sculpted, lotsDropped };
    }
  });
  editor.changed();
  return out;
}

/** Saves a changed network (lot settings, zone names) into the map's store without touching the ground: one undo step. False when the map has no stored network yet. */
export function saveStreets(editor: Editor, net: GroundNetwork, label = 'Edit streets'): boolean {
  const doc = editor.doc, store = streetsEntity(doc);
  if (!store) return false;
  const end = editor.history.begin(label, [], [store]);
  store.node.items = storeNode(doc, net, streetMembers(doc).solids, readSums(store)).items;
  store.reload();
  end();
  editor.changed();
  return true;
}

/** Lays the props along the streets again (the ground stays): the old street props go, hand-placed ones stay. One undo step. */
export function redressStreets(editor: Editor, net: GroundNetwork, label = 'Dress streets'): number {
  const doc = editor.doc;
  let made = 0;
  editor.history.group(label, () => {
    const old = streetMembers(doc).props;
    if (old.length) editor.history.remove('Remove street props', [], old);
    const store = streetsEntity(doc);
    // The settings are kept with the network.
    if (store) {
      const end = editor.history.begin('Store streets', [], [store]);
      const fresh = storeNode(doc, net, streetMembers(doc).solids, readSums(store));
      store.node.items = fresh.items;
      store.reload();
      end();
    }
    const props = addStreetProps(doc, net, buildGroundBudget(net), {});
    if (props.length) editor.history.added('Add street props', [], props);
    made = props.length;
  });
  editor.changed();
  return made;
}

/** How many props the streets' dressing would lay now (for the panel, without touching the map). */
export function countDressing(net: GroundNetwork): number {
  return dressStreets(net, buildGroundBudget(net)).length;
}
