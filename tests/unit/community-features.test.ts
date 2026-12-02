import { ChannelType, ComponentType, MessageFlags, type ButtonInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { clearPreferences, personalExport } from '../../src/commands/personalTools.js';
import { CID, parseCustomId } from '../../src/components/ids.js';
import type { AppContext } from '../../src/context.js';
import { evidenceCatalog } from '../../src/explore/evidence.js';
import { CASES } from '../../src/explore/evidence/cases.js';
import {
  getPage,
  handleExploreButton,
  pagePayload,
  personalFor,
  resolveTarget,
  WARM_UPS,
} from '../../src/explore/discord.js';
import { forecastField } from '../../src/explore/forecastLink.js';
import { scenarios } from '../../src/explore/futureFork.js';
import { allPlans } from '../../src/explore/fork/engine.js';
import { TREES } from '../../src/explore/lineage/trees.js';
import { continueTarget, loadProgress, progressEvent, recordProgress } from '../../src/explore/progress.js';
import {
  nextWeeklyPage,
  revealDueWeekly,
  WEEKLY_POOL,
  weeklyPrompt,
  weeklyReveal,
} from '../../src/explore/weekly.js';
import {
  claimSkills,
  libraryMatches,
  linksIn,
  normaliseUrl,
  sharedBetween,
} from '../../src/features/contextMenus.js';
import { retag } from '../../src/features/forumTags.js';
import { desiredEvents } from '../../src/features/scheduledEvents.js';
import { ResourceStore } from '../../src/provisioning/store.js';
import { testEnv } from '../helpers/env.js';

const G = '100000000000000001';
const U = '200000000000000002';
const V = '300000000000000003';

describe('saved explore progress', () => {
  it('counts reveals, endings and milestones, never prompts', () => {
    const c = CASES[0]!;
    const right = 'ABC'[c.correct]!;
    const wrong = 'ABC'[(c.correct + 1) % 3]!;
    expect(progressEvent(`e1-${c.key}`)).toBeUndefined();
    expect(progressEvent(`e1-${c.key}-h`)).toBeUndefined();
    expect(progressEvent(`e1-${c.key}-${right}`)).toEqual({ kind: 'case', key: c.key, detail: 'solved' });
    expect(progressEvent(`e1-${c.key}-${wrong}`)?.detail).toBe('reviewed');
    expect(progressEvent('m1-futurama-reveal')).toEqual({ kind: 'exhibit', key: 'futurama' });
    expect(progressEvent('l1-gps_clocks')).toEqual({ kind: 'node', key: 'gps_clocks' });
    expect(progressEvent('l1-gps')).toBeUndefined();
    const harbor = scenarios[0]!;
    const plan = allPlans(harbor)[0]!;
    expect(progressEvent([harbor.id, ...plan].join('-'))?.kind).toBe('ending');
    expect(progressEvent([harbor.id, ...plan, 'compare'].join('-'))).toBeUndefined();
  });

  it('keeps a solved case solved, finishes a tree after its main line, and resumes sensibly', () => {
    const { db } = testEnv();
    const c = CASES[0]!;
    recordProgress(db, G, U, `e1-${c.key}-${'ABC'[c.correct]}`, 1);
    recordProgress(db, G, U, `e1-${c.key}-${'ABC'[(c.correct + 1) % 3]}`, 2);
    expect(loadProgress(db, G, U).solved).toBe(1);
    const gps = TREES.find((t) => t.key === 'gps')!;
    gps.trunk.slice(0, -1).forEach((k, n) => recordProgress(db, G, U, `l1-gps_${k}`, 10 + n));
    expect(loadProgress(db, G, U).done.has('l1-gps')).toBe(false);
    recordProgress(db, G, U, `l1-gps_${gps.trunk.at(-1)}`, 20);
    const p = loadProgress(db, G, U);
    expect(p.done.has('l1-gps')).toBe(true);
    expect(p.done.has(`e1-${c.key}`)).toBe(true);
    // The last case touched is done, so Continue moves on to the next unfinished one in catalog order.
    const next = continueTarget(evidenceCatalog, p);
    expect(next).not.toBe(`e1-${c.key}`);
    expect(evidenceCatalog.entries.map((e) => e.page)).toContain(next);
    expect(continueTarget(evidenceCatalog, loadProgress(db, G, V))).toBe(evidenceCatalog.startHere);
    expect(resolveTarget(evidenceCatalog.resume, Math.random, p)).toBe(next);
  });

  it('marks finished entries and shows a progress line, privately', () => {
    const { db } = testEnv();
    const c = CASES.find((x) => x.skill === 'rel')!;
    recordProgress(db, G, U, `e1-${c.key}-${'ABC'[c.correct]}`);
    const p = loadProgress(db, G, U);
    const skill = getPage('e1s-rel')!;
    const menu = pagePayload(U, 'e1s-rel', skill, Infinity, personalFor(p, 'e1s-rel'))
      .components.at(-1)!
      .toJSON();
    const labels = menu.components.flatMap((x) =>
      x.type === ComponentType.StringSelect ? x.options.map((o) => o.label) : [],
    );
    expect(labels.filter((l) => l.startsWith('✓ '))).toEqual([`✓ ${c.title}`]);
    const home = pagePayload(U, 'e1', getPage('e1')!, Infinity, personalFor(p, 'e1')).embeds[0]!.toJSON();
    expect(home.footer?.text).toContain(`Your progress: 1 of ${CASES.length} cases`);
  });

  it('is part of /my-data export and clear', () => {
    const { db } = testEnv();
    recordProgress(db, G, U, 'm1-wheel-reveal');
    db.run('INSERT INTO shared_interest_optin VALUES (?, ?, 1)', [G, U]);
    const exported = personalExport(db, G, U);
    expect(exported.exploreProgress).toHaveLength(1);
    expect(exported.sharedInterestsOptIn).not.toBeNull();
    expect(clearPreferences(db, G, U)).toBeGreaterThanOrEqual(2);
    expect(personalExport(db, G, U).exploreProgress).toHaveLength(0);
  });
});

describe('case of the week', () => {
  it('alternates catalogs, keeps the answer out of the post and reveals it later', () => {
    const { db } = testEnv();
    expect(WEEKLY_POOL[0]!.startsWith('e1-')).toBe(true);
    expect(WEEKLY_POOL[1]!.startsWith('m1-')).toBe(true);
    expect(nextWeeklyPage(db, G)).toBe(WEEKLY_POOL[0]);
    db.run("INSERT INTO explore_weekly VALUES (?, ?, 'C', 'M', 'T', 1, 2, NULL)", [G, WEEKLY_POOL[0]]);
    expect(nextWeeklyPage(db, G)).toBe(WEEKLY_POOL[1]);
    for (const page of WEEKLY_POOL) {
      const post = JSON.stringify(weeklyPrompt(page)!.toJSON());
      const answer = JSON.stringify(weeklyReveal(page)!.toJSON());
      const c = CASES.find((x) => page === `e1-${x.key}`);
      if (c) {
        expect(post).not.toContain(c.corrected);
        expect(answer).toContain(c.corrected);
      }
      expect(weeklyPrompt(page)!.toJSON().description!.length).toBeLessThanOrEqual(4096);
    }
  });

  it('reveals each due post once, in its thread', async () => {
    const { db, log, cfg } = testEnv();
    db.run("INSERT INTO explore_weekly VALUES (?, ?, 'C', 'M', 'T', 1, 100, NULL)", [G, WEEKLY_POOL[0]]);
    const send = vi.fn().mockResolvedValue(undefined);
    const thread = { isThread: () => true, archived: false, isSendable: () => true, send };
    const ctx = {
      db,
      log,
      cfg,
      client: {
        guilds: { fetch: () => Promise.resolve({ channels: { fetch: () => Promise.resolve(thread) } }) },
      },
    } as unknown as AppContext;
    expect(await revealDueWeekly(ctx, 50)).toBe(0);
    expect(await revealDueWeekly(ctx, 200)).toBe(1);
    expect(await revealDueWeekly(ctx, 300)).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('scenario → forecast', () => {
  it('points to a matching open question, or suggests one, and respects the switch', () => {
    const { db } = testEnv();
    const harbor = scenarios[0]!;
    const ending = [harbor.id, ...allPlans(harbor)[0]!].join('-');
    expect(forecastField(db, G, ending)?.value).toContain('/predict propose');
    db.run(
      "INSERT INTO forecast_questions (guild_id, title, criteria, close_at, created_by, created_at) VALUES (?, 'Will grid battery storage pass 50 GW?', 'EIA', 9e15, 'S', 1)",
      [G],
    );
    expect(forecastField(db, G, ending)?.value).toContain('Will grid battery storage pass 50 GW?');
    expect(forecastField(db, G, harbor.id)).toBeUndefined();
    db.run("INSERT INTO feature_switches VALUES (?, 'forecasts', 0)", [G]);
    expect(forecastField(db, G, ending)).toBeUndefined();
    for (const s of scenarios) expect(s.forecast?.idea.length, s.id).toBeGreaterThan(20);
  });
});

describe('right-click commands', () => {
  it('suggests reasoning skills from simple text rules', () => {
    expect(claimSkills('Sales jumped 35% this year')).toContain('rel');
    expect(claimSkills('Coffee drinkers linked to longer life, study of 40 people')).toEqual(
      expect.arrayContaining(['cause', 'sample']),
    );
    expect(claimSkills('A lovely day')).toEqual([]);
  });

  it('matches shared links to items already in the research library', () => {
    expect(normaliseUrl('https://www.Example.org/paper/?utm_source=x#top')).toBe('https://example.org/paper');
    expect(linksIn('see doi 10.1038/s41586-022-05269-w.').dois).toEqual(['10.1038/s41586-022-05269-w']);
    const { db } = testEnv();
    db.run(
      `INSERT INTO ein_items (guild_id, source_name, dedup_key, title, title_norm, url, doi, status, created_at, updated_at)
       VALUES (?, 'S', 'k', 'CO2 on WASP-39 b', 'co2', 'https://example.org/paper', '10.1038/x1', 'published', 1, 1)`,
      [G],
    );
    expect(libraryMatches(db, G, 'look https://www.example.org/paper/?utm_campaign=y')).toHaveLength(1);
    expect(libraryMatches(db, G, 'doi:10.1038/X1')).toHaveLength(1);
    expect(libraryMatches(db, G, 'https://other.org')).toHaveLength(0);
  });

  it('compares only interest roles and shared activity', () => {
    const { db } = testEnv();
    const store = new ResourceStore(db);
    store.set(G, 'role:interest-longevity-enthusiast', 'role', 'R_LONG');
    store.set(G, 'role:verified', 'role', 'R_VER');
    db.run(
      "INSERT INTO community_projects (guild_id, owner_id, title, description, help, created_at) VALUES (?, ?, 'Orbit sim', 'd', 'h', 1)",
      [G, V],
    );
    const s = sharedBetween(
      { db, store },
      G,
      { id: U, roles: ['R_LONG', 'R_VER'] },
      { id: V, roles: ['R_LONG', 'R_VER'] },
    );
    expect(s.projects).toEqual(['Orbit sim']);
    // Verified is not an interest, so it is never listed even though both have it.
    expect(s.roles).toEqual(['R_LONG']);
  });
});

describe('scheduled events', () => {
  it('mirrors open forecasts and pending reveals, within the horizon and switches', () => {
    const { db } = testEnv();
    const now = 1_000_000;
    db.run(
      "INSERT INTO forecast_questions (guild_id, title, criteria, close_at, created_by, created_at) VALUES (?, 'Soon', 'c', ?, 'S', 1), (?, 'Too far', 'c', ?, 'S', 1)",
      [G, now + 864e5, G, now + 400 * 864e5],
    );
    db.run("INSERT INTO explore_weekly VALUES (?, 'e1-webb', 'C', 'M', 'T', 5, ?, NULL)", [
      G,
      now + 2 * 864e5,
    ]);
    const events = desiredEvents(db, G, now);
    expect(events.map((e) => e.name)).toEqual(['Forecast closes: Soon', 'Case of the week: the answer']);
    expect(events[1]!.location).toBe(`https://discord.com/channels/${G}/T`);
    db.run("INSERT INTO feature_switches VALUES (?, 'forecasts', 0)", [G]);
    expect(desiredEvents(db, G, now).map((e) => e.source)).toEqual(['weekly']);
  });
});

describe('forum tags', () => {
  it('creates missing tags and swaps EPOCH’s tags without touching members’ tags', async () => {
    let tags = [{ id: 'T_MINE', name: 'Discussion' }];
    const forum = {
      type: ChannelType.GuildForum,
      get availableTags() {
        return tags;
      },
      setAvailableTags: vi.fn((next: { name: string }[]) => {
        tags = next.map((t, n) => ({ id: tags[n]?.id ?? `T${n}`, name: t.name }));
        return Promise.resolve(forum);
      }),
    };
    const thread = {
      parent: forum,
      appliedTags: ['T_MINE'],
      setAppliedTags: vi.fn().mockResolvedValue(undefined),
    };
    expect(await retag(thread as never, ['unanswered'], ['answered'])).toBe(true);
    const unanswered = tags.find((t) => t.name === 'Unanswered')!.id;
    expect(thread.setAppliedTags).toHaveBeenCalledWith(['T_MINE', unanswered], expect.any(String));
    expect(await retag({ parent: { type: ChannelType.GuildText } } as never, ['answered'])).toBe(false);
  });
});

describe('public explore buttons', () => {
  const ctx = { limiter: { hit: () => ({ ok: true }) } } as unknown as AppContext;
  const click = (customId: string) => ({
    customId,
    guildId: G,
    user: { id: U },
    attachmentSizeLimit: 1,
    reply: vi.fn(),
    deferReply: vi.fn(),
    editReply: vi.fn(),
  });

  it('opens a private warm-up or the posted entry for whoever clicks', async () => {
    expect(WARM_UPS.length).toBeGreaterThan(10);
    for (const id of [CID.exploreTry, CID.exploreOpen('m1-wheel'), CID.exploreOpen('e1s-rel')]) {
      const i = click(id);
      await handleExploreButton(ctx, i as unknown as ButtonInteraction<'cached'>, parseCustomId(id)!);
      expect(i.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.Ephemeral }));
      const reply = i.reply.mock.calls[0]![0] as {
        components: { toJSON: () => { components: { custom_id?: string }[] } }[];
      };
      const owner = parseCustomId(reply.components[0]!.toJSON().components[0]!.custom_id!)!.args[0];
      expect(owner).toBe(U);
    }
  });

  it('refuses pages that are not catalog entries', async () => {
    const id = CID.exploreOpen('e1-webb-A');
    const i = click(id);
    const replyError = vi.fn();
    await handleExploreButton(
      { ...ctx, cfg: testEnv().cfg },
      { ...i, reply: replyError } as unknown as ButtonInteraction<'cached'>,
      parseCustomId(id)!,
    );
    expect(JSON.stringify(replyError.mock.calls[0]![0])).toContain('out of date');
  });
});
