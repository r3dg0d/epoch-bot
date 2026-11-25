# Command reference

*Generated from the command definitions (`node dist/scripts/gen-command-docs.js`). "Level" is enforced server-side: member < curator (Research Curator) < moderator < admin < owner.*

## /appeal

Appeal a moderation case issued to you

| Command | Level | Options |
|---|---|---|
| `/appeal` | member | `case` (integer) — Case number |

## /ask

Ask EPOCH Intelligence a question

| Command | Level | Options |
|---|---|---|
| `/ask` | member | `question` (text) — Your question |

## /ban

Ban a user

| Command | Level | Options |
|---|---|---|
| `/ban` | moderator | `user` (user) — User (member or not)<br>`reason` (text) — Reason (recorded in the case)<br>`delete-messages?` (integer: 0 \| 3600 \| 86400 \| 604800) — Delete their recent messages<br>`notify?` (true/false) — Send the member a DM about this action (default: yes) |

## /briefing

Generate and publish intelligence briefings

| Command | Level | Options |
|---|---|---|
| `/briefing daily` — Daily intelligence briefing | curator | `publish?` (true/false) — Post to #daily-intelligence (default: preview only) |
| `/briefing weekly` — THE NEXT EPOCH — STATE OF CIVILIZATION | curator | `publish?` (true/false) — Post to #daily-intelligence |
| `/briefing monthly` — Monthly technological progress report | curator | `publish?` (true/false) — Post to #daily-intelligence |

## /case

View or revert a moderation case

| Command | Level | Options |
|---|---|---|
| `/case view` — View a case | moderator | `number` (integer) — Case number |
| `/case revert` — Revert a case (false-positive recovery) | moderator | `number` (integer) — Case number |
| `/case recent` — Recent cases | moderator | — |

## /config

Admin: EPOCH configuration for this server

| Command | Level | Options |
|---|---|---|
| `/config view` — Show effective configuration (secrets are never shown) | admin | — |
| `/config si` — SI assistant settings | admin | `enabled?` (true/false) — Enable the assistant here<br>`allow-channel?` (channel) — Add a channel to the allowlist (empty list = everywhere)<br>`clear-allowlist?` (true/false) — Remove all allowlisted channels<br>`history?` (true/false) — Keep short per-user conversation history |
| `/config moderation` — Moderation settings | admin | `anti-spam?` (true/false) — Heuristic anti-spam<br>`allow-domain?` (text) — Never flag links to this domain |
| `/config engagement` — Engagement settings | admin | `daily-topic?` (true/false) — Post a daily discussion question in #general<br>`milestones?` (true/false) — Announce message milestones (no pings) |
| `/config rules` — Replace the community rules (one rule per line via modal is not supported; use | separators) | admin | `rules?` (text) — Rules separated by |  (empty = reset to defaults) |
| `/config forget-member` — Delete stored data about a member (stats, SI history, feedback). Cases are retained. | admin | `user-id` (text) — User ID |

## /debate

Steel-man both sides of a proposition

| Command | Level | Options |
|---|---|---|
| `/debate` | member | `proposition` (text) — e.g. “AGI will arrive before 2035” |

## /epoch

About EPOCH

| Command | Level | Options |
|---|---|---|
| `/epoch status` — Health and version | member | — |
| `/epoch privacy` — What data EPOCH stores and why | member | — |
| `/epoch invite` — Least-privilege invite link | member | — |

## /event

Community events

| Command | Level | Options |
|---|---|---|
| `/event create` — Schedule a server event (debate, paper discussion, talk…) | moderator | `title` (text) — Title<br>`start` (text) — Start time, ISO 8601 (e.g. 2026-12-01T18:00:00Z)<br>`duration-minutes?` (integer) — Duration (default 60)<br>`voice?` (channel) — Voice channel (otherwise an external location)<br>`location?` (text) — Location if no voice channel<br>`description?` (text) — Description |
| `/event list` — Upcoming events | member | — |

## /explain

Explain a concept clearly

| Command | Level | Options |
|---|---|---|
| `/explain` | member | `concept` (text) — What should be explained? |

## /feedback

Send feedback about the server or EPOCH to the staff

| Command | Level | Options |
|---|---|---|
| `/feedback` | member | `message` (text) — Your feedback<br>`category?` (text: server \| bot \| intelligence \| moderation \| other) — Category<br>`anonymous?` (true/false) — Do not record your name |

