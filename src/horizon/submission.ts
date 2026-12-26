/**
 * The guided entry form. Discord modals hold five inputs, so an entry is four short steps plus a field
 * menu. Each step is saved to the database as soon as it is sent; nothing becomes an entry until the
 * member presses Submit, and pressing it again after changes files a new revision.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type MessageActionRowComponentBuilder,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { audit, ok, replyError } from '../commands/util.js';
import { CID, type ParsedId } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { sanitizeInline, truncate } from '../services/embeds.js';
import { when } from './messages.js';
import {
  ENTRY_LIMITS,
  FIELDS,
  HorizonError,
  HorizonStore,
  MILESTONE_LIMIT,
  MILESTONE_OFFSETS,
  checkDraft,
  dates,
  editionYear,
  phase,
  type Draft,
  type DraftKey,
} from './model.js';
import { lanes, syncEntry, visibleTo, type Lanes } from './service.js';

type Input = { key: DraftKey; label: string; max: number; short?: boolean; hint?: string };
interface Step {
  name: string;
  inputs: Input[];
}

export function formSteps(year: number): Step[] {
  const L = ENTRY_LIMITS;
  return [
    {
      name: 'Discovery',
      inputs: [
        {
          key: 'title',
          label: 'Technology or discovery',
          max: L.title,
          short: true,
          hint: 'Be specific: a mechanism, material, experiment or method',
        },
        {
          key: 'current',
          label: `Current state in ${year}`,
          max: L.current,
          hint: 'What has actually been demonstrated so far?',
        },
        {
          key: 'breakthrough',
          label: 'The breakthrough',
          max: L.breakthrough,
          hint: 'Why is this unusual, important or overlooked?',
        },
      ],
    },
    {
      name: 'Forecast',
      inputs: [
        {
          key: 'future',
          label: `The world of ${year + 30}`,
          max: L.future,
          hint: 'What could be different because of it?',
        },
        {
          key: 'impact',
          label: 'Civilizational impact',
          max: L.impact,
          hint: 'Economics, society, medicine, industry, intelligence or daily life',
        },
        {
          key: 'limitations',
          label: 'Bottlenecks and limitations',
          max: L.limitations,
          hint: 'What has to happen, and what could stop it?',
        },
        {
          key: 'confidence',
          label: 'Confidence in your main prediction (0–100%)',
          max: 4,
          short: true,
          hint: 'For example 35',
        },
      ],
    },
    {
      name: 'Timeline',
      inputs: MILESTONE_OFFSETS.map((offset, i) => ({
        key: `m${i}` as DraftKey,
        label: `By ${year + offset} (${offset} years)`,
        max: MILESTONE_LIMIT,
        hint: 'What do you expect to exist or be true by then?',
      })),
    },
    {
      name: 'Evidence',
      inputs: [
        {
          key: 'sources',
          label: 'At least two source links',
          max: L.sources,
          hint: 'Papers, universities, labs or demonstrations, one per line',
        },
        {
          key: 'aiDisclosure',
          label: 'How did you use AI?',
          max: L.aiDisclosure,
          hint: 'For example “None” or “Used it to find papers; the analysis is mine”',
        },
        {
          key: 'supporting',
          label: 'Supporting links (optional)',
          max: L.supporting,
          hint: 'Images, videos or diagrams. You can also post them in your thread',
        },
      ],
    },
  ];
}

type FormInteraction =
  | ButtonInteraction<'cached'>
  | StringSelectMenuInteraction<'cached'>
  | ModalSubmitInteraction<'cached'>
  | ChatInputCommandInteraction<'cached'>;

export function submissionPanel(ctx: AppContext, i: FormInteraction, notice?: string) {
  const store = new HorizonStore(ctx.db);
  const year = editionYear(Date.now());
  const draft = store.draft(i.guildId, i.user.id);
  const entry = store.own(i.guildId, year, i.user.id);
  const { problems } = checkDraft(draft, year);
  const started = Object.values(draft).some(Boolean);
  const steps = formSteps(year);
  const filled = (s: Step) => s.inputs.every((x) => x.key === 'supporting' || !!draft[x.key]);
  const embed = ok(
    ctx,
    entry ? `Revise entry #${entry.id}` : `Your Horizon Challenge ${year} entry`,
    [
      notice,
      draft.title ? `**${sanitizeInline(draft.title)}**` : undefined,
      `Fill in the four steps in any order and choose a field. Each step is saved as you go, so you can close this and return with \`/horizon submit\`.`,
      [
        `${draft.field ? '✅' : '▫️'} Field${draft.field ? `: ${sanitizeInline(draft.field)}` : ''}`,
        ...steps.map((s) => `${filled(s) ? '✅' : '▫️'} ${s.name}`),
      ].join('\n'),
      problems.length === 0
        ? '**Ready to submit.**'
        : started
          ? `**Still needed**\n${problems.map((x) => `• ${x}`).join('\n')}`
          : undefined,
      entry ? 'Your accepted entry stays as it is until you press **Submit revision**.' : undefined,
      `Submissions close ${when(dates(year).submissionsClose)}.`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  const field = new StringSelectMenuBuilder()
    .setCustomId(CID.horizonField)
    .setPlaceholder('Scientific or engineering field')
    .addOptions(FIELDS.map((f) => ({ label: f, value: f, default: f === draft.field })));
  const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(field),
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      steps.map((s, n) =>
        new ButtonBuilder()
          .setCustomId(CID.horizonStep(n))
          .setLabel(`${n + 1}. ${s.name}`)
          .setStyle(filled(s) ? ButtonStyle.Secondary : ButtonStyle.Primary),
      ),
    ),
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CID.horizonSubmit)
        .setLabel(entry ? 'Submit revision' : 'Submit entry')
        .setStyle(ButtonStyle.Success)
        .setDisabled(problems.length > 0),
      new ButtonBuilder()
        .setCustomId(CID.horizonDiscard)
        .setLabel('Discard draft')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!started),
    ),
  ];
  return { embeds: [embed], components, allowedMentions: { parse: [] as [] } };
}

/** Same gate for every step: the channels are visible to this member and submissions are open. */
function gate(ctx: AppContext, i: FormInteraction): Lanes {
  const l = lanes(i.guild);
  if (!l || i.user.bot || !visibleTo(l, i.member, 'research-submissions'))
    throw new HorizonError('The Horizon Challenge is not available to you here.');
  const year = editionYear(Date.now());
  const d = dates(year);
  const p = phase(year, Date.now());
  if (p === 'teaser') throw new HorizonError(`Submissions open ${when(d.launch)}.`);
  if (p !== 'submissions') throw new HorizonError('Submissions are closed.');
  if (new HorizonStore(ctx.db).ensure(i.guildId, year).paused)
    throw new HorizonError('The Horizon Challenge is paused by an administrator.');
  return l;
}
async function guarded(ctx: AppContext, i: FormInteraction, run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof HorizonError)) throw err;
    // Keep the panel: replace nothing on screen, answer privately beside it.
    if (i.isMessageComponent() || i.isModalSubmit()) {
      const body = {
        content: truncate(`⚠️ ${err.message}`, 1900),
        flags: MessageFlags.Ephemeral as const,
        allowedMentions: { parse: [] as [] },
      };
      return i.deferred || i.replied ? i.followUp(body) : i.reply(body);
    }
    return replyError(ctx, i, err.message);
  }
}

