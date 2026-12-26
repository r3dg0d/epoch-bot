import { dirname, join, resolve } from 'node:path';
import type { Logger } from 'pino';
import type { AppConfig } from '../configuration/schema.js';
import type { Database } from '../database/db.js';
import { HttpError, UnsafeUrlError } from '../security/net.js';
import { WorkDrain } from '../services/drain.js';
import type { Scheduler } from '../services/scheduler.js';
import { ArtifactCache } from './artifacts.js';
import { fetchMetadata } from './adapters.js';
import { NATIVE_PLATFORM, platformOf } from './native.js';
import { reconcile } from './reconciliation.js';
import { parseArtifact } from './parser.js';
import { metadataUrl, RADAR_SOURCES, type RadarSource } from './registry.js';
import { RadarRepository, type VersionRow } from './repository.js';
import { allowed } from './intel/permissions.js';

/** Why a package source may not be scanned (permissions registry), or null when it may. */
export function radarSourceGate(source: RadarSource): string | null {
  if (!source.proprietary) return null;
  const permission = allowed(source.proprietary.provider, 'proprietary-static');
  return permission.ok ? null : permission.why;
}

const minute = 60_000;
const day = 24 * 60 * minute;
function classify(error: unknown) {
  if (error instanceof HttpError)
    return {
      message: `HTTP ${error.status}`,
      wait: error.retryAfterMs,
      permanent: error.status === 413 || error.status === 415,
    };
  if (error instanceof UnsafeUrlError)
    return { message: 'source URL rejected by network policy', permanent: true };
  if (
    error instanceof Error &&
    /^(?:archive |tar |invalid (?:tar|archive)|duplicate archive|too many archive|encrypted archive|incomplete |unsafe archive|artifact parser|artifact could|registry digest|unsupported registry|Radar cache)/.test(
      error.message,
    )
  ) {
    return {
      message: error.message.slice(0, 100),
      permanent: !/^(?:artifact parser|Radar cache)/.test(error.message),
    };
  }
  return {
    message:
      error instanceof Error && error.name === 'TimeoutError'
        ? 'request deadline exceeded'
        : 'request or metadata validation failed',
    permanent: false,
  };
}

export class RadarService {
  readonly repo: RadarRepository;
  readonly cache: ArtifactCache;
  readonly sources: ReadonlyMap<string, RadarSource>;
  readonly startedAt: number;
  private readonly controller = new AbortController();
  private readonly drain = new WorkDrain();
  private scanning = false;
  private delivering = false;
  private deliverPending = false;
  private deliver?: () => Promise<void>;

  constructor(
    readonly cfg: AppConfig,
    db: Database,
    private readonly log: Logger,
    private readonly network: {
      fetch: typeof fetchMetadata;
      analyze: typeof parseArtifact;
      sources: readonly RadarSource[];
      cache?: ArtifactCache;
    } = { fetch: fetchMetadata, analyze: parseArtifact, sources: RADAR_SOURCES },
    private readonly clock = Date.now,
  ) {
    this.repo = new RadarRepository(db, clock);
    this.cache =
      network.cache ??
      new ArtifactCache(join(dirname(resolve(cfg.database.path)), 'radar-artifacts'), cfg.radar);
    this.sources = new Map(network.sources.map((source) => [source.id, source]));
    this.startedAt = clock();
    const requested = cfg.radar.sources ?? network.sources.filter((s) => s.defaultEnabled).map((s) => s.id);
    for (const id of requested) if (!this.sources.has(id)) throw new Error(`unknown Radar source: ${id}`);
    const chosen = requested.filter((id) => {
      const why = radarSourceGate(this.sources.get(id)!);
      if (why) log.warn({ source: id, why }, 'Radar source gated by the permissions registry');
      return !why;
    });
    if (cfg.radar.enabled) this.repo.seed(network.sources, new Set(chosen));
  }

