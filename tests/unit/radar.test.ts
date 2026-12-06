import { radarCommand } from '../../src/commands/radar.js';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tarFixture } from '../helpers/radar.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CID, parseCustomId } from '../../src/components/ids.js';
import { appConfigSchema } from '../../src/configuration/schema.js';
import { discover } from '../../src/radar/adapters.js';
import { analyzeArtifact, cleanText, confidence, decodeText } from '../../src/radar/analysis.js';
import { inspectArchive } from '../../src/radar/archive.js';
import { integrityCheck } from '../../src/radar/artifacts.js';
import {
  publicationPolicy,
  type PublicationSettings,
  type VerificationGates,
} from '../../src/radar/policy.js';
import { officialGitHubReleases } from '../../src/radar/reconciliation.js';
import { metadataUrl, permitArtifact, permitMetadata, RADAR_SOURCES } from '../../src/radar/registry.js';
import { requiredLevel } from '../../src/security/authz.js';

function wheel(file: string, text: string, mode = 0o100644) {
  const name = Buffer.from(file);
  const bytes = Buffer.from(text);
  const local = Buffer.alloc(30);
  const central = Buffer.alloc(46);
  const end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(bytes.length, 18);
  local.writeUInt32LE(bytes.length, 22);
  local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(0x314, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(bytes.length, 20);
  central.writeUInt32LE(bytes.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(mode * 65536, 38);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + bytes.length, 16);
  return Buffer.concat([local, name, bytes, central, name, end]);
}

const npm = RADAR_SOURCES.find((s) => s.id === 'openai-npm')!;
const pypi = RADAR_SOURCES.find((s) => s.id === 'openai-pypi')!;
const sha = '0'.repeat(64);
const sri = `sha512-${createHash('sha512').update('fixture').digest('base64')}`;
const artifact = (v: string) => ({
  dist: { integrity: sri, tarball: `https://registry.npmjs.org/openai/-/openai-${v}.tgz` },
  repository: { url: 'git+https://github.com/openai/openai-node.git' },
});
const latest = { name: 'openai', 'dist-tags': { latest: '1.10.0', beta: '2.0.0-beta.7' } };

describe('Radar official source metadata', () => {
  it('verifies npm identity and tracks tags, publication times, deprecations and prereleases', () => {
    const result = discover(npm, {
      ...latest,
      time: { '1.10.0': '2025-04-05T00:00:00Z' },
      versions: {
        '2.0.0-beta.7': artifact('2.0.0-beta.7'),
        '1.10.0': artifact('1.10.0'),
        '1.2.0': { ...artifact('1.2.0'), deprecated: 'obsolete' },
      },
    });
    expect(result.versions.map((r) => r.version)).toEqual(['1.2.0', '1.10.0', '2.0.0-beta.7']);
    expect(result.versions[1]).toMatchObject({ publishedAt: Date.UTC(2025, 3, 5), lane: 'stable' });
    expect(result.versions[2]?.lane).toBe('pre-beta');
    expect(result.metadata).toMatchObject({ tags: latest['dist-tags'], deprecated: ['1.2.0'] });
    expect(() =>
      discover(npm, {
        ...latest,
        versions: { '1.10.0': { ...artifact('1.10.0'), repository: 'https://other.example/openai' } },
      }),
    ).toThrow('upstream');
  });

  it('selects a public wheel, skips yanked files and records PyPI digests', () => {
    const url = (suffix: string) => `https://files.pythonhosted.org/packages/00/11/aa/openai-2.0rc1${suffix}`;
    const file = (suffix: string) => ({
      filename: `openai-2.0rc1${suffix}`,
      url: url(suffix),
      digests: { sha256: sha },
    });
    const result = discover(pypi, {
      info: { name: 'openai', version: '2.0rc1', project_urls: { Repository: pypi.ownership } },
      releases: {
        '2.0rc1': [file('.tar.gz'), file('-py3-none-any.whl')],
        '1.0.0': [{ ...file('.tar.gz'), yanked: true }],
      },
    });
    expect(result.versions).toMatchObject([
      { version: '2.0rc1', format: 'zip', integrity: `sha256:${sha}`, lane: 'prerelease' },
    ]);
    expect(result.metadata).toMatchObject({ yanked: 1 });
  });

  it('locks downloads and redirect targets to their approved distribution paths', () => {
    for (const url of [
      'https://registry.npmjs.org/other/-/openai-1.0.tgz',
      'https://registry.npmjs.org/openai/-/openai-1.0.tgz?token=secret',
      'https://downloads.example/openai/-/openai-1.tgz',
      'https://127.0.0.1/openai/-/openai-1.tgz',
    ])
      expect(permitArtifact(npm, new URL(url))).toBe(false);
    expect(permitMetadata(pypi, new URL(metadataUrl(pypi)))).toBe(true);
    expect(permitMetadata(pypi, new URL('https://pypi.org/pypi/other/json'))).toBe(false);
    expect(integrityCheck(sri)?.alg).toBe('sha512');
    expect(() => integrityCheck('sha1-aaa')).toThrow('unsupported');
  });

  it('pins the official spec to a public commit and exact machine-readable file', () => {
    const spec = RADAR_SOURCES.find((s) => s.id === 'openai-openapi')!;
    const commit = 'a'.repeat(40);
    expect(metadataUrl(spec)).toContain('path=openapi.json');
    const version = discover(spec, [{ sha: commit, commit: { committer: { date: '2025-01-01T00:00:00Z' } } }])
      .versions[0]!;
    expect(version.format).toBe('json');
    expect(permitArtifact(spec, new URL(version.url))).toBe(true);
    expect(permitArtifact(spec, new URL(version.url.replace('openapi.json', 'README.md')))).toBe(false);
  });

  it('distinguishes official releases on pinned model repositories from SDK releases', () => {
    const r = [
      {
        tag_name: 'llama-99-radarcheck',
        body: 'We release llama-99-radarcheck today. The weights are now available.',
        published_at: '2025-01-01T00:00:00Z',
        draft: false,
        prerelease: false,
      },
    ];
    const llama = RADAR_SOURCES.find((s) => s.id === 'llama')!;
    expect(officialGitHubReleases(llama, r)).toMatchObject([
      { identifier: 'llama-99-radarcheck', status: 'released' },
    ]);
    expect(officialGitHubReleases(npm, r)).toEqual([]);
    expect(officialGitHubReleases(llama, [{ ...r[0], draft: true }])).toEqual([]);
  });
});

describe('Radar bounded static analysis', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'epoch-radar-unit-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const limits = { extractedBytes: 80_000, files: 10, entryBytes: 10_000 };

  it('extracts AST routing, enums, YAML model values and UTF-16 byte positions without running code', async () => {
    const path = join(root, 'artifact');
    const code =
      '/* 🐈 */\nconst routes = { "gpt-99-radarcheck": { contextWindow: 12345 } };\n' +
      'enum Models { Next = "gpt-98-radarcheck" }\nthrow new Error("must not run");';
    const bytes = Buffer.concat([Buffer.from([255, 254]), Buffer.from(code, 'utf16le')]);
    await writeFile(
      path,
      tarFixture([
        { name: 'package/client.ts', data: bytes },
        { name: 'package/models.yaml', data: 'model_id: arctic-radarcheck\n' },
      ]),
    );
    const result = await analyzeArtifact(path, 'tgz', 'OpenAI', limits);
    expect(result.signals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          identifier: 'gpt-99-radarcheck',
          category: 'context window modification',
          value: 12345,
          line: 2,
        }),
        expect.objectContaining({
          identifier: 'gpt-98-radarcheck',
          context: 'enum',
          offset: 2 + code.indexOf('"gpt-98') * 2,
        }),
        expect.objectContaining({ identifier: 'arctic-radarcheck', rule: 'model/explicit-codename@1' }),
      ]),
    );
    expect(decodeText(Buffer.from([0xc0, 0x80]))).toBeNull();
  });

  it('caps fixture, generic future regex and comment claims and drops sensitive excerpts', async () => {
    const path = join(root, 'artifact');
    await writeFile(
      path,
      tarFixture([
        { name: 'package/tests/client.ts', data: 'const modelId = "gpt-99-radarcheck";' },
        { name: 'package/router.ts', data: String.raw`const route = /^gpt-\d+/; // "gpt-97-radarcheck"` },
        {
          name: 'package/untrusted.ts',
          data: 'const modelId = "gpt-96-radarcheck"; const secret = "controlledfixturesecret1234567";',
        },
      ]),
    );
    const result = await analyzeArtifact(path, 'tgz', 'OpenAI', limits);
    expect(result.sensitive).toBe(true);
    expect(result.signals.map((s) => s.identifier).sort()).toEqual(['gpt', 'gpt-99-radarcheck']);
    for (const signal of result.signals) expect(confidence(signal, true, 9).score).toBeLessThan(30);
    expect(cleanText('@everyone [host](https://some.example) private@example.org', 200)).not.toContain('@');
  });

  it.each([
    ['unsafe path', { name: 'package/../bad.ts', data: 'x' }],
    ['deep path', { name: `${'a/'.repeat(30)}x.ts`, data: 'x' }],
    ['symlink', { name: 'package/internal.ts', symlink: true }],
    ['oversized member', { name: 'package/client.ts', data: 'z'.repeat(12_000) }],
  ])('rejects a tar %s', async (_case, member) => {
    const path = join(root, 'artifact');
    await writeFile(path, tarFixture([member]));
    await expect(inspectArchive(path, 'tgz', limits, () => {})).rejects.toThrow();
  });

  it('bounds decompression, rejects ZIP traversal and links, and reads safe wheel members', async () => {
    const path = join(root, 'artifact');
    await writeFile(path, tarFixture([{ name: 'a.ts', data: 'z'.repeat(60_000) }]));
    await expect(inspectArchive(path, 'tgz', { ...limits, extractedBytes: 1500 }, () => {})).rejects.toThrow(
      'budget',
    );
    for (const [name, mode] of [
      ['../bad.py', 0o100644],
      ['thing.py', 0o120777],
    ] as const) {
      await writeFile(path, wheel(name, 'x', mode));
      await expect(inspectArchive(path, 'zip', limits, () => {})).rejects.toThrow();
    }
    await writeFile(path, wheel('openai/client.py', 'model = "gpt-99-radarcheck"'));
    await expect(analyzeArtifact(path, 'zip', 'OpenAI', limits)).resolves.toMatchObject({
      signals: [{ identifier: 'gpt-99-radarcheck', context: 'configuration' }],
    });
  });

  it('makes defaults opt-in and enforces command privileges and component IDs', () => {
    expect(appConfigSchema.parse({ discord: {} }).radar.enabled).toBe(false);
    expect(() => appConfigSchema.parse({ discord: {}, radar: { maxCacheBytes: 1 } })).toThrow();
    expect(requiredLevel('radar', 'approve')).toBe('moderator');
    expect(radarCommand.data.options).toHaveLength(25);
    expect(radarCommand.data.options?.some((o) => o.name === 'configure')).toBe(true);
    expect(requiredLevel('radar', 'rescan')).toBe('admin');
    expect(requiredLevel('radar', 'latest')).toBe('member');
    expect(parseCustomId(CID.radar('follow', 24))).toEqual({ ns: 'radar', action: 'follow', args: ['24'] });
  });
});

