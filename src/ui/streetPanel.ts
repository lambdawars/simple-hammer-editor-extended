import type { Editor } from '../editor.ts';
import type { StreetTool } from '../edit/streetTool.ts';
import { h, toast } from './dom.ts';
import { num, row, select, toggle } from './form.ts';
import { STREET_WIDTHS } from '../gen/streetWidths.ts';
import { setStreetSize } from '../gen/streetNet.ts';
import { STREETS_KEY } from '../gen/streetData.ts';
import { SURFACES, surfaceMaterials } from '../gen/groundBuild.ts';
import { materialThumbnail } from '../assets/thumbnails.ts';
import { openMaterialPicker } from './materialPicker.ts';
import type { TextureRole } from '../gen/groundMesh.ts';
import { LOT_TYPES, lotTypeOf } from '../gen/lotParcels.ts';
import { BOUNDARIES, SIDES, hasHouse, wallsOf, type Side } from '../gen/lotWork.ts';
import type { LotType } from '../gen/groundMesh.ts';
import type { CentreMarking, Condition, DressConfig, DressKind } from '../gen/groundMesh.ts';

const SIZES = STREET_WIDTHS.map((s) => [s.id, s.label, s.note] as [string, string, string]);
const CONDITIONS: [string, string][] = [['new', 'New'], ['worn', 'Worn'], ['poor', 'Poor']];
const CENTRES: [string, string][] = [['dash', 'Dashed'], ['double', 'Double line'], ['solid', 'Solid'], ['none', 'None']];
const KINDS: [DressKind, string][] = [['lamp', 'Lamp posts'], ['tree', 'Trees'], ['bush', 'Bushes'], ['car', 'Parked cars'], ['bin', 'Bins'], ['bench', 'Benches']];

/**
 * The Streets tool's panel: how new streets are laid, the streets in the map (pick one to change it), the network's settings and
 * the dressing along the streets. Changes are made to the tool's working copy; Build streets puts them in the map (a change
 * to the dressing alone only lays the props again).
 */
