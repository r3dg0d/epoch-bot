# Architecture

```
src/
├── index.ts                 bootstrap: config → DB/migrations → services → Discord client → scheduler/workers
├── context.ts               AppContext passed to every handler
├── configuration/           Zod schema, env+YAML loader, per-guild settings (SQLite)
├── database/                node:sqlite wrapper, migration runner, transactions, online backup
├── provisioning/            desired state → diff planner → resumable executor → gateway abstraction
├── templates/               server architecture (categories/channels/roles), copy, message builders
├── verification/            challenge generation, verification state machine, Discord flow
├── moderation/              cases & escalation, anti-spam heuristics, lockdown snapshot/restore, review queue
├── intelligence/            SI gateway (routing, fallbacks, budgets, cache), providers, assistant, prompts
├── research/                EIN: source adapters, dedup, classification, evidence, scoring, pipeline, briefings
├── emojis/                  custom emoji collection: vector catalog, renderer, validator, presets, registry, uploader, /emoji
├── engagement/              suggestions, stats, discussion topics, member-data deletion
├── security/                authorisation, action tokens, rate limiting, SSRF-safe HTTP, link heuristics
├── services/                logger, retry/mutex, scheduler, retention, backup, embeds, invite URL
├── discord/                 discord.js adapters: provisioning gateway, EIN publisher, role/permission ops
├── commands/                slash command definitions + handlers
├── components/              custom-ID scheme + button/select/modal router
└── events/                  gateway events: interactions, joins, messages, channel creation
migrations/                  SQL migrations (applied once, in order, inside transactions)
presets/                     minimal / standard / full provisioning presets (YAML)
assets/emojis/               generated emoji sources (SVG), assets (PNG/GIF), manifest.json, contact sheets
nix/                         package and NixOS module
```

## Provisioning engine

