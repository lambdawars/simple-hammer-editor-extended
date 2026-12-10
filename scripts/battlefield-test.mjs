// node --experimental-transform-types scripts/battlefield-test.mjs [preset] [seed] [size] [pit]
import { writeFileSync } from 'node:fs';
import { generateBattlefield } from '../src/gen/battlefield.ts';
import { generateFromSketch, placeMarkers } from '../src/gen/sketch.ts';
const [preset = 'village', seed = '1', size = '128', pit = ''] = process.argv.slice(2);
const { sketch, plan } = generateBattlefield({ preset, seed: +seed, size: +size, pit: pit === 'pit' });
const c = (k) => sketch.markers.filter((m) => m.kind === k).length;
console.log(`${preset} seed ${seed} ${size}c: capture ${c('capture_point')}, starts ${c('mp_start')}, roads ${plan.roads.length}, balance ${plan.balance.toFixed(3)}, pit cells ${sketch.levels.filter((l) => l === 0).length}`);
const t0 = Date.now();
const r = generateFromSketch(sketch);
placeMarkers({ doc: r.doc }, sketch, r);
const n = (cn) => r.doc.entities.filter((e) => e.classname === cn).length;
console.log(`built in ${Date.now() - t0} ms: ${r.doc.allSolids().length} brushes; control_point ${n('control_point')}, info_start_wars ${n('info_start_wars')}`);
writeFileSync(`maps/bf_${preset}_${seed}${pit ? '_pit' : ''}.sketch.json`, JSON.stringify(sketch));
