/**
 * Initialization templates for every channel of The Next Epoch.
 * Templates are keyed by provisioning channel key; discovery.ts maps live channels onto them.
 * Bump a template's `version` when its wording changes so `/initialize refresh` republishes it.
 */
import { ButtonStyle } from 'discord.js';
import { CID } from '../components/ids.js';
import type { Concept } from '../emojis/semantic.js';
import { ROLES } from '../templates/architecture.js';
import {
  BUILD_MOTTO,
  EIN_MOTTO,
  MOTTO,
  baseEmbed,
  bullets,
  button,
  buttonRow,
  intro,
  selectRow,
  type RenderContext,
  type RenderedMessage,
} from './compose.js';
import { UTILITY_TEMPLATES } from './utilityTemplates.js';

/** `/command` in backticks only when it is implemented (the template validator rejects unknown commands). */
const cmdIf = (ctx: RenderContext, path: string) => (ctx.commands.has(path) ? `\`/${path}\`` : null);
const joinPresent = (...xs: Array<string | null>) => xs.filter(Boolean).join(' · ');

export type ProvisionedKey = 'welcome' | 'rules' | 'verification' | 'server-guide' | 'roles-menu';

export interface InitTemplate {
  key: string;
  version: number;
  /** Provisioning channel key this message belongs in. */
  channelKey: string;
  /** Normalised live channel names that also identify the channel (renamed/custom servers). */
  names?: string[];
  pin?: boolean;
  /** Shares the message /setup provisions (edited in place; never removed by /initialize reset). */
  provisioned?: ProvisionedKey;
  staff?: boolean;
  /** Community sticker (slug) to attach when this message is first posted, if installed. */
  sticker?: string;
  render(ctx: RenderContext): RenderedMessage;
}

// ── Constitution ──────────────────────────────────────────────────────────────

export const CONSTITUTION: Array<{ numeral: string; title: string; body: string }> = [
  {
    numeral: 'I',
    title: 'Respect',
    body: 'Treat other members with dignity. Constructive disagreement is encouraged; harassment and personal attacks are not.',
  },
  {
    numeral: 'II',
    title: 'Intellectual Freedom',
    body: 'Members are free to explore different philosophical, scientific, technological, and religious perspectives.',
  },
  {
    numeral: 'III',
    title: 'Scientific Integrity',
    body: 'Distinguish established evidence from hypotheses, speculation, predictions, and personal beliefs.',
  },
  {
    numeral: 'IV',
    title: 'Personal Autonomy',
    body: 'Respect privacy, individual decisions, and freedom of belief.',
  },
  {
    numeral: 'V',
    title: 'Community Safety',
    body: 'Threats, discrimination, scams, malicious links, spam, and targeted abuse are prohibited.',
  },
  {
    numeral: 'VI',
    title: 'Medical Responsibility',
    body: 'Do not misrepresent experimental therapies as proven treatments or encourage unsafe self-experimentation.',
  },
  {
    numeral: 'VII',
    title: 'Constructive Participation',
    body: 'Contribute meaningfully to discussions and respect the purpose of each channel.',
  },
  {
    numeral: 'VIII',
    title: 'Platform Compliance',
    body: "Follow Discord's Terms of Service and Community Guidelines.",
  },
];

/** The rules embed (shared by the rules channel, the "Community Rules" button and verification). */
export function rulesRender(ctx: RenderContext) {
  const e = baseEmbed(ctx, 'identity', 'THE COMMUNITY CONSTITUTION');
  const thumb = ctx.emoji.image('epoch');
  if (thumb) e.setThumbnail(thumb);
  const body = ctx.customRules
    ? ctx.customRules.map((r, i) => `**${i + 1}.** ${r}`).join('\n\n')
    : CONSTITUTION.map((a) => `**${a.numeral}. ${a.title}**\n${a.body}`).join('\n\n');
  e.setDescription(
    `${ctx.emoji.p('document')}The principles that make The Next Epoch a place for serious, open, and humane inquiry.\n\n${body}\n\n` +
      'No member is required to adopt any philosophical or religious ideology. Every idea discussed here remains open to evidence-based criticism.\n\n' +
      `${ctx.emoji.p('verification')}*Verification asks you to acknowledge these principles before entering.*`,
  );
  return e;
}

// ── Information ───────────────────────────────────────────────────────────────

const INTERESTS: Array<[Concept, string]> = [
  ['synthetic_intelligence', 'Synthetic intelligence and superintelligence'],
  ['transhumanism', 'Transhumanism and human enhancement'],
  ['longevity', 'Radical longevity and biological immortality'],
  ['mind_upload', 'Consciousness uploading and digital existence'],
  ['space_exploration', 'Space exploration and future civilizations'],
  ['acceleration', 'Technological acceleration and philosophy'],
];

const welcome: InitTemplate = {
  key: 'welcome',
  sticker: 'welcome-to-epoch',
  version: 2,
  channelKey: 'welcome',
  provisioned: 'welcome',
  pin: true,
  render(ctx) {
    const e = baseEmbed(ctx, 'identity', 'WELCOME TO THE NEXT EPOCH');
    const thumb = ctx.emoji.image('epoch');
    if (thumb) e.setThumbnail(thumb);
    e.setDescription(
      [
        `${ctx.emoji.p('epoch')}Humanity stands at the threshold of extraordinary technological transformation.`,
        'Synthetic intelligence, radical longevity, robotics, digital consciousness, and space exploration may fundamentally reshape what it means to be human.',
        'The Next Epoch is a community dedicated to exploring these possibilities through scientific inquiry, philosophical discussion, technological innovation, and collaboration.',
        `**Our interests**\n${INTERESTS.map(([c, t]) => `${ctx.emoji.p(c)}${t}`).join('\n')}`,
        'Whether you are a researcher, developer, futurist, philosopher, skeptic, or simply curious about tomorrow, you are welcome here.',
        `**${MOTTO}**`,
      ].join('\n\n'),
    );
    return {
      embeds: [e.toJSON()],
      components: [
        buttonRow(
          button(
            CID.verifyBegin,
            'Begin Verification',
            ButtonStyle.Primary,
            ctx.emoji.component('verification'),
          ),
          button(CID.rulesShow, 'Community Rules', ButtonStyle.Secondary, ctx.emoji.component('document')),
          button(CID.guideShow, 'Server Guide', ButtonStyle.Secondary, ctx.emoji.component('epoch')),
          button(CID.exploreTry, 'Try one thing', ButtonStyle.Secondary, ctx.emoji.component('epoch')),
          button(
            CID.rolesPanel,
            'Choose Your Interests',
            ButtonStyle.Secondary,
            ctx.emoji.component('synthetic_intelligence'),
          ),
        ),
      ],
    };
  },
};

const rules: InitTemplate = {
  key: 'rules',
  version: 2,
  channelKey: 'rules',
  provisioned: 'rules',
  pin: true,
  render(ctx) {
    return {
      embeds: [rulesRender(ctx).toJSON()],
      components: [
        buttonRow(
          button(
            CID.verifyBegin,
            'Begin Verification',
            ButtonStyle.Primary,
            ctx.emoji.component('verification'),
          ),
        ),
      ],
    };
  },
};

const verification: InitTemplate = {
  key: 'verification',
  version: 2,
  channelKey: 'verification',
  provisioned: 'verification',
  pin: true,
  render(ctx) {
    const e = baseEmbed(ctx, 'identity', 'EPOCH — VERIFICATION GATEWAY');
    const thumb = ctx.emoji.image('verification');
    if (thumb) e.setThumbnail(thumb);
    e.setDescription(
      [
        `${ctx.emoji.p('verification')}Welcome to The Next Epoch. Before accessing the community, complete our verification process.`,
        'Verification helps protect the server against automated spam, malicious accounts, and disruptive activity. It takes under a minute and never asks for passwords, personal documents, or any personal information.',
        `**Verification procedure**\n1. Review the community rules.\n2. Begin the verification process.\n3. Complete the short challenge — a visual choice, or a text-only alternative if you prefer.\n4. Receive your verified membership role.\n5. Explore the community and select your interests.`,
        `If a button does not respond, use the \`/verify\` command here instead.`,
      ].join('\n\n'),
    );
    return {
      embeds: [e.toJSON()],
      components: [
        buttonRow(
          button(
            CID.verifyBegin,
            'Begin Verification',
            ButtonStyle.Primary,
            ctx.emoji.component('verification'),
          ),
          button(CID.rulesShow, 'Read Rules', ButtonStyle.Secondary, ctx.emoji.component('document')),
          button(CID.verifyHelp, 'Verification Help', ButtonStyle.Secondary, ctx.emoji.component('question')),
        ),
      ],
    };
  },
};

