/**
 * Radar Intel community reports. A stage advance creates a pending report per Radar guild; staff see a
 * card in #radar-review (and /review list) and approve or reject it. Approved reports are posted to
 * the guild's Radar channel, clearly labelled as community reports with attribution, evidence links,
 * corroboration and confidence. Nothing here is presented as a confirmed release unless a provider
 * listed or announced it.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type Client, type EmbedBuilder } from 'discord.js';
import type { AppConfig } from '../../configuration/schema.js';
import type { ReviewQueue } from '../../moderation/reviewQueue.js';
import { CID } from '../../components/ids.js';
import type { ReleaseCheck } from '../known.js';
import type { ReleaseChecker } from '../releaseCheck.js';
import { brandEmbed, field, relTime, sanitizeInline, truncate } from '../../services/embeds.js';
import { confidenceLabel, reliability, type Stage } from './lifecycle.js';
import type { CodenameRow, EvidenceRow, IntelRepository, PublicationRow } from './repository.js';

const STAGE_TEXT: Record<Stage, string> = {
  rumored: 'Rumored · one unconfirmed report',
  sighted: 'Sighted · backed by concrete evidence',
  corroborated: 'Corroborated · independent sources agree',
  announced: 'Announced · named by the provider',
  released: 'Released · listed by a model API',
  stale: 'Stale · no new evidence for 120 days',
  debunked: 'Debunked',
};

const clean = (s: string, n: number) => truncate(sanitizeInline(s.replace(/\s+/g, ' ').trim()), n);
const link = (label: string, url: string) => `[${clean(label, 80).replace(/[[\]]/g, '')}](${url})`;

function evidenceLine(r: EvidenceRow): string {
  const who = r.researcher_name ?? r.source_name;
  const kind =
    r.class === 'primary'
      ? `primary · ${r.signal}`
      : r.repost_reason
        ? `repost (${r.repost_reason})`
        : r.via === 'ocr'
          ? 'original · screenshot text'
          : 'original';
  return `• ${link(who, r.url)} · ${kind} · ${relTime(r.published_at ?? r.fetched_at)}`;
}

/** The full evidence view of a codename (staff card, /radar-intel codename, public Evidence button). */
export function codenameEmbed(
  cfg: AppConfig,
  repo: IntelRepository,
  c: CodenameRow,
  footer?: string,
): EmbedBuilder {
  const rows = repo.evidenceRows(c.id, 200);
  const aliases = repo.aliases(c.id);
  const originals = rows.filter(
    (r) => r.class === 'researcher' && !r.repost_reason && r.original_id === null,
  );
  const reposts = rows.filter((r) => r.class === 'researcher' && (r.repost_reason || r.original_id !== null));
  const primary = rows.filter((r) => r.class === 'primary');
  const first = originals[0] ?? rows[0];
  const e = brandEmbed(cfg, {
    title: `Radar Intel · ${clean(c.official_name ?? c.canonical, 120)}`,
    description: [
      `**${STAGE_TEXT[c.stage]}**`,
      `Confidence: **${c.score}/100** (${confidenceLabel(c.score)})${c.lab ? ` · ${clean(c.lab, 40)}` : ''}`,
      first
        ? `First reported by ${link(first.researcher_name ?? first.source_name, first.url)} ${relTime(first.published_at ?? first.fetched_at)}`
        : '',
      c.stage === 'released' || c.stage === 'announced'
        ? ''
        : '-# Community report: not confirmed by the provider. Internal names can change or never ship.',
    ]
      .filter(Boolean)
      .join('\n'),
    footer: footer ?? `EPOCH Radar Intel · INTEL-${c.id}`,
  });
  if (aliases.length > 1) field(e, 'Aliases', clean(aliases.join(', '), 600));
  field(
    e,
    `Independent original reports (${originals.length})`,
    originals.slice(0, 8).map(evidenceLine).join('\n'),
  );
  field(e, `Primary sources (${primary.length})`, primary.slice(0, 6).map(evidenceLine).join('\n'));
  if (reposts.length)
    field(e, `Reposts, not counted (${reposts.length})`, reposts.slice(0, 4).map(evidenceLine).join('\n'));
  const history = repo.history(c.id);
  field(
    e,
    'Lifecycle',
    history
      .slice(-6)
      .map(
        (h) =>
          `• ${h.stage} ${relTime(h.at)}${h.note && h.note !== 'first seen' ? ` — ${clean(h.note, 140)}` : ''}`,
      )
      .join('\n'),
  );
  return e;
}

