import { CID } from '../components/ids.js';
import { createHash } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  type Client,
  type EmbedBuilder,
} from 'discord.js';
import type { AppConfig } from '../configuration/schema.js';
import { parseJson } from '../database/db.js';
import { absTime, brandEmbed, field } from '../services/embeds.js';
import { cleanText, strength } from './analysis.js';
import type { RadarCard, EvidenceDetails, RadarRepository, Publication, Correction } from './repository.js';

const tag = (id: number, revision: number) => `EPOCH Radar · RADAR-${id} · Revision ${revision}`;
const cleanInline = (input: string, limit: number) =>
  cleanText(input, limit)
    .replace(/[[\]{}*_~|\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const release = (status: RadarCard['status']) =>
  ({
    released: 'Released',
    'officially-announced': 'Officially announced',
    'reference-removed': 'Reference removed; release unconfirmed',
    corroborated: 'Corroborated reference; release unconfirmed',
    'artifact-observed': 'Artifact reference observed; release unconfirmed',
    unconfirmed: 'Unconfirmed',
  })[status];

type CardEvidence = EvidenceDetails & {
  officialOnly?: boolean;
  breakdown: { dimensions: Record<string, number>; cap: number };
  upstreams: string[];
  corroboration?: Array<{ source: string; version: string; url: string }>;
  reconciled?: { url: string; date: number; verified?: boolean };
};

export function radarEmbed(
  cfg: AppConfig,
  card: RadarCard,
  detail: boolean,
  correction?: Correction,
  reviewed = true,
  presentation?: { approval: Publication['approval_kind']; flash: boolean },
) {
  const data = parseJson<CardEvidence | null>(card.snapshot, null);
  const result = brandEmbed(cfg, {
    title: `${presentation?.flash ? 'EPOCH Radar Flash' : 'EPOCH Radar'} · ${cleanInline(card.identifier, 100)}`,
    description: cleanInline(card.summary, 500),
    color: correction ? cfg.branding.colors.danger : cfg.branding.colors.silver,
    footer: tag(card.id, card.revision),
  });
  field(result, 'Laboratory', card.lab, true);
  field(result, 'Technical category', card.category, true);
  if (!data?.officialOnly)
    field(result, 'Evidence strength', `${card.score}/100 · ${strength(card.score)}`, true);
  field(result, 'Verification and release status', release(card.status));
  field(result, 'First observed', absTime(card.first_seen), true);
  field(
    result,
    'Review',
    presentation?.approval === 'official'
      ? 'Verified official source'
      : presentation?.approval === 'technical'
        ? 'Published under automated verification policy'
        : reviewed
          ? 'Moderator approved'
          : 'Awaiting moderator decision',
    true,
  );
  if (data?.officialOnly && data.reconciled) {
    field(
      result,
      'Verified official source',
      `[Publisher record](${data.reconciled.url}) · ${absTime(data.reconciled.date)}`,
    );
  }
  if (data && !data.officialOnly) {
    field(
      result,
      'Public artifact',
      data.sensitive
        ? `${cleanInline(data.source, 90)} · ${cleanInline(data.version, 90)} · raw artifact withheld`
        : `[${cleanInline(data.source, 90)} · ${cleanInline(data.version, 90)}](${data.artifactUrl})`,
    );
    field(result, 'Observed tokens', `\`${cleanInline(data.signal.excerpt, 180)}\``);
    field(
      result,
      'Comparison',
      data.previousVersion ? `Compared with ${cleanInline(data.previousVersion, 95)}` : 'Initial observation',
    );
    if (data.reconciled) {
      const lead = data.reconciled.date - card.first_seen;
      field(
        result,
        'Official source',
        `[Published source](${data.reconciled.url}) · ${absTime(data.reconciled.date)}`,
      );
      if (card.status === 'released')
        field(
          result,
          'Discovery lead time',
          lead >= 0 ? `${(lead / 86_400_000).toFixed(1)} days` : 'Official date preceded observation',
        );
    }
    if (detail) {
      field(
        result,
        'Location',
        `${cleanInline(data.signal.archivePath ?? data.signal.file, 240)} · line ${data.signal.line} · zero-based byte ${data.signal.offset}`,
      );
      field(result, 'Artifact SHA-256', `\`${data.hash}\``);
      field(result, 'File SHA-256', `\`${data.signal.fileHash}\``);
      field(
        result,
        'Detection',
        `${data.signal.rule} · parser ${data.parserVersion} · ${data.signal.context}`,
      );
      field(
        result,
        'Scoring',
        Object.entries(data.breakdown.dimensions)
          .map(([k, v]) => `${k} ${v}`)
          .join(' · ') + ` · cap ${data.breakdown.cap}`,
      );
      field(result, 'Independent technical origins', `${data.upstreams.length}`, true);
      if (data.corroboration && data.corroboration.length > 1)
        field(
          result,
          'Corroborating artifacts',
          data.corroboration
            .map(
              (source) =>
                `[${cleanInline(source.source, 90)} · ${cleanInline(source.version, 90)}](${source.url})`,
            )
            .join(' · '),
        );
      field(result, 'Last verified', absTime(data.observedAt), true);
      if (data.previous && data.previous.value !== undefined)
        field(result, 'Previous observed value', `\`${cleanInline(String(data.previous.value), 95)}\``);
    }
  }
  if (!data?.officialOnly)
    field(
      result,
      'Interpretation',
      data?.incomplete
        ? 'Analysis coverage was partial. A reference can be an alias, a compatibility entry, or a value the client does not use in production.'
        : 'An alias or client configuration can exist ahead of a launch or without any production availability.',
    );
  if (correction) field(result, `Correction · ${correction.status}`, cleanInline(correction.note, 800));
  return result;
}

export interface RadarDeliveryPayload {
  embed: EmbedBuilder;
  nonce: string;
  marker: string;
  event?: number;
  artifactUrl?: string;
  discussion?: string;
  roles?: string[];
  replyTo?: string;
}

export interface RadarDelivery {
  find: (guild: string, channel: string, marker: string, since: number) => Promise<string | null>;
  send: (guild: string, channel: string, payload: RadarDeliveryPayload) => Promise<string>;
  sendStaff?: (guild: string, channel: string, payload: RadarDeliveryPayload) => Promise<string>;
  editStaff?: (
    guild: string,
    channel: string,
    message: string,
    payload: RadarDeliveryPayload,
  ) => Promise<void>;
  edit: (guild: string, channel: string, message: string, payload: RadarDeliveryPayload) => Promise<void>;
}

export class DiscordRadarDelivery implements RadarDelivery {
  constructor(private readonly client: Client) {}

  private async channel(guild: string, id: string) {
    const server = await this.client.guilds.fetch(guild);
    const channel = await server.channels.fetch(id);
    if (!channel?.isSendable()) throw new Error('Radar destination unavailable');
    return channel;
  }

  private components(payload: RadarDeliveryPayload) {
    if (!payload.event) return [];
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CID.radar('evidence', payload.event))
        .setLabel('View Evidence')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(CID.radar('timeline', payload.event))
        .setLabel('Version History')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(CID.radar('follow', payload.event))
        .setLabel('Follow Model')
        .setStyle(ButtonStyle.Secondary),
    );
    if (payload.artifactUrl)
      row.addComponents(
        new ButtonBuilder()
          .setURL(payload.artifactUrl)
          .setLabel('Original Artifact')
          .setStyle(ButtonStyle.Link),
      );
    if (payload.discussion)
      row.addComponents(
        new ButtonBuilder()
          .setURL(payload.discussion)
          .setLabel('Discuss Discovery')
          .setStyle(ButtonStyle.Link),
      );
    const report = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CID.radar('report', payload.event))
        .setLabel('Report Inaccuracy')
        .setStyle(ButtonStyle.Secondary),
    );
    return [row, report];
  }

  async find(guild: string, channel: string, marker: string, since: number) {
    const target = await this.channel(guild, channel);
    const bot = this.client.user?.id;
    let before: string | undefined;
    for (let page = 0; page < 3; page++) {
      const messages = await target.messages.fetch({ limit: 100, before });
      const own = messages.find(
        (m) => m.author.id === bot && m.embeds.some((e) => e.footer?.text === marker),
      );
      if (own) return own.id;
      const last = messages.last();
      if (!last || last.createdTimestamp < since - 15_000) break;
      before = last.id;
    }
    return null;
  }

  async send(guild: string, channel: string, payload: RadarDeliveryPayload) {
    const target = await this.channel(guild, channel);
    const roles = payload.roles ?? [];
    return (
      await target.send({
        embeds: [payload.embed],
        components: this.components(payload),
        allowedMentions: { parse: [], roles },
        nonce: payload.nonce,
        enforceNonce: true,
        ...(payload.replyTo ? { reply: { messageReference: payload.replyTo, failIfNotExists: false } } : {}),
        ...(roles.length ? { content: roles.map((id) => `<@&${id}>`).join(' ') } : {}),
      })
    ).id;
  }

  private async staffChannel(guild: string, id: string) {
    const channel = await this.channel(guild, id);
    if (
      !('guild' in channel) ||
      !('permissionsFor' in channel) ||
      channel.permissionsFor(channel.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)
    )
      throw new Error('Radar review channel is not private');
    return channel;
  }

  async sendStaff(guild: string, channel: string, payload: RadarDeliveryPayload) {
    const target = await this.staffChannel(guild, channel);
    return (
      await target.send({
        embeds: [payload.embed],
        nonce: payload.nonce,
        enforceNonce: true,
        allowedMentions: { parse: [] },
      })
    ).id;
  }

  async editStaff(guild: string, channel: string, message: string, payload: RadarDeliveryPayload) {
    const target = await this.staffChannel(guild, channel);
    await target.messages.edit(message, { embeds: [payload.embed], allowedMentions: { parse: [] } });
  }

  async edit(guild: string, channel: string, message: string, payload: RadarDeliveryPayload) {
    const target = await this.channel(guild, channel);
    await target.messages.edit(message, {
      embeds: [payload.embed],
      components: this.components(payload),
      allowedMentions: { parse: [] },
    });
  }
}