/** Help shown by the Verification Help button (ephemeral). */
export function verificationHelp(ctx: RenderContext): RenderedMessage {
  const e = baseEmbed(ctx, 'identity', 'VERIFICATION HELP');
  e.setDescription(
    [
      `${ctx.emoji.p('question')}**The button did nothing.** Discord occasionally drops interactions — wait a few seconds and press it again, or type \`/verify\`.`,
      '**I prefer not to use the visual challenge.** Choose the text-only option offered in the challenge; both are equally valid.',
      '**It says to wait.** After several attempts there is a short cooldown. Try again when it ends.',
      '**It says my verification is under review.** Some accounts are checked by a moderator; you do not need to do anything else.',
      '**Still stuck?** Ask a moderator for help. Staff will never ask for your password, a login code, or personal documents.',
    ].join('\n\n'),
  );
  return { embeds: [e.toJSON()], components: [] };
}

const GUIDE: Record<string, { concept: Concept; title: string; body: string }> = {
  information: {
    concept: 'epoch',
    title: 'Information',
    body: 'Rules, announcements, verification, this guide, and role selection.',
  },
  commons: {
    concept: 'conversation',
    title: 'The Commons',
    body: 'General conversation, introductions, questions, suggestions, memes, and everything off-topic.',
  },
  'synthetic-intelligence': {
    concept: 'synthetic_intelligence',
    title: 'Synthetic Intelligence',
    body: 'Explore SI development, AGI, ASI, local models, robotics, and the technological singularity.',
  },
  transhumanism: {
    concept: 'transhumanism',
    title: 'Transhumanism',
    body: 'Discuss human augmentation, radical longevity, rejuvenation research, and the future of biology.',
  },
  'digital-transcendence': {
    concept: 'digital_transcendence',
    title: 'Digital Transcendence',
    body: 'Explore consciousness, mind uploading, digital immortality, simulated realities, and full-dive virtual reality.',
  },
  philosophy: {
    concept: 'philosophy',
    title: 'Philosophy & Civilization',
    body: "Discuss accelerationism, cosmism, technological spirituality, future economics, and humanity's long-term destiny.",
  },
  science: {
    concept: 'science',
    title: 'Science & Research',
    body: 'Discover scientific breakthroughs, research publications, space exploration, biotechnology, and emerging technologies.',
  },
  'intelligence-network': {
    concept: 'ein',
    title: 'EPOCH Intelligence Network',
    body: 'Automatically curated, evidence-graded updates about scientific and technological developments.',
  },
  build: {
    concept: 'project',
    title: 'Build the Future',
    body: 'Collaborate on projects, develop software, share research, and contribute to open-source technology.',
  },
  voice: {
    concept: 'conversation',
    title: 'Voice Network',
    body: 'Live conversation, research sessions, and future talk.',
  },
};

/** The server guide, generated from the live channel structure (may span several embeds). */
export function guideRender(ctx: RenderContext): RenderedMessage {
  const head = baseEmbed(ctx, 'identity', 'THE NEXT EPOCH — COMMUNITY GUIDE');
  const thumb = ctx.emoji.image('epoch');
  if (thumb) head.setThumbnail(thumb);
  const general = ctx.channelId('general');
  const intros = ctx.channelId('introductions');
  head.setDescription(
    [
      `${ctx.emoji.p('epoch')}A map of the community. Start in ${general ? `<#${general}>` : 'the general channel'}${intros ? ` and introduce yourself in <#${intros}> if you like` : ''}.`,
      ...(ctx.commands.has('socials')
        ? [
            `**Beyond Discord** — our official subreddit and community wiki, social accounts and server listings: \`/socials\`${ctx.commands.has('listings') ? ' · `/listings`' : ''}${ctx.commands.has('support') ? ' · `/support`' : ''}`,
          ]
        : []),
    ].join('\n\n'),
  );
  const sections = ctx.structure.map((cat) => {
    const g = cat.key ? GUIDE[cat.key] : undefined;
    const title = g?.title ?? cat.name.replace(/^[^\p{L}\p{N}]+/u, '');
    const channels = cat.channels.map((c) => (c.voice ? `🔊 <#${c.id}>` : `<#${c.id}>`)).join(' · ');
    return `${g ? ctx.emoji.p(g.concept) : ''}**${title}**\n${g ? `${g.body}\n` : ''}${channels}`;
  });
  // Pack sections into embeds without exceeding the description limit.
  const embeds = [head];
  let cur = baseEmbed(ctx, 'identity', 'CHANNELS');
  let buf: string[] = [];
  const flush = () => {
    if (!buf.length) return;
    cur.setDescription(buf.join('\n\n'));
    embeds.push(cur);
    cur = baseEmbed(ctx, 'identity', 'CHANNELS (continued)');
    buf = [];
  };
  for (const s of sections) {
    if ([...buf, s].join('\n\n').length > 3800) flush();
    buf.push(s);
  }
  flush();
  // Only the last embed keeps the footer to avoid repetition.
  const json = embeds.map((e, i) => {
    const j = e.toJSON();
    if (i < embeds.length - 1) delete j.footer;
    return j;
  });
  return { embeds: json, components: [] };
}

const serverGuide: InitTemplate = {
  key: 'server-guide',
  version: 3,
  channelKey: 'server-guide',
  provisioned: 'server-guide',
  pin: true,
  render: guideRender,
};

// ── Role selection ───────────────────────────────────────────────────────────

export const ROLE_GROUPS: Array<{
  customId: string;
  title: string;
  placeholder: string;
  roles: Array<[string, Concept]>;
}> = [
  {
    customId: CID.rolesPhilosophy,
    title: 'Philosophical interests',
    placeholder: 'Philosophical interests…',
    roles: [
      ['interest-transhumanist', 'transhumanism'],
      ['interest-singularitarian', 'singularity'],
      ['interest-accelerationist', 'acceleration'],
      ['interest-immortalist', 'immortality'],
      ['interest-cosmist', 'cosmism'],
      ['interest-futurist', 'civilization'],
      ['interest-extropian', 'optimism'],
      ['interest-technological-spirituality', 'technospirituality'],
      ['interest-skeptic', 'debate'],
    ],
  },
  {
    customId: CID.rolesScience,
    title: 'Scientific interests',
    placeholder: 'Scientific interests…',
    roles: [
      ['interest-longevity-enthusiast', 'dna'],
      ['interest-space-enthusiast', 'space_exploration'],
      ['interest-digital-transcendence', 'digital_transcendence'],
      ['interest-researcher', 'research'],
    ],
  },
  {
    customId: CID.rolesTechnology,
    title: 'Technical interests',
    placeholder: 'Technical interests…',
    roles: [
      ['interest-developer', 'compute'],
      ['interest-robotics-enthusiast', 'robotics'],
    ],
  },
  {
    customId: CID.rolesNotify,
    title: 'Research notifications',
    placeholder: 'Notifications…',
    roles: [
      ['notify-research-updates', 'research'],
      ['notify-si-announcements', 'synthetic_intelligence'],
      ['notify-longevity-updates', 'longevity'],
      ['notify-community-events', 'community'],
      ['notify-project-updates', 'project'],
      ['notify-weekly-briefing', 'briefing'],
      ['notify-radar', 'research'],
      ['notify-bump-reminder', 'promotion'],
    ],
  },
];

const roleName = new Map(ROLES.map((r) => [r.key, r.name]));

/** The role-selection panel: only roles that exist and are self-assignable (interest/notification). */
export function rolesRender(ctx: RenderContext): RenderedMessage {
  const e = baseEmbed(ctx, 'identity', 'CHOOSE YOUR INTERESTS');
  const thumb = ctx.emoji.image('community');
  if (thumb) e.setThumbnail(thumb);
  const groups = ROLE_GROUPS.map((g) => ({
    ...g,
    roles: g.roles.filter(([key]) => !!ctx.roleId(key) && roleName.has(key)),
  })).filter((g) => g.roles.length);
  e.setDescription(
    [
      `${ctx.emoji.p('community')}Tell the community what you care about. Interest roles describe what you like to discuss; notification roles opt you in to pings for specific updates.`,
      groups
        .map(
          (g) =>
            `**${g.title}**\n${g.roles.map(([k, c]) => `${ctx.emoji.p(c)}${roleName.get(k)}`).join(' · ')}`,
        )
        .join('\n\n'),
      'Selections replace your previous choices within each menu — clear a menu to remove those roles. These roles are entirely optional, carry no privileges, and are never assigned automatically.',
    ].join('\n\n'),
  );
  return {
    embeds: [e.toJSON()],
    components: groups.map((g) =>
      selectRow(
        g.customId,
        g.placeholder,
        g.roles.map(([key, c]) => ({ label: roleName.get(key)!, value: key, emoji: ctx.emoji.component(c) })),
      ),
    ),
  };
}

