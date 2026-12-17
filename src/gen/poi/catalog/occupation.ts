/**
 * Combine occupation: the structures that say whose city this is — a gate with a force field, watchtowers with their
 * canopies, shield walls, the tall slab walls, a surveillance mast and interrogation cells. They are built from
 * brushes to the size they are dragged, so the parts always meet, with the game's screens, lamps and consoles mounted
 * on them.
 *
 * In every layout y = 0 is the approach and +y the Combine side.
 */
import { Vector3 } from 'three';
import { boxSolid } from '../../../edit/brushes.ts';
import type { PoiKit } from '../kit.ts';
import { rect } from '../kit.ts';
import type { PoiType } from '../types.ts';

const METAL = 'METAL/METALCOMBINE001';
const PLATE = 'METAL/METALCOMBINE002';
const SLAB = 'METAL/CITADEL_METALWALL060A';
const SCREEN = 'PROPS/COMBINE_DISPLAY01A';
const FIELD = 'EFFECTS/COMBINESHIELD/COMSHIELDWALL2';
const HAZARD = 'DEV/DEV_HAZZARDSTRIPE01A';
const FIELD_LIGHT = '90 230 220 140';
/** The way through a gate or a wall (a route has to be 128 at least). */
const GAP = 192;

const HEIGHTS = { key: 'height', label: 'Height', type: 'select' as const, default: '256', options: [{ value: '192', label: 'Low' }, { value: '256', label: 'Tall' }, { value: '352', label: 'Towering' }] };
const LIGHTS = { key: 'lights', label: 'Lights on', type: 'check' as const, default: true };

// --- Parts ----------------------------------------------------------------------------------------------------

/** A kinked Combine pylon from x0 to x1: flared at the foot, leaning in to the top, `half` its depth at the waist. */
function pylon(k: PoiKit, x0: number, x1: number, y: number, half: number, h: number, material = METAL, flare = 16): void {
  const waist = Math.round(h * 0.45), top = Math.max(4, half - 14);
  k.extrude([[y - half - flare, -4], [y + half + flare, -4], [y + half, waist], [y - half, waist]], 'x', x0, x1, material);
  k.extrude([[y - half, waist], [y + half, waist], [y + top, h], [y - top, h]], 'x', x0, x1, material);
  k.occupied.push(rect(x0, y - half - flare, x1, y + half + flare));
}

/** A screen in its frame, showing to both sides. */
function screen(k: PoiKit, x0: number, x1: number, y: number, z: number, h = 64): void {
  k.box(rect(x0, y - 8, x1, y + 8), z, z + h, { top: METAL, bottom: METAL, sides: SCREEN });
  k.box(rect(x0 - 4, y - 10, x1 + 4, y + 10), z + h, z + h + 8, METAL);
  k.box(rect(x0 - 4, y - 10, x1 + 4, y + 10), z - 6, z, METAL);
}

/** A force field: a thin sheet, solid or walked through, with its glow. */
function field(k: PoiKit, x0: number, y0: number, x1: number, y1: number, z1: number, solid: boolean): void {
  const w = k.worldRect(rect(x0, y0, x1, y1));
  k.out.entities.push({
    classname: 'func_brush', keys: { Solidity: solid ? '2' : '1', disableshadows: '1', StartDisabled: '0' },
    solids: [boxSolid(k.doc, new Vector3(w.x0, w.y0, k.z), new Vector3(w.x1, w.y1, k.z + z1), FIELD)],
  });
  if (k.flag('lights')) k.light((x0 + x1) / 2, (y0 + y1) / 2 - 48, Math.round(z1 / 2), FIELD_LIGHT, 512);
}

