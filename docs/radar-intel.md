# EPOCH Radar Intel

Radar scans openly licensed packages for model strings. Radar Intel covers what package scanning cannot
see: findings that researchers, reverse engineers and leak trackers publish from proprietary apps and web
apps. It also covers the primary sources that confirm or refute those findings. Radar Intel never opens
proprietary app internals itself. It reads what other people chose to publish, attributes it, and checks
it against independent and official evidence.

Radar Intel runs whenever `radar.enabled` is true. Turn it off with `radar.intel.enabled: false`.

## What it watches

| Class      | Sources                                                                                                                                   | Signal                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Researcher | TestingCatalog RSS, kingy.ai RSS, curated X accounts, X discovery searches (via Xearch)                                                   | community report          |
| Primary    | OpenRouter model list; provider `/models` APIs (with your own keys)                                                                       | released                  |
| Primary    | OpenAI News, Google DeepMind and Google AI blog feeds; the Claude and Gemini model docs; the Amazon Bedrock availability page              | announced                 |
| Primary    | Hugging Face models from 11 labs (deepseek-ai, Qwen, meta-llama, google, mistralai, moonshotai, zai-org, MiniMaxAI, nvidia, openai, microsoft) | released |
| Primary    | Design Arena registry                                                                                                                     | arena listing             |
| Primary    | Commits to BerriAI/litellm, vercel/ai, openai/openai-openapi and huggingface/transformers (identifiers added, not moved)                    | code                      |
| Primary    | iOS release notes (iTunes lookup API); APKMirror per-app release feeds (no downloads)                                                     | app release               |
| Primary    | USPTO trademark filings by OpenAI, Anthropic and xAI                                                                                      | trademark                 |
| Radar      | Radar's own package-string detections (`radar_events`)                                                                                   | concrete evidence         |

Adding a monitoring method means writing one fetcher (`src/radar/intel/fetchers.ts`) and listing its
sources (`src/radar/intel/sources.ts`). Pacing, permissions, extraction, repost detection, lifecycle
and publication apply to every source without changes.

### Optional keys

| Variable                                                                                                                            | Enables                                   |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `RADAR_OPENAI_API_KEY`, `RADAR_ANTHROPIC_API_KEY`, `RADAR_GEMINI_API_KEY`, `RADAR_XAI_API_KEY`, `RADAR_MISTRAL_API_KEY`, `RADAR_DEEPSEEK_API_KEY` | that provider's `/models` list            |
| `GITHUB_TOKEN`                                                                                                                      | a higher GitHub API rate limit            |
| Xearch (`xearch.command`)                                                                                                           | X accounts and discovery searches         |

A source with a missing key or integration stays idle, and `/radar-intel sources` shows the reason.

## Pipeline

1. **Fetch.** Each source runs at its own cadence. TestingCatalog and OpenRouter run every 5 minutes, X
   accounts every 12 minutes, trademarks every 6 hours. Each pass contacts a host once at most and
   keeps per-host spacing. APKMirror's 3 s crawl delay is honoured, and robots.txt is checked for every
   feed and docs page. HTTP 429 and Retry-After pause the host. Failures back off exponentially.
2. **Baseline.** A source's first successful poll is recorded silently, so existing posts and model
   lists do not flood the review queue.
   After that, only fresh items can trigger a report. Fresh means published after the previous poll (with
   6 hours of slack) or within the last day. Feeds also return older posts: X returns the past week, and commit
   walks start days back. Those older items are kept as evidence but are never presented as new. Reports also
   need a confidence of at least 35/100. Pending reports close automatically when the model is released,
   goes stale or is debunked.
   **Models that are already public are never reported**, in Radar Intel or in Radar's own review queue
   (`src/radar/known.ts`). A model counts as public when:
   - it is an entry, alias or dated snapshot in a model list Radar has read;
   - it is in the checked-in catalogue of models public when the catalogue was made. This covers retired models,
     which OpenRouter drops from its list;
   - its identifier carries a date more than 60 days old;
   - it is a bare version (`gpt-6.3`) of which a variant is listed;
   - it is a labelled build of a named model listed for more than 60 days (`gpt-6-astra-daybreak`);
   - a newer version of the same line has been listed for more than 60 days, or a version two majors newer. Tiers
     (Opus, Haiku, Flash…) and products (image, audio…) are compared separately;
   - the provider's own account named it more than a week ago.

   **Web double-check** (`src/radar/releaseCheck.ts`). Before staff see a card, the name is looked up in the lab's
   own changelog (OpenAI, Anthropic, Google, xAI), in Hacker News stories that link to a lab's announcement, on X
   when Xearch is configured, and with the bot's web search when that is Wikipedia or SearXNG (Brave is skipped
   because it can be metered). A released model is withheld. So is a leak first posted publicly more than 14 days
   before, unless staff already published a report on it. Cards that pass show a "Release check" field with what
   was searched. If no source answers, the card is still posted and says so. Misses are looked up again daily while
   the report is open. Staff can run the same lookup for any name with `/radar-intel check`. "No release found"
   means these sources do not name it; it is not proof. Only the model name is sent.

   Evidence is kept either way, and open reviews close by themselves once their model becomes public. To refresh
   the catalogue: `npm run build && node dist/scripts/radar-known-models.js`, then format and commit it.
