import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import type { MapEntity, MapSolid, VmfDocument } from '../vmf/map.ts';
import { encodeIds } from './buildingStore.ts';
import type { GroundNetwork } from './groundMesh.ts';

/** How a street network is kept in a map: see `streetStore.ts`. */
export const STREETS_KEY = 'she_streets';
export const STREETS_WORLD_KEY = 'she_streets_world';
const CHUNK = 700;

export function encodeNetwork(net: GroundNetwork): string[] {
  const text = btoa(unescape(encodeURIComponent(JSON.stringify(net))));
  const out: string[] = [];
  for (let i = 0; i < text.length; i += CHUNK) out.push(text.slice(i, i + CHUNK));
  return out;
}

export function decodeNetwork(chunks: string[]): GroundNetwork | null {
  try {
    const net = JSON.parse(decodeURIComponent(escape(atob(chunks.join('')))));
    return net && Array.isArray(net.nodes) && Array.isArray(net.edges) ? (net as GroundNetwork) : null;
  } catch { return null; }
}

/** The entity that holds the map's street network, if it has one. */
export function streetsEntity(doc: VmfDocument): MapEntity | null {
  return doc.entities.find((e) => e.classname === 'info_target' && e.get(STREETS_KEY) !== undefined) ?? null;
}

export function readStreets(doc: VmfDocument): GroundNetwork | null {
  const e = streetsEntity(doc);
  if (!e) return null;
  const n = Number(e.get(STREETS_KEY)) || 0;
  const chunks: string[] = [];
  for (let i = 0; i < n; i++) chunks.push(e.get(`${STREETS_KEY}_${i}`) ?? '');
  return decodeNetwork(chunks);
}

export function storeNode(doc: VmfDocument, net: GroundNetwork, world: MapSolid[]): KVNode {
  const chunks = encodeNetwork(net);
  const e = new KVNode('entity');
  e.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'info_target'), new KVPair('targetname', 'she_streets'),
    new KVPair('origin', '0 0 -96'), new KVPair(STREETS_KEY, String(chunks.length)));
  chunks.forEach((c, i) => e.items.push(new KVPair(`${STREETS_KEY}_${i}`, c)));
  e.items.push(new KVPair(STREETS_WORLD_KEY, encodeIds(world.map((s) => Number(s.node.get('id'))))));
  return e;
}

