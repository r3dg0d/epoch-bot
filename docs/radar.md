# EPOCH Radar

For researcher findings, codenames and primary-source correlation, see [Radar Intel](radar-intel.md).

Radar compares official public AI software distributions over time. It records the publisher, version, artifact and file SHA-256, exact path and byte location, selected tokens, predecessor, rule version and editorial history in SQLite. An artifact can establish that a reference exists. Production access and launch timing require separate official evidence.

## Enable scanning and publication

1. Run the read-only metadata check against a few source IDs. It uses public endpoints and prints versions and provenance without a Discord connection or database.
2. Set `radar.enabled: true` in the deployment YAML or `RADAR_ENABLED=true` in the deployment environment. The installation starts with the scanner disabled.
3. Use `/setup update enable:radar` to preview and provision the optional channels and notification role through EPOCH. The staff queue uses `#radar-review`; discussion links use `#radar-discussion`.
4. In the intended server, use `/radar configure server enabled:true`. Select an alert channel through `/radar configure alert-channel` if you need an override. The default destination is the managed `#ai-radar`.
5. Use `/radar configure publication-mode mode:hybrid` to explicitly activate technical automation for The Next Epoch. Existing and newly configured guilds start in manual mode. The first scan establishes silent baselines by version lane.
6. Optionally enable the managed Radar role with `/radar configure notifications enabled:true`. Members opt into the role from the existing notification menu. Watchlist targets also filter `/radar latest watching:true`.

```sh
npm ci
npm run build
node dist/scripts/check-radar.js --list
node dist/scripts/check-radar.js openai-npm anthropic-npm openai-pypi
```

The Nix package provides the same command as `epoch-check-radar`. The Docker image uses `node dist/scripts/check-radar.js`.

## Publication modes

| Mode           | Policy                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------- |
| Disabled       | Hold public deliveries. Scans, staff review and existing evidence remain available.              |
| Manual         | Publish the exact revision a moderator approves.                                                 |
| Hybrid         | Automatically publish verified confirmations and technical discoveries that pass every gate.     |
| Confirmed only | Publish verified official announcements and releases. Technical observations remain in review.    |

| Technical score | Default hybrid action                                             |
| --------------- | ----------------------------------------------------------------- |
| 0–29            | Discard new noise.                                                |
| 30–49           | Archive privately without creating a review.                       |
| 50–69           | Queue moderator review.                                           |
| 70–84           | Queue priority review.                                            |
| 85–100          | Publish when every technical gate passes. Route failures to review. |

The technical score combines source authenticity (20), identifier specificity (20), semantic context (25), observed novelty (15), and independent origins (20). Fixtures, documentation, bare literals and forward-compatible patterns have explicit caps. The score describes the strength of the observed technical evidence. Release status has its own field.

Automatic technical publication requires a trusted source lineage, checksum-verified artifacts with locatable evidence, a complete predecessor comparison, a specific known-family identifier, structured context, two separately maintained eligible origins, recent observations, and clean analyzed evidence. Radar groups generated packages and their source repositories by lineage. Matching artifact files or normalized local contexts contribute once. This conservative design keeps sources with uncertain lineage, incomplete coverage or missing registry checksums eligible for review. Guild policy and existing announcements are checked again just before dispatch.

`/radar configure auto-publish-threshold` defaults to 85. `/radar configure flash-threshold` defaults to 90 and takes effect at or above the automatic threshold. A Flash includes scoring, verified locators, original artifacts, corroborating origins, alternative interpretations and explicit release status. `/radar configure alert-channel flash-only:true` can direct Flashes to a separate channel. Flash delivery runs immediately after a scan. A server or channel limit or the existing Flash cooldown returns a technical alert to priority review. Official confirmations and moderator-approved deliveries can wait for a posting slot.

## Review, corrections and recovery

