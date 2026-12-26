import { ResourceStore } from '../../src/provisioning/store.js';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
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

  it('never queues a re-added old model, and closes a review once its model is public', async () => {
    await service.tick();
    add(
      '1.1.0',
      `${novel}\nconst old = {"gpt-4o-realtime-preview-2024-10-01": { contextWindow: 9 }};\nconst modelId2 = "gpt-4o-realtime-preview-2024-10-01";`,
    );
    await poll();
    const ids = () => service.repo.list('guild-one', 'pending', 1).map((c) => c.identifier);
    const detected = db.all<{ identifier: string }>('SELECT DISTINCT identifier FROM radar_events');
    expect(detected.map((e) => e.identifier)).toContain('gpt-4o-realtime-preview-2024-10-01');
    expect(new Set(ids())).toEqual(new Set([model]));

    // A model list now shows it: the open reviews are no longer about a discovery.
    db.exec(`INSERT INTO intel_sources(id,kind,class,name,technique,signal,interval_ms,updated_at)
      VALUES('or','openrouter-models','primary','OpenRouter','public-api','listed',1,1);
      INSERT INTO intel_items(id,source,external_id,url,excerpt,fetched_at,content_hash)
      VALUES(1,'or','x','https://openrouter.ai/x','x',${now},'h');
      INSERT INTO intel_mentions(item_id,identifier,kind,via,context) VALUES(1,'${model}','model','structured','x');`);
    await poll();
    expect(ids()).toEqual([]);
    expect(db.get("SELECT count(*) AS n FROM review_queue WHERE status = 'open'")).toEqual({ n: 0 });
    expect(db.get('SELECT reason FROM radar_reviews LIMIT 1')).toEqual({
      reason: expect.stringMatching(/^Not new: .+ is already on a public model list$/) as string,
    });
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
      verified: true,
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
      verified: true,
    });
    service.repo.review('guild-one', card.id, 2, 'staff', 'approved', '', 'other-channel');
    now += 121_000;
    const restarted = new RadarRepository(db, () => now);
    await new RadarPublisher(service.cfg, restarted, adapter, { clock: () => now }).tick();
    await new RadarPublisher(service.cfg, restarted, adapter, { clock: () => now }).tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(adapter.edit).not.toHaveBeenCalled();
    now += 121_000;
    await new RadarPublisher(service.cfg, restarted, adapter, { clock: () => now }).tick();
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

