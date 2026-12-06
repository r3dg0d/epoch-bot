import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appConfigSchema } from '../../src/configuration/schema.js';
import { openDatabase, type Database } from '../../src/database/db.js';
import { discover, type fetchMetadata } from '../../src/radar/adapters.js';
import { analyzeArtifact } from '../../src/radar/analysis.js';
import { ArtifactCache } from '../../src/radar/artifacts.js';
import { RadarPublisher, radarEmbed, type RadarDelivery } from '../../src/radar/publisher.js';
import { RADAR_SOURCES } from '../../src/radar/registry.js';
import { RadarRepository } from '../../src/radar/repository.js';
import { RadarService } from '../../src/radar/service.js';
import type { fetchPublicStream } from '../../src/security/net.js';
import { tarFixture } from '../helpers/radar.js';

const def = RADAR_SOURCES.find((s) => s.id === 'openai-npm')!;
const lab = def.lab;
const model = 'gpt-99-radarcheck';
const baseline = 'const modelId = "gpt-4.1";';
const novel = `const modelId = "${model}";\nconst routing = {"${model}": { contextWindow: 2000 }};`;
const invalid = 'throw new Error("fixture only, never execute");';

describe('Radar end-to-end with offline public-source fixtures', () => {
  let root: string;
  let db: Database;
  let now: number;
  let service: RadarService;
  let releases: Record<string, { dist: { tarball: string; integrity: string }; repository: string }>;
  let newest: string;
  let bodies: Map<string, Buffer>;
  let cache: ArtifactCache;

  function add(version: string, text: string) {
    const tarball = `https://registry.npmjs.org/openai/-/openai-${version}.tgz`;
    const artifact = tarFixture([{ name: 'package/client.ts', data: text }]);
    releases[version] = {
      dist: { tarball, integrity: `sha512-${createHash('sha512').update(artifact).digest('base64')}` },
      repository: def.ownership,
    };
    bodies.set(tarball, artifact);
    newest = version;
    return tarball;
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'epoch-radar-test-'));
    db = openDatabase(join(root, 'epoch.db'));
    now = Date.UTC(2026, 6, 1);
    releases = {};
    newest = '1.0.0';
    bodies = new Map();
    const cfg = appConfigSchema.parse({
      discord: {},
      radar: { enabled: true, maxArtifactBytes: 1_000_000, maxCacheBytes: 2_000_000 },
      database: { path: join(root, 'epoch.db') },
    });
    const transfer: typeof fetchPublicStream = async (url, options, consume) => {
      if (!options.permit(new URL(url))) throw new Error('blocked fixture URL');
      const bytes = bodies.get(url);
      if (!bytes) return { status: 404, headers: {} };
      const chunks = Readable.from([bytes.subarray(0, 30), bytes.subarray(30)]) as AsyncIterable<Buffer>;
      return { status: 200, headers: {}, value: await consume(chunks, {}) };
    };
    const fetch: typeof fetchMetadata = (source) =>
      Promise.resolve({
        status: 200,
        headers: { etag: '"test"' },
        value: discover(source, { name: def.name, 'dist-tags': { latest: newest }, versions: releases }),
      });
    cache = new ArtifactCache(join(root, 'radar-artifacts'), cfg.radar, transfer);
    service = new RadarService(
      cfg,
      db,
      pino({ level: 'silent' }),
      {
        sources: [def],
        cache,
        fetch,
        analyze: (input) => analyzeArtifact(...input),
      },
      () => now,
    );
    service.repo.configure('guild-one', 'admin', true, false, 'output');
    add('1.0.0', baseline);
  });

  afterEach(async () => {
    await service.stop();
    db.close();
    await rm(root, { recursive: true, force: true });
  });

  async function poll() {
    now += 19 * 60_000;
    await service.tick();
  }

  it('baseline is silent, then compares immutable versions and separates government of approvals by guild', async () => {
    await service.tick();
    expect(service.repo.list('guild-one', 'pending', 1)).toEqual([]);
    add('1.1.0', novel);
    await poll();
    const pending = service.repo.list('guild-one', 'pending', 1);
    expect(pending.map((c) => c.category)).toEqual(
      expect.arrayContaining(['model routing change', 'context window modification']),
    );
    const card = pending.find((c) => c.category === 'model routing change')!;
    expect(card.status).toBe('artifact-observed');
    expect(JSON.parse(card.snapshot)).toMatchObject({
      previousVersion: '1.0.0',
      version: '1.1.0',
      source: 'openai',
    });
    const embed = radarEmbed(service.cfg, card, true, undefined, false).toJSON();
    expect(embed.fields?.some((f) => f.value.includes('Awaiting moderator'))).toBe(true);
    service.repo.configure('other-guild', 'admin', true, false, 'elsewhere');
    expect(service.repo.staffCard('other-guild', card.id, card.revision)).toBeUndefined();
    expect(
      service.repo.review('other-guild', card.id, card.revision, 'staff', 'approved', '', 'elsewhere'),
    ).toBe(false);
    expect(service.repo.review('guild-one', card.id, card.revision, 'staff', 'approved', '', 'output')).toBe(
      true,
    );
    expect(service.repo.review('guild-one', card.id, card.revision, 'racer', 'rejected', 'late')).toBe(false);
    expect(service.repo.publicCard('guild-one', card.id)).toBeUndefined();
    expect(service.repo.compare(card)).toContain('client.ts');

    const deliver: RadarDelivery = {
      find: () => Promise.resolve(null),
      send: vi.fn(() => Promise.resolve('sent-123')),
      edit: vi.fn(() => Promise.resolve()),
    };
    await new RadarPublisher(service.cfg, service.repo, deliver, { clock: () => now }).tick();
    expect(deliver.send).toHaveBeenCalledTimes(1);
    expect(service.repo.publicCard('other-guild', card.id)).toBeUndefined();
    expect(service.repo.publicCard('guild-one', card.id)?.revision).toBe(1);
    expect(service.repo.list('guild-one', 'approved', 1, model)).toHaveLength(1);
    expect(service.repo.summaries('guild-one', now - 86400_000, now + 1)).toHaveLength(1);

    service.repo.correct('guild-one', card.id, 'staff', 'retracted', 'Fixture retracted');
    await new RadarPublisher(service.cfg, service.repo, deliver, { clock: () => now }).tick();
    expect(deliver.edit).toHaveBeenCalledTimes(1);
    expect(service.repo.summaries('guild-one', now - 86400_000, now + 1)).toHaveLength(0);

    const path = join(root, 'backup.db');
    db.backupTo(path);
    const backup = openDatabase(path);
    try {
      const restored = new RadarRepository(backup, () => now);
      expect(restored.publicCard('guild-one', card.id)?.identifier).toBe(model);
      expect(restored.review('guild-one', card.id, 1, 'late', 'approved', '', 'output')).toBe(false);
    } finally {
      backup.close();
    }
  });

  it('reconciles explicit confirmation and invalidates approval of an unsent previous revision', async () => {
    await service.tick();
    add('1.1.0', novel);
    await poll();
    const card = service.repo
      .list('guild-one', 'pending', 1)
      .find((c) => c.category === 'model routing change')!;
    expect(service.repo.review('guild-one', card.id, 1, 'staff', 'approved', '', 'output')).toBe(true);
    const evidence = {
      identifier: model,
      lab,
      url: 'https://example.org/official-fixture',
      date: now,
      status: 'released' as const,
    };
    expect(service.repo.reconcile(evidence)).toBe(true);
    expect(service.repo.reconcile(evidence)).toBe(false);
    expect(service.repo.review('guild-one', card.id, 1, 'staff', 'approved', '', 'output')).toBe(false);
    const changed = service.repo.staffCard('guild-one', card.id, 2);
    expect(changed?.first_seen).toBe(card.first_seen);
    expect(changed?.status).toBe('released');
    expect(
      db.get('SELECT state FROM radar_publications WHERE event_id = ? AND revision = 1', [card.id]),
    ).toEqual({ state: 'cancelled' });
  });

  it('adopts a lost Discord response after restart and edits later approved revisions in place', async () => {
    await service.tick();
    add('1.1.0', novel);
    await poll();
    const card = service.repo
      .list('guild-one', 'pending', 1)
      .find((c) => c.category === 'model routing change')!;
    service.repo.review('guild-one', card.id, 1, 'staff', 'approved', '', 'output');
    const ids = new Map<string, string>();
    const send = vi.fn<RadarDelivery['send']>((_g, _c, payload) => {
      ids.set(payload.marker, 'sent-123');
      return Promise.reject(new Error('lost response'));
    });
    const adapter: RadarDelivery = {
      send,
      find: (_g, _c, marker) => Promise.resolve(ids.get(marker) ?? null),
      edit: vi.fn(() => Promise.resolve()),
    };
    await new RadarPublisher(service.cfg, service.repo, adapter, { clock: () => now }).tick();
    expect(service.repo.metrics('guild-one').unknown).toBe(1);
    // Queue the updated revision while the first delivery still has no message ID.
    service.repo.reconcile({
      identifier: model,
      lab,
      url: 'https://example.org/official-fixture',
      date: now,
      status: 'released',
    });
    service.repo.review('guild-one', card.id, 2, 'staff', 'approved', '', 'other-channel');
    now += 121_000;
    const restarted = new RadarRepository(db, () => now);
    await new RadarPublisher(service.cfg, restarted, adapter, { clock: () => now }).tick();
    await new RadarPublisher(service.cfg, restarted, adapter, { clock: () => now }).tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(adapter.edit).toHaveBeenCalledWith('guild-one', 'output', 'sent-123', expect.anything());
    expect(restarted.publicCard('guild-one', card.id)?.revision).toBe(2);
  });

  it('recovers an expired version lease, retires references, and rejects bytes with wrong integrity', async () => {
    await service.tick();
    add('1.1.0', novel);
    await poll();
    const v2 = db.get<{ id: number }>("SELECT id FROM radar_versions WHERE version='1.1.0'")!.id;
    db.run(
      `UPDATE radar_versions SET status = 'running', lease_until = ?, claim = 'lost', stage = 'analysis' WHERE id = ?`,
      [now - 1, v2],
    );
    await service.tick();
    expect(db.get('SELECT status FROM radar_versions WHERE id = ?', [v2])).toEqual({ status: 'done' });

    add('1.2.0', invalid);
    await poll();
    expect(service.repo.list('guild-one', 'pending', 1).some((r) => r.status === 'reference-removed')).toBe(
      true,
    );
    const url = add('1.3.0', baseline);
    bodies.set(url, Buffer.from('checksum mismatch fixture'));
    await poll();
    expect(db.get("SELECT status, error FROM radar_versions WHERE version = '1.3.0'")).toEqual({
      status: 'dead',
      error: 'registry digest mismatch',
    });
    expect((await readdir(join(root, 'radar-artifacts'))).some((n) => n.startsWith('.part'))).toBe(false);
    expect(await cache.prune(0, Date.now() + 40 * 86_400_000)).toBe(0);
  });

  it('stops early when globally disabled', async () => {
    const cfg = appConfigSchema.parse({ discord: {}, database: { path: join(root, 'disabled.db') } });
    const disabledDb = openDatabase(cfg.database.path);
    const fetch = vi.fn<typeof fetchMetadata>();
    try {
      const disabled = new RadarService(cfg, disabledDb, pino({ level: 'silent' }), {
        sources: [def],
        fetch,
        analyze: vi.fn(),
      });
      await disabled.tick();
      expect(fetch).not.toHaveBeenCalled();
      expect(disabled.repo.sources()).toEqual([]);
      await disabled.stop();
    } finally {
      disabledDb.close();
    }
  });
});
