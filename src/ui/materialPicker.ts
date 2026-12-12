import type { Editor } from '../editor.ts';
import { materialThumbnail } from '../assets/thumbnails.ts';
import { loadAssets, recentAssets, usedInMap, type AssetItem } from '../assets/assetCatalog.ts';
import type { TextureRole } from '../gen/groundMesh.ts';
import { openPicker, kbd, type PickerSource } from './assetPicker.ts';
import { h } from './dom.ts';
import './pickers.css';

/** What each surface is likely to be made of: the folders and words the picker lists first for it. */
const SUGGEST: Record<TextureRole, { label: string; folders: string[]; blend?: boolean }> = {
  road: { label: 'Road surfaces', folders: ['concrete', 'stone', 'brick', 'asphalt'] },
  kerb: { label: 'Kerbs', folders: ['concrete', 'stone', 'brick'] },
  pavement: { label: 'Pavements', folders: ['concrete', 'brick', 'tile', 'stone'] },
  driveway: { label: 'Driveways', folders: ['concrete', 'brick', 'stone'] },
  lot: { label: 'Lawn and lot ground (blend textures)', folders: ['nature'], blend: true },
};

/**
 * Choose the texture of a street surface: tiles drawn from the game's VTFs, sources for recent and in-map textures, the ones that
 * suit this surface and every folder; the detail side shows the texture repeated, to judge its scale.
 */
export async function openMaterialPicker(editor: Editor, opts: {
  role: TextureRole;
  current?: string;
  onPick: (material: string) => void;
}): Promise<void> {
  const items: AssetItem[] = (await loadAssets('material')).filter((i) => !i.badges.includes('tool'));
  const used = usedInMap(editor, 'material');
  const recent = recentAssets('material');
  const sug = SUGGEST[opts.role];
  const icon = (c: string, t: string) => h('span.src-icon', { style: { color: c } }, t);
  const suited = (i: AssetItem) => sug.folders.includes(i.group) && (!sug.blend || i.badges.includes('blend'));
  const groups = [...new Set(items.map((i) => i.group))].filter(Boolean).sort();
  const sources: PickerSource<AssetItem>[] = [
    { id: 'recent', label: 'Recent', icon: icon('var(--muted)', '⟲'), test: (i) => recent.has(i.id) },
    { id: 'used', label: 'Used in this map', icon: icon('var(--ok)', '●'), test: (i) => used.has(i.id) },
    { id: 'suited', label: sug.label, icon: icon('var(--accent)', '★'), test: suited },
    { id: 'all', label: 'All textures', icon: icon('var(--muted)', '▦'), test: () => true },
  ];
  const folders: PickerSource<AssetItem>[] = groups.map((g) => ({ id: `f:${g}`, label: g, icon: icon('var(--muted)', '▸'), test: (i: AssetItem) => i.group === g }));
  const cur = opts.current?.toLowerCase();
  openPicker<AssetItem>({
    title: 'Choose a texture',
    subtitle: `for ${opts.role === 'lot' ? 'the lawn and lots' : `the ${opts.role}`}`,
    items,
    sections: [{ sources }, { heading: 'Folders', sources: folders }],
    source: 'suited',
    current: cur,
    searchPlaceholder: 'Search textures: concretefloor, brick, tile…',
    searchText: (i) => i.id,
    status: (shown, _hidden, src) => `${src.label} · ${shown} shown`,
    tile: (i, el, whenVisible) => {
      const img = h('img', { alt: '' }) as HTMLImageElement;
      el.append(h('div.th', {}, img), h('div.nm', {}, i.name));
      if (used.get(i.id)) el.append(h('span.badge', {}, `in map ×${used.get(i.id)}`));
      whenVisible(() => void materialThumbnail(i.id, 128).then((u) => (u ? (img.src = u) : img.classList.add('missing'))));
    },
    detail: (i, use, close) => {
      const tiled = h('div.pd-tiled', { style: { width: '256px', height: '256px', borderRadius: '6px', backgroundSize: '128px 128px' } });
      void materialThumbnail(i.id, 128).then((u) => { if (u) tiled.style.backgroundImage = `url(${u})`; });
      return h('div.pd', {},
        tiled,
        h('div', {}, h('div.pd-name', {}, i.name), h('div.pd-path', {}, `materials/${i.id}.vmt`)),
        h('p.hint', {}, 'Shown repeated four times over, to see how it tiles. Its size on the ground is set in the Streets panel.'),
        h('div', { style: { flex: '1' } }),
        h('div.pd-foot', {}, h('span', { style: { flex: '1' } }), h('button', { onclick: close }, 'Cancel'), h('button.primary', { onclick: use }, 'Use texture')));
    },
    onUse: (i) => { recent.push(i.id); opts.onPick(i.id.toUpperCase()); },
    footer: [h('span', {}, kbd('←', '→', '↑', '↓'), ' browse'), h('span', {}, kbd('Enter'), ' use'), h('span', {}, kbd('Ctrl'), '+', kbd('F'), ' search')],
  });
}
