import { AttachmentBuilder, type Guild, type ThreadChannel } from 'discord.js';
import type { AppContext } from '../context.js';
import type { Database } from '../database/db.js';

/** Detention threads are saved as plain text when the member is released, so staff can review them later. */
export const MAX_TRANSCRIPT_MESSAGES = 2000;

export interface TranscriptMessage {
  at: number;
  authorId: string;
  authorName: string;
  bot: boolean;
  content: string;
  attachments: string[];
  embeds: string[];
}

export interface Transcript {
  guildId: string;
  caseNumber: number;
  userId: string;
  threadId: string;
  messageCount: number;
  truncated: boolean;
  content: string;
  createdAt: number;
}

/** Oldest first, one block per message. Pure, so it can be tested without Discord. */
export function formatTranscript(
  header: { caseNumber: number; userId: string; threadName: string; savedAt: number; truncated: boolean },
  messages: readonly TranscriptMessage[],
): string {
  const lines = [
    `EPOCH detention transcript · case #${header.caseNumber}`,
    `Member: ${header.userId}`,
    `Thread: ${header.threadName}`,
    `Saved: ${new Date(header.savedAt).toISOString()}`,
    `Messages: ${messages.length}${header.truncated ? ` (only the latest ${MAX_TRANSCRIPT_MESSAGES} were kept)` : ''}`,
    '',
  ];
  for (const m of [...messages].sort((a, b) => a.at - b.at)) {
    lines.push(`[${new Date(m.at).toISOString()}] ${m.authorName}${m.bot ? ' [bot]' : ''} (${m.authorId})`);
    if (m.content) lines.push(...m.content.split('\n').map((l) => `  ${l}`));
    for (const e of m.embeds) lines.push(`  [embed] ${e}`);
    for (const a of m.attachments) lines.push(`  [attachment] ${a}`);
    lines.push('');
  }
  return lines.join('\n');
}

/** Read the whole thread, newest page first, up to MAX_TRANSCRIPT_MESSAGES. */
export async function readThread(
  thread: ThreadChannel,
): Promise<{ messages: TranscriptMessage[]; truncated: boolean }> {
  const out: TranscriptMessage[] = [];
  let before: string | undefined;
  while (out.length < MAX_TRANSCRIPT_MESSAGES) {
    const page = await thread.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (!page.size) return { messages: out, truncated: false };
    for (const m of page.values())
      out.push({
        at: m.createdTimestamp,
        authorId: m.author.id,
        authorName: m.author.username,
        bot: m.author.bot,
        content: m.content,
        attachments: [...m.attachments.values()].map((a) => a.url),
        embeds: m.embeds.map((e) => [e.title, e.description].filter(Boolean).join(' — ')).filter(Boolean),
      });
    before = page.last()?.id;
    if (page.size < 100) return { messages: out, truncated: false };
  }
  return { messages: out.slice(0, MAX_TRANSCRIPT_MESSAGES), truncated: true };
}

export function saveTranscript(db: Database, t: Transcript): void {
  db.run(
    `INSERT OR REPLACE INTO moderation_transcripts
       (guild_id, case_number, user_id, thread_id, message_count, truncated, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      t.guildId,
      t.caseNumber,
      t.userId,
      t.threadId,
      t.messageCount,
      t.truncated ? 1 : 0,
      t.content,
      t.createdAt,
    ],
  );
}

export function transcriptForCase(db: Database, guildId: string, caseNumber: number): Transcript | undefined {
  const r = db.get<{
    guild_id: string;
    case_number: number;
    user_id: string;
    thread_id: string;
    message_count: number;
    truncated: number;
    content: string;
    created_at: number;
  }>('SELECT * FROM moderation_transcripts WHERE guild_id = ? AND case_number = ?', [guildId, caseNumber]);
  return r
    ? {
        guildId: r.guild_id,
        caseNumber: r.case_number,
        userId: r.user_id,
        threadId: r.thread_id,
        messageCount: r.message_count,
        truncated: !!r.truncated,
        content: r.content,
        createdAt: r.created_at,
      }
    : undefined;
}

export function transcriptFile(t: Transcript): AttachmentBuilder {
  return new AttachmentBuilder(Buffer.from(t.content, 'utf8'), {
    name: `case-${t.caseNumber}-detention-transcript.txt`,
  });
}

/** Capture and store a detention thread. Returns undefined if the thread could not be read. */
export async function captureTranscript(
  ctx: AppContext,
  guild: Guild,
  thread: ThreadChannel,
  caseNumber: number,
  userId: string,
): Promise<Transcript | undefined> {
  try {
    const { messages, truncated } = await readThread(thread);
    const createdAt = Date.now();
    const t: Transcript = {
      guildId: guild.id,
      caseNumber,
      userId,
      threadId: thread.id,
      messageCount: messages.length,
      truncated,
      content: formatTranscript(
        { caseNumber, userId, threadName: thread.name, savedAt: createdAt, truncated },
        messages,
      ),
      createdAt,
    };
    saveTranscript(ctx.db, t);
    return t;
  } catch (err) {
    ctx.log.warn(
      { err: (err as Error).message, guildId: guild.id, caseNumber },
      'detention transcript failed',
    );
    return undefined;
  }
}
