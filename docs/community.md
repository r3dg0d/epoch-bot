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
the community-expansion announcement — comes from this table. Each platform has a key,
display name, https URL, button label, description, emoji/mark, category (`community`, `social`, `directory`,
`resource`), display order and an enabled flag. Well-known keys are pinned to their real hosts (`reddit`/`wiki` →
reddit.com, `x` → x.com/twitter.com, `bluesky` → bsky.app, `youtube` → youtube.com, `grivio` → griv.io, `discord` → discord.gg/discord.com),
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
publication timestamp) and link buttons only — Reddit, X, Bluesky, YouTube; Wiki, Invite a Friend, Server Listings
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

Migration 031 adds [The Next Epoch YouTube channel](https://www.youtube.com/@TheNextEpochHQ) and disables the
legacy Grivio social entry for The Next Epoch guild only. It preserves the separate listing registry,
other platforms, and the original announcement record. After deployment, use the existing
`/socials-admin refresh` action to edit the managed announcement in place without pinging members.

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


## Observatory and research participation

- Use `/observatory follow` to follow a technology or forecast question. Open `/observatory following` for updates
  since your last visit, or add `days:7 page:2` to browse recent history. The **Follow** button on an open forecast
  adds that question to your feed. Weekly DMs are off until you enable `/observatory digest enabled:true`.
- Use `/predict propose` to suggest a yes/no question with a closing date, criteria, and public resolution source.
  Moderators can refine, approve, or decline its review card. If the staff channel is unavailable, moderators
  can retrieve the proposal with `/predict proposals` and `/predict proposal`.
- Curators can use **Add evidence** or `/predict evidence` to attach a library item to an open question. Its
  discussion thread receives the source link, evidence label, and the curator's explanation when the thread is
  available. EPOCH also links selected published sources when they share a tracker and specific resolution
  criteria terms. Automated links are capped at one per question per day and explain the match.
- Moderators use `/predict inbox` to review closed questions oldest first. Select a question for the original
  criteria, designated source, and evidence linked before or after close. Curators can add evidence while a
  ruling is pending. Moderators record the ruling with `/predict resolve` or `/predict annul`.
- Use `/predict postmortem` after resolution to see the outcome, deciding source, changes in the community median,
  and linked evidence. `/predict scorecard` shows your private calibration once you have at least three resolved
  forecasts.
- Nominate a paper with `/reading-club nominate`. Curators can select it with `/reading-club open`, which starts
  a discussion in the managed **research-papers** channel or forum and includes the source, a reading guide,
  and prompts. See active discussions and nominations with `/reading-club list`.
- `/reading-club join` adds you to a club's discussion thread (now, or when it opens); `/reading-club leave` removes
  you. Curators schedule a meeting with `/reading-club schedule when:"2026-12-10 18:00"` (UTC) or `when:3d`: EPOCH
  creates a Discord event linked to the thread, so members get Discord's own reminder by marking it Interested.
- **Related items** and `/research related` rank available library items by shared events, trackers, title
  terms, and topics. Each result identifies the reason it appears. `/research saved` shows correction and
  retraction flags, and `/research alerts enabled:true` adds those updates to the weekly DM.

## Research and forecast tools

| Task | Commands |
| --- | --- |
| Check forecast criteria for measurable thresholds, conflicting deadlines, and unstable sources | Run `/predict checkup` before submitting. `/predict propose` shows the author the suggested clarifications and adds the same checks to the moderator review card. Use `/predict my-proposal` to revise a pending proposal. |
| Monitor a project page, schedule, or release log | Curators use `/research-tools watch` to choose a public HTTPS page, alert channel, and optional starting phrase. The first successful fetch records a baseline. Alerts include the changed text and both observation times. Use `watches` to check status and `unwatch` to remove it. |
| Share a public Observatory snapshot | Moderators use `/research-tools snapshot` with tracker slugs, resolved forecast IDs, or both. Review the private HTML attachment, then share the file or host it as a static page. |
| Try archived forecasts | Use `/forecast-practice next`, then `/forecast-practice answer` to reveal the outcome, deciding source, and your Brier score. `/forecast-practice scores` shows your practice average. |
| Prioritize research coverage | Curators use `/research-tools coverage` to see quiet topics and trackers, single-source topics, and items without identified primary evidence. Use the topic and tracker cursors to continue through the results. |
| Repair saved research links | EPOCH checks saved archive links weekly. Curators can run `/research-tools check-link` or inspect `/research-tools links`. `/research-tools repair-link` applies a verified DOI or registry URL and records the original. |

## Member tools

- `/catch-up` privately highlights likely decisions, questions, and shared links from the latest 100 messages in
  the opted-in channel. It uses the time of your previous catch-up or a lookback you can set on the first run.
  An admin opts a channel in through `/staff-tools channel` with the **catch-up** tool.
- `/project post`, `list`, `show`, `milestone`, and `close` manage the project board. Projects are visible to
  server members. The project owner or a moderator can add milestones or archive it.
- Run `/event-recap template` for a structure. After the scheduled Discord event ends, its host or a moderator
  uses `/event-recap post` inside the discussion thread. Members with access to the thread can find the post
  through `/event-recap find` and the event ID or link.
- Staff configure interest paths with `/start-here set`. After verification, members can choose a path with
  `/start-here paths` and `/start-here choose`.
- Thread owners and moderators can use `/question-queue mark`, `accept`, or `reopen` in a discussion thread.
  Members use `/question-queue open` for threads they can access and `/question-queue status` to find an accepted answer.
  Admins can opt into either the **project-roundup** or **question-roundup** with `/staff-tools channel`.
- Use `/introductions profile` to opt in and `/introductions match` to request a match. Requests appear in
  `/introductions inbox`. The other member must accept before either identity appears. Use `/introductions leave`
  to withdraw.
- Propose a sourced definition with `/glossary propose`. Curators review it with `/glossary queue` and
  `/glossary decide`. Members can look up approved definitions with `/define`.
- Check an appeal with `/appeal-status mine`. Staff can mark a received appeal under review with
  `/appeal-status reviewing` and use the existing moderation review queue for decisions.
- Open **Apps → Remind me** on a Discord message and enter a delay such as `30m` or `4h`. EPOCH checks your
  message access again at delivery. `/reminders list` shows delivery status, and `/reminders cancel` cancels a
  pending reminder.
- `/my-data export` returns your personal JSON for this server. `/my-data clear` with confirmation clears your
  saves, subscriptions, follows, introduction profile, reminders, and other preferences. Submitted forecasts and
  scores are retained.

## Staff controls

- Use `/staff-tools doctor` to check posting, public thread creation, channel history, or role assignment.
  Run `/staff-tools preview-layout`, `preview-announcement`, or `preview-digest` in a staff channel to see the
  draft there before publishing.
- Both partner servers use `/exchange configure` to select what they share and receive. A moderator submits a
  selected reading-club pick, open forecast, or research item with `/exchange submit`. The receiving moderators
  review the saved preview in `/exchange inbox` and approve or decline with `/exchange decide`. If Discord leaves delivery uncertain, use `/exchange reconcile` after checking the original feed.
- Use `/features status` for channel and permission prerequisites and `/features set` to pause or resume
  research, forecasts, and the community tools listed above. Existing servers start with all three switches
  enabled. Watchers, catch-up channels, roundups, exchange partners, and member DMs still require setup or opt-in.

## Explore at your own pace

Four private, self-paced catalogs (138 entries) for members who want something to do on their own.

| Command | Experience |
| --- | --- |
| `/future-fork` | 12 short strategy scenarios in three collections (energy & climate, cities & networks, long horizons). Make two or three budgeted decisions, react to news that arrives mid-game, reach one of four endings, compare counterfactual plans under the same test conditions and open the model's assumptions. |
| `/evidence-detective` | 48 cases across eight reasoning skills (relative vs absolute, correlation vs cause, benchmarks, proxies, samples, baselines, uncertainty, what an instrument measured). Each pairs a real linked headline with a labelled practice claim, three clues, an optional hint, and a reveal with the deciding measurement, distractor explanations and a corrected headline. |
| `/lineage` | 30 technology family trees in six collections. Each tree answers one question, shows its main line at a glance, and labels every connection as a documented dependency, an influence or a parallel development, including cross-links between trees. |
| `/futures-museum` | 48 exhibits in six galleries. Each opens with a real artifact and its archival record, asks one question, then reveals what arrived, what arrived differently and the assumption that aged poorly. |

Every command takes an optional autocompleted option: an entry, a collection, or **Surprise me**. Without one,
the command opens the catalog home with a **Start here** entry, collection menus and a jump menu. Cards are
ephemeral and owner-bound; buttons and menus edit the same message. Navigation never calls a model or fetches a
live source.

Scenario models are deterministic and fictional, and each scenario's "How the model works" page lists its
invented inputs and real-world background. Illustrations are original EPOCH artwork, labelled as such in the card
footer, with alt text; regenerate the vector scenes with `npm run explore:art` (needs ImageMagick's `magick`).
When the upload limit is too small, cards fall back to text. `tests/unit/explore.test.ts` walks every reachable
page and checks Discord limits, answer keys, endings, sources and packaged images.

### Progress, Continue and Try one thing

Each member's progress is saved privately: solved cases, opened milestones and finished trees, revealed exhibits
and reached scenario endings. Menus show ✓ next to finished entries, catalog homes show a progress line, and every
home has **Continue where you left off**, which opens the unfinished entry you touched last or the next one in
order. Progress is included in `/my-data export` and removed by `/my-data clear`.

The welcome message has a **Try one thing** button. It opens a private warm-up case or a scenario for whoever
clicks it, so a newcomer has something to do in their first minute, even before verifying.

### Member-written cases

`/submit-case skill:` opens a form for a real headline and link, 2–5 pieces of evidence, three conclusions (best
first) and why the best one holds up. Up to three a day. Curators approve or decline it from the review queue
(posted to #staff-log, or #moderation-logs). Approved cases join the case-of-the-week rotation, at most every other
week, oldest first, with the answers shuffled and the author credited.

### Badges

Finishing a whole Evidence Detective skill track, museum gallery or Lineage collection earns a badge. Finishing an
entire experience earns a badge plus a cosmetic role (Evidence Detective, Futures Curator, Lineage Tracer, Fork
Navigator), created on first use with no permissions. There are no streaks or timers. Badges are private: they
appear on the page where you earn them and on your own `/profile`, and `/my-data` exports and clears them.

After a Future Fork ending, EPOCH points to a related real-world forecast: an open `/predict` question whose title
matches the scenario, or a suggested question to submit with `/predict propose`.

### Case of the week

Every Monday at 16:00 UTC EPOCH posts one Evidence Detective case or museum exhibit (alternating) in #debates, or
#general if #debates is missing, with a discussion thread and a **Solve it privately** button. Three days later
it posts the answer in the thread. Choose another channel with `/staff-tools channel tool:case-of-the-week`. It
pauses with the community feature switch.

## Right-click commands

These live in Discord's **Apps** menu and use none of the 100 slash-command slots.

| Command | On | What it does |
| --- | --- | --- |
| Check this claim | a message | Suggests which reasoning skills apply, using simple text rules (percentages, "linked to", survey sizes, satellite images and so on), with buttons to practise each skill. It does not judge whether the claim is true. |
| Save to library | a message | Saves any linked research that EPOCH's library already contains (matched by URL or DOI) to your `/research saved` list. |
| Shared interests | a member | Compares interest roles, onboarding paths, open forecasts you have both made, and their active projects. Both people must opt in; the first use explains this and offers the opt-in button. |

## Discord scheduled events

Every 15 minutes EPOCH mirrors two kinds of date into native Discord events, so they appear in members' event
lists and Discord sends its own reminders: forecast close dates (open questions closing within 60 days) and
Case-of-the-week reveals. When a question closes early, moves or is resolved, EPOCH removes or replaces its event.
This needs the **Manage Events** permission, which the invite already requests.

## Forum tags

When #questions is a forum, `/question-queue mark`, `accept` and `reopen` keep **Unanswered** and **Answered** tags
up to date. When #project-showcase is a forum, `/project post` opens a post tagged **Project** and **Looking for
help**, `/project milestone` posts the update there and adds **Recent update**, and `/project close` tags it
**Archived**. EPOCH creates the tags if they are missing and never removes tags members added.

