import { ResourceStore } from '../provisioning/store.js';
import {
  publicationPolicy,
  type PolicyDecision,
  type PublicationSettings,
  type VerificationGates,
} from './policy.js';
import { randomUUID } from 'node:crypto';
import { parseJson, type Database } from '../database/db.js';
import { ReviewQueue } from '../moderation/reviewQueue.js';
import { KnownModels } from './known.js';
import type { Discovery, RadarVersion } from './adapters.js';
import { confidence, PARSER_VERSION, type Signal, type Snapshot, type Verification } from './analysis.js';
import type { OfficialReference } from './reconciliation.js';
import { type RadarSource } from './registry.js';

export const lease = 180_000;
const maxQueue = 120;
const day = 86_400_000;

export interface SourceState {
  id: string;
  enabled: number;
  next_poll: number;
  last_success: number | null;
  failures: number;
  error: string | null;
  etag: string | null;
  last_modified: string | null;
  metadata: string | null;
  claim: string | null;
}
export interface VersionRow {
  id: number;
  source: string;
  version: string;
  lane: string;
  url: string;
  integrity: string | null;
  format: RadarVersion['format'];
  published_at: number | null;
  discovered_at: number;
  baseline: number;
  attempts: number;
  claim: string;
  digest: string | null;
  previous_id: number | null;
  diff: string | null;
  retrieved_at: number | null;
}
interface GuildRow extends PublicationSettings {
  guild_id: string;
  enabled: number;
  paused: number;
  configured_at: number;
  channel_id: string | null;
}
export interface EvidenceDetails {
  signal: Signal;
  previous?: Signal;
  version: string;
  sourceId: string;
  source: string;
  artifactUrl: string;
  ownership: string;
  hash: string;
  integrity: string | null;
  previousVersion: string | null;
  incomplete: boolean;
  observedAt: number;
  parserVersion: number;
  sensitive?: boolean;
  integrityVerified?: boolean;
  independentOrigin?: boolean;
  novel?: boolean;
  observation?: 'added' | 'changed' | 'continued' | 'removed';
}
interface Revision extends EvidenceDetails {
  breakdown: ReturnType<typeof confidence>;
  upstreams: string[];
  corroboration?: Array<{ source: string; version: string; url: string }>;
  gates?: VerificationGates;
  reconciled?: { url: string; date: number; verified?: boolean };
}
export interface RadarCard {
  id: number;
  revision: number;
  lab: string;
  identifier: string;
  family: string;
  category: string;
  first_seen: number;
  created_at: number;
  score: number;
  status: Verification;
  summary: string;
  snapshot: string;
}
interface EventRow {
  id: number;
  current_revision: number;
  first_seen: number;
}
export interface Publication {
  guild_id: string;
  event_id: number;
  revision: number;
  channel_id: string;
  message_id: string | null;
  state: 'queued' | 'sending' | 'sent' | 'unknown' | 'cancelled';
  attempted_at: number | null;
  approval_kind: 'manual' | 'technical' | 'official';
  is_flash: number;
  follow_up: number;
}
export interface Correction {
  id: number;
  guild_id: string;
  event_id: number;
  status: string;
  note: string;
  created_at: number;
}

function fts(text: string) {
  const terms = text
    .slice(0, 100)
    .match(/[\p{L}\p{N}]+/gu)
    ?.slice(0, 8);
  return terms?.map((term) => `"${term}"*`).join(' AND ') || null;
}

function take<T>(all: T[], limit = 40) {
  return { count: all.length, items: all.slice(0, limit) };
}

export function differences(before: Snapshot | undefined, after: Snapshot) {
  const earlier = before?.files ?? {};
  const added = Object.keys(after.files).filter((k) => !Object.hasOwn(earlier, k));
  const removed = Object.keys(earlier).filter((k) => !Object.hasOwn(after.files, k));
  const changed = Object.keys(after.files).filter((k) => {
    const a = earlier[k];
    const b = after.files[k]!;
    return a && (a.size !== b.size || (a.sha256 && b.sha256 && a.sha256 !== b.sha256));
  });
  const dependencies = [
    ...new Set([...Object.keys(before?.dependencies ?? {}), ...Object.keys(after.dependencies)]),
  ]
    .filter((k) => before?.dependencies[k] !== after.dependencies[k])
    .map((k) => ({ name: k, before: before?.dependencies[k], after: after.dependencies[k] }));
  return {
    added: take(added),
    removed: take(removed),
    changed: take(changed),
    dependencies: take(dependencies),
  };
}

const projection = `e.id, r.revision, e.lab, e.identifier, e.family, e.category, e.first_seen,
    r.created_at, r.score, r.status, r.summary, r.snapshot`;

export class RadarRepository {
  private readonly reviews: ReviewQueue;
  private readonly resources: ResourceStore;
  constructor(
    readonly db: Database,
    private readonly clock = Date.now,
  ) {
    this.reviews = new ReviewQueue(db);
    this.resources = new ResourceStore(db);
  }

  seed(sources: readonly RadarSource[], selected: ReadonlySet<string>) {
    this.db.tx(() => {
      this.db.run('UPDATE radar_sources SET enabled = 0');
      for (const source of sources)
        this.db.run(
          `INSERT INTO radar_sources(id, definition, enabled, priority) VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET definition = excluded.definition, enabled = excluded.enabled, priority = excluded.priority`,
          [source.id, JSON.stringify(source), selected.has(source.id), source.priority],
        );
    });
  }

  sources() {
    return this.db.all<SourceState>('SELECT * FROM radar_sources ORDER BY enabled DESC, priority DESC, id');
  }

  claimSource(source: string, host: string): SourceState | undefined {
    const now = this.clock();
    return this.db.tx(() => {
      const blocked = this.db.get('SELECT host FROM radar_host_limits WHERE host = ? AND available_at > ?', [
        host,
        now,
      ]);
      if (blocked) return undefined;
      const claim = this.db.get<SourceState>(
        `UPDATE radar_sources SET claim = ?, lease_until = ? WHERE id = ? AND enabled = 1
         AND next_poll <= ? AND lease_until <= ? RETURNING *`,
        [randomUUID(), now + lease, source, now, now],
      );
      if (claim && host === 'api.github.com') this.backoffHost(host, now + 75_000);
      return claim;
    });
  }

  backoffHost(host: string, until: number) {
    this.db.run(
      `INSERT INTO radar_host_limits(host, available_at) VALUES (?,?)
      ON CONFLICT(host) DO UPDATE SET available_at = MAX(excluded.available_at, available_at)`,
      [host, until],
    );
  }