1. **Desired state** (`provisioning/desired.ts`) — the preset (YAML) plus enabled extras resolves to categories, channels (kind adjusted to the guild's features), roles, five provisioned messages and four AutoMod rules.
2. **Snapshot** (`GuildGateway.snapshot`) — roles, channels with overwrites, AutoMod rules, EPOCH's own role position and permissions.
3. **Plan** (`provisioning/planner.ts`) — a pure diff between desired state, the snapshot and the `managed_resources` registry (stable template key → Discord ID):
   - managed and present → `update` only when name/topic/slowmode/parent/permissions/role properties differ;
   - managed but deleted → `recreate`;
   - unmanaged object with the same name → `adopt` (no duplicates, and recovers from a crash between a Discord create and the DB write);
   - otherwise → `create`;
   - managed objects no longer in the template → reported as *orphaned*, never deleted.
4. **Execute** (`provisioning/executor.ts`) — steps run in dependency order (roles → hierarchy → categories → channels → messages → AutoMod → identity). Each completed step is written to `provisioning_runs` immediately. Transient errors (5xx, network) are retried with jittered exponential backoff; discord.js queues 429s. A hard failure stops the run with a precise error; `/setup repair` re-plans from live state and finishes the job.
5. **Converge check** — after applying, the service re-plans; a non-empty plan is reported as remaining drift.

Permission overwrites are computed by a pure function from an *access profile* (`gate`, `verified-readonly`, `community`, `feed`, `voice`, `staff`, `staff-log`) and sorted deterministically, which is what makes drift detection exact.

## Custom emoji pipeline

```
catalog/*.ts (vector DSL, keyline layers) ─▶ SVG ─▶ resvg ─▶ RGBA ─┬─▶ PNG encoder (adaptive filters, zlib 9)
                                                                    └─▶ gifenc (global palette, obsidian matte, 1-bit alpha)
        ─▶ validator (Discord limits, transparency, padding, coverage, flashing, translation-tolerant near-duplicates)
        ─▶ assets/emojis (source/, generated/, manifest.json with SHA-256 + install rank, previews/)
```

Installation reuses the provisioning pattern: `planEmojis` diffs the manifest, the `emoji_registry` table and the live emoji list (through an `EmojiGateway`: the guild, the bot application, or a fake in tests). It produces `create`, `recreate`, `replace`, `rename`, `adopt` and `remove` steps, plus skips for conflicts, managed emojis and capacity. `executeEmojiPlan` writes a `pending` marker before every upload, records the Discord ID and asset hash afterwards, and handles failures as follows:
- An ambiguous failure, where the response was lost, is resolved by looking for the EPOCH-created emoji before retrying.
- "Maximum emojis" errors (30008/30018) stop that kind of upload.
- Permission errors stop the run.

`EmojiResolver` (hydrated at start-up, updated on install and on `emojiDelete` events) turns names into markup for bot messages, with plain fallbacks.

## EPOCH Intelligence Network

```
 sources ──poll──▶ adapters ──RawItem[]──▶ ingest (extract, DOI/arXiv/URL keys, near-dup, retraction notices)
                                              │ ein_items + ein_jobs(classify)
   ┌──────────────────────────────────────────┘
   ▼
 classify ─▶ verify ─▶ analyze ─▶ score ─▶ route ─▶ publish ─▶ archive
 (topics)   (evidence, (SI JSON or  (0–100,   (topic→   (reserve slot,   (status
             abstain)   deterministic) caps,     channels, send embed,     published,
                                     review)   x-refs)   record msg id)   FTS index)
```

- **Durability:** `ein_jobs` has one row per (item, stage). Workers claim rows atomically (`queued → running`), mark them `done` and enqueue the next stage. Failures go back to `queued` with exponential delay; after 5 attempts they are `dead` and visible in `/intelligence status`. On startup, `running` rows are returned to the queue.
- **Exactly-once publishing:** a `UNIQUE (guild, item, channel, kind)` row is inserted *before* sending. If a previous attempt reserved the slot but recorded no message ID (crash mid-send), the publisher first searches the channel for the item's `EIN-<id>` footer.
- **Scheduler:** cron schedules live in the `schedules` table with `next_run_at`; the next run is advanced *before* a job runs so crashes cannot cause loops; runs missed by less than 6 h are caught up once, older ones are skipped and recorded.
- **Budgets:** `si_usage` is the ledger for every model call; the gateway refuses paid calls whose worst-case cost (≤1 token per input character + full `max_tokens`) would cross the daily or monthly limit.

## EPOCH Radar

`src/radar/` uses the shared migration runner, EPOCH scheduler, moderator queue and Discord configuration. Source polling maintains validators and version checkpoints. Leased artifact jobs stream bytes into a private, content-addressed cache and run a bounded static parser in a worker. Transactional comparison records occurrence evidence and immutable event revisions. The publication policy reserves delivery against a guild's exact revision; the Discord worker enforces pause and limits, adopts messages after ambiguous responses, and updates the original announcement with visible corrections. EIN reports consume only published Radar revisions.

See the [Radar guide](radar.md) for source provenance, policy gates, and backup scope.

## Testing

All automated tests are **mocked** — none touch a real Discord server, a real model, or the network:

| Mock | Used for |
|---|---|
| `tests/helpers/fakeGuild.ts` — in-memory guild implementing `GuildGateway`, with failure injection (before/after side effect) | provisioning idempotency, resume, adoption, drift, orphans, permission blockers, role hierarchy, forum fallback |
| `FakeRoles`, `FakePerms` | verification role changes, lockdown snapshot/restore |
| `StubProvider`, a local fake OpenAI-compatible HTTP server | SI gateway fallbacks/budgets/cache, provider error handling, prompt-injection envelopes |
| Source fixtures (`tests/fixtures/*`) and a fake publisher | adapters, the whole EIN pipeline, corrections, briefings |
| Local `127.0.0.1` HTTP server | SSRF blocking at connect time, response caps |
| `tests/helpers/fakeEmojis.ts`: in-memory emoji list with capacity, permission and lost-response failure injection | emoji planning, idempotency, conflicts, capacity, recovery, repair, sync, removal |

Verified outside the unit suite during development:

- the production build and the Nix package start, validate configuration and exit with code 78 when credentials are missing;
- under the exact systemd hardening of the NixOS module, the service opens SQLite, applies migrations and completes a TLS connection to Discord (rejected dummy token);
- the Docker image builds and runs with a read-only root filesystem and no capabilities;
- every default research source was fetched from the real public API/feed and parsed (`epoch-check-sources`).

**Requires live testing on a real Discord server** (not yet performed — needs a bot token): actual slash-command registration, `/setup` against Discord's real role/channel/overwrite behaviour (e.g. any normalisation Discord applies to overwrite bits), AutoMod rule creation limits, forum/announcement creation on Community servers, member role changes, timeouts/kicks/bans, polls and scheduled events, and EIN posting with real embeds and buttons.