const CHECKS_PER_PASS = 4;

/** What the web double-check found, in one or two lines. */
export function releaseLine(check: ReleaseCheck): string {
  const day = (at: number) => new Date(at).toISOString().slice(0, 10);
  const lines =
    check.verdict === 'released'
      ? [
          `**Already released**${check.releasedAt ? ` (${day(check.releasedAt)})` : ''} · ${link(check.source ?? 'source', check.url ?? '')}`,
        ]
      : check.verdict === 'none'
        ? [`No release found in ${check.checked.join(', ')}.`]
        : ['Could not be verified: no source answered.'];
  if (check.firstPublic && check.verdict !== 'released')
    lines.push(`Earliest public mention found: ${day(check.firstPublic)}`);
  if (check.failed.length && check.verdict === 'none')
    lines.push(`Did not answer: ${check.failed.join(', ')}`);
  return lines.join('\n');
}

function staffEmbed(
  cfg: AppConfig,
  repo: IntelRepository,
  c: CodenameRow,
  pub: PublicationRow,
  checks: Array<ReleaseCheck | null>,
) {
  const e = codenameEmbed(cfg, repo, c, `Pending review · INTEL-${c.id} · report ${pub.id}`);
  const names = repo.checkNames(c.id);
  field(
    e,
    'Release check',
    checks.flatMap((r, i) => (r ? [`\`${clean(names[i]!, 60)}\`: ${releaseLine(r)}`] : [])).join('\n'),
  );
  return e;
}

export function staffComponents(pub: PublicationRow) {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CID.intel('approve', pub.id))
        .setLabel('Publish community report')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(CID.intel('reject', pub.id))
        .setLabel('Reject')
        .setStyle(ButtonStyle.Danger),
    ),
  ];
}

export function publicComponents(c: CodenameRow) {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CID.intel('evidence', c.id))
        .setLabel('View Evidence')
        .setStyle(ButtonStyle.Secondary),
    ),
  ];
}

export function researcherLine(r: {
  id: string;
  name: string;
  profile_url: string | null;
  status: string;
  prior_confirmed: number;
  prior_refuted: number;
  confirmed: number;
  refuted: number;
  originals: number;
  reposts: number;
}) {
  const score = Math.round(reliability(r) * 100);
  const name = r.profile_url ? link(r.name, r.profile_url) : clean(r.name, 60);
  return `• ${name} · reliability ${score}% (${r.confirmed} confirmed, ${r.refuted} refuted) · ${r.originals} originals, ${r.reposts} reposts${r.status !== 'active' ? ` · ${r.status}` : ''}`;
}

export interface IntelDelivery {
  staff(guild: string, channel: string, embed: EmbedBuilder, pub: PublicationRow): Promise<string>;
  publish(
    guild: string,
    channel: string,
    embed: EmbedBuilder,
    codename: CodenameRow,
    roles?: string[],
  ): Promise<string>;
}

export class DiscordIntelDelivery implements IntelDelivery {
  constructor(private readonly client: Client) {}

  private async channel(guild: string, id: string) {
    const server = await this.client.guilds.fetch(guild);
    const channel = await server.channels.fetch(id);
    if (!channel?.isSendable()) throw new Error('Radar Intel destination unavailable');
    return channel;
  }

  async staff(guild: string, channel: string, embed: EmbedBuilder, pub: PublicationRow) {
    const target = await this.channel(guild, channel);
    if (
      'permissionsFor' in target &&
      'guild' in target &&
      target.permissionsFor(target.guild.roles.everyone)?.has('ViewChannel')
    )
      throw new Error('Radar review channel is not private');
    return (
      await target.send({ embeds: [embed], components: staffComponents(pub), allowedMentions: { parse: [] } })
    ).id;
  }

