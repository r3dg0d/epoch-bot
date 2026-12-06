import { createHash } from 'node:crypto';
import ts from 'typescript';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { scrubSecrets } from '../services/logger.js';
import { inspectArchive, type ArchiveLimits } from './archive.js';
import type { ArtifactFormat } from './adapters.js';

export const PARSER_VERSION = 1;
type Context =
  'routing' | 'enum' | 'configuration' | 'literal' | 'documentation' | 'fixture' | 'forward' | 'binary';
export type Verification =
  | 'artifact-observed'
  | 'corroborated'
  | 'unconfirmed'
  | 'reference-removed'
  | 'officially-announced'
  | 'released';
type Scalar = string | number | boolean;
interface Rule {
  id: string;
  family: string;
  lab: string;
  pattern: RegExp;
  version: number;
  contribution: number;
}

const knownFamilies = [
  ['OpenAI', 'gpt', 'gpt-[0-9]'],
  ['OpenAI', 'o-series', 'o[0-9]'],
  ['Anthropic', 'claude', 'claude-(?:[0-9]|opus|sonnet|haiku)'],
  ['Google DeepMind', 'gemini', 'gemini-[0-9]'],
  ['xAI', 'grok', 'grok-[0-9]'],
  ['Meta AI', 'llama', '(?:meta-)?llama-[0-9]'],
  ['Microsoft AI', 'phi', 'phi-[0-9]'],
  ['DeepSeek', 'deepseek', 'deepseek-(?:v[0-9]|r[0-9]|chat|reasoner)'],
  ['Mistral AI', 'mistral', '(?:mistral|ministral|codestral|pixtral|magistral)-'],
  ['Alibaba Qwen', 'qwen', 'qwen[0-9]'],
  ['Moonshot AI', 'kimi', '(?:kimi|moonshot)-'],
  ['Zhipu AI', 'glm', 'glm-[0-9]'],
  ['MiniMax', 'minimax', 'minimax-m[0-9]'],
  ['Cohere', 'command', 'command-'],
  ['Amazon', 'nova', '(?:amazon[./])?nova-'],
  ['NVIDIA', 'nemotron', '(?:nvidia/)?nemotron-'],
  ['AI21 Labs', 'jamba', 'jamba-'],
  ['ByteDance', 'seed', '(?:seed-oss|doubao)-'],
  ['Perplexity', 'sonar', 'sonar(?:-|$)'],
  ['Hugging Face', 'smollm', 'smollm[0-9]'],
] as const;

export const signatureRules: readonly Rule[] = knownFamilies.map(([lab, family, expression]) => ({
  id: `model/${family}`,
  family,
  lab,
  pattern: new RegExp(`^(?:${expression})[a-z0-9._/-]*$`, 'i'),
  contribution: 20,
  version: 1,
}));

export function knownModelIdentifier(lab: string, candidate: string) {
  return signatureRules.some((rule) => rule.lab === lab && rule.pattern.test(candidate));
}

const unknownId = /^[a-z][a-z0-9]{1,35}(?:[-_.][a-z0-9]{1,35}){1,5}$/i;
const safeValue = /^[a-z0-9][a-z0-9._/-]{1,98}$/i;
const placeholder =
  /(?:^|[._-])(?:example|sample|placeholder|dummy|fake|mock|todo|unknown|custom)(?:[._-]|$)/i;
const modelKey =
  /^(?:model(?:[_.-]?(?:id|name|alias|registry|routing|config|capabilities|types|selector|configs|ids|s))?|(?:chat|default|fallback|supported|available|allowed)[_.-]?models?|architectures)$/i;
