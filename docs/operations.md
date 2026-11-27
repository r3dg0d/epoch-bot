# Operations (NixOS workstation deployment)

EPOCH runs as the `epoch` systemd service, defined in `/etc/nixos/workstation-flake/modules/r3dg0d-epoch.nix`.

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
| `invite <source…> [--yes]` | Permanent tracked invite per recruitment source, landing in #welcome |
| `backup` | Consistent database backup now |

Every action is written to the audit log with actor `epoch-admin`.

## Monitoring

- **Heartbeat.** EPOCH rewrites `/var/lib/epoch/heartbeat.json` every minute (time, gateway status, ping).
- **Watchdog.** `epoch-watchdog.timer` (every 5 minutes) checks the service, the heartbeat (stale > 5 min or
  gateway not ready), both local model services and the off-machine backup status. It posts to #bot-status
  through the webhook in `/etc/epoch/watchdog.env` (root, 0400) only when the set of problems changes, with a
  reminder every 6 hours while a problem persists, and once more on recovery. It never mentions anyone.

## Backups

- **Local:** nightly at 03:30 UTC and before every migration, in `/var/lib/epoch/backups` (newest 14 kept).
- **Off-machine:** `epoch-backup-offsite.timer` (04:00 UTC, catches up after downtime) copies them to the
  external SSD mounted at `/mnt/epoch-backup` (ext4, label `EPOCH-BACKUP`, automounted, never blocks boot),
  runs `PRAGMA integrity_check` on the newest copy and keeps 90 days. `config.yaml` is copied; `epoch.env`
  (secrets) never is. A missing drive or a failed check is reported by the watchdog.

**Restore:** stop EPOCH, copy the chosen `.db` from `/mnt/epoch-backup/epoch/db/` to
`/var/lib/private/epoch/epoch.db` (owner/permissions as the original), start EPOCH.

## Local models

| Unit | Model | Port | Used for |
|---|---|---|---|
| `epoch-llm-gemma` | Gemma 4 E4B (Google QAT Q4_0), llama.cpp built for this CPU | 8082 | assistant, classification, summarization, verification, briefings |
| `epoch-llm` | LFM2.5-230M | 8081 | last-resort classification |

Both run on the CPU only (the GPU stays free) at low scheduling priority. They are used only after the free
remote models (`si.localModels`, then `si.localFallback` in `/etc/epoch/config.yaml`).

## Cross-platform publishing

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
Codes are signed, single-use, limited to r/TheNextEpoch and valid for 24 hours; the Bridge reports a receipt and
EPOCH marks the draft published. Direct publishing would need Devvit's **External Endpoints** (limited access,
request form in the Devvit docs) plus `REDDIT_BRIDGE_ENDPOINT` / `REDDIT_BRIDGE_TOKEN` in `epoch.env`.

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

The heartbeat file carries each integration's state. The watchdog alerts only on `error` (e.g. Bluesky sign-in
failing) and `stale` (no Bridge heartbeat for 2 hours); `disabled`, `not-configured` and `not-installed` are
not outages. `sudo epoch-admin status` shows all states. Growth reports include Reddit members and Bluesky
followers (with source and time; "unavailable" or "stale" rather than estimates), publication delivery rates and
joins through the platform-specific tracked invites.

## Troubleshooting

| Symptom | Check |
|---|---|
| `/reddit-admin status` says not-installed | Bridge not installed or secrets not set in Devvit; Devvit logs: `npx devvit logs r/TheNextEpoch` |
| Events rejected: bad signature | Signing secrets differ — re-run `sudo epoch-reddit-bridge-setup` and set it in Devvit |
| Events rejected: outside time window | System clock of this PC; Bridge retries with fresh timestamps |
| No notifications | `#reddit-feed` exists? `/reddit-admin status`; flairs/ignored filters; `/reddit-admin refresh` |
| Bluesky error state | `sudo epoch-admin bluesky verify`; app password revoked? run `sudo epoch-bluesky-login` |
| Draft stuck "partial" | Reddit hand-off not yet pasted, or a failed platform: `/publish status id:N`, `/publish retry id:N` |

## Known limitations

- Reddit → Discord and Discord → Reddit need EPOCH Bridge to be uploaded, reviewed and installed (manual steps above).
- Direct Discord → Reddit publishing needs Reddit's limited-access External Endpoints; until then a moderator pastes a code.
- Posts made through the Bridge appear as the app account (`u/thenextepochai`), not as a person.
- Reddit statistics are limited to what Devvit exposes (member count); comment activity is only counted when enabled.
- X publishing is disabled until authorized API access exists; Grivio has no publishing API.