  async publish(
    guild: string,
    channel: string,
    embed: EmbedBuilder,
    codename: CodenameRow,
    roles: string[] = [],
  ) {
    const target = await this.channel(guild, channel);
    return (
      await target.send({
        ...(roles.length ? { content: roles.map((id) => `<@&${id}>`).join(' ') } : {}),
        embeds: [embed],
        components: publicComponents(codename),
        // Only the opted-in Radar role can be pinged; never @everyone or users.
        allowedMentions: { parse: [], roles },
      })
    ).id;
  }
}

export class IntelPublisher {
  constructor(
    private readonly cfg: AppConfig,
    private readonly repo: IntelRepository,
    private readonly delivery: IntelDelivery,
    private readonly opts: {
      staffChannel: (guild: string) => string | undefined;
      channel: (guild: string) => string | undefined;
      present?: (guild: string) => boolean;
      reviews?: ReviewQueue;
      /** Web double-check that a model is not already released, run before staff see a card. */
      releases?: Pick<ReleaseChecker, 'due' | 'check'>;
      /** The opt-in Radar Discoveries role to ping on publication, when the server has notifications on. */
      role?: (guild: string) => string | undefined;
    },
  ) {}

  private running: Promise<void> | null = null;
  private again = false;

  /** One delivery pass at a time; a request during a pass runs one more pass afterwards. */
  async tick(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.pass();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async pass() {
    if (!this.cfg.radar.enabled || !this.cfg.radar.intel.enabled) return;
    for (const pub of this.repo.publications('approved', 10)) {
      if (this.opts.present && !this.opts.present(pub.guild_id)) continue;
      if (!this.repo.claimPublish(pub.id)) continue;
      const c = this.repo.codename(pub.codename_id);
      const channel = this.opts.channel(pub.guild_id);
      if (!c || !channel) {
        this.repo.markSent(pub.id, null, false);
        continue;
      }
      try {
        const role = this.opts.role?.(pub.guild_id);
        const id = await this.delivery.publish(
          pub.guild_id,
          channel,
          codenameEmbed(this.cfg, this.repo, c),
          c,
          role ? [role] : [],
        );
        this.repo.markSent(pub.id, id, true);
      } catch {
        this.repo.markSent(pub.id, null, false);
      }
    }
    this.repo.withdrawSettled();
    const checker = this.opts.releases;
    if (checker) {
      // A few lookups per pass; anything not looked up yet waits for the next one.
      const due = this.repo.namesToCheck().filter((n) => checker.due(n));
      for (const name of due.slice(0, CHECKS_PER_PASS)) await checker.check(name);
      if (due.length) this.repo.withdrawSettled();
    }
    for (const pub of this.repo.unannounced(10)) {
      if (this.opts.present && !this.opts.present(pub.guild_id)) continue;
      const c = this.repo.codename(pub.codename_id);
      const checks = checker && c ? this.repo.releaseChecks(c.id) : [];
      if (!c || checks.includes(null) || !this.repo.claimStaff(pub.id)) continue;
      const queueId =
        this.opts.reviews?.add(
          pub.guild_id,
          'radar-intel',
          `intel/${pub.id}`,
          `Radar Intel: ${c.canonical} is now ${pub.stage} (${pub.score}/100). Approve to publish a community report.`,
          { publication: pub.id, codename: c.id },
        ) ?? null;
      const channel = this.opts.staffChannel(pub.guild_id);
      try {
        const id = channel
          ? await this.delivery.staff(
              pub.guild_id,
              channel,
              staffEmbed(this.cfg, this.repo, c, pub, checks),
              pub,
            )
          : 'no-staff-channel';
        this.repo.setStaffMessage(pub.id, id, queueId);
      } catch {
        // Keep the review queue entry; staff can still decide with /review or /radar-intel review.
        this.repo.setStaffMessage(pub.id, 'unsent', queueId);
      }
    }
  }
}
