import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type MessageCreateOptions,
} from 'discord.js';
import type { AppConfig } from '../configuration/schema.js';
import { CID } from '../components/ids.js';
import { brandEmbed } from '../services/embeds.js';
import type { MessageContext } from '../provisioning/executor.js';
import { ROLES } from './architecture.js';
import { SERVER_GUIDE_SECTIONS, VERIFICATION_TEXT, WELCOME_TEXT } from './content.js';

const noMentions = { allowedMentions: { parse: [] as [] } };

export function welcomeMessage(cfg: AppConfig): MessageCreateOptions {
  const embed = brandEmbed(cfg, {
    title: `WELCOME TO ${cfg.branding.serverName.toUpperCase()}`,
    description: `${WELCOME_TEXT}\n\n**${cfg.branding.motto}**`,
    color: cfg.branding.colors.cyan,
  });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CID.verifyBegin)
      // '◈' is not an emoji Discord accepts on buttons (COMPONENT_INVALID_EMOJI), so it lives in the label.
      .setLabel('◈ Begin Verification')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(CID.rulesShow)
      .setLabel('Read Community Rules')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(CID.guideShow)
      .setLabel('Explore Server Guide')
      .setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row], ...noMentions };
}

export function rulesEmbed(cfg: AppConfig, rules: string[]) {
  return brandEmbed(cfg, {
    title: 'THE COMMUNITY CONSTITUTION',
    description:
      rules.map((r, i) => `**${i + 1}.** ${r}`).join('\n\n') +
      '\n\nThis community remains open to evidence-based criticism of every idea discussed here.',
    color: cfg.branding.colors.violet,
  });
}

export function rulesMessage(cfg: AppConfig, rules: string[]): MessageCreateOptions {
  return { embeds: [rulesEmbed(cfg, rules)], ...noMentions };
}

export function verificationPanel(cfg: AppConfig): MessageCreateOptions {
  const embed = brandEmbed(cfg, {
    title: 'VERIFICATION',
    description: VERIFICATION_TEXT,
    color: cfg.branding.colors.cyan,
  });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CID.verifyBegin)
      // '◈' is not an emoji Discord accepts on buttons (COMPONENT_INVALID_EMOJI), so it lives in the label.
      .setLabel('◈ Begin Verification')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(CID.rulesShow)
      .setLabel('Read Community Rules')
      .setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row], ...noMentions };
}

export function guideEmbed(cfg: AppConfig, ctx?: MessageContext) {
  const e = brandEmbed(cfg, {
    title: 'SERVER GUIDE',
    description: `${cfg.branding.description}\n\nStart in ${ctx?.channelId('general') ? `<#${ctx.channelId('general')}>` : '#general'} and introduce yourself in ${ctx?.channelId('introductions') ? `<#${ctx.channelId('introductions')}>` : '#introductions'} if you like.`,
    color: cfg.branding.colors.silver,
  });
  for (const s of SERVER_GUIDE_SECTIONS) e.addFields({ name: s.title, value: s.body });
  return e;
}

export function guideMessage(cfg: AppConfig, ctx: MessageContext): MessageCreateOptions {
  return { embeds: [guideEmbed(cfg, ctx)], ...noMentions };
}

/** Self-assignable role menus. Option values are template keys, never raw role IDs. */
export function roleMenuMessage(cfg: AppConfig, radar = false): MessageCreateOptions {
  const interest = ROLES.filter((r) => r.group === 'interest');
  const notify = ROLES.filter((r) => r.group === 'notification' && (!r.optional || radar));
  const menu = (id: string, placeholder: string, roles: typeof interest) =>
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(id)
        .setPlaceholder(placeholder)
        .setMinValues(0)
        .setMaxValues(roles.length)
        .addOptions(roles.map((r) => new StringSelectMenuOptionBuilder().setLabel(r.name).setValue(r.key))),
    );
  const embed = brandEmbed(cfg, {
    title: 'CHOOSE YOUR ROLES',
    description:
      'Interest roles describe what you want to talk about. Notification roles opt you in to pings for specific updates.\n\n' +
      'Selections replace your previous choices in each menu — deselect everything to clear. Interest roles are entirely optional, carry no privileges, and are never assigned automatically.',
    color: cfg.branding.colors.violet,
  });
  return {
    embeds: [embed],
    components: [
      menu(CID.rolesInterest, 'Select interests…', interest),
      menu(CID.rolesNotify, 'Select notifications…', notify),
    ],
    ...noMentions,
  };
}

/** Renderer for /setup's panels; when given, the initialization templates are used (one source of truth). */
export type PanelRenderer = (
  key: 'welcome' | 'rules' | 'verification' | 'server-guide' | 'roles-menu',
  guildId: string,
) => { embeds: unknown[]; components: unknown[] };

export function buildProvisionedMessage(
  cfg: AppConfig,
  rules: (guildId: string) => string[],
  render?: () => PanelRenderer | undefined,
) {
  return (key: string, ctx: MessageContext): Record<string, unknown> => {
    const r = render?.();
    if (r && ['welcome', 'rules', 'verification', 'server-guide', 'roles-menu'].includes(key)) {
      const m = r(key as Parameters<PanelRenderer>[0], ctx.guildId);
      return { embeds: m.embeds, components: m.components, ...noMentions };
    }
    switch (key) {
      case 'welcome':
        return welcomeMessage(cfg) as Record<string, unknown>;
      case 'rules':
        return rulesMessage(cfg, rules(ctx.guildId)) as Record<string, unknown>;
      case 'verification':
        return verificationPanel(cfg) as Record<string, unknown>;
      case 'server-guide':
        return guideMessage(cfg, ctx) as Record<string, unknown>;
      case 'roles-menu':
        return roleMenuMessage(cfg) as Record<string, unknown>;
      default:
        throw new Error(`unknown provisioned message: ${key}`);
    }
  };
}