  register(scheduler: Scheduler, deliver: () => Promise<void>) {
    this.deliver = deliver;
    scheduler.register('radar:tick', () => {
      this.kick();
      this.publishNow();
      return Promise.resolve();
    });
    scheduler.register(
      'radar:retention',
      async () => {
        if (!this.cfg.radar.enabled) return;
        await this.cache.prune();
        this.repo.prune(this.cfg.radar.evidenceRetentionDays);
      },
      true,
    );
    scheduler.register('radar:reconcile', () => {
      if (this.cfg.radar.enabled)
        this.drain.run(
          async () => {
            const selected = new Set(
              this.repo
                .sources()
                .filter((row) => row.enabled)
                .map((row) => row.id),
            );
            await reconcile(
              this.repo,
              this.network.sources.filter((s) => selected.has(s.id)),
              this.controller.signal,
              (source) => this.log.warn({ source }, 'Radar official release reconciliation failed'),
            );
            this.publishNow();
          },
          () => this.log.warn('Radar reconciliation pass failed'),
        );
      return Promise.resolve();
    });
    scheduler.ensure('global', 'radar:reconcile', '25 5 * * *', 'UTC', this.cfg.radar.enabled);
    scheduler.ensure('global', 'radar:tick', '* * * * *', 'UTC', this.cfg.radar.enabled);
    scheduler.ensure('global', 'radar:retention', '48 4 * * *', 'UTC', this.cfg.radar.enabled);
  }

  publishNow() {
    if (!this.cfg.radar.enabled || !this.deliver || this.controller.signal.aborted) return;
    this.deliverPending = true;
    if (this.delivering) return;
    this.delivering = true;
    this.drain.run(
      async () => {
        try {
          do {
            this.deliverPending = false;
            await this.deliver?.();
          } while (this.deliverPending && !this.controller.signal.aborted);
        } finally {
          this.delivering = false;
        }
      },
      () => this.log.warn('Radar delivery pass failed'),
    );
  }

  kick() {
    if (!this.cfg.radar.enabled || this.scanning || this.controller.signal.aborted) return;
    this.drain.run(
      () => this.tick(),
      () => this.log.warn('Radar scan pass failed'),
    );
  }

  private async poll(source: RadarSource) {
    const host = new URL(metadataUrl(source)).hostname;
    const claim = this.repo.claimSource(source.id, host);
    if (!claim) return;
    const id = this.repo.beginRun(source.id, null, 'metadata');
    const cfg = this.cfg.radar;
    const cadence =
      {
        npm: cfg.npmIntervalMinutes,
        pypi: cfg.pypiIntervalMinutes,
        github: cfg.githubIntervalMinutes,
        huggingface: cfg.githubIntervalMinutes,
      }[source.kind] * minute;
    try {
      const result = await this.network.fetch(
        source,
        {
          etag: claim.etag,
          lastModified: claim.last_modified,
        },
        this.controller.signal,
      );
      if (result.status === 304 && !claim.last_success) throw new Error('missing metadata checkpoint');
      this.repo.finishPoll(
        claim,
        this.clock() + cadence + Math.floor((Math.random() * cadence) / 8),
        result.value,
        result.headers.etag,
        result.headers['last-modified'],
      );
      this.repo.endRun(id, 'ok', result.status === 304 ? 'unchanged' : undefined);
    } catch (err) {
      const failure = classify(err);
      const delay = this.controller.signal.aborted
        ? 0
        : Math.max(failure.wait ?? 0, Math.min(day, cadence * 2 ** Math.min(8, claim.failures + 1)));
      if (failure.wait) this.repo.backoffHost(host, this.clock() + failure.wait);
      this.repo.finishPoll(claim, this.clock() + delay, undefined, undefined, undefined, failure.message);
      this.repo.endRun(id, 'error', failure.message);
      this.log.warn({ source: source.id, failure: failure.message }, 'Radar metadata poll failed');
    }
  }

