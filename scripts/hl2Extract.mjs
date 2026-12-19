// Copies models (and the materials they use) out of the Half-Life 2 VPKs into content/, so the editor can show HL2-only props.
// Usage: node --experimental-strip-types scripts/hl2Extract.mjs <models/x.mdl>...
import fs from 'node:fs';
import path from 'node:path';
import { VpkArchive } from '../server/vpk.ts';
function modelMaterials(buf) {
  const cstr = (o) => { const e = buf.indexOf(0, o); return buf.toString('latin1', o, e < 0 ? buf.length : e); };
  const names = [], dirs = [];
  const nt = buf.readInt32LE(204), ti = buf.readInt32LE(208), nd = buf.readInt32LE(212), di = buf.readInt32LE(216);
  for (let i = 0; i < nt && i < 64; i++) { const t = ti + i * 64; names.push(cstr(t + buf.readInt32LE(t))); }
  for (let i = 0; i < nd && i < 64; i++) dirs.push(cstr(buf.readInt32LE(di + i * 4)));
  return { dirs, names };
}

const hl2 = 'C:/Program Files (x86)/Steam/steamapps/common/Half-Life 2/hl2';
const vpks = ['hl2_misc_dir.vpk', 'hl2_textures_dir.vpk', 'hl2_pak_dir.vpk'].map((f) => new VpkArchive(path.join(hl2, f)));
const read = (p) => { for (const v of vpks) if (v.has(p)) return v.read(p); return null; };
const out = new URL('../content/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1').replace(/%20/g, ' ');
const put = (rel, buf) => { const f = path.join(out, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); console.log('  +', rel); };
const mats = new Set();
for (const m of process.argv.slice(2)) {
  console.log(m);
  for (const ext of ['.mdl', '.vvd', '.dx90.vtx', '.phy']) { const p = m.replace(/\.mdl$/, ext); const b = read(p); if (b) put(p, b); else console.log('  - missing', p); }
  const mdl = read(m); if (!mdl) continue;
  const { dirs, names } = modelMaterials(mdl);
  for (const n of names) for (const d of dirs) { const p = `materials/${d.replace(/\\/g, '/')}${n}.vmt`.toLowerCase().replace(/\/+/g, '/'); if (read(p)) { mats.add(p); break; } }
}
for (const vmt of mats) {
  const b = read(vmt); put(vmt, b);
  for (const t of b.toString('latin1').matchAll(/"\$(?:basetexture|bumpmap|normalmap|detail|envmapmask|texture2|lightwarptexture|phongexponenttexture)"\s+"([^"]+)"/gi)) {
    const p = `materials/${t[1].replace(/\\/g, '/')}.vtf`.toLowerCase(); const v = read(p); if (v) put(p, v);
  }
}