export const openSubmission = (ctx: AppContext, i: ChatInputCommandInteraction<'cached'>) =>
  guarded(ctx, i, () => {
    gate(ctx, i);
    return i.reply({ ...submissionPanel(ctx, i), flags: MessageFlags.Ephemeral });
  });

export const handleHorizonSelect = (ctx: AppContext, i: StringSelectMenuInteraction<'cached'>) =>
  guarded(ctx, i, () => {
    gate(ctx, i);
    new HorizonStore(ctx.db).saveDraft(i.guildId, i.user.id, { field: i.values[0] ?? '' });
    return i.update(submissionPanel(ctx, i));
  });

export const handleHorizonButton = (ctx: AppContext, i: ButtonInteraction<'cached'>, p: ParsedId) =>
  guarded(ctx, i, async () => {
    const l = gate(ctx, i);
    const store = new HorizonStore(ctx.db);
    if (p.action === 'step') {
      const n = Number(p.args[0]);
      const step = formSteps(editionYear(Date.now()))[n];
      if (!step) throw new HorizonError('Unknown form step.');
      const draft = store.draft(i.guildId, i.user.id);
      return i.showModal(
        new ModalBuilder()
          .setCustomId(CID.horizonModal(n))
          .setTitle(`${n + 1}. ${step.name}`)
          .addComponents(
            step.inputs.map((x) => {
              // Optional here so a half-finished step can still be saved; submission checks everything.
              const input = new TextInputBuilder()
                .setCustomId(x.key)
                .setLabel(x.label)
                .setStyle(x.short ? TextInputStyle.Short : TextInputStyle.Paragraph)
                .setMaxLength(x.max)
                .setRequired(false);
              if (x.hint) input.setPlaceholder(x.hint);
              const saved = draft[x.key]?.slice(0, x.max);
              if (saved) input.setValue(saved);
              return new ActionRowBuilder<TextInputBuilder>().addComponents(input);
            }),
          ),
      );
    }
    if (p.action === 'discard') {
      store.discardDraft(i.guildId, i.user.id);
      return i.update(submissionPanel(ctx, i, 'Draft discarded.'));
    }
    if (p.action !== 'submit') throw new HorizonError('Unknown control.');
    if (!ctx.limiter.hit(`horizon-submit:${i.guildId}:${i.user.id}`, 10, 600_000).ok)
      throw new HorizonError(
        'You are submitting very quickly. Your draft is saved; try again in a few minutes.',
      );
    // Accept before anything slow, so a click made in time counts even if Discord is slow.
    const e = store.submit(i.guildId, i.user.id);
    audit(ctx, i.guildId, i.user.id, 'horizon.submit', { entryId: e.id, year: e.year, revision: e.revision });
    await i.deferUpdate();
    const url = await syncEntry(ctx, store, l, e.id).catch((err: unknown) => {
      ctx.log.warn(
        { guildId: i.guildId, entryId: e.id, err: (err as Error).message },
        'Horizon entry stored; its forum thread will be retried',
      );
      return null;
    });
    return i.editReply({
      embeds: [
        ok(
          ctx,
          e.revision === 1 ? `Entry #${e.id} accepted` : `Entry #${e.id} · revision ${e.revision} accepted`,
          `${url ? `[Open your entry](${url}). Add images, papers or videos as replies there.` : 'Your entry is stored. Its forum thread will appear shortly.'}\n\nRevise it with \`/horizon submit\` until ${when(dates(e.year).submissionsClose)}.`,
        ),
      ],
      components: [],
      allowedMentions: { parse: [] },
    });
  });

export const handleHorizonModal = (ctx: AppContext, i: ModalSubmitInteraction<'cached'>, p: ParsedId) =>
  guarded(ctx, i, () => {
    gate(ctx, i);
    const step = formSteps(editionYear(Date.now()))[Number(p.args[0])];
    if (p.action !== 'modal' || !step) throw new HorizonError('Unknown form step.');
    const part: Draft = {};
    for (const x of step.inputs) part[x.key] = i.fields.getTextInputValue(x.key);
    new HorizonStore(ctx.db).saveDraft(i.guildId, i.user.id, part);
    const panel = submissionPanel(ctx, i, `Saved step ${Number(p.args[0]) + 1}.`);
    return i.isFromMessage() ? i.update(panel) : i.reply({ ...panel, flags: MessageFlags.Ephemeral });
  });
