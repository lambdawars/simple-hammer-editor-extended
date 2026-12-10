/**
 * What a mission looks like, in words a non-mapper uses: a **setting** (village, town, city, industrial, rural, ruins) and a
 * **place** for every area (a farmhouse, a warehouse, a market square). The setting names the places, picks the architecture
 * and the ground between the areas, and the places that have a building put a landmark in the area's plot, clear of the
 * objective. All of it is optional: an area with no place and a route with no setting build exactly as before.
 */
import type { BetweenSettings } from './missionBetween.ts';
import { Feature, SKETCH_CELL, Surface, type Sketch } from './sketch.ts';
import type { AreaRole, MissionArea, MissionOptions } from './missionLayout.ts';

type Pt = [number, number];

export type SettingId = 'village' | 'town' | 'city' | 'industrial' | 'rural' | 'ruins';

/** A kind of place. `lot` is the footprint of its landmark building in cells (none: an open place). */
export interface Place { id: string; label: string; icon: string; roles: AreaRole[]; lot?: { w: number; h: number }; hint: string }

export const PLACES: Record<string, Place> = {
  square: { id: 'square', label: 'Square', icon: '⬜', roles: ['objective', 'defend'], hint: 'An open square: nothing built in it' },
  crossroads: { id: 'crossroads', label: 'Crossroads', icon: '✚', roles: ['objective', 'defend', 'extract'], hint: 'Streets meet here: open ground' },
  tower: { id: 'tower', label: 'Tower', icon: '🗼', roles: ['objective', 'optional'], lot: { w: 2, h: 2 }, hint: 'A narrow tower beside the flag' },
  depot: { id: 'depot', label: 'Depot', icon: '📦', roles: ['objective', 'optional'], lot: { w: 3, h: 2 }, hint: 'A low storehouse beside the flag' },
  farmhouse: { id: 'farmhouse', label: 'Farmhouse', icon: '🏡', roles: ['infiltrate', 'optional'], lot: { w: 4, h: 3 }, hint: 'A house in its own yard' },
  warehouse: { id: 'warehouse', label: 'Warehouse', icon: '🏭', roles: ['infiltrate', 'optional'], lot: { w: 6, h: 4 }, hint: 'A long, low building in a yard' },
  barracks: { id: 'barracks', label: 'Barracks', icon: '🏚', roles: ['infiltrate'], lot: { w: 5, h: 3 }, hint: 'A long block where the guards sleep' },
  factory: { id: 'factory', label: 'Factory', icon: '🏗', roles: ['infiltrate'], lot: { w: 6, h: 5 }, hint: 'A big works with a yard round it' },
  villa: { id: 'villa', label: 'Manor', icon: '🏛', roles: ['infiltrate'], lot: { w: 4, h: 4 }, hint: 'A large house with grounds' },
  bunker: { id: 'bunker', label: 'Bunker', icon: '🛡', roles: ['defend'], lot: { w: 3, h: 3 }, hint: 'A squat blockhouse to hold' },
  chapel: { id: 'chapel', label: 'Chapel', icon: '⛪', roles: ['defend', 'objective'], lot: { w: 3, h: 4 }, hint: 'A small stone chapel on the square' },
  gatehouse: { id: 'gatehouse', label: 'Gatehouse', icon: '🚪', roles: ['defend', 'extract'], lot: { w: 4, h: 2 }, hint: 'A wall with a gate through it' },
  bridge: { id: 'bridge', label: 'Bridge', icon: '🌉', roles: ['defend'], hint: 'A crossing: open ground' },
  camp: { id: 'camp', label: 'Camp', icon: '⛺', roles: ['start'], hint: 'Where the squad begins: open ground' },
  landing: { id: 'landing', label: 'Landing', icon: '🛬', roles: ['extract'], hint: 'A clearing to be picked up from' },
  shed: { id: 'shed', label: 'Shed', icon: '🛖', roles: ['optional'], lot: { w: 2, h: 2 }, hint: 'A small outbuilding' },
  garage: { id: 'garage', label: 'Garage', icon: '🚗', roles: ['optional'], lot: { w: 3, h: 2 }, hint: 'A low garage with vehicles' },
};

