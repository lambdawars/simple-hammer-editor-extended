// Prints entities of a BSP that match a pattern. Usage: node scripts/bspEntities.mjs <file.bsp> <regex>
import fs from 'node:fs';
const [file, pattern] = process.argv.slice(2);
const buf = fs.readFileSync(file);
const lump = (i) => ({ ofs: buf.readInt32LE(8 + i * 16), len: buf.readInt32LE(12 + i * 16) });
const e = lump(0);
const text = buf.toString('latin1', e.ofs, e.ofs + e.len);
const re = new RegExp(pattern, 'i');
let n = 0, total = 0;
for (const m of text.matchAll(/\{([^}]*)\}/g)) { total++; if (re.test(m[1])) { n++; console.log(m[1].trim().replace(/\n/g, ' | ')); console.log('---'); } }
console.log(`${n} of ${total} entities`);
