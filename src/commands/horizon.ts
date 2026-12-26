import type { ChatInputCommandInteraction } from 'discord.js';
import type { AppContext } from '../context.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError, requireLevel } from './util.js';
import { choices, int, slash, str, sub } from '../features/commandOptions.js';
import { absTime, field, sanitizeInline, truncate } from '../services/embeds.js';
import {
  ASSESSMENT_STATUSES,
  FIELDS,
  ENTRY_LIMITS,
  HorizonStore,
  content,
  dates,
  editionYear,
  phase,
  type AssessmentStatus,
  type Entry,
  type EntryPayload,
} from '../horizon/model.js';
import { entryEmbed, lanes, scheduleText, syncEntry, visibleTo, votingMethod } from '../horizon/service.js';

const builder = slash(
  'horizon',
  'The annual Horizon Challenge: discover the scientific foundations of tomorrow',
);
sub(builder, 'status', 'Show the edition, deadlines, rules and participation instructions');
sub(builder, 'submit', 'Submit or revise your one research forecast', (b) => {
  str(b, 'technology', 'Specific emerging technology or discovery', ENTRY_LIMITS.title);
  choices(b, 'field', 'Scientific or engineering field', FIELDS);
  str(b, 'current', 'What has been demonstrated so far?', ENTRY_LIMITS.current);
  str(b, 'breakthrough', 'What makes this discovery overlooked or significant?', ENTRY_LIMITS.breakthrough);
  str(b, 'future', 'What could civilization look like thirty years from now?', ENTRY_LIMITS.future);
  str(
    b,
    'timeline',
    'Include milestones for +5, +10, +20 and +30 years, with year numbers',
    ENTRY_LIMITS.timeline,
  );
  str(b, 'impact', 'Civilizational impact', ENTRY_LIMITS.impact);
  str(b, 'limitations', 'Bottlenecks and limitations', ENTRY_LIMITS.limitations);
  int(b, 'confidence', 'Your probability estimate (0–100 percent)', true, 0, 100);
  str(b, 'sources', 'At least two distinct source URLs, with optional citations', ENTRY_LIMITS.sources);
  str(b, 'ai-disclosure', 'Disclose AI assistance or state none', ENTRY_LIMITS.aiDisclosure);
  str(
    b,
    'supporting',
    'Optional links to images, videos, research papers or diagrams',
    ENTRY_LIMITS.supporting,
    false,
  );
});
sub(builder, 'entries', 'Browse the current edition or a past edition, without any live scores', (b) => {
  int(b, 'year', 'Edition year (current if omitted)', false, 2027, 2200);
  int(b, 'page', 'Page', false, 1, 10000);
});
sub(builder, 'entry', 'Read a specific accepted submission', (b) => int(b, 'id', 'Entry ID', true));
sub(builder, 'vote', 'Privately rate an entry using all five rubric criteria (1–5)', (b) => {
  int(b, 'entry', 'Entry ID', true);
  int(b, 'impact', '30% — potential civilizational impact', true, 1, 5);
  int(b, 'plausibility', '25% — scientific/technical plausibility', true, 1, 5);
  int(b, 'originality', '20% — originality and obscurity', true, 1, 5);
  int(b, 'research', '15% — quality of research and evidence', true, 1, 5);
  int(b, 'explanation', '10% — explanation and forecasting', true, 1, 5);
});
for (const name of ['results', 'leaderboard'] as const)
  sub(builder, name, 'Read finalized aggregate results (no individual ballots)', (b) => {
    int(b, 'year', 'Edition year', false, 2027, 2200);
    int(b, 'page', 'Page', false, 1, 10000);
  });
sub(builder, 'archive', 'Access original historical forecasts, revisions and subsequent evaluations', (b) => {
  int(b, 'id', 'Entry ID (omit to browse)', false);
  int(b, 'year', 'Edition year (current if omitted)', false, 2027, 2200);
  int(b, 'revision', 'Revision number (default: final accepted version)', false);
  int(b, 'page', 'Page', false, 1, 10000);
});
sub(builder, 'pause', '[Admin] Pause submissions, voting, and scheduled delivery without changing deadlines');
sub(builder, 'resume', '[Admin] Resume the edition without changing deadlines');
sub(builder, 'exclude-entry', '[Admin] Exclude an entry for a documented rule violation', (b) => {
  int(b, 'entry', 'Entry ID', true);
  str(b, 'reason', 'Documented reason', 500);
});
sub(builder, 'exclude-voter', '[Admin] Exclude an identified voter for documented vote manipulation', (b) => {
  b.addUserOption((o) =>
    o.setName('voter').setDescription('Discord member to exclude from the current edition').setRequired(true),
  );
  str(b, 'reason', 'Documented reason (individual ratings are never disclosed)', 500);
});
sub(builder, 'assess', '[Admin] Append a dated evidence-based evaluation of a previous edition', (b) => {
  int(b, 'entry', 'Historical entry ID', true);
  choices(b, 'status', 'Prediction status', ASSESSMENT_STATUSES);
  str(b, 'evidence', 'Explain the assessment and include at least one evidence URL', 900);
});

