import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { horizonCommand } from '../../src/commands/horizon.js';
import type { ActorInfo } from '../../src/commands/util.js';
import { CID, parseCustomId } from '../../src/components/ids.js';
import { revealHorizon, stageHorizon } from '../../src/horizon/infrastructure.js';
import { FIELDS, HorizonStore, dates } from '../../src/horizon/model.js';
import {
  formSteps,
  handleHorizonButton,
  handleHorizonModal,
  handleHorizonSelect,
} from '../../src/horizon/submission.js';
import { fakeServer, goodDraft, guildId, horizonContext } from '../helpers/horizon.js';

const d = dates(2027);
const EPHEMERAL = 64;

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call */
function setup() {
  const server = fakeServer();
  const { ctx, db, logs } = horizonContext(server);
  const out: any[] = [];
  const base = (user: string, over: object) => {
    const member = server.members.get(user) ?? server.member(user);
    const i: any = {
      guildId,
      guild: server.guild,
      user: { id: user, bot: false },
      member,
      deferred: false,
      replied: false,
      isMessageComponent: () => false,
      isModalSubmit: () => false,
      reply: (p: any) => (out.push({ via: 'reply', ...p }), (i.replied = true), Promise.resolve()),
      update: (p: any) => (out.push({ via: 'update', ...p }), (i.replied = true), Promise.resolve()),
      editReply: (p: any) => (out.push({ via: 'edit', ephemeral: i.ephemeral, ...p }), Promise.resolve()),
      followUp: (p: any) => (out.push({ via: 'followUp', ...p }), Promise.resolve()),
      deferReply: (p: any) => ((i.deferred = true), (i.ephemeral = p.flags === EPHEMERAL), Promise.resolve()),
      deferUpdate: () => ((i.deferred = true), Promise.resolve()),
      showModal: (m: any) => (out.push({ via: 'modal', modal: m.toJSON() }), Promise.resolve()),
      ...over,
    };
    return i;
  };
  const last = () => out.at(-1);
  const text = () => JSON.stringify(last());
  return {
    server,
    ctx,
    db,
    logs,
    out,
    last,
    text,
    store: new HorizonStore(db),
    run: async (user: string, sub: string, options: Record<string, unknown> = {}) => {
      const get = (k: string) => options[k] ?? null;
      await horizonCommand.execute(
        ctx,
        base(user, {
          options: {
            getSubcommand: () => sub,
            getInteger: get,
            getString: get,
            getBoolean: get,
            getUser: (k: string) => ({ id: get(k) }),
          },
        }),
        {} as ActorInfo,
      );
      return text();
    },
    click: async (user: string, customId: string) => {
      await handleHorizonButton(
        ctx,
        base(user, { isMessageComponent: () => true }),
        parseCustomId(customId)!,
      );
      return last();
    },
    choose: (user: string, value: string) =>
      handleHorizonSelect(ctx, base(user, { isMessageComponent: () => true, values: [value] })),
    send: async (user: string, step: number, values: Record<string, string>) => {
      await handleHorizonModal(
        ctx,
        base(user, {
          isModalSubmit: () => true,
          isFromMessage: () => true,
          fields: { getTextInputValue: (k: string) => values[k] ?? '' },
        }),
        parseCustomId(CID.horizonModal(step))!,
      );
      return last();
    },
  };
}

