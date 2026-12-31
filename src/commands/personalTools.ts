import {
  ActionRowBuilder,
  ApplicationCommandType,
  ContextMenuCommandBuilder,
  InteractionContextType,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type MessageContextMenuCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { AppContext } from '../context.js';
import type { Command } from './types.js';
import type { Database } from '../database/db.js';
import { defer, ok, reply, replyError } from './util.js';
import { int, slash, sub } from '../features/commandOptions.js';
import { canRead } from '../features/communityTools.js';
import { featureEnabled } from '../features/permissions.js';
import type { ParsedId } from '../components/ids.js';

export const reminderMenu = new ContextMenuCommandBuilder()
  .setName('Remind me')
  .setType(ApplicationCommandType.Message)
  .setContexts(InteractionContextType.Guild)
  .toJSON();

export async function openReminder(ctx: AppContext, i: MessageContextMenuCommandInteraction<'cached'>) {
  if (!featureEnabled(ctx.db, i.guildId, 'community'))
    return replyError(ctx, i, 'Community tools are disabled.');
  const target = i.targetMessage;
  if (!target.inGuild() || target.guildId !== i.guildId)
    return replyError(ctx, i, 'Choose a message in this server.');
  return i.showModal(
    new ModalBuilder()
      .setTitle('Remind me')
      .setCustomId(`ep:reminder:save:${target.channelId}:${target.id}:${i.user.id}`)
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('delay')
            .setLabel('Time from now, e.g. 30m, 4h, or 3d')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMinLength(2)
            .setMaxLength(8),
        ),
      ),
  );
}

export function reminderDelay(raw: string) {
  const m = /^(\d{1,5})\s*([mhd])$/i.exec(raw.trim());
  if (!m) return null;
  const amount = Number(m[1]) * ({ m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]!.toLowerCase()] ?? 0);
  return amount >= 60_000 && amount <= 90 * 86_400_000 ? amount : null;
}

export async function saveReminder(ctx: AppContext, i: ModalSubmitInteraction<'cached'>, p: ParsedId) {
  if (!featureEnabled(ctx.db, i.guildId, 'community'))
    return replyError(ctx, i, 'Community tools are disabled.');
  const [channel, message, user] = p.args;
  if (
    p.action !== 'save' ||
    !channel ||
    !message ||
    user !== i.user.id ||
    !/^\d{17,20}$/.test(channel) ||
    !/^\d{17,20}$/.test(message)
  )
    return replyError(ctx, i, 'Open Remind me again from the message’s Apps menu.');
  const delay = reminderDelay(i.fields.getTextInputValue('delay'));
  if (delay === null) return replyError(ctx, i, 'Choose a delay from 1m to 90d, such as 30m, 4h, or 3d.');
  await defer(i);
  const ch = await i.guild.channels.fetch(channel).catch(() => null);
  if (
    !ch?.isTextBased() ||
    !('messages' in ch) ||
    !(await canRead(ch, i.member)) ||
    !(await ch.messages.fetch(message).catch(() => null))
  )
    return replyError(ctx, i, 'You need access to the original message.');
  const at = Date.now() + delay;
  const id = ctx.db.tx(() => {
    const row = ctx.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM followup_reminders WHERE guild_id = ? AND user_id = ? AND status IN ('pending','sending')",
      [i.guildId, i.user.id],
    )!;
    if (row.n >= 25) return null;
    return ctx.db.run(
      'INSERT INTO followup_reminders (guild_id, user_id, channel_id, message_id, due_at, next_attempt) VALUES (?, ?, ?, ?, ?, ?)',
      [i.guildId, i.user.id, channel, message, at, at],
    ).lastInsertRowid;
  });
  if (id === null)
    return replyError(ctx, i, 'Cancel an existing reminder first. The limit is 25 active reminders.');
  return reply(
    i,
    ok(
      ctx,
      `Reminder #${id} scheduled`,
      `EPOCH will try to DM you <t:${Math.floor(at / 1000)}:R>. View delivery status with \`/reminders list\`.`,
    ),
  );
}

