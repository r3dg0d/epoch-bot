/**
 * Live, read-only health check of the default intelligence sources (official public APIs/feeds).
 * Stores nothing. Usage: node dist/scripts/check-sources.js
 */
import { loadConfig } from '../src/configuration/load.js';
import { classify } from '../src/research/classify.js';
import { adapterFor } from '../src/research/sources/index.js';
import { DEFAULT_SOURCES, DEFAULT_TOPICS } from '../src/research/topics.js';
import { safeFetch } from '../src/security/net.js';

const cfg = loadConfig();
const rules = DEFAULT_TOPICS.map((t) => ({
  slug: t.slug,
  keywords: t.keywords,
  exclusions: t.exclusions ?? [],
}));
let failures = 0;
for (const s of DEFAULT_SOURCES) {
  const adapter = adapterFor(s.kind)!;
  const started = Date.now();
  try {
    const res = await adapter.fetch(
      {
        id: 0,
        guild_id: 'check',
        name: s.name,
        kind: s.kind,
        url: s.url ?? null,
        query: s.query ?? null,
        config: JSON.stringify(s.config ?? {}),
        tier: s.tier,
        credibility: s.credibility,
        interval_minutes: 30,
        etag: null,
        last_modified: null,
        last_success_at: null,
      },
      {
        http: (url, opts) => safeFetch(url, { userAgent: cfg.http.userAgent, timeoutMs: 30_000, ...opts }),
        config: s.config ?? {},
        apiKeys: cfg.intelligence.apiKeys,
        contactEmail: cfg.intelligence.contactEmail,
        maxItems: 10,
        now: Date.now(),
        since: Date.now() - 7 * 864e5,
      },
    );
    const relevant = res.items.filter((i) => classify(i.title, i.abstract, rules).length).length;
    const sample = res.items[0];
    console.log(
      `✓ ${s.name.padEnd(42)} ${String(res.items.length).padStart(3)} items, ${String(relevant).padStart(3)} on-topic  ${Date.now() - started}ms${sample ? `\n    e.g. ${sample.title.slice(0, 90)} [${sample.sourceType}]` : ''}`,
    );
  } catch (err) {
    failures++;
    console.log(`✗ ${s.name.padEnd(42)} ${(err as Error).message}`);
  }
}
process.exit(failures ? 1 : 0);
