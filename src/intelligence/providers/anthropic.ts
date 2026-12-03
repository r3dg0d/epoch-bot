import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { extractJson } from './json.js';
import { ProviderError, type CompletionRequest, type CompletionResult, type LlmProvider } from './types.js';

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';

/**
 * Anthropic Messages API via the official SDK.
 * - Structured outputs (`output_config.format`) when a schema is requested; the result is still
 *   re-validated locally with the same Zod schema.
 * - Server-side refusal fallbacks (`fallbacks: "default"`) so a safety decline is re-routed by the API
 *   instead of failing the request outright.
 * - Thinking is left at the model default (adaptive); depth is controlled with `output_config.effort`.
 */
export class AnthropicProvider implements LlmProvider {
  readonly kind = 'anthropic' as const;
  private readonly client: Anthropic;

  constructor(
    opts: { apiKey: string; timeoutMs: number; fallbacks?: boolean },
    private readonly fallbacks = opts.fallbacks ?? true,
  ) {
    this.client = new Anthropic({ apiKey: opts.apiKey, timeout: opts.timeoutMs, maxRetries: 2 });
  }

  async complete<T>(req: CompletionRequest<T>): Promise<CompletionResult<T>> {
    try {
      const response = await this.client.beta.messages.create({
        model: req.model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
        output_config: {
          ...(req.effort ? { effort: req.effort } : {}),
          ...(req.schema ? { format: zodOutputFormat(req.schema) } : {}),
        },
        ...(this.fallbacks
          ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
          : {}),
      });
      if (response.stop_reason === 'refusal') {
        throw new ProviderError(
          `anthropic: request declined${response.stop_details?.category ? ` (${response.stop_details.category})` : ''}`,
          'refused',
          false,
        );
      }
      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('');
      const result: CompletionResult<T> = {
        text,
        promptTokens:
          response.usage.input_tokens +
          (response.usage.cache_read_input_tokens ?? 0) +
          (response.usage.cache_creation_input_tokens ?? 0),
        completionTokens: response.usage.output_tokens,
        model: response.model,
        provider: 'anthropic',
        truncated: response.stop_reason === 'max_tokens',
      };
      if (req.schema) {
        const value = req.schema.safeParse(extractJson(text));
        if (!value.success)
          throw new ProviderError('anthropic: output failed schema validation', 'invalid-output', true);
        result.parsed = value.data;
      }
      return result;
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        throw new ProviderError('anthropic: authentication failed', 'auth', false);
      }
      if (err instanceof Anthropic.RateLimitError)
        throw new ProviderError('anthropic: rate limited', 'rate-limited', true);
      if (err instanceof Anthropic.BadRequestError)
        throw new ProviderError(`anthropic: request rejected (${err.message})`, 'bad-request', false);
      if (err instanceof Anthropic.APIConnectionError)
        throw new ProviderError('anthropic: connection failed', 'unavailable', true);
      if (err instanceof Anthropic.APIError)
        throw new ProviderError(`anthropic: API error ${String(err.status)}`, 'unavailable', true);
      throw new ProviderError(`anthropic: ${(err as Error).message}`, 'unavailable', true);
    }
  }
}