const routingKey = /model(?:s|registry|routing|selector|map|configs|capabilities)|fallback|route/i;
const sensitive =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-(?:proj-|ant-|live-)?[a-z0-9_-]{20,}|(?:gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA)[A-Za-z0-9_-]{14,})\b|\b(?:api[_-]?key|password|secret|authorization|access[_-]?token)\s*["']?\s*[:=]\s*["'][A-Za-z0-9_./+=-]{12,}/i;

const capability = new Map<string, string>([
  ['contextwindow', 'context window modification'],
  ['maxpositionembeddings', 'context window modification'],
  ['maxinputtokens', 'context window modification'],
  ['contextlength', 'context window modification'],
  ['maxoutputtokens', 'output token limit modification'],
  ['maxcompletiontokens', 'output token limit modification'],
  ['reasoningeffort', 'reasoning configuration'],
  ['thinkingbudget', 'reasoning configuration'],
  ['supportsreasoning', 'reasoning configuration'],
  ['supportsmultimodal', 'multimodal capability'],
  ['supportsvision', 'image or video capability'],
  ['supportsvideo', 'image or video capability'],
  ['supportsimage', 'image or video capability'],
  ['supportsvoice', 'voice capability'],
  ['supportsaudio', 'voice capability'],
  ['supportsagents', 'agent functionality'],
  ['supportstoolcalling', 'agent functionality'],
  ['inputprice', 'pricing metadata'],
  ['outputprice', 'pricing metadata'],
  ['modality', 'capability descriptor'],
]);

export interface Signal {
  key: string;
  identifier: string;
  family: string;
  category: string;
  context: Context;
  specificity: number;
  rule: string;
  file: string;
  archivePath?: string;
  fileHash: string;
  contextHash?: string;
  line: number;
  offset: number;
  excerpt: string;
  value?: Scalar;
}

export interface Snapshot {
  files: Record<string, { sha256: string | null; size: number }>;
  signals: Signal[];
  incomplete: boolean;
  sensitive: boolean;
  dependencies: Record<string, string>;
}

export function cleanText(input: string, limit: number): string {
  return scrubSecrets(input.slice(0, limit))
    .replace(new RegExp(sensitive.source, 'gi'), '[redacted]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069]/g, '')
    .replace(/[@<>\x60]/g, '')
    .replace(/https?:\/\/\S+/gi, '[link]');
}

export function decodeText(bytes: Buffer) {
  const bom = bytes.subarray(0, 2).toString('hex');
  const encoding: 'utf8' | 'utf16le' | 'utf16be' =
    bom === 'fffe' ? 'utf16le' : bom === 'feff' ? 'utf16be' : 'utf8';
  const offset = encoding === 'utf8' ? (bytes.subarray(0, 3).toString('hex') === 'efbbbf' ? 3 : 0) : 2;
  try {
    const label = encoding === 'utf16le' ? 'utf-16le' : encoding === 'utf16be' ? 'utf-16be' : 'utf-8';
    const content = new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes.subarray(offset));
    if (content.includes('\0')) return null;
    return { content, encoding, offset };
  } catch {
    return null;
  }
}

const rank: Record<Context, number> = {
  routing: 25,
  enum: 22,
  configuration: 20,
  literal: 9,
  documentation: 6,
  fixture: 3,
  forward: 2,
  binary: 1,
};

function ruleFor(candidate: string, lab: string, explicit: boolean) {
  if (!safeValue.test(candidate) || placeholder.test(candidate) || sensitive.test(candidate))
    return undefined;
  const match = signatureRules.find((rule) => rule.lab === lab && rule.pattern.test(candidate));
  if (match) return match;
  if (
    explicit &&
    unknownId.test(candidate) &&
    /[-_.]/.test(candidate) &&
    !signatureRules.some((rule) => rule.pattern.test(candidate))
  )
    return { family: 'unclassified', contribution: 11, id: 'model/explicit-codename', version: 1 };
  return undefined;
}

function fileContext(file: string, proposed: Context): Context {
  if (
    /(?:^|[/.])(?:test|tests|spec|fixtures?|__tests__|examples?|samples?|mocks?|integration)(?:[/.]|$)/i.test(
      file,
    )
  )
    return 'fixture';
  if (/\.(?:md|map)$|(?:^|\/)docs?\//i.test(file)) return 'documentation';
  return proposed;
}

function byteOffsets(text: string, encoding: 'utf8' | 'utf16le' | 'utf16be' | 'latin1', bom: number) {
  let lastPosition = 0;
  let lastByte = bom;
  let line = 1;
  return (position: number) => {
    if (position < lastPosition) {
      lastPosition = 0;
      lastByte = bom;
      line = 1;
    }
    const gap = text.slice(lastPosition, position);
    lastByte += Buffer.byteLength(gap, encoding === 'utf16be' ? 'utf16le' : encoding);
    for (let i = 0; i < gap.length; i++) if (gap.charCodeAt(i) === 10) line++;
    lastPosition = position;
    return { line, offset: lastByte };
  };
}

function contextFingerprint(content: string, position: number) {
  const left =
    content
      .slice(Math.max(0, position - 110), position)
      .split(/[;\n]/)
      .at(-1) ?? '';
  const right = content.slice(position, position + 160).split(/[;\n]/, 1)[0] ?? '';
  return createHash('sha256')
    .update((left + right).replace(/\s+/g, '').replace(/["']/g, '').toLowerCase())
    .digest('hex');
}

type Found = (id: string, kind: Context, position: number, property?: string, value?: Scalar) => void;

function ast(file: string, text: string, found: Found) {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.json') || file.endsWith('.map')
      ? ts.ScriptKind.JSON
      : /\.(?:mjs|cjs|js)$/.test(file)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS,
  );
  const nodes: ts.Node[] = [source];
  let seen = 0;
  const label = (node: ts.Node | undefined) =>
    node && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : '';
  while (nodes.length) {
    if (++seen > 220_000) return false;
    const node = nodes.pop()!;
    const parent = node.parent;
    if (ts.isRegularExpressionLiteral(node)) {
      for (const { family, pattern } of signatureRules) {
        const str = node.text.slice(0, 200).toLowerCase();
        const detection = str.includes(family) && /\\d|\[0-9\]|\[\\d\]/.test(str);
        if (detection) found(family, 'forward', node.getStart(source), pattern.source);
      }
    }
    if (ts.isStringLiteralLike(node)) {
      const grandparent = parent.parent;
      const property = ts.isPropertyAssignment(parent)
        ? label(parent.name)
        : ts.isVariableDeclaration(parent)
          ? label(parent.name)
          : ts.isEnumMember(parent)
            ? label(parent.name)
            : '';
      const arrayEntry =
        ts.isArrayLiteralExpression(parent) &&
        ts.isPropertyAssignment(grandparent) &&
        modelKey.test(label(grandparent.name));
      const registryObject =
        (ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent)) &&
        routingKey.test(label(parent.name));
      const schemaEnum =
        ts.isArrayLiteralExpression(parent) &&
        ts.isPropertyAssignment(grandparent) &&
        label(grandparent.name) === 'enum' &&
        ts.isObjectLiteralExpression(grandparent.parent) &&
        ts.isPropertyAssignment(grandparent.parent.parent) &&
        modelKey.test(label(grandparent.parent.parent.name));
      let context: Context = 'literal';
      if (ts.isCaseClause(parent) || (ts.isPropertyAssignment(parent) && parent.name === node))
        context = 'routing';
      if (ts.isLiteralTypeNode(parent) || ts.isEnumMember(parent) || schemaEnum) context = 'enum';
      if (arrayEntry || modelKey.test(property) || registryObject) context = 'configuration';
      // The unknown naming rule applies only to explicitly model-related values.
      const id = node.text;
      found(
        id,
        context,
        node.getStart(source),
        ts.isPropertyAssignment(parent) && parent.name === node ? '$map-key' : property,
      );
    }
    if (ts.isPropertyAssignment(node)) {
      const property = label(node.name);
      const category = capability.get(property.toLowerCase().replaceAll(/[-_]/g, ''));
      if (category && ts.isObjectLiteralExpression(parent) && ts.isPropertyAssignment(parent.parent)) {
        const id = label(parent.parent.name);
        const val = node.initializer;
        const value = ts.isNumericLiteral(val)
          ? Number(val.text)
          : val.kind === ts.SyntaxKind.TrueKeyword
            ? true
            : val.kind === ts.SyntaxKind.FalseKeyword
              ? false
              : ts.isStringLiteral(val) && /^[a-z0-9_-]{1,24}$/i.test(val.text)
                ? val.text
                : undefined;
        if (value !== undefined && (typeof value !== 'number' || Number.isFinite(value)))
          found(id, 'configuration', node.getStart(source), property, value);
      }
    }
    const children: ts.Node[] = [];
    node.forEachChild((child) => {
      children.push(child);
    });
    for (let i = children.length - 1; i >= 0; i--) nodes.push(children[i]!);
  }
  return true;
}

function yaml(text: string, found: Found) {
  const document = parseDocument(text, { strict: true, uniqueKeys: true, logLevel: 'silent' });
  if (document.errors.length) return false;
  const nodes: Array<{ node: unknown; key: string; parent: string; depth: number }> = [
    { node: document.contents, key: '', parent: '', depth: 0 },
  ];
  let seen = 0;
  while (nodes.length) {
    const { node, key, parent, depth } = nodes.pop()!;
    if (++seen > 80_000 || depth > 32) return false;
    if (isMap(node)) {
      for (const pair of [...node.items].reverse())
        if (isScalar(pair.key) && typeof pair.key.value === 'string') {
          const label = pair.key.value;
          found(label, 'routing', pair.key.range?.[0] ?? 0, '$map-key');
          nodes.push({ node: pair.value, key: label, parent: key, depth: depth + 1 });
        }
    } else if (isSeq(node)) {
      for (const item of [...node.items].reverse()) nodes.push({ node: item, key, parent, depth: depth + 1 });
    } else if (isScalar(node)) {
      const value: unknown = node.value;
      if (typeof value === 'string')
        found(value, modelKey.test(key) ? 'configuration' : 'literal', node.range?.[0] ?? 0, key);
      if ((typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean')
        found(parent, 'configuration', node.range?.[0] ?? 0, key, value);
    }
  }
  return true;
}

function textCandidates(text: string, found: Found, documentation: boolean) {
  // Bounded literal scanning for languages without a parser in the runtime, with local assignment context.
  const token = /(['"])([a-zA-Z0-9][a-zA-Z0-9._/-]{1,98})\1|\b([a-z][a-z0-9_.-]{2,98})\b/gi;
  for (const match of text.matchAll(token)) {
    if (!documentation && !match[2]) continue;
    const start = match.index;
    const prefix =
      text
        .slice(Math.max(0, start - 100), start)
        .split('\n')
        .at(-1) ?? '';
    const following = text.slice(start + match[0].length, start + match[0].length + 20);
    const assignment = /\b([A-Za-z][A-Za-z0-9_]*)["']?\s*[:=]\s*$/.exec(prefix)?.[1];
    const kind =
      documentation || /^\s*#/.test(prefix)
        ? 'documentation'
        : assignment && modelKey.test(assignment)
          ? 'configuration'
          : /^\s*:/.test(following)
            ? 'routing'
            : 'literal';
    found(match[2] ?? match[3]!, kind, start, assignment);
  }
}

function dependencies(file: string, text: string, output: Snapshot['dependencies']) {
  if (file.endsWith('/package.json') || file === 'package.json') {
    if (file.split('/').length > 2) return;
    const pkg: unknown = JSON.parse(text);
    if (!pkg || typeof pkg !== 'object') return;
    const values: unknown = Object.getOwnPropertyDescriptor(pkg, 'dependencies')?.value;
    if (!values || typeof values !== 'object') return;
    for (const [key, value] of Object.entries(values).slice(0, 100))
      if (
        /^[@a-z0-9_./-]{1,100}$/i.test(key) &&
        typeof value === 'string' &&
        /^[~^=<>*| 0-9a-z.+-]{1,100}$/i.test(value)
      )
        output[key] = value;
  } else if (/(?:^|\/)(?:METADATA|PKG-INFO)$/.test(file)) {
    for (const m of text.matchAll(
      /^Requires-Dist:\s*([a-z0-9_.-]{1,100})([ ~^=<>!*|(),0-9a-z.+-]{0,100})/gim,
    )) {
      if (Object.keys(output).length >= 100) break;
      output[m[1]!] = m[2]!.trim();
    }
  }
}

export async function analyzeArtifact(
  path: string,
  format: ArtifactFormat,
  lab: string,
  limits: ArchiveLimits,
) {
  const snapshot: Snapshot = {
    files: Object.create(null) as Snapshot['files'],
    signals: [],
    incomplete: false,
    sensitive: false,
    dependencies: {},
  };
  const signals = new Map<string, Signal>();
  await inspectArchive(path, format, limits, (file, bytes, size) => {
    const fileHash = bytes ? createHash('sha256').update(bytes).digest('hex') : null;
    // Never publish path fragments that resemble credentials or personal addresses.
    if (
      /(?:^|\/)(?:\.env(?:\.local)?|id_(?:rsa|ed25519)|\.npmrc)(?:$|\/)/i.test(file) ||
      sensitive.test(file) ||
      /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(file)
    ) {
      snapshot.sensitive = true;
      snapshot.incomplete = true;
      return;
    }
    const normalized = format === 'tgz' ? file.split('/').slice(1).join('/') || file : file;
    snapshot.files[normalized] = { sha256: fileHash, size };
    if (file.endsWith('.map') && !limits.sourceMaps) return;
    if (!bytes || !fileHash) {
      if (/\.(?:ts|js|json|yaml|py|map)$/i.test(file)) snapshot.incomplete = true;
      return;
    }
    const decoded = decodeText(bytes);
    const content = decoded?.content ?? bytes.toString('latin1');
    if (sensitive.test(content)) {
      snapshot.sensitive = true;
      snapshot.incomplete = true;
      return;
    }
    const locate = byteOffsets(content, decoded?.encoding ?? 'latin1', decoded?.offset ?? 0);
    const found: Found = (id, proposed, pos, property = '', value) => {
      const context = fileContext(file, decoded ? proposed : 'binary');
      const category =
        value !== undefined
          ? capability.get(property.toLowerCase().replaceAll(/[-_]/g, ''))
          : context === 'forward'
            ? 'forward compatibility'
            : /alias/i.test(property)
              ? 'new model alias'
              : context === 'routing'
                ? 'model routing change'
                : 'potential unreleased model';
      if (!category) return;
      const rule =
        proposed === 'forward'
          ? signatureRules.find((r) => r.family === id && r.lab === lab)
          : ruleFor(
              id,
              lab,
              (proposed === 'configuration' && modelKey.test(property)) || value !== undefined,
            );
      if (!rule) return;
      const key = `${id.toLowerCase()}|${proposed === 'forward' ? 'forward' : value === undefined ? 'identifier' : property.toLowerCase()}`;
      const previous = signals.get(key);
      if (previous && rank[previous.context] >= rank[context]) return;
      if (!previous && signals.size >= 2000) {
        snapshot.incomplete = true;
        return;
      }
      const { line, offset } = locate(pos);
      // Construct an excerpt from verified tokens. Raw surroundings can carry secrets or prompt injection.
      const label = /^[A-Za-z_][A-Za-z0-9_]{0,69}$/.test(property) ? property : '';
      const excerpt = value === undefined ? (label ? `${label} → ${id}` : id) : `${id} · ${label} = ${value}`;
      signals.set(key, {
        key,
        identifier: id,
        family: rule.family,
        context,
        category,
        specificity: proposed === 'forward' ? 2 : rule.contribution,
        rule: `${rule.id}@${rule.version}`,
        file: normalized,
        archivePath: file,
        fileHash,
        contextHash: contextFingerprint(content, pos),
        line,
        offset,
        excerpt,
        value,
      });
    };
    try {
      if (!decoded) {
        if (/\.(?:bin|wasm)$/i.test(file)) textCandidates(content, found, true);
        else snapshot.incomplete = true;
      } else if (/\.(?:js|ts|mjs|cjs|json|map)$/i.test(file)) {
        if (file.endsWith('.json') || file.endsWith('.map'))
          dependencies(file, content, snapshot.dependencies);
        if (!ast(file, content, found)) snapshot.incomplete = true;
      } else if (/\.ya?ml$/i.test(file)) {
        if (!yaml(content, found)) snapshot.incomplete = true;
      } else {
        dependencies(file, content, snapshot.dependencies);
        textCandidates(content, found, /\.(?:md|txt)$/i.test(file));
      }
    } catch {
      snapshot.incomplete = true;
    }
  });
  snapshot.signals = [...signals.values()].sort((a, b) => a.key.localeCompare(b.key));
  return snapshot;
}

export function confidence(signal: Signal, novelty: boolean, upstreams: number) {
  const dimensions = {
    authenticity: 20,
    specificity: signal.specificity,
    context: rank[signal.context],
    novelty: novelty ? 15 : 0,
    corroboration: Math.min(20, Math.max(0, upstreams - 1) * 10),
  };
  const caps: Partial<Record<Context, number>> = {
    fixture: 29,
    forward: 24,
    documentation: 39,
    literal: 49,
    binary: 24,
  };
  const cap = Math.min(caps[signal.context] ?? 100, novelty ? 100 : 69);
  return {
    dimensions,
    cap,
    score: Math.min(
      cap,
      Object.values(dimensions).reduce((a, b) => a + b, 0),
    ),
  };
}

export function strength(score: number) {
  if (score < 30) return 'Noise';
  if (score < 50) return 'Weak signal';
  if (score < 70) return 'Possible discovery';
  if (score < 85) return 'Substantial technical evidence';
  return 'Strong technical evidence';
}