type NamePool = Record<AreaRole, string[]>;
interface Setting {
  id: SettingId; label: string; icon: string; hint: string;
  /** What is built between the areas, and the ground and architecture of the whole map. */
  between: BetweenSettings;
  /** Place names by role, and the kinds of place a role is given in turn. */
  names: NamePool;
  places: Record<AreaRole, string[]>;
  /** Colours for the blockout view. */
  ground: string; wall: string; roof: string;
}

const pool = (objective: string[], infiltrate: string[], defend: string[], extract: string[], start: string[], optional: string[]): NamePool => ({ objective, infiltrate, defend, extract, start, optional });

export const SETTINGS: Record<SettingId, Setting> = {
  village: {
    id: 'village', label: 'Village', icon: '🏘', hint: 'Low stone houses, dirt lanes, a few trees',
    between: { style: 'scattered', architecture: 'village', ground: 'dirt', floors: [1, 2] },
    names: pool(['Well Square', 'Chapel Green', 'Market Cross', 'Mill Pond'], ['The Mill', 'Manor House', 'The Tannery', 'The Granary'], ['Stone Bridge', 'Old Crossroads', 'Hill Chapel'], ['East Road', 'Ferry Landing'], ['Village Edge', 'Cart Track'], ['Hay Barn', 'Root Cellar', 'Shepherd Hut']),
    places: { objective: ['square', 'chapel', 'crossroads'], infiltrate: ['farmhouse', 'villa', 'warehouse'], defend: ['bridge', 'chapel', 'crossroads'], extract: ['crossroads', 'landing'], start: ['camp'], optional: ['shed', 'farmhouse'] },
    ground: '#5c6a3e', wall: '#a89a7c', roof: '#8a4b38',
  },
  town: {
    id: 'town', label: 'Town', icon: '🏙', hint: 'Brick terraces and blocks with streets between them',
    between: { style: 'neighbourhood', architecture: 'brick', ground: 'paved', floors: [2, 3] },
    names: pool(['Town Square', 'Station Yard', 'Market Hall', 'Fountain Plaza'], ['The Brewery', 'Customs House', 'Town Hall', 'The Foundry'], ['Canal Bridge', 'Main Crossing', 'Clock Tower'], ['North Gate', 'Rail Cut'], ['Back Streets', 'Allotments'], ['Corner Shop', 'Lock-up', 'Print Works']),
    places: { objective: ['square', 'depot', 'tower'], infiltrate: ['warehouse', 'villa', 'barracks'], defend: ['bridge', 'gatehouse', 'crossroads'], extract: ['gatehouse', 'crossroads'], start: ['camp'], optional: ['garage', 'shed', 'depot'] },
    ground: '#4f5047', wall: '#b0a58f', roof: '#7a4a3a',
  },
  city: {
    id: 'city', label: 'City', icon: '🌆', hint: 'Tall tenements packed round narrow streets',
    between: { style: 'dense', architecture: 'tenement', ground: 'paved', floors: [3, 5] },
    names: pool(['Plaza Nova', 'The Interchange', 'Court Square', 'Rooftop Terrace'], ['The Hotel', 'Central Bank', 'Tenement Block', 'The Arcade'], ['Overpass', 'Grand Avenue', 'Metro Gate'], ['Harbour Gate', 'Rooftop Pad'], ['Service Alley', 'Loading Bay'], ['Kiosk', 'Parking Deck', 'Laundry']),
    places: { objective: ['square', 'tower', 'depot'], infiltrate: ['villa', 'warehouse', 'barracks'], defend: ['crossroads', 'bridge', 'gatehouse'], extract: ['landing', 'gatehouse'], start: ['camp'], optional: ['garage', 'shed'] },
    ground: '#44464b', wall: '#9a9aa2', roof: '#5a5f6a',
  },
  industrial: {
    id: 'industrial', label: 'Industrial', icon: '🏭', hint: 'Sheds, yards and long low works',
    between: { style: 'scattered', architecture: 'sheds', ground: 'paved', floors: [1, 2] },
    names: pool(['Loading Yard', 'Rail Siding', 'Coal Heap', 'Weigh Station'], ['Assembly Hall', 'The Smelter', 'Pump House', 'Chemical Store'], ['Crane Gate', 'Water Tower', 'Gantry Bridge'], ['Service Gate', 'Dock Edge'], ['Goods Entrance', 'Scrapyard'], ['Tool Shed', 'Fuel Store', 'Generator Hut']),
    places: { objective: ['depot', 'tower', 'crossroads'], infiltrate: ['factory', 'warehouse', 'barracks'], defend: ['gatehouse', 'bunker', 'bridge'], extract: ['gatehouse', 'landing'], start: ['camp'], optional: ['garage', 'shed', 'depot'] },
    ground: '#4a4a44', wall: '#8d8a80', roof: '#6b6f73',
  },
  rural: {
    id: 'rural', label: 'Countryside', icon: '🌾', hint: 'Farms and fields among woods',
    between: { style: 'woodland', architecture: 'village', ground: 'grass', floors: [1, 2] },
    names: pool(['Orchard Gate', 'Hay Meadow', 'Standing Stone', 'Ford'], ['Hill Farm', 'The Dairy', 'Old Hall', 'Cider House'], ['High Pasture', 'Ridge Road', 'Lone Chapel'], ['Lane End', 'River Ford'], ['Wood Edge', 'Gate Lane'], ['Beehives', 'Lambing Shed', 'Dry-stone Hut']),
    places: { objective: ['square', 'tower', 'crossroads'], infiltrate: ['farmhouse', 'villa', 'warehouse'], defend: ['chapel', 'bridge', 'crossroads'], extract: ['landing', 'crossroads'], start: ['camp'], optional: ['shed', 'farmhouse'] },
    ground: '#566b3a', wall: '#a69a7e', roof: '#7d5a44',
  },
  ruins: {
    id: 'ruins', label: 'Ruins', icon: '🏚', hint: 'Broken walls, rubble and dust',
    between: { style: 'ruins', architecture: 'slum', ground: 'dirt', floors: [2, 3] },
    names: pool(['Collapsed Square', 'Burnt Market', 'Shell Crater', 'Broken Arch'], ['The Gutted Hotel', 'Ruined Factory', 'Shattered Block', 'The Cellars'], ['Fallen Bridge', 'Rubble Pass', 'Last Wall'], ['Breach', 'Escape Tunnel'], ['Dust Road', 'Outskirts'], ['Wreck', 'Bomb Shelter', 'Collapsed Shed']),
    places: { objective: ['square', 'depot', 'tower'], infiltrate: ['factory', 'barracks', 'villa'], defend: ['bunker', 'bridge', 'crossroads'], extract: ['landing', 'crossroads'], start: ['camp'], optional: ['shed', 'garage'] },
    ground: '#5a5249', wall: '#8f8576', roof: '#6a5a50',
  },
};

