import { groundProfile } from '../gen/streetWidths.ts';
import type { GroundNetwork } from '../gen/groundMesh.ts';

/**
 * A suburban neighbourhood laid out from a street map: a loop of streets (Charmion Ln, Sumiya Dr, Halton St, Toquet
 * Dr, Quesan Pl and a short cul-de-sac) with a perimeter street round it that closes the blocks. Coordinates are those
 * of the map picture (pixels, y down) at 10 units to a pixel.
 */

/** World units to a pixel of the map picture. */
const S = 18;
/** The picture's size and middle, so the neighbourhood is centred on the map's origin (the engine's world is 32768 across). */
const W = 1377, H = 934, MX = W / 2, MY = H / 2;
/** A map point in world units, with the origin in the middle. */
const w = (x: number, y: number): [number, number] => [(x - MX) * S, (MY - y) * S];

/** Arc points (every 30 degrees) of a corner of radius `r` round (cx, cy), from angle `from` to `to` (degrees). */
function arc(cx: number, cy: number, r: number, from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  const n = Math.round(Math.abs(to - from) / 30);
  for (let i = 0; i <= n; i++) {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/** The perimeter street's centre line: a rounded rectangle (half sizes, corner radius), for tests and the player's start. */
export function neighbourhoodFrame(): { cx: number; cy: number; hx: number; hy: number; r: number } {
  const [L, T] = w(20, 20), [R, B] = w(1360, 915);
  return { cx: (L + R) / 2, cy: (T + B) / 2, hx: (R - L) / 2, hy: (T - B) / 2, r: 1500 };
}

export function neighbourhoodNetwork(): GroundNetwork {
  // Real street sizes (see streetWidths.ts): residential streets with cars parked along them, a collector for Charmion Ln, a
  // plain residential street round the edge.
  const street = groundProfile('residential-parked');
  const main = groundProfile('collector');
  const ring = groundProfile('residential');
  const [L, T] = w(20, 20), [R, B] = w(1360, 915), r = 1500;
  const nodes: [number, number][] = [
    w(20, 780), w(600, 20), w(1360, 470), w(1160, 915), // 0..3 on the perimeter
    w(808, 602), w(556, 698), w(655, 722), w(1138, 812), // 4..7 junctions
    w(1045, 300), w(450, 258), w(651, 798), // 8..10 dead ends
  ];
  const v = (...pts: [number, number][]) => pts.map(([x, y]) => w(x, y));
  return {
    nodes,
    lotDepth: 840,
    verge: 64,
    lotRise: 12,
    riseWidth: 240,
    chord: 1500,
    driveways: { lotWidth: 1100, width: 144, wing: 36 },
    tolerance: 3,
    cornerRadius: 400,
    crown: 3,
    edges: [
      { a: 0, b: 1, via: arc(L + r, T - r, r, 180, 90), profile: ring, name: 'perimeter west', condition: 'new', centre: 'none' },
      { a: 1, b: 2, via: arc(R - r, T - r, r, 90, 0), profile: ring, name: 'perimeter north', condition: 'new', centre: 'none' },
      { a: 2, b: 3, via: arc(R - r, B + r, r, 0, -90), profile: ring, name: 'perimeter east', condition: 'new', centre: 'none' },
      { a: 3, b: 0, via: arc(L + r, B + r, r, -90, -180), profile: ring, name: 'perimeter south', condition: 'new', centre: 'none' },
      { a: 1, b: 4, via: v([690, 150], [740, 300], [775, 450]), profile: main, name: 'Charmion Ln north', condition: 'worn', centre: 'double', crosswalks: true, repaves: [{ from: 1800, to: 3600 }] },
      { a: 4, b: 8, via: v([900, 520], [960, 440]), profile: { ...street, left: { pave: 0 } }, name: 'Toquet Dr', condition: 'worn', centre: 'dash' },
      { a: 4, b: 6, via: v([790, 650], [725, 708]), profile: main, name: 'Charmion Ln west', condition: 'worn', centre: 'double' },
      { a: 6, b: 5, via: v([610, 718]), profile: main, name: 'Charmion Ln to Sumiya', condition: 'poor', centre: 'dash' },
      { a: 6, b: 10, profile: street, name: 'cul-de-sac', condition: 'poor', centre: 'none' },
      { a: 5, b: 9, via: v([578, 610], [560, 520], [515, 440], [470, 330]), profile: street, name: 'Sumiya Dr north', condition: 'poor', centre: 'dash' },
      { a: 5, b: 0, via: v([520, 745], [430, 792], [300, 790], [150, 785]), profile: street, name: 'Sumiya Dr west', condition: 'poor', centre: 'dash' },
      { a: 4, b: 7, via: v([870, 700], [940, 745], [1040, 780]), profile: street, name: 'Halton St', condition: 'new', centre: 'double', edgeLines: true, crosswalks: true },
      { a: 7, b: 2, via: v([1185, 720], [1250, 620], [1320, 520]), profile: { ...street, right: { pave: 0 } }, name: 'Quesan Pl north', condition: 'new', centre: 'dash', edgeLines: true },
      { a: 7, b: 3, profile: street, name: 'Quesan Pl south', condition: 'new', centre: 'dash', edgeLines: true },
    ],
  };
}
