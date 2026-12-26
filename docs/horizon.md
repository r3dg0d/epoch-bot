# The Horizon Challenge

An annual community forecasting competition, conceived by **Palantír**. Members find one overlooked scientific
or technological development and argue what it could do to civilization in thirty years (2027 → 2057, 2028 →
2058, and so on). EPOCH runs every edition by itself once it has been staged.

## Calendar

Every edition uses the same Pacific wall-clock times. For 2027:

| Moment | Pacific | Unix | What EPOCH does |
|---|---|---:|---|
| Teaser | 31 Dec 2026, 12:00 | 1798747200 | Opens the channels, registers `/horizon`, creates the native launch event, posts rules, scoring and the teaser |
| Launch | 1 Jan 2027, 12:00 | 1798833600 | Launch post, plus one `@everyone` in #announcements |
| Reminder | 12 Jan, 12:00 | 1799784000 | "Submissions close soon" (no ping) |
| Submissions close | 14 Jan, 23:59 | 1799999940 | Closing notice |
| Voting opens | 15 Jan, 12:00 | 1800043200 | Voting instructions |
| Reminder | 19 Jan, 12:00 | 1800388800 | "Voting closes soon" (no ping) |
| Voting closes | 21 Jan, 23:59 | 1800604740 | Closing notice |
| Winners | 22 Jan, 12:00 | 1800648000 | Final results, roles, permanent archive posts |

The store checks deadlines at the exact timestamp of each submission or ballot, so a late or stopped scheduler
never extends or shortens a window.

## Setting it up

1. Deploy EPOCH. Until the teaser, `/horizon` is not registered with Discord, so nothing gives the event away.
2. `sudo epoch-admin horizon preview` prints every announcement. `sudo epoch-admin horizon stage` shows the plan.
3. `sudo epoch-admin horizon stage --yes` creates the category, seven channels and three winner roles, all
   hidden. **This arms the event:** from here EPOCH publishes each phase on time without another step.
4. `sudo epoch-admin horizon status` should list seven `hidden` channels.

Staging copies the access rules of `#general`: whoever can read and write there will be able to in the
discussion channel. Announcement, rules, voting, hall-of-fame and archive channels are read-only, and members
can reply inside entry threads but not open their own forum posts. It refuses to run if a channel, category or
role with the same name already exists and is not its own. Administrators can always see hidden channels.

After the teaser the channels belong to staff. EPOCH does not rewrite their permissions again, but do not rename
or delete the seven channels or the category: EPOCH finds them by name and stops publishing if one is missing.

## Entries

`/horizon submit` opens a private panel with a field menu and four short forms. Every form is saved as it is
sent. **Submit entry** makes it the member's one entry and opens its thread in `#research-submissions`;
submitting again adds a revision and edits the same post. The original and every revision are kept.

EPOCH checks structure (all fields, lengths, confidence 0–100, two different public links). It never opens the
links and does not claim that a source is credible.

## Scoring

Ballots score five criteria from 1 to 5: impact 30%, plausibility 25%, originality 20%, research 15%,
explanation 10%. With `n` eligible ratings, weighted mean `m`, and the pooled weighted mean `μ` of all eligible
ballots (3 if there are none):

```
adjusted = (n × m + 3 × μ) / (n + 3)
```

- At least two different eligible voters are needed to rank or win anything. Otherwise awards stay unfilled.
- Ties: adjusted impact, adjusted plausibility, earlier submission, lower entry number.
- Voters must have joined before the launch, with an account at least seven days old by then. No self-votes. One
  ballot per entry, replaceable until voting closes.
- Recognitions: Most Overlooked Discovery (originality), Most Transformative Technology (impact), Best Scientific
  Analysis (mean of plausibility and research), Most Ambitious Prediction (mean of impact and originality),
  Community Favorite (unadjusted weighted mean).

Results are calculated once and stored. SQLite triggers then refuse changes to that edition's results, entries
and ballots; revisions and assessments are append-only from the start.

## Running an edition

| Situation | What to do |
|---|---|
| Something is wrong, stop everything | `/horizon pause`, or `sudo epoch-admin horizon pause --yes`. Submissions, votes and announcements stop. |
| Continue | `/horizon resume`. Deadlines do not move. Overdue posts for the *current* phase go out within minutes (within the hour outside January). |
| Rule-breaking entry | `/horizon exclude-entry`. Its thread is locked and it leaves lists and results. `undo:true` reverses it. |
| Vote manipulation | `/horizon exclude-voter`. All of that voter's ballots stop counting. `undo:true` reverses it. |
| Winners look wrong | Decide **before 22 January, noon**. Pause first if you need longer: results are calculated when you resume, and cannot be changed afterwards. |
| Tie or too few votes | Nothing. The rules above decide, and unfilled awards are announced as such. |
| A year later | `/horizon assess` with a status and an evidence link. It is added to the record and posted in the archive. |

Exclusions, pauses, assessments and submissions are in the audit log. Ballots are deliberately not.

## How it recovers

Every message, role, event and thread is a separate step with a stored receipt. After a restart EPOCH checks
which receipts are missing for the current phase and does only those. If Discord accepted a message but the reply
was lost, EPOCH recognises its own footer instead of posting again. A failing step is retried after 1, 2, 4 … 60
minutes without holding up the rest; look for `Horizon step failed` in `journalctl -u epoch`.

The launch ping is **at most once**. EPOCH records the attempt before sending. If the outcome is unclear, or the
launch is more than two hours late, it posts the notice without `@everyone`.

A phase missed completely is not announced afterwards, except final results.

## Next year

Nothing to run. In December EPOCH switches to the next edition, and at the teaser it creates that year's three
roles and posts new rules in the same channels. The 2027 images name their year, so later editions publish without
images unless you add files with the year at the end, such as `assets/horizon/announcement-teaser-2028.png` or
`scheduled-event-cover-2028.png`. Base names: `main-event-banner`, `scheduled-event-cover`,
`announcement-teaser`, `submissions-open`, `community-voting`, `winner-announcement`, `annual-award-emblem`,
`visual-timeline`.

## Data

`migrations/038_horizon_challenge.sql` adds eight `horizon_*` tables and changes nothing else. They are part of the
normal backups, and `epoch-admin restore-drill` checks entries, revisions, ballots and assessments.
`/config forget-member` deletes a member's drafts and ballots. Published entries stay in the archive.
