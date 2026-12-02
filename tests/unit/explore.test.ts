import { existsSync, statSync } from 'node:fs';
import {
  ApplicationCommandOptionType,
  ComponentType,
  MessageFlags,
  MessageFlagsBitField,
  type APIActionRowComponent,
  type APIComponentInMessageActionRow,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { COMMAND_MAP } from '../../src/commands/index.js';
import { parseCustomId } from '../../src/components/ids.js';
import { handleButton, handleSelect } from '../../src/components/router.js';
import type { AppContext } from '../../src/context.js';
import { ART, isArtKey } from '../../src/explore/art.js';
import { autocompleteChoices, resolveSelection } from '../../src/explore/catalog.js';
import { CATALOGS, artPath, getPage, pagePayload, resolveTarget } from '../../src/explore/discord.js';
import { evidenceCatalog } from '../../src/explore/evidence.js';
import { CASES } from '../../src/explore/evidence/cases.js';
import { SKILLS } from '../../src/explore/evidence/types.js';
import { allPlans, available, bestByCondition, spent } from '../../src/explore/fork/engine.js';
import { forkCatalog, harborOutcomes, scenarios } from '../../src/explore/futureFork.js';
import { lineageCatalog, resolveEdge } from '../../src/explore/lineage.js';
import { TREES } from '../../src/explore/lineage/trees.js';
import { COLLECTIONS } from '../../src/explore/lineage/types.js';
import { museumCatalog } from '../../src/explore/museum.js';
import { EXHIBITS } from '../../src/explore/museum/exhibits.js';
import { GALLERIES } from '../../src/explore/museum/types.js';
import { LIMITS, embedSize } from '../../src/services/embeds.js';
import { testConfig } from '../helpers/env.js';

/** Discord snowflakes are at most 20 digits; the longest owner gives the tightest custom-ID budget. */
const owner = '12345678901234567890';
const HOMES = ['f0', 'e1', 'l1', 'm1'];
const LINK = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;

type Row = APIActionRowComponent<APIComponentInMessageActionRow>;

/** Render every page reachable from the four slash entry points and check it against Discord's limits. */
function walk() {
  const seen = new Set<string>();
  const queue = [...HOMES];
  const problems: string[] = [];
  const files = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const page = getPage(id);
    if (!page) {
      problems.push(`missing page ${id}`);
      continue;
    }
    const payload = pagePayload(owner, id, page);
    const embed = payload.embeds[0]!;
    const json = embed.toJSON();
    if (embedSize(embed) > LIMITS.total) problems.push(`${id}: embed ${embedSize(embed)} chars`);
    if ((json.title?.length ?? 0) > LIMITS.title) problems.push(`${id}: title too long`);
    if ((json.description?.length ?? 0) > LIMITS.description) problems.push(`${id}: description too long`);
    if ((json.fields?.length ?? 0) > LIMITS.fields) problems.push(`${id}: too many fields`);
    for (const f of json.fields ?? []) {
      if (!f.value.trim() || f.value.length > LIMITS.fieldValue)
        problems.push(`${id}: field "${f.name}" ${f.value.length}`);
      if (f.name.length > LIMITS.fieldName) problems.push(`${id}: field name too long`);
    }
    if ((json.footer?.text.length ?? 0) > LIMITS.footer) problems.push(`${id}: footer too long`);
    if (payload.components.length > 5) problems.push(`${id}: ${payload.components.length} rows`);
    const ids = new Set<string>();
    for (const row of payload.components.map((r) => r.toJSON() as Row)) {
      if (row.components.length > 5) problems.push(`${id}: row with ${row.components.length}`);
      for (const c of row.components) {
        const customId = 'custom_id' in c ? c.custom_id : '';
        if (ids.has(customId)) problems.push(`${id}: duplicate control ${customId}`);
        ids.add(customId);
        const parsed = parseCustomId(customId);
        if (!parsed) problems.push(`${id}: unparseable ${customId} (${customId.length})`);
        if (c.type === ComponentType.Button) {
          if (!('label' in c) || !c.label || c.label.length > 80) problems.push(`${id}: bad label`);
          const target = parsed?.args[2] ?? '';
          queue.push(target);
          if (CATALOGS.some((cat) => cat.surprise === target || cat.resume === target)) seen.add(target);
        } else if (c.type === ComponentType.StringSelect) {
          if (c.options.length > 25 || !c.options.length) problems.push(`${id}: ${c.options.length} options`);
          const values = new Set(c.options.map((o) => o.value));
          if (values.size !== c.options.length) problems.push(`${id}: duplicate menu values`);
          for (const o of c.options) {
            if (o.label.length > 100 || (o.description?.length ?? 0) > 100)
              problems.push(`${id}: menu option too long: ${o.label} / ${o.description}`);
            queue.push(o.value);
          }
        }
      }
    }
    if (page.art) {
      if (payload.files.length !== 1) problems.push(`${id}: art not attached`);
      else files.add(payload.files[0]!.name!);
    }
  }
  // Surprise aliases are resolved at click time, so they are not pages themselves.
  for (const c of CATALOGS) {
    seen.delete(c.surprise);
    seen.delete(c.resume);
  }
  return {
    seen,
    problems: problems.filter(
      (p) => !CATALOGS.some((c) => p === `missing page ${c.surprise}` || p === `missing page ${c.resume}`),
    ),
    files,
  };
}

