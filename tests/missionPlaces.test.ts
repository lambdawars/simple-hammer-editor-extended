import { describe, expect, it } from 'vitest';
import { Feature, SKETCH_CELL } from '../src/gen/sketch.ts';
import { areaNames, areaZone, defaultMissionOptions, generateMissionLayout, missionTerritorySettings, planMission, planRoute } from '../src/gen/missionLayout.ts';
import { recipeAreas } from '../src/gen/missionPoints.ts';
import { PLACES, SETTINGS, SETTING_IDS, applySetting, clearSetting, landmarkLots, placeName, placesFor, setAreaName, setAreaPlace } from '../src/gen/missionPlaces.ts';

const build = (id: string, setting?: (typeof SETTING_IDS)[number], seed = 5) => {
  const o = { ...defaultMissionOptions(), seed };
  const areas = recipeAreas(o, id);
  if (setting) applySetting(o, areas, setting);
  const plan = planMission(o, areas, missionTerritorySettings(areas));
  return { o, areas, plan };
};

describe('settings and places', () => {
  it('every setting has names and places for every role, and the places exist and fit the role', () => {
    for (const id of SETTING_IDS) {
      const s = SETTINGS[id];
      for (const role of ['start', 'objective', 'infiltrate', 'defend', 'extract', 'optional'] as const) {
        expect(s.names[role].length).toBeGreaterThanOrEqual(1);
        expect(s.places[role].length).toBeGreaterThanOrEqual(1);
        for (const p of s.places[role]) { expect(PLACES[p], id + ':' + p).toBeTruthy(); expect(PLACES[p].roles).toContain(role); }
      }
      expect(s.between.style).toBeTruthy();
    }
  });

  it('a setting names every area, gives it a place and sets the between-the-areas options; areas keep distinct names within a role', () => {
    const { o, areas } = build('assault', 'village');
    expect(o.setting).toBe('village');
    expect(o.between).toMatchObject({ style: 'scattered', architecture: 'village', ground: 'dirt' });
    const names = areaNames(areas);
    expect(names).toHaveLength(areas.length);
    expect(areas.every((a) => a.name && a.place && a.nameAuto && a.placeAuto)).toBe(true);
    expect(areas[0].name).toBe(placeName('village', 'start', 0, o.seed));
    const caps = areas.filter((a) => a.role === 'objective').map((a) => a.name);
    expect(new Set(caps).size).toBe(caps.length);
  });

  it('names and places set by hand survive a change of setting; the ones the setting chose follow it; clearing forgets only the latter', () => {
    const { o, areas } = build('assault', 'village');
    setAreaName(areas[1], 'My Hill');
    setAreaPlace(areas[2], 'barracks');
    applySetting(o, areas, 'city');
    expect(areas[1].name).toBe('My Hill'); expect(areas[1].nameAuto).toBeUndefined();
    expect(areas[2].place).toBe('barracks'); expect(areas[2].placeAuto).toBeUndefined();
    expect(areas[0].name).toBe(placeName('city', 'start', 0, o.seed));
    expect(o.between).toMatchObject({ architecture: 'tenement' });
    clearSetting(o, areas);
    expect(o.setting).toBeUndefined();
    expect(areas[0].name).toBeUndefined(); expect(areas[1].name).toBe('My Hill'); expect(areas[2].place).toBe('barracks');
    // an empty name goes back to the role's
    setAreaName(areas[1], '   ');
    expect(areaNames(areas)[1]).toMatch(/Capture|Compound|Hold|Defence/);
  });

  it('a name set by hand is what the plan calls the area; an area with none is called as before', () => {
    const { areas } = build('assault');
    expect(areaNames(areas)).toEqual(expect.arrayContaining(['Start']));
    areas[1].name = 'Old Mill';
    expect(areaNames(areas)[1]).toBe('Old Mill');
  });

  it('a reroute keeps the names and places', () => {
    const { o, areas } = build('assault', 'town');
    const again = planRoute({ ...o, seed: o.seed + 2 }, areas.map((a) => ({ ...a, locked: false })));
    expect(again.map((a) => a.name)).toEqual(areas.map((a) => a.name));
    expect(again.map((a) => a.place)).toEqual(areas.map((a) => a.place));
  });

  it('placesFor lists only places that fit the role', () => {
    for (const role of ['objective', 'infiltrate', 'defend', 'extract', 'start', 'optional'] as const) {
      const list = placesFor(role);
      expect(list.length).toBeGreaterThan(0);
      expect(list.every((p) => p.roles.includes(role))).toBe(true);
    }
  });
});

describe('landmark buildings', () => {
  it('sit inside the area, clear of the objective zone and of each other', () => {
    let found = 0;
    for (const seed of [1, 5, 9]) for (const setting of ['village', 'industrial'] as const) {
      const { o, areas, plan } = build('assault', setting, seed);
      const polys = plan.territories.territories.map((t) => t.poly), C = SKETCH_CELL, HALF = (o.size * C) / 2;
      const lots = landmarkLots(areas, polys, o.size, (i) => areaZone(areas[i], polys[i]), o.seed);
      found += lots.length;
      for (const l of lots) {
        const cx = (l.x + l.w / 2) * C - HALF, cy = (l.y + l.h / 2) * C - HALF, a = areas[l.area];
        expect(Math.hypot(cx - a.center[0], cy - a.center[1])).toBeGreaterThan(areaZone(a, polys[l.area]));
        for (const [x, y] of [[l.x, l.y], [l.x + l.w, l.y], [l.x + l.w, l.y + l.h], [l.x, l.y + l.h]]) {
          const p: [number, number] = [x * C - HALF, y * C - HALF], poly = polys[l.area];
          expect(poly.every((q, j) => { const r = poly[(j + 1) % poly.length]; return (r[0] - q[0]) * (p[1] - q[1]) - (r[1] - q[1]) * (p[0] - q[0]) >= 0; })).toBe(true);
        }
      }
      for (let i = 0; i < lots.length; i++) for (let j = i + 1; j < lots.length; j++) {
        const a = lots[i], b = lots[j];
        expect(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y).toBe(false);
      }
    }
    expect(found).toBeGreaterThan(6);
  });

  it('an open place has none, and a route with no places builds exactly as before', () => {
    const { o, areas, plan } = build('assault');
    expect(areas.every((a) => !a.place)).toBe(true);
    const polys = plan.territories.territories.map((t) => t.poly);
    expect(landmarkLots(areas, polys, o.size, () => 300, 1)).toEqual([]);
    areas[1].place = 'square';
    expect(landmarkLots(areas, polys, o.size, () => 300, 1)).toEqual([]);
  });

  it('are painted into the generated map as buildings, more of them than without places', () => {
    const count = (s: ReturnType<typeof generateMissionLayout>['sketch']) => s.features.filter((f) => f === Feature.Building).length;
    const bare = build('assault'), withPlaces = build('assault');
    // the same route; only the second has places (and no setting, so the between-the-areas options are the same)
    withPlaces.areas.forEach((a, i) => { a.place = ['start', 'objective', 'infiltrate', 'defend', 'objective', 'extract', 'optional'].includes(a.role) ? (i === 2 ? 'warehouse' : i === 1 ? 'tower' : i === 3 ? 'bunker' : undefined) : undefined; if (!a.place) delete a.place; });
    const a = generateMissionLayout(bare.o, bare.plan).sketch, b = generateMissionLayout(withPlaces.o, withPlaces.plan).sketch;
    expect(count(b)).toBeGreaterThan(count(a));
  });
});