export class RadarPublisher {
  constructor(
    private readonly cfg: AppConfig,
    private readonly repo: RadarRepository,
    private readonly delivery: RadarDelivery,
    private readonly opts: {
      hourlyLimit?: (guild: string) => number;
      channelLimit?: number;
      flashCooldownHours?: number;
      staffChannel?: (guild: string) => string | undefined;
      discussion?: (guild: string) => string | undefined;
      role?: (guild: string) => string | undefined;
      present?: (guild: string) => boolean;
      clock?: () => number;
    } = {},
  ) {}

  private now() {
    return (this.opts.clock ?? Date.now)();
  }

  private payload(
    p: Publication,
    card: RadarCard,
    correction?: Correction,
    notify = false,
  ): RadarDeliveryPayload {
    const data = parseJson<EvidenceDetails | null>(card.snapshot, null);
    const role =
      notify && this.repo.guild(p.guild_id)?.notifications ? this.opts.role?.(p.guild_id) : undefined;
    const previous = p.follow_up ? this.repo.originalDelivery(p.guild_id, p.event_id) : undefined;
    return {
      embed: radarEmbed(this.cfg, card, !!p.is_flash, correction, true, {
        approval: p.approval_kind,
        flash: !!p.is_flash,
      }),
      replyTo: previous?.channel_id === p.channel_id ? (previous?.message_id ?? undefined) : undefined,
      nonce: createHash('sha256')
        .update(`radar/${p.guild_id}/${p.event_id}/${p.revision}`)
        .digest('hex')
        .slice(0, 24),
      marker: tag(p.event_id, p.revision),
      event: p.event_id,
      artifactUrl: data?.sensitive ? undefined : data?.artifactUrl,
      discussion: this.opts.discussion?.(p.guild_id),
      roles: role ? [role] : undefined,
    };
  }

