import type { Guild } from 'discord.js';
import { logTo, ok } from '../commands/util.js';
import type { AppContext } from '../context.js';
import { DiscordInitGateway } from '../discord/initGateway.js';

const timers = new Map<string, NodeJS.Timeout>();

/**
 * Debounced background refresh of already-initialized messages after the server changes (emoji set
 * changed → re-render emoji markup; channels changed → regenerate the server guide). Only edits
 * existing managed messages whose rendered content actually changed — never creates or deletes.
 */
export function scheduleRefresh(
  ctx: AppContext,
  guild: Guild,
  only: string[] | null,
  reason: string,
  delayMs = 90_000,
) {
  if (!ctx.init.isInitialized(guild.id)) return;
  const key = `${guild.id}:${only?.join(',') ?? '*'}`;
  clearTimeout(timers.get(key));
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      void ctx.mutex
        .run(`init:${guild.id}`, async () => {
          const gw = new DiscordInitGateway(guild);
          const plan = await ctx.init.plan(gw, 'refresh');
          plan.items = plan.items.filter(
            (i) => i.action === 'update' && (!only || only.includes(i.template.key)),
          );
          if (!plan.items.length) return;
          const r = await ctx.init.execute(gw, plan, null);
          ctx.log.info(
            { guildId: guild.id, reason, updated: r.updated, failed: r.failed.length },
            'initialization auto-refresh',
          );
          await logTo(
            ctx,
            guild.id,
            'bot-status',
            ok(
              ctx,
              'Channel messages refreshed',
              `${reason}: ${r.updated} message(s) updated${r.failed.length ? `, ${r.failed.length} failed` : ''}.`,
            ),
          );
        })
        .catch((err: unknown) =>
          ctx.log.warn({ err: (err as Error).message, guildId: guild.id }, 'auto-refresh failed'),
        );
    }, delayMs).unref(),
  );
}
