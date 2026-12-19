// Turns a square raw BGRA dump (width given) into a VTF (BGR888 with mips) and a LightmappedGeneric VMT in content/materials/she/briefing.
// Usage: node scripts/mapVtf.mjs <raw.bgra> <size> <name>
import fs from 'node:fs';
const [raw, sizeArg, name] = process.argv.slice(2);
const size = Number(sizeArg);
const src = fs.readFileSync(raw);
let level = new Uint8Array(size * size * 3);
for (let i = 0; i < size * size; i++) { level[i * 3] = src[i * 4]; level[i * 3 + 1] = src[i * 4 + 1]; level[i * 3 + 2] = src[i * 4 + 2]; }
const mips = [level];
for (let s = size; s > 1;) {
  const n = s >> 1, next = new Uint8Array(n * n * 3), cur = mips[mips.length - 1];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 3; c++) {
    next[(y * n + x) * 3 + c] = (cur[((2 * y) * s + 2 * x) * 3 + c] + cur[((2 * y) * s + 2 * x + 1) * 3 + c] + cur[((2 * y + 1) * s + 2 * x) * 3 + c] + cur[((2 * y + 1) * s + 2 * x + 1) * 3 + c]) >> 2;
  }
  mips.push(next); s = n;
}
const head = Buffer.alloc(80);
head.write('VTF\0', 0, 'latin1');
head.writeUInt32LE(7, 4); head.writeUInt32LE(2, 8); head.writeUInt32LE(80, 12);
head.writeUInt16LE(size, 16); head.writeUInt16LE(size, 18);
head.writeUInt32LE(0, 20);
head.writeUInt16LE(1, 24); head.writeUInt16LE(0, 26);
head.writeFloatLE(0.5, 32); head.writeFloatLE(0.5, 36); head.writeFloatLE(0.5, 40);
head.writeFloatLE(1, 48);
head.writeInt32LE(3, 52); // BGR888
head.writeUInt8(mips.length, 56);
head.writeInt32LE(-1, 57); // no low res image
head.writeUInt8(0, 61); head.writeUInt8(0, 62);
head.writeUInt16LE(1, 63);
const body = Buffer.concat(mips.slice().reverse().map((m) => Buffer.from(m)));
const dir = new URL('../content/materials/she/briefing/', import.meta.url);
fs.writeFileSync(new URL(`${name}.vtf`, dir), Buffer.concat([head, body]));
fs.writeFileSync(new URL(`${name}.vmt`, dir), `"LightmappedGeneric"\n{\n\t"$basetexture" "she/briefing/${name}"\n\t"$surfaceprop" "paper"\n}\n`);
console.log('written', name, mips.length, 'mips');
