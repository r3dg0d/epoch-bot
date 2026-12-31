# The annual forecast

Each December the founders put their predictions for the next year on the record. EPOCH keeps the originals unchanged, lets members make their own forecasts, records outcomes with evidence, and scores everyone.

The 2027 edition has 350 predictions: 300 by Palantir (`PAL-001` to `PAL-300`) and 50 by Vincent (`VIN-001` to `VIN-050`). The public explorer is <https://thenextepoch.pages.dev/2027/>.

## Files

| Path                             | Purpose                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `forecasts/<year>/baseline.json` | The founders' wording and probabilities as submitted. Never edited.                                        |
| `baseline.sha256`                | Its checksum. The bot refuses to load an edition that does not match, and stores the checksum on first use. |
| `predictions.json`               | The same predictions plus short titles, topics, criteria, deadlines and relationships.                     |
| `edition.json`, `sources.json`   | Founders, topics, highlights, comparisons, and where answers will be checked.                              |
| `media.json`                     | The reviewed announcement films, pinned by SHA-256.                                                        |
| `src/annual/`                    | Dataset loader, storage, Discord views, scheduled jobs and the one-time announcement.                      |
| `site/forecast/`                 | The public explorer (static files).                                                                        |

The short titles, explanations and resolution criteria were written by EPOCH from each prediction's wording. They are not the founders' own words, and both the site and this guide say so.

## Members

`/forecast browse`, `category`, `founder`, `search`, `view`, `random`, `predict`, `compare`, `leaderboard`, `results` and `stats`. Replies are private. Community numbers stay hidden until a member has answered that question. Members can revise a forecast until its question closes; every revision is kept and the last one made before the event counts. `anonymous:true` hides a name on the leaderboard. `/my-data export` includes these forecasts and `/config forget-member` removes them.

`/forecast ask` is the earlier AI forecast command under a new name.

## Recording outcomes

1. The daily check moves a prediction to **Under review** after its deadline, and collects matching Radar and Intelligence headlines as private leads. A lead never changes a status.
2. A curator looks at `/forecast review` and attaches public sources with `/forecast evidence`.
3. An administrator records the outcome with `/forecast resolve`. YES and NO need an https source. NO is refused before the deadline. Set `event-date` when the event happened earlier, so later member forecasts are not scored.

Outcomes can be corrected but not rewritten: each decision is a new row in an append-only history. Ambiguous and Void predictions are not scored.

Scores: Brier (0 is perfect, 0.25 is always saying 50%), share on the right side of 50% (exact 50% forecasts are counted separately), and calibration. Members are ranked after ten scored forecasts. Founders are compared with members only on questions both answered.

## Schedule (America/Los_Angeles)

| When                              | What                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------- |
| Daily, 09:20                      | Checksum, deadlines, private leads                                                    |
| 1st of each month from February   | Update in the forecast thread. In April, July and October it is the quarterly report. |
| December 31                       | Year-end post in #announcements                                                       |
| January                           | Outcomes are checked against sources                                                  |
| February 1                        | Final scorecard in the thread                                                         |

Nothing runs in a server until its announcement has been sent. Each post is claimed in the database first, so a restart cannot repeat it. If the bot was offline, a report is posted up to three days late. No report pings anyone.

## Publishing the website

The site is static and does not depend on the bot. Republish it after recording outcomes:

```bash
sudo epoch-admin annual export > tracker.json
npm run forecast:site -- --out dist-site --media <folder with the films> --tracker tracker.json
npx wrangler@4.45.0 pages deploy dist-site --project-name thenextepoch --branch main
```

The export has statuses, public evidence and, for questions with at least five forecasts, the community median. It contains no member names or IDs.

## The announcement

```bash
sudo epoch-admin annual preflight        # checks the site, film and live commands
sudo epoch-admin annual announce         # shows the post, sends nothing
sudo epoch-admin annual announce --yes   # posts once, opens the thread, seeds it
```

If a send is never confirmed by Discord, the command stops and asks for a person to look instead of posting again.

## A new year

Add `forecasts/<year>/` with the same files, produce the checksum, and deploy. Earlier editions keep working.

## Rolling back

Pause everything with `/features set forecasts false`. To remove the data, deploy the previous version and drop the six `annual_*` tables listed in `migrations/040_annual_forecast.sql`; take a backup first.
