import { NATIVE_PLATFORM, platformOf } from './native.js';
import { compare, prerelease, valid } from 'semver';
import { z } from 'zod';
import { fetchPublicStream } from '../security/net.js';
import { metadataUrl, permitArtifact, permitMetadata, type RadarSource } from './registry.js';

export type ArtifactFormat = 'tgz' | 'zip' | 'json' | 'text';
export interface RadarVersion {
  version: string;
  lane: string;
  url: string;
  integrity: string | null;
  format: ArtifactFormat;
  publishedAt: number | null;
}
export interface Discovery {
  versions: RadarVersion[];
  metadata: Record<string, unknown>;
}
export interface Conditional {
  etag?: string | null;
  lastModified?: string | null;
}

const object = z.record(z.string(), z.unknown());
const name = z.string().min(1).max(150);
const key = /^[0-9A-Za-z][0-9A-Za-z._+!-]{0,99}$/;
const hash = z.string().regex(/^[a-f0-9]{40}$/);
const npm = z.object({
  name,
  'dist-tags': z.record(z.string(), name).default({}),
  time: z.record(z.string(), z.string()).default({}),
  versions: object,
});
const npmVersion = z.object({
  dist: z.object({ tarball: z.url(), integrity: z.string().max(1000).optional() }),
  deprecated: z.string().optional(),
  repository: z.union([z.string(), z.object({ url: z.string() })]).optional(),
  homepage: z.string().optional(),
});
const pypi = z.object({
  info: z.object({ name, version: name, project_urls: z.record(z.string(), z.string()).nullish() }),
  releases: object,
});
const pythonFile = z.object({
  filename: name,
  url: z.url(),
  digests: z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  yanked: z.boolean().default(false),
  upload_time_iso_8601: z.string().optional(),
});
const commits = z
  .array(
    z.object({
      sha: hash,
      commit: z.object({ committer: z.object({ date: z.string() }).nullable() }),
    }),
  )
  .max(20);
const model = z.object({
  id: name,
  sha: hash,
  lastModified: z.string().optional(),
  private: z.literal(false),
});

const time = (input?: string) => {
  const ts = Date.parse(input ?? '');
  return Number.isFinite(ts) ? ts : null;
};

const allowed = (s: RadarSource, raw: string) => {
  const u = new URL(raw);
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && permitArtifact(s, u);
};