  enqueue(source: string, retry: boolean, guild: string, actor: string) {
    const now = this.clock();
    return this.db.tx(() => {
      const requested = this.db.run(
        'UPDATE radar_sources SET next_poll = MIN(next_poll, ?) WHERE id = ? AND enabled = 1',
        [now, source],
      ).changes;
      if (!requested) return false;
      if (retry) {
        // Reset only a bounded number of failed checkpoints.
        this.db.run(
          `UPDATE radar_versions SET status = 'queued', attempts = 0, next_attempt = ?, claim = NULL, lease_until = 0
          WHERE id IN (SELECT id FROM radar_versions WHERE source = ? AND status = 'dead' ORDER BY id DESC LIMIT 8)`,
          [now, source],
        );
      }
      this.audit(guild, actor, retry ? 'radar.rescan' : 'radar.scan', { source });
      return true;
    });
  }

  beginRun(source: string, version: number | null, stage: string) {
    return this.db.run(
      'INSERT INTO radar_scan_runs(source, version_id, stage, started_at) VALUES (?, ?, ?, ?)',
      [source, version, stage, this.clock()],
    ).lastInsertRowid;
  }

  endRun(id: number, result: string, detail?: string) {
    this.db.run('UPDATE radar_scan_runs SET finished_at = ?, result = ?, detail = ? WHERE id = ?', [
      this.clock(),
      result,
      detail,
      id,
    ]);
  }

