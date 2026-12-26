import { MessageFlags } from 'discord.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError, requireLevel } from './util.js';
import { choices, int, slash, str, sub } from '../features/commandOptions.js';
import { field, sanitizeInline } from '../services/embeds.js';
import {
  ASSESSMENT_STATUSES,
  HorizonError,
  HorizonStore,
  calendarYear,
  content,
  dates,
  editionYear,
  phase,
  type AssessmentStatus,
  type Entry,
  type EntryPayload,
} from '../horizon/model.js';
import {
  STATUS_EMOJI,
  assessmentEmbed,
  entryEmbed,
  resultEmbed,
  scheduleText,
  when,
} from '../horizon/messages.js';
import { lanes, visibleTo } from '../horizon/service.js';
import { openSubmission } from '../horizon/submission.js';

const CRITERIA = [
  ['impact', '30%: potential civilizational impact'],
  ['plausibility', '25%: scientific and technical plausibility'],
  ['originality', '20%: originality and obscurity'],
  ['research', '15%: research quality and evidence'],
  ['explanation', '10%: explanation and forecasting'],
] as const;
const ADMIN = ['pause', 'resume', 'exclude-entry', 'exclude-voter', 'assess'];
const PAGE = 10;

const builder = slash('horizon', 'The Horizon Challenge: forecast the world thirty years from now');
const year = (b: Parameters<typeof int>[0]) => int(b, 'year', 'Edition (default: latest)', false, 2027, 2200);
const page = (b: Parameters<typeof int>[0]) => int(b, 'page', 'Page', false, 1, 10_000);
sub(builder, 'status', 'Current phase, deadlines and how to take part');
sub(builder, 'submit', 'Write, continue or revise your entry in a guided private form');
sub(builder, 'entries', 'Browse accepted entries', (b) => {
  year(b);
  page(b);
});
sub(builder, 'entry', 'Read one accepted entry', (b) => int(b, 'id', 'Entry number'));
sub(builder, 'vote', 'Privately rate an entry from 1 to 5 on each criterion', (b) => {
  int(b, 'entry', 'Entry number');
  for (const [name, text] of CRITERIA) int(b, name, text, true, 1, 5);
});
sub(builder, 'results', 'Winners and archive recognitions', (b) => year(b));
sub(builder, 'leaderboard', 'Full final ranking of an edition', (b) => {
  year(b);
  page(b);
});
sub(builder, 'archive', 'Original forecasts, revisions and later assessments', (b) => {
  int(b, 'id', 'Entry number (omit to browse)', false);
  int(b, 'revision', 'Revision (default: the final one)', false);
  year(b);
  page(b);
});
sub(builder, 'pause', '[Admin] Pause submissions, voting and announcements');
sub(builder, 'resume', '[Admin] Resume the challenge; deadlines do not move');
sub(builder, 'exclude-entry', '[Admin] Exclude an entry for a documented rule violation', (b) => {
  int(b, 'entry', 'Entry number');
  str(b, 'reason', 'Reason for the audit log', 500);
  b.addBooleanOption((o) => o.setName('undo').setDescription('Reinstate the entry instead'));
});
sub(builder, 'exclude-voter', '[Admin] Exclude a voter for documented vote manipulation', (b) => {
  b.addUserOption((o) => o.setName('voter').setDescription('Member to exclude').setRequired(true));
  str(b, 'reason', 'Reason for the audit log', 500);
  b.addBooleanOption((o) => o.setName('undo').setDescription('Reinstate the voter instead'));
});
sub(builder, 'assess', '[Admin] Record how an earlier forecast is holding up', (b) => {
  int(b, 'entry', 'Entry number');
  choices(b, 'status', 'Assessment', ASSESSMENT_STATUSES);
  str(b, 'evidence', 'Explanation with at least one evidence link', 900);
});

function listPage(guild: string, rows: Entry[], n: number) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const lines = rows.slice((n - 1) * PAGE, n * PAGE).map((e) => {
    const p = content(e);
    const title = sanitizeInline(p.title);
    const link = e.thread_id ? ` · [thread](https://discord.com/channels/${guild}/${e.thread_id})` : '';
    return `**#${e.id}** ${title}\n${sanitizeInline(p.field)} · <@${e.author_id}>${link}`;
  });
  return `${lines.join('\n\n') || 'Nothing on this page.'}\n\nPage ${n} of ${pages}`;
}

