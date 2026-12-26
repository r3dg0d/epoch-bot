import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findAssetsDir } from '../emojis/generator.js';

/**
 * Edition artwork. The packaged originals say 2027/2057, so a later edition uses only files made for it
 * (`<name>-<year>.png`) and otherwise publishes without images.
 */
export async function horizonArt(year: number, name: string): Promise<{ name: string; data: Buffer } | null> {
  const file = year === 2027 ? `${name}.png` : `${name}-${year}.png`;
  let data: Buffer;
  try {
    data = await readFile(join(findAssetsDir(), '..', 'horizon', file));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  if (data.length > 8 * 1024 * 1024 || data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
    throw new Error(`Horizon artwork ${file} is not a usable PNG.`);
  return { name: file, data };
}
