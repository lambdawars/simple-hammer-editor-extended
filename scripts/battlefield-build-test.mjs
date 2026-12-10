import { generateBattlefield } from '../src/gen/battlefield.ts';
import { generateFromSketch, placeMarkers } from '../src/gen/sketch.ts';
for (const [pattern, flagCount] of [['center',20],['wide',6],['narrow',12]]) {
  const { sketch } = generateBattlefield({ preset:'village', seed:5, size:96, pattern, flagCount, pit: pattern==='center' });
  const r = generateFromSketch(sketch); placeMarkers({doc:r.doc}, sketch, r);
  console.log(pattern, flagCount, r.doc.entities.filter(e=>e.classname==='control_point').length, 'control_point', r.doc.allSolids().length, 'brushes');
}