const rolesMenu: InitTemplate = {
  key: 'roles-menu',
  version: 3,
  channelKey: 'roles',
  provisioned: 'roles-menu',
  render: rolesRender,
};

const announcements: InitTemplate = {
  key: 'announcements',
  sticker: 'build-the-future',
  version: 1,
  channelKey: 'announcements',
  render: (ctx) =>
    intro(ctx, {
      family: 'identity',
      title: 'ANNOUNCEMENTS',
      concept: 'epoch',
      lead: [
        'Official news from The Next Epoch: community milestones, events, new channels and features, and changes to how the server works.',
        'This channel is kept quiet on purpose. Discussion of anything posted here is welcome in the community channels.',
      ],
    }),
};

const recruitment: InitTemplate = {
  key: 'recruitment',
  sticker: 'founding-member',
  version: 1,
  channelKey: 'announcements',
  pin: true,
  render(ctx) {
    const e = baseEmbed(ctx, 'identity', 'HELP BUILD THE NEXT EPOCH');
    const thumb = ctx.emoji.image('founder');
    if (thumb) e.setThumbnail(thumb);
    const founder = ctx.roleId('founder');
    e.setDescription(
      [
        `${ctx.emoji.p('epoch_gold')}Every great community begins with a small group of people who share curiosity, ambition, and a vision for the future.`,
        "The Next Epoch is currently welcoming founding members and individuals interested in contributing to the community's development.",
        `**We are looking for**\n${bullets([
          'Researchers and scientific enthusiasts',
          'Developers and engineers',
          'Futurists and transhumanists',
          'Philosophers and thoughtful skeptics',
          'Community builders',
          "Creative individuals passionate about humanity's future",
        ])}`,
        'Founding members have the opportunity to help establish the culture, direction, and identity of The Next Epoch.',
        `${ctx.emoji.p('founder')}Individuals interested in greater responsibilities may express interest in joining the founding leadership team — reach out to ${founder ? `a <@&${founder}>` : 'a founder'} directly. Leadership positions are based on trust, commitment, reliability, and demonstrated contributions.`,
        `**${BUILD_MOTTO}**`,
      ].join('\n\n'),
    );
    return { embeds: [e.toJSON()], components: [] };
  },
};

// ── The Commons ───────────────────────────────────────────────────────────────

const commons: InitTemplate[] = [
  {
    key: 'general',
    version: 1,
    channelKey: 'general',
    names: ['general', 'general-chat', 'chat', 'lounge'],
    render: (ctx) =>
      intro(ctx, {
        family: 'commons',
        title: 'GENERAL',
        concept: 'conversation',
        lead: [
          'The central meeting place of The Next Epoch — conversation about the future, and everything else.',
          'Specialist channels exist for deeper discussion of each subject; the server guide shows where everything lives.',
        ],
        question: 'What technological development are you most excited to witness in your lifetime?',
      }),
  },
  {
    key: 'introductions',
    version: 1,
    channelKey: 'introductions',
    names: ['introductions', 'intros', 'introduce-yourself'],
    pin: true,
    render(ctx) {
      const e = baseEmbed(ctx, 'commons', 'INTRODUCTIONS');
      const thumb = ctx.emoji.image('introduction');
      if (thumb) e.setThumbnail(thumb);
      e.setDescription(
        [
          `${ctx.emoji.p('introduction')}New here? Introduce yourself — entirely optional, and share only what you are comfortable sharing.`,
          '**A template, if you would like one**\n```\nName or alias:\nInterests:\nPhilosophical outlook:\nTechnologies I am excited about:\nCurrent projects:\nWhat brought me to The Next Epoch:\n```',
          'Please do not post sensitive personal information such as your address, phone number, or workplace details.',
        ].join('\n\n'),
      );
      return { embeds: [e.toJSON()], components: [] };
    },
  },
  {
    key: 'questions',
    version: 1,
    channelKey: 'questions',
    names: ['questions', 'help', 'ask'],
    render: (ctx) =>
      intro(ctx, {
        family: 'commons',
        title: 'QUESTIONS',
        concept: 'question',
        lead: [
          'Ask anything about science, technology, philosophy, or the community itself. Beginner questions are welcome — every expert started somewhere.',
          'When answering, link sources where you can and say clearly when something is uncertain or speculative.',
        ],
        note: ctx.commands.has('ask')
          ? 'For a quick explanation from EPOCH Intelligence, try `/ask` or `/explain`. Treat its answers as a starting point, not an authority.'
          : undefined,
      }),
  },
  {
    key: 'suggestions',
    version: 1,
    channelKey: 'suggestions',
    names: ['suggestions', 'feedback', 'ideas'],
    render: (ctx) =>
      intro(ctx, {
        family: 'commons',
        title: 'SUGGESTIONS',
        concept: 'suggestion',
        lead: [
          'Help shape The Next Epoch. Propose improvements, events, features, new channels, and community initiatives.',
          'A good suggestion explains the problem it solves, how it would work, and who it would help.',
        ],
        note: [
          ctx.commands.has('suggest') ? '`/suggest` submits an idea anonymously.' : null,
          ctx.commands.has('poll') ? '`/poll` lets the community weigh in on a proposal.' : null,
          ctx.commands.has('feedback') ? '`/feedback` sends private feedback to the staff.' : null,
        ]
          .filter(Boolean)
          .join(' '),
      }),
  },
  {
    key: 'memes',
    version: 1,
    channelKey: 'memes',
    names: ['memes', 'humor', 'humour', 'shitposting'],
    render(ctx) {
      const r = intro(ctx, {
        family: 'commons',
        title: 'MEMES',
        concept: 'humor',
        lead: [
          'Futurist humour, galaxy-brained takes, and the occasional existential crisis about the singularity.',
          'Keep it good-natured: no harassment, no targeted mockery of members, and nothing that would break the community rules elsewhere.',
        ],
      });
      const d = r.embeds[0]!.description ?? '';
      const reacts = (['humor', 'reasoning', 'optimism', 'acceleration'] as Concept[])
        .map((c) => ctx.emoji.t(c))
        .filter(Boolean);
      if (reacts.length) r.embeds[0]!.description = `${d}\n\nThe community's reactions: ${reacts.join(' ')}`;
      return r;
    },
  },
  {
    key: 'off-topic',
    version: 1,
    channelKey: 'off-topic',
    names: ['off-topic', 'offtopic', 'random'],
    render: (ctx) =>
      intro(ctx, {
        family: 'commons',
        title: 'OFF-TOPIC',
        concept: 'off_topic',
        lead: [
          "For everything unrelated to the community's main subjects — music, games, life, and whatever else is on your mind.",
          'The community rules still apply here.',
        ],
      }),
  },
];

// ── Synthetic intelligence ───────────────────────────────────────────────────

