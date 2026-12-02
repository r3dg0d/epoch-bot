import { ChannelType } from 'discord.js';
import type { Command } from './types.js';
import { defer, ok, reply, replyError } from './util.js';
import { channel, int, slash, str, sub } from '../features/commandOptions.js';
import { canRead, jump, summarizeChannel, toolChannels } from '../features/communityTools.js';
import { channelIssues } from '../features/permissions.js';
import { atLeast } from '../security/authz.js';
import { field, sanitizeInline, truncate } from '../services/embeds.js';
import { postProjectThread, projectThread, retag } from '../features/forumTags.js';

const project = slash('project', 'Find community projects and share progress');
sub(project, 'post', 'Add a project to the server board', (b) => {
  str(b, 'title', 'Project title', 100);
  str(b, 'description', 'What you are building', 800);
  str(b, 'help', 'What kind of help you need', 300);
});
sub(project, 'list', 'List active projects', (b) =>
  int(b, 'after', 'Start after this project number', false),
);
sub(project, 'show', 'Read a project and its latest milestones', (b) => int(b, 'id', 'Project number'));
sub(project, 'milestone', 'Share progress on a project you own', (b) => {
  int(b, 'id', 'Project number');
  str(b, 'update', 'What changed', 450);
});
sub(project, 'close', 'Archive a project', (b) => int(b, 'id', 'Project number'));

interface Project {
  id: number;
  owner_id: string;
  title: string;
  description: string;
  help: string;
  active: number;
  thread_id: string | null;
}

export const projectCommand: Command = {
  data: project.toJSON(),
  async execute(ctx, i, who) {
    const { db } = ctx;
    const gid = i.guildId;
    const uid = i.user.id;
    const opts = i.options;
    const op = opts.getSubcommand();
    if (op === 'post') {
      const open = db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM community_projects WHERE guild_id = ? AND owner_id = ? AND active = 1',
        [gid, uid],
      )!.n;
      if (open >= 5) return replyError(ctx, i, 'You can have up to five active projects.');
      const r = db.run(
        'INSERT INTO community_projects (guild_id, owner_id, title, description, help, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [
          gid,
          uid,
          opts.getString('title', true).trim(),
          opts.getString('description', true).trim(),
          opts.getString('help', true).trim(),
          Date.now(),
        ],
      );
      await defer(i);
      const threadId = await postProjectThread(ctx, gid, {
        id: r.lastInsertRowid,
        ownerId: uid,
        title: opts.getString('title', true).trim(),
        description: opts.getString('description', true).trim(),
        help: opts.getString('help', true).trim(),
      });
      if (threadId)
        db.run('UPDATE community_projects SET thread_id = ? WHERE guild_id = ? AND id = ?', [
          threadId,
          gid,
          r.lastInsertRowid,
        ]);
      return reply(
        i,
        ok(
          ctx,
          `Project #${r.lastInsertRowid} added to the server board`,
          threadId ? `Discussion post: <#${threadId}>` : undefined,
        ),
      );
    }
    if (op === 'list') {
      const rows = db.all<Project>(
        'SELECT * FROM community_projects WHERE guild_id = ? AND active = 1 AND id > ? ORDER BY id LIMIT 12',
        [gid, opts.getInteger('after') ?? 0],
      );
      return reply(
        i,
        ok(
          ctx,
          'Active projects',
          rows
            .map(
              (p) => `#${p.id} · **${sanitizeInline(p.title)}** · ${truncate(sanitizeInline(p.help), 150)}`,
            )
            .join('\n') || 'No active projects on this page.',
        ),
      );
    }
    const p = db.get<Project>('SELECT * FROM community_projects WHERE guild_id = ? AND id = ?', [
      gid,
      opts.getInteger('id', true),
    ]);
    if (!p) return replyError(ctx, i, 'Project not found.');
    if (op === 'show') {
      const e = ok(
        ctx,
        `Project #${p.id} · ${sanitizeInline(p.title)}`,
        `<@${p.owner_id}> · ${p.active ? 'Active' : 'Archived'}\n${sanitizeInline(p.description)}`,
      );
      field(e, 'Help wanted', sanitizeInline(p.help));
      field(
        e,
        'Recent milestones',
        db
          .all<{ detail: string }>(
            'SELECT detail FROM community_project_milestones WHERE project_id = ? ORDER BY id DESC LIMIT 5',
            [p.id],
          )
          .map((m) => `• ${sanitizeInline(m.detail)}`)
          .join('\n') || 'No milestones yet.',
      );
      return reply(i, e);
    }
    if (p.owner_id !== uid && !atLeast(who.level, 'moderator'))
      return replyError(ctx, i, 'Only the project owner or a moderator can update it.');
    if (!p.active) return replyError(ctx, i, 'The project is archived.');
    if (op === 'milestone') {
      const update = opts.getString('update', true).trim();
      db.run('INSERT INTO community_project_milestones (project_id, detail, created_at) VALUES (?, ?, ?)', [
        p.id,
        update,
        Date.now(),
      ]);
      await defer(i);
      const thread = await projectThread(ctx, gid, p.thread_id);
      if (thread) {
        await thread
          .send({ content: `**Update** from <@${uid}>\n${update}`, allowedMentions: { parse: [] } })
          .catch(() => undefined);
        await retag(thread, ['update']);
      }
      return reply(i, ok(ctx, 'Project milestone added'));
    }
    db.run('UPDATE community_projects SET active = 0 WHERE guild_id = ? AND id = ?', [gid, p.id]);
    await defer(i);
    const thread = await projectThread(ctx, gid, p.thread_id);
    if (thread) {
      await retag(thread, ['archived'], ['help', 'update']);
      await thread.setArchived(true, 'EPOCH: project archived').catch(() => undefined);
    }
    return reply(i, ok(ctx, 'Project archived'));
  },
};

