import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import { VmfDocument, type MapEntity, type MapSolid } from '../vmf/map.ts';
import { buildGroundBudget, type GroundNetwork, type GroundPatch, type GroundResult } from './groundMesh.ts';
import { groundSolids, surfaceMaterials, type GroundMaterials } from './groundBuild.ts';
import { storeNode } from './streetData.ts';
import { heightSums } from './streetSculpt.ts';
import { dressStreets, type DressOptions } from './streetDress.ts';
import { markingOverlays, noteNodes, planMarkings, streetNotes } from './groundDetail.ts';

export interface GroundDocument {
  doc: VmfDocument;
  result: GroundResult & { tolerance: number };
  /** Displacement brushes, markings (overlays) and street notes made. */
  brushes: number;
  overlays: number;
  notes: number;
  /** Props along the streets (lamp posts, trees, parked cars...). */
  props: number;
}

export interface GroundAdded {
  result: GroundResult & { tolerance: number; driveEvery: number };
  /** The displacement brushes (in the order of the result's patches), the entities made, and the entities that are props. */
  solids: MapSolid[];
  entities: MapEntity[];
  props: MapEntity[];
  brushes: number;
  overlays: number;
  notes: number;
}

/** Adds a street network's ground to a document: displacement brushes, overlays, a note per street and the props along them. */
export function addGround(doc: VmfDocument, net: GroundNetwork, options: { materials?: GroundMaterials; power?: number; markings?: boolean; paint?: boolean; budget?: number; dress?: boolean | DressOptions; keep?: (p: GroundPatch) => boolean; lower?: number } = {}): GroundAdded {
  const result = buildGroundBudget(net, options.budget);
  // (`lower` sets the whole ground down by that much: a map whose own ground is at 0 wants the pavement at 0, not at the kerb's height.)
  if (options.lower) {
    const d = options.lower;
    for (const p of result.patches) {
      p.z = p.z.map((v) => v - d);
      const h = p.heightAt;
      if (h) p.heightAt = (x, y) => h(x, y) - d;
    }
    for (const w of result.sidewalks) w.z -= d;
  }
  const nodes = groundSolids(doc, result.patches, options.materials ?? surfaceMaterials(net.surface, net), options.power ?? 3);
  const solids: MapSolid[] = [];
  const faces: number[] = result.patches.map(() => 0), ids: number[] = result.patches.map(() => 0);
  for (const s of nodes) {
    // (`keep` leaves out the patches it does not want: a map with ground of its own wants the streets only.)
    if (options.keep && !options.keep(result.patches[s.patch])) continue;
    solids.push(doc.addSolid(s.node));
    faces[s.patch] = s.side;
    ids[s.patch] = Number(s.node.get('id'));
  }
  const entities: MapEntity[] = [], props: MapEntity[] = [];
  let overlays = 0;
  if (options.markings !== false) {
    // Road paint and wear are overlays with the game's own textures (groundDetail.ts); `net.detail` turns parts of it off.
    const planned = planMarkings(net, result).filter((m) => options.paint !== false || m.kind === 'sidewalk');
    const set = markingOverlays(doc, planned, result.patches, faces, net.crown ?? 2);
    for (const n of set.nodes) { n.items.push(new KVPair('she_ground_overlay', '1')); entities.push(doc.addEntity(n)); }
    overlays = set.made;
  }
  const notes = noteNodes(doc, streetNotes(net, result, ids));
  for (const n of notes) entities.push(doc.addEntity(n));
  if (options.dress !== false) props.push(...addStreetProps(doc, net, result, typeof options.dress === 'object' ? options.dress : {}));
  entities.push(...props);
  return { result, solids, entities, props, brushes: solids.length, overlays, notes: notes.length };
}

/** The props along a network's streets as entities in the document (see `streetDress.ts`). */
export function addStreetProps(doc: VmfDocument, net: GroundNetwork, result: GroundResult, options: DressOptions = {}): MapEntity[] {
  return dressStreets(net, result, options).map((p) => {
    const e = new KVNode('entity');
    e.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'prop_static'), new KVPair('origin', `${Math.round(p.x)} ${Math.round(p.y)} ${Math.round(p.z)}`),
      new KVPair('model', `models/${p.model}.mdl`), new KVPair('angles', `0 ${Math.round(p.yaw * 10) / 10} 0`), new KVPair('solid', '6'), new KVPair('skin', '0'),
      new KVPair('she_street', String(p.edge)), new KVPair('she_dress', p.kind));
    return doc.addEntity(e);
  });
}

/**
 * A whole map of a street network's ground: its displacement brushes, the paint on the roads, a note per street and the props
 * along them, in a fresh document (with somewhere to stand and a sun, so it opens and shows).
 */
export function buildGroundDocument(net: GroundNetwork, options: { materials?: GroundMaterials; power?: number; markings?: boolean; paint?: boolean; budget?: number; dress?: boolean | DressOptions } = {}): GroundDocument {
  const doc = VmfDocument.empty();
  const added = addGround(doc, net, options);
  const ent = (classname: string, origin: string, keys: Record<string, string> = {}) => {
    const e = new KVNode('entity');
    e.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', classname), new KVPair('origin', origin));
    for (const [k, v] of Object.entries(keys)) e.items.push(new KVPair(k, v));
    doc.addEntity(e);
  };
  // The network itself, so the Streets tool can open this map and carry on from it.
  doc.addEntity(storeNode(doc, net, added.solids, heightSums(added.solids)));
  // Somewhere on the first street, and a sun above the middle of the network.
  const mid = net.nodes.reduce((m, n) => [m[0] + n[0] / net.nodes.length, m[1] + n[1] / net.nodes.length], [0, 0]);
  ent('info_player_start', `${Math.round(net.nodes[net.edges[0].a][0])} ${Math.round(net.nodes[net.edges[0].a][1])} 40`, { angles: '0 0 0' });
  ent('light_environment', `${Math.round(mid[0])} ${Math.round(mid[1])} 4096`, { _light: '255 244 220 400', _ambient: '150 160 190 100', pitch: '-50', angles: '0 45 0', SunSpreadAngle: '0' });
  return { doc, result: added.result, brushes: added.brushes, overlays: added.overlays, notes: added.notes, props: added.props.length };
}
