/**
 * The curated Radar Intel registry: researchers and early-discovery accounts, and the primary sources
 * their findings are checked against. Researchers start with a neutral or modest prior; their
 * reliability then follows their record (see reliability.ts). Staff can add, retire or restore entries
 * with /radar-intel, and accounts credited by tracked researchers are proposed as candidates.
 */
import type { IntelSourceDef, ResearcherSeed } from './types.js';

const minute = 60_000;
const hour = 60 * minute;

export const RESEARCHERS: readonly ResearcherSeed[] = [
  {
    id: 'testingcatalog',
    name: 'TestingCatalog',
    profileUrl: 'https://www.testingcatalog.com/',
    prior: [2, 1],
    notes: 'Feature and model tracker; publishes app/web-app findings with screenshots.',
  },
  {
    id: 'kingy-ai',
    name: 'kingy.ai',
    profileUrl: 'https://kingy.ai/',
    notes: 'AI news and leak roundups.',
  },
  {
    id: 'btibor91',
    name: 'Tibor Blaho',
    profileUrl: 'https://x.com/btibor91',
    prior: [2, 1],
    notes: 'Finds strings and feature flags in shipped apps and web apps.',
  },
  {
    id: 'sonuv_dev',
    name: 'sonuv_dev',
    profileUrl: 'https://x.com/sonuv_dev',
    notes: 'Posted the GPT-6.3 Astra and Claude Nougat/Fruitcake screenshots.',
  },
  { id: 'aileaksofficial', name: 'AI Leaks', profileUrl: 'https://x.com/aileaksofficial' },
  { id: 'chetaslua', name: 'Chetaslua', profileUrl: 'https://x.com/chetaslua' },
  { id: 'kimmonismus', name: 'Chubby (kimmonismus)', profileUrl: 'https://x.com/kimmonismus' },
  { id: 'scaling01', name: 'Lisan al Gaib (scaling01)', profileUrl: 'https://x.com/scaling01' },
  { id: 'andrewcurran_', name: 'Andrew Curran', profileUrl: 'https://x.com/AndrewCurran_' },
  { id: 'apples_jimmy', name: 'Jimmy Apples', profileUrl: 'https://x.com/apples_jimmy' },
  {
    id: 'iruletheworldmo',
    name: 'iruletheworldmo',
    profileUrl: 'https://x.com/iruletheworldmo',
    prior: [1, 3],
    notes: 'Speculative account; low starting prior.',
  },
];

const x = (id: string, handle: string, researcher = id): IntelSourceDef => ({
  id: `x-${id}`,
  kind: 'x-account',
  class: 'researcher',
  name: `@${handle} on X`,
  researcher,
  provider: 'x',
  technique: 'public-feed',
  signal: 'discussion',
  config: { handle },
  intervalMs: 12 * minute,
});

const xSearch = (id: string, query: string): IntelSourceDef => ({
  id: `xsearch-${id}`,
  kind: 'x-search',
  class: 'researcher',
  name: `X search: ${query}`,
  provider: 'x',
  technique: 'public-feed',
  signal: 'discussion',
  config: { query },
  intervalMs: 30 * minute,
});

const feed = (
  id: string,
  name: string,
  url: string,
  opts: Partial<IntelSourceDef> & Pick<IntelSourceDef, 'class' | 'signal'>,
): IntelSourceDef => ({
  id,
  kind: 'rss',
  name,
  provider: opts.provider ?? new URL(url).hostname.replace(/^www\./, ''),
  technique: 'public-feed',
  config: { url },
  intervalMs: opts.intervalMs ?? 15 * minute,
  ...opts,
});

const repo = (id: string, name: string, path?: string, lab?: string): IntelSourceDef => ({
  id: `gh-${id}`,
  kind: 'github-diff',
  class: 'primary',
  name: `github.com/${name}`,
  provider: 'github',
  technique: 'open-source-static',
  signal: 'code',
  config: { repo: name, ...(path ? { path } : {}) },
  intervalMs: 30 * minute,
  ...(lab ? { lab } : {}),
});