const question = slash('question-queue', 'Track unanswered Discord threads and accepted answers');
sub(question, 'mark', 'Add this thread to the unanswered question queue', (b) =>
  str(b, 'title', 'Short question title (defaults to thread name)', 100, false),
);
sub(question, 'status', 'See the accepted answer or status for this thread');
sub(question, 'open', 'List open questions in threads you can read');
sub(question, 'accept', 'Accept a message in this thread as the answer', (b) =>
  str(b, 'message', 'Message link or ID from this thread', 200),
);
sub(question, 'reopen', 'Mark the question in this thread as unanswered again');

export const questionQueueCommand: Command = {
  data: question.toJSON(),
  async execute(ctx, i, who) {
    const { db } = ctx;
    const gid = i.guildId;
    const op = i.options.getSubcommand();
    if (op === 'open') {
      await defer(i);
      const rows = db.all<{ thread_id: string; title: string }>(
        'SELECT thread_id, title FROM community_questions WHERE guild_id = ? AND answer_id IS NULL ORDER BY created_at LIMIT 100',
        [gid],
      );
      const lines: string[] = [];
      for (const r of rows) {
        const thread =
          i.guild.channels.cache.get(r.thread_id) ??
          (await i.guild.channels.fetch(r.thread_id).catch(() => null));
        if (thread?.isThread() && (await canRead(thread, i.member)))
          lines.push(`• <${jump(gid, r.thread_id)}> · ${sanitizeInline(r.title)}`);
        if (lines.length >= 15) break;
      }
      return reply(i, ok(ctx, 'Unanswered questions', lines.join('\n') || 'No accessible open questions.'));
    }
    const thread = i.channel;
    if (!thread?.isThread()) return replyError(ctx, i, 'Run this command inside a Discord thread.');
    if (op === 'mark') {
      if (thread.ownerId !== i.user.id && !atLeast(who.level, 'moderator'))
        return replyError(ctx, i, 'Only the thread owner or a moderator can mark the question.');
      const inserted = db.run(
        `INSERT OR IGNORE INTO community_questions (guild_id, thread_id, owner_id, title, created_at)
        VALUES (?, ?, ?, ?, ?)`,
        [
          gid,
          thread.id,
          thread.ownerId ?? i.user.id,
          i.options.getString('title')?.trim() || thread.name,
          Date.now(),
        ],
      );
      if (inserted.changes) {
        await defer(i);
        await retag(thread, ['unanswered'], ['answered']);
      }
      return inserted.changes
        ? reply(i, ok(ctx, 'Question added to the queue'))
        : replyError(ctx, i, 'This thread is already tracked.');
    }
    const entry = db.get<{ owner_id: string; answer_id: string | null }>(
      'SELECT owner_id, answer_id FROM community_questions WHERE guild_id = ? AND thread_id = ?',
      [gid, thread.id],
    );
    if (!entry) return replyError(ctx, i, 'Mark this thread as a question first.');
    if (op === 'status') {
      return entry.answer_id
        ? reply(
            i,
            ok(ctx, 'Answered', `[Jump to the accepted answer](${jump(gid, thread.id, entry.answer_id)}).`),
          )
        : reply(i, ok(ctx, 'Awaiting an answer'));
    }
    if (entry.owner_id !== i.user.id && !atLeast(who.level, 'moderator'))
      return replyError(ctx, i, 'Only the question owner or a moderator can choose an answer.');
    if (op === 'reopen') {
      db.run('UPDATE community_questions SET answer_id = NULL WHERE guild_id = ? AND thread_id = ?', [
        gid,
        thread.id,
      ]);
      await defer(i);
      await retag(thread, ['unanswered'], ['answered']);
      return reply(i, ok(ctx, 'Question reopened'));
    }
    const raw = i.options.getString('message', true).trim();
    const match = /^https:\/\/(?:www\.)?discord\.com\/channels\/(\d+)\/(\d+)\/(\d+)$/.exec(raw);
    const id = /^\d{17,20}$/.test(raw) ? raw : match?.[1] === gid && match[2] === thread.id ? match[3] : null;
    if (!id) return replyError(ctx, i, 'Use a message ID or link from this thread.');
    await defer(i);
    const message = await thread.messages.fetch(id).catch(() => null);
    if (!message) return replyError(ctx, i, 'That message is unavailable in this thread.');
    db.run('UPDATE community_questions SET answer_id = ? WHERE guild_id = ? AND thread_id = ?', [
      message.id,
      gid,
      thread.id,
    ]);
    await retag(thread, ['answered'], ['unanswered']);
    return reply(i, ok(ctx, 'Answer accepted', `[Jump to the accepted answer](${message.url}).`));
  },
};

