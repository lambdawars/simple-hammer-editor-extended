/** "Minimap & 3D overview": draws the open map's minimap and writes it into the game, and shows the map as a hologram. */
import type { Editor } from '../editor.ts';
import { apiPost } from '../api.ts';
import { h, toast } from './dom.ts';
import { mapShapes, type MapShapes } from '../minimap/mapShapes.ts';
import { combine, holoTable, labCrt, resistance, sectors, surveillance } from '../minimap/looks.ts';
import { readBsp } from '../minimap/bsp.ts';
import { addBigProps } from '../minimap/bigProps.ts';
import { frameOf, mergeRes, overviewVmt, toPixel, writeVtf, type Frame } from '../minimap/frame.ts';
import { drawBounds, drawTactical, drawZones, type DrawOptions, type Style } from '../minimap/draw.ts';
import { renderPhoto } from '../minimap/photo.ts';
import { HologramView, type HologramOptions, type Palette } from '../minimap/hologram.ts';
import { overviewJson, overviewQc, overviewSmd } from '../minimap/exports.ts';

export type Version = 'match' | 'lobby';
/** How one version of the minimap looks. */
export interface Look {
  style: Style;
  outside: DrawOptions['outside'];
  zones: boolean;
  zoneColour: string;
  frame: boolean;
  title: boolean;
  numbers: boolean;
  trees: boolean;
  props: boolean;
  terrain: boolean;
  water: boolean;
}
/** `match` is what goes into the game; `lobby` is a picture for menus and briefings. */
export interface Settings { match: Look; lobby: Look; onCompile: boolean }
/** What a mapper wrote for one map. */
export interface MapText { title: string; names: Record<string, string> }

const KEY = 'she_minimap', TEXT_KEY = 'she_minimap_text';
const BASE: Look = { style: 'combine', outside: 'fade', zones: true, zoneColour: '#ff7a18', frame: false, title: false, numbers: true, trees: true, props: true, terrain: true, water: true };
const LOBBY: Look = { ...BASE, style: 'resistance', frame: true, title: true };

const stored = <T>(key: string): Partial<T> => { try { return JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<T>; } catch { return {}; } };
const keep = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window */ } };

export function minimapSettings(): Settings {
  const s = stored<Settings>(KEY);
  return { match: { ...BASE, ...s.match }, lobby: { ...LOBBY, ...s.lobby }, onCompile: !!s.onCompile };
}
/** The mapper's title and zone names for a map (the title is the map's own name until one is written). */
export function mapText(map: string): MapText {
  const t = stored<Record<string, Partial<MapText>>>(TEXT_KEY)[map];
  return { title: t?.title || map.replace(/^(hlw|sp|or)_/, '').replace(/_/g, ' '), names: t?.names ?? {} };
}
const saveText = (map: string, t: MapText) => keep(TEXT_KEY, { ...stored<Record<string, MapText>>(TEXT_KEY), [map]: t });

/** The name the game files get: the same cleaning the dev server does (`safeMapName` in server/compile.ts). */
export const gameMapName = (name: string) => name.toLowerCase().replace(/\.vmf$/, '').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'untitled';

/** The shapes without the layers that are switched off. */
export const layered = (m: MapShapes, look: Look): MapShapes => ({
  ...m,
  faces: look.water ? m.faces : m.faces.filter((f) => f.surface !== 'water'),
  blocks: look.props ? m.blocks : m.blocks.filter((b) => !b.prop),
  things: m.things.filter((t) => (t.kind === 'tree' ? look.trees : look.props)),
});

const DRESSED = { combine, lab: labCrt, resistance, hologram: holoTable, recon: surveillance };

/** The minimap image in a look, and where it sits in the world. */
export function renderMinimap(editor: Editor, look: Look, text: MapText, all: MapShapes = mapShapes(editor.doc)): { canvas: HTMLCanvasElement; frame: Frame } {
  const shapes = layered(all, look);
  // (A surround or a title takes a wider margin, so it covers little of the playing area.)
  const frame = frameOf(shapes.bounds, look.frame || look.title ? 0.09 : 0.04);
  let canvas: HTMLCanvasElement;
  if (look.style === 'photo') canvas = renderPhoto(editor, frame);
  else {
    canvas = document.createElement('canvas');
    canvas.width = canvas.height = frame.size;
  }
  const c = canvas.getContext('2d')!;
  if (look.style === 'tactical' || look.style === 'photo') {
    if (look.style === 'tactical') drawTactical(c, shapes, frame, { outside: look.outside, zones: false });
    else drawBounds(c, shapes, frame, look.outside);
    if (look.zones) drawZones(c, shapes, frame, look.zoneColour);
    drawLabels(c, shapes, frame, look, text);
  } else DRESSED[look.style](c, shapes, frame, { ...look, titleText: text.title, names: text.names });
  return { canvas, frame };
}

