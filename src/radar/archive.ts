import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { Parser } from 'tar';
import { openPromise } from 'yauzl';
import type { ArtifactFormat } from './adapters.js';

export const FILE_LIMIT = 12_000;
export const ENTRY_LIMIT = 24_000_000;
const readLimit = 2_500_000;
const annotatedLimit = 24_000_000;
const safeSegment = /^[\p{L}\p{N}\p{M}@_.+ ()#,-]+$/u;

export function archivePath(raw: string) {
  const name = raw.replace(/\/$/, '');
  const parts = name.split('/');
  if (
    name.length > 240 ||
    parts.length > 24 ||
    parts.some((part) => !safeSegment.test(part) || part === '.' || part === '..')
  )
    throw new Error('unsafe archive path');
  return name;
}

export interface ArchiveMember {
  path: string;
  size: number;
  chunks: AsyncIterable<Uint8Array> | null;
}

async function* zip(path: string): AsyncIterable<ArchiveMember> {
  const dir = await openPromise(path, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true });
  try {
    if (dir.entryCount > FILE_LIMIT) throw new Error('too many archive entries');
    for await (const entry of dir.eachEntry()) {
      if (entry.isEncrypted()) throw new Error('encrypted archive entry');
      const file = archivePath(entry.fileName);
      const type = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (entry.fileName.endsWith('/')) {
        if (entry.uncompressedSize || (type !== 0 && type !== 0o040000))
          throw new Error('invalid archive directory');
        yield { path: file, size: 0, chunks: null };
        continue;
      }
      if (type !== 0 && type !== 0o100000) throw new Error('archive link or special entry');
      // Open lazily: check member limits before starting a decompressor.
      async function* chunks() {
        yield* (await dir.openReadStreamPromise(entry)) as AsyncIterable<Buffer>;
      }
      yield { path: file, size: entry.uncompressedSize, chunks: chunks() };
    }
  } finally {
    dir.close();
  }
}

export interface ArchiveLimits {
  extractedBytes: number;
  files?: number;
  entryBytes?: number;
  sourceMaps?: boolean;
  singleFile?: string;
}

type Inspect = (file: string, bytes: Buffer | null, size: number) => void;

export async function inspectArchive(
  path: string,
  format: ArtifactFormat,
  limits: ArchiveLimits,
  inspect: Inspect,
) {
  let count = 0;
  let unpacked = 0;
  let annotated = 0;
  const paths = new Set<string>();
  function member(name: string, size: number, isFile: boolean) {
    if (++count > (limits.files ?? FILE_LIMIT)) throw new Error('too many archive entries');
    if (!Number.isSafeInteger(size) || size < 0 || size > (limits.entryBytes ?? ENTRY_LIMIT))
      throw new Error('archive entry exceeded byte budget');
    unpacked += size;
    if (unpacked > limits.extractedBytes) throw new Error('archive exceeded unpacked byte budget');
    if (!isFile) return false;
    if (paths.has(name)) throw new Error('duplicate archive path');
    paths.add(name);
    if (name.endsWith('.map') && !limits.sourceMaps) return false;
    const limit =
      /\.(?:js|mjs|cjs|ts|json|ya?ml|py|rs|go|md|map|txt|toml|wasm|bin)$/i.test(name) ||
      /(?:^|\/)(?:METADATA|PKG-INFO)$/.test(name)
        ? limits.singleFile === name
          ? 8_000_000
          : readLimit
        : 0;
    if (!limit || size > limit || annotated + size > annotatedLimit) return false;
    annotated += size;
    return true;
  }
  if (format === 'tgz') {
    const parser = new Parser({ strict: true, maxMetaEntrySize: 32_768 });
    let rawBytes = 0;
    let file: { name: string; size: number; chunks: Uint8Array[] | null } | undefined;
    let ended = false;
    function drain() {
      for (let event = parser.next(); event; event = parser.next()) {
        switch (event.type) {
          case 'entry': {
            const entry = event.entry;
            const name = archivePath(entry.path);
            if (entry.type === 'Directory') {
              if (entry.size) throw new Error('invalid tar directory');
              member(name, 0, false);
              break;
            }
            if (entry.type !== 'File' && entry.type !== 'OldFile')
              throw new Error('archive link or special entry');
            file = { name, size: entry.size, chunks: member(name, entry.size, true) ? [] : null };
            break;
          }
          case 'body':
            file?.chunks?.push(Buffer.from(event.data));
            break;
          case 'entryEnd':
            if (file)
              inspect(file.name, file.chunks ? Buffer.concat(file.chunks, file.size) : null, file.size);
            file = undefined;
            break;
          case 'end':
            ended = true;
            break;
        }
      }
    }
    await pipeline(createReadStream(path), createGunzip(), async (input: AsyncIterable<Buffer>) => {
      for await (const chunk of input) {
        rawBytes += chunk.length;
        if (rawBytes > limits.extractedBytes) throw new Error('tar exceeded decompression budget');
        parser.push(chunk);
        drain();
      }
      parser.end();
      drain();
    });
    if (!ended || file) throw new Error('incomplete tar archive');
  } else {
    const entries =
      format === 'zip'
        ? zip(path)
        : [
            {
              path: archivePath(limits.singleFile ?? 'model-metadata.json'),
              size: (await stat(path)).size,
              chunks: createReadStream(path),
            },
          ];
    for await (const f of entries) {
      if (!member(f.path, f.size, f.chunks !== null)) {
        if (f.chunks) inspect(f.path, null, f.size);
        continue;
      }
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for await (const chunk of f.chunks!) {
        if (!(chunk instanceof Uint8Array)) throw new Error('invalid archive byte stream');
        bytes += chunk.length;
        if (bytes > f.size) throw new Error('archive entry exceeded declared size');
        chunks.push(chunk);
      }
      if (bytes !== f.size) throw new Error('incomplete archive entry');
      inspect(f.path, Buffer.concat(chunks, bytes), bytes);
    }
  }
}