const si: InitTemplate[] = [
  {
    key: 'si-discussion',
    version: 1,
    channelKey: 'si-discussion',
    names: ['si-discussion', 'ai-discussion', 'synthetic-intelligence', 'ai'],
    render: (ctx) =>
      intro(ctx, {
        family: 'si',
        title: 'SYNTHETIC INTELLIGENCE',
        concept: 'synthetic_intelligence',
        channelKey: 'si-discussion',
        lead: [
          'Synthetic intelligence is rapidly transforming how humanity creates, learns, researches, and solves problems.',
          'This channel is dedicated to exploring the development and implications of intelligent computational systems.',
        ],
        topics: [
          'Emerging SI architectures',
          'Artificial general intelligence',
          'Autonomous agents',
          'Recursive self-improvement',
          'Human–SI collaboration',
          'Future societal implications',
        ],
        question: 'What do you believe will be the most transformative application of superintelligence?',
      }),
  },
  {
    key: 'agi-and-asi',
    version: 1,
    channelKey: 'agi-and-asi',
    names: ['agi-and-asi', 'agi', 'asi', 'superintelligence'],
    render: (ctx) =>
      intro(ctx, {
        family: 'si',
        title: 'AGI & ASI',
        concept: 'superintelligence',
        channelKey: 'agi-and-asi',
        lead: [
          'Artificial general intelligence would match human capability across domains; artificial superintelligence would exceed it.',
          'This channel examines how close we are, how we would know, and what either would mean — with forecasts clearly labelled as forecasts.',
        ],
        topics: [
          'Definitions and benchmarks of general intelligence',
          'Scaling, architectures, and missing ingredients',
          'Timelines and how to reason about them',
          'Takeoff speeds and their consequences',
          'Governance of advanced systems',
        ],
        question: 'What capability would convince you that a system is genuinely general?',
      }),
  },
  {
    key: 'singularity',
    version: 1,
    channelKey: 'singularity',
    names: ['singularity', 'the-singularity'],
    render: (ctx) =>
      intro(ctx, {
        family: 'si',
        title: 'THE SINGULARITY',
        concept: 'singularity',
        channelKey: 'singularity',
        lead: [
          'The technological singularity describes a point at which technological change becomes so rapid and self-reinforcing that it transforms civilization beyond our ability to predict.',
          'Here we explore the idea seriously — its foundations, its critics, and what preparing for it could mean.',
        ],
        topics: [
          'Recursive self-improvement and intelligence explosion',
          'Exponential trends and their limits',
          'Historical precedents for transformative change',
          'Critiques of singularity predictions',
          'Life on the other side of the threshold',
        ],
        question: 'Is the singularity a single moment, a gradual transition, or a misleading metaphor?',
      }),
  },
  {
    key: 'local-models',
    version: 1,
    channelKey: 'local-models',
    names: ['local-models', 'local-llm', 'local-ai', 'self-hosted-ai'],
    render: (ctx) =>
      intro(ctx, {
        family: 'si',
        title: 'LOCAL MODELS',
        concept: 'local_models',
        channelKey: 'local-models',
        lead: [
          'Running intelligence on your own hardware: private, independent, and endlessly tinkerable.',
          'Share setups, benchmarks, and lessons learned — from single-board computers to multi-GPU workstations.',
        ],
        topics: [
          'Hardware, VRAM, and memory budgets',
          'Quantisation formats and trade-offs',
          'Inference engines and tooling',
          'Fine-tuning and adapters',
          'Local agents and automation',
        ],
        question: 'What is the most capable model you have run locally, and on what hardware?',
      }),
  },
  {
    key: 'si-development',
    version: 1,
    channelKey: 'si-development',
    names: ['si-development', 'ai-development', 'ml-dev', 'ai-dev'],
    render: (ctx) =>
      intro(ctx, {
        family: 'si',
        title: 'SI DEVELOPMENT',
        concept: 'si_development',
        channelKey: 'si-development',
        lead: [
          'Building with synthetic intelligence: code, agents, evaluation, and the craft of making systems that actually work.',
          'Share what you are building, ask for help, and post reproducible results.',
        ],
        topics: [
          'Agent architectures and tool use',
          'Evaluation and benchmarking',
          'Retrieval, memory, and context management',
          'Training and fine-tuning pipelines',
          'Deploying SI systems responsibly',
        ],
        question: 'What problem are you trying to solve with SI right now?',
      }),
  },
  {
    key: 'robotics',
    version: 1,
    channelKey: 'robotics',
    names: ['robotics', 'robots', 'embodied-ai'],
    render: (ctx) =>
      intro(ctx, {
        family: 'si',
        title: 'ROBOTICS',
        concept: 'robotics',
        channelKey: 'robotics',
        lead: [
          'Intelligence meets the physical world. Robotics, embodiment, and automation are where synthetic minds learn to act.',
          'From humanoids to industrial automation and hobby builds, this is the place to discuss machines that move.',
        ],
        topics: [
          'Humanoid and general-purpose robots',
          'Embodied learning and simulation',
          'Manipulation and dexterity',
          'Automation and its economic effects',
          'Personal and hobby robotics',
        ],
        question: 'Which everyday task do you expect robots to master first, and which last?',
      }),
  },
  {
    key: 'alignment-and-safety',
    version: 1,
    channelKey: 'alignment-and-safety',
    names: ['alignment-and-safety', 'alignment', 'ai-safety'],
    render: (ctx) =>
      intro(ctx, {
        family: 'si',
        title: 'ALIGNMENT & SAFETY',
        concept: 'alignment',
        channelKey: 'alignment-and-safety',
        lead: [
          'As synthetic intelligence grows more capable, ensuring that it reliably pursues the goals we intend becomes one of the defining technical challenges of our time.',
          'Optimists and skeptics alike are welcome — rigorous disagreement is how this field advances.',
        ],
        topics: [
          'Interpretability and transparency',
          'Specification and reward design',
          'Robustness and evaluation',
          'Oversight of advanced systems',
          'Policy, governance, and coordination',
        ],
        question: 'What do you consider the hardest unsolved problem in alignment?',
      }),
  },
];

// ── Transhumanism ─────────────────────────────────────────────────────────────

const transhumanism: InitTemplate[] = [
  {
    key: 'transhumanism',
    version: 1,
    channelKey: 'transhumanism',
    names: ['transhumanism', 'transhumanist', 'h-plus'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transhumanism',
        title: 'TRANSHUMANISM',
        concept: 'transhumanism',
        channelKey: 'transhumanism',
        lead: [
          'Transhumanism holds that science and technology can and should be used to overcome fundamental human limitations — of lifespan, cognition, and the body.',
          'This channel explores the philosophy and its practice, along with the ethical questions it raises. Critics are welcome.',
        ],
        topics: [
          'Morphological freedom and personal autonomy',
          'Cognitive and physical enhancement',
          'The ethics of human modification',
          'Equity and access to enhancement',
          'History of transhumanist thought',
        ],
        question: 'Which human limitation would you most want technology to overcome?',
      }),
  },
  {
    key: 'longevity',
    version: 1,
    channelKey: 'longevity',
    names: ['longevity', 'anti-aging', 'longevity-research'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transhumanism',
        title: 'LONGEVITY & REJUVENATION',
        concept: 'longevity',
        channelKey: 'longevity',
        lead: [
          "Aging is one of humanity's most significant biological challenges.",
          'This channel explores scientific efforts to extend healthy human lifespan, understand the mechanisms of aging, and develop potential rejuvenation technologies.',
        ],
        topics: [
          'Cellular senescence',
          'Epigenetic reprogramming',
          'Regenerative medicine',
          'Longevity escape velocity',
          'Clinical research',
          'Healthspan extension',
        ],
        question:
          'Which approach to addressing biological aging do you believe holds the greatest potential?',
        note: `${ctx.emoji.p('warning')}Distinguish experimental findings from established treatments: most interventions discussed here are unproven in humans, results in cells or animals often do not translate, and longevity escape velocity has not been achieved. Nothing here is medical advice.`,
      }),
  },
  {
    key: 'human-augmentation',
    version: 1,
    channelKey: 'human-augmentation',
    names: ['human-augmentation', 'augmentation', 'biohacking', 'cyborgs'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transhumanism',
        title: 'HUMAN AUGMENTATION',
        concept: 'augmentation',
        channelKey: 'human-augmentation',
        lead: [
          'Prosthetics that feel, implants that sense, and genetic tools that could one day reshape biology itself.',
          'This channel covers augmentation from established medical devices to speculative enhancement — clearly distinguishing the two.',
        ],
        topics: [
          'Advanced prosthetics and bionics',
          'Sensory augmentation and implants',
          'Genetic engineering and gene therapy',
          'Exoskeletons and wearables',
          'Safety and ethics of self-modification',
        ],
        question: 'Would you accept a permanent augmentation if it were safe — and which one?',
        note: `${ctx.emoji.p('warning')}Please do not encourage unsafe self-experimentation.`,
      }),
  },
  {
    key: 'brain-computer-interfaces',
    version: 1,
    channelKey: 'brain-computer-interfaces',
    names: ['brain-computer-interfaces', 'bci', 'neurotech', 'neurotechnology'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transhumanism',
        title: 'BRAIN–COMPUTER INTERFACES',
        concept: 'bci',
        channelKey: 'brain-computer-interfaces',
        lead: [
          'Brain–computer interfaces connect neural activity directly to machines — restoring movement and communication today, and perhaps expanding the mind tomorrow.',
          'Discuss the neuroscience, the engineering, and the questions of privacy and identity they raise.',
        ],
        topics: [
          'Invasive and non-invasive interfaces',
          'Clinical BCI trials',
          'Neural decoding and signal processing',
          'Neuroethics and mental privacy',
          'Long-term visions of neural integration',
        ],
        question: 'What would you want a brain–computer interface to let you do?',
      }),
  },
];

// ── Digital transcendence ────────────────────────────────────────────────────

