import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  SystemChannelFlagsBitField,
} from 'discord.js';
import { welcomeChannel, welcomeQuestion, welcomeSetting, welcomeText } from '../community/memberWelcome.js';
import { ICEBREAKERS } from '../community/icebreakers.js';
import type { Command } from './types.js';

export const memberWelcomesCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('member-welcomes')
    .setDescription('Manage the new-member sticker greetings')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) =>
      s.setName('enable').setDescription('Welcome new members in the server’s system messages channel'),
    )
    .addSubcommand((s) => s.setName('disable').setDescription('Pause automated welcomes'))
    .addSubcommand((s) => s.setName('status').setDescription('Show the welcome channel and readiness'))
    .addSubcommand((s) =>
      s.setName('preview').setDescription('Privately preview a welcome using a fictional member'),
    )
    .toJSON(),
  async execute(ctx, i) {
    const say = (content: string) =>
      i.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    if (i.user.id !== i.guild.ownerId) return say('Only the server owner can manage automated welcomes.');
    const sub = i.options.getSubcommand();
    if (sub === 'disable') {
      ctx.db.run('DELETE FROM member_welcomes WHERE guild_id = ?', [i.guildId]);
      return say('Automated welcomes are paused.');
    }
    const sticker = ctx.init.stickerId(i.guildId, 'welcome-to-epoch');
    const channel = welcomeChannel(i.guild);
    const ready =
      channel &&
      sticker &&
      !i.guild.systemChannelFlags.has(SystemChannelFlagsBitField.Flags.SuppressJoinNotifications);
    if (sub === 'status') {
      const enabled = welcomeSetting(ctx, i.guildId);
      if (!enabled) return say('Automated welcomes are off.');
      return say(
        ready && channel.id === enabled
          ? `Automated welcomes are on in <#${enabled}>. The welcome sticker is registered.`
          : 'Automated welcomes are configured but paused: check the sticker, join notifications, and system channel, then enable again.',
      );
    }
    if (sub === 'preview') {
      if (!ctx.limiter.hit(`welcome:preview:${i.guildId}`, 1, 15_000).ok)
        return say('Try the preview again in a few seconds.');
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      return i.editReply(
        `${welcomeText('Alex', welcomeQuestion(`preview:${i.guildId}`, []))}\n\nThis private preview uses a fictional member. Live greetings attach the Welcome to The Next Epoch sticker, and the icebreaker is picked at random from ${ICEBREAKERS.length} questions.`,
      );
    }
    if (!ready)
      return say(
        'Enable Discord join messages in a text channel EPOCH can post in and install or sync the Welcome to The Next Epoch sticker first.',
      );
    ctx.db.run(
      'INSERT INTO member_welcomes (guild_id, channel_id) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id',
      [i.guildId, channel.id],
    );
    return say(`Automated welcomes are on in <#${channel.id}>. No messages were sent to existing members.`);
  },
};