const reminders = slash('reminders', 'Manage your private Discord message reminders');
sub(reminders, 'list', 'List recent reminders and delivery status', (b) =>
  int(b, 'after', 'Start after this reminder number', false),
);
sub(reminders, 'cancel', 'Cancel a pending reminder', (b) => int(b, 'id', 'Reminder number'));

export const remindersCommand: Command = {
  data: reminders.toJSON(),
  async execute(ctx, i) {
    const gid = i.guildId;
    const uid = i.user.id;
    if (i.options.getSubcommand() === 'cancel') {
      const r = ctx.db.run(
        "DELETE FROM followup_reminders WHERE guild_id = ? AND user_id = ? AND id = ? AND status = 'pending'",
        [gid, uid, i.options.getInteger('id', true)],
      );
      return r.changes
        ? reply(i, ok(ctx, 'Reminder canceled'))
        : replyError(ctx, i, 'No pending reminder with that number.');
    }
    const rows = ctx.db.all<{ id: number; status: string; due_at: number }>(
      'SELECT id, status, due_at FROM followup_reminders WHERE guild_id = ? AND user_id = ? AND id > ? ORDER BY id LIMIT 15',
      [gid, uid, i.options.getInteger('after') ?? 0],
    );
    return reply(
      i,
      ok(
        ctx,
        'Your private reminders',
        rows.map((r) => `#${r.id} · ${r.status} · <t:${Math.floor(r.due_at / 1000)}:f>`).join('\n') ||
          'No reminders on this page.',
      ),
    );
  },
};

export function personalExport(db: Database, guild: string, user: string) {
  const byUser = [guild, user];
  return db.tx(() => ({
    format: 1,
    guild,
    user,
    exportedAt: new Date().toISOString(),
    forecasts: db.all(
      `SELECT q.id AS question, q.title, p.probability, p.created_at
      FROM forecast_predictions p JOIN forecast_questions q ON q.id = p.question_id
      WHERE q.guild_id = ? AND p.user_id = ? ORDER BY p.id`,
      byUser,
    ),
    forecastScores: db.all(
      `SELECT question_id, brier, final_p, updates FROM forecast_scores
      WHERE guild_id = ? AND user_id = ? ORDER BY question_id`,
      byUser,
    ),
    practice: db.all(
      'SELECT question_id, probability, submitted_at FROM forecast_practice WHERE guild_id = ? AND user_id = ?',
      byUser,
    ),
    savedResearch: db.all(
      `SELECT i.id, i.title, i.url, s.created_at FROM ein_saved s JOIN ein_items i ON i.id = s.item_id
      WHERE s.guild_id = ? AND i.guild_id = s.guild_id AND s.user_id = ? ORDER BY s.created_at`,
      byUser,
    ),
    follows: db.all(
      'SELECT kind, subject, followed_at FROM observatory_follows WHERE guild_id = ? AND user_id = ?',
      byUser,
    ),
    observatoryPreferences:
      db.get(
        'SELECT viewed_at, follow_digest, correction_digest FROM observatory_preferences WHERE guild_id = ? AND user_id = ?',
        byUser,
      ) ?? null,
    promotionSubscriptions: db.all(
      'SELECT * FROM promotion_subscriptions WHERE guild_id = ? AND user_id = ?',
      byUser,
    ),
    onboarding:
      db.get('SELECT interest FROM onboarding_choices WHERE guild_id = ? AND user_id = ?', byUser) ?? null,
    introductionProfile:
      db.get(
        'SELECT skills, learning, goal FROM introduction_profiles WHERE guild_id = ? AND user_id = ?',
        byUser,
      ) ?? null,
    catchup: db.all(
      'SELECT channel_id, through_at FROM channel_catchup WHERE guild_id = ? AND user_id = ?',
      byUser,
    ),
    reminders: db.all(
      'SELECT id, channel_id, message_id, due_at, status FROM followup_reminders WHERE guild_id = ? AND user_id = ?',
      byUser,
    ),
    radarWatchlist: db.all(
      'SELECT target FROM radar_watchlists WHERE guild_id = ? AND user_id = ? ORDER BY target',
      byUser,
    ),
    exploreProgress: db.all(
      'SELECT kind, entry_key, detail, updated_at FROM explore_progress WHERE guild_id = ? AND user_id = ? ORDER BY updated_at',
      byUser,
    ),
    caseSubmissions: db.all(
      'SELECT id, skill, headline, url, status, posted_at, created_at FROM explore_case_submissions WHERE guild_id = ? AND user_id = ? ORDER BY created_at',
      byUser,
    ),
    knowledgeEntries: db.all(
      'SELECT id, title, url, created_at FROM si_knowledge WHERE guild_id = ? AND added_by = ? ORDER BY created_at',
      byUser,
    ),
    annualForecasts: db.all(
      'SELECT year, prediction_id, revision, probability, created_at FROM annual_forecasts WHERE guild_id = ? AND user_id = ? ORDER BY id',
      byUser,
    ),
    exploreBadges: db.all(
      'SELECT badge, earned_at FROM explore_badges WHERE guild_id = ? AND user_id = ? ORDER BY earned_at',
      byUser,
    ),
    sharedInterestsOptIn:
      db.get('SELECT opted_in_at FROM shared_interest_optin WHERE guild_id = ? AND user_id = ?', byUser) ??
      null,
  }));
}

