import type { Editor } from '../editor.ts';
import type { MapEntity } from '../vmf/map.ts';
import { h, toast } from './dom.ts';
import { num, row, select, toggle } from './form.ts';
import { layHouses, lotsOfRoad } from '../gen/lotAction.ts';
import { LOT_KINDS, defaultLots, type LotKind, type LotOptions } from '../gen/streetLots.ts';
import { hideLots, showLots } from '../edit/lotPreview.ts';

/**
 * The Lots section of a selected road: how wide and deep the lots along it are, a preview of them over the map
 * (a tick marks where each house faces the street), and a button that builds a house on each free one.
 */

let options: LotOptions = defaultLots('house');
let preview = true;

export function lotSection(editor: Editor, entity: MapEntity): HTMLElement {
  const summary = h('div.hint', {});
  const refresh = () => {
    const { lots, taken } = lotsOfRoad(editor, entity, options);
    summary.textContent = lots.length
      ? `${lots.length} lot${lots.length > 1 ? 's' : ''} along the street${taken ? ` (${taken} already built on)` : ''}.`
      : taken ? `Every lot already has a building (${taken}).` : 'No lot fits along this street (too short, or other streets are in the way).';
    if (preview && lots.length) showLots(editor, entity, lots); else hideLots();
  };
  const set = (patch: Partial<LotOptions>) => { options = { ...options, ...patch }; refresh(); };
  const box = h('div.section', {},
    h('h3', {}, 'Lots'),
    h('p.hint', {}, 'Lots follow the pavement\'s edge round every bend, so houses face the street and meet the lawn bank without a gap.'),
    row('Build', select(Object.entries(LOT_KINDS).map(([k, v]) => [k, v.label]), options.kind, (v) => {
      options = { ...defaultLots(v as LotKind), sides: options.sides };
      box.replaceWith(lotSection(editor, entity));
    })),
    row('Lot width', num(options.width, (v) => set({ width: v }), { step: 32, min: 128, title: 'Along the street' })),
    row('Lot depth', num(options.depth, (v) => set({ depth: v }), { step: 32, min: 128, title: 'Back from the pavement' })),
    row('Sides', select([['both', 'Both'], ['left', 'Left of the road'], ['right', 'Right of the road']], options.sides, (v) => set({ sides: v as LotOptions['sides'] }))),
    row('End margin', num(options.margin, (v) => set({ margin: v }), { step: 32, min: 0, title: 'Kept clear at each end of the street, which also leaves room at junctions' })),
    row('Show lots', toggle(preview, (v) => { preview = v; refresh(); })),
    summary,
    h('div.row', {},
      h('button.primary', {
        title: 'Build a house on every free lot (one undo step)',
        onclick: () => {
          const r = layHouses(editor, entity, options);
          toast(editor.container, r.built ? `Built ${r.built} ${LOT_KINDS[options.kind].label.toLowerCase()}` : 'Nothing to build on');
          refresh();
        },
      }, 'Build on lots')));
  refresh();
  return box;
}
