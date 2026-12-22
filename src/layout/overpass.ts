/**
 * Fetches a small area from OpenStreetMap through the Overpass service, as an .osm document the importer reads. Only the box's
 * coordinates are sent (to overpass-api.de); nothing else about the map or the person goes with them.
 */

/** A latitude and longitude from what was typed or pasted: "34.0092, -118.4975", or an openstreetmap.org link that holds them. */
export function parsePlace(text: string): [number, number] | null {
  const url = /#map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/.exec(text) ?? /[?&]mlat=(-?\d+(?:\.\d+)?)&mlon=(-?\d+(?:\.\d+)?)/.exec(text);
  const plain = /(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/.exec(text);
  const m = url ?? plain;
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

/** The query for everything the importer reads within `radius` metres of a place. */
export function overpassQuery(lat: number, lon: number, radius: number): string {
  const dLat = radius / 110574, dLon = radius / (111320 * Math.cos((lat * Math.PI) / 180));
  const box = `${(lat - dLat).toFixed(6)},${(lon - dLon).toFixed(6)},${(lat + dLat).toFixed(6)},${(lon + dLon).toFixed(6)}`;
  return `[out:xml][timeout:40];(` +
    `way[building](${box});way[highway](${box});way[barrier](${box});way[natural](${box});way[landuse](${box});way[leisure](${box});` +
    `way[waterway=riverbank](${box});way[man_made=pier](${box});way[amenity=parking](${box});way[place=square](${box});way[tourism](${box});` +
    `relation[type=multipolygon][natural](${box});relation[type=multipolygon][landuse](${box});relation[type=multipolygon][leisure](${box});` +
    `relation[type=multipolygon][building](${box});relation[type=multipolygon][waterway](${box});node[natural=tree](${box});` +
    `);(._;>>;);out;`;
}

/** The .osm text for a place and radius, or an error message (as a thrown Error). */
export async function fetchPlace(lat: number, lon: number, radius: number): Promise<string> {
  const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: overpassQuery(lat, lon, radius) }) });
  if (!res.ok) throw new Error(res.status === 429 || res.status === 504 ? 'The map service is busy. Try again in a minute.' : `The map service answered ${res.status}.`);
  return res.text();
}