## /forecast

Structured forecast with scenarios (clearly labelled as speculation)

| Command | Level | Options |
|---|---|---|
| `/forecast` | member | `question` (text) — What should be forecast? |

## /history

Moderation history for a member

| Command | Level | Options |
|---|---|---|
| `/history` | moderator | `member` (user) — Member |

## /intelligence

EPOCH Intelligence Network

| Command | Level | Options |
|---|---|---|
| `/intelligence status` — Operational dashboard | curator | — |
| `/intelligence latest` — Latest published developments | member | — |
| `/intelligence scan` — Poll sources now | curator | `source-id?` (integer) — Only this source |
| `/intelligence pause` — Pause polling and publishing | admin | — |
| `/intelligence resume` — Resume polling and publishing | admin | — |
| `/intelligence config` — View or change intelligence settings | admin | `enabled?` (true/false) — Enable EIN for this server<br>`publish-threshold?` (integer) — Minimum score to publish (0–100)<br>`max-posts-per-hour?` (integer) — Posting rate limit<br>`cross-reference?` (true/false) — Post short cross-references in secondary channels<br>`breakthrough-mentions?` (true/false) — Ping opted-in notification roles for major breakthroughs (admin approval) |
| `/intelligence budget` — Model usage, token consumption and spend | curator | — |
| `/intelligence sources` — Source health | curator | — |
| `/intelligence history` — Past briefings and reports | member | `kind?` (text: daily \| weekly \| monthly) — Report type |
| `/intelligence review` — Items awaiting staff verification | curator | — |
| `/intelligence correct` — Flag an archived item as retracted/corrected and update its announcements | curator | `item` (integer) — Item #<br>`kind` (text: retraction \| correction \| contradiction \| clarification) — Type<br>`note` (text) — What changed (shown publicly)<br>`significant?` (true/false) — Publish a visible correction notice |

## /kick

Kick a member

| Command | Level | Options |
|---|---|---|
| `/kick` | moderator | `member` (user) — Member<br>`reason` (text) — Reason (recorded in the case)<br>`notify?` (true/false) — Send the member a DM about this action (default: yes) |

## /lock

Lock a channel (reversible with /unlock)

| Command | Level | Options |
|---|---|---|
| `/lock` | moderator | `channel?` (channel) — Channel (default: this one)<br>`reason?` (text) — Reason (recorded in the case) |

## /lockdown

Server-wide raid lockdown (reversible)

| Command | Level | Options |
|---|---|---|
| `/lockdown enable` — Lock all community channels | admin | `reason` (text) — Reason (recorded in the case) |
| `/lockdown disable` — Restore pre-lockdown permissions | admin | — |
| `/lockdown status` — Show lockdown status | admin | — |

## /poll

Create a community poll (native Discord poll)

| Command | Level | Options |
|---|---|---|
| `/poll` | member | `question` (text) — Question<br>`options` (text) — Answers separated by | (2–10)<br>`hours?` (integer) — Duration in hours (1–168, default 24)<br>`multiple?` (true/false) — Allow multiple answers |

## /profile

Member profile

| Command | Level | Options |
|---|---|---|
| `/profile` | member | `member?` (user) — Member (default: you) |

## /purge

Bulk-delete recent messages in this channel

| Command | Level | Options |
|---|---|---|
| `/purge` | moderator | `count` (integer) — Messages to scan (1–100)<br>`member?` (user) — Only delete messages from this member |

## /report

Report a member or message to the moderators (confidential)

| Command | Level | Options |
|---|---|---|
| `/report` | member | `member` (user) — Who are you reporting?<br>`reason` (text) — What happened?<br>`message-link?` (text) — Link to the message (optional) |

## /research

Search and explore the research library

| Command | Level | Options |
|---|---|---|
| `/research latest` — Latest research | member | `topic?` (text) — Topic |
| `/research search` — Full-text search of the library | member | `query` (text) — Search terms |
| `/research analyze` — Detailed SI analysis of a library item | member | `item` (integer) — Item # |
| `/research related` — Related items | member | `item` (integer) — Item # |
| `/research digest` — Digest of recent developments | member | `period?` (text: daily \| weekly \| monthly) — Period |
| `/research subscribe` — Opt in to a research notification role | member | `role` (text: notify-research-updates \| notify-si-announcements \| notify-longevity-updates \| notify-weekly-briefing) — Notification |
| `/research unsubscribe` — Opt out of a research notification role | member | `role` (text: notify-research-updates \| notify-si-announcements \| notify-longevity-updates \| notify-weekly-briefing) — Notification |
| `/research sources` — Where EPOCH’s research comes from | member | — |
| `/research saved` — Your saved research library | member | — |
| `/research config` — Admin: research settings (alias of /intelligence config) | admin | `publish-threshold?` (integer) — Minimum score to publish |