export function clearPreferences(db: Database, guild: string, user: string) {
  const byUser = [guild, user];
  return db.tx(() => {
    let total = 0;
    // Fixed table names only. Clearing preferences preserves submitted forecast records.
    for (const table of [
      'ein_saved',
      'radar_watchlists',
      'observatory_follows',
      'observatory_preferences',
      'promotion_subscriptions',
      'onboarding_choices',
      'introduction_profiles',
      'channel_catchup',
      'followup_reminders',
      'explore_progress',
      'explore_badges',
      'shared_interest_optin',
    ]) {
      total += db.run(`DELETE FROM ${table} WHERE guild_id = ? AND user_id = ?`, byUser).changes;
    }
    // Knowledge-base entries are shared research: keep them, but drop the member's name.
    total += db.run(
      'UPDATE si_knowledge SET added_by = NULL WHERE guild_id = ? AND added_by = ?',
      byUser,
    ).changes;
    return total;
  });
}

const data = slash('my-data', 'Export your server data or clear your personal preferences');
sub(data, 'export', 'Get a private JSON export of your forecasts and preferences');
sub(data, 'clear', 'Clear saves, follows, subscriptions, reminders, explore progress and preferences', (b) =>
  b.addBooleanOption((o) =>
    o.setName('confirm').setDescription('Confirm removal of your saved preferences').setRequired(true),
  ),
);

export const personalDataCommand: Command = {
  data: data.toJSON(),
  async execute(ctx, i) {
    if (i.options.getSubcommand() === 'clear') {
      if (!i.options.getBoolean('confirm', true))
        return replyError(ctx, i, 'Set confirm to True to clear your preferences.');
      await defer(i);
      try {
        const member = await i.guild.members.fetch({ user: i.user.id, force: true });
        await ctx.community.setSubscription(member, false);
      } catch {
        return replyError(
          ctx,
          i,
          'EPOCH could not remove your bump reminder role. Use the permissions doctor or contact staff, then retry.',
        );
      }
      const n = clearPreferences(ctx.db, i.guildId, i.user.id);
      return reply(
        i,
        ok(
          ctx,
          'Preferences cleared',
          `Removed ${n} records across saves, subscriptions, reminders, and preferences.`,
        ),
      );
    }
    await defer(i);
    const exported = JSON.stringify(personalExport(ctx.db, i.guildId, i.user.id), null, 2);
    const file = Buffer.from(exported);
    if (file.length > 8_000_000) {
      const { gzipSync } = await import('node:zlib');
      return i.editReply({ files: [{ attachment: gzipSync(file), name: 'epoch-personal-data.json.gz' }] });
    }
    return i.editReply({ files: [{ attachment: file, name: 'epoch-personal-data.json' }] });
  },
};
