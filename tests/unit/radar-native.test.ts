import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { analyzeArtifact, confidence } from '../../src/radar/analysis.js';
import {
  candidates,
  ChunkScanner,
  digestNativeTarball,
  platformOf,
  plausibleId,
} from '../../src/radar/native.js';

// Shaped like real Codex CLI binaries: Rust packs string literals end to end, and the binary embeds a
// JSON model catalog. A new slug in that catalog is exactly what a pre-release leak looks like.
const BINARY = Buffer.concat([
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 1, 2]),
  Buffer.from('GPT-6.2 Solgpt-6.2-astraopenai.gpt-6.2-astraGPT-6.2 Astragpt-6-lunagpt-6.1-terra\0', 'latin1'),
  Buffer.from('    {\n      "slug": "gpt-6.3-astra",\n      "prefer_websockets": true\n    },', 'latin1'),
  Buffer.alloc(4096, 0xaa),
  Buffer.from('reasoning_effortgpt-6.1-t\0o3-mini\0to3x\0hello o4\0', 'latin1'),
]);

describe('native binary scanning', () => {
  it('recognises platform builds', () => {
    expect(platformOf('0.177.0-alpha.7-linux-x64')).toBe('linux-x64');
    expect(platformOf('0.177.0-alpha.7-win32-arm64')).toBe('win32-arm64');
    expect(platformOf('0.177.0-alpha.7')).toBeNull();
  });

  it('splits packed literals and namespaces', () => {
    const ids = candidates(
      'GPT-6.2 Solgpt-6.2-astraopenai.gpt-6.2-astraGPT-6.2 Astragpt-6-lunagpt-6.1-terra',
    ).map((c) => c.id);
    expect(ids).toEqual(['gpt-6.2-astra', 'gpt-6.2-astra', 'gpt-6-luna', 'gpt-6.1-terra']);
    expect(plausibleId('o3-mini')).toBe(true);
    expect(plausibleId('o3x')).toBe(false);
    expect(plausibleId('gpt-6.2-astrareasoningeffortverylongsegment')).toBe(false);
  });

  it('finds catalog slugs across chunk boundaries and drops fragments', () => {
    const s = new ChunkScanner(1000);
    for (let i = 0; i < BINARY.length; i += 37) s.push(BINARY.subarray(i, i + 37));
    const d = s.digest();
    expect(d.models).toEqual(['gpt-6.3-astra']);
    expect(d.strings).toEqual(
      expect.arrayContaining(['gpt-6.2-astra', 'gpt-6-luna', 'gpt-6.1-terra', 'o3-mini']),
    );
    expect(d.strings).not.toContain('gpt-6.1-t');
  });

  it('streams a gzipped npm tarball without buffering it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'radar-native-'));
    writeFileSync(join(dir, 'codex'), BINARY);
    execFileSync('tar', ['czf', join(dir, 'pkg.tgz'), '--transform', 's,^,package/,', '-C', dir, 'codex']);
    const tgz = readFileSync(join(dir, 'pkg.tgz'));
    let raw = 0;
    const d = await digestNativeTarball(
      Readable.from([tgz.subarray(0, 100), tgz.subarray(100)]),
      { unpackedBytes: 1e7, maxIds: 100 },
      (c) => (raw += c.length),
    );
    expect(raw).toBe(tgz.length);
    expect(d.files).toBe(1);
    expect(d.models).toEqual(['gpt-6.3-astra']);
    await expect(
      digestNativeTarball(Readable.from([tgz]), { unpackedBytes: 100, maxIds: 100 }),
    ).rejects.toThrow('unpacked scan budget');
  });

  it('feeds the analyzer: catalog slugs are model configuration strong enough for review', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'radar-digest-'));
    const file = join(dir, 'digest');
    writeFileSync(file, JSON.stringify({ models: ['gpt-6.3-astra'], strings: ['gpt-6.2-sol'] }));
    const snap = await analyzeArtifact(file, 'json', 'OpenAI', {
      extractedBytes: 1e6,
      singleFile: 'native/linux-x64/model-strings.json',
    });
    const astra = snap.signals.find((s) => s.identifier === 'gpt-6.3-astra')!;
    expect(astra.context).toBe('configuration');
    expect(confidence(astra, true, 1).score).toBeGreaterThanOrEqual(70);
    const sol = snap.signals.find((s) => s.identifier === 'gpt-6.2-sol')!;
    expect(confidence(sol, true, 1).score).toBeGreaterThanOrEqual(30);
  });
});

describe('native platform builds in npm discovery', () => {
  it('keeps one platform per release, in its own lane', async () => {
    const { RADAR_SOURCES } = await import('../../src/radar/registry.js');
    const { discover } = await import('../../src/radar/adapters.js');
    const codex = RADAR_SOURCES.find((s) => s.id === 'codex')!;
    const pkg = (v: string) => ({
      dist: {
        integrity: `sha512-${Buffer.alloc(64).toString('base64')}`,
        tarball: `https://registry.npmjs.org/@openai/codex/-/codex-${v}.tgz`,
      },
      repository: { url: 'git+https://github.com/openai/codex.git' },
    });
    const versions = [
      '0.177.0-alpha.7',
      '0.177.0-alpha.7-linux-x64',
      '0.177.0-alpha.7-darwin-arm64',
      '0.177.0-alpha.7-win32-x64',
      '0.176.0',
      '0.176.0-linux-x64',
    ];
    const result = discover(codex, {
      name: '@openai/codex',
      'dist-tags': { latest: '0.176.0' },
      time: {},
      versions: Object.fromEntries(versions.map((v) => [v, pkg(v)])),
    });
    expect(result.versions.map((v) => [v.version, v.lane]).sort()).toEqual([
      ['0.176.0', 'stable'],
      ['0.176.0-linux-x64', 'stable/linux-x64'],
      ['0.177.0-alpha.7', 'pre-alpha'],
      ['0.177.0-alpha.7-linux-x64', 'pre-alpha/linux-x64'],
    ]);
  });
});
