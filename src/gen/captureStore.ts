/**
 * Capture areas kept in the map: their shapes (see zoneShapes.ts) on one `info_target` (`she_capture`) as JSON in base64, in
 * chunks small enough for a key. They belong to the map, not to a street network, so a map without streets can have them.
 * (Networks saved before this kept their areas as `zones`: those are read as the areas until the areas are next saved.)
 */
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import type { MapEntity, VmfDocument } from '../vmf/map.ts';
import type { Editor } from '../editor.ts';
import type { ZoneDef } from './groundMesh.ts';
import { readStreets } from './streetData.ts';
import { saveStreets } from './streetStore.ts';

export const CAPTURE_KEY = 'she_capture';
const CHUNK = 700;

export function encodeAreas(zones: ZoneDef[]): string[] {
  const text = btoa(unescape(encodeURIComponent(JSON.stringify(zones))));
  const out: string[] = [];
  for (let i = 0; i < text.length; i += CHUNK) out.push(text.slice(i, i + CHUNK));
  return out;
}

export function decodeAreas(chunks: string[]): ZoneDef[] | null {
  try {
    const zones = JSON.parse(decodeURIComponent(escape(atob(chunks.join('')))));
    return Array.isArray(zones) ? (zones as ZoneDef[]) : null;
  } catch { return null; }
}

export const captureEntity = (doc: VmfDocument): MapEntity | null => doc.entities.find((e) => e.classname === 'info_target' && e.get(CAPTURE_KEY) !== undefined) ?? null;

/** The `info_target` that keeps the areas. */
export function captureNode(doc: VmfDocument, zones: ZoneDef[]): KVNode {
  const chunks = encodeAreas(zones);
  const e = new KVNode('entity');
  e.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'info_target'), new KVPair('targetname', 'she_capture'),
    new KVPair('origin', '0 0 -112'), new KVPair(CAPTURE_KEY, String(chunks.length)));
  chunks.forEach((c, i) => e.items.push(new KVPair(`${CAPTURE_KEY}_${i}`, c)));
  return e;
}

/** The map's capture areas. */
export function readCaptureAreas(doc: VmfDocument): ZoneDef[] {
  const e = captureEntity(doc);
  if (e) {
    const n = Number(e.get(CAPTURE_KEY)) || 0;
    const chunks: string[] = [];
    for (let i = 0; i < n; i++) chunks.push(e.get(`${CAPTURE_KEY}_${i}`) ?? '');
    return decodeAreas(chunks) ?? [];
  }
  return readStreets(doc)?.zones ?? [];
}

/** Keeps the areas in the map (one undo step; an empty list removes the store). */
export function saveCaptureAreas(editor: Editor, zones: ZoneDef[], label = 'Edit capture areas'): void {
  const doc = editor.doc;
  editor.history.group(label, () => {
    const old = captureEntity(doc);
    if (old) editor.history.remove('Remove capture store', [], [old]);
    if (zones.length) editor.history.added('Add capture store', [], [doc.addEntity(captureNode(doc, zones))]);
    // Areas an older network kept in itself are now these ones.
    const net = readStreets(doc);
    if (net?.zones) { net.zones = undefined; saveStreets(editor, net, label); }
  });
  editor.changed();
}