/** A run of metal wall with a rib at both ends and every so often between. */
function panels(k: PoiKit, x0: number, x1: number, y: number, h: number): void {
  if (x1 - x0 < 32) return;
  k.box(rect(x0, y - 16, x1, y + 16), -4, h, { top: PLATE, bottom: METAL, sides: METAL }, { occupy: true });
  const bays = Math.max(1, Math.round((x1 - x0) / 128));
  for (let i = 0; i <= bays; i++) {
    const x = Math.round(x0 + ((x1 - x0 - 24) * i) / bays);
    pylon(k, x, x + 24, y, 28, h + 24, PLATE, 12);
  }
}

/** Combine supply crates, three in a row with two on them. */
function supplies(k: PoiKit, x: number, y: number): void {
  const crate = 'pg_props/pg_obj/ja_combine_crate';
  if (!k.isFree(rect(x - 66, y - 22, x + 66, y + 22))) return;
  for (const dx of [-43, 0, 43]) k.prop(crate, x + dx, y, 0, { force: true });
  for (const dx of [-22, 21]) k.prop(crate, x + dx, y, 0, { force: true, noOccupy: true, dz: 42 });
}

/** Short barricades end to end, facing the approach. */
function barricades(k: PoiKit, x0: number, x1: number, y: number): void {
  for (let x = x0; x + 64 <= x1 + 1; x += 65) k.prop('props_combine/combine_barricade_short01a', x + 32, y, 270, { force: true });
}

/** A lane along the approach: what a structure with no way through it still leaves open. */
const frontLane = (k: PoiKit): void => { k.route([0, 64], [k.W, 64], 128); };

// --- Types ----------------------------------------------------------------------------------------------------

export const COMBINE_GATE: PoiType = {
  id: 'cmb-gate', label: 'Combine gate', icon: '⛩', hint: 'Screen-topped pylons across a street, a force field or an open lane between them.',
  landscapes: ['city'], combine: true, minSize: [640, 384], maxSize: [2048, 640], defaultSize: [896, 448],
  params: [
    { key: 'style', label: 'Way through', type: 'select', default: 'field', options: [{ value: 'field', label: 'Force field door' }, { value: 'open', label: 'Open lane, striped blocks' }] },
    HEIGHTS,
    { key: 'screens', label: 'Screens', type: 'check', default: true },
    LIGHTS,
  ],
  gameplay: { capture: true, units: ['combine', 'metropolice', 'combine_sg'] },
  build(k) {
    const { W, D } = k;
    const cx = Math.round(W / 2), ly = Math.round(D / 2), h = k.num('height', 256);
    const door = Math.round(h * 0.6), pw = 128;
    const left = cx - GAP / 2, right = cx + GAP / 2;
    k.route([cx, 0], [cx, D], GAP);
    for (const [x0, x1] of [[left - pw, left], [right, right + pw]]) {
      pylon(k, x0, x1, ly, 56, h);
      // a fin down the front of each pylon
      pylon(k, x0 + 52, x0 + 76, ly, 66, h - 24, PLATE, 20);
      if (k.flag('screens')) screen(k, x0 + 12, x1 - 12, ly - 28, h + 6, 72);
    }
    // the wings out to the sides of the street, lower than the pylons
    panels(k, 0, left - pw, ly, Math.round(h * 0.7));
    panels(k, right + pw, W, ly, Math.round(h * 0.7));
    if (k.str('style') !== 'open') {
      k.box(rect(left, ly - 32, right, ly + 32), door, door + Math.round(h * 0.18), METAL);
      if (k.flag('screens')) screen(k, left + 16, right - 16, ly, door + Math.round(h * 0.18) + 8, 48);
      field(k, left, ly - 4, right, ly + 4, door, false);
    } else {
      // striped wedges either side of the lane, on the approach
      for (const [x0, x1] of [[left - 120, left - 8], [right + 8, right + 120]]) {
        k.extrude([[ly - 176, -4], [ly - 120, -4], [ly - 120, 44], [ly - 146, 44]], 'x', x0, x1, HAZARD);
        k.occupied.push(rect(x0, ly - 176, x1, ly - 120));
      }
    }
    // the reader on the right pylon, lamps on the wing tops
    k.prop('props_combine/combine_smallmonitor001', right + 24, ly - 92, 270, { z: 64, force: true, noOccupy: true });
    for (const x of [left - pw - 48, right + pw + 48]) if (x > 16 && x < W - 16) k.prop('props_combine/combine_light002a', x, ly - 8, 270, { z: Math.round(h * 0.7), force: true, noOccupy: true });
    if (k.str('style') !== 'open') {
      barricades(k, Math.max(8, left - pw - 130), left - pw, ly - 140);
      barricades(k, right + pw, Math.min(W - 8, right + pw + 131), ly - 140);
    }
    supplies(k, Math.max(80, left - pw - 80), ly + 120);
    supplies(k, Math.min(W - 80, right + pw + 80), ly + 120);
    k.gameplay([cx, ly + 160]);
  },
};