const walked = walk();

describe('explore catalogs', () => {
  it('registers four commands with backward-compatible, autocompleted options', () => {
    const expected = {
      'future-fork': 'scenario',
      'evidence-detective': 'case',
      lineage: 'technology',
      'futures-museum': 'exhibit',
    };
    for (const [name, option] of Object.entries(expected)) {
      const data = COMMAND_MAP.get(name)!.data;
      const opt = data.options?.[0];
      expect(opt?.name).toBe(option);
      expect(opt?.type).toBe(ApplicationCommandOptionType.String);
      expect(opt && 'autocomplete' in opt && opt.autocomplete).toBe(true);
      expect(opt?.required ?? false).toBe(false);
    }
    // Option values used before the catalog grew still open the same entries.
    for (const [catalog, key, page] of [
      [evidenceCatalog, 'webb', 'e1-webb'],
      [evidenceCatalog, 'dart', 'e1-dart'],
      [evidenceCatalog, 'ligo', 'e1-ligo'],
      [lineageCatalog, 'solar-panels', 'l1-solar-panels'],
      [lineageCatalog, 'gps', 'l1-gps'],
      [museumCatalog, 'futurama', 'm1-futurama'],
      [museumCatalog, 'wheel', 'm1-wheel'],
      [museumCatalog, 'picturephone', 'm1-picturephone'],
    ] as const)
      expect(resolveSelection(catalog, key).page).toBe(page);
  });

  it('meets the release minimums with balanced collections', () => {
    expect(forkCatalog.entries.length).toBeGreaterThanOrEqual(12);
    expect(CASES.length).toBeGreaterThanOrEqual(48);
    expect(TREES.length).toBeGreaterThanOrEqual(30);
    expect(EXHIBITS.length).toBeGreaterThanOrEqual(48);
    for (const skill of Object.keys(SKILLS))
      expect(CASES.filter((c) => c.skill === skill).length).toBeGreaterThanOrEqual(5);
    for (const col of Object.keys(COLLECTIONS))
      expect(TREES.filter((t) => t.collection === col).length).toBeGreaterThanOrEqual(5);
    for (const g of Object.keys(GALLERIES))
      expect(EXHIBITS.filter((e) => e.gallery === g).length).toBeGreaterThanOrEqual(8);
    expect(CATALOGS.reduce((n, c) => n + c.entries.length, 0)).toBeGreaterThanOrEqual(138);
  });

  it('uses unique stable keys and page IDs across every catalog', () => {
    for (const c of CATALOGS) {
      const keys = c.entries.map((e) => e.key);
      expect(new Set(keys).size, c.name).toBe(keys.length);
      expect(keys.every((k) => /^[a-z0-9-]+$/.test(k) && k !== 'surprise')).toBe(true);
      for (const g of c.groups) expect(getPage(g.page), g.page).toBeDefined();
      expect(getPage(c.home)).toBeDefined();
      expect(getPage(c.startHere)).toBeDefined();
    }
    const pages = CATALOGS.flatMap((c) => c.entries.map((e) => e.page));
    expect(new Set(pages).size).toBe(pages.length);
  });

  it('reaches every entry from the slash entry points within Discord limits', () => {
    expect(walked.problems).toEqual([]);
    for (const c of CATALOGS) for (const e of c.entries) expect(walked.seen.has(e.page), e.page).toBe(true);
    expect(walked.seen.size).toBeGreaterThan(1100);
  });

  it('labels every source as an https link', () => {
    const bad: string[] = [];
    for (const id of walked.seen) {
      const page = getPage(id)!;
      const text = [page.description, ...(page.fields ?? []).map((f) => f.value)].join('\n');
      for (const m of text.matchAll(LINK)) if (!m[2]!.startsWith('https://')) bad.push(`${id}: ${m[2]}`);
    }
    expect(bad).toEqual([]);
  });

  it('packages every illustration with alt text and keeps files small', () => {
    for (const key of Object.keys(ART)) {
      expect(isArtKey(key)).toBe(true);
      const path = artPath(key as keyof typeof ART);
      expect(existsSync(path), path).toBe(true);
      expect(statSync(path).size).toBeLessThan(256_000);
      expect(ART[key as keyof typeof ART].alt.length).toBeGreaterThan(30);
    }
    expect(walked.files.size).toBe(Object.keys(ART).length);
  });
});