const transcendence: InitTemplate[] = [
  {
    key: 'consciousness',
    version: 1,
    channelKey: 'consciousness',
    names: ['consciousness', 'philosophy-of-mind', 'mind'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transcendence',
        title: 'CONSCIOUSNESS',
        concept: 'consciousness',
        channelKey: 'consciousness',
        lead: [
          'What is it like to be a mind — and could a machine ever be one?',
          'This channel brings together neuroscience, philosophy of mind, and the question of synthetic consciousness. These remain genuinely open questions.',
        ],
        topics: [
          'Theories of consciousness',
          'Neural correlates of experience',
          'Machine consciousness and moral status',
          'Personal identity and the self',
          'Altered and expanded states',
        ],
        question: 'What evidence, if any, would convince you that a synthetic system is conscious?',
      }),
  },
  {
    key: 'mind-uploading',
    version: 1,
    channelKey: 'mind-uploading',
    names: ['mind-uploading', 'whole-brain-emulation', 'digital-transcendence'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transcendence',
        title: 'DIGITAL TRANSCENDENCE',
        concept: 'mind_upload',
        channelKey: 'mind-uploading',
        lead: [
          'Could consciousness eventually exist independently of its original biological substrate?',
          'This channel explores the scientific, technological, and philosophical questions surrounding digital existence.',
        ],
        topics: [
          'Whole-brain emulation',
          'Continuity of consciousness',
          'Personal identity',
          'Computational theories of mind',
          'Digital immortality',
          'Simulated realities',
        ],
        question:
          'If a perfect digital representation of your mind were created, would you consider it a continuation of yourself or a separate individual?',
        note: "Mind uploading is not an established technology. Today's research — such as connectomics and neural simulation — is far from emulating a human mind, and whether an emulation would be conscious remains unresolved.",
      }),
  },
  {
    key: 'full-dive-vr',
    version: 1,
    channelKey: 'full-dive-vr',
    names: ['full-dive-vr', 'virtual-reality', 'vr'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transcendence',
        title: 'FULL-DIVE VR & VIRTUAL WORLDS',
        concept: 'virtual_reality',
        channelKey: 'full-dive-vr',
        lead: [
          'Worlds that feel as real as this one: full-dive virtual reality, persistent virtual worlds, and the question of whether we already live in one.',
          "Discuss today's immersive technology alongside the long-term vision — and where the hard limits lie.",
        ],
        topics: [
          'Current VR and AR hardware',
          'Neural interfaces for immersion',
          'Persistent and shared virtual worlds',
          'Simulation theory',
          'Life, identity, and economics in virtual worlds',
        ],
        question:
          'If you could live in a fully convincing virtual world, would you — and what would you miss?',
      }),
  },
];

// ── Philosophy & civilization ────────────────────────────────────────────────

const philosophy: InitTemplate[] = [
  {
    key: 'philosophy',
    version: 1,
    channelKey: 'philosophy',
    names: ['philosophy', 'ethics'],
    render: (ctx) =>
      intro(ctx, {
        family: 'philosophy',
        title: 'PHILOSOPHY OF TECHNOLOGY',
        concept: 'philosophy',
        channelKey: 'philosophy',
        lead: [
          'Technology raises the oldest questions in new forms: what is a good life, what do we owe each other, and what should we become?',
          'Cosmism, technological spirituality, humanism, and their critics all belong here. No ideology is required — only good-faith argument.',
        ],
        topics: [
          'Ethics of transformative technology',
          'Meaning and purpose in a post-scarcity world',
          'Cosmism and technological spirituality',
          'Human–SI coexistence',
          "Humanity's long-term destiny",
        ],
        question: 'What should humanity never give up, no matter how far technology advances?',
      }),
  },
  {
    key: 'accelerationism',
    version: 1,
    channelKey: 'accelerationism',
    names: ['accelerationism', 'eacc', 'e-acc'],
    render: (ctx) =>
      intro(ctx, {
        family: 'philosophy',
        title: 'ACCELERATIONISM',
        concept: 'acceleration',
        channelKey: 'accelerationism',
        lead: [
          'How rapidly should humanity pursue technological progress?',
          'This channel explores technological acceleration, innovation, abundance, and competing perspectives on the benefits and risks of transformative technologies.',
        ],
        topics: [
          'Effective accelerationism',
          'Scientific and technological progress',
          'Innovation and regulation',
          'Economic abundance',
          'Responsible development',
          'Civilization-scale transformation',
        ],
        question:
          'How can humanity accelerate technological progress while preserving individual autonomy and long-term safety?',
        note: 'Proponents and critics are equally welcome. Argue positions, not people.',
      }),
  },
  {
    key: 'future-economics',
    version: 1,
    channelKey: 'future-economics',
    names: ['future-economics', 'economics', 'post-scarcity'],
    render: (ctx) =>
      intro(ctx, {
        family: 'philosophy',
        title: 'FUTURE ECONOMICS',
        concept: 'economics',
        channelKey: 'future-economics',
        lead: [
          'If machines can do most work, what happens to jobs, income, and value itself?',
          'Explore post-scarcity, universal basic and high income, the economics of automation, and the institutions a transformed economy would need.',
        ],
        topics: [
          'Automation and labour markets',
          'Universal basic and high income',
          'Post-scarcity and abundance',
          'Ownership of SI and capital',
          'Economic transitions and their risks',
        ],
        question: 'What should replace work as a source of income and meaning — or should anything?',
      }),
  },
  {
    key: 'debates',
    version: 1,
    channelKey: 'debates',
    names: ['debates', 'debate', 'arguments'],
    render: (ctx) =>
      intro(ctx, {
        family: 'philosophy',
        title: 'DEBATES',
        concept: 'debate',
        lead: [
          'Structured disagreement is how good ideas get better. Bring a claim, defend it with evidence, and engage with the strongest version of the other side.',
          '**How to debate here:** state your position clearly · cite sources for factual claims · steelman before you rebut · attack arguments, never people · concede good points.',
        ],
        question: 'Which widely held belief about the future do you think is most likely wrong?',
        note: ctx.commands.has('debate')
          ? '`/debate` asks EPOCH Intelligence to outline the strongest arguments on each side of a question.'
          : undefined,
      }),
  },
];

// ── Science & space ─────────────────────────────────────────────────────────

const science: InitTemplate[] = [
  {
    key: 'scientific-discoveries',
    version: 1,
    channelKey: 'scientific-discoveries',
    names: ['scientific-discoveries', 'science', 'discoveries', 'science-news'],
    render: (ctx) =>
      intro(ctx, {
        family: 'science',
        title: 'SCIENTIFIC DISCOVERIES',
        concept: 'breakthrough',
        channelKey: 'scientific-discoveries',
        lead: [
          'New discoveries across every field — shared with their primary sources.',
          'When you post a finding, link the paper or official announcement, and note whether it is peer reviewed, a preprint, or early-stage.',
        ],
        topics: [
          'Major findings and their significance',
          'Replications and reversals',
          'Surprising results worth a closer look',
          'How discoveries happen',
        ],
        question: 'Which recent discovery changed how you think about the future?',
      }),
  },
  {
    key: 'research-papers',
    version: 1,
    channelKey: 'research-papers',
    names: ['research-papers', 'papers', 'journal-club'],
    render(ctx) {
      const legend: Array<[Concept, string]> = [
        ['peer_reviewed', 'Peer-reviewed research'],
        ['preprint', 'Preliminary findings and preprints'],
        ['clinical_trial', 'Clinical trials'],
        ['replicated', 'Independently replicated results'],
        ['unverified', 'Unverified claims'],
        ['retraction', 'Corrections and retractions'],
      ];
      const r = intro(ctx, {
        family: 'science',
        title: 'RESEARCH PAPERS',
        concept: 'research',
        channelKey: 'research-papers',
        lead: [
          'A journal club for The Next Epoch. Share papers, discuss methods, and help each other read research critically.',
          'Always distinguish preprints from peer-reviewed work, and say what a study can and cannot show.',
        ],
        question: 'What paper should everyone in this community read, and why?',
      });
      const shown = legend.filter(([c]) => ctx.emoji.t(c));
      if (shown.length)
        r.embeds[0]!.description += `\n\n**Evidence markers used by EPOCH**\n${shown.map(([c, l]) => `${ctx.emoji.p(c)}${l}`).join('\n')}`;
      if (ctx.commands.has('research search'))
        r.embeds[0]!.description += '\n\nSearch the research library with `/research search`.';
      return r;
    },
  },
  {
    key: 'space-exploration',
    version: 1,
    channelKey: 'space-exploration',
    names: ['space-exploration', 'space', 'astronomy', 'spaceflight'],
    render: (ctx) =>
      intro(ctx, {
        family: 'science',
        title: 'SPACE EXPLORATION',
        concept: 'space_exploration',
        channelKey: 'space-exploration',
        lead: [
          'The universe represents one of the greatest frontiers for intelligent life.',
          "This channel explores humanity's expansion beyond Earth and the technologies that could make a multiplanetary civilization possible.",
        ],
        topics: [
          'Lunar exploration',
          'Mars missions',
          'Space habitats',
          'Interstellar travel',
          'Astronomy and astrobiology',
          'Advanced propulsion',
          'Future cosmic civilizations',
        ],
        question:
          "What milestone do you believe will mark the beginning of humanity's next great era of space exploration?",
      }),
  },
  {
    key: 'emerging-technologies',
    version: 1,
    channelKey: 'emerging-technologies',
    names: ['emerging-technologies', 'emerging-tech', 'future-tech', 'quantum', 'fusion'],
    render: (ctx) =>
      intro(ctx, {
        family: 'science',
        title: 'EMERGING TECHNOLOGIES',
        concept: 'emerging_technology',
        channelKey: 'emerging-technologies',
        lead: [
          'Quantum computing, fusion energy, nanotechnology, biotechnology, and new materials — the technologies that could define the coming decades.',
          'Separate demonstrated results from roadmaps and announcements, and share predictions as predictions.',
        ],
        topics: [
          'Quantum computing',
          'Fusion energy',
          'Nanotechnology and advanced materials',
          'Biotechnology and synthetic biology',
          'Predictions and their track records',
        ],
        question: 'Which emerging technology is most underrated — and which is most overhyped?',
      }),
  },
];

