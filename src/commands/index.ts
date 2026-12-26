import { horizonCommand } from './horizon.js';
import { isRevealed } from '../horizon/model.js';
import { memberWelcomesCommand } from './memberWelcomes.js';
import { staffApplicationsCommand } from './staffApplications.js';
import { radarCommand } from './radar.js';
import { radarIntelCommand } from './radarIntel.js';
import { contextMenus } from '../features/contextMenus.js';
import { exploreCommands } from './explore.js';
import { forecastPracticeCommand, researchToolsCommand } from './researchTools.js';
import { catchUpCommand, projectCommand, questionQueueCommand, startHereCommand } from './communityBoard.js';
import { defineCommand, eventRecapCommand, glossaryCommand, introductionsCommand } from './memberTools.js';
import { appealStatusCommand, featureSwitchCommand, staffToolsCommand } from './staffTools.js';
import { personalDataCommand, reminderMenu, remindersCommand } from './personalTools.js';
import { exchangeCommand } from './exchange.js';
import { searchCommand } from './search.js';
import { assistantCommands } from './assistant.js';
import { emojiCommand } from '../emojis/commands.js';
import { initializeCommand } from '../initialization/commands.js';
import { expressionCommands } from '../expressions/commands.js';
import { configCommand, engagementCommands, epochCommand } from './engagement.js';
import { EPOCH2_SUBS, extend, intelCommand } from './epoch2.js';
import { briefingCommand, intelligenceCommands, researchCommand, sourceCommand } from './intelligence.js';
import { moderationCommands } from './moderation.js';
import { readingClubCommand } from './readingClub.js';
import { knowledgeCommand } from './knowledge.js';
import { setupCommand } from './setup.js';
import { communityCommand, epochHelpSub } from './community.js';
import { growthCommand, recruitmentCommand } from './growth.js';
import { partnershipCommand } from './partnership.js';
import { promotionCommand } from './promotion.js';
import { SOCIAL_COMMANDS } from './socials.js';
import { blueskyCommand } from './bluesky.js';
import { publishCommand } from './publish.js';
import { observatoryCommand, predictCommand } from './observatory.js';
import { redditAdminCommand, redditCommand } from './reddit.js';
import type { Command } from './types.js';
import { verificationCommand, verifyCommand } from './verification.js';

export const COMMANDS: Command[] = [
  setupCommand,
  horizonCommand,
  staffApplicationsCommand,
  memberWelcomesCommand,
  radarCommand,
  radarIntelCommand,
  emojiCommand,
  ...expressionCommands,
  initializeCommand,
  verifyCommand,
  verificationCommand,
  ...moderationCommands,
  ...intelligenceCommands.map((c) =>
    c === briefingCommand
      ? extend(c, EPOCH2_SUBS.briefingSubs)
      : c === researchCommand
        ? extend(c, EPOCH2_SUBS.researchSubs)
        : c === sourceCommand
          ? extend(c, EPOCH2_SUBS.sourceSubs)
          : c,
  ),
  intelCommand,
  ...assistantCommands,
  searchCommand,
  ...engagementCommands,
  configCommand,
  extend(epochCommand, [...EPOCH2_SUBS.epochSubs, epochHelpSub]),
  promotionCommand,
  growthCommand,
  recruitmentCommand,
  partnershipCommand,
  communityCommand,
  ...SOCIAL_COMMANDS,
  blueskyCommand,
  publishCommand,
  redditCommand,
  redditAdminCommand,
  observatoryCommand,
  predictCommand,
  readingClubCommand,
  knowledgeCommand,
  researchToolsCommand,
  forecastPracticeCommand,
  projectCommand,
  questionQueueCommand,
  catchUpCommand,
  startHereCommand,
  eventRecapCommand,
  introductionsCommand,
  glossaryCommand,
  defineCommand,
  staffToolsCommand,
  featureSwitchCommand,
  appealStatusCommand,
  remindersCommand,
  personalDataCommand,
  exchangeCommand,
  ...exploreCommands,
];

export const COMMAND_MAP = new Map(COMMANDS.map((c) => [c.data.name, c]));

/** What Discord is told about. `/horizon` stays unregistered until the challenge is announced. */
export function commandPayload(now = Date.now()) {
  const commands = COMMANDS.filter((c) => c !== horizonCommand || isRevealed(now));
  return [...commands.map((c) => c.data), reminderMenu, ...contextMenus];
}

/** Every implemented command path ("verify", "research search", "si privacy opt-out"). */
export function implementedCommands(): Set<string> {
  const out = new Set<string>();
  type Opt = { type: number; name: string; options?: Opt[] };
  for (const c of COMMANDS) {
    out.add(c.data.name);
    for (const o of (c.data.options ?? []) as Opt[]) {
      if (o.type === 1) out.add(`${c.data.name} ${o.name}`);
      if (o.type === 2)
        for (const s of o.options ?? []) if (s.type === 1) out.add(`${c.data.name} ${o.name} ${s.name}`);
    }
  }
  return out;
}
