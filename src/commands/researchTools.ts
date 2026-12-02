import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError } from './util.js';
import { channel, int, slash, str, sub } from '../features/commandOptions.js';
import { channelIssues, featureEnabled } from '../features/permissions.js';
import { checkResearchLink, coverageGaps, DAY, publicUrl, quietTrackers } from '../features/researchTools.js';
import { observatorySnapshot } from '../features/snapshots.js';
import { practiceQuestion, submitPractice } from '../features/forecastTools.js';
import { field, sanitizeInline, truncate } from '../services/embeds.js';

const research = slash('research-tools', 'Curate source monitoring, archive links and coverage');
sub(research, 'watch', 'Watch changes to a public HTTPS page', (b) => {
  str(b, 'url', 'Page, schedule, or release log', 512);
  channel(b, 'channel', 'Where the before and after alert should be posted');
  str(b, 'passage', 'Optional exact starting phrase for the passage to watch', 150, false);
});
sub(research, 'watches', 'List source watches and their last known status');
sub(research, 'unwatch', 'Remove a source watch', (b) => int(b, 'id', 'Watch number'));
sub(research, 'coverage', 'Find quiet topics, single sources, and missing primary evidence', (b) => {
  int(b, 'days', 'Lookback in days (default 30)', false, 7, 365);
  str(b, 'after', 'Start after this topic slug', 100, false);
  str(b, 'after-tracker', 'Start after this tracker slug', 100, false);
});
sub(research, 'links', 'List flagged saved research links and suggested replacements', (b) =>
  int(b, 'after', 'Start after this item number', false),
);
sub(research, 'check-link', 'Check the link for an individual archive item', (b) =>
  int(b, 'item', 'Archive item number'),
);
sub(research, 'repair-link', 'Apply a verified replacement and preserve the original link', (b) =>
  int(b, 'item', 'Archive item number'),
);
sub(research, 'snapshot', 'Export a portable HTML page for selected Observatory records', (b) => {
  str(b, 'trackers', 'Tracker slugs separated by commas', 450, false);
  str(b, 'forecasts', 'Resolved forecast numbers separated by commas', 150, false);
});