describe('Radar unattended hybrid lifecycle', () => {
  let db: Database;
  let repo: RadarRepository;
  let root: string;
  let now: number;
  const first = { ...def, lineage: 'sdk-fixture-origin', independentTechnicalOrigin: true };
  const second = {
    ...def,
    id: 'cli-fixture',
    name: 'cli-fixture',
    lineage: 'cli-fixture-origin',
    independentTechnicalOrigin: true,
  };
  const cfg = appConfigSchema.parse({ discord: {}, radar: { enabled: true } });

  beforeEach(async () => {
    now = Date.UTC(2026, 6, 1);
    root = await mkdtemp(join(tmpdir(), 'epoch-radar-policy-'));
    db = openDatabase(':memory:');
    repo = new RadarRepository(db, () => now);
    repo.seed([first, second], new Set([first.id, second.id]));
    new ResourceStore(db).set('guild', 'channel:ai-radar', 'text', 'managed-feed');
    repo.configure('guild', 'admin', true, false);
  });

  afterEach(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });

  async function ingest(source: typeof first, version: string, code: string) {
    now += 60_000;
    const path = join(root, 'fixture.tar.gz');
    const bytes = tarFixture([{ name: 'package/model.ts', data: code }]);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const sri = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    await writeFile(path, bytes);
    const row = repo.claimSource(source.id, 'registry.npmjs.org')!;
    repo.finishPoll(row, now, {
      versions: [
        {
          version,
          lane: 'stable',
          url: `https://registry.npmjs.org/${source.name}/-/${source.name}-${version}.tgz`,
          integrity: sri,
          format: 'tgz',
          publishedAt: now,
        },
      ],
      metadata: {},
    });
    const queued = repo.dueVersions().find((v) => v.source === source.id)!;
    const claim = repo.claimVersion(queued.id)!;
    repo.markAcquired(claim, digest, bytes.length);
    repo.analyze(
      source,
      claim,
      digest,
      await analyzeArtifact(path, 'tgz', source.lab, { extractedBytes: 50_000 }),
    );
  }

  const newModel = 'gpt-99-policycheck';
  const initial = 'const models = {"gpt-4.1": true};';
  const sdk = `export const modelRouting = { "${newModel}": { enabled: true } };`;
  const cli = `export type SupportedModels = "gpt-4.1" | "${newModel}";`;

  async function pair() {
    await ingest(first, '1.0.0', initial);
    await ingest(second, '1.0.0', initial);
    await ingest(first, '1.1.0', sdk);
    await ingest(second, '1.1.0', cli);
  }

  function delivery() {
    return {
      send: vi.fn<RadarDelivery['send']>(() => Promise.resolve('msg-1')),
      edit: vi.fn<RadarDelivery['edit']>(() => Promise.resolve()),
      find: vi.fn<RadarDelivery['find']>(() => Promise.resolve(null)),
    };
  }

  it('starts in manual, only enables automation explicitly, and respects pause and resume', async () => {
    expect(repo.guild('guild')?.publication_mode).toBe('manual');
    expect(repo.configurePublication('missing', 'admin', { publication_mode: 'hybrid' })).toBe(false);
    expect(
      repo.configurePublication('guild', 'admin', { publication_mode: 'hybrid', flash_channel_id: 'flash' }),
    ).toBe(true);
    repo.configure('guild', 'admin', true, true);
    await pair();
    expect(repo.list('guild', 'pending', 1).some((card) => card.identifier === newModel)).toBe(false);
    expect(repo.publications('guild', 1)).toMatchObject([
      { approval_kind: 'technical', is_flash: 1, state: 'queued' },
    ]);
    const transport = delivery();
    const worker = new RadarPublisher(cfg, repo, transport, { clock: () => now, hourlyLimit: () => 1 });
    await worker.tick();
    expect(transport.send).not.toHaveBeenCalled();
    repo.configure('guild', 'admin', true, false);
    await worker.tick();
    const payload = transport.send.mock.calls[0]?.[2];
    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(transport.send.mock.calls[0]?.[1]).toBe('flash');
    expect(payload?.embed.toJSON().title).toContain('EPOCH Radar Flash');
    expect(payload?.embed.toJSON().fields?.some((f) => f.value.includes('release unconfirmed'))).toBe(true);
    expect(payload?.roles).toBeUndefined();
    await worker.tick();
    expect(transport.send).toHaveBeenCalledTimes(1);
  });

  it('does not auto-publish equivalent copies, an isolated origin or forward-compatibility patterns', async () => {
    repo.configurePublication('guild', 'admin', { publication_mode: 'hybrid' });
    await ingest(first, '1.0.0', initial);
    await ingest(second, '1.0.0', initial);
    await ingest(first, '1.1.0', sdk + String.raw`const anyFuture = /^gpt-\d+/;`);
    expect(repo.list('guild', 'pending', 1)).toHaveLength(1);
    expect(repo.publications('guild', 1)).toHaveLength(0);
    await ingest(second, '1.1.0', sdk);
    expect(repo.publications('guild', 1)).toHaveLength(0);
    expect(repo.list('guild', 'pending', 1).map((c) => c.identifier)).toEqual([newModel]);
  });

  it('routes a qualifying technical alert to review when the publication budget is exhausted', async () => {
    repo.configurePublication('guild', 'admin', { publication_mode: 'hybrid' });
    await pair();
    const job = repo.publications('guild', 1)[0]!;
    db.run(`UPDATE radar_publications SET attempted_at = ? WHERE guild_id = ? AND event_id = ?`, [
      now,
      'guild',
      job.event_id,
    ]);
    const transport = delivery();
    await new RadarPublisher(cfg, repo, transport, { clock: () => now, hourlyLimit: () => 1 }).tick();
    expect(transport.send).not.toHaveBeenCalled();
    expect(repo.publications('guild', 1)[0]?.state).toBe('cancelled');
    const pending = repo.list('guild', 'pending', 1);
    expect(pending.some((card) => card.id === job.event_id)).toBe(true);
    expect(
      db.get<{ gates: string }>(
        `SELECT gates FROM radar_policy_decisions WHERE action = 'priority-review' AND event_id = ?
      ORDER BY id DESC LIMIT 1`,
        [job.event_id],
      )?.gates,
    ).toContain('publication rate limit');
  });

  it('rechecks policy at delivery and returns automatic proposals for moderator review', async () => {
    repo.configurePublication('guild', 'admin', { publication_mode: 'hybrid' });
    await pair();
    repo.configurePublication('guild', 'admin', { publication_mode: 'manual' });
    const transport = delivery();
    await new RadarPublisher(cfg, repo, transport, { clock: () => now }).tick();
    expect(transport.send).not.toHaveBeenCalled();
    const pending = repo.list('guild', 'pending', 1)[0]!;
    expect(pending.identifier).toBe(newModel);
    expect(repo.review('guild', pending.id, pending.revision, 'mod', 'approved', '', 'managed-feed')).toBe(
      true,
    );
    expect(repo.publications('guild', 1)[0]?.approval_kind).toBe('manual');
  });

  it('disputes an earlier announcement, publishes an official follow-up, and preserves the original ID', async () => {
    repo.configurePublication('guild', 'admin', { publication_mode: 'hybrid' });
    await pair();
    const transport = delivery();
    transport.send.mockResolvedValueOnce('original').mockResolvedValueOnce('follow-up');
    const worker = new RadarPublisher(cfg, repo, transport, {
      clock: () => now,
      hourlyLimit: () => 4,
      channelLimit: 4,
    });
    await worker.tick();
    const original = repo.publications('guild', 1)[0]!;
    await ingest(first, '1.2.0', initial);
    await ingest(second, '1.2.0', initial);
    expect(repo.correction('guild', original.event_id)?.status).toBe('disputed');
    await worker.tick();
    expect(transport.edit).toHaveBeenCalledWith('guild', 'managed-feed', 'original', expect.anything());
    const official = {
      lab,
      identifier: newModel,
      url: 'https://example.org/official-fixture',
      date: now,
      status: 'released' as const,
    };
    expect(repo.reconcile(official)).toBe(false);
    expect(repo.reconcile({ ...official, verified: true })).toBe(true);
    expect(repo.reconcile({ ...official, verified: true })).toBe(false);
    await worker.tick();
    expect(transport.send.mock.calls[1]?.[2].replyTo).toBe('original');
    expect(
      transport.send.mock.calls[1]?.[2].embed.toJSON().fields?.some((f) => f.name === 'Discovery lead time'),
    ).toBe(true);
    expect(
      repo
        .publications('guild', 1)
        .filter((p) => p.state === 'sent')
        .map((p) => p.message_id),
    ).toEqual(['follow-up', 'original']);
    expect(repo.correct('guild', original.event_id, 'staff', 'retracted', 'Correction fixture')).toBe(true);
    await worker.tick();
    expect(repo.correction('guild', original.event_id)?.status).toBe('retracted');
  });

  it('only promotes verified official records in confirmed-only mode', async () => {
    repo.configurePublication('guild', 'admin', { publication_mode: 'confirmed-only' });
    await pair();
    expect(repo.publications('guild', 1)).toHaveLength(0);
    const card = repo.list('guild', 'pending', 1)[0]!;
    expect(repo.review('guild', card.id, card.revision, 'staff', 'approved', '', 'managed-feed')).toBe(false);
    expect(repo.officialCheckpoint('example', ['previous'], now).size).toBe(0);
    expect([...repo.officialCheckpoint('example', ['previous', 'new'], now)]).toEqual(['new']);
    expect(
      repo.reconcile({
        lab,
        identifier: 'gpt-99-officialcheck',
        url: 'https://example.org/official-fixture',
        date: now,
        status: 'released',
        verified: true,
        newReference: true,
      }),
    ).toBe(true);
    const transport = delivery();
    await new RadarPublisher(cfg, repo, transport, { clock: () => now }).tick();
    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(repo.publications('guild', 1)[0]).toMatchObject({ state: 'sent', approval_kind: 'official' });
  });
});
