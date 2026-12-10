import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AttachmentBuilder,
  EmbedBuilder,
  PermissionFlagsBits,
  type Guild,
  type MessageCreateOptions,
} from 'discord.js';
import type { Database } from '../database/db.js';
import { findAssetsDir } from '../emojis/generator.js';
import { BRAND, EPOCH_FOOTER } from './socialRender.js';
import { YOUTUBE_GUILD } from './youtubeLaunch.js';

/**
 * One-time announcement of Kairo, the new mascot, posted the same way as the YouTube launch: an embed
 * (with Kairo's hero art) in #announcements, then one reply that mentions @everyone. A receipt in the
 * database makes the two steps idempotent: a repeated or interrupted run never posts twice.
 */
export const KAIRO_TITLE = 'Meet Kairo, The Next Epoch’s new mascot! ✨';
const IMAGE = 'kairo.png';

export const KAIRO_NOTIFICATION =
  '@everyone Say hi to **Kairo**, our new mascot! 👋 EPOCH can now spot new AI models in official tools before the labs announce them, and thanks to our boosters the server has a ton of new emojis, stickers and soundboard sounds. If you can, please boost the server: it unlocks more emoji slots and could even get us a custom **EPCH** server tag for your profile! 🚀';

export function kairoHeroPath(): string {
  return join(findAssetsDir(), '..', 'mascot', 'reference', 'kairo-hero.png');
}

export function kairoLaunchPayload(image: Buffer = readFileSync(kairoHeroPath())): MessageCreateOptions {
  return {
    files: [new AttachmentBuilder(image, { name: IMAGE, description: 'Kairo, The Next Epoch mascot' })],
    embeds: [
      new EmbedBuilder()
        .setColor(BRAND.champagne)
        .setTitle(KAIRO_TITLE)
        .setDescription(
          [
            '**This is Kairo**, a small hovering companion with an orbit ring and a spark of intelligence riding it. The name comes from *kairos*, the Greek word for the right moment. Kairo is curious, upbeat and a little earnest: it asks good questions, reads the source before getting excited, and cheers loudest for other people’s breakthroughs.',
            '**Kairo is already all over the server.** There are new Kairo emojis for nearly every reaction (celebrate, facepalm, computing, overheating, popcorn, “well, actually”…), plus animated stickers and its own chirpy soundboard sounds.',
            '**You may have noticed EPOCH getting smarter, too.**\n• **Radar** now reads the official tools the big AI labs ship, including the compiled CLI builds, and flags model names that show up there before launch, so we can catch new model drops before they’re officially announced.\n• **/search** now plans research for complex questions, reads the sources, and answers with citations.',
            '**More emojis, stickers and sounds, thanks to you.** Thanks to Vincent and everyone else who boosted, the server reached boost level 1, which unlocked more emoji slots, more stickers and more soundboard sounds.',
            '**Want to help?** Boosting makes a huge difference. Every boost brings us closer to more emoji slots, and enough boosts could unlock a custom **EPCH** server tag you can show on your Discord profile.',
            '**Welcome Kairo to The Next Epoch!**',
          ].join('\n\n'),
        )
        .setImage(`attachment://${IMAGE}`)
        .setFooter({ text: EPOCH_FOOTER }),
    ],
    allowedMentions: { parse: [] },
    nonce: 'epoch-kairo-launch-1',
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

/**
 * The receipt table, created here if missing: migration numbers from parallel branches can collide, and
 * a skipped migration must never stop this one-off from running safely.
 */
function ensureReceipt(db: Database) {
  db.run(`CREATE TABLE IF NOT EXISTS kairo_launch_receipt (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN ('posting', 'posted', 'notifying', 'done')),
    announcement_id TEXT,
    notification_id TEXT,
    mentioned_everyone INTEGER
  )`);
}

export async function publishKairoLaunch(db: Database, guild: Guild, channelId: string) {
  if (guild.id !== YOUTUBE_GUILD) throw new Error('This announcement is restricted to The Next Epoch.');
  ensureReceipt(db);
  // Fail before posting anything if the art did not ship.
  readFileSync(kairoHeroPath());
  const current = () => db.get<Receipt>('SELECT * FROM kairo_launch_receipt WHERE guild_id = ?', [guild.id]);
  const row = current();
  if (row && row.channel_id !== channelId)
    throw new Error('Recorded announcement channel differs; inspect it manually.');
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
    PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.MentionEveryone,
  ];
  if (!channel.permissionsFor(me)?.has(permissions))
    throw new Error(
      'EPOCH needs send, embed, attach, history, and Mention Everyone permissions in #announcements.',
    );

  let id = row?.announcement_id;
  if (!id) {
    const recent = await channel.messages.fetch({ limit: 100, cache: false });
    if (recent.some((message) => message.embeds.some((e) => e.title === KAIRO_TITLE)))
      throw new Error('The Kairo announcement already appears in #announcements.');
    const claim = db.run(
      'INSERT OR IGNORE INTO kairo_launch_receipt (guild_id, channel_id, phase) VALUES (?, ?, ?)',
      [guild.id, channelId, 'posting'],
    );
    if (!claim.changes) throw new Error('Another invocation already claimed this announcement.');
    const posted = await channel.send(kairoLaunchPayload());
    id = posted.id;
    db.run("UPDATE kairo_launch_receipt SET phase = 'posted', announcement_id = ? WHERE guild_id = ?", [
      id,
      guild.id,
    ]);
  }

  const announcement = await channel.messages.fetch(id);
  if (announcement.author.id !== me.id || !announcement.embeds.some((e) => e.title === KAIRO_TITLE))
    throw new Error('The recorded announcement no longer matches the Kairo embed.');
  const claim = db.run(
    "UPDATE kairo_launch_receipt SET phase = 'notifying' WHERE guild_id = ? AND phase = 'posted'",
    [guild.id],
  );
  if (!claim.changes) throw new Error('Another invocation already claimed the notification.');
  const reply = await announcement.reply({
    content: KAIRO_NOTIFICATION,
    allowedMentions: { parse: ['everyone'], repliedUser: false },
    failIfNotExists: true,
    nonce: 'epoch-kairo-ping-1',
    enforceNonce: true,
  });
  db.run(
    "UPDATE kairo_launch_receipt SET phase = 'done', notification_id = ?, mentioned_everyone = ? WHERE guild_id = ?",
    [reply.id, reply.mentions.everyone, guild.id],
  );
  return current()!;
}