// ── EPOCH Intelligence Network ─────────────────────────────────────────────────

const describeCron = (cron: string, tz: string): string => {
  const m = /^(\d+) (\d+) (\*|\d+) \* (\*|\d)$/.exec(cron.trim());
  if (!m) return `on schedule \`${cron}\` (${tz})`;
  const time = `${m[2]!.padStart(2, '0')}:${m[1]!.padStart(2, '0')} ${tz}`;
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  if (m[3] !== '*') {
    const d = Number(m[3]);
    const suffix =
      d % 10 === 1 && d !== 11
        ? 'st'
        : d % 10 === 2 && d !== 12
          ? 'nd'
          : d % 10 === 3 && d !== 13
            ? 'rd'
            : 'th';
    return `on the ${d}${suffix} of each month at ${time}`;
  }
  if (m[4] !== '*') return `every ${days[Number(m[4])]} at ${time}`;
  return `every day at ${time}`;
};

const einEnabledNote = (ctx: RenderContext) =>
  ctx.intelligenceEnabled
    ? null
    : `${ctx.emoji.p('ein_offline')}*The Intelligence Network is not currently enabled on this server; publications will begin once staff enable it.*`;

const ein: InitTemplate[] = [
  {
    key: 'daily-intelligence',
    version: 1,
    channelKey: 'daily-intelligence',
    names: ['daily-intelligence', 'briefings', 'daily-briefing', 'intelligence'],
    render(ctx) {
      const s = ctx.cfg.intelligence.schedules;
      const tz = ctx.cfg.timezone;
      const e = baseEmbed(ctx, 'ein', 'EPOCH INTELLIGENCE NETWORK — BRIEFINGS');
      const thumb = ctx.emoji.image('intelligence_network');
      if (thumb) e.setThumbnail(thumb);
      const library = [
        ctx.commands.has('research search') ? '`/research search` — search the archive' : null,
        ctx.commands.has('research latest') ? '`/research latest` — the newest developments' : null,
        ctx.commands.has('research saved') ? '`/research saved` — items you saved' : null,
        ctx.commands.has('research subscribe') ? '`/research subscribe` — follow a topic' : null,
      ].filter((x): x is string => !!x);
      e.setDescription(
        [
          `${ctx.emoji.p('ein')}**${EIN_MOTTO}**`,
          'The EPOCH Intelligence Network monitors research publications, preprints, clinical trial registries, and official announcements, then grades each development for evidence and significance before anything is published.',
          `${ctx.emoji.p('briefing')}**Daily intelligence** — the day's notable developments, ${describeCron(s.daily, tz)}.\n**Weekly — The Next Epoch: State of Civilization** — an overview of humanity's scientific and technological progress, ${describeCron(s.weekly, tz)}.\n**Monthly progress** — long-term trends and milestones, ${describeCron(s.monthly, tz)}.`,
          library.length
            ? `**Research library**\nEvery published item is archived and searchable:\n${bullets(library)}`
            : '',
          'Summaries may be written with the help of a language model and are checked against the source record. Briefings are never padded: a quiet day produces a short briefing. Nothing here is medical or financial advice.',
          einEnabledNote(ctx) ?? '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
      return { embeds: [e.toJSON()], components: [] };
    },
  },
  {
    key: 'major-breakthroughs',
    version: 1,
    channelKey: 'major-breakthroughs',
    names: ['major-breakthroughs', 'breakthroughs'],
    render(ctx) {
      const t = ctx.cfg.intelligence.thresholds;
      const e = baseEmbed(ctx, 'ein', 'MAJOR BREAKTHROUGHS');
      const thumb = ctx.emoji.image('breakthrough');
      if (thumb) e.setThumbnail(thumb);
      const legend: Array<[Concept, string]> = [
        ['evidence_high', 'Strong evidence: peer-reviewed, replicated, or systematic'],
        ['evidence_medium', 'Credible but limited evidence'],
        ['evidence_low', 'Preliminary, anecdotal, or speculative'],
        ['clinical_trial', 'Tested in human participants'],
        ['preclinical', 'Laboratory or animal research'],
        ['retraction', 'Corrected or retracted'],
      ];
      const shown = legend.filter(([c]) => ctx.emoji.t(c));
      e.setDescription(
        [
          `${ctx.emoji.p('breakthrough')}Only the most significant scientific and technological developments appear here — those scoring at least **${t.breakthrough}/100** on the network's significance scale with adequate evidence behind them.`,
          "Exceptional claims are reviewed by a human curator before publication. Weak evidence caps a development's score no matter how exciting it sounds, and animal or cell results are never presented as human results.",
          shown.length
            ? `**Evidence markers**\n${shown.map(([c, l]) => `${ctx.emoji.p(c)}${l}`).join('\n')}`
            : '',
          'If something posted here turns out to be wrong, it is corrected publicly in place — never silently deleted.',
          einEnabledNote(ctx) ?? '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
      return { embeds: [e.toJSON()], components: [] };
    },
  },
];

// ── Build the future ─────────────────────────────────────────────────────────

const build: InitTemplate[] = [
  {
    key: 'project-showcase',
    version: 1,
    channelKey: 'project-showcase',
    names: ['project-showcase', 'projects', 'showcase'],
    pin: true,
    render(ctx) {
      const e = baseEmbed(ctx, 'build', 'PROJECT SHOWCASE');
      const thumb = ctx.emoji.image('project');
      if (thumb) e.setThumbnail(thumb);
      e.setDescription(
        [
          `${ctx.emoji.p('project')}Show the community what you are building — software, hardware, research, writing, or art about the future.`,
          '**Project template**\n```\nPROJECT NAME\n\nDescription: What are you building?\nTechnologies: Tools, languages, models, or frameworks involved.\nDevelopment status: Concept · Prototype · Active development · Released\nRepository or website: Relevant links.\nCollaboration: What kind of help or participation are you looking for?\n```',
          'Open-source work is especially welcome. Constructive feedback only — every builder is somewhere on the journey.',
        ].join('\n\n'),
      );
      return { embeds: [e.toJSON()], components: [] };
    },
  },
  {
    key: 'developers',
    version: 1,
    channelKey: 'developers',
    names: ['developers', 'dev', 'programming', 'coding'],
    render: (ctx) =>
      intro(ctx, {
        family: 'build',
        title: 'DEVELOPERS',
        concept: 'developer',
        lead: [
          'Code, infrastructure, and the practical craft of building technology.',
          "Ask for help, review each other's work, and share tools worth knowing. When asking a question, include what you tried and the exact error.",
        ],
        topics: [
          'Languages, frameworks, and tooling',
          'Infrastructure and self-hosting',
          'Open-source contribution',
          'Security and good engineering practice',
        ],
        question: 'What tool or technique has most improved how you build software?',
      }),
  },
  {
    key: 'collaboration',
    version: 1,
    channelKey: 'collaboration',
    names: ['collaboration', 'collab', 'find-collaborators'],
    render: (ctx) =>
      intro(ctx, {
        family: 'build',
        title: 'COLLABORATION',
        concept: 'collaboration',
        lead: [
          'Find collaborators for projects, research, writing, and open-source work.',
          'Describe what you are working on, the skills you are looking for, and the time commitment involved. Keep agreements clear and credit contributors generously.',
        ],
        question: 'What would you build if you had the right collaborator?',
      }),
  },
];

// ── Staff & administration ───────────────────────────────────────────────────

function cmdList(ctx: RenderContext, items: Array<[string, string]>): string {
  return items
    .filter(([c]) => ctx.commands.has(c))
    .map(([c, d]) => `\`/${c}\` — ${d}`)
    .join('\n');
}

function staffGuide(
  key: string,
  title: string,
  concept: Concept,
  lead: string,
  sections: Array<[string, Array<[string, string]>]>,
  extra?: string,
): InitTemplate {
  return {
    key,
    version: 1,
    channelKey: key,
    staff: true,
    render(ctx) {
      const e = baseEmbed(ctx, 'staff', title);
      const parts = [`${ctx.emoji.p(concept)}${lead}`];
      for (const [heading, cmds] of sections) {
        const list = cmdList(ctx, cmds);
        if (list) parts.push(`**${heading}**\n${list}`);
      }
      if (extra) parts.push(extra);
      parts.push('*Staff-only channel. Operational details here must not be shared publicly.*');
      e.setDescription(parts.join('\n\n'));
      return { embeds: [e.toJSON()], components: [] };
    },
  };
}

const staff: InitTemplate[] = [
  staffGuide(
    'staff-chat',
    'STAFF OPERATIONS GUIDE',
    'epoch',
    'Coordination for the staff team, and a reference of the tools EPOCH provides. Every staff action is audited.',
    [
      [
        'Moderation',
        [
          ['warn', 'formal warning'],
          ['timeout', 'temporary timeout'],
          ['kick', 'remove a member'],
          ['ban', 'ban a member'],
          ['purge', 'bulk-delete recent messages'],
          ['slowmode', 'set channel slowmode'],
          ['lock', 'lock a channel'],
          ['case view', 'view a case'],
          ['history', "a member's case history"],
        ],
      ],
      [
        'Verification',
        [
          ['verification status', "a member's verification state"],
          ['verification approve', 'approve a review'],
          ['verification deny', 'deny a review'],
          ['verification config', 'verification settings'],
        ],
      ],
      [
        'Server',
        [
          ['setup status', 'provisioning status and drift'],
          ['setup repair', 'restore missing structure'],
          ['initialize status', 'channel messages status'],
          ['emoji status', 'custom emoji status'],
          ['lockdown enable', 'emergency lockdown'],
          ['config view', 'current configuration'],
        ],
      ],
    ],
  ),
  staffGuide(
    'moderation-logs',
    'MODERATION LOG',
    'moderation',
    'Every moderation action is recorded here as a numbered case: who acted, on whom, why, and for how long. Cases are persistent and reversible.',
    [
      [
        'Working with cases',
        [
          ['case view', 'look up a case by number'],
          ['case revert', 'revert an action'],
          ['case recent', 'recent cases'],
          ['history', "a member's full history"],
        ],
      ],
    ],
    'Automated anti-spam actions also appear here; false positives can be reverted with one click from the review queue.',
  ),
  staffGuide(
    'verification-logs',
    'VERIFICATION LOG',
    'verification',
    'Verification events appear here: completed verifications, failed or suspicious attempts, and accounts sent to manual review.',
    [
      [
        'Reviewing members',
        [
          ['verification status', 'check a member'],
          ['verification approve', 'approve a pending member'],
          ['verification deny', 'decline a pending member'],
          ['verification reset', 'let a member start again'],
        ],
      ],
    ],
  ),
  staffGuide(
    'security-alerts',
    'SECURITY ALERTS',
    'security',
    'Raid detection, suspicious link activity, and anti-spam alerts are posted here. Treat every alert as a prompt to look, not as proof of wrongdoing.',
    [
      [
        'Responding',
        [
          ['lockdown enable', 'pause verification and lock public channels'],
          ['lockdown status', 'current lockdown state'],
          ['lockdown disable', 'restore exact previous permissions'],
          ['slowmode', 'slow a busy channel'],
        ],
      ],
    ],
  ),
  staffGuide(
    'member-reports',
    'MEMBER REPORTS',
    'warning',
    'Reports submitted by members with `/report`, and items EPOCH has queued for human review, arrive here.',
    [
      [
        'Handling reports',
        [
          ['review list', 'open review items'],
          ['case view', 'related cases'],
          ['history', 'context on a member'],
        ],
      ],
    ],
    'Acknowledge each report by acting on it or recording why no action was needed. Reporters are never identified to the reported member.',
  ),
  staffGuide(
    'intelligence-review',
    'INTELLIGENCE NETWORK ADMINISTRATION',
    'analysis',
    'Exceptional claims awaiting curator approval, reported inaccuracies, and corrections for the EPOCH Intelligence Network.',
    [
      [
        'Curating',
        [
          ['intelligence review', 'items awaiting review'],
          ['intelligence correct', 'publish a correction'],
          ['intelligence status', 'network health'],
          ['intelligence sources', 'source health'],
          ['intelligence budget', 'model usage and spend'],
        ],
      ],
      [
        'Administration',
        [
          ['intelligence config', 'thresholds and posting limits'],
          ['intelligence pause', 'pause publishing'],
          ['intelligence resume', 'resume publishing'],
          ['source add', 'add a source'],
          ['source toggle', 'enable or disable a source'],
        ],
      ],
    ],
  ),
  staffGuide(
    'bot-status',
    'EPOCH SYSTEM STATUS',
    'status',
    'Provisioning reports, emoji and initialization reports, and health notices from EPOCH appear here.',
    [
      [
        'Status',
        [
          ['epoch status', 'health and version'],
          ['setup status', 'server structure'],
          ['emoji status', 'custom emojis'],
          ['initialize status', 'channel messages'],
          ['intelligence status', 'intelligence network'],
        ],
      ],
    ],
  ),
];

// ── Full-preset channels (present when /setup update enables them) ───────────────

const extended: InitTemplate[] = [
  {
    key: 'anti-aging-research',
    version: 1,
    channelKey: 'anti-aging-research',
    names: ['anti-aging-research', 'anti-aging', 'aging-research', 'rejuvenation'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transhumanism',
        title: 'ANTI-AGING RESEARCH',
        concept: 'dna',
        channelKey: 'anti-aging-research',
        lead: [
          'The biology of aging, examined closely: why cells and tissues decline, and which interventions might slow or reverse it.',
          'Share papers and trials with their evidence level — cell, animal, or human — and keep claims proportionate to the data.',
        ],
        topics: [
          'Hallmarks of aging',
          'Senolytics and senomorphics',
          'Partial epigenetic reprogramming',
          'Regenerative medicine and stem cells',
          'Biomarkers and aging clocks',
        ],
        question: 'Which hallmark of aging do you think is most fundamental?',
        note: `${ctx.emoji.p('warning')}Experimental findings are not treatments. Nothing here is medical advice.`,
      }),
  },
  {
    key: 'biological-immortality',
    version: 1,
    channelKey: 'biological-immortality',
    names: ['biological-immortality', 'immortality', 'radical-life-extension', 'cryonics'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transhumanism',
        title: 'BIOLOGICAL IMMORTALITY',
        concept: 'immortality',
        channelKey: 'biological-immortality',
        lead: [
          'Negligible senescence, radical life extension, and cryonics: the long-range goal of ending involuntary death from aging.',
          'Some organisms show remarkably slow aging; no intervention has yet achieved this in humans. Discuss the science, the ethics, and the open questions honestly.',
        ],
        topics: [
          'Negligible senescence in nature',
          'Longevity escape velocity as a concept',
          'Cryonics and preservation science',
          'Ethics and social consequences of radical life extension',
        ],
        question: 'If aging could be stopped, what would you want society to change first?',
      }),
  },
  {
    key: 'digital-immortality',
    version: 1,
    channelKey: 'digital-immortality',
    names: ['digital-immortality', 'digital-continuity'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transcendence',
        title: 'DIGITAL IMMORTALITY',
        concept: 'immortality',
        channelKey: 'digital-immortality',
        lead: [
          'Could a person continue to exist through digital means — and would that continuation still be them?',
          'From personal archives and memory preservation to speculative whole-mind emulation, this channel explores digital continuity of identity. None of the stronger forms exists today.',
        ],
        topics: [
          'Personal identity and continuity',
          'Memory preservation and digital legacies',
          'Emulation versus simulation of a person',
          'Rights and ethics of digital persons',
        ],
        question: 'What would have to be preserved for a digital continuation to count as you?',
      }),
  },
  {
    key: 'simulation-theory',
    version: 1,
    channelKey: 'simulation-theory',
    names: ['simulation-theory', 'simulation', 'simulation-hypothesis'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transcendence',
        title: 'SIMULATION THEORY',
        concept: 'simulation',
        channelKey: 'simulation-theory',
        lead: [
          'Is our reality a computation? Simulation arguments raise deep questions about physics, probability, and what counts as real.',
          'Rigorous arguments and their critiques are equally welcome — this is a philosophical hypothesis, not an established fact.',
        ],
        topics: [
          'The simulation argument and its assumptions',
          'Physics and computational limits',
          'Testability and falsifiability',
          'Ethics of simulating minds',
        ],
        question: 'Would discovering we live in a simulation change how you choose to live?',
      }),
  },
  {
    key: 'virtual-worlds',
    version: 1,
    channelKey: 'virtual-worlds',
    names: ['virtual-worlds', 'metaverse', 'augmented-reality'],
    render: (ctx) =>
      intro(ctx, {
        family: 'transcendence',
        title: 'VIRTUAL WORLDS',
        concept: 'simulation',
        channelKey: 'virtual-worlds',
        lead: [
          'Persistent virtual worlds, shared metaverses, and augmented reality layered over the physical one.',
          'Discuss the platforms that exist today, what makes a virtual world worth inhabiting, and where the technology is heading.',
        ],
        topics: [
          'Persistent and shared worlds',
          'Augmented reality',
          'Digital economies and ownership',
          'Identity and community in virtual spaces',
        ],
        question: 'What would make a virtual world feel as meaningful as the physical one?',
      }),
  },
  {
    key: 'cosmism',
    version: 1,
    channelKey: 'cosmism',
    names: ['cosmism', 'russian-cosmism'],
    render: (ctx) =>
      intro(ctx, {
        family: 'philosophy',
        title: 'COSMISM',
        concept: 'cosmism',
        channelKey: 'cosmism',
        lead: [
          "Cosmism is a family of ideas — from nineteenth-century Russian thinkers to modern futurists — holding that humanity's destiny lies in expanding intelligence, life, and understanding throughout the cosmos.",
          'Explore its history, its modern forms, and its critics. No one is expected to share its worldview.',
        ],
        topics: [
          'History of cosmist thought',
          'Modern cosmism and the long-term future',
          'Life extension, resurrection, and space in cosmist ideas',
          'Critiques and alternatives',
        ],
        question: 'What do you think intelligent life ultimately owes the universe — if anything?',
      }),
  },
  {
    key: 'technological-spirituality',
    version: 1,
    channelKey: 'technological-spirituality',
    names: ['technological-spirituality', 'techno-spirituality', 'technospirituality', 'spirituality'],
    render: (ctx) =>
      intro(ctx, {
        family: 'philosophy',
        title: 'TECHNOLOGICAL SPIRITUALITY',
        concept: 'technospirituality',
        channelKey: 'technological-spirituality',
        lead: [
          'Where technology meets meaning, transcendence, and the sacred: how transformative technology shapes — and is shaped by — spiritual and religious perspectives.',
          'All traditions, and none, are welcome. No one is pressured to adopt any belief, and respectful disagreement is expected.',
        ],
        topics: [
          'Religious and secular responses to transformative technology',
          'Meaning and purpose in a technological age',
          'Transcendence as a technological aspiration',
          'Ethics shared across traditions',
        ],
        question: 'Can technology answer questions of meaning, or only change the questions?',
      }),
  },
  {
    key: 'future-of-humanity',
    version: 1,
    channelKey: 'future-of-humanity',
    names: ['future-of-humanity', 'future-civilization', 'long-term-future'],
    render: (ctx) =>
      intro(ctx, {
        family: 'philosophy',
        title: 'FUTURE OF HUMANITY',
        concept: 'civilization',
        channelKey: 'future-of-humanity',
        lead: [
          'Long-term trajectories for civilization: where humanity could be in a century, a millennium, or a million years.',
          'Think big, reason carefully, and label speculation as speculation.',
        ],
        topics: [
          'Civilizational risks and resilience',
          'Multiplanetary and interstellar futures',
          'Human–SI coexistence',
          'Values worth carrying into the far future',
        ],
        question: 'What would a flourishing civilization look like a thousand years from now?',
      }),
  },
  {
    key: 'predictions',
    version: 2,
    channelKey: 'predictions',
    names: ['predictions', 'forecasts', 'forecasting'],
    pin: true,
    render(ctx) {
      const e = baseEmbed(ctx, 'identity', 'EPOCH FORECASTS');
      const thumb = ctx.emoji.image('prediction');
      if (thumb) e.setThumbnail(thumb);
      e.setDescription(
        [
          `${ctx.emoji.p('prediction')}Each card below is a yes/no question about technological progress, tied to an EPOCH Observatory tracker. Predict how likely it is — and discuss your reasoning in the card’s thread.`,
          `**How to predict**\n${bullets([
            'Press **Make a prediction** on a card and enter a probability from 1 to 99 %.',
            'Update it whenever new evidence arrives, until the question closes.',
            `${joinPresent(cmdIf(ctx, 'predict list'), cmdIf(ctx, 'predict mine'), cmdIf(ctx, 'predict leaderboard')) || 'Use the buttons on each card.'}`,
          ])}`,
          `**How scoring works**\nForecasts are scored with the **Brier score** (0 is perfect; always saying 50% scores 0.25), averaged over the whole time a question is open. Before your first prediction you count as 50%, so early, well-calibrated forecasts score best and last-minute guesses gain little. Honest probabilities always score best on average. There is no money involved — only reputation.`,
          `**Questions**\nStaff create questions with precise resolution criteria and resolve them against a cited source. A question that cannot be resolved fairly is annulled and not scored. Suggest a question in a thread or with ${cmdIf(ctx, 'suggest') ?? 'the suggestions channel'}.`,
          `**Etiquette** — argue evidence, not people. Share sources. Changing your mind is a strength here.`,
          `*${MOTTO}*`,
        ].join('\n\n'),
      );
      return { embeds: [e.toJSON()], components: [] };
    },
  },
  {
    key: 'open-source',
    version: 1,
    channelKey: 'open-source',
    names: ['open-source', 'oss', 'opensource'],
    render: (ctx) =>
      intro(ctx, {
        family: 'build',
        title: 'OPEN SOURCE',
        concept: 'developer',
        lead: [
          'Open-source projects, contributions, and the culture of building in public.',
          "Share projects looking for contributors, good first issues, and the tools you rely on. Respect each project's licence and contribution guidelines.",
        ],
        question: 'Which open-source project has had the biggest impact on your work?',
      }),
  },
  {
    key: 'community-projects',
    version: 1,
    channelKey: 'community-projects',
    names: ['community-projects', 'epoch-projects'],
    render: (ctx) =>
      intro(ctx, {
        family: 'build',
        title: 'COMMUNITY PROJECTS',
        concept: 'project',
        lead: [
          'Projects built by and for The Next Epoch — tools, research, writing, and anything that helps the community.',
          'Propose a project, gather collaborators, and post progress updates here.',
        ],
        question: 'What should this community build together first?',
      }),
  },
];

