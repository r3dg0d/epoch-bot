# Command reference

*Generated from the command definitions (`node dist/scripts/gen-command-docs.js`). "Level" is enforced server-side: member < curator (Research Curator) < moderator < admin < owner.*

## /appeal

Appeal a moderation case issued to you

| Command | Level | Options |
|---|---|---|
| `/appeal` | member | `case` (integer) — Case number |

## /appeal-status

Check your own appeal or mark it under review as staff

| Command | Level | Options |
|---|---|---|
| `/appeal-status mine` — Check the private status of your appeal | member | `case` (integer) — Moderation case number |
| `/appeal-status reviewing` — Mark a received appeal as under review | moderator | `id` (integer) — Appeal number in the staff review item |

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

## /bluesky

[Admin] Staff-approved posts to the official Bluesky account

| Command | Level | Options |
|---|---|---|
| `/bluesky status` — Configuration, credentials and the draft queue | admin | — |
| `/bluesky configure` — Turn drafting on or off and choose what EPOCH proposes | admin | `enabled?` (true/false) — Create drafts and allow posting<br>`review-channel?` (text: staff-chat \| moderation-logs \| verification-logs \| security-alerts \| member-reports \| intelligence-review \| bot-status) — Private staff channel for draft review<br>`announcements?` (true/false) — Draft a post when a community announcement is published<br>`milestones?` (true/false) — Draft a post for member milestones<br>`breakthroughs?` (true/false) — Draft a post for Intelligence Network breakthroughs |
| `/bluesky draft` — Write a post for review (nothing is posted until an administrator approves it) | admin | `text` (text) — Post text (up to 300 characters) |

## /briefing

Generate and publish intelligence briefings

| Command | Level | Options |
|---|---|---|
| `/briefing daily` — The Daily Signal: preview, or publish now | curator | `publish?` (true/false) — Post to #daily-intelligence (default: preview only) |
| `/briefing weekly` — State of Civilization (weekly): preview, or publish now | curator | `publish?` (true/false) — Post to #daily-intelligence (default: preview only) |
| `/briefing monthly` — The Frontier Report (monthly): preview, or publish now | curator | `publish?` (true/false) — Post to #daily-intelligence (default: preview only) |
| `/briefing annual` — The Human Epoch (annual): preview, or publish now | curator | `publish?` (true/false) — Post to #daily-intelligence (default: preview only) |
| `/briefing preview` — Preview an edition privately (never posts) | curator | `kind?` (text: daily \| weekly \| monthly \| annual) — Edition |
| `/briefing latest` — Show the most recent published edition | member | `kind?` (text: daily \| weekly \| monthly \| annual) — Edition |
| `/briefing schedule` — Publication schedule and next editions | member | — |

## /case

View or revert a moderation case

| Command | Level | Options |
|---|---|---|
| `/case view` — View a case | moderator | `number` (integer) — Case number |
| `/case revert` — Undo a decision: remove a warning, lift a timeout or ban, end a detention | moderator | `number` (integer) — Case number<br>`note?` (text) — Why it was undone (logged, and shown to the member if notified)<br>`notify?` (true/false) — Tell the member it was undone (default: yes) |
| `/case recent` — Recent cases | moderator | — |

## /catch-up

Summarize recent messages in an opted-in channel

| Command | Level | Options |
|---|---|---|
| `/catch-up` | member | `hours?` (integer) — Lookback for your first catch-up (default 24) |

## /community

[Admin] Community growth & utilities control panel

| Command | Level | Options |
|---|---|---|
| `/community dashboard` — Members, growth, promotion, partnerships, assistant and warnings | admin | — |
| `/community setup` — Preview, then provision the complete utilities system | admin | — |
| `/community status` — Short health check with configuration warnings | admin | — |
| `/community configure` — Bot-commands hygiene, assistant limits and partnership intake | admin | `restrict-commands?` (true/false) — Redirect nonessential EPOCH commands to #bot-commands<br>`cleanup-seconds?` (integer) — Delete EPOCH’s own replies in #bot-commands after N seconds (0 = keep)<br>`assistant-conversational?` (true/false) — Answer every message in #epoch-assistant (default: mentions/replies only)<br>`assistant-per-user-day?` (integer) — Assistant requests per member per day<br>`assistant-global-hour?` (integer) — Assistant requests per hour, server-wide<br>`assistant-concurrency?` (integer) — Simultaneous assistant requests<br>`assistant-queue?` (integer) — Requests allowed to wait<br>`assistant-archive?` (true/false) — Use the Intelligence Network archive as context<br>`partnerships-open?` (true/false) — Accept partnership applications<br>`partnerships-review-channel?` (text: staff-chat \| moderation-logs \| verification-logs \| security-alerts \| member-reports \| intelligence-review \| bot-status) — Private staff channel for applications<br>`partnerships-per-member?` (integer) — Applications per member per 30 days |
| `/community repair` — Re-seed data, restore dashboards, guides and partnership announcements | admin | — |
| `/community export` — Download the community configuration and aggregate statistics (JSON) | admin | — |

## /config

Admin: EPOCH configuration for this server

| Command | Level | Options |
|---|---|---|
| `/config view` — Show effective configuration (secrets are never shown) | admin | — |
| `/config si` — SI assistant settings | admin | `enabled?` (true/false) — Enable the assistant here<br>`allow-channel?` (channel) — Add a channel to the allowlist (empty list = everywhere)<br>`clear-allowlist?` (true/false) — Remove all allowlisted channels<br>`history?` (true/false) — Keep short per-user conversation history<br>`channel-context?` (true/false) — Let the assistant read recent messages in the channel<br>`web-search?` (true/false) — Search the web before answering /ask, /explain, /debate, /forecast<br>`knowledge?` (true/false) — Use the community knowledge base (/knowledge) |
| `/config moderation` — Moderation settings | admin | `anti-spam?` (true/false) — Heuristic anti-spam<br>`allow-domain?` (text) — Never flag links to this domain<br>`escalation?` (text) — Warnings ladder, e.g. "3:timeout:60, 5:detain, 8:ban" (detain/kick/ban need staff confirm)<br>`escalation-window?` (integer) — Count warnings from the last N days (default 90)<br>`reset-escalation?` (true/false) — Go back to the default ladder and window<br>`staff-summary?` (true/false) — Post a weekly moderation summary in #staff-chat |
| `/config links` — X/Twitter link fixer (embeds with video, likes and reposts) | admin | `fix-twitter?` (true/false) — Reply to x.com links with a working embed<br>`service?` (text: fxtwitter \| fixupx \| vxtwitter) — Embed service |
| `/config engagement` — Engagement settings | admin | `daily-topic?` (true/false) — Post a daily discussion question in #general<br>`milestones?` (true/false) — Announce message milestones (no pings) |
| `/config rules` — Replace the community rules (one rule per line via modal is not supported; use | separators) | admin | `rules?` (text) — Rules separated by |  (empty = reset to defaults) |
| `/config forget-member` — Delete stored data about a member (stats, SI history, feedback). Cases are retained. | admin | `user-id` (text) — User ID |

## /debate

Steel-man both sides of a proposition

| Command | Level | Options |
|---|---|---|
| `/debate` | member | `proposition` (text) — e.g. “AGI will arrive before 2035” |

## /define

Look up a sourced community glossary term

| Command | Level | Options |
|---|---|---|
| `/define` | member | `term` (text) — Glossary term |

## /detain

Pause a member’s access and talk to them in a private staff thread

| Command | Level | Options |
|---|---|---|
| `/detain` | moderator | `member` (user) — Member<br>`reason` (text) — Reason (recorded in the case)<br>`notify?` (true/false) — Send the member a DM about this action (default: yes) |

## /emoji

The Next Epoch custom emoji collection

