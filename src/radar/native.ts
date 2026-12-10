/**
 * Native binary scanning. Some tools (for example the Codex CLI) ship their model catalog inside a
 * compiled binary: one platform package is ~150 MB compressed and ~420 MB unpacked, far beyond the
 * artifact cache budget, so Radar used to fail on them with HTTP 413 and never saw their strings.
 *
 * Here the tarball is streamed (gunzip → tar) without being stored. Each file is scanned in chunks
 * for model identifiers, and only a small JSON digest is kept for the normal analyzer:
 *   { "models": [...], "strings": [...] }
 * - "models": identifiers found as values in an embedded JSON catalog ("slug": "gpt-6.2-astra"), the
 *   strongest evidence (analyzed as model configuration).
 * - "strings": other model-like identifiers found in the binary's string data (analyzed as literals).
 * Memory stays bounded: a small carry-over between chunks and capped identifier sets.
 */
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { Parser } from 'tar';

/** One platform build per release is enough: every platform ships the same strings. */
export const NATIVE_PLATFORM = 'linux-x64';
const PLATFORM = /-(?:darwin|linux|win32|freebsd)-(?:arm64|x64|ia32|arm)(?:-(?:musl|gnu|msvc))?$/;

/** The platform suffix of an npm version ("0.177.0-alpha.5-linux-x64" → "linux-x64"), if any. */
export function platformOf(version: string): string | null {
  const m = PLATFORM.exec(version);
  return m ? m[0].slice(1) : null;
}

/**
 * Prefixes that begin a model identifier. "Strong" ones can start in the middle of packed string data
 * (Rust and Go place literals end to end: "gpt-6.2-astragpt-6.2-sol"); "weak" ones need a word boundary.
 */
const STRONG = [
  'gpt-[0-9]',
  'claude-',
  'gemini-[0-9]',
  'grok-[0-9]',
  'llama-[0-9]',
  'qwen[0-9]',
  'deepseek-',
  'kimi-',
  'glm-[0-9]',
  'nemotron-',
  'mistral-',
  'codestral-',
  'magistral-',
  'ministral-',
  'pixtral-',
];
const WEAK = ['o[0-9]', 'phi-[0-9]', 'minimax-m[0-9]', 'smollm[0-9]', 'command-', 'jamba-', 'nova-'];
const STRONG_RX = new RegExp(`(?:${STRONG.join('|')})`, 'g');
const WEAK_RX = new RegExp(`(?<![A-Za-z0-9])(?:${WEAK.join('|')})`, 'g');
/** Vendor namespaces that prefix identifiers in packed data ("openai.gpt-6.2-astra"); a token ends there. */
const NAMESPACE = /(?:openai|anthropic|google|amazon|meta|global|us|eu|apac)(?:\.|$)/;
const ID_CHAR = /[a-z0-9._/-]/;
/** Characters that clearly end a string literal or value. */
const HARD_END = /["'`\0\s,;:)\]}>#?&=<]/;

/** A plausible identifier: family, version, and up to four short descriptor segments. */
export function plausibleId(id: string): boolean {
  if (id.length < 4 || id.length > 64) return false;
  if (/^o[0-9]/.test(id))
    return /^o[0-9](?:-(?:mini|pro|preview|high|low|medium|deep-research|[0-9]{4}-[0-9]{2}-[0-9]{2}))*$/.test(
      id,
    );
  const parts = id.split(/[-/]/);
  if (parts.length > 7) return false;
  if (!/[0-9]/.test(id)) return false;
  return parts.every((p) => p.length > 0 && p.length <= 14) && !/[._-]{2}/.test(id);
}

/** Model identifiers in a latin1 string of binary data, with whether each ended at a hard boundary. */
export function candidates(text: string): Array<{ id: string; clean: boolean }> {
  const starts = new Set<number>();
  for (const rx of [STRONG_RX, WEAK_RX]) {
    rx.lastIndex = 0;
    for (let m = rx.exec(text); m; m = rx.exec(text)) starts.add(m.index);
  }
  const sorted = [...starts].sort((a, b) => a - b);
  const out: Array<{ id: string; clean: boolean }> = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]!;
    const next = sorted[i + 1] ?? Infinity;
    let end = start;
    while (end < text.length && end < start + 64 && end < next && ID_CHAR.test(text[end]!)) end++;
    let id = text.slice(start, end);
    // A token that runs into the end of the chunk is incomplete; the carry-over rescans it.
    let clean = end >= next || (end < text.length && HARD_END.test(text[end]!));
    const ns = NAMESPACE.exec(id.slice(3));
    if (ns) {
      id = id.slice(0, 3 + ns.index);
      clean = true;
    }
    id = id.replace(/[._/-]+$/, '');
    if (plausibleId(id)) out.push({ id, clean });
  }
  return out;
}

