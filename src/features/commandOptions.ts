import { InteractionContextType, SlashCommandBuilder, type SlashCommandSubcommandBuilder } from 'discord.js';

export const slash = (name: string, description: string) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(InteractionContextType.Guild);

export const sub = (
  command: SlashCommandBuilder,
  name: string,
  description: string,
  options?: (b: SlashCommandSubcommandBuilder) => unknown,
) => {
  command.addSubcommand((b) => {
    b.setName(name).setDescription(description);
    options?.(b);
    return b;
  });
};

export function str(
  b: SlashCommandSubcommandBuilder,
  name: string,
  description: string,
  max: number,
  required = true,
) {
  return b.addStringOption((o) =>
    o.setName(name).setDescription(description).setMaxLength(max).setRequired(required),
  );
}

export function int(
  b: SlashCommandSubcommandBuilder,
  name: string,
  description: string,
  required = true,
  min = 1,
  max = Number.MAX_SAFE_INTEGER,
) {
  return b.addIntegerOption((o) =>
    o.setName(name).setDescription(description).setMinValue(min).setMaxValue(max).setRequired(required),
  );
}

export function channel(
  b: SlashCommandSubcommandBuilder,
  name: string,
  description: string,
  required = true,
) {
  return b.addChannelOption((o) => o.setName(name).setDescription(description).setRequired(required));
}

export function choices(
  b: SlashCommandSubcommandBuilder,
  name: string,
  description: string,
  values: readonly string[],
) {
  return b.addStringOption((o) =>
    o
      .setName(name)
      .setDescription(description)
      .setRequired(true)
      .addChoices(...values.map((value) => ({ name: value, value }))),
  );
}