| Command | Level | Options |
|---|---|---|
| `/emoji setup` — Detect capacity, recommend a preset and install it after confirmation | admin | `preset?` (text: essential \| standard \| complete) — Override the recommendation |
| `/emoji preview` — Show the installation plan and the contact sheet, without changing anything | admin | `preset?` (text: essential \| standard \| complete) — Preset to preview<br>`target?` (text: server \| bot) — Server emojis (members can use them) or EPOCH’s own application emojis (bot messages only) |
| `/emoji install` — Install a preset or specific emojis | admin | `preset?` (text: essential \| standard \| complete) — Preset<br>`names?` (text) — Comma-separated emoji names (instead of a preset)<br>`target?` (text: server \| bot) — Server emojis (members can use them) or EPOCH’s own application emojis (bot messages only) |
| `/emoji sync` — Reconcile with Discord and update EPOCH emojis whose artwork changed | admin | `target?` (text: server \| bot) — Server emojis (members can use them) or EPOCH’s own application emojis (bot messages only) |
| `/emoji list` — List the collection and what is installed | member | `category?` (text: branding \| intelligence \| transhumanism \| transcendence \| philosophy \| science \| reactions \| ein \| mascot \| animated) — Category |
| `/emoji status` — Capacity, installed emojis, drift and the last run | moderator | `target?` (text: server \| bot) — Server emojis (members can use them) or EPOCH’s own application emojis (bot messages only) |
| `/emoji remove` — Remove emojis EPOCH installed (never touches other emojis) | admin | `names` (text) — Comma-separated names, or "all" for every EPOCH-installed emoji<br>`target?` (text: server \| bot) — Server emojis (members can use them) or EPOCH’s own application emojis (bot messages only) |
| `/emoji regenerate` — Re-render the collection from source and verify the packaged assets | admin | — |
| `/emoji repair` — Re-upload deleted EPOCH emojis, finish interrupted uploads, restore renamed ones | admin | `target?` (text: server \| bot) — Server emojis (members can use them) or EPOCH’s own application emojis (bot messages only) |
| `/emoji export` — Download the collection with a manifest of this server’s emoji IDs | admin | — |

## /epoch

About EPOCH

| Command | Level | Options |
|---|---|---|
| `/epoch status` — Health and version | member | — |
| `/epoch privacy` — What data EPOCH stores and why | member | — |
| `/epoch invite` — Least-privilege invite link | member | — |
| `/epoch statistics` — Intelligence Network coverage statistics | member | — |
| `/epoch queue` — Pipeline queue state | curator | — |
| `/epoch models` — Model routes, free-tier verification and circuit state | curator | — |
| `/epoch budget` — Spend ledger, request budgets and provider-reported usage | curator | — |
| `/epoch health` — Intelligence Network health dashboard | curator | — |
| `/epoch corrections` — Searchable correction log | member | `search?` (text) — Filter by text |
| `/epoch help` — How to use EPOCH: assistant, research, community and utilities | member | — |

## /event

Community events

| Command | Level | Options |
|---|---|---|
| `/event create` — Schedule a server event (debate, paper discussion, talk…) | moderator | `title` (text) — Title<br>`start` (text) — Start time, ISO 8601 (e.g. 2026-12-01T18:00:00Z)<br>`duration-minutes?` (integer) — Duration (default 60)<br>`voice?` (channel) — Voice channel (otherwise an external location)<br>`location?` (text) — Location if no voice channel<br>`description?` (text) — Description |
| `/event list` — Upcoming events | member | — |

## /event-recap

Publish or find a completed Discord event recap

| Command | Level | Options |
|---|---|---|
| `/event-recap template` — Show the event recap template | member | — |
| `/event-recap find` — Find a recap by Discord event ID | member | `event` (text) — Discord event ID or event link |
| `/event-recap post` — Post a recap from the event discussion thread | member | `event` (text) — Discord event ID or event link<br>`notes` (text) — What happened and what was decided<br>`resources` (text) — Resources or links for participants<br>`next` (text) — Next steps, owners and dates |

## /evidence-detective

Investigate a headline and decide what its evidence actually shows

| Command | Level | Options |
|---|---|---|
| `/evidence-detective` | member | `case?` (text) — Open a case, browse a reasoning skill, or Surprise me |

## /exchange

Share selected EPOCH records through a moderated partner feed

| Command | Level | Options |
|---|---|---|
| `/exchange configure` — Choose what your server shares and receives from a partner | admin | `partner` (text) — Partner Discord server ID<br>`destination` (channel) — Channel for approved incoming entries<br>`share` (text) — Comma-separated types: reading, forecast, research (or none)<br>`receive` (text) — Comma-separated types: reading, forecast, research (or none) |
| `/exchange partners` — List your server’s exchange configurations | moderator | — |
| `/exchange submit` — Send a selected record for the partner moderators to review | moderator | `partner` (text) — Partner Discord server ID<br>`kind` (text: reading \| forecast \| research) — Record type to submit<br>`id` (integer) — Reading club, open forecast, or research item number |
| `/exchange inbox` — Review the incoming exchange queue | moderator | `id?` (integer) — Preview a particular entry |
| `/exchange decide` — Post or decline an incoming exchange entry | moderator | `id` (integer) — Exchange entry number<br>`decision` (text: approve \| decline) — Approve for posting or decline |
| `/exchange reconcile` — Resolve an exchange entry whose delivery could not be confirmed | moderator | `id` (integer) — Exchange entry number<br>`message?` (text) — Matching EPOCH message ID in the original feed<br>`confirmed-absent?` (true/false) — Allow another attempt after checking the original feed |

## /explain

Explain a concept clearly

| Command | Level | Options |
|---|---|---|
| `/explain` | member | `concept` (text) — What should be explained? |

## /expressions

Coordinate emojis, stickers and soundboard sounds

| Command | Level | Options |
|---|---|---|
| `/expressions setup` — Plan stickers + sounds for this server (emojis via /emoji setup) | admin | `preset?` (text: essential \| standard \| complete) — Collection preset |
| `/expressions preview` — Read-only plan and previews for stickers and sounds | admin | — |
| `/expressions status` — Emojis, stickers and sounds at a glance | admin | — |
| `/expressions sync` — Reconcile sticker and sound registries with Discord | admin | — |
| `/expressions repair` — Re-install missing or outdated EPOCH stickers and sounds | admin | — |

## /features

Inspect or change EPOCH feature switches for this server

| Command | Level | Options |
|---|---|---|
| `/features status` — Show enabled features and their prerequisites | admin | — |
| `/features set` — Enable or pause a server feature | admin | `feature` (text: research \| forecasts \| community) — Feature to switch<br>`enabled` (true/false) — Enable this feature |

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

## /forecast-practice

Practice on resolved questions with the result hidden

| Command | Level | Options |
|---|---|---|
| `/forecast-practice next` — Get a private practice question | member | `question?` (integer) — Optional question number |
| `/forecast-practice answer` — Submit your probability and reveal the result | member | `question` (integer) — Practice question number<br>`percent` (integer) — Your probability of YES, as a percentage |
| `/forecast-practice scores` — See your private practice scores | member | — |

## /future-fork

Play a branching scenario and test the consequences of your choices

| Command | Level | Options |
|---|---|---|
| `/future-fork` | member | `scenario?` (text) — Open a particular scenario, a collection, or Surprise me |

## /futures-museum

Explore historical visions of the future and reveal what actually happened

| Command | Level | Options |
|---|---|---|
| `/futures-museum` | member | `exhibit?` (text) — Open an exhibit, a gallery, or Surprise me |

## /glossary

Propose or curate sourced community definitions

| Command | Level | Options |
|---|---|---|
| `/glossary propose` — Propose a definition and cite a source | member | `term` (text) — Term to define<br>`definition` (text) — Short definition<br>`source` (text) — Public HTTPS source |
| `/glossary queue` — Review pending definitions and sources | curator | `after?` (integer) — Start after this entry number |
| `/glossary decide` — Approve or decline a pending definition | curator | `id` (integer) — Entry number<br>`decision` (text: approve \| decline) — Decision for the glossary entry |

## /growth

[Staff] Community growth analytics (aggregate)

