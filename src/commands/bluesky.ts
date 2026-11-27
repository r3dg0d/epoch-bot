/** /bluesky — staff-approved posting to the official Bluesky account (administrators only). */
import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { BSKY_LIMIT, graphemes, postProblem } from '../integrations/bluesky.js';
import { CATEGORIES } from '../templates/architecture.js';
import { field, sanitizeInline } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, ok, reply, replyError } from './util.js';

const staffChannels = CATEGORIES.find((c) => c.key === 'administration')!.channels.map((c) => ({
  name: c.name,
  value: c.key,
}));

const data = new SlashCommandBuilder()
  .setName('bluesky')
  .setDescription('[Admin] Staff-approved posts to the official Bluesky account')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) => s.setName('status').setDescription('Configuration, credentials and the draft queue'))
  .addSubcommand((s) =>
    s
      .setName('configure')
      .setDescription('Turn drafting on or off and choose what EPOCH proposes')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Create drafts and allow posting'))
      .addStringOption((o) =>
        o
          .setName('review-channel')
          .setDescription('Private staff channel for draft review')
          .addChoices(...staffChannels),
      )
      .addBooleanOption((o) =>
        o.setName('announcements').setDescription('Draft a post when a community announcement is published'),
      )
      .addBooleanOption((o) => o.setName('milestones').setDescription('Draft a post for member milestones'))
      .addBooleanOption((o) =>
        o.setName('breakthroughs').setDescription('Draft a post for Intelligence Network breakthroughs'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('draft')
      .setDescription('Write a post for review (nothing is posted until an administrator approves it)')
      .addStringOption((o) =>
        o
          .setName('text')
          .setDescription(`Post text (up to ${BSKY_LIMIT} characters)`)
          .setRequired(true)
          .setMaxLength(1000),
      ),
  )
  .toJSON();

export const blueskyCommand: Command = {
  data,
  async execute(ctx, i) {
    const hub = ctx.community;
    const gid = i.guildId;
    const sub = i.options.getSubcommand();
    if (sub === 'configure') {
      const o = i.options;
      const changes: string[] = [];
      ctx.settings.update(gid, (s) => {
        const b = s.community.bluesky;
        const set = (name: string, apply: (v: boolean) => void) => {
          const v = o.getBoolean(name);
          if (v !== null) {
            apply(v);
            changes.push(name);
          }
        };
        set('enabled', (v) => (b.enabled = v));
        set('announcements', (v) => (b.drafts.announcements = v));
        set('milestones', (v) => (b.drafts.milestones = v));
        set('breakthroughs', (v) => (b.drafts.breakthroughs = v));
        const rc = o.getString('review-channel');
        if (rc) {
          b.reviewChannel = rc;
          changes.push('review-channel');
        }
      });
      if (changes.length) audit(ctx, gid, i.user.id, 'bluesky.configure', { changes });
    }
    if (sub === 'draft') {
      const text = sanitizeInline(i.options.getString('text', true));
      const problem = postProblem(text);
      if (problem) return replyError(ctx, i, problem);
      const r = await hub.publishing.create(gid, {
        sourceKind: 'manual',
        body: text,
        targets: ['bluesky'],
        variants: { bluesky: { text } },
        createdBy: i.user.id,
      });
      if ('error' in r)
        return replyError(
          ctx,
          i,
          r.error === 'none'
            ? `Bluesky is not available: ${hub.adapters.bluesky.explain(gid)}`
            : r.error === 'invalid'
              ? r.problems.join('\n')
              : 'That draft already exists.',
        );
      audit(ctx, gid, i.user.id, 'bluesky.draft', { draft: r.draft.id });
      return reply(
        i,
        ok(
          ctx,
          `Draft #${r.draft.id} created`,
          `${graphemes(text)}/${BSKY_LIMIT} characters. Review it in the staff channel — nothing is posted until an administrator approves it.`,
        ),
      );
    }
    const st = hub.blueskyState(gid);
    const b = ctx.settings.get(gid).community.bluesky;
    const queue = hub.publishing.store.list(gid, {
      platform: 'bluesky',
      statuses: ['pending', 'partial', 'failed'],
    });
    const health = hub.integrationHealth(gid).bluesky ?? { state: 'unknown', detail: '' };
    const e = ok(ctx, 'Bluesky');
    field(
      e,
      'Status',
      [
        `Drafting: **${b.enabled ? 'on' : 'off'}** · review in #${b.reviewChannel}`,
        `Credentials: ${st.configured ? '**configured**' : '**not configured** — add BLUESKY_HANDLE and BLUESKY_APP_PASSWORD (an app password, not the account password) to the server environment'}`,
        `Automatic drafts: announcements ${b.drafts.announcements ? 'on' : 'off'} · milestones ${b.drafts.milestones ? 'on' : 'off'} · breakthroughs ${b.drafts.breakthroughs ? 'on' : 'off'}`,
        `Health: **${health.state}** — ${sanitizeInline(health.detail)}`,
        'Nothing is ever posted without an administrator approving the exact draft version.',
      ].join('\n'),
    );
    field(
      e,
      'Waiting for review',
      queue.length
        ? queue.map((d) => `#${d.id} v${d.version} · ${d.sourceKind} · ${d.status}`).join('\n')
        : 'none',
    );
    return reply(i, e);
  },
};
