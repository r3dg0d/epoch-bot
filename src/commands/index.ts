import { assistantCommands } from './assistant.js';
import { configCommand, engagementCommands, epochCommand } from './engagement.js';
import { intelligenceCommands } from './intelligence.js';
import { moderationCommands } from './moderation.js';
import { setupCommand } from './setup.js';
import type { Command } from './types.js';
import { verificationCommand, verifyCommand } from './verification.js';

export const COMMANDS: Command[] = [
  setupCommand,
  verifyCommand,
  verificationCommand,
  ...moderationCommands,
  ...intelligenceCommands,
  ...assistantCommands,
  ...engagementCommands,
  configCommand,
  epochCommand,
];

export const COMMAND_MAP = new Map(COMMANDS.map((c) => [c.data.name, c]));

export function commandPayload() {
  return COMMANDS.map((c) => c.data);
}
