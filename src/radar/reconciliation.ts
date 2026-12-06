import { z } from 'zod';
import { fetchPublicStream } from '../security/net.js';
import type { RadarSource } from './registry.js';
import type { RadarRepository } from './repository.js';

const modelRepository = new Set(['llama', 'deepseek', 'qwen', 'kimi', 'glm', 'minimax', 'seed']);
const releases = z
  .array(
    z.object({
      tag_name: z.string().max(120),
      published_at: z.string().nullable(),
      draft: z.boolean(),
      prerelease: z.boolean(),
    }),
  )
  .max(20);
const tags = z
  .array(
    z.object({
      name: z.string().max(120),
      commit: z.object({
        sha: z.string().regex(/^[a-f0-9]{40}$/),
      }),
    }),
  )
  .max(20);
const publicModels = z
  .array(
    z.object({
      id: z
        .string()
        .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
        .max(160),
      private: z.literal(false),
      gated: z.union([z.literal(false), z.enum(['auto', 'manual'])]).default(false),
    }),
  )
  .max(25);
const organizations = [
  ['microsoft', 'Microsoft AI'],
  ['nvidia', 'NVIDIA'],
] as const;

export interface OfficialReference {
  lab: string;
  identifier: string;
  url: string;
  date: number;
  status: 'released' | 'officially-announced';
}

async function publicJson(endpoint: string, signal: AbortSignal) {
  return fetchPublicStream(
    endpoint,
    {
      permit: (u) => u.href === endpoint,
      timeoutMs: 15_000,
      maxBytes: 2_000_000,
      signal,
      headers: { accept: 'application/json' },
    },
    async (body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body) chunks.push(chunk);
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) as unknown;
    },
  );
}

export function officialGitHubReleases(source: RadarSource, raw: unknown, now = Date.now()) {
  if (!modelRepository.has(source.id)) return [];
  const result: OfficialReference[] = [];
  for (const item of releases.parse(raw)) {
    const date = Date.parse(item.published_at ?? '');
    if (
      item.draft ||
      !Number.isFinite(date) ||
      date > now ||
      !/^[A-Za-z][A-Za-z0-9_.-]{1,100}$/.test(item.tag_name)
    )
      continue;
    // Require a model-named publisher release, followed by an exact event ID match in SQLite.
    result.push({
      lab: source.lab,
      identifier: item.tag_name.toLowerCase(),
      url: `https://github.com/${source.name}/releases/tag/${encodeURIComponent(item.tag_name)}`,
      date,
      status: item.prerelease ? 'officially-announced' : 'released',
    });
  }
  return result;
}

export async function reconcile(
  repo: RadarRepository,
  sources: readonly RadarSource[],
  signal: AbortSignal,
  failed: (source: string) => void,
) {
  for (const source of sources) {
    if (signal.aborted) return;
    if (source.kind !== 'github') continue;
    const base = `https://api.github.com/repos/${source.name}`;
    try {
      const releaseData = (await publicJson(`${base}/releases?per_page=20`, signal)).value;
      const tagData = (await publicJson(`${base}/tags?per_page=20`, signal)).value;
      const releaseNames = releases
        .parse(releaseData)
        .flatMap((r) => (!r.draft && /^[a-z0-9_.-]{1,100}$/i.test(r.tag_name) ? [r.tag_name] : []));
      const knownTags = tags.parse(tagData).filter((r) => /^[a-z0-9_.-]{1,100}$/i.test(r.name));
      repo.mergeSourceMetadata(source.id, { releases: releaseNames, tags: knownTags });
      for (const official of officialGitHubReleases(source, releaseData)) repo.reconcile(official);
    } catch {
      failed(source.id);
    }
  }
  for (const [org, lab] of organizations) {
    if (signal.aborted) return;
    if (!sources.some((source) => source.kind === 'huggingface' && source.lab === lab)) continue;
    try {
      const endpoint = `https://huggingface.co/api/models?author=${org}&sort=lastModified&direction=-1&limit=25&expand[]=private&expand[]=gated`;
      const data = (await publicJson(new URL(endpoint).href, signal)).value;
      for (const item of publicModels.parse(data)) {
        const [author, name] = item.id.split('/');
        if (author?.toLowerCase() !== org || !name || item.gated) continue;
        repo.reconcile({
          lab,
          identifier: name.toLowerCase(),
          url: `https://huggingface.co/${item.id}`,
          date: Date.now(),
          status: 'officially-announced',
        });
      }
    } catch {
      failed(org);
    }
  }
}
