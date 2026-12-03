import type { AppConfig } from '../configuration/schema.js';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { Database } from '../database/db.js';
import { BudgetExceededError, SiDisabledError, type SiGateway } from './gateway.js';
import { ASSISTANT_PERSONA, MODE_INSTRUCTIONS, wrapUntrusted } from './prompts.js';
import { ProviderError, type ChatTurn, type Effort } from './providers/types.js';
import { citedSources, EMPTY_RETRIEVAL, type Retrieved, type Source } from './retrieval.js';

export type AssistantMode = keyof typeof MODE_INSTRUCTIONS;

export type AssistantResult =
  | { ok: true; text: string; model: string; sources: Source[]; used: Retrieved['used']; cutOff: boolean }
  | {
      ok: false;
      reason: 'disabled' | 'channel' | 'rate-limited' | 'budget' | 'unavailable' | 'too-long' | 'opted-out';
      detail?: string;
    };

const HOUR = 3_600_000;
/** Long answers are split across messages; this only guards against runaway output. */
export const MAX_ANSWER_CHARS = 12_000;
const CONTINUE = 'Continue exactly where you stopped. Do not repeat anything or restart the answer.';

/** Strip anything that could ping or impersonate, regardless of what the model produced. */
export function sanitizeOutput(text: string): string {
  return text
    .replace(/@(everyone|here)/gi, '@\u200b$1')
    .replace(/<@[!&]?\d+>/g, '[mention removed]')
    .replace(/<#\d+>/g, '[channel]')
    .slice(0, MAX_ANSWER_CHARS);
}

/**
 * EPOCH Intelligence — the opt-in conversational assistant. Has no tools and no Discord privileges:
 * it can only return text, which is sanitised and posted with mentions disabled.
 */
export class Assistant {
  constructor(
    private readonly db: Database,
    private readonly cfg: AppConfig,
    private readonly settings: GuildSettingsStore,
    private readonly gateway: SiGateway,
  ) {}

  setOptOut(guildId: string, userId: string, optOut: boolean): void {
    if (optOut) {
      this.db.run('INSERT OR IGNORE INTO si_optout (guild_id, user_id) VALUES (?, ?)', [guildId, userId]);
      this.db.run('DELETE FROM si_history WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
    } else this.db.run('DELETE FROM si_optout WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
  }

  clearHistory(guildId: string, userId: string): number {
    return this.db.run('DELETE FROM si_history WHERE guild_id = ? AND user_id = ?', [guildId, userId])
      .changes;
  }

  private optedOut(guildId: string, userId: string): boolean {
    return !!this.db.get('SELECT 1 FROM si_optout WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
  }

  private historyEnabled(guildId: string): boolean {
    return this.settings.get(guildId).si.historyEnabled ?? this.cfg.si.historyEnabled;
  }

  async run(
    mode: AssistantMode,
    guildId: string,
    channelId: string,
    userId: string,
    input: string,
    context?: string,
    retrieved: Retrieved = EMPTY_RETRIEVAL,
  ): Promise<AssistantResult> {
    if (!this.settings.siEnabled(guildId) || !this.gateway.available)
      return { ok: false, reason: 'disabled' };
    const allow = this.settings.get(guildId).si.channelAllowlist;
    if (allow.length && !allow.includes(channelId)) return { ok: false, reason: 'channel' };
    if (this.optedOut(guildId, userId)) return { ok: false, reason: 'opted-out' };
    if (input.length + (context?.length ?? 0) > this.cfg.si.maxInputChars)
      return { ok: false, reason: 'too-long' };
    if (this.gateway.userCalls(guildId, userId, Date.now() - HOUR) >= this.cfg.si.perUserPerHour) {
      return { ok: false, reason: 'rate-limited' };
    }

    const useHistory =
      this.historyEnabled(guildId) && (mode === 'ask' || mode === 'explain' || mode === 'assistant');
    const history: ChatTurn[] = useHistory
      ? this.db
          .all<{ role: 'user' | 'assistant'; content: string }>(
            'SELECT role, content FROM (SELECT id, role, content FROM si_history WHERE guild_id = ? AND user_id = ? AND channel_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id',
            [guildId, userId, channelId, this.cfg.si.historyTurns * 2],
          )
          .map((r) => ({
            role: r.role,
            content: r.role === 'user' ? wrapUntrusted('member', r.content).block : r.content,
          }))
      : [];
    const parts = [
      MODE_INSTRUCTIONS[mode] ?? MODE_INSTRUCTIONS.ask!,
      wrapUntrusted('member-request', input).block,
    ];
    if (context) parts.push(wrapUntrusted('supplied-context', context).block);
    // Retrieved context has its own budget, separate from the member's input limit.
    let room = this.cfg.si.retrievalChars;
    for (const b of retrieved.blocks) {
      if (room <= 200) break;
      const text = b.text.slice(0, room);
      parts.push(wrapUntrusted(b.label, text, room).block);
      room -= text.length;
    }

    try {
      const effort: Effort = mode === 'forecast' || mode === 'debate' ? 'medium' : 'low';
      const request = {
        system: ASSISTANT_PERSONA,
        messages: [...history, { role: 'user' as const, content: parts.join('\n\n') }],
        maxTokens: this.cfg.si.maxOutputTokens,
        effort,
      };
      const res = await this.gateway.complete('assistant', guildId, userId, request);
      let raw = res.text.trim();
      let cutOff = !!res.truncated;
      // One continuation when the model ran out of tokens mid-answer.
      if (cutOff && raw) {
        const more = await this.gateway
          .complete('assistant', guildId, userId, {
            ...request,
            messages: [
              ...request.messages,
              { role: 'assistant', content: raw },
              { role: 'user', content: CONTINUE },
            ],
          })
          .catch(() => null);
        if (more?.text.trim()) {
          raw = `${raw}${/\s$/.test(raw) || /^[\s.,;:!?)]/.test(more.text) ? '' : ' '}${more.text.trim()}`;
          cutOff = !!more.truncated;
        }
      }
      const body = sanitizeOutput(raw || 'I could not produce an answer to that.');
      const text = cutOff ? `${body}\n\n*(This answer reached the length limit and was cut off.)*` : body;
      if (useHistory) {
        const t = Date.now();
        this.db.run(
          'INSERT INTO si_history (guild_id, user_id, channel_id, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [guildId, userId, channelId, 'user', input.slice(0, 4000), t],
        );
        this.db.run(
          'INSERT INTO si_history (guild_id, user_id, channel_id, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [guildId, userId, channelId, 'assistant', text, t],
        );
      }
      return {
        ok: true,
        text,
        model: res.model,
        sources: citedSources(text, retrieved.sources),
        used: retrieved.used,
        cutOff,
      };
    } catch (err) {
      if (err instanceof BudgetExceededError) return { ok: false, reason: 'budget', detail: err.message };
      if (err instanceof SiDisabledError) return { ok: false, reason: 'disabled' };
      if (err instanceof ProviderError) return { ok: false, reason: 'unavailable', detail: err.kind };
      return { ok: false, reason: 'unavailable' };
    }
  }
}