const radarPanels: InitTemplate[] = (
  [
    [
      'ai-radar',
      'EPOCH RADAR',
      'Inspect public artifacts through the evidence controls on each discovery. A technical observation and a verified official announcement have different verification labels.',
      false,
    ],
    [
      'radar-discussion',
      'RADAR DISCUSSION',
      'Compare sources and versions when discussing a discovery. Use the fact-check control on the Radar card to ask moderators to verify a claim.',
      false,
    ],
    [
      'radar-review',
      'RADAR REVIEW',
      'Open the pending revisions in Radar, inspect the recorded artifact evidence, and approve or reject the exact revision. Corrections stay attached to the original announcement.',
      true,
    ],
  ] as const
).map(([key, title, text, staff]) => ({
  key,
  channelKey: key,
  version: 1,
  staff,
  render: (ctx) => ({
    embeds: [
      baseEmbed(ctx, 'ein', title)
        .setDescription(`${ctx.emoji.p('ein')}${text}`)
        .toJSON(),
    ],
    components: [],
  }),
}));

export const TEMPLATES: InitTemplate[] = [
  ...radarPanels,
  welcome,
  rules,
  verification,
  announcements,
  recruitment,
  serverGuide,
  rolesMenu,
  ...commons,
  ...si,
  ...transhumanism,
  ...transcendence,
  ...philosophy,
  ...science,
  ...ein,
  ...build,
  ...extended,
  ...UTILITY_TEMPLATES,
  ...staff,
];

export const TEMPLATE_BY_KEY = new Map(TEMPLATES.map((t) => [t.key, t]));
export const PROVISIONED_TEMPLATE: Record<ProvisionedKey, InitTemplate> = {
  welcome,
  rules,
  verification,
  'server-guide': serverGuide,
  'roles-menu': rolesMenu,
};