const catchUp = slash('catch-up', 'Summarize recent messages in an opted-in channel').addIntegerOption((o) =>
  o
    .setName('hours')
    .setDescription('Lookback for your first catch-up (default 24)')
    .setMinValue(1)
    .setMaxValue(168),
);

export const catchUpCommand: Command = {
  data: catchUp.toJSON(),
  async execute(ctx, i) {
    const { db } = ctx;
    const ch = i.channel;
    if (!ch?.isTextBased() || !('messages' in ch))
      return replyError(ctx, i, 'Use a channel with message history.');
    if (!toolChannels(db, i.guildId, 'catch-up').includes(ch.id))
      return replyError(ctx, i, 'Staff can opt this exact channel in with `/staff-tools channel`.');
    await defer(i);
    if (!(await canRead(ch, i.member)))
      return replyError(ctx, i, 'You need access to the channel’s message history.');
    const issues = channelIssues(ch, 'history');
    if (issues.length) return replyError(ctx, i, issues.join('\n'));
    const previous = db.get<{ through_at: number }>(
      'SELECT through_at FROM channel_catchup WHERE guild_id = ? AND channel_id = ? AND user_id = ?',
      [i.guildId, ch.id, i.user.id],
    );
    const now = Date.now();
    const since = previous?.through_at ?? now - (i.options.getInteger('hours') ?? 24) * 3_600_000;
    const messages = await ch.messages.fetch({ limit: 100, cache: false });
    const current = [...messages.values()].filter(
      (m) => m.createdTimestamp > since && m.createdTimestamp <= now,
    );
    const classified = summarizeChannel(
      current.filter((m) => !m.author.bot && !m.system).map((m) => ({ id: m.id, text: m.content })),
    );
    const e = ok(
      ctx,
      `Catch-up · #${ch.name}`,
      `Reviewed ${current.length} recent message(s) since <t:${Math.floor(since / 1000)}:f>.` +
        (current.length === 100
          ? ' This channel had at least 100 new messages. The summary covers the latest 100.'
          : ''),
    );
    let n = 0;
    for (const [label, entries] of Object.entries(classified)) {
      if (!entries.length) continue;
      n += entries.length;
      field(
        e,
        label,
        entries
          .map((m) => `[Jump](${jump(i.guildId, ch.id, m.id)}) · ${truncate(sanitizeInline(m.text), 140)}`)
          .join('\n'),
      );
    }
    if (!n)
      field(
        e,
        'Highlights',
        'No clearly phrased decisions, questions, or shared links were found in these messages.',
      );
    if (!toolChannels(db, i.guildId, 'catch-up').includes(ch.id) || !(await canRead(ch, i.member)))
      return replyError(ctx, i, 'Catch-up is no longer available in this channel.');
    const response = await reply(i, e);
    db.run(
      `INSERT INTO channel_catchup VALUES (?, ?, ?, ?) ON CONFLICT (guild_id, channel_id, user_id)
      DO UPDATE SET through_at = MAX(channel_catchup.through_at, excluded.through_at)`,
      [i.guildId, ch.id, i.user.id, now],
    );
    return response;
  },
};