export function streetToolOptions(editor: Editor, tool: StreetTool, render: () => void): HTMLElement[] {
  const net = tool.net;
  const out: HTMLElement[] = [];
  // What the tool is for: streets, the lots between them, or capture zones made of lots.
  const tabs = h('div.seg', {}, ...([['streets', 'Streets'], ['lots', 'Lots']] as const).map(([m, label]) => {
    const b = h('button', { onclick: () => tool.setMode(m) }, label);
    b.classList.toggle('active', tool.mode === m);
    return b;
  }));
  if (tool.mode === 'lots') return [tabs, ...lotRows(editor, tool, render)];
  out.push(tabs);
  const ground = (fn: () => void) => () => { fn(); tool.touched('ground'); };

  // A map whose street ground was made before networks were kept in the map has nothing to attach new streets to.
  const orphan = !net.edges.length && editor.doc.entities.some((e) => e.get('she_ground') !== undefined) && !editor.doc.entities.some((e) => e.get(STREETS_KEY) !== undefined);
  if (orphan) out.push(h('div.hint', {}, 'This map has street ground made before its streets were kept in the map, so new streets here are built on their own and do not join it. Rebuild the map from the generator (or Load the example below) to edit its streets.'));

  // --- New streets
  out.push(h('h4', {}, 'New street'));
  out.push(row('Size', select(SIZES, tool.street.size, (v) => { tool.street.size = v; render(); }, 'A standard street size in the game\'s scale (a car is about 236 units long)')));
  out.push(row('Condition', select(CONDITIONS, tool.street.condition, (v) => { tool.street.condition = v as Condition; })));
  out.push(row('Centre line', select(CENTRES, tool.street.centre, (v) => { tool.street.centre = v as CentreMarking; })));
  out.push(row('Crosswalks', toggle(tool.street.crosswalks, (v) => { tool.street.crosswalks = v; })));

  // --- The streets in the map
  out.push(h('h4', {}, `Streets (${net.edges.length})`));
  if (!net.edges.length) {
    out.push(h('div.hint', {}, 'No streets yet. Click points on the ground to lay one, or start from the example neighbourhood.'));
    out.push(h('button', { onclick: () => tool.loadExample() }, 'Load the example neighbourhood'));
  } else {
    out.push(h('div.street-list', {}, ...net.edges.map((e, i) => {
      const size = STREET_WIDTHS.find((s) => s.id === e.size);
      const label = `${e.name ?? `Street ${i + 1}`}${size ? ` · ${size.label.replace(/ \(.*$/, '')}` : e.profile ? ` · ${Math.round(e.profile.half * 2)}` : ''} · ${e.condition ?? 'worn'}`;
      const b = h(i === tool.selected ? 'button.on' : 'button', { onclick: () => { tool.selected = i === tool.selected ? -1 : i; render(); } }, label);
      return b;
    })));
  }

  const i = tool.selected;
  const e = net.edges[i];
  if (e) {
    out.push(h('h4', {}, 'Selected street'));
    const name = h('input', { type: 'text', value: e.name ?? '' }) as HTMLInputElement;
    name.addEventListener('change', () => { name.blur(); e.name = name.value || undefined; tool.touched('ground'); render(); });
    out.push(row('Name', name));
    out.push(row('Size', select(SIZES, e.size ?? '', (v) => { setStreetSize(net, i, v); tool.touched('ground'); render(); })));
    out.push(row('Condition', select(CONDITIONS, e.condition ?? 'worn', (v) => { e.condition = v as Condition; tool.touched('ground'); })));
    out.push(row('Centre line', select(CENTRES, e.centre ?? 'dash', (v) => { e.centre = v as CentreMarking; tool.touched('ground'); })));
    out.push(row('Crosswalks', toggle(!!e.crosswalks, (v) => { e.crosswalks = v; tool.touched('ground'); })));
    const pave = (side: 'left' | 'right') => toggle((e.profile?.[side]?.pave ?? e.profile?.pave ?? 0) > 0, (on) => {
      const p = e.profile ?? (e.profile = { half: 160, kerb: 8, kerbH: 8, pave: 96 });
      p[side] = on ? undefined : { ...p[side], pave: 0 };
      if (on) delete p[side];
      tool.touched('ground'); render();
    }, 'Off: lawn comes right up to the kerb on that side');
    out.push(row('Pavement L', pave('left')), row('Pavement R', pave('right')));
    const own = e.dress?.amount ?? 1;
    out.push(row('Dressing', num(own, (v) => { e.dress = { ...e.dress, amount: v }; tool.touched('dress'); }, { step: 0.25, min: 0, max: 4, title: 'This street\'s own amount of props (0: none; 1: as the network)' })));
    out.push(h('button', { onclick: () => tool.removeSelected() }, 'Delete street'));
  }

  // --- Network
  out.push(h('h4', {}, 'Network'));
  out.push(row('Surface', select(SURFACES.map((p) => [p.id, p.label] as [string, string]), net.surface ?? 'city', (v) => { net.surface = v === 'city' ? undefined : v; tool.touched('ground'); }, 'The road, kerb and pavement textures (all game textures)')));
  out.push(...textureRows(editor, tool, net));
  out.push(row('Lawn bank', num(net.verge ?? 0, (v) => { net.verge = v; tool.touched('ground'); }, { step: 16, min: 0, title: 'The grass strip between the pavement and the lots' })));
  out.push(row('Lot rise', num(net.lotRise ?? 0, (v) => { net.lotRise = v; tool.touched('ground'); }, { step: 4, min: 0, title: 'How much higher the lots are than the pavement, reached gradually' })));
  out.push(row('Corner radius', num(net.cornerRadius ?? 400, (v) => { net.cornerRadius = v; tool.touched('ground'); }, { step: 40, min: 80 })));
  out.push(row('Bend radius', num(net.bendRadius ?? 0, (v) => { net.bendRadius = v || undefined; tool.touched('ground'); }, { step: 40, min: 0, title: 'The tightest bend a street may have (0: automatic, from its width): sharper bends are rounded to it' })));
  out.push(row('Driveways', toggle(!!net.driveways, ground(() => { net.driveways = net.driveways ? undefined : { lotWidth: 1100, width: 144, wing: 36 }; }), 'A driveway and dropped kerb for each lot (lot size is in the Lots tab)')));

  // --- Road paint and wear (overlays with the game's own textures)
  const dt = net.detail ?? {};
  const setDetail = (patch: Partial<NonNullable<typeof net.detail>>) => { net.detail = { ...net.detail, ...patch }; tool.touched('ground'); };
  out.push(h('h4', {}, 'Road paint and wear'));
  out.push(row('Paint', toggle(dt.paint !== false, (v) => setDetail({ paint: v }), 'Yellow centre lines and zebra crossings')));
  out.push(row('Wear', num(dt.wear ?? 1, (v) => setDetail({ wear: v }), { step: 0.25, min: 0, max: 3, title: 'Large soft marks on the road (grime, debris, tyre scuffs) by each street\'s condition (0: none, 1: as its condition says, more: worse). Resurfaced stretches stay clean.' })));
  out.push(row('Manholes', toggle(dt.manholes !== false, (v) => setDetail({ manholes: v }), 'Manhole covers in the lanes')));
  out.push(row('Layout', num(dt.seed ?? 1, (v) => setDetail({ seed: Math.round(v) }), { step: 1, min: 1, title: 'Another number puts the wear marks and manholes in other places' })));

  // --- Dressing
  const d: DressConfig = net.dress ?? {};
  const setDress = (patch: Partial<DressConfig>) => { net.dress = { ...net.dress, ...patch }; tool.touched('dress'); };
  out.push(h('h4', {}, 'Dressing along streets'));
  out.push(row('Amount', num(d.amount ?? 1, (v) => setDress({ amount: v }), { step: 0.25, min: 0, max: 4, title: 'Everything at once: 0 is none, 1 the default mix' })));
  out.push(row('Sides', select([['both', 'Both'], ['left', 'Left only'], ['right', 'Right only']], d.sides ?? 'both', (v) => setDress({ sides: v as DressConfig['sides'] }))));
  out.push(row('Layout', num(d.seed ?? 1, (v) => setDress({ seed: Math.round(v) }), { step: 1, min: 1, title: 'The arrangement: another number lays everything out differently' }),
    h('button', { title: 'A different arrangement', onclick: () => { setDress({ seed: Math.floor(Math.random() * 9999) + 1 }); render(); } }, '🎲')));
  for (const [kind, label] of KINDS) {
    const k = d.kinds?.[kind] ?? {};
    out.push(row(label, toggle(!k.off, (on) => { setDress({ kinds: { ...d.kinds, [kind]: { ...k, off: !on } } }); render(); }),
      k.off ? h('span.hint', {}, 'off') : num(k.amount ?? 1, (v) => setDress({ kinds: { ...d.kinds, [kind]: { ...k, amount: v } } }), { step: 0.25, min: 0, max: 4, title: 'How many compared with the default' })));
  }

  // --- Build
  out.push(h('h4', {}, ''));
  out.push(h('div.hint', {}, tool.dirty ? (tool.groundDirty ? 'Changes waiting: Build streets replaces the ground and the props along it (one undo step; props placed by hand stay).' : 'Dressing changed: Build streets lays the props again.') : 'Everything is built.'));
  out.push(h('div.row', {}, h('button.primary', { disabled: !net.edges.length && !tool.dirty, onclick: () => tool.build() }, tool.dirty ? 'Build streets' : 'Rebuild'), net.edges.length ? h('button', { onclick: () => tool.clear() }, 'Clear streets') : null));
  return out;
}

/** What the Lots tab's "Wall every lot" button builds (kept while the panel is open). */
const allWalls = { style: 'brush:wallBlocks', height: 0 };

const TEXTURES: [TextureRole, string, string][] = [
  ['road', 'Road', 'The carriageway'], ['kerb', 'Kerb', 'The strip along the road\'s edge'], ['pavement', 'Pavement', 'The sidewalk'],
  ['driveway', 'Driveway', 'Driveways (they follow the pavement until one is chosen)'], ['lot', 'Lawn', 'The grass between pavement and lots, and the lots themselves (a blend texture)'],
];

/** The textures of the surfaces: a picture to click (opens the texture browser) and how large it is drawn, for each. */
function textureRows(editor: Editor, tool: StreetTool, net: StreetTool['net']): HTMLElement[] {
  const now = surfaceMaterials(net.surface, net);
  const out: HTMLElement[] = [h('h4', {}, 'Textures')];
  for (const [role, label, title] of TEXTURES) {
    const name = now[role];
    const img = h('img', { alt: '' }) as HTMLImageElement;
    void materialThumbnail(name, 64).then((u) => (u ? (img.src = u) : img.classList.add('missing')));
    const pick = h('button.mat-recent', { style: { width: '32px', flex: 'none' }, title: `${name}\nClick to choose another texture`, onclick: () => void openMaterialPicker(editor, { role, current: name, onPick: (m) => {
      net.textures = { ...net.textures, [role]: m }; tool.touched('ground');
    } }) }, img);
    const own = !!net.textures?.[role];
    // (The texture's name is the picture's tooltip; the number box needs room for its value.)
    const scale = num(net.texScale?.[role] ?? 1, (v) => { net.texScale = { ...net.texScale, [role]: v }; if (v === 1) delete net.texScale[role]; if (!Object.keys(net.texScale).length) net.texScale = undefined; tool.touched('ground'); }, { step: 0.25, min: 0.25, max: 8, title: `How large the ${label.toLowerCase()} texture is drawn: 1 is the default, 2 twice as large (fewer repeats), 0.5 half` });
    const reset = h('button', { title: own ? 'Back to the surface preset\'s texture' : 'Already the preset\'s', disabled: !own, onclick: () => { net.textures = { ...net.textures }; delete net.textures![role]; if (!Object.keys(net.textures!).length) net.textures = undefined; tool.touched('ground'); } }, '✕');
    scale.style.width = '56px'; scale.style.flex = 'none';
    out.push(h('div.row', { title }, h('label', {}, label), pick, h('span', { style: { flex: '1' } }), h('span', { style: { flex: 'none', padding: '0 4px' } }, '×'), scale, reset));
  }
  out.push(row('Grass edge', num(net.edgeWear ?? 0, (v) => { net.edgeWear = v || undefined; tool.touched('ground'); }, { step: 0.25, min: 0, max: 1, title: 'Worn dirt in the grass along the pavement (0: none, 1: strong): softens the line between pavement and lawn. Uses the lawn texture\'s own dirt, so it needs a blend texture.' })));
  return out;
}

const typeSelect = (value: LotType, set: (v: LotType) => void) => select(LOT_TYPES.map((t) => [t.id, t.label, t.note] as [string, string, string]), value, (v) => set(v as LotType));
const fmtArea = (a: number) => `${Math.round(a / 1e4) / 100} Mu²`;

/** The Lots tab: a summary, and the picked lot's settings and actions. */
function lotRows(editor: Editor, tool: StreetTool, render: () => void): HTMLElement[] {
  const out: HTMLElement[] = [];
  if (!tool.net.edges.length) return [h('div.hint', {}, 'No streets yet: lay some in the Streets tab. Lots are the ground round the blocks they close.')];
  const parcels = tool.parcels;
  const by = new Map<string, number>();
  for (const p of parcels) { const t = lotTypeOf(p, tool.settingsOf(p.id)); by.set(t, (by.get(t) ?? 0) + 1); }
  out.push(h('div.hint', {}, `${parcels.length} lots (${[...by.entries()].map(([t, n]) => `${n} ${LOT_TYPES.find((q) => q.id === t)?.label.toLowerCase()}`).join(', ')}). Picked outlines are white.${parcels.length ? '' : ' A street with no block round it (not closed by other streets) has no lots.'}`));
  // What is set on the picked lots comes first; what acts on every lot is below, in its own section.
  const done = (n: number) => { if (n) toast(editor.container, `Walls changed on ${n} lot${n === 1 ? '' : 's'}`); render(); };
  const heightInput = (value: number, set: (v: number) => void, title: string) => num(value, set, { step: 16, min: 0, max: 512, title });
  const p = tool.lot, picked = tool.picked.filter((q) => q.kind === 'frontage');
  const s = p ? tool.settingsOf(p.id) : undefined;
  const many = tool.lotIds.size > 1;
  out.push(h('h4', {}, many ? `${tool.lotIds.size} picked lots` : p ? (p.kind === 'core' ? 'This lot: block middle' : `This lot: ${tool.net.edges[p.edge]?.name ?? `street ${p.edge + 1}`}`) : 'Picked lot'));
  if (!tool.lotIds.size) out.push(h('div.hint', {}, 'Click a lot to set it up on its own; Shift+click picks more.'));
  else if (many) out.push(h('div.hint', {}, 'A change here applies to all of them (Shift+click adds or takes one out).'));
  else if (p) {
    out.push(h('div.hint', {}, `${Math.round(p.width)} × ${Math.round(p.depth)} units, ${fmtArea(p.area)}`));
    const name = h('input', { type: 'text', value: s?.name ?? '', placeholder: 'name' }) as HTMLInputElement;
    name.addEventListener('change', () => { name.blur(); tool.setLot(p, { name: name.value || undefined }); render(); });
    out.push(row('Name', name));
    out.push(row('Type', typeSelect(lotTypeOf(p, s), (t) => tool.setLot(p, { type: t === (p.kind === 'core' ? 'yard' : 'house') ? undefined : t }))));
    if (p.kind === 'frontage') {
      const noDrive = ['park', 'plaza', 'parking'].includes(lotTypeOf(p, s));
      out.push(row('Driveway', toggle(!noDrive && s?.driveway !== false, (v) => tool.setLot(p, { driveway: v ? undefined : false }), noDrive ? 'This type of lot has none' : 'A dropped kerb and driveway to the lot; a front wall opens for it')));
    }
  }
  if (picked.length) {
    // Size. (The squares on the picked lot's sides and back can be dragged instead.)
    if (p && !many && p.kind === 'frontage') out.push(row('Width', num(Math.round(p.width), (v) => tool.setLotWidth(p, v), { step: 64, min: 240, title: 'Moves the boundary with the next lot along the street; or drag the squares on the lot' })));
    out.push(row('Depth', num(tool.settingsOf(picked[0].id)?.depth ?? 0, (v) => tool.setLotDepth(picked, v), { step: 64, min: 0, max: 1600, title: 'Back from the pavement; 0: as deep as the lot ground goes' })));
    if (p && !many) out.push(h('button', { title: 'Two lots, half as wide each', onclick: () => tool.splitLot(p) }, 'Split in two'));
    if (many) out.push(h('button', { disabled: !tool.mergeable.length, title: 'Neighbours in a row on one side of a street; the first lot\'s settings are kept', onclick: () => tool.mergeLots() }, 'Merge picked lots'));
    // What stands on each side (a choice builds at once; the sides in cyan on the outlines have a wall).
    const w0 = wallsOf(tool.settingsOf(picked[0].id));
    const same = (k: Side) => picked.every((q) => (wallsOf(tool.settingsOf(q.id))[k] ?? '') === (w0[k] ?? ''));
    out.push(row('Sides + back', select([['~', 'Set all three…'], ...BOUNDARIES], '~', (v) => { if (v !== '~') done(tool.setWalls(picked, 'sides', v)); }, 'Sets both sides and the back in one go (a side a neighbour already walls is built once)')));
    for (const [k, label] of SIDES) {
      const opts: [string, string][] = same(k) ? BOUNDARIES : [['~', 'Mixed'], ...BOUNDARIES];
      out.push(row(label, select(opts, same(k) ? w0[k] ?? '' : '~', (v) => { if (v !== '~') done(tool.setWalls(picked, k, v)); }, k === 'front' ? 'Along the pavement, open where the driveway comes in' : `The ${label.toLowerCase()} of the lot`)));
    }
    out.push(row('Height', heightInput(tool.settingsOf(picked[0].id)?.wallHeight ?? 0, (v) => done(tool.setWallHeight(picked, v)), 'The height of the brush walls; 0: each style\'s own (model fences have a fixed height)')));
  }
  if (p && !many) {
    if (p.kind === 'frontage') {
      const house = hasHouse(editor, s?.house);
      out.push(h('div.row', {}, h('button', { onclick: () => tool.buildHouseOn(p) }, house ? 'Rebuild house' : 'Build house'), house ? h('button', { onclick: () => tool.removeHouseOn(p) }, 'Remove house') : null));
    }
    out.push(h('button', { title: 'A capture area that takes in this lot; shape it with the Capture tool (V)', onclick: () => tool.areaFromPicked() }, 'Capture area from this lot'));
    out.push(h('div.row', {}, h('button.primary', { title: 'Hide everything but this lot and what is next to it, and look down at it', onclick: () => tool.isolate(p) }, 'Edit alone'), h('button', { title: 'Show everything again (U)', onclick: () => { editor.unhideAll(); } }, 'Show all')));
    out.push(h('button', { onclick: () => { tool.setLot(p, { type: undefined, name: undefined, driveway: undefined }); render(); } }, 'Reset lot settings'));
  }
  if (many) out.push(h('button', { title: 'A capture area that takes in these lots; shape it with the Capture tool (V)', onclick: () => tool.areaFromPicked() }, 'Capture area from these lots'));

  // Everything here acts on every lot along a street.
  out.push(h('h4', {}, 'All lots'));
  out.push(row('Lot width', num(tool.net.lotWidth ?? tool.net.driveways?.lotWidth ?? 1100, (v) => tool.setLotSize(v), { step: 100, min: 400, title: 'Every lot\'s width; boundaries moved by hand, merges and splits are reset' })));
  out.push(row('Lot depth', num(tool.net.lotDepth ?? 480, (v) => tool.setLotSize(undefined, v), { step: 40, min: 160, title: 'How far the lot ground reaches back from the pavement' })));
  out.push(row('Wall style', select([['mixed', 'Mixed walls (varies by lot)'], ...BOUNDARIES.filter(([id]) => id)], allWalls.style, (v) => { allWalls.style = v; }, 'The style "Wall every lot" builds')));
  out.push(row('Height', heightInput(allWalls.height, (v) => { allWalls.height = v; }, 'The height of the brush walls "Wall every lot" builds; 0: each style\'s own')));
  out.push(h('div.row', {},
    h('button', { title: 'Sides and back of every lot along a street (not parks, plazas and parking); fronts stay as they are', onclick: () => done(tool.setWalls(tool.parcels, 'sides', allWalls.style, allWalls.height)) }, 'Wall every lot'),
    h('button', { title: 'Take the walls off every lot', onclick: () => done(tool.clearWalls()) }, 'Clear walls')));
  const nArea = h('input', { type: 'number', value: '12', min: '2', max: '12', step: '1' }) as HTMLInputElement;
  out.push(h('div.row', {}, h('label', {}, 'Capture'), nArea, h('button', { title: 'Replace the map\'s capture areas with this many, made from where the lots are (shape them with the Capture tool)', onclick: () => tool.areasFromAllLots(Math.max(2, Math.min(12, parseInt(nArea.value, 10) || 12))) }, 'Areas from lots')));
  return out;
}
