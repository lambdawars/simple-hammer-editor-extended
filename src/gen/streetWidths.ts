/**
 * Standard street sizes, in game units. The editor takes a unit as 0.01905 m (about 52.5 to the metre), which puts a Half-Life 2
 * car (about 4.5 m) near 236 units and a lane (3.0 to 3.7 m) at 160 to 195. A carriageway is the road between the kerbs.
 */
export interface StreetWidth {
  id: string;
  label: string;
  /** What it is for, in a few words (shown as the choice's hint). */
  note: string;
  /** The carriageway's width. */
  width: number;
  /** The pavement on each side (0: none). */
  pavement: number;
  /** The kerb's height. */
  kerb: number;
  /** The corner radius that goes with it (the kerb returns at junctions). */
  radius: number;
}

export const STREET_WIDTHS: StreetWidth[] = [
  { id: 'alley', label: 'Alley (3.7 m)', note: 'One lane, no parking: a service lane', width: 192, pavement: 0, kerb: 8, radius: 160 },
  { id: 'lane', label: 'Lane (5.5 m)', note: 'Two narrow lanes, nothing parked', width: 288, pavement: 80, kerb: 8, radius: 240 },
  { id: 'residential', label: 'Residential (7.3 m)', note: 'Two lanes, a car parked along one side', width: 384, pavement: 96, kerb: 8, radius: 320 },
  { id: 'residential-parked', label: 'Residential, parking (9.5 m)', note: 'Two lanes with cars parked along both sides', width: 496, pavement: 96, kerb: 8, radius: 400 },
  { id: 'collector', label: 'Collector (11 m)', note: 'The main street through a neighbourhood', width: 576, pavement: 112, kerb: 8, radius: 480 },
  { id: 'avenue', label: 'Avenue (14.6 m)', note: 'Four lanes', width: 768, pavement: 128, kerb: 8, radius: 560 },
];

export function streetWidth(id: string): StreetWidth {
  const w = STREET_WIDTHS.find((s) => s.id === id);
  if (!w) throw new Error(`no street size "${id}"`);
  return w;
}

/** The ground generator's profile (half width, kerb, pavement) for a street size. */
export function groundProfile(id: string): { half: number; kerb: number; kerbH: number; pave: number } {
  const w = streetWidth(id);
  return { half: w.width / 2, kerb: w.kerb, kerbH: w.kerb, pave: w.pavement };
}