const startHere = slash('start-here', 'Find a first discussion, resource and way to participate');
sub(startHere, 'paths', 'List the server’s onboarding interests');
sub(startHere, 'choose', 'Choose an interest and open your path', (b) =>
  str(b, 'interest', 'Interest listed by /start-here paths', 70),
);
sub(startHere, 'set', 'Set an onboarding path', (b) => {
  str(b, 'interest', 'Interest name', 70);
  channel(b, 'discussion', 'An active discussion channel');
  str(b, 'resource', 'An approachable resource or URL', 500);
  str(b, 'participate', 'A concrete way to participate', 450);
});

export const startHereCommand: Command = {
  data: startHere.toJSON(),
  async execute(ctx, i) {
    const { db } = ctx;
    const gid = i.guildId;
    const op = i.options.getSubcommand();
    if (op === 'set') {
      const discussion = i.options.getChannel('discussion', true);
      if (
        discussion.type !== ChannelType.GuildText &&
        discussion.type !== ChannelType.GuildForum &&
        discussion.type !== ChannelType.GuildAnnouncement
      )
        return replyError(ctx, i, 'Choose a public discussion channel type.');
      const interest = i.options.getString('interest', true).trim().toLowerCase();
      if (!interest) return replyError(ctx, i, 'Enter an interest name.');
      db.run(
        `INSERT INTO onboarding_paths VALUES (?, ?, ?, ?, ?) ON CONFLICT (guild_id, interest)
        DO UPDATE SET discussion_channel_id = excluded.discussion_channel_id, resource = excluded.resource, action = excluded.action`,
        [
          gid,
          interest,
          discussion.id,
          i.options.getString('resource', true).trim(),
          i.options.getString('participate', true).trim(),
        ],
      );
      return reply(i, ok(ctx, 'Onboarding path saved'));
    }
    const verified = ctx.store.roleId(gid, 'verified');
    if (ctx.settings.verification(gid).enabled && verified && !i.member.roles.cache.has(verified))
      return replyError(ctx, i, 'Complete server verification before choosing a path.');
    if (op === 'paths') {
      const rows = db.all<{ interest: string }>(
        'SELECT interest FROM onboarding_paths WHERE guild_id = ? ORDER BY interest LIMIT 30',
        [gid],
      );
      return reply(
        i,
        ok(
          ctx,
          'Start here',
          rows.map((r) => `• ${sanitizeInline(r.interest)}`).join('\n') ||
            'Staff have yet to configure onboarding paths.',
        ),
      );
    }
    const interest = i.options.getString('interest', true).trim().toLowerCase();
    const row = db.get<{ discussion_channel_id: string; resource: string; action: string }>(
      'SELECT * FROM onboarding_paths WHERE guild_id = ? AND interest = ?',
      [gid, interest],
    );
    if (!row) return replyError(ctx, i, 'Choose an interest from `/start-here paths`.');
    await defer(i);
    const discussion = await i.guild.channels.fetch(row.discussion_channel_id).catch(() => null);
    if (!discussion || !(await canRead(discussion, i.member)))
      return replyError(
        ctx,
        i,
        'This discussion is currently unavailable to you. Try another path or contact staff.',
      );
    db.run(
      `INSERT INTO onboarding_choices VALUES (?, ?, ?) ON CONFLICT (guild_id, user_id)
      DO UPDATE SET interest = excluded.interest`,
      [gid, i.user.id, interest],
    );
    const e = ok(ctx, `Start here · ${sanitizeInline(interest)}`);
    field(e, 'Active discussion', `<#${row.discussion_channel_id}>`);
    field(e, 'Resource', sanitizeInline(row.resource));
    field(e, 'Participate', sanitizeInline(row.action));
    return reply(i, e);
  },
};