3. **Extract.** Model ids and display names are normalised: "GPT-6.3 Astra" becomes `gpt-6.3-astra`, and `claude-opus-5-5` becomes `claude-opus-5.5`. The hyphenated spelling
   is kept as an alias. Effort settings (`-medium`), headline words ("Claude Opus 5.6 Takes…") and other labs'
   names after a version are dropped, and separators lost by OCR are restored.
   Codenames come from patterns such as "codenamed X", `MCID_X`, `claude-x-eap` and `FEATURE_MODE_X`.
   Feature flags and `/v1/...` endpoints are extracted too. Each mention is attributed to the lab named
   nearest to it.
4. **Screenshots.** Images attached to researcher posts are read with Tesseract when it is installed.
   The Nix package puts it on the bot's PATH. Images are fetched over HTTPS with private networks
   blocked, read from a private temporary file and deleted. They are never re-hosted. Text found this
   way counts as concrete evidence. Common OCR confusions in word segments are undone, so `s0l` becomes `sol`.
5. **Originals and reposts.** An item counts as a repost when it is:
   - a retweet;
   - a quote of another account's post;
   - a credited relay ("via @x", "h/t @x");
   - a link to another tracked researcher's site;
   - identical or near-identical text (word 4-gram Jaccard ≥ 0.55);
   - or a re-used screenshot.

   Reposts are shown but never add corroboration.
6. **Discovery.** Accounts that tracked researchers credit, and authors found by the discovery searches,
   become candidate researchers. Candidates count at half weight until staff activate them.
7. **Lifecycle.** Each model or codename moves through these stages:

   | Stage        | Meaning                                                                                                        |
   | ------------ | -------------------------------------------------------------------------------------------------------------- |
   | rumored      | one report                                                                                                     |
   | sighted      | concrete evidence: screenshot text, a flag or endpoint, a Radar package string, a commit, an arena listing     |
   | corroborated | two independent originals, or one original plus a primary source                                              |
   | announced    | the provider's blog, docs or trademark filing names it                                                         |
   | released     | it appears in a model list                                                                                     |
   | stale        | no new evidence for 120 days                                                                                   |
   | debunked     | staff decision                                                                                                 |

   A model id that embeds a tracked codename joins it, so `claude-nougat-eap` joins `nougat`. Staff can
   link official names with `/radar-intel alias`.
8. **Reliability.** Each researcher's reliability is the mean of a Beta posterior over their original
   findings:
   - a finding counts as confirmed when the model is announced or released;
   - it counts as refuted when it goes stale or is debunked;
   - a stale finding that is released later is re-credited as confirmed.

   Seeds start neutral (1:1). Established trackers start at 2:1 and speculative accounts at 1:3.
   Confidence combines independent researchers weighted by reliability with bonuses for primary
   evidence.
9. **Review and publication.** A meaningful stage advance creates a pending community report for each
   Radar server. It appears in `#radar-review` with **Publish** and **Reject** buttons, and in
   `/review list kind:radar-intel`. A single report is only proposed when it comes from a researcher
   with a good record. Trademark filings and docs pages alone never trigger a report: there must be a
   researcher finding, a Radar package string, a code commit, app release notes or an arena listing behind it. Approved reports go to the Radar channel and include:
   - the stage and confidence;
   - the first original reporter, linked;
   - independent originals, primary sources and reposts, listed separately;
   - the lifecycle.

   Anything not yet listed or announced carries the line "Community report: not confirmed by the
   provider."

   Published reports ping the opt-in **Radar Discoveries** role, the same role and server switch as Radar's
   own discoveries (`/radar configure notifications enabled:true`). Members pick the role in the `#roles`
   notification menu.

## Permissions registry

`src/radar/intel/permissions.ts` records, per provider and technique, whether Radar may run it. Each
entry carries the clause or robots rule it is based on and the date it was checked. `/radar-intel
permissions` shows the registry.

| Status            | Meaning                                                    | Effect                                     |
| ----------------- | ---------------------------------------------------------- | ------------------------------------------ |
| permitted         | published for this use (licence, public API, public feed)  | runs                                       |
| restricted        | a clause we read restricts it                              | never runs                                 |
| robots-disallowed | robots.txt disallows the path                              | never runs                                 |
| unverified        | the terms could not be read                                | public reads only; not treated as a ban    |

Proprietary distributions in Radar's package registry are gated by the same registry. The Claude Code
npm package (`SEE LICENSE IN README.md`) is restricted by Anthropic's terms. It is therefore no longer
scanned, and `/radar sources` shows why.

This is a reading of published terms, not legal advice. Re-check entries periodically.

## Commands

| Command                                                             | Access     |
| ------------------------------------------------------------------- | ---------- |
| `/radar-intel latest`, `codename`, `researchers`, `sources`, `permissions` | members    |
| `/radar-intel review`, `alias`, `debunk`, `scan`                    | moderators |
| `/radar-intel add-researcher`, `researcher-status`, `source-toggle` | admins     |

## Attribution

The Design Arena registry, USPTO query, iTunes lookup, Bedrock availability page and app list are
adapted from [ModelWatcher](https://github.com/CloudWaddie/ModelWatcher) (MIT). See
`THIRD_PARTY_NOTICES.md`. ModelWatcher's browser automation for getting past bot detection, its
third-party X mirrors and its URL probing were deliberately not adopted.