/** Zone names and the title, for the two plain styles. */
function drawLabels(c: CanvasRenderingContext2D, m: MapShapes, f: Frame, look: Look, text: MapText): void {
  const to = toPixel(f);
  c.textBaseline = 'middle';
  c.strokeStyle = 'rgba(8,9,10,0.9)';
  c.lineJoin = 'round';
  c.lineWidth = 5;
  if (look.zones && look.numbers) {
    c.font = 'bold 20px Consolas, monospace';
    c.textAlign = 'center';
    for (const z of sectors(m, text.names)) {
      const [x, y] = to(...z.flag);
      c.strokeText(z.n, x, y - 18);
      c.fillStyle = look.zoneColour;
      c.fillText(z.n, x, y - 18);
    }
  }
  if (look.title) {
    c.font = 'bold 30px Consolas, monospace';
    c.textAlign = 'left';
    c.strokeText(text.title.toUpperCase(), 26, 36);
    c.fillStyle = '#e8e4d8';
    c.fillText(text.title.toUpperCase(), 26, 36);
  }
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Writes the minimap into the game. 'exists': the map has one the editor did not make, and `replace` was not set. */
export async function installMinimap(editor: Editor, map: string, replace = false, of?: MapShapes): Promise<{ ok: true; written: string[]; backups: string[] } | { ok: false; reason: 'exists' | string }> {
  const look = minimapSettings().match;
  const { canvas, frame } = renderMinimap(editor, of && look.style === 'photo' ? { ...look, style: 'tactical' } : look, mapText(map), of);
  const state = await (await fetch(`/api/minimap?name=${encodeURIComponent(map)}`)).json() as { res?: string | null; exists?: boolean; ours?: boolean; error?: string };
  if (state.error) return { ok: false, reason: state.error };
  if (state.exists && !state.ours && !replace) return { ok: false, reason: 'exists' };
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  const res = await apiPost(`/api/minimap?name=${encodeURIComponent(map)}${replace ? '&replace=1' : ''}`, JSON.stringify({
    vtf: base64(writeVtf(pixels, canvas.width, canvas.height)), vmt: overviewVmt(map), res: mergeRes(state.res ?? null, map, frame),
  }));
  const out = await res.json() as { written: string[]; backups: string[]; error?: string };
  return res.ok ? { ok: true, written: out.written, backups: out.backups } : { ok: false, reason: res.status === 409 ? 'exists' : out.error ?? res.statusText };
}

function download(name: string, data: string | Blob): void {
  const url = typeof data === 'string' && data.startsWith('data:') ? data : URL.createObjectURL(typeof data === 'string' ? new Blob([data]) : data);
  const a = h('a', { href: url, download: name }) as HTMLAnchorElement;
  document.body.append(a);
  a.click();
  a.remove();
  if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function mountMinimapDialog(editor: Editor): { open(): void; close(): void } {
  const backdrop = h('div.modal-backdrop', { hidden: true });
  const dialog = h('div.modal.wide.minimap');
  backdrop.append(dialog);
  document.body.append(backdrop);
  let tab: 'map' | '3d' = 'map';
  let view: HologramView | null = null;
  let shapes: MapShapes | null = null;
  /** What is shown: the open map, or a compiled map of the game by name (its source need not be at hand). */
  let source = '';
  let compiled: string[] | null = null;
  let version: Version = 'match';
  let namesOpen = false;
  const holo: HologramOptions = { palette: 'teal', height: 1.4, zones: true, spin: false };

  const close = () => { backdrop.hidden = true; view?.dispose(); view = null; window.removeEventListener('keydown', onKey, true); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); e.stopPropagation(); } else if (!(e.target instanceof HTMLInputElement)) e.stopPropagation(); };
  const colour = (label: string, value: string, set: (v: string) => void) => {
    const input = h('input', { type: 'color', value }) as HTMLInputElement;
    input.onchange = () => set(input.value);
    return h('label.mm-check', {}, label, input);
  };
  const field = (label: string, value: string, placeholder: string, set: (v: string) => void) => {
    const input = h('input', { type: 'text', value, placeholder }) as HTMLInputElement;
    input.onchange = () => set(input.value.slice(0, 40));
    return h('label.mm-check', {}, label, input);
  };
  backdrop.addEventListener('pointerdown', (e) => { if (e.target === backdrop) close(); });

  const check = (label: string, value: boolean, set: (v: boolean) => void, title = '') => {
    const input = h('input', { type: 'checkbox', checked: value }) as HTMLInputElement;
    input.onchange = () => set(input.checked);
    return h('label.mm-check', { title }, input, label);
  };
  const choice = <T extends string>(label: string, value: T, options: [T, string][], set: (v: T) => void) => {
    const sel = h('select', {}, ...options.map(([v, t]) => h('option', { value: v }, t))) as HTMLSelectElement;
    sel.value = value;
    sel.onchange = () => set(sel.value as T);
    return h('label.mm-check', {}, label, sel);
  };

  const named = () => source || gameMapName(editor.mapName);

  const load = async (name: string) => {
    if (name) {
      const res = await fetch(`/api/file?path=${encodeURIComponent(`maps/${name}.bsp`)}`);
      if (!res.ok) throw new Error('not found');
      const read = readBsp(await res.arrayBuffer());
      shapes = await addBigProps(read.shapes, read.props);
    } else shapes = mapShapes(editor.doc);
    source = name;
  };

  const sourceRow = (): HTMLElement => {
    const sel = h('select', {}, h('option', { value: '' }, `The open map (${gameMapName(editor.mapName)})`), ...(compiled ?? (source ? [source] : [])).map((n) => h('option', { value: n }, n))) as HTMLSelectElement;
    sel.value = source;
    sel.onchange = () => void load(sel.value).then(() => { view?.dispose(); view = null; render(); }, (e: Error) => { sel.value = source; toast(editor.container, `Could not read ${sel.value}: ${e.message}`); });
    return h('label.mm-check', { title: 'Compiled maps (.bsp) of the game can be shown without their source' }, 'Map', sel);
  };

  const mapTab = (): HTMLElement[] => {
    const settings = minimapSettings(), map = named(), text = mapText(map);
    const look = settings[version];
    // (The photo style needs the map open in the editor.)
    if (source && look.style === 'photo') look.style = 'tactical';
    const { canvas, frame } = renderMinimap(editor, look, text, shapes!);
    canvas.className = 'mm-preview';
    const change = (p: Partial<Look>) => { const now = minimapSettings(); keep(KEY, { ...now, [version]: { ...now[version], ...p } }); render(); };
    const write = async (replace: boolean) => {
      const r = await installMinimap(editor, map, replace, source ? shapes! : undefined);
      if (r.ok) { note.textContent = `Written into the game: materials/overviews/${map} and maps/${map}.res.${r.backups.length ? ' The files it replaced are kept beside them as .bak.' : ''}`; toast(editor.container, 'Minimap written'); }
      else if (r.reason === 'exists') {
        note.textContent = `${map} already has a minimap that the editor did not make. Replacing it keeps the old one as .bak.`;
        replaceButton.hidden = false;
      } else note.textContent = `Could not write it: ${r.reason}`;
    };
    const note = h('p.hint', {}, version === 'match'
      ? `${map}: ${frame.size}×${frame.size} image, ${frame.scale} units a pixel. Position and scale go into maps/${map}.res.`
      : 'A picture for menus and briefings: save it as a PNG. The game gets the in-match version.');
    const replaceButton = h('button', { hidden: true, onclick: () => void write(true) }, 'Replace the existing minimap') as HTMLButtonElement;
    const styles: [Style, string][] = [['combine', 'Combine terminal'], ['lab', 'Kleiner\'s lab monitor'], ['resistance', 'Resistance field map'], ['hologram', 'Hologram table'], ['recon', 'Civil Protection scanner'], ['tactical', 'Tactical']];
    if (!source) styles.push(['photo', 'Photo']);
    const plain = look.style === 'tactical' || look.style === 'photo';
    const layer = (label: string, key: 'frame' | 'title' | 'numbers' | 'trees' | 'props' | 'terrain' | 'water', off = false, why = '') => {
      const el = check(label, !off && look[key], (v) => change({ [key]: v }), off ? why : '');
      (el.querySelector('input') as HTMLInputElement).disabled = off;
      return el;
    };
    const points = sectors(shapes!);
    const names = h('details', { open: namesOpen },
      h('summary', {}, `Zone names (${points.length})`),
      h('div.mm-bar', {}, ...points.map((z) => field(z.key, text.names[z.key] ?? '', z.key, (v) => {
        const now = mapText(map);
        if (v.trim()) now.names[z.key] = v.trim(); else delete now.names[z.key];
        saveText(map, now);
        render();
      })))) as HTMLDetailsElement;
    names.addEventListener('toggle', () => { namesOpen = names.open; });
    const tabs = h('div.seg.mm-tabs', {}, ...([['match', 'In-match'], ['lobby', 'Lobby and briefing']] as [Version, string][]).map(([id, label]) => {
      const b = h('button', { onclick: () => { version = id; render(); } }, label);
      b.classList.toggle('active', version === id);
      return b;
    }));
    return [
      tabs,
      h('div.mm-bar', {},
        choice<Style>('Style', look.style, styles, (style) => change({ style })),
        choice('Outside the bounds', look.outside, [['fade', 'Darkened'], ['line', 'Line only'], ['none', 'As it is']], (outside) => change({ outside })),
        check('Capture zones', look.zones, (zones) => change({ zones }), 'Draw the capture areas on the image'),
        colour('Zone colour', look.zoneColour, (zoneColour) => change({ zoneColour }))),
      h('div.mm-bar', {},
        layer('Frame', 'frame', plain, 'The plain styles have no surround'),
        layer('Title', 'title'),
        layer('Zone names', 'numbers', !look.zones, 'Capture zones are off'),
        layer('Trees', 'trees', look.style === 'photo', 'The photo shows the map as it is'),
        layer('Props', 'props', look.style === 'photo', 'The photo shows the map as it is'),
        layer('Terrain lines', 'terrain', plain || look.style === 'recon', 'This style has none'),
        layer('Water', 'water', look.style === 'photo', 'The photo shows the map as it is'),
        field('Title text', text.title, map, (title) => { saveText(map, { ...mapText(map), title: title.trim() }); render(); })),
      names,
      canvas,
      note,
      h('div.mm-bar', {},
        h('button.primary', { hidden: version !== 'match', onclick: () => void write(false) }, 'Write into the game'),
        replaceButton,
        h('button', { onclick: () => canvas.toBlob((b) => b && download(`${map}_${version === 'match' ? 'minimap' : 'lobby'}.png`, b)) }, 'Save PNG'),
        check('Update on compile', settings.onCompile, (onCompile) => { keep(KEY, { ...minimapSettings(), onCompile }); }, 'Write the in-match minimap again on every Compile & test (never over one the editor did not make)')),
    ];
  };

  const overviewTab = (): HTMLElement[] => {
    const map = named();
    view ??= new HologramView();
    const show = () => view!.show(shapes!, holo);
    show();
    view.start();
    view.canvas.className = 'mm-holo';
    const height = h('input', { type: 'range', min: '0.5', max: '3', step: '0.1', value: String(holo.height) }) as HTMLInputElement;
    height.oninput = () => { holo.height = Number(height.value); show(); };
    return [
      h('div.mm-bar', {},
        choice<Palette>('Colour', holo.palette, [['teal', 'Teal'], ['amber', 'Amber']], (p) => { holo.palette = p; show(); }),
        h('label.mm-check', {}, 'Height', height),
        check('Capture zones', holo.zones, (v) => { holo.zones = v; show(); }),
        colour('Zone colour', holo.zoneColour ?? (holo.palette === 'teal' ? '#ff7a18' : '#6fe3ff'), (v) => { holo.zoneColour = v; show(); }),
        check('Turn slowly', holo.spin, (v) => { holo.spin = v; show(); }),
        check('Table projection', !!holo.table, (v) => { holo.table = v; show(); }),
        h('button', { onclick: () => view!.home() }, 'Reset view')),
      view.canvas,
      h('p.hint', {}, 'Drag to turn, wheel to zoom, right drag to move.'),
      h('div.mm-bar', {},
        h('button.primary', { onclick: () => download(`${map}_hologram.png`, view!.picture()) }, 'Save picture'),
        h('button', { title: 'Outlines of roads, buildings and zones, for a user interface to draw', onclick: () => download(`${map}_overview.json`, overviewJson(map, shapes!)) }, 'Export data (JSON)'),
        h('button', { title: 'Model source for a table-top hologram: compile it with studiomdl (not yet tried in game)', onclick: () => {
          download(`${map}.smd`, overviewSmd(shapes!, 'vol_light001').smd);
          download(`${map}.qc`, overviewQc(map, 'models/effects'));
        } }, 'Export model source (SMD, QC)')),
    ];
  };

  function render(): void {
    if (tab === 'map') view?.stop();
    const tabButton = (id: typeof tab, label: string) => { const b = h('button', { onclick: () => { tab = id; render(); } }, label); b.classList.toggle('active', tab === id); return b; };
    dialog.replaceChildren(
      h('div.modal-head', {}, h('b', {}, 'Minimap & 3D overview'), h('button', { onclick: close, 'aria-label': 'Close' }, '✕')),
      h('div.seg.mm-tabs', {}, tabButton('map', 'Minimap'), tabButton('3d', '3D overview')),
      h('div.mm-bar', {}, sourceRow()),
      ...(tab === 'map' ? mapTab() : overviewTab()));
  }

  return {
    open: () => {
      source = '';
      shapes = mapShapes(editor.doc);
      backdrop.hidden = false;
      if (!compiled) void fetch('/api/list?folder=maps&ext=.bsp').then((r) => r.json()).then((l: string[]) => { compiled = l.map((p) => p.slice(5, -4)).sort(); if (!backdrop.hidden) render(); }).catch(() => {});
      window.addEventListener('keydown', onKey, true);
      render();
    },
    close,
  };
}
