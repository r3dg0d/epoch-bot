import { z } from 'zod';
import type { SiProviderKind } from '../../configuration/schema.js';
import { safeFetch, UnsafeUrlError } from '../../security/net.js';
import { extractJson } from './json.js';
import { ProviderError, type CompletionRequest, type CompletionResult, type LlmProvider } from './types.js';

export const DEFAULT_BASE_URLS: Partial<Record<SiProviderKind, string>> = {
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
};

/** Short, credential-free provider error detail (e.g. "Reasoning is mandatory for this endpoint"). */
function errorDetail(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: unknown } };
    const m = typeof j.error?.message === 'string' ? j.error.message : '';
    return m ? `: ${m.replace(/sk-[\w-]+/g, '[redacted]').slice(0, 160)}` : '';
  } catch {
    return '';
  }
}

const responseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: z
    .object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() })
    .optional(),
});

/**
 * Chat Completions client for OpenRouter, OpenAI, and local servers that expose the
 * OpenAI-compatible API (llama.cpp `llama-server`, Ollama `/v1`, vLLM, LM Studio…).
 * All traffic goes through the SSRF-guarded HTTP client; private endpoints need explicit opt-in.
 */
export class OpenAICompatibleProvider implements LlmProvider {
  private readonly baseUrl: string;

  constructor(
    readonly kind: SiProviderKind,
    opts: {
      baseUrl?: string | undefined;
      apiKey?: string | undefined;
      allowPrivate: boolean;
      userAgent: string;
      /**
       * OpenRouter reasoning control. Reasoning models (e.g. Nemotron) otherwise spend the whole
       * max_tokens allowance on hidden reasoning and return no answer. 'off' disables it.
       */
      reasoning?: 'off' | 'low' | 'medium' | 'high' | 'default';
    },
    private readonly o = opts,
  ) {
    const base = opts.baseUrl ?? DEFAULT_BASE_URLS[kind];
    if (!base) throw new Error(`provider ${kind} requires a base URL`);
    this.baseUrl = base.replace(/\/+$/, '');
  }

  async complete<T>(req: CompletionRequest<T>): Promise<CompletionResult<T>> {
    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: req.maxTokens,
      messages: [{ role: 'system', content: req.system }, ...req.messages],
    };
    if (req.schema && req.strictSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'epoch_output',
          strict: false,
          schema: z.toJSONSchema(req.schema, { io: 'input' }),
        },
      };
    } else if (req.schema) body.response_format = { type: 'json_object' };
    const reasoning = req.reasoning ?? this.o.reasoning ?? 'default';
    if (this.kind === 'openrouter' && reasoning !== 'default')
      body.reasoning = reasoning === 'off' ? { enabled: false } : { effort: reasoning };
    let res = await this.post(body, req.timeoutMs);
    // Some local servers reject response_format; retry once without it (output is validated regardless).
    if (res.status === 400 && req.schema) {
      delete body.response_format;
      res = await this.post(body, req.timeoutMs);
    }
    if (res.status === 401 || res.status === 403)
      throw new ProviderError(`${this.kind}: authentication failed`, 'auth', false);
    if (res.status === 429) throw new ProviderError(`${this.kind}: rate limited`, 'rate-limited', true);
    if (res.status >= 500 || res.status === 0)
      throw new ProviderError(`${this.kind}: upstream error ${res.status}`, 'unavailable', true);
    if (res.status >= 400)
      throw new ProviderError(
        `${this.kind}: request rejected (${res.status})${errorDetail(res.body)}`,
        'bad-request',
        false,
      );
    let json: unknown;
    try {
      json = JSON.parse(res.body);
    } catch {
      throw new ProviderError(`${this.kind}: non-JSON response`, 'unavailable', true);
    }
    const parsed = responseSchema.safeParse(json);
    if (!parsed.success)
      throw new ProviderError(`${this.kind}: unexpected response shape`, 'invalid-output', true);
    const choice = parsed.data.choices[0]!;
    if (choice.finish_reason === 'content_filter')
      throw new ProviderError(`${this.kind}: response filtered`, 'refused', false);
    const text = choice.message.content ?? '';
    // An empty answer is a failure (typically the token allowance was spent on hidden reasoning),
    // so the gateway moves on to the next model instead of publishing nothing.
    if (!text.trim())
      throw new ProviderError(
        `${this.kind}: empty response${choice.finish_reason ? ` (finish: ${choice.finish_reason})` : ''}`,
        'invalid-output',
        true,
      );
    const result: CompletionResult<T> = {
      text,
      promptTokens: parsed.data.usage?.prompt_tokens ?? 0,
      completionTokens: parsed.data.usage?.completion_tokens ?? 0,
      model: parsed.data.model ?? req.model,
      provider: this.kind,
      truncated: choice.finish_reason === 'length',
    };
    if (req.schema) {
      const value = req.schema.safeParse(extractJson(text));
      if (!value.success)
        throw new ProviderError(`${this.kind}: output failed schema validation`, 'invalid-output', true);
      result.parsed = value.data;
    }
    return result;
  }

  private async post(body: Record<string, unknown>, timeoutMs?: number) {
    try {
      return await safeFetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {}),
          ...(this.kind === 'openrouter' ? { 'x-title': 'EPOCH' } : {}),
        },
        body: JSON.stringify(body),
        allowPrivate: this.o.allowPrivate,
        userAgent: this.o.userAgent,
        timeoutMs: timeoutMs ?? 60_000,
        maxBytes: 2_000_000,
      });
    } catch (err) {
      if (err instanceof UnsafeUrlError)
        throw new ProviderError(`${this.kind}: endpoint blocked (${err.message})`, 'bad-request', false);
      throw new ProviderError(`${this.kind}: ${(err as Error).message}`, 'unavailable', true);
    }
  }
}
