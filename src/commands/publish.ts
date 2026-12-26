/**
 * /publish — administrator-only announcements with approval, delivered to Discord (#announcements).
 * Every public post needs an approval of an exact draft version; retries never duplicate a delivered post.
 */
import {
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type RepliableInteraction,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { PUBLISH_WINDOW_MS } from '../reddit/protocol.js';
import { handoffCode } from '../publishing/adapters.js';
import { reviewCard } from '../publishing/render.js';
import type { Link } from '../publishing/store.js';
import { secretsFromEnv } from '../reddit/service.js';
import { validateUrl } from '../community/socials.js';
import { sanitizeInline } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError, warn } from './util.js';

const idOpt = (s: SlashCommandSubcommandBuilder) =>
  s.addIntegerOption((o) => o.setName('id').setDescription('Draft number').setRequired(true).setMinValue(1));

const data = new SlashCommandBuilder()
  .setName('publish')
  .setDescription('[Admin] Announcement drafts with approval')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('draft')
      .setDescription('Create a draft for review (nothing is published yet)')
      .addStringOption((o) =>
        o.setName('body').setDescription('Post text').setRequired(true).setMaxLength(3000),
      )
      .addStringOption((o) => o.setName('title').setDescription('Title').setMaxLength(300))
      .addStringOption((o) => o.setName('link').setDescription('Source link (https://)').setMaxLength(512)),
  )
  .addSubcommand((s) =>
    idOpt(s.setName('edit').setDescription('Edit a draft (clears any approval)'))
      .addStringOption((o) => o.setName('body').setDescription('New text').setMaxLength(3000))
      .addStringOption((o) => o.setName('title').setDescription('New title').setMaxLength(300))
      .addStringOption((o) => o.setName('link').setDescription('Replace the source link').setMaxLength(512)),
  )
  .addSubcommand((s) => idOpt(s.setName('preview').setDescription('Show how it will look')))
  .addSubcommand((s) => idOpt(s.setName('approve').setDescription('Approve the current version and publish')))
  .addSubcommand((s) => idOpt(s.setName('discard').setDescription('Discard a draft')))
  .addSubcommand((s) => idOpt(s.setName('status').setDescription('Delivery status')))
  .addSubcommand((s) => idOpt(s.setName('retry').setDescription('Retry a failed delivery (no duplicates)')))
  .addSubcommand((s) => s.setName('history').setDescription('Recent drafts and publications'))
  .toJSON();

/** Shared by /publish and the review card buttons. Caller has verified administrator access. */
export async function publicationAction(
  ctx: AppContext,
  i: RepliableInteraction<'cached'>,
  action: 'approve' | 'discard' | 'retry' | 'handoff' | 'status' | 'preview',
  id: number,
  version: number | null,
) {
  const pub = ctx.community.publishing;
  const d = pub.store.get(id);
  if (!d || d.guildId !== i.guildId) return replyError(ctx, i, `Unknown draft #${id}.`);
  switch (action) {
    case 'approve': {
      const r = await pub.approve(id, version ?? d.version, i.user.id);
      if (r.status === 'stale')
        return replyError(
          ctx,
          i,
          `Draft #${id} changed (now v${r.current}). Review the new version and approve again.`,
        );
      if (r.status === 'gone')
        return reply(i, warn(ctx, 'Already handled', `Draft #${id} was approved, discarded or published.`));
      audit(ctx, i.guildId, i.user.id, 'publish.approve', {
        draft: id,
        version: r.draft.approvedVersion,
        status: r.status,
      });
      return reply(i, ok(ctx, `Draft #${id}: ${r.status}`, summary(r.deliveries)));
    }
    case 'retry': {
      const r = await pub.retry(id);
      if (r.status === 'stale')
        return replyError(ctx, i, `Draft #${id} has no approval for its current version.`);
      if (r.status === 'gone') return replyError(ctx, i, `Draft #${id} cannot be retried.`);
      audit(ctx, i.guildId, i.user.id, 'publish.retry', { draft: id, status: r.status });
      return reply(i, ok(ctx, `Draft #${id}: ${r.status}`, summary(r.deliveries)));
    }
    case 'discard': {
      try {
        const done = await pub.discard(id);
        if (done) audit(ctx, i.guildId, i.user.id, 'publish.discard', { draft: id });
        return reply(i, done ? ok(ctx, `Draft #${id} discarded`) : warn(ctx, 'Already handled'));
      } catch (err) {
        return replyError(ctx, i, (err as Error).message);
      }
    }
    case 'handoff': {
      const dl = pub.store.delivery(id, 'reddit');
      const secret = secretsFromEnv()[0];
      if (!dl || (dl.status !== 'awaiting-bridge' && dl.status !== 'unknown') || !secret)
        return replyError(ctx, i, 'This draft has no Reddit delivery waiting for EPOCH Bridge.');
      const now = Date.now();
      const code = await handoffCode(d, ctx.settings.get(i.guildId).community.reddit.subreddit, secret, now);
      if (!pub.store.recordRedditHandoff(id, d.version, now + PUBLISH_WINDOW_MS))
        return replyError(ctx, i, 'This version of the draft is no longer awaiting a Reddit hand-off.');
      audit(ctx, i.guildId, i.user.id, 'publish.handoff', { draft: id, version: d.version });
      return i.editReply({
        content: [
          `**Reddit hand-off for draft #${id} · v${d.version}** — valid for 24 hours, works once.`,
          `In r/${ctx.settings.get(i.guildId).community.reddit.subreddit}, open the subreddit menu → **Publish EPOCH draft**, paste the full code and submit. EPOCH Bridge posts it and reports back here.`,
          ...(code.length <= 1600 ? ['```', code, '```'] : ['The full code is in the attached file.']),
        ].join('\n'),
        ...(code.length > 1600
          ? { files: [{ attachment: Buffer.from(code), name: `reddit-draft-${id}.txt` }] }
          : {}),
        embeds: [],
        components: [],
        allowedMentions: { parse: [] },
      });
    }
    case 'status':
    case 'preview': {
      const p = reviewCard(d, pub.store.deliveries(id), ctx.community.adapters);
      return i.editReply({ embeds: p.embeds, components: [], allowedMentions: { parse: [] } });
    }
  }
}

