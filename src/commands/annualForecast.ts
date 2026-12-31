import type { SlashCommandSubcommandBuilder } from 'discord.js';
import { currentEdition, search } from '../annual/data.js';
import { nextUnanswered, randomPrediction, save, show } from '../annual/interactions.js';
import { AnnualStore, STATUSES, STATUS_LABEL, type Status } from '../annual/store.js';
import {
  compareView,
  leaderboardView,
  listView,
  parsePercent,
  predictionView,
  resultsView,
  select,
  SORTS,
  statsView,
} from '../annual/views.js';
import { slash, str, sub } from '../features/commandOptions.js';
import { featureEnabled } from '../features/permissions.js';
import { field, sanitizeInline, truncate } from '../services/embeds.js';
import { make } from './assistant.js';
import type { Command } from './types.js';
import { audit, ok, reply, replyError } from './util.js';

/** Open-ended SI forecasts keep the behaviour of the old single `/forecast question` command. */
const ask = make('forecast', 'Structured forecast with scenarios', 'question', 'What should be forecast?');

const e0 = currentEdition();
const b = slash('forecast', `Explore the founders’ ${e0.year} forecast and make your own predictions`);
type S = SlashCommandSubcommandBuilder;
const choose = (s: S, name: string, description: string, values: [string, string][], required = false) =>
  s.addStringOption((o) =>
    o
      .setName(name)
      .setDescription(description)
      .setRequired(required)
      .addChoices(...values.map(([label, value]) => ({ name: label, value }))),
  );
const category = (s: S, required = false) =>
  choose(
    s,
    'category',
    'Topic',
    e0.categories.map((c) => [c.name, c.key]),
    required,
  );
const founder = (s: S, required = false) =>
  choose(
    s,
    'founder',
    'Whose predictions',
    e0.founders.map((f) => [f.name, f.key]),
    required,
  );
const sort = (s: S) =>
  choose(
    s,
    'sort',
    'Order',
    Object.entries(SORTS).map(([k, v]) => [v, k]),
  );
const id = (s: S) =>
  s.addStringOption((o) =>
    o
      .setName('prediction')
      .setDescription('ID or words from the title')
      .setRequired(true)
      .setAutocomplete(true)
      .setMaxLength(100),
  );

sub(b, 'browse', 'Browse the founders’ predictions', (s) => {
  category(s);
  founder(s);
  choose(
    s,
    'status',
    'Status',
    STATUSES.map((x) => [STATUS_LABEL[x], x]),
  );
  sort(s);
});
sub(b, 'category', 'Browse one topic', (s) => {
  category(s, true);
  sort(s);
});
sub(b, 'founder', 'Browse one founder’s predictions', (s) => {
  founder(s, true);
  sort(s);
});
sub(b, 'search', 'Search every prediction', (s) => str(s, 'words', 'Words to look for', 100));
sub(b, 'view', 'Open one prediction', id);
sub(b, 'random', 'Open a random prediction');
sub(b, 'predict', 'Submit your own probabilities', (s) =>
  s
    .addStringOption((o) =>
      o
        .setName('prediction')
        .setDescription('ID or words from the title (default: your next one)')
        .setAutocomplete(true)
        .setMaxLength(100),
    )
    .addNumberOption((o) =>
      o.setName('probability').setDescription('Your probability in percent').setMinValue(0).setMaxValue(100),
    )
    .addBooleanOption((o) =>
      o.setName('anonymous').setDescription('Hide your name on the leaderboard from now on'),
    ),
);
sub(b, 'compare', 'See where you disagree with the founders');
sub(b, 'leaderboard', 'Most accurate forecasters');
sub(b, 'results', 'Verified outcomes and founder scores');
sub(b, 'stats', 'Numbers behind the forecast');
sub(b, 'ask', 'Ask EPOCH for a structured forecast on any question', (s) =>
  str(s, 'question', 'What should be forecast?', 1500),
);
sub(b, 'review', '[Staff] Predictions to verify and unverified leads', (s) =>
  s.addStringOption((o) =>
    o.setName('prediction').setDescription('Only this one').setAutocomplete(true).setMaxLength(100),
  ),
);
sub(b, 'evidence', '[Staff] Attach a public source to a prediction', (s) => {
  id(s);
  str(s, 'url', 'https link', 500);
  str(s, 'title', 'What the source shows', 200);
});
sub(b, 'resolve', '[Founders] Record an outcome', (s) => {
  id(s);
  choose(
    s,
    'status',
    'Outcome',
    STATUSES.map((x) => [STATUS_LABEL[x], x]),
    true,
  );
  str(s, 'reason', 'Public explanation', 600);
  str(s, 'source', 'https link to the evidence', 500, false);
  str(s, 'event-date', 'When it happened (YYYY-MM-DD); later member forecasts are not scored', 10, false);
});

const httpsUrl = (raw: string | null) => {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !/[()\s<>]/.test(raw) ? u.href : null;
  } catch {
    return null;
  }
};