## /review

Moderator review queue

| Command | Level | Options |
|---|---|---|
| `/review list` — Open review items | moderator | `kind?` (text: verification \| automod \| escalation \| intelligence \| report \| appeal \| channel-suggestion) — Filter |

## /setup

Provision and maintain The Next Epoch server architecture

| Command | Level | Options |
|---|---|---|
| `/setup run` — Inspect the server, preview the provisioning plan, and apply it after confirmation | admin | `apply-identity?` (true/false) — Also set the server name/description from branding (default: no) |
| `/setup preview` — Show what /setup would change, without changing anything | admin | — |
| `/setup repair` — Restore missing or drifted channels, roles, permissions and messages | admin | — |
| `/setup status` — Show provisioning status, drift and the last run | admin | — |
| `/setup update` — Change preset or enable extra categories/channels, then apply | admin | `preset?` (text: minimal \| standard \| full) — Provisioning preset<br>`enable?` (text) — Category or channel key to add (e.g. transhumanism, cosmism) |
| `/setup backup` — Download a layout backup (and write a full database snapshot on the host) | admin | — |
| `/setup restore` — Restore settings and the managed-resource registry from a layout backup | admin | `file` (file) — epoch-layout JSON produced by /setup backup |

## /si

Your EPOCH Intelligence privacy controls

| Command | Level | Options |
|---|---|---|
| `/si privacy opt-out` — Stop the assistant from processing your requests and delete your history | member | — |
| `/si privacy opt-in` — Allow the assistant again | member | — |
| `/si privacy clear-history` — Delete your stored conversation history | member | — |

## /slowmode

Set channel slowmode

| Command | Level | Options |
|---|---|---|
| `/slowmode` | moderator | `seconds` (integer) — 0 to disable, max 21600<br>`channel?` (channel) — Channel (default: this one) |

## /source

Admin: manage intelligence sources

| Command | Level | Options |
|---|---|---|
| `/source add` — Add a source | admin | `name` (text) — Display name<br>`kind` (text: rss \| arxiv \| github-releases \| pubmed \| europepmc \| crossref \| openalex \| semanticscholar \| clinicaltrials \| biorxiv \| webpage \| searxng) — Adapter<br>`url?` (text) — Feed/page/instance URL<br>`query?` (text) — Search query (API adapters)<br>`repo?` (text) — owner/name (github-releases)<br>`tier?` (text: priority \| general \| database \| longform) — Polling tier<br>`credibility?` (number) — 0–1 source credibility (default 0.6)<br>`priority?` (integer) — 0–100 |
| `/source remove` — Remove a source | admin | `id` (integer) — Source ID |
| `/source toggle` — Enable/disable a source | admin | `id` (integer) — Source ID<br>`enabled` (true/false) — Enabled |
| `/source priority` — Change source priority | admin | `id` (integer) — Source ID<br>`value` (integer) — 0–100 |
| `/source test` — Fetch a source definition without saving it | admin | `kind` (text: rss \| arxiv \| github-releases \| pubmed \| europepmc \| crossref \| openalex \| semanticscholar \| clinicaltrials \| biorxiv \| webpage \| searxng) — Adapter<br>`url?` (text) — URL<br>`query?` (text) — Query<br>`repo?` (text) — owner/name |
| `/source list` — List sources | admin | — |

## /stats

Community statistics

| Command | Level | Options |
|---|---|---|
| `/stats` | member | `days?` (integer) — Window (default 30) |

## /suggest

Submit a suggestion (anonymous by default)

| Command | Level | Options |
|---|---|---|
| `/suggest` | member | `anonymous?` (true/false) — Hide your name (default: yes) |

## /summarize

Summarize text you provide

| Command | Level | Options |
|---|---|---|
| `/summarize` | member | `text` (text) — Text to summarize (only what you paste is used) |

## /timeout

Time out a member