describe('Radar publication policy', () => {
  const settings: PublicationSettings = {
    publication_mode: 'hybrid',
    auto_publish_threshold: 85,
    flash_threshold: 90,
    flash_channel_id: null,
    notifications: 0,
  };
  const gates: VerificationGates = {
    authentic: true,
    integrity: true,
    reproducible: true,
    novel: true,
    specific: true,
    meaningful: true,
    independent: true,
    clean: true,
    fresh: true,
  };
  const facts = {
    gates,
    score: 90,
    status: 'corroborated' as const,
    officialVerified: false,
    alreadyAnnounced: false,
    alreadyConfirmed: false,
    hasChannel: true,
  };

  it.each([
    [29, 'discard'],
    [30, 'archive'],
    [49, 'archive'],
    [50, 'review'],
    [69, 'review'],
    [70, 'priority-review'],
    [84, 'priority-review'],
    [85, 'technical'],
    [100, 'technical'],
  ])('applies the editorial cutoffs at %i', (score, action) => {
    expect(publicationPolicy(settings, { ...facts, score }).action).toBe(action);
  });

  it('requires every gate, excludes weak contexts and avoids duplicate technical alerts', () => {
    for (const key of Object.keys(gates))
      expect(
        publicationPolicy(settings, {
          ...facts,
          gates: { ...gates, [key]: false },
        }),
      ).toMatchObject({ action: 'priority-review', failed: [key] });
    expect(publicationPolicy(settings, { ...facts, score: 23 }).action).toBe('discard');
    expect(publicationPolicy(settings, { ...facts, alreadyAnnounced: true }).action).toBe('priority-review');
    expect(publicationPolicy(settings, facts)).toMatchObject({ action: 'technical', flash: true });
    expect(publicationPolicy({ ...settings, flash_threshold: 99 }, facts).flash).toBe(false);
    expect(publicationPolicy({ ...settings, auto_publish_threshold: 95 }, facts).action).toBe(
      'priority-review',
    );
  });

  it.each(['disabled', 'manual', 'confirmed-only'] as const)(
    'does not auto-publish technical findings in %s mode',
    (mode) => {
      expect(publicationPolicy({ ...settings, publication_mode: mode }, facts).action).toBe(
        'priority-review',
      );
    },
  );

  it('uses verified official provenance independently of technical strength', () => {
    const official = {
      ...facts,
      score: 0,
      status: 'released' as const,
      officialVerified: true,
      alreadyAnnounced: true,
    };
    expect(publicationPolicy(settings, official).action).toBe('official');
    expect(publicationPolicy({ ...settings, publication_mode: 'confirmed-only' }, official).action).toBe(
      'official',
    );
    expect(publicationPolicy({ ...settings, publication_mode: 'manual' }, official).action).toBe(
      'priority-review',
    );
    expect(publicationPolicy(settings, { ...official, officialVerified: false }).action).toBe(
      'priority-review',
    );
    expect(publicationPolicy(settings, { ...official, alreadyConfirmed: true }).action).toBe('archive');
  });

  it('requires server admin for every policy change and moderator for retraction', () => {
    for (const action of [
      'publication-mode',
      'flash-threshold',
      'auto-publish-threshold',
      'notifications',
      'alert-channel',
    ])
      expect(requiredLevel('radar', action)).toBe('admin');
    expect(requiredLevel('radar', 'retract')).toBe('moderator');
  });
});