  finishPoll(
    row: SourceState,
    next: number,
    result?: Discovery,
    etag?: string,
    modified?: string,
    error?: string,
  ) {
    return this.db.tx(() => {
      const now = this.clock();
      if (!this.db.get('SELECT id FROM radar_sources WHERE id = ? AND claim = ?', [row.id, row.claim]))
        return;
      let metadata = row.metadata;
      let backlog = false;
      if (result) {
        const prior = parseJson<{ seen?: string[] }>(row.metadata, {});
        const seen = new Set(prior.seen ?? []);
        const identity = (v: RadarVersion) => `${v.lane}:${v.version}`;
        let versions = result.versions.filter((v) => !seen.has(identity(v)));
        if (row.last_success === null) {
          const tips = new Map<string, RadarVersion>();
          for (const v of versions) tips.set(v.lane, v);
          // Stable is always bootstrapped when offered.
          versions = [...tips.values()]
            .sort(
              (a, b) =>
                Number(b.lane === 'stable') - Number(a.lane === 'stable') ||
                (b.publishedAt ?? 0) - (a.publishedAt ?? 0),
            )
            .slice(0, 4);
          for (const v of result.versions) seen.add(identity(v));
        }
        // A lane this source has never had (e.g. native platform builds, newly scanned) starts from its
        // newest release as a silent baseline, like a first poll, instead of queueing its whole history.
        const newLaneTips = new Set<RadarVersion>();
        if (row.last_success !== null) {
          const known = new Set(
            this.db
              .all<{ lane: string }>('SELECT DISTINCT lane FROM radar_versions WHERE source = ?', [row.id])
              .map((r) => r.lane),
          );
          const tips = new Map<string, RadarVersion>();
          for (const v of versions) if (!known.has(v.lane)) tips.set(v.lane, v);
          if (tips.size) {
            for (const tip of tips.values()) newLaneTips.add(tip);
            versions = versions.filter((v) => {
              if (known.has(v.lane) || newLaneTips.has(v)) return true;
              seen.add(identity(v));
              return false;
            });
          }
        }
        const queued =
          this.db.get<{ count: number }>(
            "SELECT count(*) AS count FROM radar_versions WHERE source = ? AND status IN ('queued','running')",
            [row.id],
          )?.count ?? 0;
        for (const v of versions.slice(0, Math.max(0, Math.min(18, maxQueue - queued)))) {
          const baseline = row.last_success === null || newLaneTips.has(v);
          this.db.run(
            `INSERT OR IGNORE INTO radar_versions(source, version, lane, url, integrity, format, published_at, discovered_at, baseline)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [row.id, v.version, v.lane, v.url, v.integrity, v.format, v.publishedAt, now, baseline],
          );
          seen.add(identity(v));
        }
        backlog = versions.some((v) => !seen.has(identity(v)));
        // Retain the last bounded metadata inventory to avoid rediscovering historical releases.
        metadata = JSON.stringify({ ...prior, ...result.metadata, seen: [...seen].slice(-20_000) });
      }
      this.db.run(
        `UPDATE radar_sources SET lease_until = 0, claim = NULL, next_poll = ?,
           last_success = CASE WHEN ? IS NULL THEN ? ELSE last_success END, metadata = ?,
           etag = ?, last_modified = ?, error = ?, failures = CASE WHEN ? IS NULL THEN 0 ELSE failures + 1 END
         WHERE id = ? AND claim = ?`,
        [
          backlog ? Math.min(next, now + 60_000) : next,
          error,
          now,
          metadata,
          backlog ? null : result ? etag : row.etag,
          backlog ? null : result ? modified : row.last_modified,
          error,
          error,
          row.id,
          row.claim,
        ],
      );
    });
  }

  mergeSourceMetadata(source: string, update: Record<string, unknown>) {
    this.db.run('UPDATE radar_sources SET metadata = json_patch(COALESCE(metadata, ?), ?) WHERE id = ?', [
      '{}',
      JSON.stringify(update),
      source,
    ]);
  }

  dueVersions() {
    return this.db.all<VersionRow>(
      `SELECT v.* FROM radar_versions v JOIN radar_sources s ON s.id = v.source
       WHERE s.enabled = 1 AND ((v.status = 'queued' AND v.next_attempt <= ?) OR (v.status = 'running' AND v.lease_until <= ?))
       AND NOT EXISTS(SELECT 1 FROM radar_versions older WHERE older.source = v.source AND older.lane = v.lane
         AND older.id < v.id AND older.status IN ('queued','running'))
       ORDER BY v.next_attempt, s.priority DESC, v.id LIMIT 60`,
      [this.clock(), this.clock()],
    );
  }

  claimVersion(id: number) {
    const now = this.clock();
    return this.db.get<VersionRow>(
      `UPDATE radar_versions SET status = 'running', claim = ?, lease_until = ?, attempts = attempts + 1
       WHERE id = ? AND ((status = 'queued' AND next_attempt <= ?) OR (status = 'running' AND lease_until <= ?))
       RETURNING *`,
      [randomUUID(), now + lease, id, now, now],
    );
  }

  markAcquired(version: VersionRow, digest: string, bytes: number) {
    this.db.tx(() => {
      this.db.run('INSERT OR IGNORE INTO radar_artifacts(sha256, bytes, cached_at) VALUES(?,?,?)', [
        digest,
        bytes,
        this.clock(),
      ]);
      this.db.run(
        `UPDATE radar_versions SET digest = ?, retrieved_at = ?, stage = 'analysis' WHERE id = ? AND claim = ?`,
        [digest, this.clock(), version.id, version.claim],
      );
    });
  }

  failVersion(version: VersionRow, error: string, permanent: boolean, delay: number) {
    this.db.run(
      `UPDATE radar_versions SET status = ?, error = ?, next_attempt = ?, lease_until = 0, claim = NULL, finished_at = ?
        WHERE id = ? AND claim = ?`,
      [
        permanent || version.attempts >= 5 ? 'dead' : 'queued',
        error,
        this.clock() + delay,
        this.clock(),
        version.id,
        version.claim,
      ],
    );
  }

  snapshot(digest: string | null, profile: string, parser = PARSER_VERSION) {
    if (!digest) return undefined;
    const row = this.db.get<{ data: string }>(
      'SELECT data FROM radar_snapshots WHERE sha256 = ? AND profile = ? AND parser_version = ?',
      [digest, profile, parser],
    );
    return parseJson<Snapshot | undefined>(row?.data, undefined);
  }

  private recordObservation(
    source: RadarSource,
    version: VersionRow,
    previous: VersionRow | undefined,
    signal: Signal,
    old: Signal | undefined,
    observation: 'added' | 'changed' | 'continued' | 'removed',
    incomplete: boolean,
    sensitive: boolean,
  ) {
    const now = this.clock();
    if (!version.baseline && observation !== 'removed' && confidence(signal, true, 1).score < 30) return;
    this.db.run(
      `INSERT OR IGNORE INTO radar_events(lab, event_key, identifier, family, category, first_seen)
      VALUES (?, ?, ?, ?, ?, ?)`,
      [source.lab, signal.key, signal.identifier, signal.family, signal.category, version.discovered_at],
    );
    const event = this.db.get<EventRow>('SELECT * FROM radar_events WHERE lab = ? AND event_key = ?', [
      source.lab,
      signal.key,
    ])!;
    const details: EvidenceDetails = {
      signal,
      previous: old,
      version: version.version,
      sourceId: source.id,
      source: source.name,
      artifactUrl: version.url,
      ownership: source.ownership,
      hash: version.digest!,
      integrity: version.integrity,
      previousVersion: previous?.version ?? null,
      incomplete,
      observedAt: now,
      parserVersion: PARSER_VERSION,
      sensitive,
      integrityVerified: !!version.integrity && (source.kind === 'pypi' || source.kind === 'npm'),
      independentOrigin: !!source.independentTechnicalOrigin,
      novel:
        !version.baseline &&
        !!previous &&
        !incomplete &&
        !sensitive &&
        (observation === 'added' || (observation === 'changed' && signal.value !== old?.value)),
      observation,
    };
    // npm/PyPI SDKs from the same laboratory may share a generated schema. Collapse them
    // conservatively alongside direct mirrors; this favors undercounting over double counting.
    const upstream =
      source.lineage ??
      (source.kind !== 'github' || /(?:sdk|client|openai-node|genai)/i.test(source.upstream)
        ? `publisher:${source.lab}`
        : source.upstream);
    this.db.run(
      `INSERT OR IGNORE INTO radar_evidence(event_id,version_id,observation,upstream,details) VALUES(?,?,?,?,?)`,
      [event.id, version.id, observation, upstream, JSON.stringify(details)],
    );
    const oldCard = event.current_revision ? this.card(event.id, event.current_revision) : undefined;
    const oldRevision = parseJson<Revision | undefined>(oldCard?.snapshot, undefined);
    if (oldRevision?.reconciled) return;
    if (version.baseline && !oldRevision) return;
    const active = this.db.all<{ upstream: string; details: string }>(
      `
      SELECT DISTINCT ev.upstream, ev.details FROM radar_evidence ev JOIN radar_versions v ON v.id = ev.version_id
      WHERE ev.event_id = ? AND ev.observation <> 'removed' AND NOT EXISTS (
        SELECT 1 FROM radar_evidence later JOIN radar_versions lv ON lv.id = later.version_id
        WHERE later.event_id = ev.event_id AND lv.source = v.source AND lv.lane = v.lane AND lv.id > v.id
      ) ORDER BY v.id DESC LIMIT 50`,
      [event.id],
    );
    const corroborating = new Map<string, EvidenceDetails>();
    const hashes = new Set<string>();
    const contexts = new Set<string>();
    for (const row of active) {
      const evidence = parseJson<EvidenceDetails | null>(row.details, null);
      if (
        !evidence ||
        confidence(evidence.signal, true, 1).score < 50 ||
        corroborating.has(row.upstream) ||
        hashes.has(evidence.signal.fileHash) ||
        (evidence.signal.contextHash && contexts.has(evidence.signal.contextHash))
      )
        continue;
      corroborating.set(row.upstream, evidence);
      hashes.add(evidence.signal.fileHash);
      if (evidence.signal.contextHash) contexts.add(evidence.signal.contextHash);
    }
    const unique = new Set(corroborating.keys());
    if (observation === 'removed' && (active.length || !oldRevision)) return;
    if (!oldRevision && (version.baseline || !previous)) return;
    if (!oldRevision && observation === 'continued') return;
    const matching = [...corroborating.values()].filter((e) => e.signal.value === signal.value);
    const strong = matching.filter(
      (e) =>
        e.independentOrigin &&
        e.integrityVerified &&
        e.sensitive === false &&
        !e.incomplete &&
        ['routing', 'enum', 'configuration'].includes(e.signal.context) &&
        !/(?:^|\/)(?:vendor|vendored|bundle|bundled|node_modules)(?:\/|\.)/i.test(e.signal.file) &&
        now - e.observedAt <= 14 * day,
    );
    const priorPrimary =
      oldRevision?.novel && oldRevision.signal.value === signal.value ? oldRevision : undefined;
    const best = [details, ...matching, ...(priorPrimary ? [priorPrimary] : [])].reduce((a, b) =>
      confidence(b.signal, !!b.novel, unique.size).score > confidence(a.signal, !!a.novel, unique.size).score
        ? b
        : a,
    );
    const primary = observation === 'removed' ? details : best;
    const snapshot: Revision = {
      ...primary,
      breakdown: confidence(primary.signal, !!primary.novel, unique.size),
      upstreams: [...unique].sort(),
      corroboration: matching
        .filter((e) => !e.sensitive)
        .slice(0, 5)
        .map((e) => ({ source: e.source, version: e.version, url: e.artifactUrl })),
      gates: {
        authentic: !!primary.independentOrigin,
        integrity: !!primary.integrityVerified && strong.length >= 2,
        reproducible:
          !!primary.hash && !!primary.signal.fileHash && !primary.incomplete && strong.length >= 2,
        novel: !!primary.novel && !!primary.previousVersion && observation !== 'removed',
        specific: primary.signal.specificity === 20 && primary.signal.family !== 'unclassified',
        meaningful:
          ['routing', 'enum', 'configuration'].includes(primary.signal.context) && observation !== 'removed',
        independent: strong.length >= 2,
        clean: !sensitive && primary.sensitive === false && strong.length >= 2,
        fresh: now - primary.observedAt <= 14 * day,
      },
    };
    if (snapshot.breakdown.score < 50 && !oldRevision) return;
    if (
      oldRevision &&
      (observation === 'continued' || observation === 'added') &&
      oldRevision.signal.value === snapshot.signal.value &&
      oldRevision.breakdown.score === snapshot.breakdown.score &&
      JSON.stringify(oldRevision.gates) === JSON.stringify(snapshot.gates) &&
      oldRevision.upstreams.length === unique.size &&
      oldRevision.upstreams.every((u) => unique.has(u))
    )
      return;
    const status: Verification =
      observation === 'removed'
        ? 'reference-removed'
        : unique.size > 1
          ? 'corroborated'
          : 'artifact-observed';
    const summary =
      observation === 'removed'
        ? 'The reference was absent in this scan of the later artifact.'
        : observation === 'changed'
          ? 'A model-related value changed in the public artifact.'
          : 'The public artifact contains a model-related reference in the recorded technical context.';
    this.addRevision(event, status, summary, snapshot, oldRevision !== undefined);
    if (
      status === 'reference-removed' ||
      (oldRevision &&
        observation === 'changed' &&
        !incomplete &&
        oldRevision.signal.value !== undefined &&
        oldRevision.sourceId === source.id &&
        oldRevision.signal.value !== signal.value)
    ) {
      this.flagContradiction(
        event.id,
        event.current_revision + 1,
        status === 'reference-removed'
          ? 'The reference is absent from later covered versions of all tracked origins. The earlier artifact remains part of the record.'
          : 'A later verified artifact changed this configuration value. The earlier value remains part of the historical record.',
      );
    }
  }

  private addRevision(
    event: EventRow,
    status: Verification,
    summary: string,
    snapshot: Revision,
    update: boolean,
  ) {
    const revision = event.current_revision + 1;
    const now = this.clock();
    this.db.run(
      'INSERT INTO radar_revisions(event_id,revision,created_at,score,status,summary,snapshot) VALUES(?,?,?,?,?,?,?)',
      [event.id, revision, now, snapshot.breakdown.score, status, summary, JSON.stringify(snapshot)],
    );
    this.db.run('UPDATE radar_events SET current_revision = ? WHERE id = ?', [revision, event.id]);
    const obsolete = this.db.all<{ guild_id: string; queue_id: number }>(
      'SELECT guild_id, queue_id FROM radar_reviews WHERE event_id = ? AND decision IS NULL',
      [event.id],
    );
    for (const r of obsolete) this.reviews.resolve(r.guild_id, r.queue_id, 'dismissed', 'radar');
    this.db.run(
      "UPDATE radar_reviews SET decision = 'superseded', decided_at = ? WHERE event_id = ? AND decision IS NULL",
      [now, event.id],
    );
    this.db.run("UPDATE radar_publications SET state = 'cancelled' WHERE event_id = ? AND state = 'queued'", [
      event.id,
    ]);
    this.queueForGuilds(event.id, revision, update, snapshot.sourceId);
  }

  private queueForGuilds(id: number, revision: number, update: boolean, source?: string) {
    const now = this.clock();
    const card = this.card(id, revision)!;
    const guilds = this.db.all<GuildRow>(
      'SELECT * FROM radar_guilds WHERE enabled = 1 AND configured_at <= ?',
      [now],
    );
    for (const guild of guilds) {
      if (
        this.db.get(
          'SELECT source_id FROM radar_guild_sources WHERE guild_id = ? AND source_id = ? AND enabled = 0',
          [guild.guild_id, source],
        )
      )
        continue;
      if (
        update &&
        !this.db.get('SELECT event_id FROM radar_reviews WHERE guild_id = ? AND event_id = ?', [
          guild.guild_id,
          id,
        ])
      )
        continue;
      const decision = this.knownReason(card)
        ? { action: 'archive' as const, flash: false, failed: ['already a public model'] }
        : this.decide(guild, card);
      this.policyAudit(guild.guild_id, id, revision, decision);
      if (decision.action === 'archive' || decision.action === 'discard') continue;
      const priority = decision.action === 'priority-review';
      const queue = this.reviews.add(
        guild.guild_id,
        'radar',
        `${id}/${revision}`,
        `${priority ? 'Priority · ' : ''}Radar #${id} revision ${revision} · ${card.identifier}`,
        { event: id, revision, failedGates: decision.failed },
      );
      this.db.run('INSERT INTO radar_reviews(guild_id,event_id,revision,queue_id) VALUES(?,?,?,?)', [
        guild.guild_id,
        id,
        revision,
        queue,
      ]);
      if (decision.action === 'technical' || decision.action === 'official') {
        this.reviews.resolve(guild.guild_id, queue, 'approved', 'radar-policy');
        this.db.run(
          `UPDATE radar_reviews SET decision = 'approved', actor_id = 'radar-policy', decided_at = ?, reason = ?
          WHERE guild_id = ? AND event_id = ? AND revision = ?`,
          [now, `Verified ${decision.action} publication policy`, guild.guild_id, id, revision],
        );
        const channel = (decision.flash ? guild.flash_channel_id : null) ?? this.destination(guild);
        this.storeDelivery(guild.guild_id, card, channel!, decision.action, decision.flash);
      }
    }
  }

  /** Why a detection names a model that is already public. Official release events are never filtered. */
  private knownReason(card: RadarCard, known = KnownModels.load(this.db)): string | null {
    if (card.status === 'released' || card.status === 'officially-announced') return null;
    return known.releasedReason(card.identifier, this.clock());
  }

  /** Close open reviews of models that are, or have since become, public. Returns how many were closed. */
  retireKnown(): number {
    const open = this.db.all<{ guild_id: string; event_id: number; revision: number; queue_id: number }>(
      'SELECT guild_id, event_id, revision, queue_id FROM radar_reviews WHERE decision IS NULL',
    );
    if (!open.length) return 0;
    const known = KnownModels.load(this.db);
    let closed = 0;
    for (const r of open) {
      const card = this.card(r.event_id, r.revision);
      const why = card && this.knownReason(card, known);
      if (!why) continue;
      this.db.tx(() => {
        this.reviews.resolve(r.guild_id, r.queue_id, 'dismissed', 'radar');
        this.db.run(
          `UPDATE radar_reviews SET decision = 'superseded', decided_at = ?, reason = ?
           WHERE guild_id = ? AND event_id = ? AND revision = ? AND decision IS NULL`,
          [this.clock(), `Not new: ${why}`.slice(0, 300), r.guild_id, r.event_id, r.revision],
        );
      });
      closed++;
    }
    return closed;
  }

  private destination(guild: GuildRow) {
    return guild.channel_id ?? this.resources.channelId(guild.guild_id, 'ai-radar');
  }

  decide(guild: GuildRow, card: RadarCard): PolicyDecision {
    const snap = parseJson<Revision | null>(card.snapshot, null);
    const previous = this.db.get(
      `SELECT event_id FROM radar_publications WHERE guild_id = ? AND event_id = ?
      AND revision < ? AND state IN ('sent','sending','unknown')`,
      [guild.guild_id, card.id, card.revision],
    );
    const currentConfirmation = this.db.get(
      `SELECT p.event_id FROM radar_publications p
      JOIN radar_revisions r ON p.event_id = r.event_id AND p.revision = r.revision
      WHERE p.guild_id = ? AND p.event_id = ? AND p.revision < ? AND p.state IN ('sent','sending','unknown')
      AND r.status = ?`,
      [guild.guild_id, card.id, card.revision, card.status],
    );
    return publicationPolicy(guild, {
      score: card.score,
      status: card.status,
      gates: snap?.gates
        ? {
            ...snap.gates,
            specific: snap.gates.specific && snap.signal.key.endsWith('|identifier'),
            fresh: snap.gates.fresh && this.clock() - snap.observedAt <= 14 * day,
          }
        : undefined,
      officialVerified: snap?.reconciled?.verified === true,
      alreadyAnnounced: !!previous,
      alreadyConfirmed: !!currentConfirmation,
      hasChannel:
        !!this.destination(guild) ||
        (card.status === 'corroborated' &&
          card.score >= Math.max(guild.flash_threshold, guild.auto_publish_threshold) &&
          !!guild.flash_channel_id),
    });
  }

  private policyAudit(guild: string, event: number, revision: number, decision: PolicyDecision) {
    this.db.run(
      `INSERT INTO radar_policy_decisions(guild_id,event_id,revision,action,gates,created_at)
      VALUES(?,?,?,?,?,?)`,
      [guild, event, revision, decision.action, JSON.stringify(decision.failed), this.clock()],
    );
  }

  fallback(p: Publication, decision: PolicyDecision) {
    this.db.tx(() => {
      const result = this.db.run(
        `UPDATE radar_publications SET state = 'cancelled'
        WHERE guild_id = ? AND event_id = ? AND revision = ? AND state = 'queued'`,
        [p.guild_id, p.event_id, p.revision],
      );
      if (!result.changes) return;
      this.policyAudit(p.guild_id, p.event_id, p.revision, decision);
      const queue = this.reviews.add(
        p.guild_id,
        'radar',
        `${p.event_id}/${p.revision}`,
        `Priority · Radar #${p.event_id} revision ${p.revision} needs staff review`,
        { event: p.event_id, revision: p.revision, failedGates: decision.failed },
      );
      this.db.run(
        `UPDATE radar_reviews SET queue_id = ?, decision = NULL, reason = NULL, actor_id = NULL, decided_at = NULL
         WHERE guild_id = ? AND event_id = ? AND revision = ?`,
        [queue, p.guild_id, p.event_id, p.revision],
      );
    });
  }

  private storeDelivery(
    guild: string,
    card: RadarCard,
    channel: string,
    kind: Publication['approval_kind'],
    flash: boolean,
  ) {
    const previous = this.lastDelivery(guild, card.id);
    const follow =
      (card.status === 'officially-announced' || card.status === 'released') &&
      !!this.db.get(
        `SELECT event_id FROM radar_publications WHERE guild_id = ? AND event_id = ?
        AND state IN ('sent','sending','unknown')`,
        [guild, card.id],
      );
    this.db.run(
      `INSERT INTO radar_publications(guild_id,event_id,revision,channel_id,message_id,approval_kind,is_flash,follow_up)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(guild_id,event_id,revision) DO UPDATE SET channel_id = excluded.channel_id,
      message_id = excluded.message_id, approval_kind = excluded.approval_kind, is_flash = excluded.is_flash,
      follow_up = excluded.follow_up, state = 'queued', attempted_at = NULL WHERE radar_publications.state = 'cancelled'`,
      [
        guild,
        card.id,
        card.revision,
        previous?.channel_id ?? channel,
        follow ? null : previous?.message_id,
        kind,
        flash,
        follow,
      ],
    );
  }

  private flagContradiction(event: number, revision: number, note: string) {
    const guilds = this.db.all<{ guild_id: string }>(
      `SELECT DISTINCT guild_id FROM radar_publications
      WHERE event_id = ? AND state IN ('sent','sending','unknown')`,
      [event],
    );
    for (const { guild_id: guild } of guilds) {
      if (!this.correction(guild, event))
        this.db.run(
          `INSERT INTO radar_corrections(guild_id,event_id,actor_id,status,note,created_at)
        VALUES(?,?,?,'disputed',?,?)`,
          [guild, event, 'radar-policy', note, this.clock()],
        );
      this.reviews.add(
        guild,
        'radar',
        `dispute/${event}/${revision}`,
        `Radar #${event} automatically flagged as disputed.`,
        { event, revision },
      );
    }
  }

  analyze(source: RadarSource, version: VersionRow, digest: string, snapshot: Snapshot) {
    this.db.tx(() => {
      const row = this.db.get<VersionRow>('SELECT * FROM radar_versions WHERE id = ? AND claim = ?', [
        version.id,
        version.claim,
      ]);
      if (!row) return;
      const predecessor = this.db.get<VersionRow>(
        `SELECT * FROM radar_versions WHERE source = ? AND lane = ? AND status = 'done' AND id < ? ORDER BY id DESC LIMIT 1`,
        [source.id, row.lane, row.id],
      );
      const before = this.snapshot(predecessor?.digest ?? null, source.lab);
      const oldSignals = new Map(before?.signals.map((s) => [s.key, s]));
      const details = differences(before, snapshot);
      this.db.run(
        'INSERT OR IGNORE INTO radar_snapshots(sha256, profile, parser_version, data) VALUES(?,?,?,?)',
        [digest, source.lab, PARSER_VERSION, JSON.stringify(snapshot)],
      );
      for (const signal of snapshot.signals) {
        const old = oldSignals.get(signal.key);
        oldSignals.delete(signal.key);
        const observation = !old
          ? 'added'
          : old.value !== signal.value || old.context !== signal.context
            ? 'changed'
            : 'continued';
        this.recordObservation(
          source,
          row,
          predecessor,
          signal,
          old,
          observation,
          snapshot.incomplete || !!before?.incomplete,
          snapshot.sensitive,
        );
      }
      if (!snapshot.incomplete)
        for (const old of oldSignals.values())
          this.recordObservation(source, row, predecessor, old, old, 'removed', false, snapshot.sensitive);
      this.db.run(
        `UPDATE radar_versions SET status = 'done', previous_id = ?, parser_version = ?, diff = ?,
           lease_until = 0, claim = NULL, stage = 'comparison', finished_at = ?, error = NULL WHERE id = ? AND claim = ?`,
        [
          predecessor?.id,
          PARSER_VERSION,
          JSON.stringify({ ...details, incomplete: snapshot.incomplete }),
          this.clock(),
          row.id,
          row.claim,
        ],
      );
    });
  }

  officialCheckpoint(source: string, ids: string[], now: number) {
    // The read and union are durable. Reconciliation still checks an exact event ID on repeated runs.
    return this.db.tx(() => {
      const prior = this.db.get<{ seen: string }>('SELECT seen FROM radar_official_sources WHERE id = ?', [
        source,
      ]);
      const seen = new Set(parseJson<string[]>(prior?.seen, []));
      const fresh = new Set(prior ? ids.filter((id) => !seen.has(id)) : []);
      this.db.run(
        `INSERT INTO radar_official_sources(id, seen, checked_at) VALUES (?,?,?)
        ON CONFLICT(id) DO UPDATE SET seen = excluded.seen, checked_at = excluded.checked_at`,
        [source, JSON.stringify([...new Set([...seen, ...ids])].slice(-2000)), now],
      );
      return fresh;
    });
  }

  reconcile(official: OfficialReference) {
    if (official.verified !== true) return false;
    return this.db.tx(() => {
      const event = this.db.get<EventRow>(
        'SELECT id, current_revision, first_seen FROM radar_events WHERE lab = ? AND event_key = ? AND current_revision > 0',
        [official.lab, `${official.identifier}|identifier`],
      );
      if (!event && official.newReference) {
        if (
          this.db.get('SELECT id FROM radar_events WHERE lab = ? AND event_key = ?', [
            official.lab,
            `${official.identifier}|identifier`,
          ])
        )
          return false;
        const now = this.clock();
        const id = this.db.run(
          `INSERT INTO radar_events(lab,event_key,identifier,family,category,first_seen,current_revision)
          VALUES(?,?,?,?, 'official model announcement',?,1)`,
          [
            official.lab,
            `${official.identifier}|identifier`,
            official.identifier,
            official.identifier.split('-')[0],
            now,
          ],
        ).lastInsertRowid;
        this.db.run(
          `INSERT INTO radar_revisions(event_id,revision,created_at,score,status,summary,snapshot)
          VALUES(?,1,?,0,?,?,?)`,
          [
            id,
            now,
            official.status,
            'The verified publisher listed this model in a public record.',
            JSON.stringify({
              officialOnly: true,
              reconciled: { url: official.url, date: official.date, verified: true },
            }),
          ],
        );
        this.queueForGuilds(id, 1, false);
        return true;
      }
      const old = event && this.card(event.id, event.current_revision);
      const prior = parseJson<Revision | null>(old?.snapshot, null);
      if (
        !event ||
        !old ||
        !prior ||
        !prior.signal ||
        old.status === 'released' ||
        (old.status === official.status && prior.reconciled?.url === official.url)
      )
        return false;
      const message =
        official.status === 'released'
          ? 'The publisher issued a public release with the same model identifier.'
          : 'The publisher listed the same identifier in a public release record or model catalog.';
      this.addRevision(
        event,
        official.status,
        message,
        {
          ...prior,
          reconciled: { url: official.url, date: official.date, verified: official.verified === true },
        },
        true,
      );
      return true;
    });
  }

  guild(id: string) {
    return this.db.get<GuildRow>('SELECT * FROM radar_guilds WHERE guild_id = ?', [id]);
  }

  configure(guild: string, actor: string, enabled: boolean, paused: boolean, channel?: string) {
    this.db.tx(() => {
      const now = this.clock();
      this.db.run(
        `INSERT INTO radar_guilds(guild_id,enabled,paused,configured_at,channel_id) VALUES(?,?,?,?,?)
        ON CONFLICT(guild_id) DO UPDATE SET enabled=excluded.enabled, paused=excluded.paused,
          channel_id=COALESCE(excluded.channel_id, radar_guilds.channel_id)`,
        [guild, enabled, paused, now, channel],
      );
      this.audit(guild, actor, 'radar.configure', { enabled, paused, channel });
    });
  }

  configurePublication(
    guild: string,
    actor: string,
    patch: Partial<PublicationSettings> & { channel_id?: string },
  ) {
    return this.db.tx(() => {
      const old = this.guild(guild);
      if (!old?.enabled) return false;
      const next = { ...old, ...patch };
      this.db.run(
        `UPDATE radar_guilds SET publication_mode = ?, auto_publish_threshold = ?, flash_threshold = ?,
        channel_id = ?, flash_channel_id = ?, notifications = ? WHERE guild_id = ?`,
        [
          next.publication_mode,
          next.auto_publish_threshold,
          next.flash_threshold,
          next.channel_id,
          next.flash_channel_id,
          next.notifications,
          guild,
        ],
      );
      this.audit(guild, actor, 'radar.publication-policy', patch);
      return true;
    });
  }

  publications(guild: string, page: number) {
    return this.db.all<Publication>(
      `SELECT * FROM radar_publications WHERE guild_id = ?
      ORDER BY event_id DESC, revision DESC LIMIT 8 OFFSET ?`,
      [guild, 8 * (page - 1)],
    );
  }

  guildSource(guild: string, source: string, enabled: boolean, actor: string) {
    return this.db.tx(() => {
      if (
        !this.guild(guild)?.enabled ||
        !this.db.get('SELECT id FROM radar_sources WHERE id = ? AND enabled = 1', [source])
      )
        return false;
      this.db.run(
        `INSERT INTO radar_guild_sources(guild_id,source_id,enabled) VALUES(?,?,?)
        ON CONFLICT(guild_id,source_id) DO UPDATE SET enabled = excluded.enabled`,
        [guild, source, enabled],
      );
      this.audit(guild, actor, 'radar.source-filter', { source, enabled });
      return true;
    });
  }

  staffCard(guild: string, id: number, revision: number) {
    return this.db.get<RadarCard>(
      `SELECT ${projection} FROM radar_events e JOIN radar_revisions r ON r.event_id = e.id
      JOIN radar_reviews v ON v.event_id = e.id AND v.revision = r.revision
      WHERE v.guild_id = ? AND e.id = ? AND r.revision = ?`,
      [guild, id, revision],
    );
  }

  card(id: number, revision: number) {
    return this.db.get<RadarCard>(
      `SELECT ${projection} FROM radar_events e JOIN radar_revisions r ON r.event_id = e.id
      WHERE e.id = ? AND r.revision = ?`,
      [id, revision],
    );
  }

  publicCard(guild: string, id: number) {
    return this.db.get<RadarCard>(
      `SELECT ${projection} FROM radar_events e JOIN radar_revisions r ON r.event_id = e.id
      JOIN radar_publications p ON p.event_id = r.event_id AND p.revision = r.revision
      WHERE p.guild_id = ? AND e.id = ? AND p.state = 'sent' ORDER BY r.revision DESC LIMIT 1`,
      [guild, id],
    );
  }

  list(
    guild: string,
    view: 'approved' | 'pending',
    page: number,
    text?: string,
    lab?: string,
    watchUser?: string,
  ) {
    const query = text ? fts(text) : null;
    if (text && !query) return [];
    return this.db.all<RadarCard>(
      `SELECT ${projection} FROM radar_events e JOIN radar_revisions r ON r.event_id = e.id
      JOIN radar_reviews v ON v.event_id = e.id AND v.revision = r.revision
      WHERE v.guild_id = ?
        AND ((? = 'pending' AND v.decision IS NULL AND v.revision = e.current_revision) OR
          (? = 'approved' AND v.revision = (SELECT MAX(p.revision) FROM radar_publications p
            WHERE p.guild_id = v.guild_id AND p.event_id = e.id AND p.state = 'sent')))
        AND (? IS NULL OR EXISTS(SELECT 1 FROM radar_watchlists w WHERE w.guild_id = v.guild_id AND w.user_id = ?
          AND w.target IN (lower(e.identifier), lower(e.family), lower(e.lab))))
        AND (? IS NULL OR e.lab = ? COLLATE NOCASE)
        AND (? IS NULL OR e.id IN (SELECT rowid FROM radar_events_fts WHERE radar_events_fts MATCH ?))
      ORDER BY (? = 'pending' AND r.score >= 70) DESC, r.created_at DESC, e.id DESC LIMIT 8 OFFSET ?`,
      [guild, view, view, watchUser, watchUser, lab, lab, query, query, view, (page - 1) * 8],
    );
  }

  review(
    guild: string,
    id: number,
    revision: number,
    actor: string,
    decision: 'approved' | 'rejected' | 'more-evidence',
    reason: string,
    channel?: string,
  ) {
    return this.db.tx(() => {
      const state = this.guild(guild);
      const card = this.card(id, revision);
      if (!state?.enabled || !card) return false;
      if (
        decision === 'approved' &&
        (!channel ||
          state.publication_mode === 'disabled' ||
          (state.publication_mode === 'confirmed-only' &&
            !parseJson<Revision | null>(card.snapshot, null)?.reconciled?.verified))
      )
        return false;
      const row = this.db.get<{ queue_id: number }>(
        `SELECT v.queue_id FROM radar_reviews v JOIN radar_events e ON e.id = v.event_id
        WHERE v.guild_id = ? AND e.id = ? AND e.current_revision = ? AND v.revision = ? AND v.decision IS NULL`,
        [guild, id, revision, revision],
      );
      if (
        !row ||
        !this.reviews.resolve(
          guild,
          row.queue_id,
          decision === 'more-evidence' ? 'dismissed' : decision,
          actor,
        )
      )
        return false;
      const now = this.clock();
      this.db.run(
        `UPDATE radar_reviews SET decision = ?, actor_id = ?, decided_at = ?, reason = ?
        WHERE guild_id = ? AND event_id = ? AND revision = ?`,
        [decision, actor, now, reason, guild, id, revision],
      );
      if (decision === 'approved') this.storeDelivery(guild, card, channel!, 'manual', false);
      return true;
    });
  }

  summaries(guild: string, start: number, end: number) {
    return this.db.all<{
      id: number;
      lab: string;
      identifier: string;
      category: string;
      status: string;
      score: number;
    }>(
      `SELECT e.id, e.lab, e.identifier, e.category, r.status, r.score FROM radar_events e
        JOIN radar_revisions r ON r.event_id = e.id JOIN radar_publications p ON p.event_id = e.id AND p.revision = r.revision
      WHERE p.guild_id = ? AND p.state = 'sent' AND p.published_at >= ? AND p.published_at < ?
        AND NOT EXISTS (SELECT 1 FROM radar_publications later WHERE later.guild_id = p.guild_id
          AND later.event_id = p.event_id AND later.state = 'sent' AND later.published_at < ? AND later.revision > r.revision)
        AND NOT EXISTS (SELECT 1 FROM radar_corrections c WHERE c.guild_id = p.guild_id AND c.event_id = e.id
          AND c.status = 'retracted' AND c.created_at < ?
          AND NOT EXISTS (SELECT 1 FROM radar_corrections next WHERE next.guild_id = c.guild_id AND next.event_id = c.event_id
            AND next.id > c.id AND next.created_at < ?))
      ORDER BY (r.status = 'released') DESC, r.score DESC, e.id DESC LIMIT 20`,
      [guild, start, end, end, end, end],
    );
  }

  correction(guild: string, id: number) {
    return this.db.get<Correction>(
      'SELECT * FROM radar_corrections WHERE guild_id = ? AND event_id = ? ORDER BY id DESC LIMIT 1',
      [guild, id],
    );
  }

  correct(guild: string, id: number, actor: string, status: string, note: string) {
    if (!this.publicCard(guild, id)) return false;
    this.db.run(
      'INSERT INTO radar_corrections(guild_id,event_id,actor_id,status,note,created_at) VALUES(?,?,?,?,?,?)',
      [guild, id, actor, status, note, this.clock()],
    );
    return true;
  }

  originalDelivery(guild: string, id: number) {
    return this.db.get<Publication>(
      `SELECT * FROM radar_publications WHERE guild_id = ? AND event_id = ? AND state = 'sent' AND follow_up = 0
       ORDER BY revision DESC LIMIT 1`,
      [guild, id],
    );
  }

  lastDelivery(guild: string, id: number) {
    return this.db.get<Publication>(
      `SELECT * FROM radar_publications WHERE guild_id = ? AND event_id = ? AND state = 'sent'
       ORDER BY revision DESC LIMIT 1`,
      [guild, id],
    );
  }

  watch(guild: string, user: string, target: string, remove: boolean) {
    if (remove) {
      return this.db.run('DELETE FROM radar_watchlists WHERE guild_id = ? AND user_id = ? AND target = ?', [
        guild,
        user,
        target,
      ]).changes;
    }
    if (this.listWatches(guild, user).length >= 25) return 0;
    return this.db.run('INSERT OR IGNORE INTO radar_watchlists(guild_id,user_id,target) VALUES(?,?,?)', [
      guild,
      user,
      target,
    ]).changes;
  }

  listWatches(guild: string, user: string) {
    return this.db
      .all<{ target: string }>(
        'SELECT target FROM radar_watchlists WHERE guild_id = ? AND user_id = ? ORDER BY target LIMIT 25',
        [guild, user],
      )
      .map((row) => row.target);
  }

  timeline(guild: string, id: number, page: number) {
    return this.db.all<{ revision: number; created_at: number; status: string; score: number }>(
      `SELECT r.revision, r.created_at, r.status, r.score FROM radar_revisions r JOIN radar_publications p USING(event_id,revision)
       WHERE p.guild_id = ? AND p.event_id = ? AND p.state = 'sent'
       ORDER BY r.revision DESC LIMIT 8 OFFSET ?`,
      [guild, id, (page - 1) * 8],
    );
  }

  compare(card: RadarCard) {
    const e = parseJson<Revision | null>(card.snapshot, null);
    if (!e) return undefined;
    return this.db.get<{ diff: string | null }>(
      'SELECT diff FROM radar_versions WHERE source = ? AND version = ? AND digest = ? LIMIT 1',
      [e.sourceId, e.version, e.hash],
    )?.diff;
  }

  metrics(guild: string) {
    return this.db.get<{
      artifacts: number;
      sources: number;
      succeeding: number;
      failing: number;
      last_success: number | null;
      next_poll: number | null;
      queued: number;
      dead: number;
      discoveries: number;
      pending: number;
      approved: number;
      rejected: number;
      continued: number;
      avg_scan_ms: number | null;
      unknown: number;
    }>(
      `SELECT (SELECT count(*) FROM radar_artifacts) AS artifacts,
      (SELECT count(*) FROM radar_sources WHERE enabled = 1) AS sources,
      (SELECT count(*) FROM radar_sources WHERE enabled = 1 AND last_success IS NOT NULL) AS succeeding,
      (SELECT count(*) FROM radar_sources WHERE enabled = 1 AND failures > 0) AS failing,
      (SELECT MAX(last_success) FROM radar_sources WHERE enabled = 1) AS last_success,
      (SELECT MIN(next_poll) FROM radar_sources WHERE enabled = 1) AS next_poll,
      (SELECT count(*) FROM radar_versions WHERE status IN ('queued','running')) AS queued,
      (SELECT count(*) FROM radar_versions WHERE status = 'dead') AS dead,
      (SELECT count(DISTINCT event_id) FROM radar_reviews WHERE guild_id = ?) AS discoveries,
      (SELECT count(*) FROM radar_reviews WHERE guild_id = ? AND decision IS NULL) AS pending,
      (SELECT count(*) FROM radar_reviews WHERE guild_id = ? AND decision = 'approved') AS approved,
      (SELECT count(*) FROM radar_reviews WHERE guild_id = ? AND decision = 'rejected') AS rejected,
      (SELECT count(*) FROM radar_evidence WHERE observation = 'continued') AS continued,
      (SELECT avg(finished_at - started_at) FROM radar_scan_runs WHERE result = 'ok') AS avg_scan_ms,
      (SELECT count(*) FROM radar_publications WHERE state = 'unknown' AND guild_id = ?) AS unknown`,
      [guild, guild, guild, guild, guild],
    )!;
  }

  prune(days: number) {
    const cutoff = this.clock() - days * day;
    return this.db.tx(() => {
      const runs = this.db.run('DELETE FROM radar_scan_runs WHERE started_at < ?', [cutoff]).changes;
      const snapshots = this.db.run(
        `DELETE FROM radar_snapshots AS a WHERE EXISTS (
        SELECT 1 FROM radar_artifacts b WHERE b.sha256 = a.sha256 AND b.cached_at < ?
      ) AND NOT EXISTS (
        SELECT 1 FROM radar_versions v WHERE v.digest = a.sha256 AND (v.status IN ('queued','running') OR
          (v.status = 'done' AND NOT EXISTS (SELECT 1 FROM radar_versions n WHERE n.source = v.source
            AND n.lane = v.lane AND n.id > v.id AND n.status = 'done')))
      )`,
        [cutoff],
      ).changes;
      const inherited = this.db.run(
        `DELETE FROM radar_evidence AS ev WHERE ev.observation = 'continued' AND EXISTS (
        SELECT 1 FROM radar_versions v WHERE v.id = ev.version_id AND v.discovered_at < ? AND EXISTS (
          SELECT 1 FROM radar_evidence later JOIN radar_versions n ON n.id = later.version_id
          WHERE later.event_id = ev.event_id AND n.source = v.source AND n.lane = v.lane AND n.id > v.id
        )
      )`,
        [cutoff],
      ).changes;
      return runs + snapshots + inherited;
    });
  }

  private audit(guild: string, actor: string, action: string, detail: Record<string, unknown>) {
    this.db.run('INSERT INTO audit_log(guild_id,actor_id,action,detail,created_at) VALUES(?,?,?,?,?)', [
      guild,
      actor,
      action,
      JSON.stringify(detail),
      this.clock(),
    ]);
  }
}