function payload(i: ChatInputCommandInteraction<'cached'>): EntryPayload {
  const o = i.options;
  return {
    title: o.getString('technology', true),
    field: o.getString('field', true),
    current: o.getString('current', true),
    breakthrough: o.getString('breakthrough', true),
    future: o.getString('future', true),
    timeline: o.getString('timeline', true),
    impact: o.getString('impact', true),
    limitations: o.getString('limitations', true),
    confidence: o.getInteger('confidence', true),
    sources: o.getString('sources', true),
    aiDisclosure: o.getString('ai-disclosure', true),
    supporting: o.getString('supporting') ?? '',
  };
}
const PAGE = 10;
function listPage(guild: string, rows: Entry[], page: number) {
  return (
    rows
      .slice((page - 1) * PAGE, page * PAGE)
      .map((e) => {
        const p = content(e);
        const link = e.thread_id
          ? ` · [Discussion](https://discord.com/channels/${guild}/${e.thread_id})`
          : '';
        return `**#${e.id}** ${sanitizeInline(p.title)} · ${sanitizeInline(p.field)} · <@${e.author_id}>${link}`;
      })
      .join('\n\n') || 'No accepted submissions on this page.'
  );
}
const adminOps = new Set(['pause', 'resume', 'exclude-entry', 'exclude-voter', 'assess']);
export const horizonCommand: Command = {
  data: builder.toJSON(),
  async execute(ctx, i) {
    const op = i.options.getSubcommand();
    await defer(i);
    if (adminOps.has(op) && !(await requireLevel(ctx, i, 'admin'))) return;
    const store = new HorizonStore(ctx.db);
    const gid = i.guildId;
    const year = editionYear(Date.now());
    const o = i.options;
    try {
      const l = await lanes(i.guild);
      if (!l) return replyError(ctx, i, 'Horizon infrastructure has not been provisioned in this server.');
      const member = await i.guild.members.fetch({ user: i.user.id, force: true });
      if (member.user.bot) return replyError(ctx, i, 'Only non-bot members may participate.');
      // Honour the existing access boundaries rather than making a privileged slash-command bypass.
      if (
        !adminOps.has(op) &&
        !visibleTo(
          l,
          member,
          op === 'vote' ? 'vote' : ['archive', 'results', 'leaderboard'].includes(op) ? 'archive' : 'forum',
        )
      )
        return replyError(ctx, i, 'The Horizon Challenge is not yet visible to you.');
      const ed = store.getEdition(gid, year);
      if (op === 'status') {
        const e = ok(
          ctx,
          `Horizon Challenge ${year} → ${year + 30}`,
          `Originator: Palantír · Annual 30-year forecasting competition.\nPhase: **${phase(year, Date.now())}**${ed?.paused ? ' (paused by administrator)' : ''}.\n\n${scheduleText(year)}`,
        );
        field(
          e,
          'Participate',
          `/horizon submit · /horizon entries · /horizon vote · /horizon archive\nRules <#${l.post['challenge-rules'].id}> · Forum <#${l.forum.id}> · Discussion <#${l.post['horizon-discussion'].id}>`,
        );
        field(e, 'Scoring (published before submission period)', truncate(votingMethod(), 970));
        return reply(i, e);
      }
      if (op === 'submit') {
        const e = store.submit(gid, i.user.id, payload(i));
        audit(ctx, gid, i.user.id, 'horizon.submit', { entryId: e.id, year: e.year, revision: e.revision });
        let url: string | null = null;
        try {
          url = await syncEntry(ctx, store, l, e.id);
        } catch (err) {
          ctx.log.warn(
            { guildId: gid, entryId: e.id, error: (err as Error).message },
            'Horizon entry saved; forum mirror deferred',
          );
        }
        return reply(
          i,
          ok(
            ctx,
            `Entry #${e.id} accepted · revision ${e.revision}`,
            url
              ? `[Open your research entry](${url})\nYour full forecast and revision are saved. You can revise with /horizon submit until ${absTime(dates(year).submissionsClose)}.`
              : `Your research entry is durably saved. Forum publication is pending; EPOCH will retry without creating duplicate posts. You can revise until ${absTime(dates(year).submissionsClose)}.`,
          ),
        );
      }
      if (op === 'vote') {
        if (!member.joinedTimestamp) throw new Error('Could not verify server join date.');
        store.vote(
          gid,
          o.getInteger('entry', true),
          i.user.id,
          ['impact', 'plausibility', 'originality', 'research', 'explanation'].map((n) =>
            o.getInteger(n, true),
          ),
          member.joinedTimestamp,
          member.user.createdTimestamp,
        );
        // Deliberately no public or audit-log ballot content, score, voter or entry reference.
        return reply(
          i,
          ok(
            ctx,
            'Private rating recorded',
            'You may revise this rating with /horizon vote until voting closes. Individual ballots and live totals are never shown.',
          ),
        );
      }
      if (op === 'entries' || (op === 'archive' && !o.getInteger('id'))) {
        const selected = o.getInteger('year') ?? year,
          page = o.getInteger('page') ?? 1;
        if (op === 'archive' && !store.getEdition(gid, selected)?.finalized_at)
          return replyError(ctx, i, 'That edition has not yet been archived.');
        const rows = store.list(gid, selected).filter((e) => e.excluded_at === null);
        return reply(
          i,
          ok(
            ctx,
            `Horizon ${selected} · ${op === 'archive' ? 'Prediction archive' : 'Accepted entries'} · Page ${page}`,
            listPage(gid, rows, page) +
              `\n\nRead an entry by ID with /horizon ${op === 'archive' ? 'archive' : 'entry'}.`,
          ),
        );
      }
      if (op === 'entry' || op === 'archive') {
        const id = o.getInteger('id', true),
          e = store.get(gid, id);
        if (!e || e.excluded_at !== null) return replyError(ctx, i, 'Accepted entry not found.');
        if (op === 'entry') return reply(i, entryEmbed(e));
        if (!store.getEdition(gid, e.year)?.finalized_at)
          return replyError(ctx, i, 'Original revisions are available in the archive after finalization.');
        const rev = o.getInteger('revision') ?? e.revision,
          original = store.revision(id, rev);
        if (!original) return replyError(ctx, i, 'Revision not found.');
        const embed = entryEmbed(e, JSON.parse(original.payload) as EntryPayload, rev);
        const review = store.assessments(id)[0];
        const metadata = ok(
          ctx,
          `Archive record · #${id}`,
          `Original submission ${absTime(e.created_at)} · selected revision ${rev} of ${e.revision}, saved ${absTime(original.created_at)}.\nUse /horizon archive id:${id} revision:1 to view the original text.\n\n${review ? `Latest evaluation (${review.assessed_year}): **${review.status}**\n${sanitizeInline(review.evidence)}` : '⚪ Insufficient Evidence · No subsequent assessment recorded.'}`,
        );
        // Avoid Discord's combined 6000-character embed limit by delivering the metadata as a separate ephemeral followup.
        await reply(i, embed);
        await i.followUp({ embeds: [metadata], flags: 64, allowedMentions: { parse: [] } });
        return;
      }
      if (op === 'results' || op === 'leaderboard') {
        const selected = o.getInteger('year') ?? year,
          page = o.getInteger('page') ?? 1;
        const result = store.results(gid, selected);
        if (!result)
          return replyError(ctx, i, 'No finalized results yet. Live vote counts and scores are private.');
        const body =
          result.ranked
            .slice((page - 1) * PAGE, page * PAGE)
            .map(
              (r) =>
                `${r.rank ?? 'Unranked'} · #${r.entryId} · **${sanitizeInline(r.title)}** · <@${r.authorId}> · ${r.rank ? `${r.score.toFixed(2)}/5, ${r.ratings} eligible ratings` : 'insufficient eligible ratings'}`,
            )
            .join('\n\n') || 'No qualifying records on this page.';
        return reply(
          i,
          ok(
            ctx,
            `Horizon ${selected} · Final results · Page ${page}`,
            body + `\n\nPooled prior: ${result.priorMean.toFixed(2)}/5. Individual ballots remain private.`,
          ),
        );
      }
      if (op === 'pause' || op === 'resume') {
        store.setPaused(gid, year, op === 'pause');
        audit(ctx, gid, i.user.id, 'horizon.' + op, { year });
        return reply(
          i,
          ok(
            ctx,
            `Horizon ${year} ${op === 'pause' ? 'paused' : 'resumed'}`,
            'Deadlines are unchanged. Existing submissions and votes are preserved.',
          ),
        );
      }
      if (op === 'exclude-entry' || op === 'exclude-voter') {
        const reason = o.getString('reason', true).trim();
        if (reason.length < 10) throw new Error('Provide a meaningful documented reason.');
        if (op === 'exclude-entry') {
          const id = o.getInteger('entry', true);
          store.excludeEntry(gid, id, reason);
          audit(ctx, gid, i.user.id, 'horizon.exclude-entry', { entryId: id, reason });
        } else {
          const voter = o.getUser('voter', true).id;
          store.excludeVoter(gid, year, voter, reason);
          audit(ctx, gid, i.user.id, 'horizon.exclude-voter', { year, voter, reason });
        }
        return reply(
          i,
          ok(
            ctx,
            'Eligibility exclusion recorded',
            'The affected records are retained for audit and excluded from results. No individual ballot content was disclosed.',
          ),
        );
      }
      if (op === 'assess') {
        const id = o.getInteger('entry', true),
          status = o.getString('status', true) as AssessmentStatus;
        store.assessment(gid, id, i.user.id, status, o.getString('evidence', true));
        audit(ctx, gid, i.user.id, 'horizon.assess', { entryId: id, status, year });
        return reply(
          i,
          ok(
            ctx,
            'Historical assessment appended',
            'The original prediction and prior evaluations remain unchanged.',
          ),
        );
      }
      return replyError(ctx, i, 'Unknown Horizon subcommand.');
    } catch (err) {
      return replyError(ctx, i, truncate(sanitizeInline((err as Error).message), 500));
    }
  },
};
