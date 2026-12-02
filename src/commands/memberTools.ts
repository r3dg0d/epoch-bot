import { GuildScheduledEventStatus } from 'discord.js';
import type { Command } from './types.js';
import { defer, ok, reply, replyError } from './util.js';
import { choices, int, slash, str, sub } from '../features/commandOptions.js';
import { canRead, jump } from '../features/communityTools.js';
import { channelIssues } from '../features/permissions.js';
import { publicUrl, DAY } from '../features/researchTools.js';
import { atLeast } from '../security/authz.js';
import { field, sanitizeInline, truncate } from '../services/embeds.js';
import { significantTokens } from '../research/events.js';

const recap = slash('event-recap', 'Publish or find a completed Discord event recap');
sub(recap, 'template', 'Show the event recap template');
sub(recap, 'find', 'Find a recap by Discord event ID', (b) =>
  str(b, 'event', 'Discord event ID or event link', 160),
);
sub(recap, 'post', 'Post a recap from the event discussion thread', (b) => {
  str(b, 'event', 'Discord event ID or event link', 160);
  str(b, 'notes', 'What happened and what was decided', 900);
  str(b, 'resources', 'Resources or links for participants', 750);
  str(b, 'next', 'Next steps, owners and dates', 600);
});

export const eventRecapCommand: Command = {
  data: recap.toJSON(),
  async execute(ctx, i, who) {
    const opts = i.options;
    const op = opts.getSubcommand();
    const { db } = ctx;
    const gid = i.guildId;
    if (op === 'template')
      return reply(
        i,
        ok(
          ctx,
          'Event recap template',
          '**Notes**\nWhat happened? What was decided?\n\n**Resources**\nWhich links should attendees keep?\n\n**Next steps**\nWho will do what, and by when?\n\nRun `/event-recap post` in the discussion thread.',
        ),
      );
    const raw = opts.getString('event', true).trim();
    const id = /^\d{17,20}$/.test(raw)
      ? raw
      : new RegExp(`^https://discord\\.com/events/${gid}/(\\d{17,20})/?$`).exec(raw)?.[1];
    if (!id) return replyError(ctx, i, 'Enter a Discord event ID or a link to an event in this server.');
    await defer(i);
    const existing = db.get<{ thread_id: string; message_id: string }>(
      'SELECT * FROM community_event_recaps WHERE guild_id = ? AND event_id = ?',
      [gid, id],
    );
    if (op === 'find') {
      const thread = existing && (await i.guild.channels.fetch(existing.thread_id).catch(() => null));
      return existing && thread?.isThread() && (await canRead(thread, i.member))
        ? reply(
            i,
            ok(
              ctx,
              'Event recap',
              `[Open the recap in the event discussion](${jump(gid, existing.thread_id, existing.message_id)}).`,
            ),
          )
        : replyError(ctx, i, 'No recap is accessible for this event.');
    }
    const thread = i.channel;
    if (!thread?.isThread()) return replyError(ctx, i, 'Run this command in the event’s discussion thread.');
    const issues = channelIssues(thread, 'post');
    if (issues.length) return replyError(ctx, i, issues.join('\n'));
    const guildEvent = await i.guild.scheduledEvents.fetch(id).catch(() => null);
    const host = db.get<{ host_id: string; completed_at: number | null; title: string }>(
      'SELECT host_id, completed_at, title FROM community_event_hosts WHERE guild_id = ? AND event_id = ?',
      [gid, id],
    );
    if (
      !atLeast(who.level, 'moderator') &&
      guildEvent?.creatorId !== i.user.id &&
      host?.host_id !== i.user.id
    )
      return replyError(ctx, i, 'Only the event host or a moderator can post the recap.');
    if (guildEvent?.status !== GuildScheduledEventStatus.Completed && !host?.completed_at)
      return replyError(ctx, i, 'The Discord event must be marked completed.');
    return ctx.mutex.run(`recap:${gid}:${id}`, async () => {
      if (db.get('SELECT 1 FROM community_event_recaps WHERE guild_id = ? AND event_id = ?', [gid, id]))
        return replyError(ctx, i, 'A recap already exists. Find it with `/event-recap find`.');
      const e = ok(
        ctx,
        `Event recap · ${sanitizeInline(guildEvent?.name ?? host!.title)}`,
        `[Discord event](https://discord.com/events/${gid}/${id})`,
      );
      field(e, 'Notes', sanitizeInline(opts.getString('notes', true)));
      field(e, 'Resources', sanitizeInline(opts.getString('resources', true)));
      field(e, 'Next steps', sanitizeInline(opts.getString('next', true)));
      const m = await thread.send({
        embeds: [e],
        allowedMentions: { parse: [] },
        nonce: id,
        enforceNonce: true,
      });
      db.run('INSERT INTO community_event_recaps VALUES (?, ?, ?, ?)', [gid, id, thread.id, m.id]);
      return reply(i, ok(ctx, 'Recap posted', `[Open the recap](${m.url}).`));
    });
  },
};