  private async work(source: RadarSource, waiting: VersionRow) {
    const host = new URL(waiting.url).hostname;
    if (
      this.repo.db.get('SELECT host FROM radar_host_limits WHERE host = ? AND available_at > ?', [
        host,
        this.clock(),
      ])
    )
      return;
    const version = this.repo.claimVersion(waiting.id);
    if (!version) return;
    const run = this.repo.beginRun(source.id, version.id, 'artifact');
    let digest = version.digest;
    let release: (() => void) | undefined;
    try {
      let snapshot = this.repo.snapshot(digest, source.lab);
      if (!(snapshot && digest)) {
        const descriptor = {
          version: version.version,
          lane: version.lane,
          url: version.url,
          integrity: version.integrity,
          format: version.format,
          publishedAt: version.published_at,
        };
        // Native platform builds are streamed through the binary scanner; only a digest is cached.
        const native = source.kind === 'npm' && platformOf(version.version) === NATIVE_PLATFORM;
        const artifact = native
          ? await this.cache.digestNative(
              source,
              descriptor,
              {
                transferBytes: this.cfg.radar.maxNativeBytes,
                unpackedBytes: this.cfg.radar.maxNativeUnpackedBytes,
              },
              this.controller.signal,
            )
          : await this.cache.obtain(source, descriptor, this.controller.signal);
        digest = artifact.digest;
        release = artifact.release;
        this.repo.markAcquired(version, digest, artifact.bytes);
        snapshot =
          this.repo.snapshot(digest, source.lab) ??
          (await this.network.analyze(
            [
              this.cache.path(digest),
              native ? 'json' : version.format,
              source.lab,
              {
                extractedBytes: this.cfg.radar.maxExtractedBytes,
                sourceMaps: source.sourceMaps,
                singleFile: native ? `native/${NATIVE_PLATFORM}/model-strings.json` : source.document?.file,
              },
            ],
            this.controller.signal,
          ));
        if (snapshot.sensitive) {
          await this.cache.remove(digest);
          this.log.warn({ source: source.id }, 'Radar discarded raw artifact with sensitive material');
        }
      }
      this.repo.analyze(source, version, digest, snapshot);
      this.publishNow();
      this.repo.endRun(run, 'ok', snapshot.incomplete ? 'partial analysis coverage' : undefined);
    } catch (err) {
      const failure = classify(err);
      if (failure.wait) this.repo.backoffHost(host, this.clock() + failure.wait);
      if (failure.permanent && digest) await this.cache.remove(digest).catch(() => undefined);
      this.repo.failVersion(
        version,
        failure.message,
        failure.permanent,
        this.controller.signal.aborted ? 0 : Math.max(failure.wait ?? 0, minute * 2 ** version.attempts),
      );
      this.repo.endRun(run, 'error', failure.message);
      this.log.warn(
        { source: source.id, version: version.version, failure: failure.message },
        'Radar artifact scan failed',
      );
    } finally {
      release?.();
    }
  }

  /** At most one operation per host, a bounded number of hosts, and a single pass in flight. */
  async tick() {
    if (!this.cfg.radar.enabled || this.scanning || this.controller.signal.aborted) return;
    this.scanning = true;
    try {
      const closed = this.repo.retireKnown();
      if (closed) this.log.info({ closed }, 'Radar closed reviews of already public models');
      const state = this.repo.sources();
      const hosts = new Set<string>();
      const take = (host: string) => {
        if (hosts.has(host) || hosts.size >= this.cfg.radar.maxConcurrentScans) return false;
        hosts.add(host);
        return true;
      };
      const poll = state.flatMap((s) => {
        const def = this.sources.get(s.id);
        return def && s.enabled && s.next_poll <= this.clock() && take(new URL(metadataUrl(def)).hostname)
          ? [this.poll(def)]
          : [];
      });
      for (const result of await Promise.allSettled(poll))
        if (result.status === 'rejected') this.log.warn('Radar source checkpoint failed');
      if (this.controller.signal.aborted) return;
      hosts.clear();
      const work = this.repo.dueVersions().flatMap((v) => {
        const def = this.sources.get(v.source);
        return def && take(new URL(v.url).hostname) ? [this.work(def, v)] : [];
      });
      for (const result of await Promise.allSettled(work))
        if (result.status === 'rejected') this.log.warn('Radar artifact checkpoint failed');
    } finally {
      this.scanning = false;
    }
  }

  health() {
    if (!this.cfg.radar.enabled) return { state: 'disabled', detail: 'Radar is disabled' };
    const sources = this.repo.sources().filter((s) => s.enabled);
    const failing = sources.filter((s) => s.failures >= 3).length;
    const unknown =
      this.repo.db.get<{ n: number }>("SELECT count(*) AS n FROM radar_publications WHERE state = 'unknown'")
        ?.n ?? 0;
    return {
      state: failing || unknown ? 'degraded' : sources.length ? 'ok' : 'idle',
      detail: `${sources.length} enabled sources; ${failing} repeatedly failing; ${unknown} uncertain deliveries`,
    };
  }

  stop() {
    this.controller.abort();
    return this.drain.stop();
  }
}
