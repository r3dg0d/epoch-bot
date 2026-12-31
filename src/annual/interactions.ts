import {
  MessageFlags,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type RepliableInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { ParsedId } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { replyError } from '../commands/util.js';
import { featureEnabled } from '../features/permissions.js';
import { edition, editionYears, type Edition, type Prediction } from './data.js';
import { AnnualStore } from './store.js';
import {
  decodeFilter,
  exactModal,
  listView,
  parsePercent,
  predictionView,
  select,
  statsView,
  type View,
} from './views.js';

const PAUSED = 'Forecasts are paused in this server.';

/** Answer privately. From a private card, update it in place; from a public message, open a new private reply. */
export async function show(i: RepliableInteraction<'cached'>, v: View) {
  const payload = { embeds: v.embeds, components: v.components, allowedMentions: { parse: [] as [] } };
  if (i.isMessageComponent() || (i.isModalSubmit() && i.isFromMessage())) {
    if (i.message?.flags.has(MessageFlags.Ephemeral)) return i.update(payload);
  }
  return i.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

/** The next question the member has not answered: highlights first, then the rest in order. */
export function nextUnanswered(
  s: AnnualStore,
  e: Edition,
  guild: string,
  user: string,
  after?: string,
): Prediction | null {
  const done = s.answered(guild, e.year, user);
  const highlights = e.highlights.map((id) => e.byId.get(id)!);
  const order = [...highlights, ...e.predictions.filter((p) => !e.highlights.includes(p.id))];
  const at = order.findIndex((p) => p.id === after) + 1;
  return (
    [...order.slice(at), ...order.slice(0, at)].find(
      (p) => p.id !== after && !done.has(p.id) && s.isOpen(guild, e, p),
    ) ?? null
  );
}
export const randomPrediction = (e: Edition, rnd = Math.random) =>
  e.predictions[Math.floor(rnd() * e.predictions.length)]!;

function target(ref: string | undefined): { e: Edition; p: Prediction } | null {
  const m = /^(\d{4})-([A-Z]{3}-\d{3})$/.exec(ref ?? '');
  if (!m || !editionYears().includes(Number(m[1]))) return null;
  const e = edition(Number(m[1]));
  const p = e.byId.get(m[2]!);
  return p ? { e, p } : null;
}
const yearOf = (v: string | undefined) =>
  v && editionYears().includes(Number(v)) ? edition(Number(v)) : null;

/** Save one forecast with rate limiting. Returns the message to show on success. */
export function save(
  ctx: AppContext,
  s: AnnualStore,
  e: Edition,
  p: Prediction,
  guild: string,
  user: string,
  value: number,
) {
  if (!ctx.limiter.hit(`annual:${guild}:${user}`, 150, 3_600_000).ok)
    return { error: 'You are forecasting very quickly. Take a break and try again later.' };
  const before = s.mine(guild, e.year, user, p.id);
  const error = s.submit(guild, e, p, user, value);
  if (error) return { error };
  return {
    notice:
      before?.probability === value
        ? 'That was already your forecast. Nothing changed.'
        : before
          ? '✓ Forecast updated. Your earlier number stays in your history.'
          : '✓ Forecast saved. You can change it until the question closes.',
  };
}

export async function handleAnnualButton(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  c: ParsedId,
): Promise<unknown> {
  if (!featureEnabled(ctx.db, i.guildId, 'forecasts')) return replyError(ctx, i, PAUSED);
  if (!ctx.limiter.hit(`annual-ui:${i.guildId}:${i.user.id}`, 60, 60_000).ok)
    return replyError(ctx, i, 'Too many clicks. Wait a minute.');
  const s = new AnnualStore(ctx.db);
  const g = i.guildId;
  const u = i.user.id;
  if (c.action === 'vote' || c.action === 'exact') {
    const t = target(c.args[0]);
    if (!t) return replyError(ctx, i, 'Unknown prediction.');
    if (c.action === 'exact') {
      if (!s.isOpen(g, t.e, t.p)) return replyError(ctx, i, `Forecasting on ${t.p.id} is closed.`);
      return i.showModal(exactModal(t.e, t.p));
    }
    const value = parsePercent(c.args[1] ?? '');
    if (value === null) return replyError(ctx, i, 'Unknown control.');
    const r = save(ctx, s, t.e, t.p, g, u, value);
    if (r.error) return replyError(ctx, i, r.error);
    return show(i, predictionView(s, t.e, t.p, g, u, r.notice));
  }
  const e = yearOf(c.args[0]);
  if (!e) return replyError(ctx, i, 'That forecast edition is not available.');
  switch (c.action) {
    case 'start': {
      const p = nextUnanswered(s, e, g, u, c.args[1]);
      if (!p) return replyError(ctx, i, 'You have answered every open prediction. See `/forecast compare`.');
      const done = s.answered(g, e.year, u).size;
      return show(
        i,
        predictionView(
          s,
          e,
          p,
          g,
          u,
          `You have forecast ${done} of ${e.predictions.length}. How likely is this one?`,
        ),
      );
    }
    case 'random':
      return show(i, predictionView(s, e, randomPrediction(e), g, u));
    case 'stats':
      return show(i, statsView(s, e, g));
    case 'page': {
      const f = decodeFilter(c.args[1] ?? '');
      const items = select(e, s.statuses(g, e.year), f);
      return show(i, listView(s, e, g, u, items, Number(c.args[2]) || 0, `Browse the ${e.title}`, f));
    }
  }
  return replyError(ctx, i, 'Unknown control.');
}

export async function handleAnnualSelect(
  ctx: AppContext,
  i: StringSelectMenuInteraction<'cached'>,
  c: ParsedId,
): Promise<unknown> {
  if (!featureEnabled(ctx.db, i.guildId, 'forecasts')) return replyError(ctx, i, PAUSED);
  const t = c.action === 'pick' ? target(`${c.args[0]}-${i.values[0]}`) : null;
  if (!t) return replyError(ctx, i, 'Unknown prediction.');
  // A new private card, so the list stays open for the next pick.
  const v = predictionView(new AnnualStore(ctx.db), t.e, t.p, i.guildId, i.user.id);
  return i.reply({
    embeds: v.embeds,
    components: v.components,
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

export async function handleAnnualModal(
  ctx: AppContext,
  i: ModalSubmitInteraction<'cached'>,
  c: ParsedId,
): Promise<unknown> {
  if (!featureEnabled(ctx.db, i.guildId, 'forecasts')) return replyError(ctx, i, PAUSED);
  const t = c.action === 'modal' ? target(c.args[0]) : null;
  if (!t) return replyError(ctx, i, 'Unknown prediction.');
  const value = parsePercent(i.fields.getTextInputValue('probability'));
  if (value === null) return replyError(ctx, i, 'Enter a number from 0 to 100, for example `35` or `35.5%`.');
  const s = new AnnualStore(ctx.db);
  const r = save(ctx, s, t.e, t.p, i.guildId, i.user.id, value);
  if (r.error) return replyError(ctx, i, r.error);
  return show(i, predictionView(s, t.e, t.p, i.guildId, i.user.id, r.notice));
}
