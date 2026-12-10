export type SourceKind = 'npm' | 'pypi' | 'github' | 'huggingface';

export interface RadarSource {
  id: string;
  kind: SourceKind;
  lab: string;
  name: string;
  upstream: string;
  ownership: string;
  priority: number;
  defaultEnabled: boolean;
  branch?: string;
  lineage?: string;
  independentTechnicalOrigin?: boolean;
  sourceMaps?: boolean;
  document?: { file: string; format: 'json' | 'text' };
  /**
   * Set for distributions that are not openly licensed: scanning them is "proprietary-static" analysis
   * and runs only if the permissions registry allows it for this provider.
   */
  proprietary?: { provider: string };
}

function source(
  kind: SourceKind,
  id: string,
  lab: string,
  name: string,
  upstream: string,
  options: {
    defaultEnabled?: boolean;
    ownership?: string;
    branch?: string;
    lineage?: string;
    independentTechnicalOrigin?: boolean;
    sourceMaps?: boolean;
    document?: RadarSource['document'];
    proprietary?: RadarSource['proprietary'];
  } = {},
): RadarSource {
  return {
    id,
    kind,
    lab,
    name,
    upstream: upstream.toLowerCase(),
    ownership: options.ownership ?? `https://github.com/${upstream}`,
    defaultEnabled: options.defaultEnabled ?? kind !== 'github',
    priority: kind === 'npm' ? 30 : kind === 'pypi' ? 20 : 10,
    branch: options.branch,
    lineage: options.lineage,
    independentTechnicalOrigin: options.independentTechnicalOrigin,
    sourceMaps: options.sourceMaps,
    document: options.document,
    ...(options.proprietary ? { proprietary: options.proprietary } : {}),
  };
}

/** Checked-in approval pins each distribution to its upstream. Dispatch never accepts a URL from Discord. */
export const RADAR_SOURCES: readonly RadarSource[] = [
  // "SEE LICENSE IN README.md": proprietary, so gated by the permissions registry (restricted today).
  source('npm', 'claude-code', 'Anthropic', '@anthropic-ai/claude-code', 'anthropics/claude-code', {
    lineage: 'anthropic-claude-code',
    independentTechnicalOrigin: true,
    proprietary: { provider: 'anthropic' },
  }),
  source('npm', 'anthropic-npm', 'Anthropic', '@anthropic-ai/sdk', 'anthropics/anthropic-sdk-typescript', {
    lineage: 'anthropic-sdk',
    independentTechnicalOrigin: true,
  }),
  source('npm', 'codex', 'OpenAI', '@openai/codex', 'openai/codex', {
    lineage: 'openai-codex',
    independentTechnicalOrigin: true,
  }),
  source('npm', 'openai-npm', 'OpenAI', 'openai', 'openai/openai-node', {
    lineage: 'openai-generated-sdk',
    independentTechnicalOrigin: true,
  }),
  source('npm', 'genai-npm', 'Google DeepMind', '@google/genai', 'googleapis/js-genai', {
    lineage: 'google-genai-sdk',
    independentTechnicalOrigin: true,
  }),
  source('npm', 'gemini-cli', 'Google DeepMind', '@google/gemini-cli', 'google-gemini/gemini-cli', {
    defaultEnabled: false,
    lineage: 'google-gemini-cli',
    independentTechnicalOrigin: true,
  }),
  source('npm', 'mistral-npm', 'Mistral AI', '@mistralai/mistralai', 'mistralai/client-ts'),
  source('npm', 'bedrock', 'Amazon', '@aws-sdk/client-bedrock', 'aws/aws-sdk-js-v3', {
    defaultEnabled: false,
    ownership: 'https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/bedrock/',
  }),
  source('huggingface', 'phi', 'Microsoft AI', 'microsoft/phi-4', 'microsoft/phi-4', {
    ownership: 'https://huggingface.co/microsoft/phi-4',
  }),
  source(
    'huggingface',
    'nemotron',
    'NVIDIA',
    'nvidia/Nemotron-Mini-4B-Instruct',
    'nvidia/Nemotron-Mini-4B-Instruct',
    { ownership: 'https://huggingface.co/nvidia/Nemotron-Mini-4B-Instruct' },
  ),
  source('npm', 'huggingface-npm', 'Hugging Face', '@huggingface/inference', 'huggingface/huggingface.js'),
  source('pypi', 'openai-pypi', 'OpenAI', 'openai', 'openai/openai-python', {
    lineage: 'openai-generated-sdk',
    independentTechnicalOrigin: true,
  }),
  source('pypi', 'anthropic-pypi', 'Anthropic', 'anthropic', 'anthropics/anthropic-sdk-python', {
    lineage: 'anthropic-sdk',
    independentTechnicalOrigin: true,
  }),
  source('pypi', 'genai-pypi', 'Google DeepMind', 'google-genai', 'googleapis/python-genai', {
    lineage: 'google-genai-sdk',
    independentTechnicalOrigin: true,
  }),
  source('pypi', 'mistral-pypi', 'Mistral AI', 'mistralai', 'mistralai/client-python'),
  source('pypi', 'huggingface-pypi', 'Hugging Face', 'huggingface-hub', 'huggingface/huggingface_hub'),
  source('pypi', 'transformers', 'Hugging Face', 'transformers', 'huggingface/transformers'),
  source('pypi', 'xai', 'xAI', 'xai-sdk', 'xai-org/xai-sdk-python'),
  source('pypi', 'cohere', 'Cohere', 'cohere', 'cohere-ai/cohere-python'),
  source('pypi', 'perplexity', 'Perplexity', 'perplexityai', 'perplexityai/perplexity-py'),
  source('github', 'openai-openapi', 'OpenAI', 'openai/openai-openapi', 'openai/openai-openapi', {
    branch: 'main',
    lineage: 'openai-generated-sdk',
    document: { file: 'openapi.json', format: 'json' },
  }),
  source('github', 'openai-github', 'OpenAI', 'openai/openai-node', 'openai/openai-node', { branch: 'main' }),
  source('github', 'llama', 'Meta AI', 'meta-llama/llama-models', 'meta-llama/llama-models', {
    branch: 'main',
  }),
  source('github', 'deepseek', 'DeepSeek', 'deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-V3', {
    branch: 'main',
  }),
  source('github', 'qwen', 'Alibaba Qwen', 'QwenLM/Qwen3', 'QwenLM/Qwen3', { branch: 'main' }),
  source('github', 'kimi', 'Moonshot AI', 'MoonshotAI/Kimi-K2', 'MoonshotAI/Kimi-K2', { branch: 'main' }),
  source('github', 'glm', 'Zhipu AI', 'zai-org/GLM-4.5', 'zai-org/GLM-4.5', { branch: 'main' }),
  source('github', 'ai21', 'AI21 Labs', 'AI21Labs/ai21-python', 'AI21Labs/ai21-python', { branch: 'main' }),
  source('github', 'seed', 'ByteDance', 'ByteDance-Seed/seed-oss', 'ByteDance-Seed/seed-oss', {
    branch: 'master',
  }),
  source('github', 'minimax', 'MiniMax', 'MiniMax-AI/MiniMax-M2', 'MiniMax-AI/MiniMax-M2', {
    branch: 'main',
  }),
];

