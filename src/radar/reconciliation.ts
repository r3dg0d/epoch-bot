import { knownModelIdentifier } from './analysis.js';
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
      body: z.string().max(50_000).nullish(),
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
      createdAt: z.string().optional(),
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
  verified?: boolean;
  newReference?: boolean;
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
    const notes = item.body?.toLowerCase() ?? '';
    const confirmsRelease =
      !item.prerelease &&
      notes.includes(item.tag_name.toLowerCase()) &&
      /\b(?:weights are (?:now )?available|released the model|we (?:hereby )?release|now available to download)\b/i.test(
        notes,
      ) &&
      !/\b(?:not yet|coming soon|will be released|will be available)\b/i.test(notes);
    result.push({
      lab: source.lab,
      identifier: item.tag_name.toLowerCase(),
      url: `https://github.com/${source.name}/releases/tag/${encodeURIComponent(item.tag_name)}`,
      date,
      verified: true,
      status: confirmsRelease ? 'released' : 'officially-announced',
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
  const now = Date.now();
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
      const officials = officialGitHubReleases(source, releaseData);
      repo.db.tx(() => {
        const fresh = repo.officialCheckpoint(
          source.id,
          officials.map((entry) => entry.identifier),
          now,
        );
        for (const official of officials)
          repo.reconcile({
            ...official,
            newReference:
              fresh.has(official.identifier) &&
              official.date >= now - 3 * 86_400_000 &&
              knownModelIdentifier(official.lab, official.identifier),
          });
      });
    } catch {
      failed(source.id);
    }
  }
  for (const [org, lab] of organizations) {
    if (signal.aborted) return;
    if (!sources.some((source) => source.kind === 'huggingface' && source.lab === lab)) continue;
    try {
      const endpoint = `https://huggingface.co/api/models?author=${org}&sort=lastModified&direction=-1&limit=25&expand[]=private&expand[]=gated&expand[]=createdAt`;
      const data = (await publicJson(new URL(endpoint).href, signal)).value;
      const items = publicModels.parse(data);
      repo.db.tx(() => {
        const fresh = repo.officialCheckpoint(
          `hf/${org}`,
          items.map((entry) => entry.id),
          now,
        );
        for (const item of items) {
          const [author, name] = item.id.split('/');
          if (author?.toLowerCase() !== org || !name || item.gated) continue;
          repo.reconcile({
            lab,
            identifier: name.toLowerCase(),
            url: `https://huggingface.co/${item.id}`,
            date: Date.now(),
            status: 'officially-announced',
            verified: true,
            newReference:
              fresh.has(item.id) &&
              Date.parse(item.createdAt ?? '') >= now - 3 * 86_400_000 &&
              knownModelIdentifier(lab, name),
          });
        }
      });
    } catch {
      failed(org);
    }
  }
}