| Command | Level | Options |
|---|---|---|
| `/growth overview` — Members, joins, departures, verification and sources | moderator | — |
| `/growth daily` — Yesterday’s growth summary | moderator | — |
| `/growth weekly` — Last week’s growth report | moderator | — |
| `/growth monthly` — Last month’s growth report | moderator | — |
| `/growth sources` — Recruitment source comparison | moderator | `days?` (integer) — Look-back window (default 30) |
| `/growth retention` — Aggregate retention after 7 and 30 days | moderator | — |
| `/growth milestones` — Member-count milestones reached | moderator | — |
| `/growth configure` — [Admin] Reports, milestones and data retention | admin | `daily-summary?` (true/false) — Post a daily summary<br>`weekly-report?` (true/false) — Post a weekly report<br>`monthly-report?` (true/false) — Post a monthly report<br>`report-channel?` (text: staff-chat \| moderation-logs \| verification-logs \| security-alerts \| member-reports \| intelligence-review \| bot-status) — Private staff channel for reports<br>`public-milestones?` (true/false) — Also announce milestones in #announcements<br>`milestones?` (text) — Comma-separated member counts<br>`retention-days?` (integer) — Days per-member join records are kept |
| `/growth report` — [Admin] Publish a report now (to the report channel) | admin | `period` (text: daily \| weekly \| monthly) — Period |
| `/growth export` — [Admin] Download daily snapshots (CSV, aggregate only) | admin | — |
| `/growth repair` — [Admin] Re-sync invites, take a snapshot, re-check milestones | admin | — |

## /history

Moderation history for a member

| Command | Level | Options |
|---|---|---|
| `/history` | moderator | `member` (user) — Member |

## /horizon

The Horizon Challenge: forecast the world thirty years from now. Registered with Discord only from the first teaser (31 December 2026, noon Pacific).

| Command | Level | Options |
|---|---|---|
| `/horizon status` — Current phase, deadlines and how to take part | member | — |
| `/horizon submit` — Write, continue or revise your entry in a guided private form | member | — |
| `/horizon entries` — Browse accepted entries | member | `year?` (integer), `page?` (integer) |
| `/horizon entry` — Read one accepted entry | member | `id` (integer) — Entry number |
| `/horizon vote` — Privately rate an entry from 1 to 5 on each criterion | member | `entry`, `impact`, `plausibility`, `originality`, `research`, `explanation` (integers) |
| `/horizon results` — Winners and archive recognitions | member | `year?` (integer) |
| `/horizon leaderboard` — Full final ranking of an edition | member | `year?` (integer), `page?` (integer) |
| `/horizon archive` — Original forecasts, revisions and later assessments | member | `id?`, `revision?`, `year?`, `page?` (integers) |
| `/horizon pause` / `resume` — Pause or resume; deadlines do not move | admin | — |
| `/horizon exclude-entry` — Exclude an entry for a documented rule violation | admin | `entry` (integer), `reason` (text), `undo?` (true/false) |
| `/horizon exclude-voter` — Exclude a voter for documented vote manipulation | admin | `voter` (user), `reason` (text), `undo?` (true/false) |
| `/horizon assess` — Record how an earlier forecast is holding up | admin | `entry` (integer), `status` (choice), `evidence` (text with a link) |

## /initialize

Publish and maintain the introductory message of every channel

| Command | Level | Options |
|---|---|---|
| `/initialize all` — Initialize every applicable channel (preview, then confirm) | admin | — |
| `/initialize preview` — Preview all initialization content without changing anything | admin | — |
| `/initialize channel` — Initialize one channel | admin | `channel` (channel) — Channel |
| `/initialize refresh` — Update existing initialization messages that changed | admin | — |
| `/initialize repair` — Restore missing initialization messages and pins | admin | — |
| `/initialize status` — Initialization statistics | moderator | — |
| `/initialize emojis` — Re-read the server’s custom emojis and refresh messages that use them | admin | — |
| `/initialize reset` — Remove initialization messages (after confirmation) | admin | — |

## /intel

EPOCH intelligence: trackers, events, timelines and trends

| Command | Level | Options |
|---|---|---|
| `/intel topic` — Current documented status of a research tracker | member | `tracker` (text) — Tracker |
| `/intel search` — Search canonical events | member | `query` (text) — Keywords |
| `/intel timeline` — What changed over time in a tracker | member | `tracker` (text) — Tracker |
| `/intel compare` — Compare two trackers | member | `a` (text) — First tracker<br>`b` (text) — Second tracker |
| `/intel watchlist` — Scheduled milestones and documented next steps | member | — |
| `/intel trending` — Topics with the most qualifying developments this week | member | — |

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

## /introductions

Opt in to mutual introductions for learning and projects

| Command | Level | Options |
|---|---|---|
| `/introductions profile` — Opt in or update your collaboration profile | member | `skills` (text) — What you can help with<br>`learning` (text) — What you’re learning<br>`goal` (text) — What you would like to collaborate on |
| `/introductions match` — Request an introduction based on shared interests | member | — |
| `/introductions inbox` — Review your private introduction requests and matches | member | — |
| `/introductions respond` — Accept or decline a request addressed to you | member | `id` (integer) — Introduction request number<br>`decision` (text: accept \| decline) — Whether to make the introduction |
| `/introductions leave` — Withdraw from introductions and remove your profile | member | — |

## /kick

Kick a member

| Command | Level | Options |
|---|---|---|
| `/kick` | moderator | `member` (user) — Member<br>`reason` (text) — Reason (recorded in the case)<br>`notify?` (true/false) — Send the member a DM about this action (default: yes) |

## /knowledge

The community knowledge base EPOCH Intelligence cites in its answers

| Command | Level | Options |
|---|---|---|
| `/knowledge add` — Add an article, paper page or notes (give a link, text or a .txt/.md file) | member | `url?` (text) — https:// link to a web page<br>`text?` (text) — Or paste text<br>`file?` (file) — Or a .txt or .md file (up to 300 KB)<br>`title?` (text) — Title (required for pasted text) |
| `/knowledge search` — Search the knowledge base | member | `query` (text) — What to look for |
| `/knowledge list` — Recently added entries | member | — |
| `/knowledge remove` — Remove an entry you added (curators can remove any) | member | `id` (integer) — Entry number |

## /lineage

Trace the discoveries and engineering behind a technology

| Command | Level | Options |
|---|---|---|
| `/lineage` | member | `technology?` (text) — Open a technology family tree, a collection, or Surprise me |

## /listings

Discover The Next Epoch’s official Discord server listings

| Command | Level | Options |
|---|---|---|
| `/listings` | member | — |

## /listings-admin

[Admin] The registry of verified Discord server listings