export const horizonCommand: Command = {
  data: builder.toJSON(),
  async execute(ctx, i) {
    const op = i.options.getSubcommand();
    if (op === 'submit') return openSubmission(ctx, i);
    await defer(i);
    const admin = ADMIN.includes(op);
    if (admin && !(await requireLevel(ctx, i, 'admin'))) return;
    const now = Date.now();
    const store = new HorizonStore(ctx.db);
    const gid = i.guildId;
    const o = i.options;
    const current = editionYear(now);
    const p = phase(current, now);
    try {
      const l = lanes(i.guild);
      // The command must not reveal more than the channels do.
      if (!l || (!admin && !visibleTo(l, i.member)))
        throw new HorizonError('The Horizon Challenge is not available to you here.');
      // Between editions, "latest" means the one people can actually look at.
      const latest = p === 'preparing' && current > 2027 ? current - 1 : current;
      const chosen = o.getInteger('year') ?? latest;
      const n = o.getInteger('page') ?? 1;

      switch (op) {
        case 'status': {
          const d = dates(current);
          const next = {
            preparing: `The ${current} edition begins ${when(d.launch)}.`,
            teaser: `Submissions open ${when(d.launch)}.`,
            submissions: `Submissions are open until ${when(d.submissionsClose)}. Enter with \`/horizon submit\`.`,
            review: `Submissions are closed. Voting opens ${when(d.votingOpen)}.`,
            voting: `Voting is open until ${when(d.votingClose)}. Rate entries with \`/horizon vote\`.`,
            tally: `Voting is closed. Winners will be announced ${when(d.winners)}.`,
            finished: 'This edition is complete. See `/horizon results` and `/horizon archive`.',
          }[p];
          const paused = store.getEdition(gid, current)?.paused;
          const e = ok(
            ctx,
            `The Horizon Challenge ${current}: The World of ${current + 30}`,
            `${paused ? '⏸️ **Paused by an administrator.** Deadlines have not moved.\n\n' : ''}${next}\n\nConceived by **Palantír**.`,
          );
          field(e, 'Schedule', scheduleText(current));
          field(
            e,
            'Channels',
            `Rules and scoring: <#${l.ids['challenge-rules']}>\nEntries: <#${l.ids['research-submissions']}>\nDiscussion: <#${l.ids['horizon-discussion']}>`,
          );
          return await reply(i, e);
        }
        case 'vote': {
          if (!visibleTo(l, i.member, 'community-voting'))
            throw new HorizonError('Voting is not available to you.');
          const member = await i.guild.members.fetch({ user: i.user.id, force: true });
          if (!member.joinedTimestamp || member.user.bot)
            throw new HorizonError('EPOCH could not confirm when you joined this server.');
          store.vote(
            gid,
            o.getInteger('entry', true),
            i.user.id,
            CRITERIA.map(([name]) => o.getInteger(name, true)),
            member.joinedTimestamp,
            member.user.createdTimestamp,
          );
          // Deliberately not audited or logged: ballots are private.
          return await reply(
            i,
            ok(
              ctx,
              `Your rating for #${o.getInteger('entry', true)} is saved`,
              `Only you can see this. Use \`/horizon vote\` again to change it before ${when(dates(current).votingClose)}.`,
            ),
          );
        }
        case 'entries':
        case 'archive':
        case 'entry': {
          const id = o.getInteger('id');
          if (id === null) {
            if (op === 'archive' && !store.getEdition(gid, chosen)?.finalized_at)
              throw new HorizonError(`The ${chosen} edition is not in the archive yet.`);
            const rows = store.list(gid, chosen).filter((e) => e.excluded_at === null);
            const title = `Horizon ${chosen} · ${op === 'archive' ? 'Archive' : 'Entries'} (${rows.length})`;
            return await reply(i, ok(ctx, title, listPage(gid, rows, n)));
          }
          const e = store.get(gid, id);
          if (!e || e.excluded_at !== null) throw new HorizonError('Entry not found.');
          if (op === 'entry') return await reply(i, entryEmbed(e));
          if (!store.getEdition(gid, e.year)?.finalized_at)
            throw new HorizonError('Revisions become public in the archive when the edition is final.');
          const rev = o.getInteger('revision') ?? e.revision;
          const saved = store.revision(id, rev);
          if (!saved) throw new HorizonError(`Entry #${id} has ${e.revision} revision(s).`);
          const history = store
            .assessments(id)
            .slice(0, 3)
            .map(
              (a) =>
                `${STATUS_EMOJI[a.status]} **${a.assessed_year}: ${a.status}**\n${sanitizeInline(a.evidence)}`,
            );
          await reply(i, entryEmbed(e, JSON.parse(saved.payload) as EntryPayload, rev));
          // A second message: an entry can fill Discord's per-message embed limit on its own.
          return await i.followUp({
            embeds: [
              ok(
                ctx,
                `Record of #${id}`,
                `Revision ${rev} of ${e.revision}, saved <t:${Math.floor(saved.created_at / 1000)}:f>.${e.revision > 1 ? ` The original is \`/horizon archive id:${id} revision:1\`.` : ''}\n\n${history.join('\n\n') || '⚪ Not assessed yet.'}`,
              ),
            ],
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] },
          });
        }
        case 'results':
        case 'leaderboard': {
          const result = store.results(gid, chosen);
          if (!result)
            throw new HorizonError(
              `The ${chosen} results are not out yet. Counts and scores stay hidden until then.`,
            );
          if (op === 'results') return await reply(i, resultEmbed(result));
          const lines = result.ranked
            .slice((n - 1) * PAGE, n * PAGE)
            .map(
              (r) =>
                `${r.rank ? `**${r.rank}.**` : '–'} #${r.entryId} ${sanitizeInline(r.title)} · <@${r.authorId}>\n${r.rank ? `${r.score.toFixed(2)} out of 5 · ${r.ratings} ratings` : 'Not enough eligible ratings to rank'}`,
            );
          return await reply(
            i,
            ok(
              ctx,
              `Horizon ${chosen} · Final ranking`,
              `${lines.join('\n\n') || 'Nothing on this page.'}\n\nPage ${n} of ${Math.max(1, Math.ceil(result.ranked.length / PAGE))}`,
            ),
          );
        }
        case 'pause':
        case 'resume': {
          store.setPaused(gid, current, op === 'pause');
          audit(ctx, gid, i.user.id, `horizon.${op}`, { year: current });
          return await reply(
            i,
            ok(
              ctx,
              `Horizon ${current} ${op === 'pause' ? 'paused' : 'resumed'}`,
              op === 'pause'
                ? 'Submissions, voting and announcements are stopped. Everything is kept, and deadlines do not move.'
                : 'Anything overdue for the current phase is published within a few minutes, without a late @everyone.',
            ),
          );
        }
        case 'exclude-entry':
        case 'exclude-voter': {
          const reason = o.getString('reason', true).trim();
          const undo = o.getBoolean('undo') ?? false;
          if (reason.length < 10) throw new HorizonError('Give a reason of at least ten characters.');
          let note = '';
          if (op === 'exclude-entry') {
            const e = store.excludeEntry(gid, o.getInteger('entry', true), reason, undo);
            audit(ctx, gid, i.user.id, `horizon.${op}`, { entryId: e.id, reason, undo });
            if (e.thread_id) {
              const thread = await i.guild.channels.fetch(e.thread_id).catch(() => null);
              const locked =
                thread?.isThread() &&
                (await thread.setLocked(!undo, 'Horizon eligibility decision').catch(() => null));
              note = locked
                ? ` Its thread is ${undo ? 'unlocked' : 'locked'}.`
                : ` EPOCH could not ${undo ? 'unlock' : 'lock'} its thread; please do that by hand.`;
            }
          } else {
            const voter = o.getUser('voter', true).id;
            store.excludeVoter(gid, current, voter, reason, undo);
            audit(ctx, gid, i.user.id, `horizon.${op}`, { year: current, voter, reason, undo });
          }
          return await reply(
            i,
            ok(
              ctx,
              undo ? 'Reinstated' : 'Excluded',
              `Recorded in the audit log.${note} You can change this until the results are final.`,
            ),
          );
        }
        case 'assess': {
          const status = o.getString('status', true) as AssessmentStatus;
          const evidence = o.getString('evidence', true);
          const e = store.assessment(gid, o.getInteger('entry', true), i.user.id, status, evidence);
          audit(ctx, gid, i.user.id, 'horizon.assess', { entryId: e.id, status });
          const posted = await l.post['prediction-archive']
            .send({
              embeds: [assessmentEmbed(e, { assessed_year: calendarYear(now), status, evidence })],
              allowedMentions: { parse: [] },
            })
            .catch((err: unknown) => {
              ctx.log.warn({ guildId: gid, err: (err as Error).message }, 'Horizon assessment post failed');
              return null;
            });
          return await reply(
            i,
            ok(
              ctx,
              'Assessment recorded',
              `The original forecast is unchanged.${posted ? '' : ' EPOCH could not post it in the archive channel, but it is stored.'}`,
            ),
          );
        }
        default:
          throw new HorizonError('Unknown subcommand.');
      }
    } catch (err) {
      if (err instanceof HorizonError) return replyError(ctx, i, err.message);
      throw err;
    }
  },
};