function refersToUpstream(value: string | undefined, source: RadarSource): boolean {
  return (
    !!value &&
    value
      .toLowerCase()
      .replace(/^git\+/, '')
      .replace(/#.*$/, '')
      .replace(/\.git\/?$/, '')
      .replace(/\/$/, '') === `https://github.com/${source.upstream}`
  );
}

export function discover(source: RadarSource, payload: unknown): Discovery {
  switch (source.kind) {
    case 'npm': {
      const data = npm.parse(payload);
      if (data.name !== source.name) throw new Error('npm package identity mismatch');
      const latest = data['dist-tags'].latest;
      const current = npmVersion.safeParse(latest ? data.versions[latest] : undefined);
      if (
        !current.success ||
        ![
          current.data.homepage,
          typeof current.data.repository === 'string'
            ? current.data.repository
            : current.data.repository?.url,
        ].some((url) => refersToUpstream(url, source))
      )
        throw new Error('npm upstream metadata mismatch');
      const versions: RadarVersion[] = [];
      const deprecated: string[] = [];
      for (const version of Object.keys(data.versions)
        .filter((v) => key.test(v) && valid(v))
        .sort(compare)) {
        const release = npmVersion.safeParse(data.versions[version]);
        if (!release.success) continue;
        if (release.data.deprecated) deprecated.push(version);
        const { tarball, integrity } = release.data.dist;
        if (!integrity || !allowed(source, tarball)) continue;
        // Platform builds (native binaries): every platform carries the same strings, so one is scanned,
        // in its own lane so its diffs are never taken against the small JavaScript wrapper package.
        const platform = platformOf(version);
        if (platform && platform !== NATIVE_PLATFORM) continue;
        const tag = prerelease(platform ? version.slice(0, -platform.length - 1) : version)?.[0];
        const base =
          tag === undefined ? 'stable' : `pre-${typeof tag === 'string' ? tag.toLowerCase() : 'number'}`;
        const lane = platform ? `${base}/${platform}` : base;
        versions.push({
          version,
          lane,
          url: tarball,
          integrity,
          format: 'tgz',
          publishedAt: time(data.time[version]),
        });
      }
      const tags = Object.fromEntries(
        Object.entries(data['dist-tags'])
          .filter(([tag, version]) => key.test(tag) && !!valid(version))
          .slice(0, 50),
      );
      return { versions, metadata: { tags, deprecated: deprecated.slice(-100) } };
    }
    case 'pypi': {
      const data = pypi.parse(payload);
      if (
        data.info.name.toLowerCase().replace(/[-_.]+/g, '-') !== source.name ||
        !Object.values(data.info.project_urls ?? {}).some((url) => refersToUpstream(url, source))
      )
        throw new Error('PyPI project or upstream metadata mismatch');
      const versions: RadarVersion[] = [];
      let yanked = 0;
      for (const [version, files] of Object.entries(data.releases)) {
        if (!key.test(version) || !Array.isArray(files) || files.length > 250) continue;
        const releases = files.flatMap((item: unknown) => {
          const result = pythonFile.safeParse(item);
          if (result.success && result.data.yanked) yanked++;
          return result.success && !result.data.yanked && allowed(source, result.data.url)
            ? [result.data]
            : [];
        });
        const file =
          releases.find((f) => f.filename.endsWith('-none-any.whl')) ??
          releases.find((f) => f.filename.endsWith('.tar.gz')) ??
          releases.find((f) => f.filename.endsWith('.whl'));
        if (!file) continue;
        versions.push({
          version,
          lane: /(?:a|b|rc|dev)[.-]?\d/i.test(version) ? 'prerelease' : 'stable',
          url: file.url,
          integrity: `sha256:${file.digests.sha256}`,
          format: file.filename.endsWith('.whl') ? 'zip' : 'tgz',
          publishedAt: time(file.upload_time_iso_8601),
        });
      }
      versions.sort(
        (a, b) =>
          (a.publishedAt ?? 0) - (b.publishedAt ?? 0) ||
          a.version.localeCompare(b.version, 'en', { numeric: true }),
      );
      return {
        versions,
        metadata: { latest: key.test(data.info.version) ? data.info.version : null, yanked },
      };
    }
    case 'github': {
      const versions = commits
        .parse(payload)
        .reverse()
        .map((commit): RadarVersion => ({
          version: commit.sha,
          lane: source.branch ?? 'main',
          format: source.document?.format ?? 'tgz',
          integrity: null,
          url: source.document
            ? `https://raw.githubusercontent.com/${source.name}/${commit.sha}/${source.document.file}`
            : `https://codeload.github.com/${source.name}/tar.gz/${commit.sha}`,
          publishedAt: time(commit.commit.committer?.date),
        }));
      return { versions, metadata: { branch: source.branch ?? 'main' } };
    }
    case 'huggingface': {
      const current = model.parse(payload);
      if (current.id !== source.name) throw new Error('Hugging Face repository identity mismatch');
      return {
        versions: [
          {
            version: current.sha,
            lane: 'model-card',
            format: 'json',
            integrity: null,
            url: `https://huggingface.co/api/models/${source.name}/revision/${current.sha}`,
            publishedAt: time(current.lastModified),
          },
        ],
        metadata: {},
      };
    }
  }
}

export async function fetchMetadata(source: RadarSource, validators: Conditional = {}, signal?: AbortSignal) {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (validators.etag) headers['if-none-match'] = validators.etag;
  if (validators.lastModified) headers['if-modified-since'] = validators.lastModified;
  return fetchPublicStream(
    metadataUrl(source),
    {
      permit: (url) => permitMetadata(source, url),
      headers,
      maxBytes: 40_000_000,
      timeoutMs: 25_000,
      signal,
    },
    async (body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body) chunks.push(chunk);
      return discover(
        source,
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))),
      );
    },
  );
}
