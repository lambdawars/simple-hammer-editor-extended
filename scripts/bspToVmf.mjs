// Rebuilds a region of a compiled BSP as a VMF: world brushes (with their materials and texture axes), static props and the
// simple entities inside it (lights, props, NPC markers, decals), sealed by a nodraw shell so it can be compiled on its own.
// Usage: node scripts/bspToVmf.mjs <map.bsp> <out.vmf> <minx> <miny> <minz> <maxx> <maxy> <maxz>
import fs from 'node:fs';
import { readBsp, parseEntities } from './bspBrushes.mjs';

const [bspFile, outFile, ...nums] = process.argv.slice(2);
const [x0, y0, z0, x1, y1, z1] = nums.map(Number);
const bsp = readBsp(bspFile);
let id = 1; const nid = () => id++;
const inBox = (p, pad = 0) => p[0] >= x0 - pad && p[0] <= x1 + pad && p[1] >= y0 - pad && p[1] <= y1 + pad && p[2] >= z0 - pad && p[2] <= z1 + pad;
const num = (v) => { const r = Math.round(v); const s = Math.abs(v - r) < 0.002 ? r : Math.round(v * 1000) / 1000; return String(s); };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const material = (name) => { const m = name.replace(/^maps\/[^/]+\//i, '').replace(/_-?\d+_-?\d+_-?\d+$/, '').toUpperCase(); return /BLEND|WVT_PATCH/.test(m) ? 'CONCRETE/CONCRETEWALL032B' : m; };

function side(f) {
  const w = f.w; let best = null, area = -1;
  for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) for (let k = j + 1; k < w.length; k++) {
    const c = cross(sub(w[j], w[i]), sub(w[k], w[i])); const a = Math.hypot(...c);
    if (a > area) { area = a; best = [w[i], w[j], w[k]]; }
  }
  let [a, b, c] = best;
  if (dot(cross(sub(b, a), sub(c, a)), f.plane.n) > 0) [b, c] = [c, b]; // VMF wants clockwise seen from outside
  const ax = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return `[${num(v[0] / l)} ${num(v[1] / l)} ${num(v[2] / l)} ${num(v[3])}] ${num(1 / l)}`; };
  const pt = (p) => `(${p.map(num).join(' ')})`;
  return `\t\tside\n\t\t{\n\t\t\t"id" "${nid()}"\n\t\t\t"plane" "${pt(a)} ${pt(b)} ${pt(c)}"\n\t\t\t"material" "${material(f.info.name)}"\n\t\t\t"uaxis" "${ax(f.info.u)}"\n\t\t\t"vaxis" "${ax(f.info.v)}"\n\t\t\t"rotation" "0"\n\t\t\t"lightmapscale" "16"\n\t\t\t"smoothing_groups" "0"\n\t\t}\n`;
}
const solid = (b) => `\tsolid\n\t{\n\t\t"id" "${nid()}"\n${b.faces.map(side).join('')}\t}\n`;

let kept = 0, skipped = 0; const solids = [];
for (const b of bsp.brushes) {
  if (b.faces.length < 4) continue;
  if (b.min[0] > x1 || b.max[0] < x0 || b.min[1] > y1 || b.max[1] < y0 || b.min[2] > z1 || b.max[2] < z0) continue;
  if (Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) > 1000) { skipped++; continue; }
  if (b.faces.some((f) => /^TOOLS\/TOOLS(CLIP|BLACK|SKYBOX)$/i.test(f.info.name))) { skipped++; continue; }
  solids.push(solid(b)); kept++;
}