| Command | Level | Options |
|---|---|---|
| `/timeout` | moderator | `member` (user) — Member<br>`duration` (text) — e.g. 10m, 2h, 1d (max 28d)<br>`reason?` (text) — Reason (recorded in the case)<br>`notify?` (true/false) — Send the member a DM about this action (default: yes) |

## /topic

Discussion prompts and intelligence topics

| Command | Level | Options |
|---|---|---|
| `/topic random` — Post a discussion question | member | — |
| `/topic list` — Monitored intelligence topics | member | — |
| `/topic add` — Admin: add a monitored topic | admin | `slug` (text) — id, e.g. xenobots<br>`name` (text) — Display name<br>`keywords` (text) — Comma-separated keywords<br>`channel` (channel) — Destination channel<br>`family?` (text: si \| robotics \| longevity \| biotech \| neuro \| digital \| space \| quantum \| energy \| philosophy \| economics \| emerging) — Colour family |
| `/topic remove` — Admin: remove a topic | admin | `slug` (text) — Topic |
| `/topic configure` — Admin: change keywords, exclusions or destinations | admin | `slug` (text) — Topic<br>`keywords?` (text) — Replace keywords (comma-separated)<br>`exclusions?` (text) — Replace exclusions (comma-separated)<br>`channels?` (text) — Replace destinations: channel keys or IDs, comma-separated, first = canonical<br>`enabled?` (true/false) — Enabled |

## /unban

Unban a user

| Command | Level | Options |
|---|---|---|
| `/unban` | moderator | `user-id` (text) — User ID<br>`reason?` (text) — Reason (recorded in the case) |

## /unlock

Unlock a channel locked with /lock

| Command | Level | Options |
|---|---|---|
| `/unlock` | moderator | `channel?` (channel) — Channel (default: this one) |

## /untimeout

Remove a member’s timeout

| Command | Level | Options |
|---|---|---|
| `/untimeout` | moderator | `member` (user) — Member<br>`reason?` (text) — Reason (recorded in the case) |

## /verification

Staff: manage member verification

| Command | Level | Options |
|---|---|---|
| `/verification status` — Show a member’s verification state, or server statistics | moderator | `member?` (user) — Member |
| `/verification reset` — Reset a member’s verification so they can try again | moderator | `member` (user) — Member<br>`remove-access?` (true/false) — Also remove Verified/Member roles (default: no) |
| `/verification approve` — Approve a member’s verification (manual review) | moderator | `member` (user) — Member |
| `/verification deny` — Deny a member’s verification | moderator | `member` (user) — Member<br>`reason` (text) — Reason (logged) |
| `/verification config` — View or change verification settings | admin | `enabled?` (true/false) — Require verification<br>`min-account-age-days?` (integer) — Minimum Discord account age<br>`max-attempts?` (integer) — Failed attempts before cooldown<br>`expiry-seconds?` (integer) — Challenge lifetime<br>`cooldown-seconds?` (integer) — Cooldown after too many failures<br>`manual-review?` (true/false) — Send every verification to staff review<br>`young-accounts-to-review?` (true/false) — Young accounts go to review instead of waiting<br>`raid-threshold?` (integer) — Joins within the window that count as a raid<br>`raid-window-seconds?` (integer) — Raid detection window<br>`raid-auto-lockdown?` (true/false) — Automatically enable (reversible) lockdown on raids |

## /verify

Start (or continue) verification to access the community

| Command | Level | Options |
|---|---|---|
| `/verify` | member | — |

## /warn

Warn a member

| Command | Level | Options |
|---|---|---|
| `/warn` | moderator | `member` (user) — Member<br>`reason` (text) — Reason (recorded in the case)<br>`notify?` (true/false) — Send the member a DM about this action (default: yes) |

## Buttons, menus and forms

| Control | Where | Who |
|---|---|---|
| Begin Verification · Read Community Rules · Explore Server Guide | #welcome, #verification | anyone |
| Rules acknowledgement, challenge buttons, text-challenge modal | verification flow (ephemeral) | the member who started it (challenge IDs are user-bound) |
| Interest / notification role menus | #roles and after verification | verified members; only template interest/notification roles are honoured |
| Confirm / Cancel | /setup, /lockdown enable, /setup restore | only the issuing admin; single-use, expiring |
| Approve / Reject | review items in staff log channels | moderators (curators for intelligence items) |
| Read Original Source · View Related Research · Request Detailed Analysis · Discuss Discovery · Save to Research Library · Report Inaccuracy | intelligence announcements | members (rate-limited) |