/** One watchtower: a mast, a railed deck facing the approach, braces and a canopy leaning out over it. `out` is ±1. */
function tower(k: PoiKit, x: number, y: number, h: number, out: 1 | -1, canopy: boolean): void {
  pylon(k, x - 36, x + 36, y, 36, h, METAL, 20);
  const x0 = Math.min(x - out * 40, x + out * 104), x1 = Math.max(x - out * 40, x + out * 104);
  k.box(rect(x0, y - 72, x1, y + 72), h, h + 10, { top: PLATE, bottom: METAL, sides: METAL });
  // the railing: posts and a top rail round the three open sides
  for (const px of [x0, Math.round((x0 + x1) / 2) - 2, x1 - 4]) for (const py of [y - 72, y + 68]) k.box(rect(px, py, px + 4, py + 4), h + 10, h + 52, METAL);
  for (const py of [y - 72, y + 68]) k.box(rect(x0, py, x1, py + 4), h + 52, h + 56, METAL);
  const end = out > 0 ? x1 - 4 : x0;
  k.box(rect(end, y - 72, end + 4, y + 72), h + 52, h + 56, METAL);
  // braces up to the deck's outer end
  const a = x + out * 36, b = x + out * 96;
  for (const py of [y - 40, y + 32]) k.slope(rect(Math.min(a, b), py, Math.max(a, b), py + 8), 'x', out > 0 ? h - 72 : h, out > 0 ? h : h - 72, 10, METAL);
  // the mast above the deck
  for (const py of [y - 28, y + 20]) k.box(rect(x - 6, py, x + 6, py + 8), h + 10, h + 136, METAL);
  k.box(rect(x - 8, y - 30, x + 8, y + 30), h + 80, h + 120, { top: METAL, bottom: METAL, sides: SCREEN });
  if (canopy) {
    // three plates make the curve: up from the mast, level, and down past the deck
    const plate = (from: number, to: number, za: number, zb: number) => {
      const p = x + out * from, q = x + out * to;
      k.slope(rect(Math.min(p, q), y - 76, Math.max(p, q), y + 76), 'x', out > 0 ? za : zb, out > 0 ? zb : za, 8, PLATE);
    };
    plate(-24, 24, h + 140, h + 164);
    plate(24, 80, h + 164, h + 168);
    plate(80, 132, h + 168, h + 142);
  }
  k.prop('props_combine/combine_light002a', x, y - 34, 270, { z: h - 48, force: true, noOccupy: true });
}

