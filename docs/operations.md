# Operations (NixOS workstation deployment)

EPOCH runs as the `epoch` systemd service, defined in `/etc/nixos/workstation-flake/modules/r3dg0d-epoch.nix`.

## Xearch and SearXNG

Xearch runs as a local stdio subprocess. Install [the pinned Xearch commit](https://github.com/overtimepog/xearch-mcp/tree/94bf3cc3afca6ecf515c8b8053ad398041605b84) with Python 3.11 or newer and `uv`. Use an installation path readable by the EPOCH service. The NixOS service hides home directories, so an installation under `/opt` works for the workstation deployment.

```sh
sudo install -d -m 0755 -o "$(id -un)" /opt/epoch-xearch
git clone https://github.com/overtimepog/xearch-mcp.git /opt/epoch-xearch
git -C /opt/epoch-xearch checkout --detach 94bf3cc3afca6ecf515c8b8053ad398041605b84
nix build nixpkgs#python312 --out-link /opt/epoch-xearch/.python
nix shell nixpkgs#uv -c uv --directory /opt/epoch-xearch sync --frozen --no-dev --python /opt/epoch-xearch/.python/bin/python3.12
sudoedit /etc/epoch/epoch.env
```

Point the environment file at the installed executable. Xearch uses public search and syndication, with optional provider credentials `PARALLEL_API_KEY`, `EXA_API_KEY` and `BRAVE_API_KEY`. Keep the chosen Python interpreter available to the service for the lifetime of the virtual environment. In Docker, install Xearch and Python inside a custom image and configure the executable path there.

```dotenv
XEARCH_COMMAND=/opt/epoch-xearch/.venv/bin/xearch-mcp
XEARCH_FORECAST_CHECKS=true
```

Stage the repository changes and run `sudo epoch-deploy`. Then run `/source test kind:x-account query:@OpenAI` and try `/ask` with a public X post link. The SI web-search switch controls both web retrieval and X retrieval for member questions. EPOCH sends search terms from the question to the upstream providers.

Run `/source watch-x` to load the starter accounts. Supply `accounts:@NASA @CERN` to import your own batch and use `/source list kind:x-account` to see IDs and pages. Bulk imports use a two-hour polling tier. Polling has a global budget (two accounts per minute by default) and older due accounts go first. Large watchlists take longer to rotate. Use `/source add` for individual accounts that need a different tier. To manually scan an X account, select its source ID. The Research pipeline treats posts as discovery leads. It can follow arXiv and supported first-party publication links and displays the discovery post alongside eligible coverage. Indexed coverage can lag or omit posts.

Forecast checks cover publicly posted open and closed questions. Moderators can inspect matches in `/predict inbox` and apply the forecast's original resolution criteria before recording a ruling. The post date and designated X source appear with each match.

To enable SearXNG for the assistant, set `SI_WEB_SEARCH=searxng` and `SEARXNG_URL`. Research can use the same URL even with a different assistant provider. The [SearXNG search API](https://docs.searxng.org/dev/search_api.html) requires enabling `json` under `search.formats` in SearXNG's settings. EPOCH supports a reverse proxy mount path such as `https://search.example.org/searxng`.

```dotenv
SI_WEB_SEARCH=searxng
SEARXNG_URL=http://127.0.0.1:8080
SEARXNG_ALLOW_PRIVATE=true
```

Use `SEARXNG_ALLOW_PRIVATE=true` for an operator-configured LAN or loopback instance. In Discord, use `/source test kind:searxng query:"brain computer interface" categories:science time-range:week`, then add it as a recurring source with `/source add`. Categories and time ranges depend on the engines enabled in your instance. Research can also use a configured SearXNG instance to look up a first-party article when an X announcement has no direct publication link.

## Deploying

```sh
sudo epoch-deploy
```

1. Runs `npm run check` (typecheck, lint, format, tests, build) as the repository owner; stops on failure.
2. Snapshots the **git index** into `/var/lib/epoch-deploy/src` (stage what you want to ship; unstaged edits
   are not deployed), updates the `epoch-bot` flake input and runs `nixos-rebuild switch`.
3. Waits up to two minutes for a fresh heartbeat with the Discord gateway connected; otherwise runs
   `nixos-rebuild switch --rollback` and exits non-zero.

Migrations run on start-up after an automatic database backup.

## Operator CLI

`sudo epoch-admin <command>` runs as the service user with the service's environment. Read-only unless `--yes`.

| Command | Purpose |
|---|---|
| `status` | Schema version, heartbeat, announcement, Bluesky state, provisioning drift |
| `repair [--yes]` | Full provisioning repair (plan first) |
| `init <channel-key…> [--yes]` | Update EPOCH's managed messages in those channels |
| `announcement refresh [--yes]` | Re-render the community-expansion announcement in place |
| `youtube-launch [--yes]` | Post the official Beyond Biology launch embed and one native `@everyone` reply |
| `kairo-launch [--yes]` | Post the Kairo mascot announcement (embed with Kairo's art) and one native `@everyone` reply in #announcements; without `--yes` it prints the full text |
| `horizon status`, `preview`, `snapshot` | Horizon Challenge state, every announcement as text (offline), server permissions as JSON |
| `horizon stage [--yes]` | Create the hidden Horizon channels and roles, which arms the event ([guide](horizon.md)) |
| `horizon pause` / `resume [--yes]` | Stop or restart Horizon submissions, voting and announcements |
| `invite <source…> [--yes]` | Permanent tracked invite per recruitment source, landing in #welcome |
| `backup` | Consistent database backup now |
| `restore-drill <snapshot.db>` | Verify and migrate a private temporary copy |
| `watchdog-work <heartbeat>` | Read per-server stalled-work warnings without connecting to Discord |

Every action is written to the audit log with actor `epoch-admin`.

After deploying the YouTube launch code, preview with
`sudo epoch-admin youtube-launch --guild 1575022906973356113`. Add `--yes` to send both messages,
including one real `@everyone` notification. Do not use this if the launch was already posted manually.
The command prints both Discord permalinks. The receipt prevents a second send; if a send's outcome was
uncertain, inspect #announcements manually rather than resetting the receipt.

## Monitoring

- **Heartbeat.** EPOCH rewrites `/var/lib/epoch/heartbeat.json` every minute (time, gateway status, ping).
- **Watchdog.** `epoch-watchdog.timer` (every 5 minutes) checks the service, the heartbeat (stale > 5 min or
  gateway not ready), both local model services and the off-machine backup status. It posts to #bot-status
  through the webhook in `/etc/epoch/watchdog.env` (root, 0400) only when the set of problems changes, with a
  reminder every 6 hours while a problem persists, and once more on recovery. It never mentions anyone.

The heartbeat's `work` object contains per-server queue ages and the last successful run of each enabled
schedule. The watchdog can collect `work.issues[]` with `epoch-admin watchdog-work "$hb"` (one line per
problem) and add those lines to its existing alert list. Issue labels stay constant while a problem persists.
The running host's watchdog is configured separately from this repository. In its existing successful
heartbeat-read branch, add the following for deployments where the watchdog already uses `jq`.

```bash
while IFS= read -r issue; do
  problems+=("$issue")
done < <(jq -r '.work.issues[]?' "$hb")
```

The scheduler records each occurrence before starting it. Refresh and retention jobs can retry up to three
attempts. An interrupted message-publishing schedule is recorded for operator review. Shutdown allows up
to 20 seconds for active work to drain before exiting and relying on persistent recovery.

## Backups

- **Local:** nightly at 03:30 UTC and before every migration, in `/var/lib/epoch/backups` (newest 14 kept).
- **Off-machine:** `epoch-backup-offsite.timer` (04:00 UTC, catches up after downtime) copies them to the
  external SSD mounted at `/mnt/epoch-backup` (ext4, label `EPOCH-BACKUP`, automounted, never blocks boot),
  runs `PRAGMA integrity_check` on the newest copy and keeps 90 days. `config.yaml` is copied; `epoch.env`
  (secrets) never is. A missing drive or a failed check is reported by the watchdog.

**Restore:** stop EPOCH, copy the chosen `.db` from `/mnt/epoch-backup/epoch/db/` to
`/var/lib/private/epoch/epoch.db` (owner/permissions as the original), start EPOCH.

**Restore drill:** run `epoch-admin restore-drill /path/to/epoch-backup.db` against a standalone backup.
The command checks SQLite integrity and foreign keys before and after applying migrations to a private
temporary copy. It compares publication, forecast, and research counts and samples and prints counts only.
The live database and the original snapshot are left untouched, and the command needs no Discord token.

## Local models

| Unit | Model | Port | Used for |
|---|---|---|---|
| `epoch-llm-gemma` | Gemma 4 E4B (Google QAT Q4_0), llama.cpp built for this CPU | 8082 | assistant, classification, summarization, verification, briefings |
| `epoch-llm` | LFM2.5-230M | 8081 | last-resort classification |

Both run on the CPU only (the GPU stays free) at low scheduling priority. They are used only after the free
remote models (`si.localModels`, then `si.localFallback` in `/etc/epoch/config.yaml`).

## Cross-platform publishing

> **Retired:** The Next Epoch now lives on Discord only. `/reddit`, `/reddit-admin` and `/bluesky` are gone, and
> migration 039 switches both integrations off. `/publish` delivers to Discord only. The Reddit and Bluesky details
> below describe the dormant code and are kept for reference.

Every public post outside Discord goes through one approval workflow (`/publish`, migration 011):

1. A draft is created — by an administrator (`/publish draft`, `/bluesky draft`, `/reddit-admin draft`) or
   automatically for announcements, member milestones and Intelligence Network breakthroughs.
2. EPOCH posts a **review card** in #bot-status showing each platform's exact formatting.
3. An administrator presses **Approve vN & publish** (or `/publish approve`). The approval is bound to that
   version: `/publish edit` creates version N+1 and clears the approval.
4. Each target platform is delivered **once** (`publication_deliveries`). If one fails, the others stay
   published and `/publish retry` only re-sends the failed ones.

| Platform | State | How it publishes |
|---|---|---|
| Discord | live | Embed in #announcements (never mentions anyone) |
| Bluesky | implemented, off until an app password is stored and `/bluesky configure enabled:true` | AT Protocol `createRecord` with a deterministic record key |
| Reddit | implemented, off until EPOCH Bridge is installed and `/reddit-admin configure enabled:true publishing:true` | Moderator hand-off code (or Bridge external endpoint once Reddit grants it) |
| X | disabled — awaiting authorized API access | — |
| Grivio | directory listing only | — |

**Duplicate protection survives restarts and restores.** Interrupted deliveries become retryable on start-up;
a Bluesky retry first looks up the draft's fixed record key (so restoring an older database cannot post twice);
EPOCH Bridge keeps its own idempotency key per draft; Discord retries look for the earlier message's marker.

Breakthrough drafts are written from the Intelligence Network's own analysis: the evidence label states
peer-reviewed or preprint, limitations are always included, and nothing is published without approval.
Reddit drafts never contain Discord invites (Devvit rules forbid app posts that send users off Reddit).

## Bluesky

Account: `@thenextepochhq.bsky.social`. Off by default.

**Store or rotate the app password** (Bluesky → Settings → Privacy and security → App passwords):

```sh
sudo epoch-bluesky-login            # hidden prompt; validates with Bluesky; nothing is posted
```

The password is read without echo, passed over stdin (never argv), checked by signing in, and only then written
to `/etc/epoch/epoch.env` (mode kept at 0400, other variables untouched). `/etc/epoch/epoch.env` is never copied to
backups. To rotate: create a new app password, run the command again, then revoke the old one in Bluesky.

Then in Discord: `/bluesky configure enabled:true`. Check with `sudo epoch-admin bluesky verify` (sign-in only)
and `sudo epoch-admin bluesky test-draft` (one unpublished draft in #bot-status — discard it afterwards).

The client refreshes sessions, retries rate limits (429) and server/network errors with back-off, and never
retries authentication errors. Health is checked hourly; a failure appears in the watchdog.

## Reddit (EPOCH Bridge)

r/TheNextEpoch is connected through **EPOCH Bridge** (`apps/epoch-bridge`), a Devvit app installed in the
subreddit. Reddit no longer issues new legacy API clients; Devvit is Reddit's supported developer platform.

```text
r/TheNextEpoch ─onPostCreate─► EPOCH Bridge ─signed event via Discord webhook─► #bot-status (private)
EPOCH reads it from the gateway, verifies HMAC-SHA256 + timestamp, de-duplicates, deletes the message
   └─► notification in #reddit-feed with a "View Discussion" button
```

Nothing on this PC is exposed: EPOCH Bridge only calls `discord.com` (on Devvit's global allowlist), and EPOCH
only makes outbound requests. No ports, tunnels or public endpoints.

**Events (protocol v1, `src/reddit/protocol.ts`, shared verbatim with the Bridge):** `reddit.post.created`,
`reddit.post.removed`, `reddit.comment.created` (off by default), `reddit.community.snapshot`,
`reddit.bridge.heartbeat` (every 30 min), `reddit.publication.receipt` / `.failed`. Each has an id, type,
subreddit, object id, timestamp and schema version. EPOCH rejects bad signatures, events older than 15 minutes,
other subreddits, unknown fields and oversized payloads; rejected events are recorded by hash only. Duplicates
are recorded and ignored. Notifications that cannot be sent wait in a queue (`/reddit-admin refresh`), bursts are
paced by the minimum interval, and a removed post's notification is deleted quietly. The Bridge retries Discord
rate limits and keeps undelivered events for up to 24 hours.

Reddit content is untrusted: it is escaped, never executed, and **never sent to a language model**.

### Installing EPOCH Bridge (manual steps — require your Reddit login)

```sh
cd ~/Projects/epoch-bot/apps/epoch-bridge
npm install && npm run check && npm run build
npx devvit login --copy-paste        # browser authentication as TheNextEpochBot (or your moderator account)
npx devvit upload                    # first upload reserves the app name (ours: "thenextepochai")
npx devvit playtest <test-subreddit> # optional: private test subreddit with fewer than 200 members
sudo epoch-reddit-bridge-setup       # creates the webhook + signing secret, shows them once
npx devvit settings set signingSecret
npx devvit settings set discordWebhookUrl
npx devvit publish                   # unlisted review — the documented route to install in r/TheNextEpoch
npx devvit install r/TheNextEpoch
```

Reddit reviews the app because it uses HTTP fetch; the README, Terms and Privacy Policy must be linked in the
app's details form. They are published as r/TheNextEpoch wiki pages `epoch-bridge/terms` and
`epoch-bridge/privacy` (source: `apps/epoch-bridge/wiki/`). Then in Discord:

```text
/setup update enable:reddit-feed              (creates the public #reddit-feed channel)
/reddit-admin configure enabled:true          (start accepting events)
/reddit-admin status                          (should turn "ok" after the first heartbeat)
```

**Publishing to Reddit:** `/reddit-admin configure publishing:true`. After approval, the review card shows
**Reddit hand-off code**; a moderator pastes it into r/TheNextEpoch → Mod Tools → **Publish EPOCH draft**.
Each signed code identifies the approved draft version, targets r/TheNextEpoch, and is valid for 24 hours.
EPOCH records the delivery after receiving a matching receipt. An issued code can still be used after a failed
attempt, so EPOCH blocks edits and discards while that code remains valid. Direct publishing uses Devvit's
**External Endpoints** (limited access, request form in the Devvit docs) and the
`REDDIT_BRIDGE_ENDPOINT` / `REDDIT_BRIDGE_TOKEN` settings in `epoch.env`.

If a publish request ends with an unknown outcome, use the same moderator form. Supply the ID of the Reddit
post if it exists. The Bridge checks that it matches the approved draft and sends the receipt without
resubmitting. If the post is absent, wait ten minutes from the attempt, verify Reddit again, and select the
absence confirmation to retry. Core keeps the platform out of automatic retries until reconciled.

When upgrading from unversioned hand-offs, deploy the Bridge before updating Core. Before updating, resolve
outstanding unversioned codes for drafts above version 1 and verify their receipts in Core. After the upgrade,
Core can automatically match legacy receipts only to approved version 1.

**Secret rotation:** `sudo epoch-reddit-bridge-setup --rotate` keeps the old secret as
`REDDIT_BRIDGE_SECRET_PREVIOUS` (both accepted); set the new one in Devvit, then remove the previous line.

### Commands

| Command | Who | Purpose |
|---|---|---|
| `/reddit info · latest · stats · schedule` | members | Subreddit, wiki, weekly schedule, recent posts, statistics with source and time |
| `/reddit-admin status · configure · notifications · test · diagnostics · refresh · draft` | admin | Integration state, filters (flairs, ignored accounts, interval), signature self-test, receipts, backfill, drafts |
| `/publish draft · edit · preview · approve · discard · status · retry · history` | admin | Cross-platform drafts and approvals |

The weekly discussions themselves are Reddit's native scheduled posts (9:00 AM Pacific); EPOCH only displays
the schedule and never creates scheduled posts.

## Integration health

### EPOCH Bridge connection states (`/reddit-admin status`)

The state comes from signed traffic EPOCH actually received. **Any authenticated event proves connectivity**;
the first heartbeat is not required to call the Bridge connected.

| State | Meaning | Watchdog alert |
|---|---|---|
| `disabled` | `/reddit-admin configure enabled:false` | no |
| `config-error` | `REDDIT_BRIDGE_SECRET` missing, or events arrive with a bad signature and nothing valid since (secret mismatch) | **yes** |
| `awaiting-first-contact` | Nothing signed received yet (not installed, not configured in Devvit, or awaiting approval) | no |
| `awaiting-heartbeat` | Signed events received, first heartbeat expected within interval + 15 min | no |
| `healthy` | Heartbeat within the last 45 minutes | no |
| `degraded` | Heartbeat late (45 min – 2 h), events but no heartbeat after 45 min (scheduler), feed channel missing, or failed events | no (shown in status) |
| `offline` | No signed contact for 2 hours | **yes** |

Status also shows: last heartbeat, last authenticated event, last publishing acknowledgment, first contact,
app version, member count, the expected interval (30 min), 24-hour counts (processed / ignored / duplicates /
rejected / failed) and the last rejection reason. It never shows secrets, webhook URLs, codes or payloads.

### Heartbeat behaviour (EPOCH Bridge ≥ 0.0.2)

- A heartbeat + member count is sent **immediately on install and on every upgrade** (`onAppInstall`,
  `onAppUpgrade`), every **30 minutes** by the `epoch-heartbeat` cron task, and additionally together with
  any event when the last delivered heartbeat is older than 30 minutes.
- The cron task is declared in `devvit.json`; Devvit replaces configuration-managed jobs on install and
  upgrade, so upgrades and restarts cannot multiply it. The heartbeat event id is per minute, so a heartbeat
  sent twice in one minute is recorded once.
- A heartbeat that cannot be delivered is queued in the Bridge's outbox and retried by the next scheduled run.

Other integrations: Bluesky `error` (sign-in failing) alerts; publication `error` (failed drafts) alerts.
Growth reports include Reddit members and Bluesky followers (with source and time; "unavailable" or "stale"
rather than estimates), publication delivery rates and joins through the platform-specific tracked invites.

## Troubleshooting

| Symptom | Check |
|---|---|
| `awaiting-first-contact` after installing | Devvit secrets set? (`npx devvit settings list`); Devvit logs: `npx devvit logs TheNextEpoch thenextepochai --since 1h --log-runtime` |
| `awaiting-heartbeat` / `degraded … scheduler` | Upgrade the app (0.0.2 sends one on upgrade); check logs for `scheduled heartbeat:` lines |
| `config-error … does not match` | Signing secrets differ — `sudo epoch-reddit-bridge-setup` and set `signingSecret` in Devvit |
| Events rejected: outside time window | System clock of this PC; the Bridge retries queued events with fresh timestamps |
| No notifications | `#reddit-feed` exists? flairs/ignored filters? `queued:` in status; `/reddit-admin refresh` |
| Notification for a removed post | Should not happen (removal deletes it, a removal arriving first leaves a tombstone); `/reddit-admin diagnostics` |
| Bluesky error state | `sudo epoch-admin bluesky verify`; app password revoked? run `sudo epoch-bluesky-login` |
| Draft stuck "partial" | Reddit hand-off not yet pasted, or a failed platform: `/publish status id:N`, `/publish retry id:N` |

## Testing

```sh
npm run check                                   # typecheck, lint, format, all tests, build (EPOCH)
npx vitest run tests/unit/bridge-qa.test.ts     # Bridge QA: health, notifications, comments, publishing, security
cd apps/epoch-bridge && npm run check && npm run build   # Bridge typecheck + node:test suite + bundle
```

`tests/unit/bridge-qa.test.ts` imports the Bridge's real event builders and publish handler, so Core and
Bridge are tested against each other (contract tests); `tests/unit/integrations.test.ts` asserts the protocol
file is byte-identical in both packages. All external services are mocked; the clock is deterministic.

Safe live checks: `/reddit-admin test` (signature round-trip, preview only), `/reddit-admin status`,
`/reddit-admin diagnostics filter:rejected`.

## Upgrading EPOCH Bridge

```sh
cd ~/Projects/epoch-bot/apps/epoch-bridge
npm install && npm run check && npm run build
npx devvit upload --bump patch          # private upload of the next version
npx devvit install TheNextEpoch          # upgrade the installation (triggers onAppUpgrade → heartbeat)
```

If the installed version on r/TheNextEpoch must go through review, use `npx devvit publish` (unlisted) instead
of installing an unreviewed version. Settings and secrets persist across versions.

## Recovery

- **EPOCH restart / host reboot:** on start EPOCH replays up to 500 ingest-channel messages from its saved
  cursor. Backfill works oldest first within the seven-day acceptance window and resumes on subsequent
  passes. Logs show the oldest Bridge message age, batch limits, and interrupted page fetches.
  Authenticated events are committed to a SQLite inbox and retry independently of Discord history.
  Failed applications back off and stop after eight attempts. Inbox payloads are removed when processing
  finishes or retries are exhausted.
- **Forecast cards:** the bot compares posted cards against SQLite every minute. Failed Discord edits and
  pending discussion threads are retried after five minutes.
- **Discord unavailable:** notifications wait with exponential back-off (1 → 60 min, at most 8 tries within a
  day); the Bridge queues undelivered events for 24 hours.
- **Webhook deleted/rotated:** `sudo epoch-reddit-bridge-setup` (prints the current webhook) → set
  `discordWebhookUrl` in Devvit.
- **Secret rotation:** `sudo epoch-reddit-bridge-setup --rotate`, set the new secret in Devvit, restart EPOCH,
  then remove `REDDIT_BRIDGE_SECRET_PREVIOUS` from `/etc/epoch/epoch.env` once events verify with the new one.
- **Database restore:** event and delivery receipts may be older than reality; duplicates are still prevented by
  the Bridge's own publish keys and Bluesky's deterministic record keys.

## Known limitations

- Reddit → Discord and Discord → Reddit need EPOCH Bridge to be uploaded, reviewed and installed (manual steps above).
- Direct Discord → Reddit publishing needs Reddit's limited-access External Endpoints; until then a moderator pastes a code.
- Posts made through the Bridge appear as the app account (`u/thenextepochai`), not as a person.
- Reddit statistics are limited to what Devvit exposes (member count); comment activity is only counted when enabled.
- A post first held by Reddit's filters and approved later produces no `onPostCreate` event, so it is not announced.
- A post re-approved after removal is not re-announced.
- Devvit logs are only available for 7 days and the Bridge logs only failures and scheduled runs.
- X publishing is disabled until authorized API access exists; Grivio has no publishing API.

## Community tool jobs

Migration 023 adds the guild feature switches, source watch baselines, link check receipts, community queues,
and reminder state. The usual pre-migration SQLite backup covers these tables.

- Source watches check up to five due public HTTPS text pages every ten minutes. A successful check moves that
  watch six hours forward. A starting phrase can narrow the comparison to part of a page. Watch errors and the
  last successful observation are available through `/research-tools watches`.
- Saved-link checks run every 15 minutes in batches of four and recheck each URL after seven days. A 404 or 410
  flags the link as broken. Network errors and access restrictions appear as unavailable in the curator queue.
  The suggested replacement must respond successfully before a curator can apply it.
- Community roundups run Mondays at 18:00 UTC in configured channels. A question from another channel appears
  only when the roundup audience can read its public thread.
- Message reminders run every minute. The bot rechecks current guild membership, message access, and message
  existence. If a network failure leaves DM delivery uncertain, the reminder shows that status instead of being
  resent automatically. Delivery records are retained for up to 90 days after the reminder was due.
- If partner feed delivery becomes uncertain, receiving staff can reconcile against the original channel using
  the message ID or allow another attempt after confirming that the original post is absent.

## EPOCH Radar on NixOS and Docker

Set `services.epoch.settings.radar.enabled = true;` for a NixOS installation, or `RADAR_ENABLED=true` in the container environment. Both run Radar inside the existing EPOCH process, with the SQLite database and cache on persistent state. The NixOS state directory is normally `/var/lib/epoch`. The Docker image places the cache beside `/data/epoch.db` on the data volume.

Use `epoch-check-radar --list` on NixOS or `node dist/scripts/check-radar.js --list` inside the Docker image to inspect approved source IDs. See [Radar operations](radar.md) for explicit Discord activation, rate limits, incident recovery and the artifact backup boundary.
