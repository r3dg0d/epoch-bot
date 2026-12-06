import { EmbedBuilder, PermissionFlagsBits, type Guild, type MessageCreateOptions } from 'discord.js';
import type { Database } from '../database/db.js';
import { BRAND, EPOCH_FOOTER } from './socialRender.js';

export const YOUTUBE_GUILD = '1575022906973356113';
const TITLE = 'The Next Epoch is officially on YouTube! 🎬';
const VIDEO = 'https://www.youtube.com/watch?v=e91EsYQs9TU';
const CHANNEL = 'https://www.youtube.com/@TheNextEpochHQ';
const NOTIFICATION =
  '@everyone We officially have a YouTube channel now, and our very first video is live! Go check it out, let us know what you think, and consider subscribing to support The Next Epoch. This is just the beginning! 🚀';

export function youtubeLaunchPayload(): MessageCreateOptions {
  return {
    content: VIDEO,
    embeds: [
      new EmbedBuilder()
        .setColor(BRAND.champagne)
        .setTitle(TITLE)
        .setDescription(
          [
            '**Our first film is live: [Humanity Is Not the Final Form of Intelligence | Beyond Biology](' +
              VIDEO +
              ').**',
            'The film starts with the first living cells and asks where intelligence might go from here. It explores AI, brain-computer interfaces, and regenerative medicine, then imagines what might happen if those technologies let us change limits we’ve always taken for granted.',
            '**[Subscribe to The Next Epoch](' + CHANNEL + ')**',
            'After you watch, tell us what you found most compelling, or what you think we got wrong.',
            '**The future is ours to build.**',
          ].join('\n\n'),
        )
        .setFooter({ text: EPOCH_FOOTER }),
    ],
    allowedMentions: { parse: [] },
    nonce: 'epoch-youtube-launch-1',
    enforceNonce: true,
  };
}

type Receipt = {
  channel_id: string;
  phase: 'posting' | 'posted' | 'notifying' | 'done';
  announcement_id: string | null;
  notification_id: string | null;
  mentioned_everyone: number | null;
};

export async function publishYouTubeLaunch(db: Database, guild: Guild, channelId: string) {
  if (guild.id !== YOUTUBE_GUILD) throw new Error('This launch is restricted to The Next Epoch.');
  const current = () =>
    db.get<Receipt>('SELECT * FROM youtube_launch_receipt WHERE guild_id = ?', [guild.id]);
  const row = current();
  if (row && row.channel_id !== channelId)
    throw new Error('Recorded launch channel differs; inspect it manually.');
  if (row?.phase === 'done') return row;
  if (row?.phase === 'posting' || row?.phase === 'notifying')
    throw new Error(
      'A previous send may have reached Discord. Inspect #announcements before taking further action.',
    );

  const channel = await guild.channels.fetch(channelId);
  if (!channel?.isSendable() || channel.isThread() || channel.name !== 'announcements')
    throw new Error('The configured #announcements channel is not available.');
  const me = await guild.members.fetchMe();
  const permissions = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.MentionEveryone,
  ];
  if (!channel.permissionsFor(me)?.has(permissions))
    throw new Error('EPOCH needs send, embed, history, and Mention Everyone permissions in #announcements.');

  let id = row?.announcement_id;
  if (!id) {
    const recent = await channel.messages.fetch({ limit: 100, cache: false });
    if (
      recent.some(
        (message) => message.content.includes(VIDEO) || message.embeds.some((e) => e.title === TITLE),
      )
    )
      throw new Error(
        'The first video already appears in #announcements. Check for an existing launch before posting.',
      );
    const claim = db.run(
      'INSERT OR IGNORE INTO youtube_launch_receipt (guild_id, channel_id, phase) VALUES (?, ?, ?)',
      [guild.id, channelId, 'posting'],
    );
    if (!claim.changes) throw new Error('Another invocation already claimed this launch.');
    const posted = await channel.send(youtubeLaunchPayload());
    id = posted.id;
    db.run("UPDATE youtube_launch_receipt SET phase = 'posted', announcement_id = ? WHERE guild_id = ?", [
      id,
      guild.id,
    ]);
  }

  const announcement = await channel.messages.fetch(id);
  if (announcement.author.id !== me.id || !announcement.embeds.some((e) => e.title === TITLE))
    throw new Error('The recorded announcement no longer matches the launch embed.');
  const claim = db.run(
    "UPDATE youtube_launch_receipt SET phase = 'notifying' WHERE guild_id = ? AND phase = 'posted'",
    [guild.id],
  );
  if (!claim.changes) throw new Error('Another invocation already claimed the launch notification.');
  const reply = await announcement.reply({
    content: NOTIFICATION,
    allowedMentions: { parse: ['everyone'], repliedUser: false },
    failIfNotExists: true,
    nonce: 'epoch-youtube-ping-1',
    enforceNonce: true,
  });
  db.run(
    "UPDATE youtube_launch_receipt SET phase = 'done', notification_id = ?, mentioned_everyone = ? WHERE guild_id = ?",
    [reply.id, reply.mentions.everyone, guild.id],
  );
  return current()!;
}
