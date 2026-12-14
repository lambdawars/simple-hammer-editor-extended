/** Where a square minimap image sits in the world, and the files that tell the game: the `.res` keys and the VTF. */
import { parseKeyValues } from '../vmf/keyvalues.ts';
import type { Bounds } from './mapShapes.ts';

export const SIZE = 1024;

/** The image's top-left corner in the world, and world units per pixel. */
export interface Frame { posX: number; posY: number; scale: number; size: number }

/** A square round the bounds with a little margin. */
export function frameOf(b: Bounds, margin = 0.04, size = SIZE): Frame {
  const side = Math.max(b.x1 - b.x0, b.y1 - b.y0, 512) * (1 + margin * 2);
  const scale = Math.ceil((side / size) * 100) / 100, half = (scale * size) / 2;
  return { posX: Math.round((b.x0 + b.x1) / 2 - half), posY: Math.round((b.y0 + b.y1) / 2 + half), scale, size };
}

/** World x, y to image pixels (north up). */
export const toPixel = (f: Frame) => (x: number, y: number): [number, number] => [(x - f.posX) / f.scale, (f.posY - y) / f.scale];

/**
 * The map's `.res` with the minimap keys set, keeping whatever else it says (a mission's name and description, fog of
 * war colours). The root is named after the map.
 */
export function mergeRes(old: string | null, map: string, f: Frame): string {
  const keys: [string, string][] = [];
  if (old) {
    const root = parseKeyValues(old)[0];
    // (Older files carry the minimap keys of another map's name: the pairs matter, not the root's name.)
    for (const item of root?.items ?? []) if ('value' in item) keys.push([item.key, String(item.value)]);
  }
  const set = (k: string, v: string) => { const at = keys.findIndex(([n]) => n.toLowerCase() === k); if (at >= 0) keys[at][1] = v; else keys.push([k, v]); };
  set('material', `overviews/${map}`);
  set('pos_x', String(f.posX));
  set('pos_y', String(f.posY));
  set('scale', String(f.scale));
  set('rotate', '0');
  set('zoom', '1.0');
  for (const k of ['fow_r', 'fow_g', 'fow_b', 'fow_a']) if (!keys.some(([n]) => n.toLowerCase() === k)) keys.push([k, '0.0']);
  return `"${map}"\r\n{\r\n${keys.map(([k, v]) => `\t"${k}"\t"${v.replace(/"/g, "'")}"`).join('\r\n')}\r\n}\r\n`;
}

/** The material of an overview texture, as the game's own are written, with a mark that the editor made it. */
export const MARK = '// Made by Simple Hammer Editor';
export const overviewVmt = (map: string): string =>
  `${MARK}\r\n"UnlitGeneric"\r\n{\r\n\t"$basetexture" "overviews/${map}"\r\n\t"$translucent" "1"\r\n\t"$vertexcolor" "1"\r\n\t"$vertexalpha" "1"\r\n\t"$no_fullbright" "1"\r\n\t"$ignorez" "1"\r\n}\r\n`;

/** A VTF 7.2 of one image, uncompressed (BGRA8888), without mipmaps: what a minimap needs. */
export function writeVtf(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const header = 80, out = new Uint8Array(header + width * height * 4);
  const v = new DataView(out.buffer);
  out.set([0x56, 0x54, 0x46, 0x00]); // VTF
  v.setUint32(4, 7, true); v.setUint32(8, 2, true); v.setUint32(12, header, true);
  v.setUint16(16, width, true); v.setUint16(18, height, true);
  // Clamp both ways, no mipmaps, no level of detail, has alpha.
  v.setUint32(20, 0x0004 | 0x0008 | 0x0100 | 0x0200 | 0x2000, true);
  v.setUint16(24, 1, true); v.setUint16(26, 0, true);
  v.setFloat32(48, 1, true);
  v.setInt32(52, 12, true); // BGRA8888
  v.setUint8(56, 1);
  v.setInt32(57, -1, true); // no low resolution image
  v.setUint16(63, 1, true);
  for (let i = 0; i < width * height; i++) {
    out[header + i * 4] = rgba[i * 4 + 2];
    out[header + i * 4 + 1] = rgba[i * 4 + 1];
    out[header + i * 4 + 2] = rgba[i * 4];
    out[header + i * 4 + 3] = rgba[i * 4 + 3];
  }
  return out;
}
