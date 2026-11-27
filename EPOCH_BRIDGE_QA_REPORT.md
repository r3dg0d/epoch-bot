# EPOCH Bridge — QA Report

*27 November 2026 · EPOCH Core (NixOS) + EPOCH Bridge (Devvit app `thenextepochai`, installed v0.0.1; v0.0.2 prepared)*

## Executive summary

The Reddit → Discord path works in production and is now continuously verified: scheduled heartbeats from
r/TheNextEpoch arrived and verified at 01:00, 01:30 and 02:00 PST, and `/reddit-admin status` reports **healthy**.
The reported "not-installed" status had two causes — a status calculation that ignored authenticated events, and
the install-time heartbeat being silently ignored (and left in #bot-status) because the Discord-side integration
was still disabled when the Bridge was installed. Both are fixed and deployed.

Eight bugs were found and fixed (one of them silently dropped notifications for posts without author, flair
and text). The exposed signing secret was retired after confirming the Bridge signs with the new one.

Discord → Reddit publishing is fully tested end to end **with a mocked Reddit** (contract tests run the
Bridge's real publish handler against EPOCH's real hand-off codes and receipts). The **live** publish test is
**blocked** on a moderator action. Bridge v0.0.2 (install/upgrade heartbeat, comment fixes, moderator re-check,
dependency fix) is built and tested but **not uploaded** — that needs your authorization.

## Architecture

```text
r/TheNextEpoch ── EPOCH Bridge (Devvit: triggers, 30-min cron, mod form) ──► Discord webhook ──► #bot-status (private)
                                                                                          │
EPOCH Core (NixOS) ◄── gateway: verify HMAC-SHA256 + timestamp + subreddit, dedupe, delete ┘
   ├─► #reddit-feed notifications (View Discussion)       ├─► /reddit-admin status (health model)
   └─► publication drafts → admin approval → signed hand-off code ──► moderator pastes in "Publish EPOCH draft"
                                                                          └─► Bridge posts → signed receipt ──► EPOCH
```

Protocol: `src/reddit/protocol.ts`, byte-identical in `apps/epoch-bridge/src/server/protocol.ts` (asserted by test).
Envelope `EPOCHBRIDGE1.<ts>.<base64url JSON>.<hex HMAC-SHA256>`; publish codes `EPOCHPUB1.…`.

## Root cause of the heartbeat issue

| Step | Finding |
|---|---|
| Scheduler registration | Correct: one `*/30 * * * *` task in `devvit.json`; Devvit reschedules config-managed cron jobs on install/upgrade (cannot multiply). |
| Scheduled execution | **Works.** First run after installation at 01:00 PST; heartbeat + snapshot verified (receipts 01:00:50, 01:30:55, 02:00:57). |
| Install-time heartbeat | Sent by `onAppInstall`, but EPOCH's Reddit integration was **disabled** at that moment. `onBridgeMessage` returned early without recording or deleting, so the heartbeat counted for nothing and the raw signed messages stayed in #bot-status. On the next EPOCH restart, 3 such messages were found and rejected as outside the 15-minute window (contents unknown by design — rejected events are stored by hash only; most likely the install heartbeat and snapshot). |
| Status calculation | `bridgeState` required a heartbeat (`last_ok_at`) to consider the Bridge installed, ignoring authenticated post events — hence "not-installed" while posts were being processed. |
| v0.0.1 limitations | No heartbeat on upgrade; no retry of a missed first heartbeat until the next cron slot. |

**Resolved:** new health model counts any authenticated event as contact; messages arriving while disabled are
verified, recorded and deleted; enabling the integration re-reads recent messages; v0.0.2 sends a heartbeat on
install, on upgrade and with any event when one is overdue.

## Bugs discovered and fixed

| # | Bug | Impact | Fix |
|---|---|---|---|
| 1 | Status ignored authenticated events | False "not-installed" | `bridgeHealth()` with 7 states from signed traffic |
| 2 | Messages ignored while disabled were not recorded or deleted | Lost first heartbeat; raw signed messages left in staff channel | Verify, record as `ignored: integration disabled`, delete |
| 3 | Empty embed description threw for posts without author/flair/text | **Notification never sent** (retried, always failed) | Omit description when empty |
| 4 | Removal arriving before creation | Removed post could be announced later | Tombstone row; creation of a removed post is never announced |
| 5 | Notification retries every minute without limit | Log/API noise during Discord outages | Exponential back-off 1→60 min, max 8 attempts |
| 6 | Bridge sent spam/deleted comments; comment removals not handled | Removed comments stayed advertised (if enabled) | Bridge filters spam/deleted; `onCommentDelete` → `reddit.comment.removed`; EPOCH deletes notice |
| 7 | Comment notices linked to the post, not the comment; no rate limit | Wrong link; possible flood | Comment permalinks allowed by `safePermalink`; max 5 per 10 min |
| 8 | Comment records not pruned | Privacy policy's 90-day statement untrue | Included in `prune(90)` |

Also: publish form re-checks moderator status server-side (defence in depth); `@hono/node-server` 2.0.3 → 2.1.7
(advisory fix); quiet logging for the playtest installation's correctly rejected events; signing-key evidence for
safe secret rotation.

## Security findings

| Area | Result |
|---|---|
| HMAC-SHA256, constant-time compare | PASS — every configured key checked, no early exit |
| Timestamp window / replay | PASS — ±15 min for events, 24 h for publish codes; event-id dedupe inside the window |
| Rotation / previous secret | PASS — previous accepted only while configured; EPOCH now records which key verified (index only). Production rotation completed: previous (exposed) secret removed at 02:05 after the Bridge was confirmed on the current one |
| Subreddit allowlist | PASS — events and codes for other subreddits rejected (live: playtest subreddit events rejected every 30 min) |
| Channel/origin restriction | PASS — only webhook messages in the configured private ingest channel with the envelope prefix |
| Forged acknowledgments / unauthorized posts | PASS — receipts must be signed, match draft id + creation time, and an awaiting delivery; codes signed, single-use, subreddit-bound; form re-checks moderator |
| Input validation / size limits | PASS — strict schema (no extra fields), 1900-char envelopes, 600-char fields, Reddit-only thumbnails and permalinks |
| Mentions / Markdown | PASS — escaped; `allowedMentions: { parse: [] }` everywhere |
| Data at rest | PASS — no Reddit text stored; rejected events by hash; secrets only in `/etc/epoch/epoch.env` (0400) and Devvit secrets |
| Dependency audit | Core: 0 vulnerabilities. Bridge: 6 remaining (2 high: `isomorphic-git`, `tmp`) — all inside Reddit's `devvit` CLI tool chain, not in the server bundle (verified: 0 references in `dist/server/index.cjs`); cannot be fixed without Reddit updating the CLI |
| DoS by repeated events | Mitigated — duplicates are one row update; forged events need the webhook URL and still fail signature checks; Discord rate-limits the webhook. No per-minute ingest cap (low risk) |

Finding requiring your action: the Bluesky app password and the original Reddit signing secret were pasted in chat
earlier. The signing secret is now retired; **the Bluesky app password should still be revoked and replaced.**

## Tests executed

- **EPOCH Core automated:** 401 tests / 19 files — **401 passed, 0 failed** (`npx vitest run`), plus typecheck, ESLint,
  Prettier and production build (`npm run check`, run by `epoch-deploy` before each of three deployments).
  New this round: `tests/unit/bridge-qa.test.ts` (48 tests, including contract tests that load the Bridge's real
  `events.ts` and `publish.ts`).
- **EPOCH Bridge automated:** 6 tests (node:test) — **6 passed**; `tsc` clean; `vite build` OK; `devvit.json`
  validated with Devvit's own parser.
- **Dependency audits:** `npm audit` (Core, Bridge).
- **Live production checks:** listed in the matrix (L-rows).

## Test matrix

| Component | Test | Expected result | Actual result | Status | Evidence |
|---|---|---|---|---|---|
| Health | Authenticated event before first heartbeat | `awaiting-heartbeat`, not "not-installed" | as expected | PASS | bridge-qa "reports a connected Bridge…" |
| Health | Heartbeat → healthy; ageing → degraded → offline; recovery | state transitions | as expected | PASS | bridge-qa "turns healthy…" |
| Health | Events but no heartbeat > 45 min | `degraded` (scheduler) | as expected | PASS | bridge-qa |
| Health | Missing / mismatched secret | `config-error` | as expected | PASS | bridge-qa |
| Health | Messages while disabled | recorded, deleted, no action; enabling shows true state | as expected | PASS | bridge-qa, integrations |
| Health | Feed channel missing; duplicate counting | `degraded`; duplicates counted | as expected | PASS | bridge-qa |
| R→D | Text / link / image / video posts | notice with correct link and thumbnail rules | as expected | PASS | bridge-qa (4 cases) |
| R→D | Unicode/emoji, long titles, Markdown | preserved / truncated ≤256 / escaped | as expected | PASS | bridge-qa |
| R→D | Missing optional fields | notice still sent | **failed before fix (bug 3)**, passes after | PASS | bridge-qa |
| R→D | Flair filter, ignored accounts, AutoModerator | ignored | as expected | PASS | bridge-qa |
| R→D | Spam-flagged / deleted posts | not sent by Bridge | as expected | PASS | bridge-qa, bridge.test |
| R→D | Removal / disapproval | notice deleted | as expected | PASS | bridge-qa |
| R→D | Removal before creation | never announced | **failed before fix (bug 4)**, passes after | PASS | bridge-qa |
| R→D | Duplicate events | one notice | as expected | PASS | bridge-qa |
| R→D | Burst pacing | queued in order | as expected | PASS | bridge-qa |
| R→D | Discord API errors / unreachable channel | bounded back-off, sent once | as expected | PASS | bridge-qa |
| R→D | Database failure mid-ingest | message kept, later processed | as expected | PASS | bridge-qa |
| R→D | Bot restart with queued notices | sent by new process | as expected | PASS | bridge-qa |
| R→D | Mention injection (@everyone, `<@id>`) | inert | as expected | PASS | bridge-qa, integrations |
| Webhook | Bridge delivery: only discord.com webhooks, mentions off, 429 retry, 404 not retried | as described | as expected | PASS | bridge.test |
| Comments | Off by default (both sides) | ignored | as expected | PASS | bridge-qa |
| Comments | Delivery with comment link, dedupe, removal deletes notice | as described | as expected | PASS | bridge-qa |
| Comments | Ignored accounts, spam, unknown post, burst limit 5/10 min | as described | as expected | PASS | bridge-qa |
| Comments | Mentions from content/author | inert | as expected | PASS | bridge-qa |
| D→R | Approve → code → Bridge publish → receipt → draft published, URL/id recorded | as described | as expected (mocked Reddit) | PASS | bridge-qa "publishes an approved draft once…" |
| D→R | Code reuse | existing post, no second post; duplicate receipt ignored | as expected | PASS | bridge-qa |
| D→R | Expired / malformed / forged / wrong-subreddit codes | rejected, nothing posted | as expected | PASS | bridge-qa, bridge.test |
| D→R | Previous-secret code during rotation only | accepted only with previous configured | as expected | PASS | bridge-qa |
| D→R | Unapproved / discarded drafts | no code; approval refused | as expected | PASS | bridge-qa |
| D→R | Concurrent submissions | exactly one post | as expected | PASS | bridge-qa, bridge.test |
| D→R | Reddit failure → failed receipt → retry | marked failed; lock released; retry posts once | as expected | PASS | bridge-qa, bridge.test |
| D→R | Missing flair | posts without flair | as expected | PASS | bridge-qa |
| D→R | Forged / mismatched / foreign receipts | ignored or rejected | as expected | PASS | bridge-qa |
| D→R | Delayed acknowledgment, restart | stays awaiting, not "stuck" | as expected | PASS | bridge-qa |
| D→R | Unauthorized moderator (form) | refused | implemented; not executable outside Devvit | NOT TESTED | code: `isModerator()` |
| D→R | External endpoint | not enabled, not declared | as expected | PASS | bridge-qa contract |
| Security | Ingest channel / webhook / prefix restriction | only private channel webhooks | as expected | PASS | bridge-qa |
| Security | Replay, oversize, stale | rejected | as expected | PASS | bridge-qa |
| Security | Permalink injection | rejected | as expected | PASS | bridge-qa |
| Security | No Reddit text stored; retention 90 days | as stated in privacy policy | **comments not pruned before fix (bug 8)**, passes after | PASS | bridge-qa |
| Scheduler | One cron task; install + upgrade triggers; heartbeat-due timing | as described | as expected | PASS | bridge-qa contract, bridge.test |
| Migration | 012 applied (tests and production, after backup) | schema v12 | as expected | PASS | `epoch-admin status`: schema v12 |
| L1 | Live scheduled heartbeats from r/TheNextEpoch | verified receipts every 30 min | 01:00:50, 01:30:55, 02:00:57 processed | PASS | `reddit_events` receipts |
| L2 | Live community snapshot | member count recorded | processed with each heartbeat | PASS | receipts |
| L3 | Live status after deploy | `healthy` | `healthy — Heartbeat 1 min ago` | PASS | `epoch-admin status` |
| L4 | Live signing key evidence | Bridge on current secret | `current` | PASS | `epoch-admin status` |
| L5 | Live previous-secret retirement | events still verify with one key | 02:30:51 heartbeat + snapshot processed with the single current secret | PASS | addendum |
| L6 | Live playtest-subreddit events | rejected as wrong subreddit | rejected every 30 min | PASS | receipts |
| L7 | Live Reddit → Discord post notice | notice in #reddit-feed | processed 00:42 (verified by owner) | PASS | receipt + owner report |
| L8 | Live removal synchronization | notice deleted | processed 00:43 (verified by owner) | PASS | receipt + owner report |
| L9 | Watchdog | healthy, no excessive alerts; alerts on offline/config-error only | healthy | PASS | `epoch-watchdog` run |
| L10 | Role hierarchy | unchanged | byte-identical to pre-work snapshot | PASS | roles comparison |
| L11 | Deploy + rollback tooling | checks, health check | 3 deploys, all healthy | PASS | `epoch-deploy` output |
| L12 | Live install/upgrade heartbeat (v0.0.2) | heartbeat within seconds of upgrade | v0.0.2 not uploaded | BLOCKED | needs authorization |
| L13 | Live Discord → Reddit publish with hand-off code | test post, receipt, draft published | needs moderator in Reddit UI | BLOCKED | manual action |
| L14 | Live comment notifications | — | intentionally not enabled in production | NOT TESTED | covered by isolated tests |
| L15 | Host reboot | services start, Bridge reconnects | not performed (production host) | NOT TESTED | units `wantedBy multi-user` |

## Remaining limitations

- Live publishing (L13) and the v0.0.2 upgrade (L12) are blocked on your actions.
- A post first held by Reddit's filters and approved later produces no `onPostCreate`, so it is not announced; a
  post re-approved after removal is not re-announced.
- The playtest installation (`r/thenextepochai_dev`) shares the global secrets and sends heartbeats that are
  rejected every 30 minutes (harmless, recorded; can be stopped by uninstalling the app there).
- Devvit logs show only failures/scheduled-run lines and are kept 7 days.
- Bridge dev-tool advisories (Reddit CLI) remain until Reddit updates the CLI.

## Deployment status

EPOCH Core deployed three times with `sudo epoch-deploy` (checks → backup → migration 012 → health check):
schema v12, 58 commands, provisioning drift 0, watchdog healthy, Reddit `healthy`. Watchdog now alerts on
`offline` and `config-error`. EPOCH Bridge v0.0.2 built and tested locally; installed version remains v0.0.1.

## Manual actions required

1. **Authorize and run the Bridge upgrade** (from `apps/epoch-bridge`): `npx devvit upload --bump patch`, then
   `npx devvit install TheNextEpoch` (or `npx devvit publish` if the installed version must be reviewed). After the
   upgrade, `/reddit-admin status` should show a heartbeat within a minute.
2. **Live publishing test:** in Discord run `/reddit-admin draft title:"[TEST] EPOCH Bridge publishing check" body:"Test post — will be deleted."`,
   approve it on the review card, press **Reddit hand-off code**, and in r/TheNextEpoch → Mod Tools →
   **Publish EPOCH draft** paste the code. Then paste it once more (should say "Already published"), check
   `/publish status`, and delete the test post.
3. **Revoke and replace the Bluesky app password** (`sudo epoch-bluesky-login`).
4. Optional: uninstall the app from `r/thenextepochai_dev` to stop its rejected heartbeats.

## Rollback

- **EPOCH Core:** `sudo nixos-rebuild switch --rollback` (previous generation), or restore
  `/var/lib/epoch/backups/epoch-2026-11-27T09-02-33-910Z.db` (pre-migration-012) with EPOCH stopped.
  Migration 012 is additive; the old code ignores the new columns/table.
- **Git:** the changes are in local commits; `git revert` them individually.
- **EPOCH Bridge:** `npx devvit install TheNextEpoch thenextepochai@0.0.1` reinstalls the previous version.
- **Signing secret:** the Bridge's current secret is the only one configured; if needed, run
  `sudo epoch-reddit-bridge-setup --rotate` and set the new value in Devvit.

## Production readiness

**Reddit → Discord: production-ready** (verified live, monitored, recoverable).
**Discord → Reddit: ready pending one live moderator test** (fully tested against the real Bridge code with a
mocked Reddit). **Bridge v0.0.2 recommended** before relying on fast first-contact after upgrades.

## Final summary

| Item | Result |
|---|---|
| Automated tests executed | 409 (403 Core + 6 Bridge) |
| Passed / failed | 409 / 0 |
| Live checks | 11 PASS (L1–L11), 2 BLOCKED (L12, L13), 2 NOT TESTED by design (L14, L15) |
| Bugs fixed | 8 (+ dependency advisory fix, moderator re-check, rotation evidence) |
| Heartbeat problem resolved | **Yes** |
| Reddit → Discord verified | **Yes** (live) |
| Removal synchronization verified | **Yes** (live + tests) |
| Discord → Reddit publishing verified | **Mocked end to end only** — live test blocked on moderator action |
| Ready for production | Reddit → Discord **yes**; publishing **after the live test** |

## Addendum — L5 (previous secret retired)

The exposed previous signing secret was removed from `/etc/epoch/epoch.env` at 02:05 PST (EPOCH restarted;
file kept 0400 root). The next scheduled heartbeat and snapshot (02:30:51) verified with the single remaining
secret; `epoch-admin status` reports `reddit healthy` and `Bridge signs with the current secret`. **PASS.**

## Addendum — bump reminders (found during this QA round)

No DISBOARD bump had ever been recorded, so no reminder was ever scheduled. Cause: Discord delivers slash-command
replies with `webhook_id` set to the replying application's ID, and EPOCH's "ignore webhook messages" guard
discarded every genuine DISBOARD reply. Fixed (accept `webhook_id === author id`, still reject foreign
webhooks), bumps are timestamped with the reply time, and missed bumps are recovered quietly from #bump history
at start-up and by `/promotion repair`. Live: 3 missed bumps recovered (17:20, 22:04, 02:03 PST, all attributed);
older cycles superseded without sending; next reminder scheduled for 04:03 PST. Commit `50f5999`.
