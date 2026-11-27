/** Initialization messages for the UTILITIES category (#bump, #bot-commands, #epoch-assistant, #server-partnerships). */
import { ButtonStyle } from 'discord.js';
import { CID } from '../components/ids.js';
import { EIN_MOTTO, MOTTO, baseEmbed, bullets, button, buttonRow, type RenderContext } from './compose.js';
import type { InitTemplate } from './templates.js';

const cmd = (ctx: RenderContext, path: string, label = `/${path}`) =>
  ctx.commands.has(path) ? `\`${label}\`` : null;
const ch = (ctx: RenderContext, key: string) => (ctx.channelId(key) ? `<#${ctx.channelId(key)}>` : `#${key}`);
const list = (...xs: Array<string | null>) => xs.filter(Boolean).join(' · ');

export const UTILITY_TEMPLATES: InitTemplate[] = [
  {
    key: 'bump',
    version: 2,
    channelKey: 'bump',
    names: ['bump', 'bumps', 'bump-channel'],
    pin: true,
    render(ctx) {
      const e = baseEmbed(ctx, 'identity', 'HELP ADVANCE THE NEXT EPOCH');
      const thumb = ctx.emoji.image('promotion');
      if (thumb) e.setThumbnail(thumb);
      e.setDescription(
        [
          `${ctx.emoji.p('promotion')}The Next Epoch grows through people who find us in public server directories. Each manual bump lifts us back to the top of a directory for a while, so curious minds who share our interests can discover the community.`,
          `**How to bump**\n1. Type **/bump** here and choose the command from **DISBOARD** (not another bot).\n2. DISBOARD replies **Bump done** when it worked — EPOCH records it and thanks you.\n3. If DISBOARD asks you to wait, the server was bumped recently. The cooldown is two hours.`,
          `**Reminders**\nPress **Remind me** (or ${cmd(ctx, 'promotion subscribe') ?? 'the button'}) to receive the optional **Bump Reminder** role. EPOCH mentions it here when a bump is available — never a server-wide ping, and you can opt out any time.`,
          `**Your contribution**\n${list(cmd(ctx, 'promotion stats'), cmd(ctx, 'promotion leaderboard'), cmd(ctx, 'promotion status'), cmd(ctx, 'listings'))}\nThe live dashboard below shows availability, statistics and our directory listings.`,
          `**Promotion rules**\n${bullets([
            'Bump by hand, with your own account. Automated bumping, scripts, self-bots and alt accounts break the directories’ rules and can get The Next Epoch delisted.',
            'Never pressure or pay anyone to bump or vote.',
            'Keep this channel for bumping — conversation belongs in the community channels.',
          ])}`,
          `*${MOTTO}*`,
        ].join('\n\n'),
      );
      return {
        embeds: [e.toJSON()],
        components: [
          buttonRow(
            button(CID.promoSub, 'Remind me', ButtonStyle.Success, ctx.emoji.component('reminder')),
            button(CID.promoHowTo, 'How to bump', ButtonStyle.Primary),
            button(
              CID.promoBoard('weekly'),
              'Leaderboard',
              ButtonStyle.Secondary,
              ctx.emoji.component('leaderboard'),
            ),
          ),
        ],
      };
    },
  },
  {
    key: 'bot-commands',
    version: 3,
    channelKey: 'bot-commands',
    names: ['bot-commands', 'commands', 'bots', 'bot-spam'],
    pin: true,
    render(ctx) {
      const e = baseEmbed(ctx, 'ein', 'EPOCH UTILITIES');
      const thumb = ctx.emoji.image('compute');
      if (thumb) e.setThumbnail(thumb);
      e.setDescription(
        [
          `${ctx.emoji.p('compute')}This is the place for bot commands, so discussion channels stay readable.`,
          `**Available commands**\n${bullets(
            [
              list(cmd(ctx, 'stats'), cmd(ctx, 'profile'), cmd(ctx, 'epoch statistics')) &&
                `Statistics: ${list(cmd(ctx, 'stats'), cmd(ctx, 'profile'), cmd(ctx, 'epoch statistics'))}`,
              list(cmd(ctx, 'promotion leaderboard'), cmd(ctx, 'promotion status')) &&
                `Community promotion: ${list(cmd(ctx, 'promotion leaderboard'), cmd(ctx, 'promotion status'))}`,
              list(cmd(ctx, 'research search'), cmd(ctx, 'research latest'), cmd(ctx, 'intel topic')) &&
                `Research: ${list(cmd(ctx, 'research search'), cmd(ctx, 'research latest'), cmd(ctx, 'intel topic'))}`,
              list(
                cmd(ctx, 'observatory overview'),
                cmd(ctx, 'predict list'),
                cmd(ctx, 'predict leaderboard'),
              ) &&
                `Observatory & forecasts: ${list(cmd(ctx, 'observatory overview'), cmd(ctx, 'predict list'), cmd(ctx, 'predict leaderboard'))}`,
              list(cmd(ctx, 'socials'), cmd(ctx, 'listings'), cmd(ctx, 'support')) &&
                `Beyond Discord — our subreddit, wiki, socials and listings: ${list(cmd(ctx, 'socials'), cmd(ctx, 'listings'), cmd(ctx, 'support'))}`,
              list(cmd(ctx, 'topic random'), cmd(ctx, 'poll')) &&
                `Fun & discussion: ${list(cmd(ctx, 'topic random'), cmd(ctx, 'poll'))}`,
              `Roles: choose interests and notifications in ${ch(ctx, 'roles')}`,
            ].filter((x): x is string => !!x),
          )}`,
          `**Appropriate use**\n${bullets([
            'Short command sessions; take longer conversations to the topical channels.',
            'Moderation, verification and reporting commands work everywhere — you never need to come here to report a problem.',
            'Other bots may answer here too when staff have allowed them.',
          ])}`,
          `**Cooldowns**\nCommands are rate-limited per member (about 20 per minute), and this channel has a short slowmode. Many answers are private (only you can see them).`,
          `**Help**\n${list(cmd(ctx, 'epoch help'))} explains everything EPOCH can do. Questions for people belong in ${ch(ctx, 'questions')}; questions for EPOCH belong in ${ch(ctx, 'epoch-assistant')}.`,
        ].join('\n\n'),
      );
      return { embeds: [e.toJSON()], components: [] };
    },
  },
  {
    key: 'epoch-assistant',
    version: 1,
    channelKey: 'epoch-assistant',
    names: ['epoch-assistant', 'assistant', 'ask-epoch', 'epoch'],
    pin: true,
    sticker: 'observe-analyze-advance',
    render(ctx) {
      const e = baseEmbed(ctx, 'ein', 'EPOCH INTELLIGENCE INTERFACE');
      const thumb = ctx.emoji.image('assistant');
      if (thumb) e.setThumbnail(thumb);
      e.setDescription(
        [
          `${ctx.emoji.p('assistant')}Talk with EPOCH, The Next Epoch’s synthetic intelligence (SI). **Mention @EPOCH** or **reply to one of its messages** to ask something; start a thread to keep a longer conversation together.`,
          `**Topics**\nScientific research · synthetic intelligence and superintelligence · transhumanism and radical longevity · neuroscience and brain-computer interfaces · robotics · space exploration · philosophy · programming and open source · virtual reality · future technologies · questions about the community.`,
          `**Commands**\n${list(cmd(ctx, 'ask'), cmd(ctx, 'explain'), cmd(ctx, 'summarize'), cmd(ctx, 'debate'), cmd(ctx, 'forecast'))}\n${list(cmd(ctx, 'research search'), cmd(ctx, 'research query'), cmd(ctx, 'research sources'), cmd(ctx, 'epoch help'))}`,
          `**How EPOCH labels claims**\n${bullets([
            '**Established evidence** — well replicated, broad consensus',
            '**Peer-reviewed research** — published after review, not necessarily replicated',
            '**Preliminary findings** — preprints, small, early or animal studies',
            '**Expert opinion** · **Hypothesis** · **Prediction** · **Speculation**',
          ])}\nWhen it draws on the ${ctx.emoji.p('ein')}EPOCH Intelligence Network archive it cites records as \`EIN-<number>\`.`,
          `**Try asking**\n${bullets([
            'Explain longevity escape velocity.',
            'What is recursive self-improvement?',
            'Summarize recent advances in brain-computer interfaces.',
            'Explain the challenges of whole-brain emulation.',
            'What technologies could enable full-dive virtual reality?',
            'Find relevant research in the EPOCH Intelligence Network archive.',
          ])}`,
          `**Usage limits**\nAbout ${ctx.cfg.si.perUserPerHour} requests per member per hour, plus a daily allowance and a server-wide ceiling. Busy moments queue briefly.`,
          `**Important limitations**\n${bullets([
            'EPOCH is a language model. It can be wrong, it is not conscious or superintelligent, and it is not medical, legal or financial advice.',
            'It cannot browse the web, see other channels, or take actions on the server. It never invents sources — if it does not know, it says so.',
            'Messages you send to EPOCH are processed by the configured model provider. Opt out any time with `/si privacy opt-out`.',
          ])}`,
          `*${EIN_MOTTO}*`,
        ].join('\n\n'),
      );
      return { embeds: [e.toJSON()], components: [] };
    },
  },
  {
    key: 'server-partnerships',
    version: 1,
    channelKey: 'server-partnerships',
    names: ['server-partnerships', 'partnerships', 'partners'],
    pin: true,
    render(ctx) {
      const e = baseEmbed(ctx, 'identity', 'COMMUNITY PARTNERSHIPS');
      const thumb = ctx.emoji.image('partnership');
      if (thumb) e.setThumbnail(thumb);
      e.setDescription(
        [
          `${ctx.emoji.p('partnership')}The Next Epoch partners with communities that share our curiosity about the future: synthetic intelligence and superintelligence, transhumanism and longevity, accelerationism and futurism, science, robotics, philosophy, open source, virtual reality and space exploration.`,
          `**Objectives**\nJoint events and discussions, shared research, collaborative projects, and introducing thoughtful people to each other. We choose partners for relevance and community quality — not member counts.`,
          `**Eligibility**\n${bullets([
            'A community active in at least one of the areas above',
            'Follows Discord’s Terms of Service and Community Guidelines',
            'Healthy moderation and respectful culture',
            'A permanent invite link and a representative staff can talk to',
          ])}`,
          `**Application process**\nPress **Apply for partnership** below${cmd(ctx, 'partnership apply') ? ` or use ${cmd(ctx, 'partnership apply')}` : ''}. The form takes two short steps. Follow your application with ${cmd(ctx, 'partnership status') ?? '`/partnership status`'}.`,
          `**Review**\nStaff review every application privately. Nothing is announced until staff approve it, and EPOCH never contacts other communities on its own.`,
          `**Expectations**\nPartners keep their invite valid, treat each other’s members with respect, and avoid unsolicited advertising in member DMs. Partnerships can be suspended or ended if that changes.`,
          `*${MOTTO}*`,
        ].join('\n\n'),
      );
      return {
        embeds: [e.toJSON()],
        components: [
          buttonRow(
            button(
              CID.partnerApply,
              'Apply for partnership',
              ButtonStyle.Primary,
              ctx.emoji.component('partnership'),
            ),
          ),
        ],
      };
    },
  },
  {
    key: 'reddit-feed',
    version: 1,
    channelKey: 'reddit-feed',
    names: ['reddit-feed', 'reddit'],
    pin: true,
    render(ctx) {
      const e = baseEmbed(ctx, 'identity', 'THE NEXT EPOCH ON REDDIT');
      const thumb = ctx.emoji.image('community');
      if (thumb) e.setThumbnail(thumb);
      e.setDescription(
        [
          `${ctx.emoji.p('community')}New discussions from our subreddit appear here, delivered by **EPOCH Bridge**. Press **View Discussion** on any post to read and reply on Reddit.`,
          `**Weekly discussions** — ${list(cmd(ctx, 'reddit schedule')) || 'see the subreddit'}\nIntelligence Monday · Transhumanist Tuesday · Future Horizons · Beyond Biology · Frontier Friday · Philosophical Saturday · The Epoch Weekly`,
          `**More** — ${list(cmd(ctx, 'reddit info'), cmd(ctx, 'reddit latest'), cmd(ctx, 'reddit stats'))}`,
          'Removed or spam-filtered posts are never shown here, and a notification disappears if its post is removed.',
          `*${MOTTO}*`,
        ].join('\n\n'),
      );
      return { embeds: [e.toJSON()], components: [] };
    },
  },
];