/** Identifiers that are JSON values of model-ish keys: "slug": "gpt-6.2-astra". */
const CATALOG = /"(?:slug|model|model_slug|default_model|id|name)"\s*:\s*"([a-z0-9][a-z0-9._/-]{2,63})"/g;

export interface NativeDigest {
  models: string[];
  strings: string[];
  files: number;
  unpackedBytes: number;
}

export interface NativeLimits {
  /** Total unpacked bytes scanned before stopping. */
  unpackedBytes: number;
  /** Maximum identifiers kept per list. */
  maxIds: number;
}

/** Scans a stream of chunks from one file, carrying a small overlap so matches across chunks are found. */
export class ChunkScanner {
  private carry = '';
  readonly models = new Set<string>();
  readonly loose = new Map<string, boolean>();
  constructor(private readonly maxIds: number) {}

  push(chunk: Buffer): void {
    const text = this.carry + chunk.toString('latin1');
    const keep = Math.min(text.length, 160);
    for (const m of text.matchAll(CATALOG))
      if (
        plausibleId(m[1]!) &&
        this.models.size < this.maxIds &&
        candidates(m[1]!).some((c) => c.id === m[1])
      )
        this.models.add(m[1]!);
    for (const c of candidates(text)) {
      if (this.loose.size >= this.maxIds && !this.loose.has(c.id)) continue;
      this.loose.set(c.id, (this.loose.get(c.id) ?? false) || c.clean);
    }
    this.carry = text.slice(text.length - keep);
  }

  digest(): { models: string[]; strings: string[] } {
    const clean = [...this.loose].filter(([, ok]) => ok).map(([id]) => id);
    const all = new Set([...clean, ...this.models]);
    const strings = clean
      .filter((id) => !this.models.has(id))
      // File names and anchors, not identifiers.
      .filter((id) => !/\.(?:md|json|txt|html?|png|svg|ya?ml|toml|rs|js|ts)$/.test(id))
      // Fragments of packed data: a known identifier with letters glued on ("gpt-6-astraopenai": the
      // shorter one is a confirmed catalog slug, or the tail is a vendor namespace), or a truncated
      // prefix of a longer identifier ("gpt-6.1-t").
      .filter(
        (id) =>
          ![...all].some((u) => {
            if (u === id) return false;
            const tail = id.startsWith(u) ? id.slice(u.length) : null;
            if (
              tail &&
              /^[a-z]/.test(tail) &&
              (this.models.has(u) || /^(?:openai|anthropic|google|amazon|meta|global|us|eu|apac)/.test(tail))
            )
              return true;
            return u.startsWith(id) && /^[a-z0-9]/.test(u.slice(id.length));
          }),
      )
      .sort();
    return { models: [...this.models].sort(), strings };
  }
}

/**
 * Stream a .tgz (npm package) and digest every file's model identifiers. `onRaw` sees the compressed
 * bytes (for the registry integrity check) before they are decompressed.
 */
export async function digestNativeTarball(
  body: AsyncIterable<Buffer>,
  limits: NativeLimits,
  onRaw: (chunk: Buffer) => void = () => undefined,
): Promise<NativeDigest> {
  const scanner = new ChunkScanner(limits.maxIds);
  const parser = new Parser({ strict: true, maxMetaEntrySize: 32_768 });
  let files = 0;
  let unpacked = 0;
  let inFile = false;
  let ended = false;
  const drain = () => {
    for (let event = parser.next(); event; event = parser.next()) {
      if (event.type === 'entry') {
        const t = event.entry.type;
        inFile = t === 'File' || t === 'OldFile';
        if (inFile) files++;
      } else if (event.type === 'body') {
        if (inFile) scanner.push(Buffer.from(event.data));
      } else if (event.type === 'entryEnd') inFile = false;
      else if (event.type === 'end') ended = true;
    }
  };
  async function* raw() {
    for await (const chunk of body) {
      onRaw(chunk);
      yield chunk;
    }
  }
  await pipeline(Readable.from(raw()), createGunzip(), async (input: AsyncIterable<Buffer>) => {
    for await (const chunk of input) {
      unpacked += chunk.length;
      if (unpacked > limits.unpackedBytes) throw new Error('native artifact exceeded unpacked scan budget');
      parser.push(chunk);
      drain();
    }
    parser.end();
    drain();
  });
  if (!ended) throw new Error('incomplete tar archive');
  return { ...scanner.digest(), files, unpackedBytes: unpacked };
}