export function metadataUrl(source: RadarSource): string {
  switch (source.kind) {
    case 'npm':
      return `https://registry.npmjs.org/${encodeURIComponent(source.name)}`;
    case 'pypi':
      return `https://pypi.org/pypi/${source.name}/json`;
    case 'github':
      return `https://api.github.com/repos/${source.name}/commits?sha=${source.branch ?? 'main'}&per_page=20${source.document ? `&path=${encodeURIComponent(source.document.file)}` : ''}`;
    case 'huggingface':
      return `https://huggingface.co/api/models/${source.name}`;
  }
}

export function permitMetadata(source: RadarSource, url: URL): boolean {
  return url.href === metadataUrl(source);
}

export function permitArtifact(source: RadarSource, url: URL): boolean {
  if (url.search || url.hash) return false;
  const p = url.pathname.toLowerCase();
  switch (source.kind) {
    case 'npm': {
      const leaf = source.name.split('/').at(-1)!;
      const prefix = `/${source.name}/-/${leaf}-`;
      return (
        url.hostname === 'registry.npmjs.org' &&
        p.startsWith(prefix) &&
        !p.slice(prefix.length).includes('/') &&
        p.endsWith('.tgz')
      );
    }
    case 'pypi':
      return (
        url.hostname === 'files.pythonhosted.org' &&
        /^\/packages\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]+\/[a-z0-9._+%-]+\.(whl|tar\.gz)$/.test(p)
      );
    case 'github':
      if (source.document) {
        const prefix = `/${source.name.toLowerCase()}/`;
        const suffix = `/${source.document.file.toLowerCase()}`;
        return (
          url.hostname === 'raw.githubusercontent.com' &&
          p.startsWith(prefix) &&
          p.endsWith(suffix) &&
          /^[a-f0-9]{40}$/.test(p.slice(prefix.length, -suffix.length))
        );
      }
      return (
        url.hostname === 'codeload.github.com' &&
        p.startsWith(`/${source.name.toLowerCase()}/tar.gz/`) &&
        /^[a-f0-9]{40}$/.test(p.split('/').at(-1) ?? '') &&
        p.split('/').length === 5
      );
    case 'huggingface':
      return (
        url.hostname === 'huggingface.co' &&
        p.startsWith(`/api/models/${source.name.toLowerCase()}/revision/`) &&
        /^[a-f0-9]{40}$/.test(p.split('/').at(-1) ?? '') &&
        p.split('/').length === 7
      );
  }
}