// A thin sealed shell round the region.
const T = 16;
const box = (a, c) => solid({ faces: (() => {
  const mn = a, mx = c; const F = [];
  const quad = (n, d, pts) => F.push({ plane: { n }, w: pts, info: { name: 'TOOLS/TOOLSNODRAW', u: [1, 0, 0, 0], v: [0, -1, 0, 0] } });
  const [ax, ay, az] = mn, [bx, by, bz] = mx;
  quad([0, 0, 1], bz, [[ax, ay, bz], [bx, ay, bz], [bx, by, bz], [ax, by, bz]]);
  quad([0, 0, -1], -az, [[ax, ay, az], [bx, ay, az], [bx, by, az], [ax, by, az]]);
  quad([1, 0, 0], bx, [[bx, ay, az], [bx, by, az], [bx, by, bz], [bx, ay, bz]]);
  quad([-1, 0, 0], -ax, [[ax, ay, az], [ax, by, az], [ax, by, bz], [ax, ay, bz]]);
  quad([0, 1, 0], by, [[ax, by, az], [bx, by, az], [bx, by, bz], [ax, by, bz]]);
  quad([0, -1, 0], -ay, [[ax, ay, az], [bx, ay, az], [bx, ay, bz], [ax, ay, bz]]);
  return F;
})() });
const shell = [
  box([x0 - T, y0 - T, z0 - T], [x1 + T, y1 + T, z0]), box([x0 - T, y0 - T, z1], [x1 + T, y1 + T, z1 + T]),
  box([x0 - T, y0 - T, z0], [x0, y1 + T, z1]), box([x1, y0 - T, z0], [x1 + T, y1 + T, z1]),
  box([x0, y0 - T, z0], [x1, y0, z1]), box([x0, y1, z0], [x1, y1 + T, z1]),
];

const ents = [];
const ent = (kv) => { const body = Object.entries(kv).map(([k, v]) => `\t\t"${k}" "${v}"`).join('\n'); ents.push(`entity\n{\n\t"id" "${nid()}"\n${body}\n}\n`); };
const KEEP = /^(light|light_spot|light_environment|prop_physics|prop_physics_multiplayer|prop_dynamic|prop_dynamic_override|prop_ragdoll|npc_citizen|npc_vortigaunt|infodecal|item_rpg_round|item_healthkit|weapon_.*|env_sprite|env_cubemap|info_player_start)$/;
const FIELDS = ['classname', 'origin', 'angles', 'model', 'skin', 'solid', 'spawnflags', 'texture', 'pitch', '_light', '_lightHDR', '_lightscaleHDR', '_cone', '_inner_cone', '_distance', '_constant_attn', '_linear_attn', '_quadratic_attn', '_fifty_percent_distance', '_zero_percent_distance', 'rendercolor', 'renderamt', 'fademindist', 'fadescale', 'targetname'];
const listed = {};
for (const e of parseEntities(bsp.entities)) {
  const k = e.kv; if (!k.origin || !KEEP.test(k.classname) || (k.model && k.model.startsWith('*'))) continue;
  const p = k.origin.split(' ').map(Number); if (!inBox(p)) continue;
  const out = {}; for (const f of FIELDS) if (k[f] !== undefined) out[f] = k[f];
  if (/^npc_/.test(k.classname)) delete out.spawnflags; // template flags need their maker
  ent(out); listed[k.classname] = (listed[k.classname] || 0) + 1;
}
let propsKept = 0;
for (const p of bsp.props) {
  if (!inBox(p.origin)) continue;
  ent({ classname: 'prop_static', model: p.model, origin: p.origin.map(num).join(' '), angles: p.angles.map(num).join(' '), skin: p.skin, solid: p.solid, fademindist: -1, fadescale: 1 }); propsKept++;
}
ent({ classname: 'info_player_start', origin: `${num((x0 + x1) / 2)} ${num((y0 + y1) / 2)} ${num(z0 + 16)}`, angles: '0 0 0' });

const vmf = `versioninfo\n{\n\t"editorversion" "400"\n\t"editorbuild" "8000"\n\t"mapversion" "1"\n\t"formatversion" "100"\n\t"prefab" "0"\n}\nvisgroups\n{\n}\nviewsettings\n{\n\t"bSnapToGrid" "1"\n\t"bShowGrid" "1"\n\t"nGridSpacing" "16"\n}\nworld\n{\n\t"id" "${nid()}"\n\t"mapversion" "1"\n\t"classname" "worldspawn"\n\t"skyname" "sky_day02_03_hdr"\n\t"maxpropscreenwidth" "-1"\n\t"detailvbsp" "detail.vbsp"\n\t"detailmaterial" "detail/detailsprites"\n${solids.join('')}${shell.join('')}}\n${ents.join('')}`;
fs.writeFileSync(outFile, vmf);
console.log(`${outFile}: ${kept} brushes (${skipped} skipped), ${shell.length} shell, ${propsKept} static props, entities`, listed);
