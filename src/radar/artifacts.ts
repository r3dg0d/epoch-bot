import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { type AppConfig } from '../configuration/schema.js';
import { robotsAllows } from '../research/sources/web.js';
import { fetchPublicStream, HttpError } from '../security/net.js';
import { type RadarVersion } from './adapters.js';
import { digestNativeTarball } from './native.js';
import { permitArtifact, type RadarSource } from './registry.js';

const digestName = /^[a-f0-9]{64}$/;
const tempName = /^\.part-[a-f0-9-]{36}$/;
const hour = 3_600_000;
type Limits = Pick<AppConfig['radar'], 'maxArtifactBytes' | 'maxCacheBytes' | 'artifactRetentionDays'>;

export function integrityCheck(integrity: string | null) {
  if (!integrity) return null;
  const hex = /^sha256:([a-f0-9]{64})$/.exec(integrity);
  if (hex) return { alg: 'sha256', expected: hex[1]!, encoding: 'hex' as const };
  for (const alg of ['sha512', 'sha384', 'sha256']) {
    const length = { sha512: 64, sha384: 48, sha256: 32 }[alg]!;
    for (const token of integrity.split(/\s+/)) {
      const expected = token.startsWith(`${alg}-`) ? token.slice(alg.length + 1) : '';
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(expected)) continue;
      const value = Buffer.from(expected, 'base64');
      if (value.length === length && value.toString('base64') === expected)
        return { alg, expected, encoding: 'base64' as const };
    }
  }
  throw new Error('unsupported registry integrity');
}

export class ArtifactCache {
  private pins = new Map<string, number>();
  private reservations = 0;

  constructor(
    private readonly directory: string,
    private readonly limits: Limits,
    private readonly transfer = fetchPublicStream,
  ) {}

  path(hash: string): string {
    if (!digestName.test(hash)) throw new Error('invalid cache digest');
    return join(this.directory, hash);
  }