export const annualForecastCommand: Command = {
  data: b.toJSON(),
  async autocomplete(_ctx, i) {
    const e = currentEdition();
    const q = i.options.getFocused().trim();
    const hits = q ? search(e, q) : e.highlights.map((x) => e.byId.get(x)!);
    await i.respond(
      hits.slice(0, 25).map((p) => ({ name: truncate(`${p.id} · ${p.title}`, 100), value: p.id })),
    );
  },
  async execute(ctx, i, who) {
    const name = i.options.getSubcommand();
    if (name === 'ask') return ask.execute(ctx, i, who);
    if (!featureEnabled(ctx.db, i.guildId, 'forecasts'))
      return replyError(ctx, i, 'Forecasts are paused in this server.');
    const e = currentEdition();
    const s = new AnnualStore(ctx.db);
    const g = i.guildId;
    const u = i.user.id;
    const o = i.options;
    const pick = () => {
      const raw = (o.getString('prediction') ?? '').trim();
      return e.byId.get(raw.toUpperCase()) ?? search(e, raw)[0];
    };
    switch (name) {
      case 'browse':
      case 'category':
      case 'founder': {
        const get = (k: string, on: boolean) => (on ? o.getString(k) : null);
        const f = {
          category: get('category', name !== 'founder'),
          founder: get('founder', name !== 'category'),
          status: get('status', name === 'browse'),
          sort: o.getString('sort'),
        };
        const heading =
          name === 'category'
            ? e.categoryNames.get(f.category!)!
            : name === 'founder'
              ? `${e.founders.find((x) => x.key === f.founder)!.name}’s predictions`
              : `Browse the ${e.title}`;
        return show(i, listView(s, e, g, u, select(e, s.statuses(g, e.year), f), 0, heading, f));
      }
      case 'search': {
        const q = o.getString('words', true);
        return show(i, listView(s, e, g, u, search(e, q), 0, `Search: ${sanitizeInline(q)}`));
      }
      case 'random':
        return show(i, predictionView(s, e, randomPrediction(e), g, u));
      case 'stats':
        return show(i, statsView(s, e, g));
      case 'results':
        return show(i, resultsView(s, e, g));
      case 'leaderboard':
        return show(i, leaderboardView(s, e, g, u));
      case 'compare':
        return show(i, compareView(s, e, g, u));
      case 'view': {
        const p = pick();
        return p ? show(i, predictionView(s, e, p, g, u)) : replyError(ctx, i, 'No prediction matches that.');
      }
      case 'predict': {
        const anonymous = o.getBoolean('anonymous');
        if (anonymous !== null) s.setAnonymous(g, u, anonymous);
        const p = o.getString('prediction') ? pick() : nextUnanswered(s, e, g, u);
        if (!p)
          return replyError(
            ctx,
            i,
            o.getString('prediction')
              ? 'No prediction matches that.'
              : 'You have answered every open prediction.',
          );
        const value = o.getNumber('probability');
        if (value === null) return show(i, predictionView(s, e, p, g, u, 'How likely is this?'));
        if (!o.getString('prediction'))
          return replyError(ctx, i, 'Choose which prediction this probability is for.');
        const r = save(ctx, s, e, p, g, u, parsePercent(value.toFixed(1))!);
        return r.error ? replyError(ctx, i, r.error) : show(i, predictionView(s, e, p, g, u, r.notice));
      }
      case 'review': {
        const p = o.getString('prediction') ? pick() : undefined;
        const waiting = [...s.statuses(g, e.year).values()].filter(
          (r) => r.status === 'under_review' && (!p || r.prediction_id === p.id),
        );
        const leads = s.evidence(g, e.year, 'lead', p?.id, 10);
        const embed = ok(
          ctx,
          'Forecast review',
          waiting.length
            ? waiting
                .slice(0, 15)
                .map((r) => `**${r.prediction_id}** · ${e.byId.get(r.prediction_id)?.title ?? ''}`)
                .join('\n')
            : 'Nothing is waiting for a decision.',
        );
        field(
          embed,
          'Unverified leads (news that may be relevant)',
          leads
            .map((l) => `${l.prediction_id} · [${truncate(sanitizeInline(l.title), 70)}](${l.url})`)
            .join('\n'),
        );
        return reply(i, embed);
      }
      case 'evidence': {
        const p = pick();
        const url = httpsUrl(o.getString('url', true));
        if (!p) return replyError(ctx, i, 'No prediction matches that.');
        if (!url) return replyError(ctx, i, 'Use a public https link.');
        const title = o.getString('title', true);
        if (!s.addEvidence(g, e.year, p.id, { kind: 'evidence', url, title, by: u }))
          return replyError(ctx, i, 'That source is already attached.');
        audit(ctx, g, u, 'annual.evidence', { prediction: p.id, url });
        return reply(i, ok(ctx, 'Evidence attached', `${p.id} · ${p.title}`));
      }
      case 'resolve': {
        const p = pick();
        if (!p) return replyError(ctx, i, 'No prediction matches that.');
        const rawSource = o.getString('source');
        const source = httpsUrl(rawSource);
        if (rawSource && !source) return replyError(ctx, i, 'Use a public https link as the source.');
        const date = o.getString('event-date');
        const at = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
        if (date && Number.isNaN(at)) return replyError(ctx, i, 'Write the event date as YYYY-MM-DD.');
        const status = o.getString('status', true) as Status;
        const error = s.resolve(g, e, p, {
          status,
          reason: o.getString('reason', true),
          source,
          occurredAt: date ? at : null,
          actor: u,
        });
        if (error) return replyError(ctx, i, error);
        audit(ctx, g, u, 'annual.resolve', { prediction: p.id, status, source });
        return reply(
          i,
          ok(ctx, `${p.id}: ${STATUS_LABEL[status]}`, `${p.title}\nRecorded in the public history.`),
        );
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};