export const SETTING_IDS = Object.keys(SETTINGS) as SettingId[];

/** A place name for the n-th area of its role (counting the areas of that role before it), wrapping round the pool. */
export const placeName = (setting: SettingId, role: AreaRole, n: number, seed = 0): string => {
  const names = SETTINGS[setting].names[role];
  return names[(n + seed) % names.length];
};
/** The kind of place the n-th area of its role is given. */
export const placeKind = (setting: SettingId, role: AreaRole, n: number, seed = 0): string => {
  const kinds = SETTINGS[setting].places[role];
  return kinds[(n + seed) % kinds.length];
};

/**
 * Gives a route a setting: what is built between the areas, the architecture and the ground follow it, and every area that has
 * not been named or given a place by hand gets a place name and a kind of place. Names and places set by hand are kept.
 * `keepBetween` leaves the between-the-areas settings as they are.
 */
export function applySetting(opts: MissionOptions, areas: MissionArea[], id: SettingId, keepBetween = false): void {
  opts.setting = id;
  if (!keepBetween) opts.between = { ...SETTINGS[id].between };
  const seen: Partial<Record<AreaRole, number>> = {};
  areas.forEach((a) => {
    const n = seen[a.role] ?? 0; seen[a.role] = n + 1;
    if (!a.name || a.nameAuto) { a.name = placeName(id, a.role, n, opts.seed); a.nameAuto = true; }
    if (!a.place || a.placeAuto) { a.place = placeKind(id, a.role, n, opts.seed); a.placeAuto = true; }
  });
}

/** Forgets the setting and the names and places it gave (those set by hand stay). */
export function clearSetting(opts: MissionOptions, areas: MissionArea[]): void {
  delete opts.setting;
  for (const a of areas) {
    if (a.nameAuto) { delete a.name; delete a.nameAuto; }
    if (a.placeAuto) { delete a.place; delete a.placeAuto; }
  }
}

