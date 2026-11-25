import type { Client } from 'discord.js';
import type { Logger } from 'pino';
import type { GuildSettingsStore } from './configuration/guildSettings.js';
import type { AppConfig } from './configuration/schema.js';
import type { Database } from './database/db.js';
import type { EngagementService } from './engagement/service.js';
import type { Assistant } from './intelligence/assistant.js';
import type { SiGateway } from './intelligence/gateway.js';
import type { SpamDetector } from './moderation/antispam.js';
import type { CaseStore } from './moderation/cases.js';
import type { ReviewQueue } from './moderation/reviewQueue.js';
import type { ProvisioningService } from './provisioning/service.js';
import type { ResourceStore } from './provisioning/store.js';
import type { ResearchRepository } from './research/repository.js';
import type { IntelligenceService } from './research/service.js';
import type { RateLimiter } from './security/rateLimit.js';
import type { ActionTokens } from './security/tokens.js';
import type { KeyedMutex } from './services/retry.js';
import type { Scheduler } from './services/scheduler.js';
import type { VerificationService } from './verification/service.js';

/** Every long-lived service, created once in index.ts and passed to command and event handlers. */
export interface AppContext {
  cfg: AppConfig;
  db: Database;
  log: Logger;
  client: Client;
  settings: GuildSettingsStore;
  store: ResourceStore;
  provisioning: ProvisioningService;
  tokens: ActionTokens;
  limiter: RateLimiter;
  verification: VerificationService;
  cases: CaseStore;
  reviews: ReviewQueue;
  spam: SpamDetector;
  gateway: SiGateway;
  assistant: Assistant;
  research: ResearchRepository;
  intelligence: IntelligenceService;
  scheduler: Scheduler;
  engagement: EngagementService;
  mutex: KeyedMutex;
  startedAt: number;
}