export const COMBINE_WATCHTOWER: PoiType = {
  id: 'cmb-tower', label: 'Watchtowers', icon: '🗼', hint: 'A railed guard deck under a canopy; a pair closes a road with shield walls between them.',
  landscapes: ['city', 'beach', 'rocky'], combine: true, minSize: [320, 384], maxSize: [2048, 512], defaultSize: [896, 384],
  params: [
    { key: 'towers', label: 'Towers', type: 'select', default: 'pair', options: [{ value: 'one', label: 'One' }, { value: 'pair', label: 'A pair, road between' }] },
    HEIGHTS,
    { key: 'canopy', label: 'Canopy', type: 'check', default: true },
    { key: 'shield', label: 'Shield walls (pair)', type: 'check', default: true },
    LIGHTS,
  ],
  gameplay: { units: ['combine', 'combine_sg'] },
  build(k) {
    const { W, D } = k;
    const cx = Math.round(W / 2), ly = Math.round(D / 2), h = k.num('height', 256);
    const canopy = k.flag('canopy');
    // (a road needs room between two towers)
    if (k.str('towers') === 'one' || W < 640) {
      frontLane(k);
      tower(k, cx, ly, h, 1, canopy);
      supplies(k, cx, ly + 104);
      k.gameplay([cx, D - 32]);
      return;
    }
    k.route([cx, 0], [cx, D], GAP);
    const lx = 144, rx = W - 144;
    tower(k, lx, ly, h, -1, canopy);
    tower(k, rx, ly, h, 1, canopy);
    if (k.flag('shield')) {
      // from each tower to the edge of the lane
      for (const [a, b] of [[lx + 36, cx - GAP / 2], [cx + GAP / 2, rx - 36]]) {
        if (b - a < 40) continue;
        const end = a < cx ? b - 16 : a;
        pylon(k, end, end + 16, ly, 16, Math.round(h * 0.55), PLATE, 8);
        field(k, a < cx ? a : a + 16, ly - 4, a < cx ? b - 16 : b, ly + 4, Math.round(h * 0.5), true);
      }
    } else {
      barricades(k, lx + 44, cx - GAP / 2, ly);
      barricades(k, cx + GAP / 2, rx - 44, ly);
    }
    k.gameplay([cx, ly + 128]);
  },
};

export const COMBINE_SHIELDWALL: PoiType = {
  id: 'cmb-shield', label: 'Shield wall', icon: '🛡', hint: 'Posts with force fields between them; drag it as long as the wall.',
  landscapes: ['city', 'beach', 'rocky'], combine: true, minSize: [320, 384], maxSize: [2560, 512], defaultSize: [896, 384],
  params: [
    HEIGHTS,
    { key: 'gap', label: 'Lane in the middle', type: 'check', default: true },
    LIGHTS,
  ],
  build(k) {
    const { W, D } = k;
    const cx = Math.round(W / 2), ly = Math.round(D / 2), h = Math.round(k.num('height', 256) * 0.75);
    const gap = k.flag('gap') && W >= 448;
    if (gap) k.route([cx, 0], [cx, D], GAP);
    else frontLane(k);
    const runs = gap ? [[0, cx - GAP / 2], [cx + GAP / 2, W]] : [[0, W]];
    for (const [x0, x1] of runs) {
      const bays = Math.max(1, Math.round((x1 - x0) / 224));
      const at = (i: number) => Math.round(x0 + ((x1 - x0 - 24) * i) / bays);
      for (let i = 0; i <= bays; i++) {
        const x = at(i);
        pylon(k, x, x + 24, ly, 24, h + 24, METAL, 20);
        k.box(rect(x + 4, ly - 8, x + 20, ly + 8), h + 24, h + 40, { top: METAL, bottom: METAL, sides: SCREEN });
        if (i < bays) field(k, x + 24, ly - 4, at(i + 1), ly + 4, h, true);
      }
    }
  },
};

