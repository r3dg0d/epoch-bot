import type { Logger } from 'pino';
import type { SiGateway } from '../intelligence/gateway.js';
import type { ResourceStore } from '../provisioning/store.js';
import { Editions, type Edition, type EditionKind } from './editions.js';
import type { Publisher } from './publisher.js';
import type { ResearchRepository } from './repository.js';

export type ReportKind = EditionKind;
/** A published edition (The Daily Signal, State of Civilization, The Frontier Report, The Human Epoch). */
export type Report = Edition;

/**
 * Scheduled briefings. Idempotent per reporting window: re-running for the same window returns the
 * stored edition without reposting, so a restart or a missed-schedule catch-up never double-publishes.
 */
export class Briefings {
  readonly editions: Editions;

  constructor(
    private readonly repo: ResearchRepository,
    gateway: SiGateway | null,
    private readonly publisher: Publisher,
    private readonly store: ResourceStore,
    private readonly log: Logger,
    _publishThreshold: () => number = () => 60,
    tz = 'America/Los_Angeles',
    private readonly quietDay: 'compact' | 'skip' = 'compact',
  ) {
    this.editions = new Editions(repo, gateway, log, tz);
  }

  build(guildId: string, kind: ReportKind, now = Date.now()): Promise<Report> {
    return this.editions.build(guildId, kind, now);
  }

  async publish(
    guildId: string,
    kind: ReportKind,
    now = Date.now(),
    force = false,
  ): Promise<{ report: Report; messageId: string | null; reused: boolean; skipped?: boolean }> {
    const report = await this.build(guildId, kind, now);
    const existing = this.repo.db.get<{ content: string; message_id: string | null }>(
      'SELECT content, message_id FROM ein_reports WHERE guild_id = ? AND kind = ? AND period_start = ?',
      [guildId, kind, report.periodStart],
    );
    if (existing?.message_id && !force)
      return { report: JSON.parse(existing.content) as Report, messageId: existing.message_id, reused: true };
    this.repo.db.run(
      `INSERT INTO ein_reports (guild_id, kind, edition, period_start, period_end, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, kind, period_start) DO UPDATE SET content = excluded.content, edition = excluded.edition`,
      [
        guildId,
        kind,
        report.edition,
        report.periodStart,
        report.periodEnd,
        JSON.stringify(report),
        Date.now(),
      ],
    );
    if (report.empty && this.quietDay === 'skip' && kind === 'daily') {
      this.log.info({ guildId, kind }, 'quiet day — edition skipped by configuration');
      return { report, messageId: null, reused: false, skipped: true };
    }
    const ch = this.store.channelId(guildId, 'daily-intelligence');
    if (!ch) return { report, messageId: null, reused: false };
    const messageId = await this.publisher.postReport(guildId, ch, kind, report);
    this.repo.db.run(
      'UPDATE ein_reports SET message_id = ? WHERE guild_id = ? AND kind = ? AND period_start = ?',
      [messageId, guildId, kind, report.periodStart],
    );
    return { report, messageId, reused: false };
  }

  latest(guildId: string, kind?: ReportKind): Report | null {
    const row = this.repo.db.get<{ content: string }>(
      `SELECT content FROM ein_reports WHERE guild_id = ? ${kind ? 'AND kind = ?' : ''} AND message_id IS NOT NULL ORDER BY period_end DESC LIMIT 1`,
      kind ? [guildId, kind] : [guildId],
    );
    return row ? (JSON.parse(row.content) as Report) : null;
  }

  history(guildId: string, kind?: ReportKind, limit = 10) {
    return this.repo.db.all<{
      id: number;
      kind: string;
      edition: number | null;
      period_start: number;
      period_end: number;
      message_id: string | null;
    }>(
      `SELECT id, kind, edition, period_start, period_end, message_id FROM ein_reports WHERE guild_id = ? ${kind ? 'AND kind = ?' : ''} ORDER BY period_start DESC LIMIT ?`,
      kind ? [guildId, kind, limit] : [guildId, limit],
    );
  }
}