const intro = slash('introductions', 'Opt in to mutual introductions for learning and projects');
sub(intro, 'profile', 'Opt in or update your collaboration profile', (b) => {
  str(b, 'skills', 'What you can help with', 350);
  str(b, 'learning', 'What you’re learning', 350);
  str(b, 'goal', 'What you would like to collaborate on', 350);
});
sub(intro, 'match', 'Request an introduction based on shared interests');
sub(intro, 'inbox', 'Review your private introduction requests and matches');
sub(intro, 'respond', 'Accept or decline a request addressed to you', (b) => {
  int(b, 'id', 'Introduction request number');
  choices(b, 'decision', 'Whether to make the introduction', ['accept', 'decline']);
});
sub(intro, 'leave', 'Withdraw from introductions and remove your profile');

interface Profile {
  user_id: string;
  skills: string;
  learning: string;
  goal: string;
}
interface Intro {
  id: number;
  requester_id: string;
  recipient_id: string;
  status: string;
  created_at: number;
}

function affinity(a: Profile, b: Profile) {
  const shared = (x: string, y: string) =>
    [...significantTokens(x)].filter((t) => significantTokens(y).includes(t)).length;
  return 2 * shared(a.skills, b.learning) + 2 * shared(a.learning, b.skills) + shared(a.goal, b.goal);
}