export const researchToolsCommand: Command = {
  data: research.toJSON(),
  async execute(ctx, i) {
    const { db } = ctx;
    const gid = i.guildId;
    const opts = i.options;
    const now = Date.now();
    const op = opts.getSubcommand();
    switch (op) {
      case 'watch': {
        let url: string;
        try {
          url = publicUrl(opts.getString('url', true));
        } catch {
          return replyError(ctx, i, 'Enter a public HTTPS address.');
        }
        const target = opts.getChannel('channel', true);
        const issues = channelIssues(target, 'post');
        if (issues.length) return replyError(ctx, i, issues.join('\n'));
        const count = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM source_watches WHERE guild_id = ?', [
          gid,
        ])!.n;
        if (count >= 30) return replyError(ctx, i, 'The server already has 30 source watches.');
        const r = db.run(
          'INSERT OR IGNORE INTO source_watches (guild_id, channel_id, url, anchor) VALUES (?, ?, ?, ?)',
          [gid, target.id, url, opts.getString('passage')?.trim() ?? ''],
        );
        if (!r.changes) return replyError(ctx, i, 'That channel already watches this passage.');
        return reply(
          i,
          ok(
            ctx,
            `Source watch #${r.lastInsertRowid}`,
            'EPOCH will record a baseline on the first successful check.',
          ),
        );
      }
      case 'watches': {
        const rows = db.all<{
          id: number;
          channel_id: string;
          url: string;
          anchor: string;
          last_error: string | null;
          observed_at: number | null;
        }>('SELECT * FROM source_watches WHERE guild_id = ? ORDER BY id', [gid]);
        return reply(
          i,
          ok(
            ctx,
            'Source watches',
            truncate(
              rows
                .map(
                  (r) =>
                    `#${r.id} · <#${r.channel_id}> · ${sanitizeInline(truncate(r.url, 100))} · ${
                      r.last_error
                        ? sanitizeInline(r.last_error)
                        : r.observed_at === null
                          ? 'awaiting baseline'
                          : `checked <t:${Math.floor(r.observed_at / 1000)}:R>`
                    }`,
                )
                .join('\n') || 'No source watches.',
              3800,
            ),
          ),
        );
      }
      case 'unwatch': {
        const r = db.run('DELETE FROM source_watches WHERE guild_id = ? AND id = ?', [
          gid,
          opts.getInteger('id', true),
        ]);
        return r.changes
          ? reply(i, ok(ctx, 'Source watch removed'))
          : replyError(ctx, i, 'Source watch not found.');
      }
      case 'coverage': {
        const days = opts.getInteger('days') ?? 30;
        const rows = coverageGaps(db, gid, now - days * DAY, opts.getString('after')?.trim() ?? '');
        const lines = rows.map((r) => {
          const gaps = [];
          if (r.total === 0) gaps.push('no recent archive items');
          if (r.total > 0 && r.sources <= 1) gaps.push(`${r.sources} distinct source(s)`);
          if (r.without_primary > 0) gaps.push(`${r.without_primary}/${r.total} lack primary evidence`);
          return `**${sanitizeInline(r.name)}** (${sanitizeInline(r.slug)}) · ${gaps.join(', ')}`;
        });
        if (rows.length === 12) lines.push(`\nContinue with after = ${sanitizeInline(rows.at(-1)!.slug)}.`);
        const e = ok(
          ctx,
          `Coverage gaps over ${days} days`,
          lines.join('\n') || 'No topic gaps on this page.',
        );
        const trackers = quietTrackers(
          db,
          gid,
          now - days * DAY,
          opts.getString('after-tracker')?.trim() ?? '',
        );
        const quiet = trackers.map(
          (r) =>
            `• ${sanitizeInline(r.name)} (${sanitizeInline(r.slug)}) · ${
              r.last_update ? `last update <t:${Math.floor(r.last_update / 1000)}:R>` : 'no recorded update'
            }`,
        );
        if (trackers.length === 8)
          quiet.push(`Continue with after-tracker = ${sanitizeInline(trackers.at(-1)!.slug)}.`);
        field(e, 'Quiet Observatory trackers', quiet.join('\n') || 'No quiet trackers on this page.');
        return reply(i, e);
      }
      case 'snapshot': {
        const ids = (value: string | null) =>
          (value ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        const trackers = [...new Set(ids(opts.getString('trackers')))];
        const questions = [...new Set(ids(opts.getString('forecasts')))];
        if (!trackers.length && !questions.length)
          return replyError(ctx, i, 'Choose at least one tracker or forecast.');
        if (trackers.length + questions.length > 15 || questions.some((s) => !/^\d{1,12}$/.test(s)))
          return replyError(ctx, i, 'Choose at most 15 records and enter valid forecast numbers.');
        if (questions.length && !featureEnabled(db, gid, 'forecasts'))
          return replyError(ctx, i, 'Forecasts are disabled.');
        let html: string;
        try {
          html = observatorySnapshot(db, gid, trackers, questions.map(Number), now);
        } catch (err) {
          return replyError(ctx, i, (err as Error).message);
        }
        await defer(i);
        return i.editReply({
          content:
            'Open the HTML file to review the snapshot. Share the file or host it as a static page when ready.',
          files: [{ attachment: Buffer.from(html), name: 'epoch-observatory.html' }],
          allowedMentions: { parse: [] },
        });
      }
      case 'check-link': {
        const item = ctx.research.item(gid, opts.getInteger('item', true));
        if (!item || item.guild_id !== gid || !['archived', 'published'].includes(item.status))
          return replyError(ctx, i, 'Choose a published or archived item in this server.');
        await defer(i);
        await checkResearchLink(db, item, now);
        const result = db.get<{ state: string; replacement_url: string | null }>(
          'SELECT state, replacement_url FROM research_link_checks WHERE guild_id = ? AND item_id = ? AND original_url = ?',
          [gid, item.id, item.url],
        )!;
        return reply(
          i,
          ok(
            ctx,
            `Research link #${item.id}`,
            `${result.state}${result.replacement_url ? ` · <${result.replacement_url}>` : ''}`,
          ),
        );
      }
      case 'links': {
        const rows = db.all<{
          item_id: number;
          original_url: string;
          replacement_url: string | null;
          state: string;
        }>(
          `SELECT c.* FROM research_link_checks c JOIN ein_items i ON i.id = c.item_id AND c.original_url = i.url
           WHERE c.guild_id = ? AND c.item_id > ? AND c.state IN ('broken','unavailable')
           ORDER BY c.item_id LIMIT 10`,
          [gid, opts.getInteger('after') ?? 0],
        );
        return reply(
          i,
          ok(
            ctx,
            'Flagged research links',
            truncate(
              rows
                .map(
                  (r) =>
                    `#${r.item_id} · ${r.state} · ${sanitizeInline(truncate(r.original_url, 120))}${r.replacement_url ? ` → <${r.replacement_url}>` : ''}`,
                )
                .join('\n') || 'No flagged links.',
              3850,
            ),
          ),
        );
      }
      case 'repair-link': {
        const id = opts.getInteger('item', true);
        const repaired = db.tx(() => {
          const found = db.get<{ original_url: string; replacement_url: string }>(
            `SELECT c.original_url, c.replacement_url FROM research_link_checks c
             JOIN ein_items i ON i.id = c.item_id AND i.guild_id = c.guild_id AND i.url = c.original_url
             WHERE c.guild_id = ? AND c.item_id = ? AND c.state = 'broken' AND c.replacement_url IS NOT NULL
               AND i.status IN ('published','archived')`,
            [gid, id],
          );
          if (!found) return false;
          db.run('UPDATE ein_items SET url = ?, updated_at = ? WHERE guild_id = ? AND id = ?', [
            found.replacement_url,
            now,
            gid,
            id,
          ]);
          db.run(
            "UPDATE research_link_checks SET state = 'repaired' WHERE guild_id = ? AND item_id = ? AND original_url = ?",
            [gid, id, found.original_url],
          );
          audit(ctx, gid, i.user.id, 'research.link.repair', {
            id,
            before: found.original_url,
            after: found.replacement_url,
          });
          return true;
        });
        return repaired
          ? reply(i, ok(ctx, 'Archive link repaired'))
          : replyError(ctx, i, 'No verified replacement is available.');
      }
    }
    return replyError(ctx, i, 'Unknown action.');
  },
};

