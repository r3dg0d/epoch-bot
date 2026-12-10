/**
 * Mention extraction from published text (posts, articles, commit messages, OCR of screenshots).
 * Finds model identifiers, display names normalised to identifier form, codenames, feature flags and
 * experimental endpoints, and attributes each to a lab where the text makes it clear.
 */
export type MentionKind = 'model' | 'codename' | 'flag' | 'endpoint';

export interface Mention {
  identifier: string;
  kind: MentionKind;
  lab: string | null;
  /** A short window of the source text around the mention. */
  context: string;
}

/** Identifier families: [lab, regex over lowercase identifier form]. */
const FAMILIES: Array<[string, RegExp]> = [
  ['OpenAI', /^(?:gpt-\d+(?:\.\d+)?|o\d+|chatgpt-|codex-|sora-|dall-e-)/],
  ['Anthropic', /^claude-/],
  ['Google DeepMind', /^(?:gemini-\d|gemma-\d|veo-\d|imagen-\d|lyria-\d|nano-banana)/],
  ['xAI', /^grok-\d/],
  ['Meta AI', /^(?:meta-)?llama-\d/],
  ['DeepSeek', /^deepseek-/],
  ['Mistral AI', /^(?:mistral|ministral|codestral|magistral|pixtral|devstral)-/],
  ['Alibaba Qwen', /^qwen\d/],
  ['Moonshot AI', /^kimi-/],
  ['Zhipu AI', /^glm-\d/],
  ['MiniMax', /^minimax-m\d/],
  ['Amazon', /^nova-/],
  ['NVIDIA', /^nemotron-/],
];

const LAB_WORDS: Array<[string, RegExp]> = [
  ['OpenAI', /\b(?:openai|chatgpt|codex|sora)\b/i],
  ['Anthropic', /\b(?:anthropic|claude)\b/i],
  ['Google DeepMind', /\b(?:google|deepmind|gemini|ai studio|bard)\b/i],
  ['xAI', /\b(?:xai|grok)\b/i],
  ['Meta AI', /\b(?:meta ai|llama)\b/i],
  ['DeepSeek', /\bdeepseek\b/i],
  ['Mistral AI', /\bmistral\b/i],
];

/**
 * One spelling per model: single-digit version parts joined by a hyphen become dotted
 * ("claude-opus-5-5" → "claude-opus-5.5", "claude-3-5-sonnet" → "claude-3.5-sonnet"); dates stay intact.
 */
export function canonicalId(id: string): string {
  return id.toLowerCase().replace(/(?<=-)(\d)-(\d)(?=$|-[a-z])/g, '$1.$2');
}

/**
 * Undo common OCR confusions in a screenshot identifier: in a word segment, 0/1/5 read for o/l/s
 * ("gpt-5.6-s0l" → "gpt-5.6-sol"). Version numbers and short segments ("r1", "o3", "a35b") stay.
 */
export function fixOcrIdentifier(id: string): string {
  return id
    .split('-')
    .map((seg, i) =>
      i > 0 &&
      seg.length >= 3 &&
      (seg.match(/[a-z]/g)?.length ?? 0) >= 2 &&
      /^[a-z015]+$/.test(seg) &&
      /[015]/.test(seg)
        ? seg.replace(/0/g, 'o').replace(/1/g, 'l').replace(/5/g, 's')
        : seg,
    )
    .join('-');
}

export function labOf(identifier: string): string | null {
  return FAMILIES.find(([, rx]) => rx.test(identifier))?.[0] ?? null;
}

/** "GPT-6.3 Astra" → "gpt-6.3-astra"; "Claude Opus 5.6" → "claude-opus-5.6". */
export function normalizeName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9.\-/]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Words that look like codenames but are ordinary vocabulary. */
const COMMON = new Set(
  'the a an and or for with new next model models update updates release released launch leak leaked internal codename feature features mode modes test testing preview beta alpha early access version pro max mini nano lite flash fast ultra plus turbo large small medium base instruct chat thinking reasoning deep research agent agents'.split(
    ' ',
  ),
);

/** Family names and descriptors: never treated as a codename segment of a model identifier. */
const DESCRIPTORS = new Set(
  'chatgpt claude gemini gemma grok llama codex sora mistral qwen kimi deepseek nova opus sonnet haiku latest preview exp experimental instruct vision audio realtime search image images video tts transcribe embedding embeddings online free high low medium think nothinking coder code omni'.split(
    ' ',
  ),
);

/** Whether a segment of a model identifier could be a codename ("astra" in gpt-6.3-astra). */
export function codenameSegment(segment: string): boolean {
  return /^[a-z]{4,20}$/.test(segment) && !COMMON.has(segment) && !DESCRIPTORS.has(segment);
}

const window = (text: string, at: number, len: number) =>
  text
    .slice(Math.max(0, at - 70), Math.min(text.length, at + len + 70))
    .replace(/\s+/g, ' ')
    .trim();

/** The lab named closest to a position in the text (within 160 characters). */
function labNear(text: string, at: number): string | null {
  const start = Math.max(0, at - 160);
  const near = text.slice(start, at + 160);
  let best: [string, number] | null = null;
  for (const [lab, rx] of LAB_WORDS)
    for (const m of near.matchAll(new RegExp(rx.source, 'gi'))) {
      const d = Math.abs(start + m.index - at);
      if (!best || d < best[1]) best = [lab, d];
    }
  return best?.[0] ?? null;
}

