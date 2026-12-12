import type { Editor } from '../editor.ts';
import type { CaptureTool } from '../edit/captureTool.ts';
import type { StreetTool } from '../edit/streetTool.ts';
import { h, toast } from './dom.ts';
import { row, select, toggle } from './form.ts';
import { ZONE_COLOURS } from '../gen/lotParcels.ts';
import { checkZones, polyArea, zoneName } from '../gen/zoneShapes.ts';

const fmtArea = (a: number) => `${Math.round(a / 1e4) / 100} Mu²`;
const editorHasAreas = (editor: Editor) => editor.doc.entities.some((e) => e.get('she_zone') !== undefined);

/**
 * The Capture tool's panel: add and pick areas, reshape them with the buttons (the handles are in the view), merge and split
 * them, keep them apart, check them, and write the map's control points and capture areas.
 */
export function captureToolOptions(editor: Editor, tool: CaptureTool, render: () => void): HTMLElement[] {
  const out: HTMLElement[] = [h('div.hint', {}, 'A capture area is a shape (always convex) with a flag in it. Pick one and drag its yellow handles: the corners reshape it, the cross in the middle moves it, the handle above it turns it, and the flag moves inside it.')];
  const mode = h('div.seg', {}, ...([['shape', 'Pick and reshape'], ['place', 'Add area']] as const).map(([m, label]) => {
    const b = h('button', { title: m === 'place' ? 'Then click the ground to put a new area there' : 'Pick areas and drag their handles', onclick: () => { tool.zoneTool = m; tool.reload(); render(); } }, label);
    b.classList.toggle('active', tool.zoneTool === m);
    return b;
  }));
  out.push(mode);
  // Whether a flag is in the road is only known when the Streets tool has worked the ground out.
  const road = (editor.tools.tools.street as StreetTool).peekRoadAt?.() ?? (() => false);
  const checks = checkZones(tool.zones, [], road);
  if (!tool.zones.length) out.push(h('div.hint', {}, 'No capture areas yet: add one, or make them from the lots in the Streets tool (Lots tab).'));
  for (const c of checks) {
    const z = tool.zones.find((q) => q.id === c.zone)!;
    const b = h(tool.zoneId === z.id ? 'button.on' : 'button', { onclick: () => { tool.zoneId = tool.zoneId === z.id ? null : z.id; tool.reload(); render(); } }, `${zoneName(z)} · ${fmtArea(Math.abs(polyArea(z.poly)))}`);
    (b as HTMLElement).style.borderLeft = `5px solid ${ZONE_COLOURS[(z.id - 1) % ZONE_COLOURS.length]}`;
    (b as HTMLElement).style.textAlign = 'left';
    (b as HTMLElement).style.width = '100%';
    out.push(b);
    if (c.problems.length) out.push(h('div.hint', {}, `${zoneName(z)}: ${c.problems.join('; ')}`));
  }
  const z = tool.zone;
  if (z) {
    out.push(h('h4', {}, zoneName(z)));
    const name = h('input', { type: 'text', value: z.name ?? '', placeholder: `zone_${z.id}` }) as HTMLInputElement;
    name.addEventListener('change', () => { name.blur(); tool.renameZone(z.id, name.value); });
    out.push(row('Name', name));
    out.push(h('div.row', {}, h('button', { onclick: () => tool.scaleSelected(0.9) }, 'Smaller'), h('button', { onclick: () => tool.scaleSelected(1.1) }, 'Larger'), h('button', { onclick: () => tool.rotateSelected(-15) }, '↶ 15°'), h('button', { onclick: () => tool.rotateSelected(15) }, '15° ↷')));
    const others = tool.zones.filter((q) => q.id !== z.id);
    const merge = select([['', 'Merge with…'], ...others.map((q) => [String(q.id), zoneName(q)] as [string, string])], '', (v) => { if (v) tool.mergeSelected(Number(v)); }, 'The two become one area (the shape holding both)');
    out.push(h('div.row', {}, h('button', { title: 'Cut it in two across its long way', onclick: () => tool.splitSelected() }, 'Split'), others.length ? merge : null, h('button', { onclick: () => tool.deleteZone(z.id) }, 'Delete')));
  }
  out.push(row('Keep apart', toggle(tool.keepApart, (v) => { tool.keepApart = v; }, 'When an area is edited, cut it clear of the areas it overlaps')));
  const written = tool.zones.length > 0 && editorHasAreas(editor);
  out.push(h('div.row', {}, h('button.primary', {
    disabled: !tool.zones.length,
    title: 'Replace the map\'s capture areas with one control point and one trigger per area; once written they follow every edit',
    onclick: () => { const k = tool.writeEntities(); toast(editor.container, `Wrote ${k} capture area${k === 1 ? '' : 's'}`); render(); },
  }, written ? 'Write again' : 'Write capture areas'), h('button', { disabled: !tool.zones.length, onclick: () => tool.clearAll() }, 'Clear areas')));
  if (written) out.push(h('div.hint', {}, 'The map\'s capture areas follow your edits.'));
  return out;
}