export const COMBINE_SLABWALL: PoiType = {
  id: 'cmb-slab', label: 'Slab wall', icon: '▥', hint: 'The tall jagged metal wall that cuts a district off.',
  landscapes: ['city', 'rocky'], combine: true, minSize: [256, 384], maxSize: [2560, 512], defaultSize: [1024, 384],
  params: [
    { ...HEIGHTS, default: '352' },
    { key: 'jagged', label: 'Jagged top', type: 'check', default: true },
    { key: 'gap', label: 'Lane in the middle', type: 'check', default: true },
  ],
  build(k) {
    const { W, D } = k;
    const cx = Math.round(W / 2), ly = Math.round(D / 2), h = k.num('height', 352);
    const gap = k.flag('gap') && W >= 448;
    if (gap) k.route([cx, 0], [cx, D], GAP);
    else frontLane(k);
    for (const [x0, x1] of gap ? [[0, cx - GAP / 2], [cx + GAP / 2, W]] : [[0, W]]) {
      let x = x0;
      while (x < x1 - 8) {
        let w = k.rng.pick([40, 48, 64]);
        if (x1 - x - w < 40) w = x1 - x;
        const top = Math.round(h * (k.flag('jagged') ? k.rng.range(0.72, 1.18) : 1));
        const knee = Math.round(top * 0.4), lean = k.rng.int(-20, 20), y = ly + k.rng.pick([-10, 0, 10]);
        // the foot stands out, the upper part leans its own way and ends in a slant
        k.extrude([[y - 40, -4], [y + 40, -4], [y + 24, knee], [y - 24, knee]], 'x', x, x + w - 4, SLAB);
        k.extrude([[y - 24, knee], [y + 24, knee], [y + lean + 12, top], [y + lean - 12, top - 24]], 'x', x, x + w - 4, SLAB);
        k.occupied.push(rect(x, y - 40, x + w, y + 40));
        x += w;
      }
      // the beams that tie the slabs together
      for (const z of [Math.round(h * 0.28), Math.round(h * 0.55)]) k.box(rect(x0, ly - 6, x1, ly + 6), z, z + 16, METAL);
    }
  },
};

export const COMBINE_SURVEILLANCE: PoiType = {
  id: 'cmb-watch', label: 'Surveillance post', icon: '📡', hint: 'A mast of screens and lamps over a console, with barricades at two corners.',
  landscapes: ['city', 'rocky'], combine: true, minSize: [640, 576], maxSize: [1024, 1024], defaultSize: [640, 640],
  params: [
    HEIGHTS,
    { key: 'screens', label: 'Screens', type: 'check', default: true },
    { key: 'cover', label: 'Barricades', type: 'check', default: true },
    LIGHTS,
  ],
  gameplay: { capture: true, units: ['metropolice', 'combine'] },
  build(k) {
    const { W, D } = k;
    const cx = Math.round(W / 2), cy = Math.round(D / 2), h = k.num('height', 256);
    frontLane(k);
    k.box(rect(cx - 56, cy - 56, cx + 56, cy + 56), -4, 16, { top: PLATE, bottom: METAL, sides: METAL }, { occupy: true });
    pylon(k, cx - 24, cx + 24, cy, 24, h, METAL, 20);
    if (k.flag('screens')) {
      // a screen to each of the four sides
      for (const [x0, y0, x1, y1] of [[-44, -44, 44, -32], [-44, 32, 44, 44], [-44, -32, -32, 32], [32, -32, 44, 32]]) {
        k.box(rect(cx + x0, cy + y0, cx + x1, cy + y1), h, h + 72, { top: METAL, bottom: METAL, sides: SCREEN });
      }
      k.box(rect(cx - 48, cy - 48, cx + 48, cy + 48), h + 72, h + 82, METAL);
    }
    for (const [dx, dy, yaw] of [[0, -27, 270], [0, 27, 90], [-31, 0, 180], [31, 0, 0]]) k.prop('props_combine/combine_light002a', cx + dx, cy + dy, yaw, { z: Math.round(h * 0.62), force: true, noOccupy: true });
    // the console looks to the approach
    k.prop('props_combine/combine_interface002', cx, cy - 86, 270, { force: true });
    if (k.flag('lights')) k.light(cx, cy - 72, 96, '220 235 255 250', 700);
    if (k.flag('cover')) {
      // the two back corners, each a right angle of barricades
      const short = 'props_combine/combine_barricade_short01a';
      for (const s of [-1, 1]) {
        const x = s < 0 ? 40 : W - 40, y = D - 40;
        for (const i of [0, 1]) {
          k.prop(short, x - s * (41 + i * 65), y, 90, { margin: 0 });
          k.prop(short, x, y - (41 + i * 65), s < 0 ? 180 : 0, { margin: 0 });
        }
      }
      supplies(k, 112, cy);
      supplies(k, W - 112, cy);
    }
    k.gameplay([cx, D - 64]);
  },
};

