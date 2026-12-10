import type { Editor } from '../editor.ts';
import type { MapEntity } from '../vmf/map.ts';
import { ROAD_STYLES, type RoadSpec, type RoadStyle } from '../gen/roads.ts';
import { roadKey, type RoadPoint } from '../edit/roadPath.ts';
import { STREET_PRESETS } from '../gen/streetMaterials.ts';
import { STREET_WIDTHS } from '../gen/streetWidths.ts';
import { num, row, select, toggle } from './form.ts';
import { pathPointsSection, pointAxis } from './pathPointsList.ts';

/**
 * A road's option sheet (the Tune step and the Selection panel): style, width, pavement and corner radius. Every
 * change calls back with a patch; the caller rebuilds.
 */
export function roadSheet(
  road: Pick<RoadSpec, 'style' | 'width' | 'pavement' | 'radius' | 'smooth' | 'verge' | 'materials' | 'surface'>,
  set: (patch: Partial<RoadSpec>) => void,
  /** The Road tool's "level the ground when drawn" switch (a placed road has a button instead). */
  ground?: { value: boolean; set: (v: boolean) => void },
): HTMLElement[] {
  return [
    row('Style', select(Object.entries(ROAD_STYLES).map(([key, style]) => [key, style.label]), road.style, (v) => set({ style: v as RoadStyle }))),
    row('Street set', select([['', 'Choose a set…'], ...STREET_PRESETS.map((p) => [p.id, p.label] as [string, string])], '', (v) => {
      const p = STREET_PRESETS.find((q) => q.id === v);
      if (p) set({ materials: { ...p.materials }, ...(p.road ?? {}) });
    }, 'The look of the street in one choice: its materials and, where the set has them, its proportions')),
    row('Surface', select([['brush', 'Brushes'], ['terrain', 'Terrain (painted into the ground)']], road.surface ?? 'brush', (v) => set({ surface: v as 'brush' | 'terrain' }),
      'Brushes: the road and pavements are brushes lying on the ground. Terrain: the displacement ground is levelled and painted as the street, with only the kerb as a brush (needs terrain under the road)')),
    row('Street size', select([['', 'Choose a size…'], ...STREET_WIDTHS.map((p) => [p.id, p.label] as [string, string])], '', (v) => {
      const p = STREET_WIDTHS.find((q) => q.id === v);
      if (p) set({ width: p.width, pavement: p.pavement, ...(road.smooth ? {} : { radius: p.radius }) });
    }, 'A standard size in the game\'s scale (a car is about 236 units long): the road\'s width and pavement together')),
    row('Width', num(road.width, (v) => set({ width: v }), { step: 32, min: 64 })),
    row('Pavement', num(road.pavement, (v) => set({ pavement: v }), { step: 16, min: 0 })),
    row('Curve', toggle(!!road.smooth, (v) => set({ smooth: v }), 'On: the road bends smoothly through its points. Off: straight stretches with rounded corners')),
    road.smooth ? null : row('Corner radius', num(road.radius, (v) => set({ radius: v }), { step: 32, min: 0 })),
    road.pavement > 0 ? row(road.surface === 'terrain' ? 'Lawn' : 'Grass bank', num(road.verge ?? 0, (v) => set({ verge: v }), { step: 16, min: 0, title: 'A slope from the pavement down to the lawn, so the pavement runs into the ground without a step (0: none)' })) : null,
    ground && road.surface !== 'terrain' ? row('Level ground', toggle(ground.value, ground.set, 'Level the terrain under the road when it is built, grading back to the old ground')) : null,
  ].filter((r): r is HTMLElement => !!r);
}

/**
 * The Points section of a selected road: x, y and each point's own corner radius (the road's until one is typed).
 * Typed numbers move points through the Select tool's pins, one undo step each.
 */
export function roadPointsSection(editor: Editor, entity: MapEntity, road: RoadSpec): HTMLElement {
  return pathPointsSection(editor, roadKey(entity), [
    pointAxis('x', 'x', editor.grid),
    pointAxis('y', 'y', editor.grid),
    { title: 'corner radius', step: 16, get: (point) => (point as RoadPoint).radius ?? road.radius, set: (point, value) => ({ ...point, radius: Math.max(0, value) }) },
  ], 'Height follows the ground. A point\'s own corner radius overrides the road\'s; Tab picks the next pin, Shift+click a pin branches a second road from it.');
}
