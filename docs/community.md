# Community growth & utilities

EPOCH's community system: the **◈ UTILITIES** category, compliant server-directory promotion, bump
reminders and leaderboards, recruitment attribution, growth analytics, the EPOCH Assistant channel, and
partnerships. Code: `src/community/`, `src/commands/{promotion,growth,partnership,community}.ts`,
`src/initialization/utilityTemplates.ts`, migration `migrations/008_community.sql`.

## Contents

- [Channels and roles](#channels-and-roles)
- [Directory compliance](#directory-compliance)
- [Promotion: detection, reminders, dashboard](#promotion)
- [Recruitment attribution](#recruitment-attribution)
- [Growth analytics](#growth-analytics)
- [EPOCH Assistant](#epoch-assistant)
- [Partnerships](#partnerships)
- [Official platforms, listings and announcements](#official-platforms-listings-and-announcements)
- [Setup and initialization](#setup-and-initialization)
- [Commands](#commands)
- [Database](#database)
- [Security](#security)
- [Known limitations](#known-limitations)
- [Manual administrator actions](#manual-administrator-actions)

## Channels and roles

| Channel | Access profile | Purpose |
|---|---|---|
| `#bump` | `utility` · 5 s slowmode | Manual directory bumps, reminders, the live dashboard |
| `#bot-commands` | `utility` · 3 s slowmode | Nonessential public bot commands |
| `#epoch-assistant` | `utility` · 10 s slowmode | Talking to EPOCH (mention/reply; threads keep their own context) |
| `#server-partnerships` | `verified-readonly` | Official partnership announcements and the application panel |

`utility`: @everyone cannot see the channel; Verified members can read, send, react and use application
commands, but cannot create threads, upload files or mention @everyone; Restricted members cannot send;
staff (Founder/Administrator/Moderator) can manage messages; DISBOARD and Top.gg (when present) get a member
overwrite so they can answer `/bump` and `/vote`. The category is created directly above ◈ ADMINISTRATION.

Roles:

- **Bump Reminder** (notification group, no permissions) — opt-in via the dashboard button,
  `/promotion subscribe`, or the notifications menu in #roles.
- **Community Supporter / Community Advocate / Epoch Ambassador** (recognition group, no permissions,
  never hoisted) — only created when `/promotion configure milestone-roles:true` is set; thresholds default
  to 10 / 50 / 100 verified bumps. **Disabled by default** until administrators confirm the directories allow
  it.

## Directory compliance

Every built-in provider records what its official documentation says, checked on 2026-11-26:

| Provider | Method | Cooldown | Status | EPOCH does |
|---|---|---|---|---|
| DISBOARD | members run DISBOARD's `/bump` | 2 h | verified · enabled | observes DISBOARD's public success reply, reminds, counts |
| Top.gg | personal website / `/vote` vote | 12 h per listing | verified · disabled | listing registry, manual records |
| Discord.me | website bump by listing team | fixed 6 h windows | verified · disabled | listing registry, manual records |
| Discadia, DiscordServers, Discords.com, DiscoListing, DiscordHome | — | unknown | **unverified** · disabled | listing registry only |

Current official rules for the five unverified directories could not be confirmed from their own
documentation, so they have no cooldown, no reminders and no detection. An administrator who reviews a
provider's rules can mark it with `/promotion configure provider:<key> policy-verified:true`, set
`cooldown-minutes`, and enable it.

EPOCH **never** executes or simulates `/bump`, uses user tokens or self-bots, automates the Discord client,
circumvents cooldowns, generates votes, or solves verification challenges. There is no `/bump` command in
EPOCH (a test enforces this), no button that runs a directory command, and no reward for voting.

## Promotion

### Detection (`classifyReply`)

On `messageCreate`/`messageUpdate` from bots, EPOCH checks, in order:

1. the author is the provider's configured bot user (`302050872383242240` for DISBOARD), is a bot, and is not
   a webhook (webhooks can imitate names, not user IDs);
2. the message is in a guild (and in `DISCORD_GUILD_ID` when configured);
3. it is a slash-command response (`interactionMetadata.type === ApplicationCommand`) to `/bump` when Discord
   names the command;
4. a cooldown reply ("Please wait another N minutes") is **ignored**; only an explicit success indicator
   ("Bump done", or DISBOARD's bump image) counts;
5. the member is taken only from `interactionMetadata.user` — never from mentions or text. Missing metadata
   → the bump is recorded **without** a member.

Each success is inserted with its Discord message ID under `UNIQUE (guild, provider, event_id)`, so duplicate
gateway events, edits and restarts count once. Administrators record promotions EPOCH cannot observe with
`/promotion record`.

### Reminders

A recorded promotion supersedes the previous cycle and schedules one reminder at
`event time + provider cooldown` (`promotion_reminders`, `UNIQUE (guild, provider, cycle)`). A per-minute
scheduler job claims each due reminder with a compare-and-set before sending, so overlapping ticks and
restarts cannot double-send. Rules (`/promotion configure`): reminders on/off, mention the Bump Reminder role on
the first reminder only (never @everyone/@here — `allowedMentions` allows only that role), quiet hours
(community time zone, `America/Los_Angeles`), optional follow-ups, maximum messages per 24 h, custom text,
and cleanup of EPOCH's previous reminder after the next bump. On start-up `ensureReminders` recreates a
missing reminder for the latest cycle.

### Dashboard and leaderboard

One persistent dashboard in #bump (`promotion_dashboards`): availability, last/next bump with relative
timestamps, totals (all-time/week/month), top contributors, approved listings, subscriber count, and buttons
(Remind me · Stop reminders · How to bump · Leaderboard · My statistics · Server listings). It is edited in
place only when its content changes, re-pinned when recreated, recreated after deletion (gateway event, or the
start-up existence check), and refreshed every minute so availability flips on time.

Leaderboards (daily/weekly/monthly/all-time, calendar periods in the community time zone) count only
attributed bumps; ties go to whoever reached the count first. Unattributed bumps are shown as a total.

## Recruitment attribution

EPOCH stores every invite's use count (`recruitment_invites`, refreshed at start-up, on invite create/delete and
on joins). On each join it re-reads the invites (Manage Server) and compares:

- exactly one invite rose by exactly one → `exact` (attributed to that invite's source);
- only the vanity URL rose by one → `vanity`;
- anything else — two or more uses since the last check (simultaneous joins), a deleted/expired invite,
  unreadable invites — → `unknown`. EPOCH never guesses.

Sources (DISBOARD, Top.gg, Discadia, Discord.me, DiscordServers, Reddit, X, YouTube, Forums, Community
partnerships, Personal invitations, Official website, Other, plus custom ones) are assigned with
`/recruitment create` (EPOCH creates a permanent invite through the API) or `/recruitment register`.
Verification completion is recorded when the Verified role is granted; departures when members leave.
Per-member join rows keep only times and the invite, and are pruned after `retentionDays` (default 180);
daily aggregates are kept.

## Growth analytics

A daily job (`community:daily`, 00:05 community time) writes an aggregate snapshot (members, verified,
joins, departures, verifications, bumps), prunes old join rows, and publishes the reports that are due —
yesterday's summary, last week's report (Mondays), last month's report (the 1st) — to the private report
channel (default `#bot-status`). `growth_reports` is `UNIQUE (guild, period, start)` so each report posts
once; periods that began before tracking started are skipped rather than reported as zero.

Member-count milestones (25 … 10,000, configurable) are recorded in `community_milestones`. The first check on
a server records already-passed thresholds silently; each later milestone is announced once to staff, and
optionally in #announcements (`/growth configure public-milestones:true`).

## EPOCH Assistant

- **Activation:** mention @EPOCH or reply to EPOCH in #epoch-assistant or its threads; `/ask`, `/explain`,
  `/summarize`, `/debate`, `/forecast` anywhere the SI allowlist permits; optional conversational mode
  (`/community configure assistant-conversational:true`). Existing `/research` subcommands cover archive
  search (`/research search`, `/research query`, `/research sources`); `/epoch help` explains everything.
- **Context:** the member's message, the EPOCH message being replied to (same channel only), and up to three
  **public** Intelligence Network archive records (published/archived only; never items under review). All are
  wrapped as untrusted data. Stored per-thread history is used only when `/config si history` is enabled.
- **Evidence labels:** the persona requires classifying claims as established evidence · peer-reviewed
  research · preliminary findings · expert opinion · hypothesis · prediction · speculation, citing archive
  records only as `[EIN-<id>]`, never inventing sources, and never claiming consciousness, superintelligence
  or capabilities it lacks.
- **Infrastructure:** unchanged and reused — the SI gateway's model routing, fallback chain (free OpenRouter
  models → local llama.cpp LFM2.5-230M on CPU), zero-cost verification, request budgets, spend budgets, circuit
  breakers and the `si_usage` ledger (cost tracking). New admission control in front of it: per-member daily
  budget (40), server-wide hourly ceiling (120), concurrency limit (2) with a bounded queue (6). The existing
  per-member hourly limit, input limit and opt-out still apply.
- **Isolation:** the model has no tools. Its output is sanitised (no mentions) and posted with mentions
  disabled. It cannot reach moderation, roles, configuration, other channels, credentials or the shell.

## Partnerships

1. A member presses **Apply for partnership** (or `/partnership apply`). Step 1 modal: name, invite, member
   count, topics, description; step 2 (after **Continue**, via a single-use token bound to the applicant):
   contact, reason, proposed collaboration, additional information.
2. EPOCH validates the fields, accepts only `discord.gg`/`discord.com/invite` links, resolves the invite through
   Discord's invite API (`GET /invites/{code}` — this never joins the server), rejects invites to The Next Epoch
   itself and duplicates of open applications, rate-limits applicants (2 per 30 days), stores the application
   and forwards it to the private review channel (default `#staff-chat`) with review buttons.
3. Staff (moderator+) mark it under review, approve, or reject (with a private reason). Every transition is a
   compare-and-set on the status, recorded in `partnership_audit_log` and `audit_log`.
4. Approval creates the partnership and publishes one announcement in #server-partnerships (name,
   description, shared interests, collaboration, invite, partnership date). `/partnership update` edits it in
   place; suspension and termination delete it; reinstatement republishes it.

Statuses: pending → under-review → approved → active ⇄ suspended → terminated; rejected can be reopened for
review. EPOCH never messages other servers or their members.

## Official platforms, listings and announcements

**Social registry** (`social_platforms`, migration 009). Every official link EPOCH shows — `/socials`, `/support`,
the community-expansion announcement — comes from this table; no URL is hard-coded. Each platform has a key,
display name, https URL, button label, description, emoji/mark, category (`community`, `social`, `directory`,
`resource`), display order and an enabled flag. Well-known keys are pinned to their real hosts (`reddit`/`wiki` →
reddit.com, `x` → x.com/twitter.com, `bluesky` → bsky.app, `grivio` → griv.io, `discord` → discord.gg/discord.com),
so a typo or look-alike domain is refused. Every change bumps the per-guild registry version (`social_registry`).

**Listing registry.** The existing directory providers (`promotion_providers` + `promotion_listings`) are the listing
registry: platform, website, listing URL, vote URL, the directory bot's user ID, its documented bump command and
cooldown, enabled state and a description. `public` controls whether a listing appears in `/listings`, `/support`
and announcements. Built-ins include every listing bot in the server (DISBOARD, Top.gg, DS.ME/Discord.me,
DiscordServers, DH Bump/DiscordHome, Discadia, TDL, DiscoListing, Disradar) plus Discords.com. Commands and
cooldowns are shown only for directories whose policy was verified; for the rest EPOCH shows the listing (and its
bot) without inventing instructions. Reminders stay off unless the policy is verified (see *Directory compliance*).

**Managed announcement** (`community_announcements`). `/socials-admin announce` posts the community-expansion
announcement in #announcements: coordinated embeds (champagne-gold accent, server icon as thumbnail, EPOCH footer,
publication timestamp) and link buttons only — Reddit, X, Bluesky, Grivio; Wiki, Invite a Friend, Server Listings
(→ #bump). It never mentions anyone (`allowedMentions: { parse: [] }`). One active announcement per guild: a second
`announce` is refused while the first exists, `refresh` edits it in place from the current registry, and
`announce publish-new:true` is the explicit option for a new post. A deleted message retires its record
automatically.

| Command | Level | Purpose |
|---|---|---|
| `/socials` · `/listings` · `/support` | member | Official platforms · server listings · how to help (private replies) |
| `/socials-admin announce [publish-new]` · `preview` · `refresh` | admin | Publish, preview privately, update in place |
| `/socials-admin add` · `edit` · `remove` · `list` | admin | Manage platforms (validated https URLs) |
| `/listings-admin add` · `edit [clear]` · `remove` · `list` | admin | Manage listings (built-ins are hidden, not deleted) |

## Setup and initialization

`/setup utilities | promotion | assistant | partnerships | growth` (and `/community setup`) show a preview —
categories, channels and roles to create, resources reused (adopted by name) or updated, permissions, commands,
dashboards and guides, migration status, missing EPOCH permissions, conflicts (e.g. DISBOARD not in the server,
a same-named channel outside the registry) — and apply only after an administrator confirms. Only resources in
the scope are touched; nothing is deleted. After provisioning it seeds providers and sources, publishes or
updates the channel guides, posts the dashboard, takes the invite baseline and first snapshot, and schedules the
daily job. Re-running is safe.

`/setup run` and `/setup repair` include UTILITIES too (all presets list it). `/initialize` has a versioned,
pinned guide for each utility channel: **HELP ADVANCE THE NEXT EPOCH**, **EPOCH UTILITIES**, **EPOCH
INTELLIGENCE INTERFACE** (with the example prompts) and **COMMUNITY PARTNERSHIPS** (with the apply button);
the #roles menu (version 3) gains the Bump Reminder option. Repeated initialization edits messages in place.

## Commands

Levels are enforced server-side (`src/security/authz.ts`). Full option lists: [commands.md](commands.md).

### /promotion

| Command | Level | Use |
|---|---|---|
| `/promotion status` | member | Ready now, or when the next bump opens |
| `/promotion listings` | member | Approved directory listings (admins also see drafts and policy state) |
| `/promotion leaderboard [period]` | member | Contributors today / this week / this month / all time |
| `/promotion stats [member]` | member | Your (or a member's) contribution statistics |
| `/promotion subscribe` · `unsubscribe` | member | Toggle the Bump Reminder role |
| `/promotion help` | member | How to bump and the rules |
| `/promotion setup` · `dashboard` · `repair` | admin | Seed providers, recover reminders, post/restore the dashboard |
| `/promotion configure …` | admin | Reminder rules; with `provider:` also cooldown, reminders, policy review, listing URL/status/notes/source |
| `/promotion provider-add …` | admin | Register another directory (disabled until its policy is verified) |
| `/promotion provider-remove` · `provider-enable` · `provider-disable` | admin | Manage directories (built-ins can only be disabled) |
| `/promotion record provider [member] [minutes-ago] [note]` | admin | Record a manual promotion EPOCH could not observe |
| `/promotion export` | admin | CSV of promotion events and listings |

### /growth and /recruitment

| Command | Level | Use |
|---|---|---|
| `/growth overview` | moderator | Members, 1/7/30-day joins, departures, verification, top sources |
| `/growth daily` · `weekly` · `monthly` | moderator | Report for the previous complete period |
| `/growth sources [days]` · `retention` · `milestones` | moderator | Source comparison, aggregate 7/30-day retention, milestones |
| `/growth configure …` | admin | Reports on/off, report channel, milestones, public milestones, retention days |
| `/growth report period` · `export` · `repair` | admin | Publish now, CSV of snapshots, re-sync/snapshot/schedule |
| `/recruitment sources [add-key add-label]` · `stats` | moderator (adding: admin) | Sources and tracked invites |
| `/recruitment create source [channel]` · `register code source` · `disable code` · `export` | admin | Manage attributed invites |

### /partnership

| Command | Level | Use |
|---|---|---|
| `/partnership apply` · `list` · `info id` · `status` | member | Apply, see partners, follow your applications |
| `/partnership review [id]` · `dashboard` | moderator | Open applications / one application with history |
| `/partnership approve` · `reject` · `suspend` · `terminate id [note]` | moderator | Decisions (also available as buttons) |
| `/partnership update id …` | moderator | Edit public details and the announcement |
| `/partnership export` | admin | CSV of applications (no contact details) |

### /community and others

| Command | Level | Use |
|---|---|---|
| `/community dashboard` | admin | Members, growth, promotion, listings, partnerships, assistant usage and inference routes, scheduled reminders, warnings — with section buttons |
| `/community setup` · `status` · `repair` · `export` | admin | Provision, health check, restore dashboards/guides/announcements, JSON export (aggregate only) |
| `/community configure …` | admin | #bot-commands redirect and cleanup, assistant limits and mode, partnership intake |
| `/setup utilities` · `promotion` · `assistant` · `partnerships` · `growth` | admin | Scoped preview → confirm |
| `/epoch help` | member | How to use EPOCH |

`#bot-commands` redirect (on by default; staff exempt): `/stats`, `/profile`, `/topic random`,
`/epoch statistics`, `/intelligence latest`, `/research latest|search|related` and the public `/promotion`
views are answered with a private link to the channel they belong in. Moderation, verification, reporting,
assistant and context-sensitive commands are never redirected. Optional cleanup deletes only EPOCH's own
public replies in #bot-commands after N seconds.

## Database

Migration `008_community.sql` adds `promotion_providers`, `promotion_listings`, `promotion_events`,
`promotion_reminders`, `promotion_subscriptions`, `promotion_dashboards`, `contribution_milestones`,
`recruitment_sources`, `recruitment_invites`, `recruitment_events`, `growth_snapshots`, `growth_reports`,
`community_milestones`, `partnership_applications`, `partnerships`, `partnership_audit_log` (foreign keys,
indexes, unique event IDs). The requested `assistant_sessions/usage/budgets` and `utility_channel_registry`
map onto existing tables (`si_history`, `si_usage`, guild settings, `managed_resources` + `init_messages`);
`community_contributions` is derived from attributed `promotion_events`.

Every migration runs in a transaction. **Before applying pending migrations EPOCH writes a full backup**
(`backups/epoch-<timestamp>.db`). Rollback: stop EPOCH (`systemctl stop epoch`), copy that backup over
`/var/lib/epoch/epoch.db` (remove the `-wal`/`-shm` files), and deploy the previous release.

## Security

Server-side authorisation on every command, button and modal (fresh member fetch); single-use, user-bound
tokens for confirmations and the partnership draft; compare-and-set state transitions; rate limits on buttons,
subscriptions, applications and commands; mention sanitisation (`allowedMentions` explicit everywhere, only
the opt-in role can be pinged); `https:`-only URLs for listings; Discord-only invite hosts; CSV exports
neutralise spreadsheet formulas; no secrets, member contact details or private staff text in public output or
exports; official Discord APIs only.

## Known limitations

- Bump detection depends on DISBOARD's reply format ("Bump done" / bump image) and on Discord sending
  interaction metadata. A localised or redesigned reply is ignored (never miscounted) until the patterns are
  updated; use `/promotion record` meanwhile.
- Top.gg votes and Discord.me bumps happen on websites EPOCH cannot observe; they are recorded manually.
- Invite attribution is approximate by nature: simultaneous joins and deleted invites become `unknown`.
- Scheduled #bot-commands cleanup is in memory; replies pending deletion during a restart stay.
- Third-party bots other than DISBOARD/Top.gg cannot see the utility channels until staff allow them (below).

## Manual administrator actions

1. Run `/setup utilities` and confirm (creates the category, channels and Bump Reminder role, posts guides and
   the dashboard, and republishes the #roles menu with the Bump Reminder option).
2. Make sure DISBOARD is in the server (add it from disboard.org yourself); EPOCH never invites bots.
3. Set each real listing: `/promotion configure provider:disboard listing-url:<url> listing-status:approved`
   (only you can mark a listing approved), and likewise for other directories you join.
4. Review the unverified directories' current rules before enabling them (`policy-verified:true`,
   `cooldown-minutes`, `provider-enable`).
5. For other bots that should answer in #bot-commands: add a channel permission overwrite for that bot, and
   restrict its commands to #bot-commands in *Server Settings → Integrations → <bot> → Command permissions*
   (Discord's official per-command permissions; EPOCH cannot change other applications' commands).
6. Create recruitment invites per source (`/recruitment create`) and use them on each platform.
7. Decide whether honorary contribution roles comply with the directories' policies before
   `/promotion configure milestone-roles:true`.