export const COMBINE_INTERROGATION: PoiType = {
  id: 'cmb-cells', label: 'Interrogation cells', icon: '💺', hint: 'Open-topped metal cells: a chair under a lamp, a console, a wall of screens, a field to watch through.',
  landscapes: ['city'], combine: true, minSize: [384, 512], maxSize: [1536, 640], defaultSize: [768, 560],
  params: [
    { key: 'cells', label: 'Cells', type: 'number', default: 2, hint: '1 to 4 (as many as the width holds)' },
    LIGHTS,
  ],
  build(k) {
    const { W, D } = k;
    const n = Math.max(1, Math.min(4, Math.min(Math.round(k.num('cells', 2)), Math.floor(W / 320))));
    const h = 144, t = 16, x0 = 16, y0 = Math.max(144, D - 432), y1 = D - 16;
    const cw = Math.floor((W - 32) / n);
    const wall = (a: number, b: number, c: number, d: number, z0 = -4, z1 = h) => k.box(rect(a, b, c, d), z0, z1, { top: PLATE, bottom: METAL, sides: METAL });
    frontLane(k);
    k.pad(rect(x0, y0, x0 + cw * n, y1), PLATE);
    wall(x0, y1 - t, x0 + cw * n, y1);
    for (let i = 0; i <= n; i++) {
      const x = Math.min(x0 + i * cw, x0 + cw * n - t);
      wall(x, y0, x + t, y1 - t);
    }
    for (let i = 0; i < n; i++) {
      const a = x0 + i * cw + t, b = x0 + (i + 1) * cw - (i === n - 1 ? t : 0);
      const mid = Math.round((a + b) / 2), seat = Math.round(y0 + (y1 - y0) * 0.55);
      // the front wall: a doorway on the left, a field to watch through beside it
      const door = a + 104, sill = 48, head = 112;
      wall(door, y0, b, y0 + t, -4, sill);
      wall(door, y0, b, y0 + t, head, h);
      wall(b - 24, y0, b, y0 + t, sill, head);
      if (b - 24 - door >= 32) {
        const w = k.worldRect(rect(door, y0 + 6, b - 24, y0 + 10));
        k.out.entities.push({ classname: 'func_brush', keys: { Solidity: '2', disableshadows: '1' }, solids: [boxSolid(k.doc, new Vector3(w.x0, w.y0, k.z + sill), new Vector3(w.x1, w.y1, k.z + head), FIELD)] });
      }
      // the chair faces the door (it faces -y as modelled), the console faces the chair
      k.prop('props_combine/breenchair', mid, seat, 0, { force: true });
      k.prop('props_combine/combine_interface002', mid - 74, seat, 0, { force: true });
      k.prop('props_combine/combine_intmonitor001', b - 12, seat, 180, { z: 48, force: true, noOccupy: true });
      k.prop('props_combine/combine_monitorbay', mid, y1 - t - 40, 270, { z: 16, force: true, noOccupy: true });
      // the lamp on an arm from the back wall, over the chair
      wall(mid - 4, seat + 4, mid + 4, y1 - t, h - 8, h);
      k.prop('props_combine/combine_light002a', mid, seat + 8, 270, { z: h - 52, force: true, noOccupy: true });
      if (k.flag('lights')) k.light(mid, seat - 8, 120, '210 235 255 220', 420);
    }
  },
};

export const OCCUPATION = [COMBINE_GATE, COMBINE_WATCHTOWER, COMBINE_SHIELDWALL, COMBINE_SLABWALL, COMBINE_SURVEILLANCE, COMBINE_INTERROGATION];
