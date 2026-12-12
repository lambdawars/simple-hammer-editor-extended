/**
 * Capture areas in the map. Each area (a convex outline and a flag: see zoneShapes.ts) is written as a
 * control point at its flag and a capture area (`trigger_capture_area`, one convex brush) of its shape, the way a control point
 * placed by hand is. Written entities carry `she_zone`, so writing again replaces them and leaves every other entity alone.
 */
import { Vector2, Vector3 } from 'three';
import type { Editor } from '../editor.ts';
import { KVNode, KVPair } from '../vmf/keyvalues.ts';
import type { MapEntity } from '../vmf/map.ts';
import { editorBlock, entityNode } from '../edit/actions.ts';
import { prismFaces, solidNode } from '../edit/brushes.ts';
import type { ZoneDef } from './groundMesh.ts';
import { zoneName } from './zoneShapes.ts';

export const ZONE_KEY = 'she_zone';

/** The zone entities in the map. */
export const zoneEntities = (editor: Editor): MapEntity[] => editor.doc.entities.filter((e) => e.get(ZONE_KEY) !== undefined);

/**
 * Writes a control point and a capture area for every area, replacing the ones written before (one undo step). `ground` is the
 * ground's height at a place. Returns how many zones were written.
 */
export function writeZones(editor: Editor, areas: ZoneDef[], ground: (x: number, y: number) => number): number {
  const doc = editor.doc;
  const zones = areas.filter((z) => z.poly.length >= 3);
  editor.history.group('Write capture areas', () => {
    const old = zoneEntities(editor);
    if (old.length) editor.history.remove('Remove old capture areas', old.flatMap((e) => e.solids), old);
    const made: MapEntity[] = [];
    for (const z of zones) {
      const name = zoneName(z);
      const gz = Math.round(ground(z.flag[0], z.flag[1]));
      const cp = doc.addEntity(entityNode(editor, 'control_point', new Vector3(Math.round(z.flag[0]), Math.round(z.flag[1]), gz + 8), { targetname: name, [ZONE_KEY]: String(z.id) }));
      const trig = new KVNode('entity');
      trig.items.push(new KVPair('id', String(doc.nextId())), new KVPair('classname', 'trigger_capture_area'), new KVPair('control_point', name),
        new KVPair('spawnflags', '3'), new KVPair('StartDisabled', '0'), new KVPair(ZONE_KEY, String(z.id)));
      const lo = Math.round(Math.min(...z.poly.map((p) => ground(p[0], p[1])))) - 24;
      const mat = 'TOOLS/TOOLSTRIGGER';
      trig.items.push(solidNode(doc, prismFaces(z.poly.map((p) => new Vector2(p[0], p[1])), lo, lo + 400, { top: mat, bottom: mat, sides: mat })), editorBlock());
      const te = doc.addEntity(trig);
      te.reload();
      made.push(cp, te);
    }
    if (made.length) editor.history.added('Add capture areas', made.flatMap((e) => e.solids), made);
  });
  editor.changed();
  return zones.length;
}