const providerList = (provider: string, env: string, lab: string): IntelSourceDef => ({
  id: `models-${provider}`,
  kind: 'provider-models',
  class: 'primary',
  name: `${lab} /models API`,
  provider,
  technique: 'public-api',
  signal: 'listed',
  config: { provider },
  intervalMs: 10 * minute,
  requires: env,
  lab,
});

const ios = (id: string, appId: string, name: string, lab: string): IntelSourceDef => ({
  id: `ios-${id}`,
  kind: 'itunes',
  class: 'primary',
  name: `${name} for iOS (App Store)`,
  provider: 'apple',
  technique: 'public-api',
  signal: 'app-release',
  config: { appId },
  intervalMs: hour,
  lab,
  credit: 'Method from ModelWatcher (MIT)',
});

const android = (id: string, path: string, name: string, lab: string): IntelSourceDef =>
  feed(
    `apkmirror-${id}`,
    `${name} for Android (APKMirror release feed)`,
    `https://www.apkmirror.com/apk/${path}/feed/`,
    {
      class: 'primary',
      signal: 'app-release',
      provider: 'apkmirror',
      intervalMs: hour,
      lab,
    },
  );

const docsPage = (id: string, name: string, url: string, lab: string, credit?: string): IntelSourceDef => ({
  id: `docs-${id}`,
  kind: 'docs',
  class: 'primary',
  name,
  provider: lab.toLowerCase().split(' ')[0]!,
  technique: 'public-docs',
  signal: 'announced',
  config: { url },
  intervalMs: 30 * minute,
  lab,
  ...(credit ? { credit } : {}),
});

const trademark = (id: string, owner: string, lab: string): IntelSourceDef => ({
  id: `uspto-${id}`,
  kind: 'uspto',
  class: 'primary',
  name: `USPTO filings: ${owner}`,
  provider: 'uspto',
  technique: 'public-api',
  signal: 'trademark',
  config: { owner },
  intervalMs: 6 * hour,
  lab,
  credit: 'Query from ModelWatcher (MIT)',
});

