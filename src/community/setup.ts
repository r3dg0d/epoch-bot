/**
 * Scoped provisioning for the community system: `/setup utilities|promotion|assistant|partnerships|growth`
 * (and `/community setup`). Preview first — categories, channels, roles, permissions, commands, dashboards,
 * reused resources, migrations, required permissions and conflicts — then an administrator confirms.
 * Only resources in the scope are touched; nothing is ever deleted.
 */
import {
  PermissionFlagsBits as P,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { DiscordGuildGateway } from '../discord/guildGateway.js';
import { DiscordInitGateway } from '../discord/initGateway.js';
import { LISTING_BOTS } from '../provisioning/permissions.js';
import type { Plan } from '../provisioning/types.js';
import { field } from '../services/embeds.js';
import { BUMP_REMINDER_ROLE, CONTRIBUTION_ROLE_KEYS } from '../templates/architecture.js';
import { audit, confirmRow, logTo, ok, reply, warn } from '../commands/util.js';
import { DISBOARD_BOT_ID } from './providers.js';

export const SCOPES = ['utilities', 'promotion', 'assistant', 'partnerships', 'growth'] as const;
export type Scope = (typeof SCOPES)[number];

interface ScopeDef {
  title: string;
  channels: string[];
  roles: string[];
  commands: string[];
  dashboards: string[];
  /** Initialization templates (by channel key) refreshed after provisioning. */
  init: string[];
  permissions: string[];
}

const UTIL_CHANNELS = ['bump', 'bot-commands', 'epoch-assistant', 'server-partnerships'];

export function scopeDef(scope: Scope, milestoneRoles: boolean): ScopeDef {
  const promotionRoles = [BUMP_REMINDER_ROLE, ...(milestoneRoles ? CONTRIBUTION_ROLE_KEYS : [])];
  const perms = {
    bump: '#bump — verified members talk & run directory commands; no threads/files/mass mentions; staff manage messages; DISBOARD/Top.gg bots may reply',
    'bot-commands': '#bot-commands — verified members run commands (3 s slowmode); staff manage messages',
    'epoch-assistant': '#epoch-assistant — verified members talk to EPOCH (10 s slowmode)',
    'server-partnerships': '#server-partnerships — verified members read; only EPOCH and staff post',
  } as Record<string, string>;
  const defs: Record<Scope, ScopeDef> = {
    utilities: {
      title: 'UTILITIES',
      channels: UTIL_CHANNELS,
      roles: promotionRoles,
      commands: ['/promotion', '/growth', '/recruitment', '/partnership', '/community', '/epoch help'],
      dashboards: ['#bump promotion dashboard'],
      init: [...UTIL_CHANNELS, 'roles'],
      permissions: UTIL_CHANNELS.map((c) => perms[c]!),
    },
    promotion: {
      title: 'PROMOTION',
      channels: ['bump'],
      roles: promotionRoles,
      commands: ['/promotion'],
      dashboards: ['#bump promotion dashboard'],
      init: ['bump', 'roles'],
      permissions: [perms.bump!],
    },
    assistant: {
      title: 'ASSISTANT',
      channels: ['epoch-assistant', 'bot-commands'],
      roles: [],
      commands: ['/ask', '/explain', '/summarize', '/research', '/epoch help'],
      dashboards: [],
      init: ['epoch-assistant', 'bot-commands'],
      permissions: [perms['epoch-assistant']!, perms['bot-commands']!],
    },
    partnerships: {
      title: 'PARTNERSHIPS',
      channels: ['server-partnerships'],
      roles: [],
      commands: ['/partnership'],
      dashboards: ['Application panel in #server-partnerships'],
      init: ['server-partnerships'],
      permissions: [perms['server-partnerships']!],
    },
    growth: {
      title: 'GROWTH',
      channels: [],
      roles: [],
      commands: ['/growth', '/recruitment'],
      dashboards: ['Daily/weekly/monthly reports in the staff report channel'],
      init: [],
      permissions: [],
    },
  };
  return defs[scope];
}

/** Provisioning step keys in a scope (the category comes with any of its channels). */
function stepKeys(def: ScopeDef): Set<string> {
  return new Set([...(def.channels.length ? ['utilities'] : []), ...def.channels, ...def.roles]);
}

const REQUIRED: Array<[string, bigint, string]> = [
  ['Manage Channels', P.ManageChannels, 'create the category and channels'],
  ['Manage Roles', P.ManageRoles, 'create and assign the opt-in Bump Reminder role'],
  ['Manage Server', P.ManageGuild, 'read invite use counts for recruitment attribution'],
  ['Create Invite', P.CreateInstantInvite, 'create dedicated recruitment invites'],
  ['Pin Messages', P.PinMessages, 'pin the channel guides and the dashboard'],
  ['Embed Links', P.EmbedLinks, 'post dashboards and reports'],
];

async function plan(
  ctx: AppContext,
  i: ChatInputCommandInteraction<'cached'> | ButtonInteraction<'cached'>,
  scope: Scope,
) {
  const def = scopeDef(scope, ctx.settings.get(i.guildId).community.promotion.milestoneRoles);
  const gw = new DiscordGuildGateway(i.guild);
  const { plan: p } = await ctx.provisioning.prepare(gw, { mode: 'update', scope: stepKeys(def) });
  const snap = await gw.snapshot();
  return { def, plan: p, snap };
}

function describe(p: Plan, kind: string, actions: string[]) {
  return p.steps
    .filter(
      (s) => (kind === 'channel' ? s.kind === 'channel' : s.kind === kind) && actions.includes(s.action),
    )
    .map((s) => s.key);
}

export async function offerCommunitySetup(
  ctx: AppContext,
  i: ChatInputCommandInteraction<'cached'>,
  scope: Scope,
) {
  const { def, plan: p, snap } = await plan(ctx, i, scope);
  const e = (p.blockers.length ? warn : ok)(ctx, `◈ ${def.title} SETUP · PREVIEW`);
  const create = (k: string) => describe(p, k, ['create', 'recreate']);
  const adopt = (k: string) => describe(p, k, ['adopt']);
  const update = (k: string) => describe(p, k, ['update']);
  e.setDescription(
    p.steps.length
      ? `${p.steps.length} change(s) to Discord. Nothing happens until you confirm.`
      : 'Discord resources are already in place. Confirming re-seeds data, refreshes channel guides and dashboards.',
  );
  field(
    e,
    'Categories to create',
    create('category')
      .map((k) => `◈ ${k.toUpperCase()}`)
      .join('\n') || (def.channels.length ? 'none (UTILITIES exists)' : 'none'),
    true,
  );
  field(
    e,
    'Channels to create',
    create('channel')
      .map((k) => `#${k}`)
      .join('\n') || 'none',
    true,
  );
  field(e, 'Roles to create', create('role').join('\n') || 'none', true);
  field(
    e,
    'Existing resources to reuse',
    [...adopt('category'), ...adopt('channel'), ...adopt('role')].join(', ') ||
      `${p.unchanged} already managed`,
  );
  field(
    e,
    'Updates to existing resources',
    [...update('category'), ...update('channel'), ...update('role')].join(', ') || null,
  );
  field(e, 'Permissions to configure', def.permissions.map((x) => `• ${x}`).join('\n') || 'none');
  field(e, 'Commands (already registered with EPOCH)', def.commands.join(' · '));
  field(
    e,
    'Dashboards & messages',
    [...def.dashboards, ...def.init.map((c) => `guide in #${c}`)].join('\n') || 'none',
  );
  const applied = ctx.db.get<{ name: string }>('SELECT name FROM schema_migrations WHERE version = 8');
  field(
    e,
    'Database migrations',
    applied
      ? `${applied.name} — applied at start-up (a backup was written first)`
      : '008_community pending — restart EPOCH',
  );
  const missing = REQUIRED.filter(
    ([, bit]) =>
      (snap.botPermissions & P.Administrator) !== P.Administrator && (snap.botPermissions & bit) !== bit,
  );
  field(
    e,
    'Required EPOCH permissions',
    missing.length ? missing.map(([n, , why]) => `⚠ **${n}** — ${why}`).join('\n') : '✓ all present',
  );
  const conflicts: string[] = [...p.blockers];
  if ((scope === 'utilities' || scope === 'promotion') && !snap.listingBotIds?.includes(DISBOARD_BOT_ID))
    conflicts.push(
      `${LISTING_BOTS[DISBOARD_BOT_ID]} is not in the server — bump detection waits until it is added (admins add it themselves).`,
    );
  if (
    snap.channels.some(
      (c) => c.kind !== 'category' && UTIL_CHANNELS.includes(c.name) && !ctx.store.keyFor(i.guildId, c.id),
    )
  )
    conflicts.push(
      'A channel with a utility name exists outside EPOCH’s registry; it will be adopted (renamed/moved into UTILITIES, permissions replaced).',
    );
  conflicts.push(...[...new Set(p.warnings)].slice(0, 4));
  field(e, 'Potential conflicts', conflicts.map((c) => `• ${c}`).join('\n') || 'none');
  if (p.blockers.length) return reply(i, e);
  const token = ctx.tokens.issue(i.guildId, i.user.id, 'community.setup', { scope }, 15 * 60_000);
  e.setFooter({
    text: 'Nothing is deleted. Unrelated channels, roles, emojis, stickers and integrations are not touched. Expires in 15 minutes.',
  });
  return reply(i, e, { components: [confirmRow(token, `Apply ${scope} setup`)] });
}

/** Confirm button: provision the scope, then seed data, guides and dashboards. */
export async function applyCommunitySetup(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  payload: { scope: Scope },
) {
  const scope = SCOPES.includes(payload.scope) ? payload.scope : 'utilities';
  await i.update({
    embeds: [ok(ctx, 'Applying…', `Setting up ${scope}. Discord rate limits apply.`)],
    components: [],
  });
  if (ctx.mutex.isLocked(`setup:${i.guildId}`)) {
    await i.editReply({ embeds: [warn(ctx, 'Already running', 'Another provisioning run is in progress.')] });
    return;
  }
  await ctx.mutex.run(`setup:${i.guildId}`, async () => {
    const def = scopeDef(scope, ctx.settings.get(i.guildId).community.promotion.milestoneRoles);
    const lines: string[] = [];
    if (def.channels.length || def.roles.length) {
      const res = await ctx.provisioning.converge(new DiscordGuildGateway(i.guild), i.user.id, {
        mode: 'update',
        scope: stepKeys(def),
      });
      if (!res.report) {
        await i.editReply({ embeds: [warn(ctx, 'Setup blocked', res.plan.blockers.join('\n'))] });
        return;
      }
      if (res.report.status !== 'completed') {
        await i.editReply({
          embeds: [
            warn(
              ctx,
              'Setup stopped',
              `Step \`${res.report.failed?.step}\` failed: ${res.report.failed?.error}\nFix the cause and run the command again — it resumes safely.`,
            ),
          ],
        });
        return;
      }
      lines.push(
        `Provisioning: ${
          Object.entries(res.report.counts)
            .map(([k, v]) => `${v} ${k}`)
            .join(', ') || 'nothing to change'
        }`,
      );
    }
    const seeded = ctx.community.seed(i.guildId);
    lines.push(`Data: ${seeded.providers} provider(s), ${seeded.sources} recruitment source(s) seeded`);
    if (def.init.length) {
      const gw = new DiscordInitGateway(i.guild);
      let created = 0;
      let updated = 0;
      const failed: string[] = [];
      for (const key of def.init) {
        const chId = ctx.store.channelId(i.guildId, key);
        if (!chId) continue;
        const p = await ctx.init.plan(gw, 'channel', { channelId: chId });
        const r = await ctx.init.execute(gw, p, i.user.id);
        created += r.created;
        updated += r.updated;
        failed.push(...r.failed.map((f) => `${f.key}: ${f.error}`));
      }
      lines.push(
        `Channel guides: ${created} published, ${updated} updated${failed.length ? ` · ${failed.length} failed (${failed[0]})` : ''}`,
      );
    }
    if (scope === 'utilities' || scope === 'promotion') {
      const d = await ctx.community.refreshDashboard(i.guildId, { create: true });
      lines.push(`Bump dashboard: ${d}`);
    }
    if (scope === 'utilities' || scope === 'growth') {
      const synced = await ctx.community.syncInvites(i.guild);
      const cur = await ctx.community.counts(i.guild);
      ctx.community.growth.snapshot(i.guildId, cur.members, cur.verified, ctx.community.tz);
      ctx.community.growth.reachMilestones(
        i.guildId,
        cur.members,
        ctx.settings.get(i.guildId).community.growth.milestones,
      );
      ctx.scheduler.ensure(i.guildId, 'community:daily', '5 0 * * *', ctx.community.tz);
      lines.push(
        `Growth: invites ${synced ? 'synchronised' : 'not readable (needs Manage Server)'} · first snapshot ${cur.members} members · daily reports scheduled`,
      );
    }
    audit(ctx, i.guildId, i.user.id, `setup.${scope}`, { lines });
    const e = ok(ctx, `◈ ${def.title} READY`, lines.map((l) => `• ${l}`).join('\n'));
    await i.editReply({ embeds: [e] });
    await logTo(ctx, i.guildId, 'bot-status', e);
  });
}
