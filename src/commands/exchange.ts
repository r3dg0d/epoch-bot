import { EmbedBuilder, type APIEmbed } from 'discord.js';
import { createHash } from 'node:crypto';
import type { AppContext } from '../context.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError } from './util.js';
import { channel, choices, int, slash, str, sub } from '../features/commandOptions.js';
import { channelIssues, featureEnabled } from '../features/permissions.js';
import { parseJson } from '../database/db.js';
import { publicUrl } from '../features/researchTools.js';
import { sanitizeInline, truncate } from '../services/embeds.js';

const kinds = ['reading', 'forecast', 'research'] as const;
type Kind = (typeof kinds)[number];
interface Partner {
  guild_id: string;
  partner_id: string;
  share: string;
  receive: string;
  channel_id: string;
}
interface Entry {
  id: number;
  guild_id: string;
  partner_id: string;
  kind: Kind;
  subject_id: number;
  status: string;
  payload: string;
  send_channel_id: string | null;
}

const cmd = slash('exchange', 'Share selected EPOCH records through a moderated partner feed');
sub(cmd, 'configure', 'Choose what your server shares and receives from a partner', (b) => {
  str(b, 'partner', 'Partner Discord server ID', 20);
  channel(b, 'destination', 'Channel for approved incoming entries');
  str(b, 'share', 'Comma-separated types: reading, forecast, research (or none)', 80);
  str(b, 'receive', 'Comma-separated types: reading, forecast, research (or none)', 80);
});
sub(cmd, 'partners', 'List your server’s exchange configurations');
sub(cmd, 'submit', 'Send a selected record for the partner moderators to review', (b) => {
  str(b, 'partner', 'Partner Discord server ID', 20);
  choices(b, 'kind', 'Record type to submit', kinds);
  int(b, 'id', 'Reading club, open forecast, or research item number');
});
sub(cmd, 'inbox', 'Review the incoming exchange queue', (b) =>
  int(b, 'id', 'Preview a particular entry', false),
);
sub(cmd, 'decide', 'Post or decline an incoming exchange entry', (b) => {
  int(b, 'id', 'Exchange entry number');
  choices(b, 'decision', 'Approve for posting or decline', ['approve', 'decline']);
});

sub(cmd, 'reconcile', 'Resolve an exchange entry whose delivery could not be confirmed', (b) => {
  int(b, 'id', 'Exchange entry number');
  str(b, 'message', 'Matching EPOCH message ID in the original feed', 20, false);
  b.addBooleanOption((o) =>
    o.setName('confirmed-absent').setDescription('Allow another attempt after checking the original feed'),
  );
});

const exchangeFooter = (id: number) => `EPOCH exchange entry #${id}`;

function partner(ctx: AppContext, guild: string, other: string) {
  return ctx.db.get<Partner>('SELECT * FROM exchange_partners WHERE guild_id = ? AND partner_id = ?', [
    guild,
    other,
  ]);
}

function permitted(ctx: AppContext, origin: Partner | undefined, target: Partner | undefined, kind: Kind) {
  if (!origin || !target) return false;
  const feature = kind === 'forecast' ? 'forecasts' : 'research';
  return (
    [origin.guild_id, target.guild_id].every(
      (g) => featureEnabled(ctx.db, g, 'community') && featureEnabled(ctx.db, g, feature),
    ) &&
    parseJson<Kind[]>(origin.share, []).includes(kind) &&
    parseJson<Kind[]>(target.receive, []).includes(kind)
  );
}

function shareCard(ctx: AppContext, guild: string, kind: Kind, id: number) {
  if (kind === 'forecast') {
    const q = ctx.forecasts.get(id);
    if (!q || q.guild_id !== guild || q.status !== 'open' || q.close_at <= Date.now()) return null;
    const e = ok(
      ctx,
      `Partner forecast · ${truncate(sanitizeInline(q.title), 220)}`,
      sanitizeInline(q.criteria),
    );
    e.addFields({ name: 'Closes', value: `<t:${Math.floor(q.close_at / 1000)}:f>` });
    return e;
  }
  const db = ctx.db;
  const reading =
    kind === 'reading'
      ? db.get<{ item_id: number; guide: string | null }>(
          'SELECT item_id, guide FROM research_reading_clubs WHERE guild_id = ? AND id = ? AND thread_id IS NOT NULL',
          [guild, id],
        )
      : null;
  if (kind === 'reading' && !reading) return null;
  const item = ctx.research.item(guild, reading?.item_id ?? id);
  if (
    !item ||
    !['published', 'archived'].includes(item.status) ||
    ['retraction', 'retracted'].includes(item.flagged ?? '') ||
    item.verification === 'retracted'
  )
    return null;
  let source: string;
  try {
    source = publicUrl(item.url);
  } catch {
    return null;
  }
  return ok(
    ctx,
    `Partner ${kind === 'reading' ? 'reading pick' : 'research brief'} · ${truncate(sanitizeInline(item.title), 210)}`,
    truncate(sanitizeInline(reading?.guide ?? item.summary ?? ''), 1800) + `\n\nSource: <${source}>`,
  );
}