  private save(p: Publication, state: 'sent' | 'unknown', id?: string) {
    this.repo.db.run(
      `UPDATE radar_publications SET state = ?, message_id = COALESCE(?, message_id), published_at = ?
      WHERE guild_id = ? AND event_id = ? AND revision = ? AND state IN ('sending','unknown')`,
      [state, id, state === 'sent' ? this.now() : null, p.guild_id, p.event_id, p.revision],
    );
  }

  private async deliver(p: Publication) {
    const card = this.repo.card(p.event_id, p.revision);
    if (!card) return;
    const guild = this.repo.guild(p.guild_id);
    if (!guild?.enabled || guild.paused) return;
    if (p.state === 'queued') {
      if (guild.publication_mode === 'disabled') return;
      if (p.approval_kind !== 'manual') {
        const decision = this.repo.decide(guild, card);
        if (decision.action !== p.approval_kind) {
          this.repo.fallback(p, decision);
          return;
        }
        p = { ...p, is_flash: Number(decision.flash) };
      } else if (
        guild.publication_mode === 'confirmed-only' &&
        !parseJson<CardEvidence | null>(card.snapshot, null)?.reconciled?.verified
      )
        return;
      const previous = this.repo.lastDelivery(p.guild_id, p.event_id);
      if (previous && !p.follow_up)
        p = { ...p, channel_id: previous.channel_id, message_id: previous.message_id };
    }
    const payload = this.payload(p, card, this.repo.correction(p.guild_id, p.event_id), !p.message_id);
    if (!p.message_id && p.state !== 'queued') {
      const id = await this.delivery
        .find(p.guild_id, p.channel_id, payload.marker, p.attempted_at ?? this.now())
        .catch(() => null);
      if (id) this.save(p, 'sent', id);
      else this.save(p, 'unknown');
      return;
    }
    const claimed = this.repo.db.tx(() => {
      if (p.state === 'queued' && !p.message_id && !this.budget(p)) {
        if (p.approval_kind === 'technical')
          this.repo.fallback(p, {
            action: 'priority-review',
            flash: false,
            failed: ['publication rate limit'],
          });
        return false;
      }
      return (
        this.repo.db.run(
          `UPDATE radar_publications SET state = 'sending', attempted_at = ?, channel_id = ?, message_id = ?, is_flash = ?
          WHERE guild_id = ? AND event_id = ? AND revision = ?
          AND EXISTS(SELECT 1 FROM radar_guilds g WHERE g.guild_id = radar_publications.guild_id AND g.enabled = 1 AND g.paused = 0)
          AND (state = 'queued' OR (state IN ('sending','unknown') AND message_id IS NOT NULL AND attempted_at <= ?))`,
          [
            this.now(),
            p.channel_id,
            p.message_id,
            p.is_flash,
            p.guild_id,
            p.event_id,
            p.revision,
            this.now() - 120_000,
          ],
        ).changes === 1
      );
    });
    if (!claimed) return;
    try {
      if (p.message_id) {
        await this.delivery.edit(p.guild_id, p.channel_id, p.message_id, payload);
        this.save(p, 'sent', p.message_id);
      } else {
        const id = await this.delivery.send(p.guild_id, p.channel_id, payload);
        this.save(p, 'sent', id);
      }
    } catch {
      // A lost response has the same shape as some pre-send failures. Never blindly create again.
      this.save(p, 'unknown');
    }
  }