| Command | Level | Options |
|---|---|---|
| `/listings-admin add` — Register a verified server listing | admin | `key` (text) — Identifier, e.g. discadia<br>`name?` (text) — Platform name<br>`listing-url?` (text) — Official listing page (https://)<br>`vote-url?` (text) — Voting page, if the platform supports votes<br>`website?` (text) — Platform home page (https://)<br>`bot-id?` (text) — User ID of the platform’s Discord bot<br>`bump-command?` (text) — The platform’s own bump command, as documented by the platform (without /)<br>`cooldown-minutes?` (integer) — The platform’s documented cooldown<br>`description?` (text) — Short platform description<br>`public?` (true/false) — Show it in /listings, /support and announcements |
| `/listings-admin edit` — Modify listing information | admin | `key` (text) — Listing<br>`name?` (text) — Platform name<br>`listing-url?` (text) — Official listing page (https://)<br>`vote-url?` (text) — Voting page, if the platform supports votes<br>`website?` (text) — Platform home page (https://)<br>`bot-id?` (text) — User ID of the platform’s Discord bot<br>`bump-command?` (text) — The platform’s own bump command, as documented by the platform (without /)<br>`cooldown-minutes?` (integer) — The platform’s documented cooldown<br>`description?` (text) — Short platform description<br>`public?` (true/false) — Show it in /listings, /support and announcements<br>`clear?` (text: listing-url \| vote-url \| description \| bot-id \| bump-command \| cooldown) — Clear one field |
| `/listings-admin remove` — Remove a listing (built-in directories are hidden instead) | admin | `key` (text) — Listing |
| `/listings-admin list` — Display configured server listings | admin | — |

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

## /member-welcomes

Manage the new-member sticker greetings

| Command | Level | Options |
|---|---|---|
| `/member-welcomes enable` — Welcome new members in the server’s system messages channel | owner | — |
| `/member-welcomes disable` — Pause automated welcomes | owner | — |
| `/member-welcomes status` — Show the welcome channel and readiness | owner | — |
| `/member-welcomes preview` — Privately preview a welcome using a fictional member | owner | — |

## /my-data

Export your server data or clear your personal preferences

| Command | Level | Options |
|---|---|---|
| `/my-data export` — Get a private JSON export of your forecasts and preferences | member | — |
| `/my-data clear` — Clear saves, follows, subscriptions, reminders, explore progress and preferences | member | `confirm` (true/false) — Confirm removal of your saved preferences |

## /observatory

EPOCH Observatory: humanity’s technological progress, from sourced research

| Command | Level | Options |
|---|---|---|
| `/observatory overview` — Every tracked technology at a glance | member | — |
| `/observatory technology` — Status, evidence, limitations and forecasts for one technology | member | `technology` (text) — Technology tracker |
| `/observatory timeline` — Documented developments over time | member | `technology` (text) — Technology tracker |
| `/observatory follow` — Follow a technology or forecast | member | `technology?` (text) — Technology tracker<br>`question?` (integer) — Forecast question number |
| `/observatory unfollow` — Unfollow a technology or forecast | member | `technology?` (text) — Technology tracker<br>`question?` (integer) — Forecast question number |
| `/observatory following` — Your personal feed and updates since your last visit | member | `days?` (integer) — Review this many recent days<br>`page?` (integer) — Page of recent history |
| `/observatory digest` — Set weekly direct messages for your followed items | member | `enabled` (true/false) — Send a weekly DM |

## /partnership

Community partnerships of The Next Epoch

| Command | Level | Options |
|---|---|---|
| `/partnership apply` — Apply for a partnership with The Next Epoch | member | — |
| `/partnership list` — Our official partner communities | member | — |
| `/partnership info` — Details of one partnership | member | `id` (integer) — Partnership number |
| `/partnership status` — Status of your applications | member | — |
| `/partnership review` — [Staff] Open applications, or one application by number | moderator | `id?` (integer) — Application number |
| `/partnership approve` — [Staff] Approve and publish an application | moderator | `id` (integer) — Application number<br>`note?` (text) — Internal note |
| `/partnership reject` — [Staff] Reject an application | moderator | `id` (integer) — Application number<br>`reason?` (text) — Internal reason |
| `/partnership suspend` — [Staff] Suspend an active partnership (removes the announcement) | moderator | `id` (integer) — Application number<br>`reason?` (text) — Internal reason |
| `/partnership terminate` — [Staff] End a partnership permanently (removes the announcement) | moderator | `id` (integer) — Application number<br>`reason?` (text) — Internal reason |
| `/partnership update` — [Staff] Edit a partnership’s public details and its announcement | moderator | `id` (integer) — Partnership number<br>`name?` (text) — Community name<br>`description?` (text) — Description<br>`topics?` (text) — Shared interests<br>`collaboration?` (text) — Collaboration opportunities<br>`invite?` (text) — Partner invite link |
| `/partnership dashboard` — [Staff] Applications and partnerships at a glance | moderator | — |
| `/partnership export` — [Admin] Download applications and partnerships (CSV) | admin | — |

## /poll

Create a community poll (native Discord poll)

| Command | Level | Options |
|---|---|---|
| `/poll` | member | `question` (text) — Question<br>`options` (text) — Answers separated by | (2–10)<br>`hours?` (integer) — Duration in hours (1–168, default 24)<br>`multiple?` (true/false) — Allow multiple answers |

## /predict

EPOCH Forecasts: predict the future, scored for calibration (no money)

| Command | Level | Options |
|---|---|---|
| `/predict list` — Open forecast questions | member | `technology?` (text) — Technology tracker |
| `/predict view` — One question, with the community forecast | member | `question` (integer) — Question number |
| `/predict make` — Make or update your prediction | member | `question` (integer) — Question number<br>`probability` (integer) — Your probability of YES, 1–99 % |
| `/predict leaderboard` — Best-calibrated forecasters (Brier score) | member | — |
| `/predict mine` — Your forecasts and score | member | — |
| `/predict create` — [Staff] Create a forecast question (posted in #predictions with a thread) | moderator | `question` (text) — Yes/no question ending in "?"<br>`criteria` (text) — Exactly what counts as YES, and which source decides<br>`closes` (text) — Close date, YYYY-MM-DD (UTC end of day) or YYYY-MM-DD HH:MM<br>`technology?` (text) — Technology tracker<br>`reference?` (text) — Designated HTTPS resolution source |
| `/predict post` — [Staff] Post an existing question card (in #predictions) | moderator | `question` (integer) — Question number |
| `/predict resolve` — [Staff] Resolve a question against a cited source | moderator | `question` (integer) — Question number<br>`outcome` (text: yes \| no) — Outcome<br>`source` (text) — https:// link that settles it<br>`note?` (text) — Short explanation |
| `/predict annul` — [Staff] Void a question that cannot be resolved fairly (unscored) | moderator | `question` (integer) — Question number<br>`reason` (text) — Why |
| `/predict propose` — Submit a forecast question for staff review | member | `question` (text) — Yes/no question<br>`criteria` (text) — Exactly what counts as YES<br>`source` (text) — Public HTTPS resolution source<br>`closes` (text) — YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC)<br>`technology?` (text) — Technology tracker |
| `/predict checkup` — Check draft resolution criteria before submitting | member | `criteria` (text) — Draft resolution criteria<br>`closes` (text) — YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC)<br>`source?` (text) — Deciding source |
| `/predict proposals` — [Staff] List pending forecast proposals | moderator | — |
| `/predict proposal` — [Staff] Open a forecast proposal review card | moderator | `id` (integer) — Proposal number |
| `/predict my-proposal` — Review or revise a forecast proposal you submitted | member | `id` (integer) — Proposal number |
| `/predict evidence` — [Curator] Attach evidence to an open or unresolved forecast | curator | `question` (integer) — Question number<br>`item` (integer) — Research item number<br>`rationale` (text) — How the evidence bears on the criteria |
| `/predict postmortem` — Review a resolved forecast and its evidence | member | `question` (integer) — Question number |
| `/predict scorecard` — Your private forecast calibration scorecard | member | — |
| `/predict inbox` — [Staff] Review forecasts awaiting resolution | moderator | `question?` (integer) — Open one closed forecast<br>`page?` (integer) — Inbox page or evidence page for one question |

## /profile

Member profile

| Command | Level | Options |
|---|---|---|
| `/profile` | member | `member?` (user) — Member (default: you) |

## /project

Find community projects and share progress

| Command | Level | Options |
|---|---|---|
| `/project post` — Add a project to the server board | member | `title` (text) — Project title<br>`description` (text) — What you are building<br>`help` (text) — What kind of help you need |
| `/project list` — List active projects | member | `after?` (integer) — Start after this project number |
| `/project show` — Read a project and its latest milestones | member | `id` (integer) — Project number |
| `/project milestone` — Share progress on a project you own | member | `id` (integer) — Project number<br>`update` (text) — What changed |
| `/project close` — Archive a project | member | `id` (integer) — Project number |

## /promotion

Community promotion: manual server-directory bumps, reminders and statistics

| Command | Level | Options |
|---|---|---|
| `/promotion status` — Is The Next Epoch ready for another bump? | member | — |
| `/promotion listings` — Where The Next Epoch is listed | member | — |
| `/promotion leaderboard` — Community contributors (reliably attributed manual bumps) | member | `period?` (text: daily \| weekly \| monthly \| all) — Time period (default: this week) |
| `/promotion stats` — Contribution statistics for you (or another member) | member | `member?` (user) — Member to look up (default: you) |
| `/promotion subscribe` — Get the Bump Reminder role (pinged when a bump is available) | member | — |
| `/promotion unsubscribe` — Remove the Bump Reminder role | member | — |
| `/promotion help` — How bumping works and the rules | member | — |
| `/promotion setup` — [Admin] Seed providers, then post the #bump dashboard | admin | — |
| `/promotion configure` — [Admin] Reminder settings, or a provider/listing when `provider` is given | admin | `reminders?` (true/false) — Send reminders when a bump becomes available<br>`mention-role?` (true/false) — Mention the Bump Reminder role on the first reminder<br>`quiet-hours?` (true/false) — Hold reminders during quiet hours<br>`quiet-start?` (text) — Quiet hours start, HH:MM (community time)<br>`quiet-end?` (text) — Quiet hours end, HH:MM<br>`follow-ups?` (text) — Follow-up minutes after the first reminder, e.g. "60,180" ("none" clears)<br>`max-per-day?` (integer) — Most reminder messages per 24 hours<br>`message?` (text) — Reminder text ("default" restores the house text)<br>`cleanup?` (true/false) — Delete EPOCH’s previous reminder after the next bump<br>`milestone-roles?` (true/false) — Award honorary contribution roles (confirm directory policy first)<br>`supporter?` (integer) — Bumps for Community Supporter<br>`advocate?` (integer) — Bumps for Community Advocate<br>`ambassador?` (integer) — Bumps for Epoch Ambassador<br>`provider?` (text) — Directory provider key (e.g. disboard)<br>`cooldown-minutes?` (integer) — Provider: actual cooldown in minutes (0 = unknown)<br>`provider-reminders?` (true/false) — Provider: send reminders for it<br>`policy-verified?` (true/false) — Provider: you reviewed its current official rules<br>`listing-url?` (text) — Listing: public URL of our listing<br>`listing-status?` (text: draft \| submitted \| pending-review \| approved \| rejected \| suspended \| inactive) — Listing: status (only you can mark it approved)<br>`listing-notes?` (text) — Listing: administrative notes<br>`listing-source?` (text) — Listing: recruitment source key for its invite |
| `/promotion provider-add` — [Admin] Register another server directory | admin | `key` (text) — Short key, e.g. mydirectory<br>`name` (text) — Display name<br>`method` (text: slash-command \| website-bump \| website-vote \| listing-only) — How promotion works on this directory<br>`website?` (text) — Official website (https://…)<br>`bot-id?` (text) — Directory bot user ID (for detecting its replies)<br>`command?` (text) — Its bump command name, e.g. bump<br>`cooldown-minutes?` (integer) — Actual cooldown in minutes<br>`detect?` (true/false) — Detect its bot’s success replies (slash-command + bot ID)<br>`policy-verified?` (true/false) — You reviewed its current official rules<br>`instructions?` (text) — Manual bump instructions for members |
| `/promotion provider-remove` — [Admin] Remove a custom directory | admin | `provider` (text) — Directory provider key (e.g. disboard) |
| `/promotion provider-enable` — [Admin] Enable a directory | admin | `provider` (text) — Directory provider key (e.g. disboard) |
| `/promotion provider-disable` — [Admin] Disable a directory | admin | `provider` (text) — Directory provider key (e.g. disboard) |
| `/promotion record` — [Admin] Record a successful manual promotion EPOCH could not observe | admin | `provider` (text) — Directory provider key (e.g. disboard)<br>`member?` (user) — Who did it (leave empty if unknown)<br>`minutes-ago?` (integer) — When it happened (default: now)<br>`note?` (text) — Note for the record |
| `/promotion dashboard` — [Admin] Post or refresh the #bump dashboard | admin | — |
| `/promotion repair` — [Admin] Re-seed providers, recover reminders, restore the dashboard | admin | — |
| `/promotion export` — [Admin] Download promotion events and listings (CSV) | admin | — |

## /publish

[Admin] Cross-platform publication drafts with approval

| Command | Level | Options |
|---|---|---|
| `/publish draft` — Create a draft for review (nothing is published yet) | admin | `body` (text) — Post text<br>`targets` (text: all \| bluesky \| reddit \| discord \| bluesky,reddit) — Where to publish<br>`title?` (text) — Title (required for Reddit)<br>`link?` (text) — Source link (https://)<br>`reddit-flair?` (text) — Existing Reddit post flair |
| `/publish edit` — Edit a draft (clears any approval) | admin | `id` (integer) — Draft number<br>`body?` (text) — New text<br>`title?` (text) — New title<br>`link?` (text) — Replace the source link |
| `/publish preview` — Show each platform’s formatting | admin | `id` (integer) — Draft number |
| `/publish approve` — Approve the current version and publish | admin | `id` (integer) — Draft number |
| `/publish discard` — Discard a draft | admin | `id` (integer) — Draft number |
| `/publish status` — Delivery status per platform | admin | `id` (integer) — Draft number |
| `/publish retry` — Retry failed platforms (no duplicates) | admin | `id` (integer) — Draft number |
| `/publish history` — Recent drafts and publications | admin | — |

## /purge

Bulk-delete recent messages in this channel

| Command | Level | Options |
|---|---|---|
| `/purge` | moderator | `count` (integer) — Messages to scan (1–100)<br>`member?` (user) — Only delete messages from this member |

## /question-queue

Track unanswered Discord threads and accepted answers

| Command | Level | Options |
|---|---|---|
| `/question-queue mark` — Add this thread to the unanswered question queue | member | `title?` (text) — Short question title (defaults to thread name) |
| `/question-queue status` — See the accepted answer or status for this thread | member | — |
| `/question-queue open` — List open questions in threads you can read | member | — |
| `/question-queue accept` — Accept a message in this thread as the answer | member | `message` (text) — Message link or ID from this thread |
| `/question-queue reopen` — Mark the question in this thread as unanswered again | member | — |

## /radar

Radar intelligence

| Command | Level | Options |
|---|---|---|
| `/radar latest` — Latest discoveries | member | `page?` (integer) — Page<br>`watching?` (true/false) — Only followed targets |
| `/radar model` — Search models | member | `target` (text) — Model, family or lab<br>`page?` (integer) — Page |
| `/radar lab` — Browse a laboratory | member | `target` (text) — Model, family or lab<br>`page?` (integer) — Page |
| `/radar evidence` — Inspect evidence | member | `event` (integer) — Discovery ID<br>`revision?` (integer) — Review revision (staff) |
| `/radar timeline` — Published timeline | member | `event` (integer) — Discovery ID<br>`page?` (integer) — Page |
| `/radar compare` — Compare artifact versions | member | `event` (integer) — Discovery ID |
| `/radar watch` — Follow a target | member | `target` (text) — Model, family or lab |
| `/radar unwatch` — Unfollow a target | member | `target` (text) — Model, family or lab |
| `/radar watchlist` — View your watchlist | member | — |
| `/radar scan` — Queue a source scan | moderator | `source` (text) — Approved source |
| `/radar status` — Scanner health | moderator | — |
| `/radar sources` — Source health | moderator | `page?` (integer) — Page |
| `/radar review` — Pending reviews | moderator | `page?` (integer) — Page |
| `/radar approve` — Approve a revision | moderator | `event` (integer) — Discovery ID<br>`revision` (integer) — Revision |
| `/radar reject` — Reject a revision | moderator | `event` (integer) — Discovery ID<br>`revision` (integer) — Revision<br>`reason` (text) — Audit reason<br>`more-evidence?` (true/false) — Request more evidence |
| `/radar correct` — Correct a discovery | moderator | `event` (integer) — Discovery ID<br>`reason` (text) — Audit reason<br>`status` (text: disputed \| retracted \| unresolved \| superseded) — Correction status |
| `/radar configure server` — Server opt-in | admin | `enabled?` (true/false) — Enable server reviews |
| `/radar configure publication-mode` — Set publication mode | admin | `mode` (text: disabled \| manual \| hybrid \| confirmed-only) — Publication policy |
| `/radar configure auto-publish-threshold` — Set hybrid score floor | admin | `score` (integer) — Minimum score (85–100) |
| `/radar configure alert-channel` — Set alert channel | admin | `channel` (channel) — Destination channel<br>`flash-only?` (true/false) — Flash destination only |
| `/radar configure flash-threshold` — Set Flash score floor | admin | `score` (integer) — Minimum Flash score (85–100) |
| `/radar configure retention` — View retention | admin | — |
| `/radar configure notifications` — Set role notifications | admin | `enabled` (true/false) — Ping the opt-in role |
| `/radar pause` — Pause publication | admin | — |
| `/radar resume` — Resume publication | admin | — |
| `/radar publications` — Publication history | moderator | `page?` (integer) — Page |
| `/radar retract` — Retract a discovery | moderator | `event` (integer) — Discovery ID<br>`reason` (text) — Audit reason |
| `/radar source source-add` — Add approved source | admin | `source` (text) — Approved source |
| `/radar source source-enable` — Enable source intake | admin | `source` (text) — Approved source |
| `/radar source source-disable` — Disable source intake | admin | `source` (text) — Approved source |
| `/radar rescan` — Retry failed checkpoints | admin | `source` (text) — Approved source |
| `/radar interpret` — Private SI interpretation | moderator | `event` (integer) — Discovery ID<br>`revision` (integer) — Revision |
| `/radar report` — Radar reports | member | `period` (text: daily \| weekly \| monthly) — Reporting window |

## /radar-intel

Radar Intel: researcher findings, codenames and their lifecycle

| Command | Level | Options |
|---|---|---|
| `/radar-intel latest` — Latest tracked codenames and models | member | `page?` (integer) — Page<br>`released?` (true/false) — Include released models |
| `/radar-intel codename` — Lifecycle, evidence and attribution | member | `codename` (text) — Model, codename or alias |
| `/radar-intel researchers` — Tracked researchers and reliability | member | `status?` (text: active \| candidate \| retired) — Filter |
| `/radar-intel sources` — Monitored sources and their health | member | `page?` (integer) — Page |
| `/radar-intel permissions` — Per-provider, per-technique permissions registry | member | — |
| `/radar-intel check` — Look up on the web whether a model is already released (staff) | moderator | `codename` (text) — Any model name, tracked or not |
| `/radar-intel review` — Pending community reports (staff) | moderator | — |
| `/radar-intel add-researcher` — Track a researcher (staff) | admin | `id` (text) — Short id, e.g. an X handle<br>`name` (text) — Display name<br>`url` (text) — Profile or site URL (https)<br>`x-handle?` (text) — Follow this X account |
| `/radar-intel researcher-status` — Activate, demote or retire a researcher (staff) | admin | `researcher` (text) — Researcher<br>`status` (text: active \| candidate \| retired) — New status |
| `/radar-intel alias` — Link an alias or official name to a codename (staff) | moderator | `codename` (text) — Model, codename or alias<br>`alias` (text) — Alias or official name<br>`official?` (true/false) — This is the official release name |
| `/radar-intel debunk` — Mark a codename debunked (staff) | moderator | `codename` (text) — Model, codename or alias<br>`reason` (text) — Audit reason |
| `/radar-intel scan` — Poll a source now (staff) | moderator | `source` (text) — Intel source |
| `/radar-intel source-toggle` — Pause or resume a source (staff) | admin | `source` (text) — Intel source<br>`enabled` (true/false) — Enabled |

## /reading-club

Nominate research and join guided paper discussions

| Command | Level | Options |
|---|---|---|
| `/reading-club nominate` — Nominate a paper from the research library | member | `item` (integer) — Research library item number |
| `/reading-club list` — See nominations and open reading clubs | member | — |
| `/reading-club join` — Join a reading club: you are added to its discussion thread | member | `nomination` (integer) — Reading-club number |
| `/reading-club leave` — Leave a reading club | member | `nomination` (integer) — Reading-club number |
| `/reading-club schedule` — [Curator] Schedule a discussion as a Discord event | curator | `nomination` (integer) — Reading-club number<br>`when` (text) — UTC time like "2026-12-10 18:00", or a delay like "3d" |
| `/reading-club open` — [Curator] Open a discussion for a nomination | curator | `nomination` (integer) — Reading-club nomination number<br>`guide?` (text) — Optional short reading guide |

## /recruitment

[Staff] Invite links per recruitment source

| Command | Level | Options |
|---|---|---|
| `/recruitment sources` — List recruitment sources (or add one) | moderator | `add-key?` (text) — [Admin] New source key<br>`add-label?` (text) — [Admin] Its display name |
| `/recruitment stats` — Tracked invites and their usage | moderator | — |
| `/recruitment create` — [Admin] Create a dedicated, permanent invite for a source | admin | `source` (text) — Recruitment source<br>`channel?` (channel) — Landing channel (default: #welcome) |
| `/recruitment register` — [Admin] Assign an existing invite code to a source | admin | `code` (text) — Invite code or URL<br>`source` (text) — Recruitment source |
| `/recruitment disable` — [Admin] Stop attributing a tracked invite (the invite itself is not deleted) | admin | `code` (text) — Invite code |
| `/recruitment export` — [Admin] Download tracked invites (CSV) | admin | — |

## /reddit

The Next Epoch on Reddit: r/TheNextEpoch

| Command | Level | Options |
|---|---|---|
| `/reddit info` — Subreddit, wiki, weekly discussions and statistics | member | — |
| `/reddit latest` — Recent posts in r/TheNextEpoch | member | — |
| `/reddit stats` — Community statistics with their sources | member | — |
| `/reddit schedule` — The weekly discussion schedule | member | — |

## /reddit-admin

[Admin] EPOCH Bridge (r/TheNextEpoch) integration

| Command | Level | Options |
|---|---|---|
| `/reddit-admin status` — Integration state, heartbeat and event counts | admin | — |
| `/reddit-admin configure` — Integration settings | admin | `enabled?` (true/false) — Accept events from EPOCH Bridge<br>`publishing?` (true/false) — Allow approved drafts to target Reddit<br>`feed-channel?` (text: welcome \| rules \| verification \| server-guide \| roles \| general \| reddit-feed \| introductions \| questions \| suggestions \| memes \| off-topic \| si-discussion \| agi-and-asi \| singularity \| local-models \| si-development \| robotics \| alignment-and-safety \| transhumanism \| longevity \| anti-aging-research \| human-augmentation \| biological-immortality \| brain-computer-interfaces) — Channel for new-post notifications<br>`flairs?` (text) — Only these flairs (comma-separated; "none" = all)<br>`ignore?` (text) — Ignored accounts (comma-separated)<br>`min-interval?` (integer) — Seconds between notifications<br>`breakthrough-flair?` (text) — Existing flair for research posts ("none" to clear) |
| `/reddit-admin notifications` — Which Reddit events produce notifications | admin | `posts?` (true/false) — New posts (default on)<br>`comments?` (true/false) — New comments (default off — can be noisy)<br>`removals?` (true/false) — Take notifications down when a post is removed |
| `/reddit-admin test` — Verify the signing secret and preview a notification (nothing is posted) | admin | — |
| `/reddit-admin diagnostics` — Recent event receipts and rejections (no payloads) | admin | `filter?` (text: pending \| processed \| ignored \| rejected \| failed) — Only these receipts |
| `/reddit-admin refresh` — Read Bridge events that arrived while EPOCH was offline | admin | — |
| `/reddit-admin draft` — Create a Reddit publication draft for approval | admin | `title` (text) — Post title<br>`body` (text) — Post text (Markdown)<br>`flair?` (text) — Existing post flair |

## /reminders

Manage your private Discord message reminders

| Command | Level | Options |
|---|---|---|
| `/reminders list` — List recent reminders and delivery status | member | `after?` (integer) — Start after this reminder number |
| `/reminders cancel` — Cancel a pending reminder | member | `id` (integer) — Reminder number |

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
| `/research saved` — Your saved research library and correction flags | member | `page?` (integer) — Page of saved items |
| `/research alerts` — Set weekly correction alerts for saved research | member | `enabled` (true/false) — Include saved research corrections in a weekly DM |
| `/research config` — Admin: research settings (alias of /intelligence config) | admin | `publish-threshold?` (integer) — Minimum score to publish |
| `/research query` — Search the library and OpenAlex for research (bounded) | member | `text` (text) — What to look for |
| `/research paper` — Look up a paper or trial by DOI, PMID, arXiv ID or NCT ID | member | `id` (text) — e.g. 10.1038/…, 2401.01234, NCT01234567 |
| `/research verify` — Check a link or identifier against primary registries (retractions included) | member | `source` (text) — URL, DOI, PMID, arXiv ID or NCT ID |

## /research-tools

Curate source monitoring, archive links and coverage

| Command | Level | Options |
|---|---|---|
| `/research-tools watch` — Watch changes to a public HTTPS page | curator | `url` (text) — Page, schedule, or release log<br>`channel` (channel) — Where the before and after alert should be posted<br>`passage?` (text) — Optional exact starting phrase for the passage to watch |
| `/research-tools watches` — List source watches and their last known status | curator | — |
| `/research-tools unwatch` — Remove a source watch | curator | `id` (integer) — Watch number |
| `/research-tools coverage` — Find quiet topics, single sources, and missing primary evidence | curator | `days?` (integer) — Lookback in days (default 30)<br>`after?` (text) — Start after this topic slug<br>`after-tracker?` (text) — Start after this tracker slug |
| `/research-tools links` — List flagged saved research links and suggested replacements | curator | `after?` (integer) — Start after this item number |
| `/research-tools check-link` — Check the link for an individual archive item | curator | `item` (integer) — Archive item number |
| `/research-tools repair-link` — Apply a verified replacement and preserve the original link | curator | `item` (integer) — Archive item number |
| `/research-tools snapshot` — Export a portable HTML page for selected Observatory records | moderator | `trackers?` (text) — Tracker slugs separated by commas<br>`forecasts?` (text) — Resolved forecast numbers separated by commas |

## /review

Moderator review queue

| Command | Level | Options |
|---|---|---|
| `/review list` — Open review items | moderator | `kind?` (text: verification \| automod \| escalation \| intelligence \| radar \| radar-intel \| report \| appeal \| channel-suggestion \| case-submission) — Filter |

## /search

Research a question: plans searches, reads sources and answers with citations

| Command | Level | Options |
|---|---|---|
| `/search` | member | `query` (text) — A question, topic or comparison to research<br>`mode?` (text: smart \| quick \| deep) — Smart (default) decides how deep to go |

## /setup

Provision and maintain The Next Epoch server architecture

| Command | Level | Options |
|---|---|---|
| `/setup run` — Inspect the server, preview the provisioning plan, and apply it after confirmation | admin | `apply-identity?` (true/false) — Also set the server name/description from branding (default: no)<br>`emojis?` (text: essential \| standard \| complete) — Afterwards, offer to install the custom emoji collection<br>`expressions?` (true/false) — Afterwards, offer to install the essential stickers and soundboard sounds |
| `/setup preview` — Show what /setup would change, without changing anything | admin | — |
| `/setup repair` — Restore missing or drifted channels, roles, permissions and messages | admin | — |
| `/setup status` — Show provisioning status, drift and the last run | admin | — |
| `/setup update` — Change preset or enable extra categories/channels, then apply | admin | `preset?` (text: minimal \| standard \| full) — Provisioning preset<br>`enable?` (text) — Category or channel key to add (e.g. transhumanism, cosmism) |
| `/setup utilities` — Preview, then provision the UTILITIES category and the whole community system | admin | — |
| `/setup promotion` — Preview, then provision #bump, the Bump Reminder role and the dashboard | admin | — |
| `/setup assistant` — Preview, then provision #epoch-assistant and #bot-commands | admin | — |
| `/setup partnerships` — Preview, then provision #server-partnerships and its application panel | admin | — |
| `/setup growth` — Preview, then start recruitment tracking and growth reports | admin | — |
| `/setup backup` — Download a layout backup (and write a full database snapshot on the host) | admin | — |
| `/setup restore` — Restore settings and the managed-resource registry from a layout backup | admin | `file` (file) — epoch-layout JSON produced by /setup backup |

## /si

Your EPOCH Intelligence privacy controls

| Command | Level | Options |
|---|---|---|
| `/si privacy opt-out` — Stop the assistant using your requests or messages, and delete your history | member | — |
| `/si privacy opt-in` — Allow the assistant again | member | — |
| `/si privacy clear-history` — Delete your stored conversation history | member | — |

## /slowmode

Set channel slowmode

| Command | Level | Options |
|---|---|---|
| `/slowmode` | moderator | `seconds` (integer) — 0 to disable, max 21600<br>`channel?` (channel) — Channel (default: this one) |

## /socials

Discover all official The Next Epoch platforms

| Command | Level | Options |
|---|---|---|
| `/socials` | member | — |

## /socials-admin

[Admin] Official platforms and the community-expansion announcement

| Command | Level | Options |
|---|---|---|
| `/socials-admin announce` — Publish the community-expansion announcement in #announcements | admin | `publish-new?` (true/false) — Publish a new message even though one already exists (the old one stays) |
| `/socials-admin preview` — Privately preview the announcement | admin | — |
| `/socials-admin refresh` — Update the existing announcement in place from the registry | admin | — |
| `/socials-admin add` — Register a new official platform | admin | `key` (text) — Identifier, e.g. reddit<br>`name` (text) — Display name<br>`url` (text) — Official https:// URL<br>`category?` (text: community \| social \| directory \| resource) — Platform category<br>`button-label?` (text) — Button text, e.g. Follow on X<br>`description?` (text) — What members find there<br>`emoji?` (text) — One emoji or symbol<br>`position?` (integer) — Display order (lower first)<br>`enabled?` (true/false) — Show it (default: yes) |
| `/socials-admin edit` — Modify a platform | admin | `key` (text) — Platform<br>`name?` (text) — Display name<br>`url?` (text) — Official https:// URL<br>`category?` (text: community \| social \| directory \| resource) — Platform category<br>`button-label?` (text) — Button text<br>`description?` (text) — What members find there<br>`emoji?` (text) — One emoji or symbol ("none" to clear)<br>`position?` (integer) — Display order (lower first)<br>`enabled?` (true/false) — Show or hide it |
| `/socials-admin remove` — Remove a platform | admin | `key` (text) — Platform |
| `/socials-admin list` — Display configured platforms | admin | — |

## /soundboard

Manage The Next Epoch soundboard sounds

| Command | Level | Options |
|---|---|---|
| `/soundboard setup` — Check capacity and install the recommended soundboard sounds | admin | `preset?` (text: essential \| standard \| complete) — Collection preset |
| `/soundboard preview` — Show the plan and previews without changing anything | admin | `preset?` (text: essential \| standard \| complete) — Collection preset |
| `/soundboard list` — List the soundboard sounds collection | admin | `category?` (text) — Category |
| `/soundboard install` — Install a preset or chosen soundboard sounds | admin | `preset?` (text: essential \| standard \| complete) — Collection preset<br>`names?` (text) — Comma-separated sound names or slugs (from /soundboard list) |
| `/soundboard remove` — Delete EPOCH-installed soundboard sounds (never anyone else’s) | admin | `names` (text) — Comma-separated sound names or slugs (from /soundboard list) |
| `/soundboard sync` — Reconcile the registry with Discord (no uploads) | admin | — |
| `/soundboard repair` — Re-install missing or outdated EPOCH soundboard sounds | admin | — |
| `/soundboard export` — Download the soundboard sounds with this server’s IDs | admin | — |
| `/soundboard status` — Installed, missing and outdated assets | admin | — |

## /source

Admin: manage intelligence sources

| Command | Level | Options |
|---|---|---|
| `/source add` — Add a source | admin | `name` (text) — Display name<br>`kind` (text: rss \| arxiv \| github-releases \| pubmed \| europepmc \| crossref \| openalex \| semanticscholar \| clinicaltrials \| biorxiv \| webpage \| searxng \| hackernews \| hf-papers \| x-account) — Adapter<br>`url?` (text) — Feed/page/instance URL<br>`query?` (text) — Search query, or @handle for an X account<br>`repo?` (text) — owner/name (github-releases)<br>`categories?` (text) — SearXNG categories, such as news or science<br>`time-range?` (text: day \| week \| month) — SearXNG result age (default day)<br>`tier?` (text: priority \| general \| database \| longform) — Polling tier<br>`credibility?` (number) — 0–1 source credibility (default 0.6)<br>`priority?` (integer) — 0–100 |
| `/source remove` — Remove a source | admin | `id` (integer) — Source ID |
| `/source toggle` — Enable/disable a source | admin | `id` (integer) — Source ID<br>`enabled` (true/false) — Enabled |
| `/source priority` — Change source priority | admin | `id` (integer) — Source ID<br>`value` (integer) — 0–100 |
| `/source test` — Fetch a source definition without saving it | admin | `kind` (text: rss \| arxiv \| github-releases \| pubmed \| europepmc \| crossref \| openalex \| semanticscholar \| clinicaltrials \| biorxiv \| webpage \| searxng \| hackernews \| hf-papers \| x-account) — Adapter<br>`url?` (text) — URL<br>`query?` (text) — Query<br>`repo?` (text) — owner/name<br>`categories?` (text) — SearXNG categories, such as news or science<br>`time-range?` (text: day \| week \| month) — SearXNG result age (default day) |
| `/source watch-x` — Import a batch of X accounts, or the starter watchlist | admin | `accounts?` (text) — X handles separated by spaces or commas |
| `/source list` — List sources | admin | `page?` (integer) — Page number<br>`kind?` (text: rss \| arxiv \| github-releases \| pubmed \| europepmc \| crossref \| openalex \| semanticscholar \| clinicaltrials \| biorxiv \| webpage \| searxng \| hackernews \| hf-papers \| x-account) — Filter by source adapter |
| `/source status` — Source health: failing sources, last success, errors | admin | — |
| `/source enable` — Enable a source | admin | `id` (integer) — Source ID (see /source list) |
| `/source disable` — Disable a source | admin | `id` (integer) — Source ID (see /source list) |

## /staff-applications

[Owner] Preview or post the staff recruitment panel

| Command | Level | Options |
|---|---|---|
| `/staff-applications preview` — Privately preview the recruitment embed | owner | — |
| `/staff-applications announce` — Post an application button and optionally send one everyone reply | owner | `channel` (channel) — Public announcement destination<br>`review` (channel) — Dedicated private founder review channel<br>`reviewer` (user) — Other founder who can see the review channel<br>`notify?` (true/false) — Reply to the embed once with @everyone (default false) |
| `/staff-applications access` — Let every founder read the private review channel | owner | `review` (channel) — Private founder review channel<br>`include-trial?` (true/false) — Also let trial co-founders in (default false) |

## /staff-tools

Check permissions, configure channels and preview planned content

| Command | Level | Options |
|---|---|---|
| `/staff-tools channel` — Configure an opt-in channel or roundup destination | admin | `tool` (text: catch-up \| project-roundup \| question-roundup \| case-of-the-week) — Select the tool to configure<br>`channel` (channel) — Exact destination or catch-up channel<br>`enabled` (true/false) — Turn this tool on or off in the channel |
| `/staff-tools channels` — List opt-in channels and roundup destinations | moderator | — |
| `/staff-tools doctor` — Diagnose posting, thread, history, or role permissions | moderator | `action` (text: post \| thread \| history \| grant-role) — Action you want EPOCH to perform<br>`channel?` (channel) — Channel for the selected action<br>`role?` (role) — Role to diagnose for grant-role |
| `/staff-tools preview-layout` — Post the current read-only provisioning plan to a staff channel | admin | — |
| `/staff-tools preview-announcement` — Render draft announcement text in a staff channel | moderator | `title` (text) — Announcement title<br>`body` (text) — Draft announcement text |
| `/staff-tools preview-digest` — Preview a scheduled research edition in a staff channel | moderator | `edition` (text: daily \| weekly \| monthly \| annual) — Edition schedule to preview |

## /start-here

Find a first discussion, resource and way to participate

| Command | Level | Options |
|---|---|---|
| `/start-here paths` — List the server’s onboarding interests | member | — |
| `/start-here choose` — Choose an interest and open your path | member | `interest` (text) — Interest listed by /start-here paths |
| `/start-here set` — Set an onboarding path | moderator | `interest` (text) — Interest name<br>`discussion` (channel) — An active discussion channel<br>`resource` (text) — An approachable resource or URL<br>`participate` (text) — A concrete way to participate |

## /stats

Community statistics

| Command | Level | Options |
|---|---|---|
| `/stats` | member | `days?` (integer) — Window (default 30) |

## /sticker

Manage The Next Epoch stickers

| Command | Level | Options |
|---|---|---|
| `/sticker setup` — Check capacity and install the recommended stickers | admin | `preset?` (text: essential \| standard \| complete) — Collection preset |
| `/sticker preview` — Show the plan and previews without changing anything | admin | `preset?` (text: essential \| standard \| complete) — Collection preset |
| `/sticker list` — List the stickers collection | admin | `category?` (text) — Category |
| `/sticker install` — Install a preset or chosen stickers | admin | `preset?` (text: essential \| standard \| complete) — Collection preset<br>`names?` (text) — Comma-separated sticker names or slugs (from /sticker list) |
| `/sticker remove` — Delete EPOCH-installed stickers (never anyone else’s) | admin | `names` (text) — Comma-separated sticker names or slugs (from /sticker list) |
| `/sticker sync` — Reconcile the registry with Discord (no uploads) | admin | — |
| `/sticker repair` — Re-install missing or outdated EPOCH stickers | admin | — |
| `/sticker export` — Download the stickers with this server’s IDs | admin | — |
| `/sticker status` — Installed, missing and outdated assets | admin | — |

## /submit-case

Write an Evidence Detective case for the community (curators review it)

| Command | Level | Options |
|---|---|---|
| `/submit-case` | member | `skill` (text: rel \| cause \| bench \| proxy \| sample \| base \| error \| instr) — The reasoning skill your case practises |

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

## /support

Learn how to support the growth of The Next Epoch

| Command | Level | Options |
|---|---|---|
| `/support` | member | — |

## /timeout

Time out a member

| Command | Level | Options |
|---|---|---|
| `/timeout` | moderator | `member` (user) — Member<br>`duration` (text) — e.g. 10m, 2h, 1d (max 28d)<br>`reason?` (text) — Reason (recorded in the case)<br>`notify?` (true/false) — Send the member a DM about this action (default: yes) |

## /topic

Discussion prompts and intelligence topics

| Command | Level | Options |
|---|---|---|
| `/topic random` — Post a discussion question | member | `category?` (text: si \| longevity \| mind \| space \| society \| philosophy \| science \| robotics \| future) — Only questions from this area |
| `/topic list` — Monitored intelligence topics | member | — |
| `/topic add` — Admin: add a monitored topic | admin | `slug` (text) — id, e.g. xenobots<br>`name` (text) — Display name<br>`keywords` (text) — Comma-separated keywords<br>`channel` (channel) — Destination channel<br>`family?` (text: si \| robotics \| longevity \| biotech \| neuro \| digital \| space \| quantum \| energy \| philosophy \| economics \| emerging) — Colour family |
| `/topic remove` — Admin: remove a topic | admin | `slug` (text) — Topic |
| `/topic configure` — Admin: change keywords, exclusions or destinations | admin | `slug` (text) — Topic<br>`keywords?` (text) — Replace keywords (comma-separated)<br>`exclusions?` (text) — Replace exclusions (comma-separated)<br>`channels?` (text) — Replace destinations: channel keys or IDs, comma-separated, first = canonical<br>`enabled?` (true/false) — Enabled |

## /unban

Unban a user

| Command | Level | Options |
|---|---|---|
| `/unban` | moderator | `user-id` (text) — User ID<br>`reason?` (text) — Reason (recorded in the case) |

## /undetain

End a detention and restore the member’s roles

| Command | Level | Options |
|---|---|---|
| `/undetain` | moderator | `member` (user) — Member<br>`note?` (text) — Note for the log and the member<br>`notify?` (true/false) — Tell the member they were released (default: yes) |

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
| Remind me | Message Apps context menu. Opens a private delay form. | member with access to the original message |
| Begin Verification · Read Community Rules · Explore Server Guide | #welcome, #verification | anyone |
| Rules acknowledgement, challenge buttons, text-challenge modal | verification flow (ephemeral) | the member who started it (challenge IDs are user-bound) |
| Interest / notification role menus | #roles and after verification | verified members; only template interest/notification roles are honoured |
| Confirm / Cancel | /setup, /lockdown enable, /setup restore | only the issuing admin; single-use, expiring |
| Approve / Reject | review items in staff log channels | moderators (curators for intelligence items) |
| Read Original Source · View Related Research · Request Detailed Analysis · Discuss Discovery · Save to Research Library · Report Inaccuracy | intelligence announcements | members (rate-limited) |