describe('/horizon', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(d.teaser - 864e5);
    s = setup();
    await stageHorizon(s.server.guild, 2027);
  });
  afterEach(() => vi.useRealTimers());
  const open = async (at: number) => {
    vi.setSystemTime(d.teaser);
    await revealHorizon(s.server.guild, 2027);
    vi.setSystemTime(at);
  };
  const complete = async (user: string) => {
    const draft = goodDraft() as Record<string, string>;
    await s.choose(user, draft.field!);
    for (let n = 0; n < 4; n++) await s.send(user, n, draft);
    return s.click(user, CID.horizonSubmit);
  };

  it('gives nothing away while the channels are hidden', async () => {
    for (const sub of ['status', 'entries', 'submit', 'results']) {
      const reply = await s.run('a', sub);
      expect(reply).toContain('not available to you');
      expect(reply).not.toMatch(/2027|2057|<#/);
    }
  });

  it('keeps members without access out even after the reveal', async () => {
    await open(d.launch);
    s.server.member('outsider').roleIds = [];
    expect(await s.run('outsider', 'status')).toContain('not available to you');
    expect((await s.click('outsider', CID.horizonStep(0))).content).toContain('not available to you');
  });

  it('builds a form Discord accepts', async () => {
    await open(d.launch);
    await s.run('a', 'submit');
    expect(s.last().flags).toBe(EPHEMERAL);
    const rows = s.last().components.map((r: any) => r.toJSON().components);
    expect(rows.map((r: any) => r.length)).toEqual([1, 4, 2]);
    expect(rows[0][0].options).toHaveLength(FIELDS.length);
    expect(FIELDS.length).toBeLessThanOrEqual(25);
    for (const [n, step] of formSteps(2027).entries()) {
      const { modal } = await s.click('a', CID.horizonStep(n));
      expect(modal.title.length).toBeLessThanOrEqual(45);
      expect(modal.components.length).toBeLessThanOrEqual(5);
      expect(step.inputs).toHaveLength(modal.components.length);
      for (const row of modal.components) {
        expect(row.components[0].label.length, row.components[0].label).toBeLessThanOrEqual(45);
        expect(row.components[0].placeholder.length).toBeLessThanOrEqual(100);
      }
    }
  });

  it('takes an entry from first step to forum thread, then revises it', async () => {
    await open(d.launch);
    const done = await complete('a');
    expect(JSON.stringify(done)).toContain('accepted');
    expect(s.server.threads()).toHaveLength(1);
    const [thread] = s.server.threads();
    expect(thread.name).toBe('HC2027-1 · Room-temperature ionocaloric cooling');
    expect(thread.appliedTags).toHaveLength(1);

    await s.run('a', 'submit');
    expect(s.text()).toContain('Revise entry #1');
    const { modal } = await s.click('a', CID.horizonStep(0));
    expect(modal.components[0].components[0].value).toBe('Room-temperature ionocaloric cooling');
    await s.send('a', 0, { ...(goodDraft() as Record<string, string>), title: 'Better title' });
    expect(thread.name).toContain('Room-temperature');
    await s.click('a', CID.horizonSubmit);
    expect(s.server.threads()).toHaveLength(1);
    expect(thread.name).toBe('HC2027-1 · Better title');
    expect(s.store.revision(1, 1)!.payload).toContain('Room-temperature');
  });

  it('keeps a half-finished draft and says what is missing', async () => {
    await open(d.launch);
    await s.send('a', 0, { title: 'Only a title' });
    expect(s.text()).toContain('Current state is empty');
    await s.run('a', 'submit');
    expect(s.text()).toContain('Only a title');
    const submit = s.last().components[2].toJSON().components[0];
    expect(submit.disabled).toBe(true);
    // A stale or forged click is still checked.
    expect((await s.click('a', CID.horizonSubmit)).content).toContain('empty');
    expect(s.store.list(guildId, 2027)).toEqual([]);
    await s.click('a', CID.horizonDiscard);
    expect(s.store.draft(guildId, 'a')).toEqual({});
  });

  it('keeps an accepted entry when its thread cannot be created', async () => {
    await open(d.launch);
    s.server.state.threadFault = true;
    expect(JSON.stringify(await complete('a'))).toContain('thread will appear shortly');
    expect(s.store.own(guildId, 2027, 'a')).toMatchObject({ revision: 1 });
  });

  it('refuses the form outside the submission window', async () => {
    await open(d.teaser);
    expect(await s.run('a', 'submit')).toContain('Submissions open');
    vi.setSystemTime(d.submissionsClose);
    expect(await s.run('a', 'submit')).toContain('closed');
    expect((await s.click('a', CID.horizonSubmit)).content).toContain('closed');
  });

  it('records ballots privately and never logs or shows them', async () => {
    await open(d.launch);
    await complete('a');
    vi.setSystemTime(d.votingOpen);
    s.server.member('v');
    const vote = { entry: 1, impact: 5, plausibility: 4, originality: 3, research: 2, explanation: 1 };
    const reply = await s.run('v', 'vote', vote);
    expect(reply).toContain('is saved');
    expect(s.last().ephemeral).toBe(true);
    expect(await s.run('a', 'vote', vote)).toContain('your own entry');
    s.server.member('late', d.launch + 1);
    expect(await s.run('late', 'vote', vote)).toContain('before the launch');
    const audit = JSON.stringify(
      s.db.all("SELECT * FROM audit_log WHERE action LIKE '%vote%' OR actor_id = 'v'"),
    );
    expect(audit).toBe('[]');
    expect(s.logs.join()).not.toContain('plausibility');
    for (const sub of ['results', 'leaderboard']) expect(await s.run('v', sub)).toContain('not out yet');
    expect(await s.run('v', 'entries')).not.toMatch(/rating|score/i);
    expect(await s.run('v', 'archive', { id: 1 })).toContain('when the edition is final');
  });

  it('shows final results, the original text and assessments from the archive', async () => {
    await open(d.launch);
    await complete('a');
    vi.setSystemTime(d.votingOpen);
    for (const v of ['v1', 'v2'])
      await s.run(v, 'vote', {
        entry: 1,
        impact: 4,
        plausibility: 4,
        originality: 4,
        research: 4,
        explanation: 4,
      });
    vi.setSystemTime(d.winners);
    s.store.finalize(guildId, 2027);
    expect(await s.run('v1', 'results')).toContain('Horizon Laureate 2027');
    const board = await s.run('v1', 'leaderboard');
    expect(board).toContain('4.00 out of 5');
    expect(board).not.toContain('v2');
    vi.setSystemTime(dates(2028).launch);
    s.store.assessment(guildId, 1, 'staff', 'Ahead of Schedule', 'Shipped: https://example.org/x');
    const record = await s.run('v1', 'archive', { id: 1 });
    expect(record).toContain('🔵');
    expect(JSON.stringify(s.out.at(-2))).toContain('ionocaloric');
    // Other servers' entries do not exist here.
    s.db.run("INSERT INTO horizon_editions(guild_id,year,created_at) VALUES('other',2027,1)");
    s.db.run(
      `INSERT INTO horizon_entries(id,guild_id,year,author_id,created_at,revised_at,payload) VALUES(77,'other',2027,'z',1,1,'{}')`,
    );
    expect(await s.run('v1', 'entry', { id: 77 })).toContain('Entry not found');
  });

  it('answers an unexpected error generically instead of leaking it', async () => {
    await open(d.launch);
    s.db.exec('DROP TABLE horizon_drafts');
    await expect(s.click('a', CID.horizonStep(0))).rejects.toThrow('no such table');
    expect(s.out).toEqual([]);
  });
});
