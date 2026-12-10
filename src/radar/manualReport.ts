import { EmbedBuilder, PermissionFlagsBits, type Guild, type MessageCreateOptions } from 'discord.js';
import { BRAND, EPOCH_FOOTER } from '../community/socialRender.js';

/**
 * One-off community report in #ai-radar about GPT-6.3 Astra. It is NOT a Radar detection: the strings
 * were shared on X from a signed-in web app, and Radar found them in no public release, so the post
 * says so plainly. No mentions; a duplicate already in the channel is never posted again.
 */
export const ASTRA_TITLE = 'Unverified report: GPT-6.3 Astra';
export const ASTRA_SOURCE = 'https://x.com/sonuv_dev/status/2130952821927555465';

export function astraReportPayload(): MessageCreateOptions {
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(BRAND.champagne)
        .setTitle(ASTRA_TITLE)
        .setURL(ASTRA_SOURCE)
        .setDescription(
          [
            '**What was shared:** [@sonuv_dev on X](' +
              ASTRA_SOURCE +
              ') posted screenshots of alleged code strings naming **GPT-6.3 Astra**: workspace access keys, reasoning modes from low through max (plus “ultra” and “persistent”), and fast and ultrafast speed tiers, apparently from ChatGPT’s Codex Enterprise web app. The same screenshots show two alleged Claude early-access codenames, **nougat** and **fruitcake**, in another product’s code.',
            '**Status: unverified.** This is a community report, not a Radar detection. Radar scans public releases, and these names appear in none we checked: Codex CLI 0.177.0-alpha.2.1 through alpha.7, and Amp CLI builds from December 6–10. Neither OpenAI nor Anthropic has announced these models.',
            'Treat it as a rumor until a primary source confirms it. Discuss it in #radar-discussion.',
          ].join('\n\n'),
        )
        .setFooter({ text: `${EPOCH_FOOTER}  ·  RADAR  ·  COMMUNITY REPORT` }),
    ],
    allowedMentions: { parse: [] },
    nonce: 'epoch-radar-astra-1',
    enforceNonce: true,
  };
}

export async function postAstraReport(guild: Guild, channelId: string): Promise<string> {
  const channel = await guild.channels.fetch(channelId);
  if (!channel?.isSendable() || channel.isThread() || channel.name !== 'ai-radar')
    throw new Error('The configured #ai-radar channel is not available.');
  const me = await guild.members.fetchMe();
  if (
    !channel
      .permissionsFor(me)
      ?.has([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
      ])
  )
    throw new Error('EPOCH needs view, history, send and embed permissions in #ai-radar.');
  const recent = await channel.messages.fetch({ limit: 100, cache: false });
  const existing = recent.find((m) => m.author.id === me.id && m.embeds.some((e) => e.title === ASTRA_TITLE));
  if (existing) return existing.id;
  return (await channel.send(astraReportPayload())).id;
}