describe('Evidence Detective', () => {
  it('has a complete, varied answer key for every case', () => {
    const positions = [0, 0, 0];
    for (const c of CASES) {
      positions[c.correct]!++;
      expect(c.clues).toHaveLength(3);
      expect(c.answers).toHaveLength(3);
      expect(c.hint.length).toBeGreaterThan(20);
      expect(c.headline.url).toMatch(/^https:\/\//);
      expect(c.sources.length).toBeGreaterThan(0);
      expect(c.corrected.length).toBeGreaterThan(20);
      expect(c.decisive).toMatch(/\*\*/);
    }
    for (const n of positions) expect(n).toBeGreaterThanOrEqual(12);
    expect(new Set(CASES.map((c) => c.level)).size).toBe(3);
    expect(new Set(CASES.map((c) => c.field)).size).toBeGreaterThanOrEqual(7);
  });

  it('keeps solutions off the prompt and hint pages', () => {
    for (const c of CASES) {
      for (const id of [`e1-${c.key}`, `e1-${c.key}-h`]) {
        const page = getPage(id)!;
        const text = JSON.stringify(page);
        expect(text).not.toContain(c.corrected);
        expect(text).not.toContain(c.decisive);
        for (const a of c.answers) expect(text).not.toContain(a.far);
      }
      expect(JSON.stringify(getPage(`e1-${c.key}-h`))).toContain(c.hint);
      const letter = 'ABC'[c.correct]!;
      expect(getPage(`e1-${c.key}-${letter}`)?.title).toBe('Case solved');
      const wrong = 'ABC'[(c.correct + 1) % 3]!;
      expect(getPage(`e1-${c.key}-${wrong}`)?.description).toContain(`strongest conclusion is **${letter}.`);
    }
  });
});

describe('Technology Family Trees', () => {
  it('gives each tree sourced milestones, branches and resolvable labelled connections', () => {
    for (const tree of TREES) {
      const nodes = Object.entries(tree.nodes);
      expect(nodes.filter(([, n]) => n.links.length).length, tree.key).toBeGreaterThanOrEqual(5);
      expect(nodes.filter(([, n]) => n.branch).length, tree.key).toBeGreaterThanOrEqual(2);
      expect(
        tree.trunk.every((k) => tree.nodes[k] && !tree.nodes[k].branch),
        tree.key,
      ).toBe(true);
      for (const [key, n] of nodes) {
        expect(n.edges.length, `${tree.key}_${key}`).toBeGreaterThan(0);
        for (const e of n.edges) expect(resolveEdge(tree, e), `${tree.key}_${key} → ${e.to}`).toBeDefined();
        expect(n.links.join('')).toMatch(/\(https:\/\//);
      }
    }
    const crossLinks = TREES.flatMap((t) => Object.values(t.nodes).flatMap((n) => n.edges)).filter((e) =>
      e.to.includes('_'),
    );
    expect(crossLinks.length).toBeGreaterThanOrEqual(20);
    expect(
      resolveEdge(
        TREES.find((t) => t.key === 'gps')!,
        { to: 'atomic-clocks_cesium', kind: 'dependency', label: '' },
      ),
    ).toBeDefined();
  });

  it('keeps a route back to the overview from every milestone', () => {
    for (const tree of TREES)
      for (const key of Object.keys(tree.nodes))
        expect(getPage(`l1-${tree.key}_${key}`)?.actions.some((a) => a.target === `l1-${tree.key}`)).toBe(
          true,
        );
  });
});

describe('Futures Museum', () => {
  it('documents each exhibit and holds the outcome back until the reveal', () => {
    for (const e of EXHIBITS) {
      expect(e.artifact.record).toMatch(/\(https:\/\//);
      expect(e.outcome.length).toBeGreaterThan(0);
      const opening = JSON.stringify(getPage(`m1-${e.key}`));
      expect(opening).not.toContain(e.arrived);
      expect(opening).not.toContain(e.question.explain);
      const reveal = getPage(`m1-${e.key}-${'ab'[e.question.answer]}`)!;
      expect(reveal.description).toContain('That matches the record.');
      expect(reveal.fields?.map((f) => f.name)).toEqual([
        'What arrived',
        'What arrived in a different form',
        'The assumption that aged poorly',
        'Records',
      ]);
    }
    expect(new Set(EXHIBITS.map((e) => e.question.answer)).size).toBe(2);
  });

  it('spreads labelled illustrations across galleries', () => {
    const illustrated = EXHIBITS.filter((e) => e.art);
    expect(new Set(illustrated.map((e) => e.gallery)).size).toBeGreaterThanOrEqual(5);
    for (const e of illustrated) {
      expect(ART[e.art!].caption).toMatch(/illustration/i);
      expect(JSON.stringify(getPage(`m1-${e.key}`))).toContain('modern illustration');
    }
  });
});

describe('Future Fork', () => {
  it('gives every scenario consequential decisions, a reactive development and several endings', () => {
    for (const s of scenarios) {
      const plans = allPlans(s);
      expect(s.steps.length, s.id).toBeGreaterThanOrEqual(2);
      expect(plans.length, s.id).toBeGreaterThanOrEqual(4);
      const endings = new Set<string>();
      for (const plan of plans) {
        expect(spent(s, plan)).toBeLessThanOrEqual(s.budget);
        const run = s.run(plan);
        expect(run.values).toHaveLength(s.conditions.length);
        expect(run.values.every(Number.isFinite)).toBe(true);
        const report = s.report(plan, run);
        expect(Object.keys(s.endings), `${s.id} ${plan.join('-')}`).toContain(report.ending);
        for (const text of [report.gained, report.vulnerable, report.driver])
          expect(text.length).toBeGreaterThan(20);
        endings.add(report.ending);
      }
      // Every declared ending is reachable, and there is more than one.
      expect([...endings].sort(), s.id).toEqual(Object.keys(s.endings).sort());
      expect(endings.size).toBeGreaterThanOrEqual(3);
      // The later development reacts to the first decision.
      const firsts = available(s, []).map((o) => [o.code]);
      expect(new Set(firsts.map((p) => s.steps[1]!.brief(p))).size, s.id).toBeGreaterThan(1);
      // Different plans win under different conditions.
      expect(new Set(bestByCondition(s).map((b) => b.plan.join('-'))).size, s.id).toBeGreaterThan(1);
      // No single first choice is best under every condition.
      expect(new Set(bestByCondition(s).map((b) => b.plan[0])).size, s.id).toBeGreaterThan(1);
    }
  });

  it('labels the model as fictional and keeps the compare page anchored on the player’s result', () => {
    for (const s of scenarios) {
      expect(getPage(`${s.id}-model`)?.description).toContain('fictional');
      const plan = allPlans(s)[0]!;
      const compare = getPage([s.id, ...plan, 'compare'].join('-'))!;
      expect(compare.fields?.[0]?.name).toMatch(/^Your plan/);
      expect(compare.fields?.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps the audited Harbor City model stable', () => {
    expect(harborOutcomes().map((d) => d.unmet)).toEqual([7, 11, 8]);
    expect(harborOutcomes('battery', 'gridcharge').map((d) => d.unmet)).toEqual([0, 2.5, 2.9]);
    expect(harborOutcomes('battery', 'reserve').map((d) => d.emergency)).toEqual([0, 4, 4]);
    expect(harborOutcomes('shift', 'automation').map((d) => d.unmet)).toEqual([0, 7, 2]);
    expect(harborOutcomes('wires', 'reserve').map((d) => d.unmet)).toEqual([0, 6, 0]);
    expect(getPage('f1-wires')?.actions.some((a) => a.target === 'f1-wires-feeder')).toBe(false);
    expect(getPage('f1-wires-feeder')).toBeUndefined();
    expect(getPage('f1-shift-gridcharge')).toBeUndefined();
    expect(getPage('f1-battery')?.description).toContain('at most 20 MWh');
    expect(getPage('f1-battery-gridcharge')?.title).toBe('Steady lights');
    expect(getPage('f1-wires-automation')?.title).toBe('Rolling outages');
  });
});

describe('Discord delivery', () => {
  function interaction(customId: string, actor = owner, visible = true) {
    return {
      customId,
      guildId: 'guild',
      user: { id: actor },
      attachmentSizeLimit: 8_000_000,
      message: {
        id: `card-${customId}`,
        flags: new MessageFlagsBitField(MessageFlags.Ephemeral),
        components: [{ type: ComponentType.ActionRow, components: visible ? [{ customId }] : [] }],
      },
      reply: vi.fn(),
      update: vi.fn(),
      deferUpdate: vi.fn(),
      editReply: vi.fn(),
      values: [] as string[],
    };
  }
  const context = { cfg: testConfig(), limiter: { hit: () => ({ ok: true }) } } as unknown as AppContext;

  it('shows the cover text and choices when the upload limit is too small', () => {
    const page = getPage('f1')!;
    const payload = pagePayload(owner, 'f1', page, 1);
    expect(payload.files).toEqual([]);
    expect(payload.embeds[0]?.toJSON().image).toBeUndefined();
    expect(payload.embeds[0]?.toJSON().footer).toBeUndefined();
    expect(payload.embeds[0]?.toJSON().description).toContain('Harbor City');
    expect(payload.components[0]?.components.length).toBeGreaterThanOrEqual(3);
    const withArt = pagePayload(owner, 'f1', page);
    expect(withArt.embeds[0]?.toJSON().footer?.text).toContain('illustration');
  });

  it('acknowledges an illustrated slash response before uploading the cover', async () => {
    const i = {
      user: { id: owner },
      attachmentSizeLimit: 2_000_000,
      options: { getString: () => 'harbor' },
      reply: vi.fn(),
      deferReply: vi.fn(),
      editReply: vi.fn(),
    };
    await COMMAND_MAP.get('future-fork')!.execute(
      context,
      i as unknown as ChatInputCommandInteraction<'cached'>,
      {} as never,
    );
    expect(i.reply).not.toHaveBeenCalled();
    expect(i.deferReply).toHaveBeenCalledExactlyOnceWith({ flags: MessageFlags.Ephemeral });
    expect(i.deferReply).toHaveBeenCalledBefore(i.editReply);
  });

  it('opens the catalog with a note for unknown text and resolves Surprise me to a real entry', async () => {
    const i = {
      user: { id: owner },
      attachmentSizeLimit: 2_000_000,
      options: { getString: () => 'no such thing at all' },
      reply: vi.fn(),
      deferReply: vi.fn(),
      editReply: vi.fn(),
    };
    await COMMAND_MAP.get('evidence-detective')!.execute(
      context,
      i as unknown as ChatInputCommandInteraction<'cached'>,
      {} as never,
    );
    expect(i.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('No match') as unknown,
        flags: MessageFlags.Ephemeral,
      }),
    );
    for (const c of CATALOGS)
      for (const r of [0, 0.5, 0.999])
        expect(c.entries.map((e) => e.page)).toContain(resolveTarget(c.surprise, () => r));
  });

  it('autocompletes with Surprise me, collections and matching entries within 25 choices', async () => {
    for (const c of CATALOGS) {
      const empty = autocompleteChoices(c, '');
      expect(empty[0]?.value).toBe('surprise');
      expect(empty.length).toBeLessThanOrEqual(25);
      for (const choice of empty) expect(resolveSelection(c, choice.value).missed).toBeUndefined();
    }
    expect(autocompleteChoices(evidenceCatalog, 'causation').length).toBeLessThanOrEqual(25);
    expect(autocompleteChoices(lineageCatalog, 'clock').map((c) => c.value)).toContain('atomic-clocks');
    const respond = vi.fn();
    await COMMAND_MAP.get('lineage')!.autocomplete!(context, {
      options: { getFocused: () => 'gps' },
      respond,
    } as unknown as AutocompleteInteraction<'cached'>);
    expect(respond.mock.calls[0]![0]).toContainEqual(expect.objectContaining({ value: 'gps' }));
  });

  it('removes the old image when moving to a page without art', async () => {
    const valid = interaction(`ep:explore:go:${owner}:f1:f1-battery`);
    await handleButton(context, valid as unknown as ButtonInteraction<'cached'>);
    expect(valid.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ attachments: [], files: [] }),
    );
  });

  it('defers before uploading a new illustration', async () => {
    const toArt = interaction(`ep:explore:go:${owner}:f0:f1`);
    await handleButton(context, toArt as unknown as ButtonInteraction<'cached'>);
    expect(toArt.update).not.toHaveBeenCalled();
    expect(toArt.deferUpdate).toHaveBeenCalledBefore(toArt.editReply);
    expect((toArt.editReply.mock.calls[0]![0] as { files: unknown[] }).files).toHaveLength(1);
  });

  it('stops foreign, stale and invalid controls with a recovery message', async () => {
    const id = `ep:explore:go:${owner}:m1-futurama:m1-futurama-reveal`;
    for (const invalid of [
      interaction(id, 'someone-else'),
      interaction(id, owner, false),
      interaction(`ep:explore:go:${owner}:f1:f1-battery-reserve`),
      interaction(`ep:explore:go:${owner}:gone:f1`),
      interaction(`ep:explore:zap:${owner}:f1:f1-battery`),
    ]) {
      await handleButton(context, invalid as unknown as ButtonInteraction<'cached'>);
      expect(invalid.update).not.toHaveBeenCalled();
      expect(invalid.reply).toHaveBeenCalledTimes(1);
    }
  });

  it('ignores a rapid second tap while the card is changing', async () => {
    const id = `ep:explore:go:${owner}:l1:l1-gps`;
    const completed = Promise.withResolvers<void>();
    const first = interaction(id);
    first.update.mockReturnValue(completed.promise);
    const firstEdit = handleButton(context, first as unknown as ButtonInteraction<'cached'>);
    const overlapping = interaction(id);
    await handleButton(context, overlapping as unknown as ButtonInteraction<'cached'>);
    expect(overlapping.update).not.toHaveBeenCalled();
    expect(overlapping.reply).toHaveBeenCalledTimes(1);
    completed.resolve();
    await firstEdit;
    const next = interaction(`ep:explore:go:${owner}:l1-gps:l1-gps_doppler`);
    await handleButton(context, next as unknown as ButtonInteraction<'cached'>);
    expect(next.update).toHaveBeenCalledTimes(1);
  });

  it('routes select menus and rejects values the menu did not offer', async () => {
    const id = `ep:explore:pick:${owner}:e1`;
    const valid = interaction(id);
    valid.values = ['e1s-cause'];
    await handleSelect(context, valid as unknown as StringSelectMenuInteraction<'cached'>);
    expect(valid.update).toHaveBeenCalledTimes(1);
    const forged = interaction(id);
    forged.values = ['e1-webb-A'];
    await handleSelect(context, forged as unknown as StringSelectMenuInteraction<'cached'>);
    expect(forged.update).not.toHaveBeenCalled();
    expect(forged.reply).toHaveBeenCalledTimes(1);
  });
});
