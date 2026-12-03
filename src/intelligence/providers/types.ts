import type { z } from 'zod';
import type { SiProviderKind } from '../../configuration/schema.js';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export type Effort = 'low' | 'medium' | 'high';

export interface CompletionRequest<T = unknown> {
  model: string;
  system: string;
  messages: ChatTurn[];
  maxTokens: number;
  /** When set, the provider must return JSON that validates against this schema. */
  schema?: z.ZodType<T>;
  effort?: Effort;
  timeoutMs?: number;
  /** Per-request reasoning control (OpenRouter); overrides the provider default. */
  reasoning?: 'off' | 'default';
  /** Ask for schema-constrained output (OpenRouter `json_schema`) when the model supports it. */
  strictSchema?: boolean;
}

export interface CompletionResult<T = unknown> {
  text: string;
  parsed?: T;
  promptTokens: number;
  completionTokens: number;
  model: string;
  provider: SiProviderKind;
  /** The provider stopped because it hit maxTokens, so the text ends mid-answer. */
  truncated?: boolean;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: 'unavailable' | 'rate-limited' | 'refused' | 'invalid-output' | 'auth' | 'bad-request',
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface LlmProvider {
  readonly kind: SiProviderKind;
  complete<T>(req: CompletionRequest<T>): Promise<CompletionResult<T>>;
}
