/** Writes a map's minimap into the game: the overview texture and material, and the map's `.res`. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface MinimapFiles {
  vtf: Buffer;
  vmt: string;
  res: string;
}

/** The mark in a material the editor wrote (see src/minimap/frame.ts). */
const MARK = '// Made by Simple Hammer Editor';

export interface MinimapState {
  /** Whether the game folder already has an overview for this map, and whether the editor made it. */
  exists: boolean;
  ours: boolean;
  /** The map's `.res` as it stands (null: none). */
  res: string | null;
}

/** `elsewhere`: the game already gets an overview of this map from somewhere else (a packed file, another search path). */
export function minimapState(modDir: string, map: string, elsewhere = false): MinimapState {
  const dir = join(modDir, 'materials', 'overviews');
  const vmt = join(dir, `${map}.vmt`), res = join(modDir, 'maps', `${map}.res`);
  const exists = elsewhere || existsSync(join(dir, `${map}.vtf`)) || existsSync(vmt);
  return {
    exists,
    ours: existsSync(vmt) && readFileSync(vmt, 'latin1').startsWith(MARK),
    res: existsSync(res) ? readFileSync(res, 'latin1') : null,
  };
}

/** Keeps the first version of a file that someone else made, beside it as `.bak`. */
function backUp(file: string): string | null {
  const bak = `${file}.bak`;
  if (!existsSync(file) || existsSync(bak)) return null;
  copyFileSync(file, bak);
  return bak;
}

/**
 * Writes the three files. A minimap the editor did not make is only replaced when `replace` is set, and is backed up
 * first; so is a `.res` that is changed for the first time.
 */
export function writeMinimap(modDir: string, map: string, files: MinimapFiles, replace = false, elsewhere = false): { written: string[]; backups: string[] } {
  const state = minimapState(modDir, map, elsewhere);
  if (state.exists && !state.ours && !replace) throw new Error('exists');
  const dir = join(modDir, 'materials', 'overviews'), maps = join(modDir, 'maps');
  mkdirSync(dir, { recursive: true });
  mkdirSync(maps, { recursive: true });
  const vtf = join(dir, `${map}.vtf`), vmt = join(dir, `${map}.vmt`), res = join(maps, `${map}.res`);
  const backups: (string | null)[] = [];
  if (state.exists && !state.ours) backups.push(backUp(vtf), backUp(vmt));
  if (state.res !== null) backups.push(backUp(res));
  writeFileSync(vtf, files.vtf);
  writeFileSync(vmt, files.vmt, 'latin1');
  writeFileSync(res, files.res, 'latin1');
  return { written: [vtf, vmt, res], backups: backups.filter((b): b is string => !!b) };
}
