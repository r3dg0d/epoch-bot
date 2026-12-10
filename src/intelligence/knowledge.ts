import type { Database } from '../database/db.js';

/**
 * The community knowledge base: articles, papers and notes members add with /knowledge. Text is split
 * into overlapping chunks and indexed with SQLite FTS5, ranked by BM25. EPOCH Intelligence retrieves
 * the best-matching chunks for a question and cites them as [KB-n]. Everything here is member-supplied
 * and unreviewed, so it is always passed to the model as untrusted data.
 */
export const CHUNK_CHARS = 1200;
const OVERLAP = 150;
export const MAX_DOC_CHARS = 60_000;
export const MAX_DOCS_PER_GUILD = 2000;
export const MAX_ADDS_PER_DAY = 10;

export interface KnowledgeDoc {
  id: number;
  title: string;
  url: string | null;
  addedBy: string | null;
  chunks: number;
  createdAt: number;
}

export interface KnowledgeHit {
  docId: number;
  title: string;
  url: string | null;
  content: string;
}

/** Split on paragraph and sentence boundaries into chunks of about CHUNK_CHARS, with a small overlap. */
export function chunkText(text: string, size = CHUNK_CHARS): string[] {
  const clean = text
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_DOC_CHARS);
  if (!clean) return [];
  const out: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + size);
    if (end < clean.length) {
      const window = clean.slice(start, end);
      const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('. '));
      if (cut > size * 0.5) end = start + cut + 1;
    }
    out.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = Math.max(end - OVERLAP, start + 1);
  }
  return out.filter(Boolean);
}

/** An FTS5 query from free text: quoted terms joined by OR, so any match counts and BM25 ranks them. */
export function ftsQuery(text: string): string | null {
  const terms = [
    ...new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2 && !STOP.has(w)),
    ),
  ].slice(0, 16);
  return terms.length ? terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ') : null;
}

const STOP = new Set(
  'the and for are but not you your with this that what when where which who why how does did can could would should about from into than then they them their there these those have has had was were been being will just also very more most some such only over under like explain tell please give'.split(
    ' ',
  ),
);

export class KnowledgeBase {
  constructor(private readonly db: Database) {}

  addsToday(guildId: string, userId: string, now: number): number {
    return (
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM si_knowledge WHERE guild_id = ? AND added_by = ? AND created_at > ?',
        [guildId, userId, now - 864e5],
      )?.n ?? 0
    );
  }

  count(guildId: string): number {
    return (
      this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM si_knowledge WHERE guild_id = ?', [guildId])?.n ??
      0
    );
  }

  findByUrl(guildId: string, url: string): KnowledgeDoc | undefined {
    const r = this.db.get<DocRow>('SELECT * FROM si_knowledge WHERE guild_id = ? AND url = ?', [
      guildId,
      url,
    ]);
    return r ? toDoc(r) : undefined;
  }

  checkLimits(guildId: string, userId: string, now: number): void {
    if (this.addsToday(guildId, userId, now) >= MAX_ADDS_PER_DAY)
      throw new Error(`You can add up to ${MAX_ADDS_PER_DAY} entries per day.`);
    if (this.count(guildId) >= MAX_DOCS_PER_GUILD)
      throw new Error('The knowledge base is full. Ask a curator to remove old entries.');
  }

  add(
    guildId: string,
    doc: { title: string; url: string | null; text: string; addedBy: string },
    now: number,
  ) {
    const chunks = chunkText(doc.text);
    if (!chunks.length) throw new Error('There was no readable text to add.');
    return this.db.tx(() => {
      const existing = doc.url ? this.findByUrl(guildId, doc.url) : undefined;
      if (existing) throw new Error(`That page is already entry #${existing.id}.`);
      this.checkLimits(guildId, doc.addedBy, now);
      const id = this.db.run(
        'INSERT INTO si_knowledge (guild_id, title, url, added_by, chunks, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [guildId, doc.title.slice(0, 200), doc.url, doc.addedBy, chunks.length, now],
      ).lastInsertRowid;
      chunks.forEach((content, seq) => {
        const chunkId = this.db.run(
          'INSERT INTO si_knowledge_chunks (guild_id, doc_id, seq, content) VALUES (?, ?, ?, ?)',
          [guildId, id, seq, content],
        ).lastInsertRowid;
        this.db.run('INSERT INTO si_knowledge_fts (rowid, title, content) VALUES (?, ?, ?)', [
          chunkId,
          doc.title,
          content,
        ]);
      });
      return this.get(guildId, id)!;
    });
  }

  get(guildId: string, id: number): KnowledgeDoc | undefined {
    const r = this.db.get<DocRow>('SELECT * FROM si_knowledge WHERE guild_id = ? AND id = ?', [guildId, id]);
    return r ? toDoc(r) : undefined;
  }

  list(guildId: string, limit = 15): KnowledgeDoc[] {
    return this.db
      .all<DocRow>('SELECT * FROM si_knowledge WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?', [
        guildId,
        limit,
      ])
      .map(toDoc);
  }

  remove(guildId: string, id: number): boolean {
    return this.db.tx(() => {
      const chunkIds = this.db
        .all<{ id: number }>('SELECT id FROM si_knowledge_chunks WHERE guild_id = ? AND doc_id = ?', [
          guildId,
          id,
        ])
        .map((r) => r.id);
      for (const c of chunkIds) this.db.run('DELETE FROM si_knowledge_fts WHERE rowid = ?', [c]);
      this.db.run('DELETE FROM si_knowledge_chunks WHERE guild_id = ? AND doc_id = ?', [guildId, id]);
      return this.db.run('DELETE FROM si_knowledge WHERE guild_id = ? AND id = ?', [guildId, id]).changes > 0;
    });
  }

  /** Best-matching chunks for a question, at most one per document. */
  search(guildId: string, question: string, limit = 3): KnowledgeHit[] {
    const q = ftsQuery(question);
    if (!q) return [];
    let rows: { doc_id: number; title: string; url: string | null; content: string }[];
    try {
      rows = this.db.all(
        `SELECT c.doc_id, d.title, d.url, c.content FROM si_knowledge_fts f
         JOIN si_knowledge_chunks c ON c.id = f.rowid
         JOIN si_knowledge d ON d.id = c.doc_id
         WHERE si_knowledge_fts MATCH ? AND c.guild_id = ?
         ORDER BY bm25(si_knowledge_fts, 2.0, 1.0) LIMIT ?`,
        [q, guildId, limit * 4],
      );
    } catch {
      return [];
    }
    const seen = new Set<number>();
    const out: KnowledgeHit[] = [];
    for (const r of rows) {
      if (seen.has(r.doc_id)) continue;
      seen.add(r.doc_id);
      out.push({ docId: r.doc_id, title: r.title, url: r.url, content: r.content });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** /my-data clear: keep the documents (they are shared research) but drop the member's name. */
  forget(guildId: string, userId: string): number {
    return this.db.run('UPDATE si_knowledge SET added_by = NULL WHERE guild_id = ? AND added_by = ?', [
      guildId,
      userId,
    ]).changes;
  }
}

interface DocRow {
  id: number;
  title: string;
  url: string | null;
  added_by: string | null;
  chunks: number;
  created_at: number;
}

const toDoc = (r: DocRow): KnowledgeDoc => ({
  id: r.id,
  title: r.title,
  url: r.url,
  addedBy: r.added_by,
  chunks: r.chunks,
  createdAt: r.created_at,
});