export const INTEL_SOURCES: readonly IntelSourceDef[] = [
  // Researcher and tracker feeds.
  feed('rss-testingcatalog', 'TestingCatalog', 'https://www.testingcatalog.com/rss/', {
    class: 'researcher',
    signal: 'discussion',
    researcher: 'testingcatalog',
    intervalMs: 5 * minute,
  }),
  feed('rss-kingy', 'kingy.ai', 'https://kingy.ai/feed/', {
    class: 'researcher',
    signal: 'discussion',
    researcher: 'kingy-ai',
    intervalMs: 10 * minute,
  }),
  x('testingcatalog', 'testingcatalog'),
  x('btibor91', 'btibor91'),
  x('sonuv_dev', 'sonuv_dev'),
  x('aileaksofficial', 'aileaksofficial'),
  x('chetaslua', 'chetaslua'),
  x('kimmonismus', 'kimmonismus'),
  x('scaling01', 'scaling01'),
  x('andrewcurran_', 'AndrewCurran_'),
  x('apples_jimmy', 'apples_jimmy'),
  x('iruletheworldmo', 'iruletheworldmo'),
  // Discovery queries find findings (and new researchers) outside the curated list.
  xSearch('codename', 'codename (ChatGPT OR Claude OR Gemini OR Grok) model'),
  xSearch(
    'strings',
    '(spotted OR found OR leaked) (string OR "feature flag" OR endpoint) (ChatGPT OR Claude OR Gemini OR Grok)',
  ),
  xSearch('new-model', '"new model" (spotted OR testing OR arena) (OpenAI OR Anthropic OR Google OR xAI)'),
  // Official announcements (lab blogs and changelogs).
  feed('rss-openai-news', 'OpenAI News', 'https://openai.com/news/rss.xml', {
    class: 'primary',
    signal: 'announced',
    provider: 'openai',
    lab: 'OpenAI',
    intervalMs: 10 * minute,
  }),
  feed('rss-deepmind', 'Google DeepMind blog', 'https://deepmind.google/blog/rss.xml', {
    class: 'primary',
    signal: 'announced',
    provider: 'google',
    lab: 'Google DeepMind',
  }),
  feed('rss-google-ai', 'Google AI blog', 'https://blog.google/innovation-and-ai/technology/ai/rss/', {
    class: 'primary',
    signal: 'announced',
    provider: 'google',
    lab: 'Google DeepMind',
  }),
  docsPage(
    'anthropic-models',
    'Claude models overview',
    'https://platform.claude.com/docs/en/models/overview.md',
    'Anthropic',
  ),
  docsPage(
    'gemini-models',
    'Gemini API models',
    'https://aistudio.google.com/docs/models',
    'Google DeepMind',
  ),
  docsPage(
    'bedrock',
    'Amazon Bedrock model availability',
    'https://docs.aws.amazon.com/bedrock/latest/userguide/models-endpoint-availability.md',
    'Amazon',
    'Page choice from ModelWatcher (MIT)',
  ),
  // Model lists and arenas.
  {
    id: 'models-openrouter',
    kind: 'openrouter-models',
    class: 'primary',
    name: 'OpenRouter model list',
    provider: 'openrouter',
    technique: 'public-api',
    signal: 'listed',
    config: {},
    intervalMs: 5 * minute,
  },
  providerList('openai', 'RADAR_OPENAI_API_KEY', 'OpenAI'),
  providerList('anthropic', 'RADAR_ANTHROPIC_API_KEY', 'Anthropic'),
  providerList('google', 'RADAR_GEMINI_API_KEY', 'Google DeepMind'),
  providerList('xai', 'RADAR_XAI_API_KEY', 'xAI'),
  providerList('mistral', 'RADAR_MISTRAL_API_KEY', 'Mistral AI'),
  providerList('deepseek', 'RADAR_DEEPSEEK_API_KEY', 'DeepSeek'),
  ...(
    [
      ['deepseek-ai', 'DeepSeek'],
      ['Qwen', 'Alibaba Qwen'],
      ['meta-llama', 'Meta AI'],
      ['google', 'Google DeepMind'],
      ['mistralai', 'Mistral AI'],
      ['moonshotai', 'Moonshot AI'],
      ['zai-org', 'Zhipu AI'],
      ['MiniMaxAI', 'MiniMax'],
      ['nvidia', 'NVIDIA'],
      ['openai', 'OpenAI'],
      ['microsoft', 'Microsoft'],
    ] as const
  ).map(([org, lab]): IntelSourceDef => ({
    id: `hf-${org.toLowerCase()}`,
    kind: 'huggingface-models',
    class: 'primary',
    name: `Hugging Face: ${org}`,
    provider: 'huggingface',
    technique: 'public-api',
    signal: 'listed',
    config: { org },
    intervalMs: 30 * minute,
    lab,
  })),
  {
    id: 'arena-designarena',
    kind: 'designarena',
    class: 'primary',
    name: 'Design Arena registry',
    provider: 'designarena',
    technique: 'public-api',
    signal: 'arena',
    config: {},
    intervalMs: 15 * minute,
    credit: 'Method from ModelWatcher (MIT)',
  },
  // Public repositories that add model identifiers early (open-source licences).
  repo('litellm', 'BerriAI/litellm', 'model_prices_and_context_window.json'),
  repo('vercel-ai', 'vercel/ai', 'packages'),
  repo('openai-openapi', 'openai/openai-openapi', undefined, 'OpenAI'),
  repo('transformers', 'huggingface/transformers', 'src/transformers/models'),
  // App versions and release notes (no downloads).
  ios('chatgpt', '6448311069', 'ChatGPT', 'OpenAI'),
  ios('claude', '6473753684', 'Claude', 'Anthropic'),
  ios('grok', '6670324846', 'Grok', 'xAI'),
  ios('gemini', '6477489729', 'Gemini', 'Google DeepMind'),
  ios('deepseek', '6737527615', 'DeepSeek', 'DeepSeek'),
  android('chatgpt', 'openai/chatgpt', 'ChatGPT', 'OpenAI'),
  android('gemini', 'google-inc/google-gemini', 'Gemini', 'Google DeepMind'),
  android('grok', 'xai/grok', 'Grok', 'xAI'),
  // Trademarks.
  trademark('openai', 'OpenAI OpCo, LLC', 'OpenAI'),
  trademark('anthropic', 'Anthropic, PBC', 'Anthropic'),
  trademark('xai', 'X.AI, LLC', 'xAI'),
];