function summary(ds: ReturnType<AppContext['community']['publishing']['store']['deliveries']>): string {
  return ds
    .map(
      (x) =>
        `**${x.platform}** — ${x.status}${x.externalUrl ? ` · ${x.externalUrl}` : ''}${x.error ? ` · ${sanitizeInline(x.error)}` : ''}`,
    )
    .join('\n');
}

export const publishCommand: Command = {
  data,
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    const gid = i.guildId;
    const pub = ctx.community.publishing;
    const o = i.options;
    try {
      if (sub === 'draft') {
        const link = o.getString('link');
        const links: Link[] = link ? [{ label: 'Source', url: validateUrl(link) }] : [];
        await defer(i);
        const r = await pub.create(gid, {
          sourceKind: 'manual',
          title: o.getString('title'),
          body: sanitizeInline(o.getString('body', true)),
          links,
          targets: ['discord'],
          createdBy: i.user.id,
        });
        if ('error' in r) {
          if (r.error === 'none') return replyError(ctx, i, ctx.community.adapters.discord.explain(gid));
          if (r.error === 'invalid') return replyError(ctx, i, r.problems.join('\n'));
          return replyError(ctx, i, 'That draft already exists.');
        }
        audit(ctx, gid, i.user.id, 'publish.draft', { draft: r.draft.id, targets: r.draft.targets });
        return reply(
          i,
          ok(
            ctx,
            `Draft #${r.draft.id} created`,
            `Review it in the staff channel or with \`/publish preview id:${r.draft.id}\`.`,
          ),
        );
      }
      if (sub === 'history') {
        const ds = pub.store.list(gid, { limit: 10 });
        return reply(
          i,
          ok(
            ctx,
            'Publication history',
            ds.length
              ? ds
                  .map(
                    (d) =>
                      `**#${d.id}** v${d.version} · ${d.sourceKind} · ${d.status} · ${pub.store
                        .deliveries(d.id)
                        .map((x) => `${x.platform}:${x.status}`)
                        .join(' ')} · <t:${Math.floor(d.createdAt / 1000)}:R>`,
                  )
                  .join('\n')
              : 'No drafts yet.',
          ),
        );
      }
      const id = o.getInteger('id', true);
      if (sub === 'edit') {
        const link = o.getString('link');
        const body = o.getString('body');
        const title = o.getString('title');
        if (!body && !title && !link) return replyError(ctx, i, 'Nothing to change.');
        const d = await pub.edit(id, {
          ...(body ? { body: sanitizeInline(body) } : {}),
          ...(title ? { title } : {}),
          ...(link ? { links: [{ label: 'Source', url: validateUrl(link) }] } : {}),
        });
        audit(ctx, gid, i.user.id, 'publish.edit', { draft: id, version: d.version });
        return reply(
          i,
          ok(
            ctx,
            `Draft #${id} is now v${d.version}`,
            'Any earlier approval was cleared; approve again to publish.',
          ),
        );
      }
      await defer(i);
      return publicationAction(
        ctx,
        i,
        sub as 'approve' | 'discard' | 'retry' | 'status' | 'preview',
        id,
        null,
      );
    } catch (err) {
      return replyError(ctx, i, (err as Error).message);
    }
  },
};
