# EPOCH

**Autonomous community infrastructure for The Next Epoch** — a futurist Discord community about synthetic intelligence (SI), AGI/ASI, transhumanism, radical longevity, digital consciousness, space, and the future of civilization.

> *The future is not something we wait for. It is something we build.*

EPOCH provisions an entire Discord server with one command, verifies new members, moderates with a human in the loop, and runs the **EPOCH Intelligence Network (EIN)** — a continuously running research pipeline that finds, verifies, scores and publishes meaningful scientific developments into the right channels, with sources and evidence labels.

- TypeScript (strict) · Node.js 26 LTS · discord.js 14.28 · SQLite (built-in `node:sqlite`, FTS5) · Zod · Pino · Vitest
- No paid services required. The SI features are optional and work with OpenRouter, Anthropic, OpenAI-compatible APIs, Ollama or llama.cpp.
- Packaged as a Nix flake with a hardened NixOS module, plus Docker and plain Node.

---

Watch our original films on [The Next Epoch YouTube channel](https://www.youtube.com/@TheNextEpochHQ).

## Contents

1. [Features](#features)
2. [Interface mockups](#interface-mockups)
3. [Discord Developer Portal setup](#discord-developer-portal-setup)
4. [Permissions and intents](#permissions-and-intents)
5. [Installation](#installation) — [NixOS](#nixos) · [Docker](#docker) · [Other Linux](#other-linux--plain-node)
6. [Running `/setup`](#running-setup)
7. [Verification](#verification)
8. [Moderation](#moderation)
9. [EPOCH Intelligence (SI assistant)](#epoch-intelligence-si-assistant)
10. [EPOCH Intelligence Network (research)](#epoch-intelligence-network-research)
11. [Custom emoji collection](#custom-emoji-collection)
12. [Backup and recovery](#backup-and-recovery)
13. [Security and privacy](#security-and-privacy)
14. [Troubleshooting](#troubleshooting)
15. [Development](#development)
16. [Contributing](#contributing)
17. [EPOCH Radar](#epoch-radar)

Full command reference: **[docs/commands.md](docs/commands.md)** · Architecture: **[docs/architecture.md](docs/architecture.md)** · Security model: **[docs/security.md](docs/security.md)**

---

## Features

| Area | What EPOCH does |
|---|---|
| **One-command provisioning** | `/setup run` inspects the server, shows a plan, and after one confirmation creates categories, text/voice/forum channels, roles and hierarchy, permission overwrites, the verification gate, welcome/rules/guide/role-menu messages, log channels and AutoMod rules. **Idempotent** (re-running creates nothing new), **resumable** (each step is persisted), **duplicate-safe** (existing same-name channels/roles are adopted, not duplicated), **never deletes** anything. Three presets: Minimal, Standard (default), Full; enable more later with `/setup update`. |
| **Verification** | Unverified role on join → rules acknowledgement → randomized challenge (visual button challenge or an accessible text-only alternative) → Verified + Member. Challenges are CSPRNG-generated, HMAC-hashed, single-use, user-bound and expire. Configurable account age, attempts, cooldowns, manual review, raid detection and optional automatic (reversible) lockdown. No passwords, tokens, IDs or biometrics — ever. |
| **Moderation** | Warn / timeout / kick / ban / unban / purge / lock / unlock / slowmode / report / case / history / appeal, numbered persistent cases, hierarchy checks, escalation (only reversible timeouts are automatic; anything heavier goes to the review queue), anti-spam (bursts, duplicates, mention spam, phishing-link heuristics), raid lockdown with exact permission snapshot/restore, one-click false-positive recovery. |
| **EPOCH Intelligence** | Optional SI assistant: `/ask` `/explain` `/summarize` `/debate` `/forecast`. Per-user limits, budgets, channel allowlists, opt-out, prompt-injection boundaries. It has **no tools and no Discord privileges** — it can only return sanitised text. |
| **Intelligence Network** | 15 source adapters (RSS/Atom, arXiv, PubMed, Europe PMC, Crossref, OpenAlex, Semantic Scholar, ClinicalTrials.gov, bioRxiv/medRxiv, GitHub releases, public web pages with robots.txt, SearXNG web search, Hacker News, Hugging Face Papers, and X accounts) → dedup → classification across 47 topics → evidence grading → optional SI analysis → significance scoring → routing → Discord embeds → FTS5 research library. Daily briefing, weekly *State of Civilization*, monthly report, corrections workflow, review queue for exceptional claims. |
| **Custom emojis** | 136 original emojis (126 static, 10 animated) drawn as vector code in the emblem's ivory-and-obsidian style, rendered to validated 128×128 PNG/GIF assets. `/emoji setup` detects free slots, recommends a preset and uploads after confirmation; reruns are idempotent and never touch other emojis. EPOCH's own messages use them with plain-text fallbacks. |
| **Engagement** | Native Discord polls, scheduled events, anonymous suggestions, statistics, profiles, discussion topics, feedback. No streaks, no unsolicited DMs, no manipulative mechanics. |

---

## Interface mockups

*Clearly labelled mockups (ASCII renderings of real embeds), not screenshots.*

```
┌─ #welcome ───────────────────────────────────────────────────────────────┐
│ ▌ WELCOME TO THE NEXT EPOCH                                       (cyan) │
│ ▌ Humanity stands at the threshold of unprecedented technological       │
│ ▌ transformation. …                                                     │
│ ▌ The future is not something we wait for. It is something we build.    │
│ ▌ EPOCH ◈ The Next Epoch                                                │
│ [◈ Begin Verification] [Read Community Rules] [Explore Server Guide]    │
└──────────────────────────────────────────────────────────────────────────┘

┌─ /setup run (ephemeral) ─────────────────────────────────────────────────┐
│ PROVISIONING PLAN                                                        │
│ Preset: standard · Mode: setup                                           │
│ • 29× create role  • 11× create category  • 50× create channel          │
│ • 5× publish message  • 4× create automod  • 1× reorder role-positions   │
│ Steps: Create role Founder … Create text channel #si-discussion …        │
│ [Confirm setup] [Cancel]          Nothing changes until you confirm.     │
└──────────────────────────────────────────────────────────────────────────┘

┌─ #space-exploration ─────────────────────────────────────────────────────┐
│ ▌ ◈ SPACE EXPLORATION · Astronomy / Astrobiology                (violet) │
│ ▌ Euclid breaks own quasar record by 40 million years                   │
│ ▌ <summary from the source abstract or SI analysis>                     │
│ ▌ Why it matters · Key findings · Limitations                           │
│ ▌ Evidence: Official announcement │ Stage: Announcement │ 58/100 ·     │
│ ▌ Significant advancement (editorial assessment, not a measurement)    │
│ ▌ Source: ESA · Top news · DOI …                                        │
│ ▌ EPOCH Intelligence Network · EIN-42 · Summary from source abstract    │
│ [Read Original Source] [View Related Research] [Request Detailed …]     │
│ [Discuss Discovery] [Save to Research Library] [Report Inaccuracy]      │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## Discord Developer Portal setup

EPOCH must have **its own** Discord application — never reuse another bot's token.

1. Open <https://discord.com/developers/applications> → **New Application** → name it `EPOCH`.
2. **General Information** → copy the **Application ID** → this is `DISCORD_CLIENT_ID`.
3. **Bot** →
   - **Reset Token** → copy it once → this is `DISCORD_TOKEN` (store it only in your secrets file).
   - Turn **Public Bot** off unless you intend others to install it.
   - Under **Privileged Gateway Intents**, enable **Server Members Intent** and **Message Content Intent** (see below).
4. **Installation** → Installation contexts: **Guild Install** only. Install link: *None* (use the generated URL below).
5. Generate the least-privilege invite URL and open it:
   ```bash
   DISCORD_CLIENT_ID=<id> epoch-invite-url          # Nix
   DISCORD_CLIENT_ID=<id> npm run invite             # from source (after npm run build)
   ```
   or run `/epoch invite` once the bot is online.

## Permissions and intents

**Gateway intents:** `Guilds`, `GuildMembers` *(privileged — join verification, raid detection)*, `GuildMessages`, `MessageContent` *(privileged — anti-spam and phishing-link heuristics; content is inspected in memory and never stored except for 30-day false-positive recovery copies of removed messages)*, `GuildModeration`, `GuildExpressions` *(emoji deletions keep the emoji registry accurate)*, `GuildInvites` *(invite create/delete events keep recruitment attribution accurate; not privileged)*.

**Bot permissions (no Administrator):** View Channels, Manage Channels, Manage Roles, Manage Server (AutoMod, server identity), Manage Events, Create Events, Kick, Ban, Moderate Members (timeouts), View Audit Log, Send Messages (+ in threads), Create Public Threads, Manage Threads, Manage Messages, Embed Links, Attach Files, Read Message History, Add Reactions, Mention Everyone *(only to ping opt-in notification roles; every message sets `allowedMentions` explicitly and EPOCH never pings @everyone)*, Connect, Speak, Stream, Use Voice Activity, Move Members, Mute Members, Create Expressions *(upload the emoji collection, and edit or delete only the emojis EPOCH created — Discord: “Create Guild Emoji requires the `CREATE_GUILD_EXPRESSIONS` permission”; EPOCH deliberately does not request Manage Expressions, which would let it edit everyone's emojis)*.

Why each one exists: a role can only grant permissions its creator holds, and channel overwrites can only allow/deny permissions EPOCH itself has. `/setup` reports any missing permission as a blocker before touching anything.

**After inviting:** drag the **EPOCH** role near the top of *Server Settings → Roles*. EPOCH can only manage roles below its own.

---

## Installation

Secrets go in an environment file (see [`.env.example`](.env.example)); everything else may go in `config.yaml` (see [`config.example.yaml`](config.example.yaml)). Environment variables override YAML.

### NixOS

Add the flake and enable the module (this does not happen automatically — EPOCH never edits your system configuration).

```nix
# flake.nix of your system
inputs.epoch-bot.url = "github:r3dg0d/epoch-bot";

# in your nixosSystem modules:
modules = [
  inputs.epoch-bot.nixosModules.default
  {
    services.epoch = {
      enable = true;
      environmentFile = "/run/secrets/epoch.env";   # DISCORD_TOKEN, DISCORD_CLIENT_ID, SI_API_KEY …
      dataDir = "/var/lib/epoch";
      settings = {
        timezone = "America/Los_Angeles";
        setup.preset = "standard";
        intelligence.enabled = true;
      };
    };
  }
];
```

Non-flake configurations can import the module directly:

```nix
imports = [ (import /path/to/epoch-bot/nix/module.nix (builtins.getFlake "/path/to/epoch-bot")) ];
```

Create the secrets file (root-only; systemd reads it before dropping privileges):

```bash
sudo install -m 0400 -o root -g root /dev/stdin /run/secrets/epoch.env <<'EOF'
DISCORD_TOKEN=…
DISCORD_CLIENT_ID=…
EOF
sudo nixos-rebuild switch
journalctl -u epoch -f
```

> `/run` is a tmpfs; for a persistent secret use `/etc/epoch/epoch.env` (mode 0400) or a secrets manager such as sops-nix/agenix.

The module provides: a dedicated `epoch` system user, a persistent `dataDir` (0700), automatic restart (except on configuration errors, exit code 78), journald logging, `MemoryMax`/`CPUQuota` limits (`services.epoch.resources`), and strict sandboxing (`ProtectSystem=strict`, `PrivateUsers`, empty capability set, `@system-service` syscall filter, address-family restrictions). `MemoryDenyWriteExecute` is deliberately off because V8's JIT requires it.

**Local inference on an RTX 4090.** EPOCH talks to any OpenAI-compatible server. With llama.cpp:

```nix
services.epoch.settings.si = {
  enabled = true;
  provider = "llamacpp";
  baseUrl = "http://127.0.0.1:8080/v1";
  model = "local";                 # llama-server ignores the name; set it for logs
  allowPrivateEndpoint = true;     # required for loopback endpoints (SSRF guard)
};
services.epoch.settings.intelligence.enabled = true;
```

EPOCH does not start or manage the model server; check yours with `curl -s http://127.0.0.1:8080/v1/models`. If the GPU is shared with a desktop and a coding model, prefer a small classification model in `si.models.classification` and keep `intelligence.deepAnalysisMinScore` high so the larger model is used sparingly. A paid provider can serve as primary with `si.localFallback` pointing at the local server for when the budget runs out.

Developer tooling: `nix develop` (Node 26, sqlite, nixfmt), `nix build`, `nix flake check` (package, full test suite in the sandbox, and module evaluation).

### Docker

One command (asks for your application ID and bot token, writes `.env`, starts the container and prints the
invite link):

```bash
./scripts/quickstart.sh
```

Or by hand:

```bash
cp .env.example .env    # fill in DISCORD_TOKEN and DISCORD_CLIENT_ID
docker compose up -d --build
docker compose logs -f
```

The container runs as the unprivileged `node` user with a read-only root filesystem, no capabilities and `no-new-privileges`; data lives in `./data`. Radar uses the same volume for SQLite and its private artifact cache. Set `RADAR_ENABLED=true` through the deployment environment or mount a YAML configuration to opt in to scanning. Publication also requires an explicit server configuration.

### Other Linux / plain Node

Requires Node.js ≥ 24 (26 LTS recommended).

```bash
git clone https://github.com/r3dg0d/epoch-bot && cd epoch-bot
npm ci && npm run build
cp .env.example .env && $EDITOR .env
set -a && . ./.env && set +a && node dist/src/index.js
```

A systemd unit for non-Nix systems:

```ini
[Unit]
Description=EPOCH Discord bot
After=network-online.target
Wants=network-online.target

[Service]
User=epoch
WorkingDirectory=/opt/epoch-bot
EnvironmentFile=/etc/epoch/epoch.env
Environment=NODE_ENV=production DATABASE_PATH=/var/lib/epoch/epoch.db BACKUP_DIR=/var/lib/epoch/backups
ExecStart=/usr/bin/node dist/src/index.js
Restart=on-failure
RestartPreventExitStatus=78
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/epoch
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Slash commands are synchronised automatically at startup (globally, or only to `DISCORD_GUILD_ID` when set — instant, good for testing). To register without starting the bot: `npm run deploy-commands` / `epoch-deploy-commands`. Set `EPOCH_SYNC_COMMANDS=false` to disable automatic sync.

---

## Running `/setup`

The intended experience:

1. Create an empty Discord server.
2. Invite EPOCH with the generated URL and move its role to the top.
3. As the **server owner**, run **`/setup run`** (only the owner can use `/setup`; Discord requires a subcommand).
4. Review the plan and press **Confirm setup**.
5. The Next Epoch is operational. A provisioning report is posted to `#bot-status`.

| Command | Purpose |
|---|---|
| `/setup run [apply-identity]` | Plan + confirm + apply. `apply-identity:true` also renames the server and sets its description. |
| `/setup preview` | Read-only plan. |
| `/setup repair` | Recreate missing resources, restore drifted permissions/names/topics, republish lost messages. Also resumes an interrupted run. |
| `/setup status` | Managed resources, drift, last run and its error. |
| `/setup update [preset] [enable]` | Switch preset or add a category/channel (e.g. `enable:cosmism`), then apply. Removed channels are *reported*, never deleted. |
| `/setup backup` / `/setup restore` | Layout backup (settings + resource registry) and host-side database snapshot / restore. |

On **Community** servers, `questions`, `suggestions`, `research-papers` and `project-showcase` become forum channels and `announcements` an announcement channel; elsewhere they are text channels. Resources are tracked by stable template keys and Discord IDs — renaming a channel in Discord does not break EPOCH, and `/setup repair` restores the template name.

---

## Verification

Flow: join → **Unverified** role (only `#welcome`, `#rules`, `#verification` visible) → **Begin Verification** → acknowledge rules → challenge → **Verified** + **Member**, Unverified removed → optional interest/notification role menu.

- **Visual challenge:** press the button matching a named symbol (five shuffled options; each button also has a text label for screen readers).
- **Accessible alternative:** a short text question in a modal (simple arithmetic in words, or "type the N-th word of …"), no imagery.
- Configure with `/verification config` or `verification:` in YAML: minimum account age (young accounts go to staff review or wait), max attempts, expiry, cooldown, manual review, raid threshold/window, automatic raid lockdown.
- Staff tools: `/verification status|reset|approve|deny`, the review queue (`/review list`) and `#verification-logs`.
- Completing a challenge is **only an anti-bot/anti-spam measure**; it does not prove anyone's real-world identity.

## Moderation

All privileged commands are authorised **server-side** (Discord's default permissions are only a UI hint), from fresh member data, with role-hierarchy checks against both the moderator and EPOCH. Every action becomes a numbered case in `#moderation-logs`.

- **Escalation** (configurable per server with `/config moderation escalation:"3:timeout:60, 5:detain, 8:ban"` and
  `escalation-window:`): by default 3 warnings in 90 days → 60-minute timeout; 5 → staff review. Only timeouts are
  automatic. Detain, kick and ban steps are posted to #member-reports with a Confirm button, and the confirming
  moderator's own permissions and role position are checked. EPOCH never kicks or bans on its own.
- **Weekly staff summary** (Mondays 15:00 UTC, in #staff-chat or #moderation-logs): cases per moderator and by
  action, open detentions, appeals and review items. Counts only. Turn off with `/config moderation staff-summary:false`.
- **Anti-spam** (heuristic, in memory): bursts, cross-channel duplicates, mention spam, phishing links (homoglyph brands, masked links, raw IPs, risky TLD + lure). Messages are removed, short timeouts applied, and everything lands in `#security-alerts` with **Approve / Reject** — *Reject* reverts the timeout and restores the message (false-positive recovery).
- **Lockdown:** `/lockdown enable` snapshots every community channel's overwrites, then denies posting for members (and pauses verification). `/lockdown disable` restores exactly the snapshot for the affected roles, preserving any staff edits made meanwhile. Partial failures are retryable; a crash mid-lockdown is recoverable.
- `/appeal case:<n>` lets members contest their own cases; accepted appeals revert the case where Discord allows it.
- **Detention** (`/detain member reason`): an alternative to banning. EPOCH saves and removes the member's roles,
  gives them a **Detained** role and opens a private thread for them in a staff-run `#detention` channel (created on
  first use). Each detainee sees only their own thread and cannot post in the channel itself, so detainees cannot
  talk to each other. That lock is a member-specific permission, so roles EPOCH cannot remove (boosts, integrations)
  cannot override it; EPOCH re-applies the channel's permissions on every detention, refuses members who keep an
  Administrator role, and warns the moderator if Discord would still let the member post. Verifying again or leaving and rejoining does not end a detention. `/undetain member` (or
  `/case revert` on the detain case) restores the saved roles and locks the thread. Before the thread is locked, EPOCH saves a text
  transcript of it, posts it to #moderation-logs and attaches it to `/case view` for that case.
- **Undoing decisions:** `/case revert number [note] [notify]` removes a warning from the member's record, lifts a
  timeout, restriction or ban, or ends a detention. By default the member gets a DM saying what was undone, with the
  optional note.

## EPOCH Intelligence (SI assistant)

Disabled by default; the core bot needs no model or API key.

```env
SI_ENABLED=true
SI_PROVIDER=anthropic            # openrouter | anthropic | openai | openai-compatible | ollama | llamacpp
SI_API_KEY=…                     # not needed for ollama/llamacpp
SI_MODEL=claude-opus-5-5         # or an OpenRouter/OpenAI model id, or your local model
SI_DAILY_BUDGET_USD=1
SI_MONTHLY_BUDGET_USD=20
```

Set `si.pricing` to your provider's per-million-token prices so spend is tracked and limits enforced. Before every paid call EPOCH computes a worst-case cost; if it could exceed the daily or monthly limit the call is **not made** (local fallback or deterministic processing is used instead). The Anthropic provider uses the official SDK with structured outputs and server-side refusal fallbacks enabled.

**What it knows when it answers.** Before `/ask`, `/explain`, `/debate`, `/forecast` and #epoch-assistant replies,
EPOCH gathers context, each part switchable per server with `/config si`:

- **Recent chat** (`channel-context`): up to 25 recent messages from the last two hours in that channel, so "what about
  Synchron?" makes sense. Messages from members who used `/si privacy opt-out` and from other bots are left out.
- **Conversation memory** (`history`, on by default): the member's last few exchanges with EPOCH in that channel.
  `/si privacy clear-history` deletes it.
- **Community knowledge base** (`knowledge`): research members add with `/knowledge add` (a link, pasted text or a
  .txt/.md file). Pages are read with robots.txt respected, split into passages and indexed with SQLite full-text
  search (BM25). Cited as `[KB-n]`; anyone can `/knowledge search` or `list`, and the person who added an entry or a
  curator can remove it.
- **Research archive**: matching Intelligence Network records, cited as `[EIN-n]`.
- **Web search** (`web-search`): Wikipedia by default (no key), or Brave Search (`BRAVE_SEARCH_API_KEY`) or a SearXNG
  instance (`SEARXNG_URL`) with `SI_WEB_SEARCH`. Tags show how the result was retrieved: `[WIKI1]` for Wikipedia,
  `[BR1]` for Brave Search, and `[SX1]` for SearXNG. A Wikipedia page found through SearXNG carries an `[SX1]` tag.
- **Public X posts** are available through optional Xearch for recent developments, questions about an X account,
  and links to individual posts. Cited as `[X1]`. The Research watchlist and forecast checks also use Xearch.
  See [search and monitoring setup](docs/operations.md#xearch-and-searxng).
- **Research search** (`/search query:… mode:smart|quick|deep`). Results are private to the member.
  - **Smart** (default) answers simple lookups directly (Wikipedia, SearXNG/Brave and X in parallel, plus a short
    cited answer) and *researches* complex requests: comparisons, multi-part questions and long requests.
  - **Research** means a model plans the request into targeted subqueries (strict JSON schema, sanitised and
    grounded in the member's own words, with a model-free fallback). Each subquery goes only to the providers
    that suit it: Wikipedia for background, the web for official docs, manuals, papers and news, X for community
    opinion. Searches run in parallel with timeouts and retries. Off-topic results are filtered out, the most
    relevant pages are read (robots.txt respected, SSRF-safe), and EPOCH writes an answer whose `[S1]` citations
    are checked against what it actually retrieved.
  - **Deep** reads more pages and runs one bounded round of follow-up searches for criteria the evidence does not
    cover. **Quick** never calls a model.
  - The reply updates in place while it works, then offers **Answer**, **Sources**, **Search plan** and
    **Research deeper**, alongside the original Wikipedia / SearXNG / X tabs with **Previous** and **Next**.
  - **Save a result to server knowledge** keeps a public excerpt and its link for future `[KB-n]` citations.
  - Limits and budgets are in `si.search` (subqueries, concurrency, timeouts, pages read, follow-ups, cache, and
    per-member, deep and per-server hourly limits). Planning and synthesis use the configured SI routes with
    `requireZeroCost`, so they never add paid model spend.

EPOCH lists only the sources an answer actually cites, with their real links, so a citation cannot point to a made-up
source. Long answers are split across several messages instead of being cut off, and an answer that reaches the token
limit gets one automatic continuation.

Guardrails: member text and documents are wrapped in randomly-tagged *untrusted* envelopes, the persona forbids claims of divinity/omniscience/consciousness and requires labelling predictions, outputs are stripped of mentions, and the assistant has no tools — nothing it says can trigger a privileged action. Admins control it with `/config si` (enable, channel allowlist, history, channel context, web search, knowledge base); members with `/si privacy`. Retrieved web pages, knowledge-base passages and chat are treated as untrusted data in the same way.

## EPOCH Intelligence Network (research)

```env
INTELLIGENCE_ENABLED=true
INTELLIGENCE_CONTACT_EMAIL=            # optional: polite-pool contact for Crossref/OpenAlex/NCBI
NCBI_API_KEY= SEMANTIC_SCHOLAR_API_KEY=   # optional: higher rate limits
```

**Pipeline:** *Discovery → Extraction → Deduplication → Classification → Verification → SI Analysis → Significance → Routing → Discord Distribution → Archival.* Every stage after ingestion is a row in a durable SQLite job queue, so restarts lose nothing, failures retry with exponential backoff, and posts are never duplicated (publication slots are reserved before sending, and a crash after sending is detected by looking for the item's `EIN-<id>` footer).

- **Sources** (defaults seeded per server; manage with `/source add|remove|toggle|priority|test|list`): arXiv (AI/ML, robotics, neuro, quantum), PubMed (ageing), Europe PMC (BCIs), ClinicalTrials.gov, bioRxiv, medRxiv, OpenAlex, Crossref, Semantic Scholar, NASA and ESA feeds, GitHub releases. Polling tiers: official 15 min, general 30 min, databases 2 h, long-form 6 h, with adaptive backoff. Metadata and abstracts only — never full articles, never paywall bypassing; web pages honour robots.txt.
- **Topics:** 47 topics with keywords/exclusions mapped many-to-many onto provisioned channels; one canonical post plus optional short cross-references. Manage with `/topic add|remove|configure|list`. New topical channels trigger an approval suggestion.
- **Evidence** is classified deterministically (peer-reviewed, preprint, clinical trial with phase, animal study, cell culture, official announcement, …). A model can only make the classification *weaker*, never stronger. Medical items state when results are not demonstrated in humans.
- **Significance (0–100)** is an *editorial assessment*: weighted novelty, evidence, impact, replication, relevance, maturity and credibility, with hard caps (no SI analysis ≤ 70, unverified ≤ 45, preprint ≤ 85, preclinical medical ≤ 75, anything without peer review or replication ≤ 90). Scores ≥ 95 require staff approval; `#major-breakthroughs` additionally requires strong evidence and a credible source. Role pings require an explicit admin opt-in.
- **Cost ladder:** deterministic filtering first, a cheap model for routine items, the strong model only when the pre-score warrants it, cached results, hard budgets, deterministic fallback.
- **Briefings:** daily (09:00), weekly *THE NEXT EPOCH — STATE OF CIVILIZATION* (Sunday 10:00), monthly (1st, 10:00) in your `TIMEZONE`, persisted and idempotent; missed runs are caught up once. Empty periods say so — nothing is manufactured. Measured items and SI synthesis (forecasts prefixed "Forecast:") are kept separate.
- **Library:** `/research search` (SQLite FTS5), `/research latest|related|analyze|digest|saved`, report archive in `/intelligence history`.
- **Corrections:** retraction notices are detected automatically and queued; `/intelligence correct` flags the record, edits every announcement in place, optionally posts a correction notice, and keeps an audit trail.
- **Dashboard:** `/intelligence status` (sources, failures, throughput, duplicates prevented, queue, review backlog, spend, schedules, uptime) and `/intelligence budget`.

Check your sources against the live APIs at any time: `epoch-check-sources` (Nix) or `node dist/scripts/check-sources.js`.

### EPOCH 2.0

- **Zero-cost policy:** with `si.zeroCost` (default on), every remote route is checked against the live OpenRouter model catalog before use. Only allowlisted models whose prompt *and* completion price are exactly 0 are called; unknown pricing, a missing model or a catalog older than 48 h **fails closed**. Per-provider/per-model daily request budgets, circuit breakers with backoff, and an audit log (`si_route_events`) apply on top. These are application guards: also set a **$0 credit limit on the provider key** — EPOCH cannot enforce that for you. `/epoch budget` shows the ledger and OpenRouter's own reported usage.
- **Evidence taxonomy (three axes):** source type (peer-reviewed, preprint, regulatory, trial registry, official lab/vendor, journalism, social…), verification status (verified primary, corroborated, single-source, unverified, disputed, retracted), and field maturity (e.g. preclinical → phase 3 → approved). Social posts are discovery leads only and never count as corroboration.
- **Events:** reports are clustered into canonical events by persistent identifiers (DOI/PMID/NCT/arXiv) and text similarity. Syndicated copies are separated from independent coverage; later developments are posted as UPDATE replies to the original.
- **Editorial score (0–100):** significance 30, evidence 25, novelty 20, impact 15, relevance 10. Bands: < 40 reject, 40–59 archive, 60–74 topic channel, 75–84 daily selection, 85–91 major, ≥ 92 EPOCH FLASH. Gates cap the band (no model analysis → archive only; preprints/preclinical medicine → below major; major needs a primary source; FLASH needs corroboration, replication or a regulator, plus review for medical claims).
- **Rate management:** ≤ 12 posts/hour hard cap, ordinary ≤ 4/hour, ≤ 2 per channel and per source per hour, FLASH cooldown, optional quiet hours, stale items expire (72 h) instead of flooding a backlog.
- **Verification:** Crossref (`updated-by`, incl. Retraction Watch), PubMed publication types, ClinicalTrials.gov v2 and arXiv. Published items are re-checked weekly (06:30); retractions and corrections are applied publicly via the correction log.
- **Editions** (America/Los_Angeles, DST-correct): *EPOCH FLASH*, *The Daily Signal* (09:00), *State of Civilization* (Sunday 10:00), *The Frontier Report* (1st, 10:00), *The Human Epoch* (1 January). Long editions post a header plus a thread and attach a Markdown copy. Model synthesis is grounded in the stored records; cross-links citing unknown items are discarded.
- **Trackers:** 12 longitudinal trackers (AGI, ASI, recursive self-improvement, cellular reprogramming, human longevity trials, senolytics, BCIs, humanoid robotics, lunar infrastructure, Mars, fusion power, quantum error correction). They start empty, are versioned from published milestones, list standing limitations, and never carry completion percentages.
- **Commands:** `/briefing daily|weekly|monthly|annual|preview|latest|schedule`, `/research query|paper|verify|related`, `/intel topic|search|timeline|compare|watchlist|trending`, `/source status|enable|disable` (plus the existing ones), `/epoch statistics|queue|health|budget|models|corrections`. See [docs/commands.md](docs/commands.md).
- **Discovery layer:** arXiv, bioRxiv/medRxiv, PubMed, Europe PMC, ClinicalTrials.gov, OpenAlex, Semantic Scholar, Crossref, Hugging Face papers, lab/agency/journal RSS, Mastodon hashtags and Hacker News — free official endpoints, no X/Reddit scraping, no paid APIs.

## EPOCH Radar

Radar compares official public AI software packages, repositories and model metadata, then records reproducible model and capability observations. Discord administrators choose manual, hybrid, confirmed-only, or disabled publication. Hybrid sends qualified Radar Flash alerts and verified confirmations through a persistent delivery queue. See the [Radar guide](docs/radar.md) for opt-in, verification, review and operations. Radar Intel adds researcher findings, codename lifecycle tracking, reliability scoring and primary-source correlation; see the [Radar Intel guide](docs/radar-intel.md).

**The Horizon Challenge** is an annual forecasting competition: members find an overlooked scientific development and argue what it could do to civilization in thirty years. EPOCH runs the whole edition, from hidden staging to private voting, awards and a permanent archive. See the [Horizon guide](docs/horizon.md).

## Custom emoji collection

![Contact sheet](assets/emojis/previews/contact-sheet.png)

**136 original emojis**, all drawn as vector code in `src/emojis/catalog/*.ts`. None are renderings of Unicode emoji or stock art.

| Category | Count | Examples |
|---|---|---|
| Branding | 8 | `:epoch:` `:epoch_ivory:` `:epoch_gold:` `:epoch_founder:` `:epoch_verified:` `:epoch_intelligence:` `:epoch_ascension:` `:epoch_infinity:` |
| Synthetic intelligence | 15 | `:si:` `:agi:` `:asi:` `:singularity:` `:local_si:` `:agent:` … |
| Transhumanism & longevity | 15 | `:transhumanism:` `:longevity:` `:lev:` `:dna:` `:cryonics:` `:bci:` … |
| Digital transcendence | 12 | `:mind_upload:` `:simulation:` `:full_dive:` `:digital_soul:` … |
| Philosophy | 12 | `:eacc:` `:cosmism:` `:extropy:` `:optimism:` `:ascension:` … |
| Science & space | 20 | `:breakthrough:` `:peer_reviewed:` `:preprint:` `:dyson_sphere:` `:kardashev:` … |
| Reactions | 27 | `:based:` `:we_are_so_back:` `:its_over:` `:copium:` `:hopium:` `:source_please:` the Synth faces, `:2030:` … |
| EIN functional | 17 | `:ein_online:` `:ein_scanning:` `:evidence_high/medium/low:` `:clinical_trial:` `:retracted:` … |
| Animated | 10 | `:epoch_pulse:` `:singularity_spin:` `:asi_awaken:` `:dna_rotate:` `:ein_processing:` `:infinity_loop:` … |

**Design system.**
- **Palette:** warm ivory `#F0EEE6`, obsidian `#0A0A0A`, platinum/silver, and restrained accents (gold, signal blue, violet, bio green, amber, ember).
- **Shared stroke weights.**
- **Obsidian keyline:** every form carries one, like the emblem itself, so ivory artwork stays legible on Discord's light themes.
- **Safe area:** a uniform 4 px.
- **Branded emojis:** use the emblem *vectorised from the original artwork* (potrace), not a redrawing.
- **Reactions:** share a recurring mascot, the Synth, a visored synthetic head with the emblem's spire as its antenna.

**Pipeline.** `npm run emojis:generate` renders the catalog and writes:
- `assets/emojis/source/` (SVG)
- `generated/static|animated/` (128×128 PNG/GIF)
- `manifest.json` (name, description, category, paths, SHA-256, priority, install rank, presets)
- `previews/` (contact sheets showing 128 px, plus 48/22/16 px on light and dark backgrounds)

The pipeline details:
- **Deterministic rendering:** resvg rasterises, and a built-in PNG encoder makes the output deterministic. `npm run emojis:check` and the test suite verify that the committed assets are byte-identical to the generator's output.
- **GIFs:** they share one palette per animation, and their 1-bit transparency is matted against the obsidian keyline.
- **Validation:** Discord limits (128×128, ≤ 256 KiB, valid names), transparency, padding and ink coverage, near-duplicate designs (translation-tolerant visual signatures), and flashing (WCAG three-flash rule, luminance step limits).
- **Your own art:** for any other artwork, such as from an image model, add a definition that returns raw SVG, or replace a PNG and update the manifest. The default pipeline needs no paid service.

**Installing.**

| Command | What it does |
|---|---|
| `/emoji setup` | Counts free static/animated slots (boost tier: 50/100/150/250 each), recommends the largest preset that fits, shows the plan, uploads after confirmation |
| `/emoji preview` | The same plan, read-only, with the contact sheet attached |
| `/emoji install preset:… \| names:…` | Install a preset (Essential ≈25, Standard ≈50, Complete = all incl. animated) or specific emojis |
| `/emoji sync` | Reconcile with Discord and replace EPOCH emojis whose artwork changed |
| `/emoji repair` | Re-upload EPOCH emojis deleted on Discord, finish interrupted uploads, restore renamed ones |
| `/emoji remove names:… \| all` | Delete emojis **EPOCH installed** (never anyone else's) |
| `/emoji list` · `/emoji status` | Collection with install state · capacity, drift and the last run |
| `/emoji regenerate` | Re-render everything from source and verify the packaged assets |
| `/emoji export` | Zip of every asset plus a manifest with this server's emoji IDs |

`target: EPOCH application` installs into the bot's own application emojis (2000 slots, usable only in EPOCH's messages) instead of the server. This suits the EIN functional set when server slots are scarce. `/setup run emojis:<preset>` offers the emoji plan right after provisioning.

**Safety.**
- **Idempotent:** installed emojis are recorded (`emoji_registry`: ID, asset hash, status).
- **Name collisions:** a name already used by someone else's emoji is a conflict and is skipped, never overwritten.
- **Interrupted uploads:** each upload is preceded by a `pending` marker. An upload whose response was lost is found and adopted rather than retried into a duplicate.
- **Capacity:** "server full" errors stop further uploads of that kind.
- **Rate limits:** Discord's per-server emoji rate limits are respected through discord.js's queue.
- **Boosts:** EPOCH never buys boosts.

**In bot messages.** These all use the custom emojis when they are installed and plain text otherwise:
- EIN posts (evidence class, breakthrough, corrections, retractions)
- Briefings
- The verification success message
- Moderation case embeds
- `/intelligence status`

## Community growth & utilities

The **◈ UTILITIES** category (#bump, #bot-commands, #epoch-assistant, #server-partnerships) carries compliant
server-directory promotion (manual bumps only — EPOCH never bumps or votes), opt-in bump reminders, a live
dashboard and leaderboards, invite-based recruitment attribution, growth reports, the EPOCH Assistant channel and
the partnership workflow. Start with `/setup utilities` (preview → confirm). Full documentation, every command and
the required manual administrator actions: [docs/community.md](docs/community.md).

## Backup and recovery

- **Automatic:** a consistent SQLite snapshot (`VACUUM INTO`) is written daily to `BACKUP_DIR` (default `<dataDir>/backups`), mode 0600, keeping the newest 14.
- **On demand:** `/setup backup` writes a snapshot and returns a layout JSON (settings + managed-resource registry; no member data).
- **Restore the database:** stop the service, copy a snapshot over `epoch.db` (remove `epoch.db-wal`/`-shm`), start it.
- **Restore a layout:** `/setup restore file:<json>` → confirm → `/setup repair`.
- **Disaster recovery:** if the database is lost entirely, `/setup run` re-adopts every existing channel and role by name — nothing is duplicated.

## Security and privacy

Deployment, monitoring, backups and the operator CLI: **[docs/operations.md](docs/operations.md)**.

### Cross-platform

- **Publishing workflow** (`/publish`): drafts for Discord, Bluesky and Reddit, approved per exact version by an
  administrator, delivered once per platform (partial success and retries without duplicates). Live for Discord;
  Bluesky and Reddit are implemented and **off** until configured.
- **Bluesky** (`/bluesky`): staff-approved posts to @thenextepochhq.bsky.social; app password stored with
  `sudo epoch-bluesky-login`.
- **Reddit — EPOCH Bridge** (`apps/epoch-bridge`, Devvit): new r/TheNextEpoch posts → Discord notifications;
  approved drafts → Reddit via a moderator hand-off. **Awaiting Reddit upload, review and installation.**
- `/reddit info · latest · stats · schedule`, `/reddit-admin …`; cross-platform lines in growth reports.

See **[docs/security.md](docs/security.md)** for the full threat model. Highlights: least-privilege invite (no Administrator), server-side authorisation on every interaction, single-use user-bound confirmation tokens against component replay, parameterised SQL everywhere, SSRF-hardened HTTP client (scheme/credential checks, private-address blocking at *connect time* to defeat DNS rebinding, redirect re-validation, size and time limits), secret redaction in logs, data-retention jobs, `/config forget-member`, no self-bot or user-token automation.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Exits immediately with code 78 | Configuration error — the log names the missing/invalid key. |
| `Used disallowed intents` / login fails with code 78 | Enable **Server Members** and **Message Content** intents in the Developer Portal. |
| `/setup` shows *missing permissions* | Re-invite with the generated URL (`/epoch invite`). |
| Roles not reordered / "cannot be managed" warnings | Move EPOCH's role above the roles it manages. |
| Slash commands missing | Global registration can take a while to propagate; set `DISCORD_GUILD_ID` for instant per-server registration. |
| Local model "endpoint blocked" | Set `SI_ALLOW_PRIVATE_ENDPOINT=true` for loopback/LAN servers. |
| A source keeps failing | `/intelligence sources` shows the error; `/source test` previews; many APIs rate-limit without a key. |
| Members can't see channels after verifying | `/setup repair` restores permission overwrites; check the member has **Verified**. |

## Development

```bash
nix develop            # or any Node ≥ 24
npm ci
npm run check          # typecheck + lint + prettier + tests + build
npm test               # vitest
```

Tests are **mocked**: Discord is replaced by an in-memory guild implementing the provisioning gateway, model providers by stubs or a local fake OpenAI-compatible server, and research sources by fixtures. They cover the emoji pipeline (rendering, PNG round-trip, GIF structure, transparency, validation, near-duplicates, flashing, reproducibility against the committed assets) and emoji installation (capacity, priority order, idempotency, conflicts with unrelated emojis, lost-response duplicate prevention, crash recovery, repair, sync, permissions), provisioning idempotency and crash recovery, permission calculation, verification (success, failure, expiry, replay, cooldown, review), authorisation and hierarchy, lockdown restore, migrations, configuration, SSRF, the SI gateway (fallbacks, budgets, invalid output), deduplication, classification, evidence, scoring caps, the full intelligence pipeline (prompt injection, posting limits, pause, restart recovery, crash-safe publishing, corrections, briefings) and the scheduler. See [docs/architecture.md](docs/architecture.md#testing) for what still requires live testing on a real server.

## Contributing

Pull requests run type checks, lint, formatting, the test suite and a build (`npm run check`) plus CodeQL. `main` is
protected: changes land through pull requests with passing checks. Dependabot opens grouped weekly dependency
updates. Report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