export const exchangeCommand: Command = {
  data: cmd.toJSON(),
  async execute(ctx, i) {
    const { db } = ctx;
    const gid = i.guildId;
    const opts = i.options;
    const op = opts.getSubcommand();
    if (op === 'configure') {
      const other = opts.getString('partner', true).trim();
      if (!/^\d{17,20}$/.test(other) || other === gid || !ctx.client.guilds.cache.has(other))
        return replyError(ctx, i, 'Enter another server ID where EPOCH is installed.');
      const dest = opts.getChannel('destination', true);
      const issues = channelIssues(dest, 'post');
      if (dest.isThread()) issues.push('Choose a stable non-thread destination.');
      if (issues.length) return replyError(ctx, i, issues.join('\n'));
      const parse = (s: string) =>
        s.trim().toLowerCase() === 'none'
          ? []
          : [
              ...new Set(
                s
                  .trim()
                  .toLowerCase()
                  .split(',')
                  .map((x) => x.trim()),
              ),
            ];
      const share = parse(opts.getString('share', true));
      const receive = parse(opts.getString('receive', true));
      if ([...share, ...receive].some((k) => !kinds.includes(k as Kind)))
        return replyError(ctx, i, 'Use reading, forecast, research, or none.');
      db.run(
        `INSERT INTO exchange_partners VALUES (?, ?, ?, ?, ?) ON CONFLICT (guild_id, partner_id)
        DO UPDATE SET share = excluded.share, receive = excluded.receive, channel_id = excluded.channel_id`,
        [gid, other, JSON.stringify(share), JSON.stringify(receive), dest.id],
      );
      audit(ctx, gid, i.user.id, 'exchange.configure', { other, share, receive, destination: dest.id });
      return reply(
        i,
        ok(
          ctx,
          'Partner preferences saved',
          'The partner server must also opt in before entries can be sent.',
        ),
      );
    }
    if (op === 'partners') {
      const rows = db.all<Partner>(
        'SELECT * FROM exchange_partners WHERE guild_id = ? ORDER BY partner_id LIMIT 20',
        [gid],
      );
      return reply(
        i,
        ok(
          ctx,
          'Exchange partners',
          rows
            .map(
              (p) =>
                `${p.partner_id} · <#${p.channel_id}> · share ${parseJson<string[]>(p.share, []).join(', ') || 'none'} · receive ${parseJson<string[]>(p.receive, []).join(', ') || 'none'}`,
            )
            .join('\n') || 'No exchange partners configured.',
        ),
      );
    }
    if (op === 'submit') {
      const other = opts.getString('partner', true).trim();
      const kind = opts.getString('kind', true) as Kind;
      const subject = opts.getInteger('id', true);
      if (!permitted(ctx, partner(ctx, gid, other), partner(ctx, other, gid), kind))
        return replyError(ctx, i, 'Both servers must opt in to send and receive this record type.');
      const card = shareCard(ctx, gid, kind, subject);
      if (!card) return replyError(ctx, i, 'This record is unavailable or cannot be shared.');
      const r = db.tx(() => {
        if (
          db.get(
            "SELECT 1 FROM exchange_entries WHERE guild_id = ? AND partner_id = ? AND kind = ? AND subject_id = ? AND status <> 'declined'",
            [gid, other, kind, subject],
          )
        )
          return null;
        return db.run(
          'INSERT INTO exchange_entries (guild_id, partner_id, kind, subject_id, created_at, payload) VALUES (?, ?, ?, ?, ?, ?)',
          [gid, other, kind, subject, Date.now(), JSON.stringify(card.toJSON())],
        ).lastInsertRowid;
      });
      if (r === null) return replyError(ctx, i, 'This record already has an exchange entry for that server.');
      audit(ctx, gid, i.user.id, 'exchange.submit', { id: r, other, kind, subject });
      return reply(i, ok(ctx, `Exchange entry #${r} queued for partner review`));
    }
    const id = opts.getInteger('id');
    if (op === 'inbox' && id === null) {
      const rows = db.all<Entry>(
        "SELECT * FROM exchange_entries WHERE partner_id = ? AND status IN ('pending','uncertain') ORDER BY id DESC LIMIT 15",
        [gid],
      );
      return reply(
        i,
        ok(
          ctx,
          'Incoming exchange entries',
          rows.map((r) => `#${r.id} · ${r.kind} · ${r.status} · server ${r.guild_id}`).join('\n') ||
            'No incoming entries.',
        ),
      );
    }
    const entry = db.get<Entry>('SELECT * FROM exchange_entries WHERE partner_id = ? AND id = ?', [gid, id]);
    if (!entry) return replyError(ctx, i, 'Incoming entry not found.');
    if (op === 'reconcile') {
      if (entry.status !== 'uncertain' || !entry.send_channel_id)
        return replyError(ctx, i, 'Choose an entry with uncertain delivery.');
      const message = opts.getString('message')?.trim();
      const absent = opts.getBoolean('confirmed-absent') === true;
      if (message ? absent || !/^\d{17,20}$/.test(message) : !absent)
        return replyError(
          ctx,
          i,
          'Provide the matching message ID or confirm its absence after checking the original feed.',
        );
      await defer(i);
      if (message) {
        const ch = await i.guild.channels.fetch(entry.send_channel_id).catch(() => null);
        const found =
          ch?.isTextBased() && 'messages' in ch
            ? await ch.messages.fetch({ message, force: true }).catch(() => null)
            : null;
        if (
          !found ||
          found.author.id !== ctx.client.user?.id ||
          found.embeds[0]?.footer?.text !== exchangeFooter(entry.id)
        )
          return replyError(ctx, i, 'That message is unavailable or belongs to another exchange entry.');
      }
      const r = db.run(
        "UPDATE exchange_entries SET status = ?, message_id = ? WHERE id = ? AND partner_id = ? AND status = 'uncertain'",
        [message ? 'posted' : 'pending', message, id, gid],
      );
      if (!r.changes) return replyError(ctx, i, 'This entry has already been reconciled.');
      audit(ctx, gid, i.user.id, 'exchange.reconcile', { id, message, absent });
      return reply(
        i,
        ok(ctx, message ? 'Exchange delivery confirmed' : 'Exchange entry returned to the review queue'),
      );
    }
    if (op === 'decide' && opts.getString('decision', true) === 'decline') {
      const r = db.run(
        "UPDATE exchange_entries SET status = 'declined' WHERE partner_id = ? AND id = ? AND status = 'pending'",
        [gid, id],
      );
      if (!r.changes) return replyError(ctx, i, 'Only pending entries may be declined.');
      audit(ctx, gid, i.user.id, 'exchange.decline', { id });
      return reply(i, ok(ctx, 'Exchange entry declined'));
    }
    const dest = partner(ctx, gid, entry.guild_id);
    if (!dest || !permitted(ctx, partner(ctx, entry.guild_id, gid), dest, entry.kind))
      return replyError(ctx, i, 'The current partner preferences do not permit this entry.');
    if (!shareCard(ctx, entry.guild_id, entry.kind, entry.subject_id))
      return replyError(ctx, i, 'The source record is no longer available.');
    const embed = new EmbedBuilder(JSON.parse(entry.payload) as APIEmbed).setFooter({
      text: exchangeFooter(entry.id),
    });
    if (op === 'inbox') return reply(i, embed);
    if (entry.status !== 'pending') return replyError(ctx, i, 'Only pending entries may be approved.');
    await defer(i);
    const ch = await i.guild.channels.fetch(dest.channel_id).catch(() => null);
    if (!ch?.isSendable() || channelIssues(ch, 'post').length)
      return replyError(ctx, i, 'The feed destination is unavailable. Check it with the permissions doctor.');
    const current = partner(ctx, gid, entry.guild_id);
    if (
      current?.channel_id !== ch.id ||
      !permitted(ctx, partner(ctx, entry.guild_id, gid), current, entry.kind)
    )
      return replyError(ctx, i, 'The partner configuration changed. Open the inbox again.');
    if (!shareCard(ctx, entry.guild_id, entry.kind, entry.subject_id))
      return replyError(ctx, i, 'The source record is no longer available.');
    if (
      !db.run(
        "UPDATE exchange_entries SET status = 'sending', send_channel_id = ? WHERE id = ? AND status = 'pending'",
        [ch.id, id],
      ).changes
    )
      return replyError(ctx, i, 'Another moderator already handled this entry.');
    try {
      const message = await ch.send({
        embeds: [embed],
        allowedMentions: { parse: [] },
        nonce: createHash('sha256').update(`exchange:${id}`).digest('hex').slice(0, 24),
        enforceNonce: true,
      });
      db.run("UPDATE exchange_entries SET status = 'posted', message_id = ? WHERE id = ?", [message.id, id]);
      audit(ctx, gid, i.user.id, 'exchange.post', { id, channel: ch.id, message: message.id });
      return reply(i, ok(ctx, 'Exchange entry posted', `[Open the post](${message.url}).`));
    } catch (err) {
      const code = (err as { code?: number }).code;
      db.run("UPDATE exchange_entries SET status = ? WHERE id = ? AND status = 'sending'", [
        code && [10003, 50001, 50013, 50035].includes(code) ? 'pending' : 'uncertain',
        id,
      ]);
      ctx.log.warn({ err, entryId: id }, 'exchange delivery failed');
      return replyError(
        ctx,
        i,
        'Discord did not confirm delivery. Check the feed, then use `/exchange reconcile` if the inbox shows uncertain.',
      );
    }
  },
};