  private budget(p: Publication) {
    if (
      p.is_flash &&
      this.opts.flashCooldownHours &&
      this.repo.db.get(
        `SELECT event_id FROM radar_publications WHERE guild_id = ? AND is_flash = 1
        AND state IN ('sending','sent','unknown') AND attempted_at > ? LIMIT 1`,
        [p.guild_id, this.now() - this.opts.flashCooldownHours * 3_600_000],
      )
    )
      return false;
    const from = this.now() - 3_600_000;
    const used =
      this.repo.db.get<{ n: number }>(
        `SELECT
      (SELECT count(*) FROM radar_publications WHERE guild_id = ? AND attempted_at >= ?) +
      (SELECT count(*) FROM ein_publications WHERE guild_id = ? AND created_at >= ?) AS n`,
        [p.guild_id, from, p.guild_id, from],
      )?.n ?? 0;
    const channel =
      this.repo.db.get<{ n: number }>(
        `SELECT
      (SELECT count(*) FROM radar_publications WHERE guild_id = ? AND channel_id = ? AND attempted_at >= ?) +
      (SELECT count(*) FROM ein_publications WHERE guild_id = ? AND channel_id = ? AND created_at >= ?) AS n`,
        [p.guild_id, p.channel_id, from, p.guild_id, p.channel_id, from],
      )?.n ?? 0;
    return used < (this.opts.hourlyLimit?.(p.guild_id) ?? 2) && channel < (this.opts.channelLimit ?? 2);
  }