/** A name or place set by hand: it is no longer the setting's to change. */
export const setAreaName = (a: MissionArea, name: string): void => { if (name.trim()) { a.name = name.trim(); delete a.nameAuto; } else { delete a.name; delete a.nameAuto; } };
export const setAreaPlace = (a: MissionArea, place: string | null): void => { if (place) { a.place = place; delete a.placeAuto; } else { delete a.place; delete a.placeAuto; } };

/** The places an area of this role can be. */
export const placesFor = (role: AreaRole): Place[] => Object.values(PLACES).filter((p) => p.roles.includes(role));

export interface Landmark { area: number; place: string; x: number; y: number; w: number; h: number }

const inside = (p: Pt, poly: Pt[], margin: number): boolean => poly.every((a, j) => {
  const b = poly[(j + 1) % poly.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l >= margin;
});

/**
 * The landmark building of every area whose place has one, as a lot in sketch cells (`n` cells a side): inside the area's
 * plot, clear of the objective zone and of each other. Tries eight directions round the middle and a smaller building when
 * the plot is tight; an area with no room gets none. `zoneOf` is the objective zone's radius in map units.
 */
export function landmarkLots(areas: MissionArea[], polys: Pt[][], n: number, zoneOf: (i: number) => number, seed = 1): Landmark[] {
  const C = SKETCH_CELL, HALF = (n * C) / 2, out: Landmark[] = [];
  const taken: { x: number; y: number; w: number; h: number }[] = [];
  const cell = (v: number) => Math.floor((v + HALF) / C);
  areas.forEach((a, i) => {
    const place = a.place ? PLACES[a.place] : undefined;
    if (!place?.lot || !polys[i]) return;
    const start = (i * 3 + seed) % 8, zone = zoneOf(i);
    // distance from the area's middle to the nearest point of a rectangle of cells
    const gap = (x0: number, y0: number, w: number, h: number) => {
      const lx = x0 * C - HALF, ly = y0 * C - HALF, rx = lx + w * C, ry = ly + h * C;
      return Math.hypot(a.center[0] - Math.max(lx, Math.min(a.center[0], rx)), a.center[1] - Math.max(ly, Math.min(a.center[1], ry)));
    };
    for (const shrink of [0, 1]) {
      const w = Math.max(2, place.lot.w - shrink), h = Math.max(2, place.lot.h - shrink);
      for (let k = 0; k < 8; k++) {
        const ang = ((start + k) % 8) * (Math.PI / 4);
        // nearest to the middle first: the lot goes as close to the objective as it can without touching its zone
        for (let r = 2 * C; r < 60 * C; r += C / 2) {
          const x0 = cell(a.center[0] + Math.cos(ang) * r - (w * C) / 2), y0 = cell(a.center[1] + Math.sin(ang) * r - (h * C) / 2);
          if (gap(x0, y0, w, h) < zone + C * 0.5) continue;
          const corners: Pt[] = [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]].map(([x, y]) => [x * C - HALF, y * C - HALF] as Pt);
          if (!corners.every((p) => inside(p, polys[i], C))) break;   // gone past the edge of the plot: next direction
          if (taken.some((t) => x0 < t.x + t.w + 1 && x0 + w + 1 > t.x && y0 < t.y + t.h + 1 && y0 + h + 1 > t.y)) continue;
          out.push({ area: i, place: place.id, x: x0, y: y0, w, h }); taken.push({ x: x0, y: y0, w, h });
          return;
        }
      }
    }
  });
  return out;
}

/** Paints the landmark buildings into the sketch (only on free cells, with the detail of an ordinary building). */
export function applyLandmarks(sketch: Sketch, lots: Landmark[]): void {
  if (!lots.length) return;
  const n = sketch.w;
  if (!sketch.quality) sketch.quality = new Array(sketch.w * sketch.h).fill(0);
  for (const l of lots) for (let y = l.y; y < l.y + l.h; y++) for (let x = l.x; x < l.x + l.w; x++) {
    if (x < 0 || y < 0 || x >= n || y >= sketch.h || sketch.features[y * n + x] !== Feature.None) continue;
    sketch.features[y * n + x] = Feature.Building; sketch.quality[y * n + x] = 1; sketch.surface[y * n + x] = Surface.Paved;
  }
}