const ID_RX =
  /(?<![a-z0-9._/-])((?:gpt-\d+(?:\.\d+)?|o\d+|chatgpt|codex|sora|claude|gemini|gemma|veo|imagen|lyria|grok|llama|meta-llama|deepseek|mistral|ministral|codestral|magistral|pixtral|devstral|qwen\d+(?:\.\d+)?|kimi|glm|minimax-m\d+|nova|nemotron)(?:[-.][a-z0-9]+){0,6})(?![a-z0-9_/-])/g;
const DISPLAY_RX =
  /\b(GPT-\d+(?:\.\d+)?(?:[ -](?:[A-Z][a-z]+|mini|pro|max|nano|turbo|codex)){0,3}|Claude (?:(?:Opus|Sonnet|Haiku|[A-Z][a-z]+) )?\d+(?:\.\d+)?(?: [A-Z][a-z]+)?|Claude [A-Z][a-z]+ \d+(?:\.\d+)?|Gemini \d+(?:\.\d+)? (?:Pro|Flash|Ultra|Flash-Lite|Nano)(?: [A-Z][a-z]+)?|Grok \d+(?:\.\d+)?(?: [A-Z][a-z]+)?|o\d (?:mini|pro))\b/g;
const CODENAME_RX = [
  // codename "Nougat", code name: Fruitcake, codenamed 'Astra'
  /\bcode[- ]?named?\s*(?:it\s+|as\s+|internally\s+)?[:"'“‘]?\s*["'“‘]?([A-Za-z][A-Za-z0-9-]{2,24})["'”’]?/gi,
  // internal model ids that embed a codename: claude-nougat-eap, MCID_NOUGAT_EAP
  /\b(?:claude|gemini|gpt|grok)-([a-z]{3,20})-(?:eap|preview|exp|experimental|internal|test)\b/gi,
  /\bMCID_([A-Z][A-Z0-9]{2,20})(?:_[A-Z0-9]+)*\b/g,
  /\bFEATURE_MODE_([A-Z][A-Z0-9_]{2,30})\b/g,
];
const FLAG_RX = [
  /\b((?:FEATURE|ENABLE|ENABLED|CAN|IS|HAS|SHOW|USE)_[A-Z0-9_]{4,60})\b/g,
  /\b([a-z][a-z0-9_]*\.(?:[a-z0-9_-]+\.){1,8}(?:access|enabled|enable|flag|gate|experiment|rollout|available))\b/g,
];
const ENDPOINT_RX = /(?<![\w/])((?:\/v\d+(?:beta|alpha)?\/)[a-z0-9_\-/{}:.]{3,80})/gi;

/** Extract mentions from text, de-duplicated by (identifier, kind). */
export function extractMentions(text: string): Mention[] {
  const out = new Map<string, Mention>();
  const add = (identifier: string, kind: MentionKind, at: number, len: number, lab?: string | null) => {
    const trimmed = identifier.replace(/[.,;:!?)]+$/, '');
    const id = kind === 'model' ? canonicalId(trimmed) : trimmed;
    if (id.length < 3 || id.length > 80) return;
    const key = `${kind}|${id}`;
    if (!out.has(key))
      out.set(key, {
        identifier: id,
        kind,
        lab: lab ?? labOf(id) ?? labNear(text, at),
        context: window(text, at, len),
      });
  };
  const lower = text.toLowerCase();
  // Display names first ("GPT-6.3 Astra" → gpt-6.3-astra); the bare "gpt-6.3" inside one is not separate.
  const display = new Map<number, string>();
  for (const m of text.matchAll(DISPLAY_RX)) {
    const id = normalizeName(m[1]!);
    display.set(m.index, id);
    add(id, 'model', m.index, m[1]!.length);
  }
  for (const m of lower.matchAll(ID_RX)) {
    const id = m[1]!;
    // Without a version number, only pre-release ids count ("claude-nougat-eap"), not code words
    // like "claude-session" or bare family names.
    if (!/\d/.test(id) && !/-(?:eap|preview|exp|experimental|internal|test|alpha|beta)$/.test(id)) continue;
    if (/^(?:o\d+)$/.test(id) && !/\bo\d+\b/.test(text)) continue;
    const shown = display.get(m.index);
    if (shown && shown !== id && shown.startsWith(id)) continue;
    add(id, 'model', m.index, id.length);
  }
  for (const rx of CODENAME_RX)
    for (const m of text.matchAll(rx)) {
      const name = m[1]!.toLowerCase().replace(/_+/g, '-');
      if (COMMON.has(name) || /^\d/.test(name)) continue;
      add(name, 'codename', m.index, m[0].length, labNear(text, m.index));
    }
  for (const rx of FLAG_RX)
    for (const m of text.matchAll(rx)) add(m[1]!, 'flag', m.index, m[1]!.length, labNear(text, m.index));
  for (const m of text.matchAll(ENDPOINT_RX))
    add(m[1]!.toLowerCase(), 'endpoint', m.index, m[1]!.length, labNear(text, m.index));
  return [...out.values()];
}

/** Handles credited in a post: "via @x", "h/t @x", "credit: @x", "spotted by @x", "(@x)". */
export function creditedHandles(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(
    /\b(?:via|h\/t|ht|hat tip|credit(?:s)?(?: to)?|spotted by|found by|discovered by|source)\s*:?\s*@([A-Za-z0-9_]{2,15})/gi,
  ))
    out.add(m[1]!.toLowerCase());
  return [...out];
}