  private async ready() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const stat = await lstat(this.directory);
    if (!stat.isDirectory() || (stat.mode & 0o077) !== 0)
      throw new Error('Radar cache must be a private directory');
  }

  private async inventory(now: number) {
    await this.ready();
    const files: Array<{ name: string; bytes: number; time: number }> = [];
    for (const entry of await readdir(this.directory, { withFileTypes: true })) {
      if (!entry.isFile() || (!digestName.test(entry.name) && !tempName.test(entry.name))) continue;
      const file = join(this.directory, entry.name);
      const stat = await lstat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      if (tempName.test(entry.name) && stat.mtimeMs < now - hour) {
        await unlink(file).catch(() => undefined);
        continue;
      }
      files.push({ name: entry.name, bytes: stat.size, time: stat.mtimeMs });
    }
    return files.sort((a, b) => a.time - b.time);
  }

  async prune(required = 0, now = Date.now()) {
    const files = await this.inventory(now);
    let total = files.reduce((sum, f) => sum + f.bytes, 0);
    for (const f of files) {
      if (this.pins.has(f.name) || !digestName.test(f.name)) continue;
      if (
        total + required <= this.limits.maxCacheBytes &&
        f.time >= now - this.limits.artifactRetentionDays * 24 * hour
      )
        continue;
      await unlink(this.path(f.name)).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err;
      });
      total -= f.bytes;
    }
    if (total + required > this.limits.maxCacheBytes) throw new Error('Radar cache budget exhausted');
    return total;
  }

  async size() {
    return (await this.inventory(Date.now())).reduce((sum, file) => sum + file.bytes, 0);
  }

  async remove(digest: string) {
    await unlink(this.path(digest)).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
  }

  pin(hash: string) {
    this.pins.set(hash, (this.pins.get(hash) ?? 0) + 1);
    return () => {
      const count = this.pins.get(hash) ?? 1;
      if (count === 1) this.pins.delete(hash);
      else this.pins.set(hash, count - 1);
    };
  }

  private async checkDocumentAccess(url: URL, signal?: AbortSignal) {
    const robots = new URL('/robots.txt', url.origin).href;
    try {
      const result = await this.transfer(
        robots,
        {
          permit: (next) => next.href === robots,
          maxBytes: 64_000,
          timeoutMs: 8_000,
          signal,
        },
        async (body) => {
          const buffers: Buffer[] = [];
          for await (const part of body) buffers.push(part);
          return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers));
        },
      );
      const rules = result.value;
      if (
        rules === undefined ||
        rules.split('\n').some((line) => line.length > 200 || line.split('*').length > 5) ||
        !robotsAllows(rules, url.pathname)
      )
        throw new Error('public document access excluded by robots policy');
    } catch (err) {
      // An explicitly absent file carries no robots rules. An unavailable or restricted check fails closed.
      if (!(err instanceof HttpError) || (err.status !== 404 && err.status !== 410)) throw err;
    }
  }

  async obtain(source: RadarSource, version: RadarVersion, signal?: AbortSignal) {
    const url = new URL(version.url);
    if (source.document) {
      if (!permitArtifact(source, url)) throw new Error('unapproved public document URL');
      await this.checkDocumentAccess(url, signal);
    }
    const allowance = Math.min(this.limits.maxCacheBytes, this.limits.maxArtifactBytes);
    const check = integrityCheck(version.integrity);
    if (!check && (source.kind === 'npm' || source.kind === 'pypi'))
      throw new Error('registry integrity required');
    const temporary = join(this.directory, `.part-${randomUUID()}`);
    this.reservations += allowance;
    try {
      await this.prune(this.reservations);
      const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
      const sha256 = createHash('sha256');
      const expected = check && createHash(check.alg);
      let bytes = 0;
      try {
        const result = await this.transfer(
          version.url,
          {
            permit: (url) => permitArtifact(source, url),
            maxBytes: allowance,
            timeoutMs: 40_000,
            signal,
          },
          async (body) => {
            for await (const chunk of body) {
              bytes += chunk.length;
              if (bytes > allowance) throw new Error('artifact exceeded acquisition budget');
              sha256.update(chunk);
              expected?.update(chunk);
              let offset = 0;
              while (offset < chunk.length) {
                const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset, null);
                if (bytesWritten <= 0) throw new Error('artifact write made no progress');
                offset += bytesWritten;
              }
            }
          },
        );
        if (result.status !== 200 || !bytes) throw new Error('artifact returned no bytes');
        if (check && expected?.digest(check.encoding) !== check.expected)
          throw new Error('registry digest mismatch');
        await handle.sync();
      } finally {
        await handle.close();
      }
      const digest = sha256.digest('hex');
      const release = this.pin(digest);
      try {
        await rename(temporary, this.path(digest));
        return { digest, bytes, release };
      } catch (err) {
        release();
        throw err;
      }
    } finally {
      this.reservations -= allowance;
      await unlink(temporary).catch(() => undefined);
    }
  }

  /**
   * Native platform build: stream the package through the binary scanner instead of caching it, verify
   * the registry digest on the way, and cache only the small JSON digest for the normal analyzer.
   */
  async digestNative(
    source: RadarSource,
    version: RadarVersion,
    limits: { transferBytes: number; unpackedBytes: number },
    signal?: AbortSignal,
  ) {
    const check = integrityCheck(version.integrity);
    if (!check) throw new Error('registry integrity required');
    const expected = createHash(check.alg);
    let raw = 0;
    const result = await this.transfer(
      version.url,
      {
        permit: (url) => permitArtifact(source, url),
        maxBytes: limits.transferBytes,
        timeoutMs: 300_000,
        signal,
      },
      (body) =>
        digestNativeTarball(body, { unpackedBytes: limits.unpackedBytes, maxIds: 20_000 }, (chunk) => {
          raw += chunk.length;
          expected.update(chunk);
        }),
    );
    if (result.status !== 200 || !raw || !result.value) throw new Error('artifact returned no bytes');
    if (expected.digest(check.encoding) !== check.expected) throw new Error('registry digest mismatch');
    const json = Buffer.from(
      JSON.stringify({ models: result.value.models, strings: result.value.strings }, null, 1) + '\n',
    );
    await this.ready();
    const digest = createHash('sha256').update(json).digest('hex');
    const temporary = join(this.directory, `.part-${randomUUID()}`);
    const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    try {
      await handle.writeFile(json);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const release = this.pin(digest);
    try {
      await rename(temporary, this.path(digest));
    } catch (err) {
      release();
      await unlink(temporary).catch(() => undefined);
      throw err;
    }
    return {
      digest,
      bytes: json.length,
      release,
      scanned: { files: result.value.files, unpackedBytes: result.value.unpackedBytes },
    };
  }
}