- `/radar review` lists pending revisions, with higher scores first. Open the exact revision using `/radar evidence event:<id> revision:<revision>`. Use `/radar approve` or `/radar reject`; the reason and actor are audited. A newer substantive revision supersedes an undecided or unsent older one.
- `/radar publications` shows pending, delivered, cancelled and uncertain attempts. Radar reserves deliveries in SQLite, uses Discord nonces and finds its existing footer after a lost response. When history cannot establish the outcome, the status remains uncertain and Radar holds dependent deliveries.
- `/radar pause` and `/radar resume` control this server's delivery. Shared source scans continue independently of each server's publication state.
- A reference removed from all covered origins, or a comparable changed configuration value, can flag a published observation as disputed. The historical observation remains visible with its correction, and the staff queue receives the dispute. Use `/radar correct` to record an editorial update and `/radar retract` for a retraction.
- Reconciliation uses exact identifiers from verified publisher records. A later official confirmation gets its own follow-up in the original publication channel when an earlier message exists. A verified release date permits a discovery lead-time calculation. Public catalog visibility supports an official listing with the observation date.
- Daily, weekly and monthly EIN briefings contain a deterministic Radar section where Radar is enabled. `/radar report` views recent Radar publication windows without waiting for a briefing.

## Configuration

| Field                     | Default       | Purpose                                                                     |
| ------------------------- | ------------- | --------------------------------------------------------------------------- |
| `enabled`                 | `false`       | Enable the host scanner and delivery worker.                                |
| `maxConcurrentScans`      | 2             | Maximum distinct hosts per polling or acquisition pass.                     |
| `maxArtifactBytes`        | 32,000,000    | Maximum compressed or raw artifact transfer.                                 |
| `maxExtractedBytes`       | 96,000,000    | Maximum total decompressed bytes per artifact.                              |
| `maxCacheBytes`           | 512,000,000   | Shared private cache cap. Must fit at least one maximum-size artifact.        |
| `artifactRetentionDays`   | 30            | Age limit for raw cached artifacts; pressure can evict them earlier.          |
| `evidenceRetentionDays`   | 365           | Retention for scan logs, superseded parser snapshots and carried-forward rows. |
| `npmIntervalMinutes`      | 15            | npm metadata interval before jitter and backoff.                             |
| `pypiIntervalMinutes`     | 30            | PyPI metadata interval before jitter and backoff.                            |
| `githubIntervalMinutes`   | 360           | GitHub snapshot and Hugging Face model metadata interval.                   |
| `sources`                | registry list | Optional allowlist of checked-in source IDs. An empty list pauses all sources. |
| `interpretation`          | `false`       | Enable a private staff interpretation through the existing SI gateway.       |

Source-specific scope and checked upstream links are in the read-only registry listing. npm and PyPI ownership assertions are checked against the current registry metadata. GitHub scans supported public branches by immutable commit and records recent releases and tags. Hugging Face scans public model metadata without loading weights. The OpenAI OpenAPI source fetches only the approved public JSON file at immutable commits and checks the file host’s robots policy before each acquisition. Source changes through Discord are limited to already approved operator-enabled IDs and affect the guild's intake or enqueue a bounded retry.

Production uses one EPOCH process per state directory. Reconciliation and cleanup use persistent EPOCH schedules. A running host and Discord connection keep delivery available while the owner's workstation and coding session are offline. Deterministic scanning, verification, moderation and publication operate without SI. Optional SI interpretation can use local inference or a catalog-verified zero-cost route, receives only bounded token evidence, and cannot modify the score or publish.

## Troubleshooting, backups and limits

`/radar status` shows source health, queue depth, uncertain deliveries, cache budget, review statistics and SI usage. `/radar sources` shows pinned provenance and source failures. For repeated failures verify the public metadata using `check-radar`, then use `/radar rescan` after the problem clears. Radar degradation appears in EPOCH's heartbeat and watchdog work status. Artifact parser and source errors use fixed operational labels and avoid logging payloads.

The database backup includes the review audit, digests, selected evidence, publication records and source checkpoints. Raw bytes are stored in a private `radar-artifacts` directory beside SQLite. Database backups omit this cache and a historical distribution may later disappear. Archive extraction is in-memory within the parser worker, with no files materialized from member paths. Artifacts never run as code. Bounded coverage can miss references in large or unsupported files; an incomplete parse cannot establish that a reference disappeared.

Direct consumer application asset discovery, installed VS Code extensions, Android APKs and desktop binary feeds still require separately verified source and access policies. JavaScript, JSON, YAML, Python text, selected other text and archive metadata are covered by the initial analyzers. Unknown naming conventions can surface for review under explicit model properties. Dedicated editorial merge and rewrite tools remain pending. See [the implementation checkpoint](radar-checkpoint.md) for validation and follow-on work.