  private async staffBoards() {
    if (!this.opts.staffChannel || !this.delivery.sendStaff || !this.delivery.editStaff) return;
    const guilds = this.repo.db.all<{ guild_id: string }>(
      'SELECT guild_id FROM radar_guilds WHERE enabled = 1 ORDER BY guild_id',
    );
    for (const { guild_id: guild } of guilds) {
      const channel = this.opts.staffChannel(guild);
      if (!channel || (this.opts.present && !this.opts.present(guild))) continue;
      const pending = this.repo.list(guild, 'pending', 1);
      const disputes = this.repo.db.all<{ summary: string }>(
        `SELECT summary FROM review_queue WHERE guild_id = ?
        AND kind = 'radar' AND status = 'open' AND (subject_id LIKE 'dispute/%' OR subject_id LIKE 'report/%')
        ORDER BY id DESC LIMIT 8`,
        [guild],
      );
      const board = this.repo.db.get<{
        message_id: string | null;
        started_at: number;
        fingerprint: string | null;
      }>(
        'SELECT message_id, started_at, fingerprint FROM radar_review_boards WHERE guild_id = ? AND channel_id = ?',
        [guild, channel],
      );
      if (!board && !pending.length && !disputes.length) continue;
      const text =
        [
          ...disputes.map((d) => cleanInline(d.summary, 200)),
          ...pending.map(
            (c) =>
              `${c.score >= 70 ? 'Priority · ' : ''}RADAR-${c.id} r${c.revision} · ${c.identifier} · ${c.score}/100`,
          ),
        ].join('\n') || 'No pending Radar items.';
      const fingerprint = createHash('sha256').update(text).digest('hex');
      if (board?.fingerprint === fingerprint) continue;
      const marker = 'EPOCH Radar · staff review board';
      const payload = {
        marker,
        embed: brandEmbed(this.cfg, { title: 'EPOCH Radar review queue', description: text, footer: marker }),
        nonce: createHash('sha256').update(`radar/board/${guild}/${channel}`).digest('hex').slice(0, 24),
      };
      try {
        if (board?.message_id) await this.delivery.editStaff(guild, channel, board.message_id, payload);
        else if (board) {
          const id = await this.delivery.find(guild, channel, marker, board.started_at);
          if (!id) continue;
          this.repo.db.run(
            'UPDATE radar_review_boards SET message_id = ? WHERE guild_id = ? AND channel_id = ?',
            [id, guild, channel],
          );
          await this.delivery.editStaff(guild, channel, id, payload);
        } else {
          const started = this.now();
          const inserted = this.repo.db.run(
            'INSERT OR IGNORE INTO radar_review_boards(guild_id,channel_id,started_at) VALUES(?,?,?)',
            [guild, channel, started],
          ).changes;
          if (!inserted) continue;
          const id = await this.delivery.sendStaff(guild, channel, payload);
          this.repo.db.run(
            'UPDATE radar_review_boards SET message_id = ? WHERE guild_id = ? AND channel_id = ?',
            [id, guild, channel],
          );
        }
        this.repo.db.run(
          'UPDATE radar_review_boards SET fingerprint = ? WHERE guild_id = ? AND channel_id = ?',
          [fingerprint, guild, channel],
        );
      } catch {
        /* Staff can still use /radar review and /review list. */
      }
    }
  }

  async tick() {
    if (!this.cfg.radar.enabled) return;
    const jobs = this.repo.db.all<Publication>(
      `SELECT p.* FROM radar_publications p JOIN radar_guilds g USING(guild_id)
      WHERE g.enabled = 1 AND g.paused = 0 AND ((p.state = 'queued' AND g.publication_mode <> 'disabled') OR
        (p.state = 'sending' AND p.attempted_at <= ?) OR (p.state = 'unknown' AND p.attempted_at >= ? AND p.attempted_at <= ?))
      AND NOT EXISTS(SELECT 1 FROM radar_publications old WHERE old.guild_id = p.guild_id AND old.event_id = p.event_id
        AND old.revision < p.revision AND old.state IN ('unknown','sending'))
      ORDER BY p.state = 'queued', p.is_flash DESC, p.approval_kind = 'official' DESC, p.attempted_at, p.event_id, p.revision LIMIT 12`,
      [this.now() - 120_000, this.now() - 86_400_000, this.now() - 120_000],
    );
    for (const p of jobs) {
      if (this.opts.present && !this.opts.present(p.guild_id)) continue;
      await this.deliver(p);
    }
    const corrections = this.repo.db
      .all<Correction>(`SELECT c.* FROM radar_corrections c JOIN radar_guilds g USING(guild_id)
      WHERE c.applied_at IS NULL AND g.enabled = 1 AND g.paused = 0
      ORDER BY c.id DESC LIMIT 8`);
    for (const correction of corrections) {
      if (this.opts.present && !this.opts.present(correction.guild_id)) continue;
      const p = this.repo.originalDelivery(correction.guild_id, correction.event_id);
      const currentMsg = this.repo.lastDelivery(correction.guild_id, correction.event_id);
      const shown = p?.message_id === currentMsg?.message_id ? currentMsg : p;
      const latest = shown && this.repo.card(shown.event_id, shown.revision);
      const current = this.repo.correction(correction.guild_id, correction.event_id);
      if (!p?.message_id || !latest || !current || !shown) continue;
      try {
        await this.delivery.edit(
          p.guild_id,
          p.channel_id,
          p.message_id,
          this.payload(shown, latest, current),
        );
        this.repo.db.run(
          'UPDATE radar_corrections SET applied_at = ? WHERE guild_id = ? AND event_id = ? AND id <= ? AND applied_at IS NULL',
          [this.now(), p.guild_id, p.event_id, current.id],
        );
      } catch {
        /* The correction remains pending for retry. */
      }
    }
    await this.staffBoards();
  }
}