const practice = slash('forecast-practice', 'Practice on resolved questions with the result hidden');
sub(practice, 'next', 'Get a private practice question', (b) =>
  int(b, 'question', 'Optional question number', false),
);
sub(practice, 'answer', 'Submit your probability and reveal the result', (b) => {
  int(b, 'question', 'Practice question number');
  int(b, 'percent', 'Your probability of YES, as a percentage', true, 1, 99);
});
sub(practice, 'scores', 'See your private practice scores');

export const forecastPracticeCommand: Command = {
  data: practice.toJSON(),
  async execute(ctx, i) {
    const { db } = ctx;
    const gid = i.guildId;
    const uid = i.user.id;
    switch (i.options.getSubcommand()) {
      case 'next': {
        const q = practiceQuestion(db, gid, uid, i.options.getInteger('question') ?? undefined);
        return q
          ? reply(
              i,
              ok(
                ctx,
                `Practice question #${q.id}`,
                `**${sanitizeInline(q.title)}**
          \n${sanitizeInline(q.criteria)}\nOriginal close <t:${Math.floor(q.close_at / 1000)}:f>. Submit with \`/forecast-practice answer\`.`,
              ),
            )
          : replyError(ctx, i, 'No eligible archived question was found.');
      }
      case 'answer': {
        const id = i.options.getInteger('question', true);
        const p = i.options.getInteger('percent', true) / 100;
        const result = submitPractice(db, gid, uid, id, p);
        if (!result) return replyError(ctx, i, 'This question is unavailable or you already answered it.');
        return reply(
          i,
          ok(
            ctx,
            `Practice question #${id} resolved ${result.outcome ? 'YES' : 'NO'}`,
            `Your probability: ${Math.round(p * 100)}% YES · Brier score **${((p - result.outcome) ** 2).toFixed(3)}**\n` +
              (result.resolution_source
                ? `Deciding source: ${sanitizeInline(result.resolution_source)}\n`
                : '') +
              sanitizeInline(result.resolution_note ?? ''),
          ),
        );
      }
      case 'scores': {
        const row = db.get<{ n: number; score: number | null }>(
          `SELECT COUNT(*) AS n,
          AVG((p.probability-q.outcome)*(p.probability-q.outcome)) AS score FROM forecast_practice p
          JOIN forecast_questions q ON q.id = p.question_id
          WHERE p.guild_id = ? AND p.user_id = ? AND q.status = 'resolved'`,
          [gid, uid],
        )!;
        return reply(
          i,
          ok(
            ctx,
            'Practice scores',
            row.n
              ? `${row.n} answered · average Brier score **${row.score!.toFixed(3)}**.`
              : 'No practice answers yet.',
          ),
        );
      }
    }
    return replyError(ctx, i, 'Unknown action.');
  },
};
