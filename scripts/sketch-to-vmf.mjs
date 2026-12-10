// Builds a VMF from a saved sketch with the editor's own generators, with no UI:
//   node --experimental-transform-types scripts/sketch-to-vmf.mjs <sketch.json> <out.vmf>
// (maps/<name>.sketch.json files open in the Sketch dialog too; this is for generated or imported sketches.)
import { readFileSync, writeFileSync } from 'node:fs';
import { generateFromSketch, placeMarkers } from '../src/gen/sketch.ts';
import { placePois } from '../src/gen/poi/sketchPois.ts';
import { VmfDocument } from '../src/vmf/map.ts';
import { applyMapSettings } from '../src/lw/mapSettings.ts';

const [src, dest] = process.argv.slice(2);
if (!src || !dest) throw new Error('usage: sketch-to-vmf.mjs <sketch.json> <out.vmf>');
const sketch = JSON.parse(readFileSync(src, 'utf8'));
const t0 = Date.now();
const r = generateFromSketch(sketch);
placeMarkers({ doc: r.doc }, sketch, r);
placePois(r.doc, sketch, r);
const doc = VmfDocument.parse(r.doc.serialize());
const added = applyMapSettings(doc);
writeFileSync(dest, doc.serialize(), 'latin1');
const count = (c) => doc.entities.filter((e) => e.classname === c).length;
console.log(`${dest}: ${doc.allSolids().length} brushes, ${doc.entities.length} entities in ${Date.now() - t0} ms; map settings added: ${added.join(', ') || 'none'}`);
console.log(`control_point ${count('control_point')}, info_start_wars ${count('info_start_wars')}, scrap ${count('scrap_marker')}, func_map_boundary ${count('func_map_boundary')}`);