export const introductionsCommand: Command = {
  data: intro.toJSON(),
  async execute(ctx, i) {
    const { db } = ctx;
    const gid = i.guildId;
    const uid = i.user.id;
    const opts = i.options;
    const op = opts.getSubcommand();
    if (op === 'profile') {
      db.run(
        `INSERT INTO introduction_profiles VALUES (?, ?, ?, ?, ?) ON CONFLICT (guild_id, user_id)
        DO UPDATE SET skills = excluded.skills, learning = excluded.learning, goal = excluded.goal`,
        [
          gid,
          uid,
          opts.getString('skills', true).trim(),
          opts.getString('learning', true).trim(),
          opts.getString('goal', true).trim(),
        ],
      );
      return reply(
        i,
        ok(
          ctx,
          'Introduction profile saved privately',
          'Run `/introductions match` to request a match. EPOCH reveals member identities after both members agree.',
        ),
      );
    }
    if (op === 'leave') {
      db.run('DELETE FROM introduction_profiles WHERE guild_id = ? AND user_id = ?', [gid, uid]);
      return reply(i, ok(ctx, 'You left introductions'));
    }
    const own = db.get<Profile>('SELECT * FROM introduction_profiles WHERE guild_id = ? AND user_id = ?', [
      gid,
      uid,
    ]);
    if (!own) return replyError(ctx, i, 'Create an opt-in profile first.');
    if (op === 'match') {
      const profile = db
        .all<Profile>(
          `SELECT p.* FROM introduction_profiles p WHERE p.guild_id = ? AND p.user_id <> ?
        AND NOT EXISTS (SELECT 1 FROM introduction_requests r WHERE r.guild_id = p.guild_id AND
          ((r.requester_id = ? AND r.recipient_id = p.user_id) OR (r.recipient_id = ? AND r.requester_id = p.user_id))
          AND (r.status = 'accepted' OR r.created_at > ?))
        ORDER BY p.user_id LIMIT 500`,
          [gid, uid, uid, uid, Date.now() - 30 * DAY],
        )
        .map((p) => ({ p, score: affinity(own, p) }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score);
      await defer(i);
      for (const { p } of profile.slice(0, 6)) {
        const member = await i.guild.members.fetch(p.user_id).catch(() => null);
        if (!member) continue;
        const id = db.tx(() => {
          const now = Date.now();
          if (
            db.get(
              'SELECT 1 FROM introduction_requests WHERE guild_id = ? AND requester_id = ? AND created_at >= ?',
              [gid, uid, now - DAY],
            )
          )
            return null;
          if (
            db.get(
              `SELECT 1 FROM introduction_requests WHERE guild_id = ? AND requester_id = ? AND recipient_id = ?
            AND created_at >= ?`,
              [gid, p.user_id, uid, now - 30 * DAY],
            )
          )
            return null;
          if (
            !db.get('SELECT 1 FROM introduction_profiles WHERE guild_id = ? AND user_id = ?', [
              gid,
              p.user_id,
            ]) ||
            !db.get('SELECT 1 FROM introduction_profiles WHERE guild_id = ? AND user_id = ?', [gid, uid])
          )
            return null;
          return db.run(
            'INSERT INTO introduction_requests (guild_id, requester_id, recipient_id, created_at) VALUES (?, ?, ?, ?)',
            [gid, uid, p.user_id, now],
          ).lastInsertRowid;
        });
        if (!id)
          return replyError(
            ctx,
            i,
            'A recent request already covers this match or you reached the daily request limit.',
          );
        await member
          .send({
            content: `EPOCH found a possible introduction in ${i.guild.name}. Open \`/introductions inbox\` there to review the request.`,
            allowedMentions: { parse: [] },
          })
          .catch(() => undefined);
        return reply(
          i,
          ok(
            ctx,
            `Introduction request #${id} queued`,
            'You can check the result in `/introductions inbox`.',
          ),
        );
      }
      return reply(i, ok(ctx, 'No matching introduction is available yet'));
    }
    if (op === 'respond') {
      const id = opts.getInteger('id', true);
      const good = opts.getString('decision', true) === 'accept';
      const request = db.get<Intro>(
        'SELECT * FROM introduction_requests WHERE guild_id = ? AND id = ? AND recipient_id = ?',
        [gid, id, uid],
      );
      if (!request || request.status !== 'pending' || request.created_at <= Date.now() - 30 * DAY)
        return replyError(ctx, i, 'No active request addressed to you was found.');
      await defer(i);
      const other = good ? await i.guild.members.fetch(request.requester_id).catch(() => null) : null;
      if (good && !other) return replyError(ctx, i, 'The other member is unavailable.');
      const r = db.run(
        "UPDATE introduction_requests SET status = ? WHERE guild_id = ? AND id = ? AND recipient_id = ? AND status = 'pending'",
        [good ? 'accepted' : 'declined', gid, id, uid],
      );
      if (!r.changes) return replyError(ctx, i, 'That request is no longer pending.');
      if (other)
        await other
          .send({
            content: `Your EPOCH introduction request in ${i.guild.name} was accepted. Open \`/introductions inbox\` there.`,
            allowedMentions: { parse: [] },
          })
          .catch(() => undefined);
      return reply(
        i,
        ok(
          ctx,
          good ? 'Introduction accepted' : 'Introduction declined',
          good ? `Both members agreed. Say hello to <@${request.requester_id}>.` : undefined,
        ),
      );
    }
    const rows = db.all<Intro>(
      `SELECT * FROM introduction_requests WHERE guild_id = ? AND (requester_id = ? OR recipient_id = ?)
      AND (status <> 'pending' OR created_at > ?) ORDER BY id DESC LIMIT 12`,
      [gid, uid, uid, Date.now() - 30 * DAY],
    );
    const lines = rows.map((r) => {
      const incoming = r.recipient_id === uid;
      const person = incoming ? r.requester_id : r.recipient_id;
      return `#${r.id} · ${incoming ? 'Received' : 'Sent'} · ${r.status}${
        r.status === 'accepted'
          ? ` · <@${person}>`
          : incoming && r.status === 'pending'
            ? ' · use `/introductions respond`'
            : ''
      }`;
    });
    return reply(i, ok(ctx, 'Your introductions', lines.join('\n') || 'No introduction requests.'));
  },
};

const glossary = slash('glossary', 'Propose or curate sourced community definitions');
sub(glossary, 'propose', 'Propose a definition and cite a source', (b) => {
  str(b, 'term', 'Term to define', 70);
  str(b, 'definition', 'Short definition', 600);
  str(b, 'source', 'Public HTTPS source', 400);
});
sub(glossary, 'queue', 'Review pending definitions and sources', (b) =>
  int(b, 'after', 'Start after this entry number', false),
);
sub(glossary, 'decide', 'Approve or decline a pending definition', (b) => {
  int(b, 'id', 'Entry number');
  choices(b, 'decision', 'Decision for the glossary entry', ['approve', 'decline']);
});

interface Glossary {
  id: number;
  term: string;
  definition: string;
  source: string;
}

export const glossaryCommand: Command = {
  data: glossary.toJSON(),
  async execute(ctx, i) {
    const { db } = ctx;
    const gid = i.guildId;
    const opts = i.options;
    switch (opts.getSubcommand()) {
      case 'propose': {
        let url: string;
        try {
          url = publicUrl(opts.getString('source', true));
        } catch {
          return replyError(ctx, i, 'Enter a public HTTPS source.');
        }
        const term = opts.getString('term', true).trim().normalize('NFKC').toLowerCase();
        const def = opts.getString('definition', true).trim();
        if (!term || !def) return replyError(ctx, i, 'Enter a term and definition.');
        const r = db.run(
          `INSERT INTO community_glossary (guild_id, term, definition, source, author_id) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (guild_id, term) DO UPDATE SET definition = excluded.definition, source = excluded.source,
            author_id = excluded.author_id, reviewed_by = NULL, status = 'pending' WHERE community_glossary.status = 'declined'`,
          [gid, term, def, url, i.user.id],
        );
        return r.changes
          ? reply(i, ok(ctx, 'Definition submitted for curator review'))
          : replyError(ctx, i, 'This term is already proposed or approved.');
      }
      case 'queue': {
        const rows = db.all<Glossary>(
          "SELECT id, term, definition, source FROM community_glossary WHERE guild_id = ? AND status = 'pending' AND id > ? ORDER BY id LIMIT 5",
          [gid, opts.getInteger('after') ?? 0],
        );
        const e = ok(
          ctx,
          'Pending glossary entries',
          rows.length ? 'Review the definitions and sources below.' : 'No pending entries on this page.',
        );
        for (const r of rows)
          field(
            e,
            `#${r.id} · ${sanitizeInline(r.term)}`,
            `${truncate(sanitizeInline(r.definition), 540)}\n<${r.source}>`,
          );
        return reply(i, e);
      }
      case 'decide': {
        const status = opts.getString('decision', true) === 'approve' ? 'approved' : 'declined';
        const r = db.run(
          "UPDATE community_glossary SET status = ?, reviewed_by = ? WHERE guild_id = ? AND id = ? AND status = 'pending'",
          [status, i.user.id, gid, opts.getInteger('id', true)],
        );
        return r.changes
          ? reply(i, ok(ctx, `Definition ${status}`))
          : replyError(ctx, i, 'Pending entry not found.');
      }
    }
    return replyError(ctx, i, 'Unknown action.');
  },
};

export const defineCommand: Command = {
  data: slash('define', 'Look up a sourced community glossary term')
    .addStringOption((o) =>
      o.setName('term').setDescription('Glossary term').setRequired(true).setMaxLength(70),
    )
    .toJSON(),
  async execute(ctx, i) {
    const row = ctx.db.get<Glossary>(
      "SELECT term, definition, source FROM community_glossary WHERE guild_id = ? AND term = ? AND status = 'approved'",
      [i.guildId, i.options.getString('term', true).trim().normalize('NFKC').toLowerCase()],
    );
    return row
      ? reply(
          i,
          ok(ctx, sanitizeInline(row.term), `${sanitizeInline(row.definition)}\n\nSource: <${row.source}>`),
        )
      : replyError(ctx, i, 'No approved definition for that term.');
  },
};
