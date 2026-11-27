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

## Bluesky

Off by default. To enable: create an **app password** in Bluesky (Settings → Privacy and security → App
passwords), add `BLUESKY_HANDLE=thenextepochhq.bsky.social` and `BLUESKY_APP_PASSWORD=…` to
`/etc/epoch/epoch.env` (root, 0400), restart EPOCH, then `/bluesky configure enabled:true`. EPOCH drafts posts
for announcements, milestones and breakthroughs into #bot-status; nothing is posted until an administrator
presses **Approve & post**.
