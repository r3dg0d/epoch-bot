import { EmbedBuilder } from 'discord.js';
import { field, sanitizeInline as safe, truncate } from '../services/embeds.js';
import {
  HORIZON_TZ,
  MILESTONE_OFFSETS,
  MIN_RATERS,
  PRIOR_STRENGTH,
  content,
  dates,
  type Assessment,
  type AssessmentStatus,
  type Entry,
  type EntryPayload,
  CHANNELS,
  type HorizonChannel,
  type Ranked,
  type Results,
} from './model.js';

const CYAN = 0x00e5ff;
const VIOLET = 0x9a75ff;
/** Channel IDs by canonical name, so every message can be previewed without Discord. */
export type LaneIds = Record<HorizonChannel, string>;

const base = (title: string, description: string, color = VIOLET) =>
  new EmbedBuilder().setTitle(title).setColor(color).setDescription(description);
const seconds = (ms: number) => Math.floor(ms / 1000);
export const when = (ms: number) => `<t:${seconds(ms)}:F> (<t:${seconds(ms)}:R>)`;

export const awardNames = (year: number) => [
  `Horizon Laureate ${year}`,
  `Distinguished Futurist ${year}`,
  `Emerging Visionary ${year}`,
];
const MEDALS = ['🥇', '🥈', '🥉'];
export const STATUS_EMOJI: Record<AssessmentStatus, string> = {
  Achieved: '🟢',
  'Ahead of Schedule': '🔵',
  'On Track': '🟡',
  'Behind Schedule': '🟠',
  Disproven: '🔴',
  'Insufficient Evidence': '⚪',
};

export function scheduleText(year: number) {
  const d = dates(year);
  return [
    `**Official launch, submissions open:** ${when(d.launch)}`,
    `**Submissions close:** ${when(d.submissionsClose)}`,
    `**Community voting opens:** ${when(d.votingOpen)}`,
    `**Voting closes:** ${when(d.votingClose)}`,
    `**Winners announced:** ${when(d.winners)}`,
  ].join('\n');
}

export function entryEmbed(e: Entry, payload: EntryPayload = content(e), revision = e.revision) {
  const b = base(
    `#${e.id} · ${truncate(safe(payload.title), 90)}`,
    `By <@${e.author_id}> · ${safe(payload.field)}\nHorizon ${e.year} → ${e.year + 30} · submitted <t:${seconds(e.created_at)}:f> · revision ${revision}`,
  );
  field(b, `Current state in ${e.year}`, safe(payload.current));
  field(b, 'The breakthrough', safe(payload.breakthrough));
  field(b, `The world of ${e.year + 30}`, safe(payload.future));
  field(
    b,
    'Development timeline',
    payload.milestones.map((m, i) => `**${e.year + MILESTONE_OFFSETS[i]!}** ${safe(m)}`).join('\n'),
  );
  field(b, 'Civilizational impact', safe(payload.impact));
  field(b, 'Bottlenecks and limitations', safe(payload.limitations));
  field(b, 'Confidence', `${payload.confidence}%`);
  field(b, 'Sources', safe(payload.sources));
  field(b, 'AI assistance', safe(payload.aiDisclosure));
  field(b, 'Supporting material', safe(payload.supporting));
  return b;
}

export function rulesEmbed(year: number) {
  const e = base(
    `Horizon Challenge ${year} → ${year + 30} · Rules`,
    [
      `Find one specific, overlooked scientific or technological development and forecast what it could do to civilization by **${year + 30}**. Name the mechanism, experiment or research direction. “AI will change everything” is not an entry.`,
      `**One entry per person.** Submit with \`/horizon submit\`, which walks you through a short form and saves a draft after every step. You can revise until submissions close. Every revision is kept, and the last accepted one is final. Accepted entries stay in the public archive permanently, under your name.`,
      `**What an entry needs**\n• the technology or discovery, and its field\n• what has actually been demonstrated by ${year}\n• why it is unusual or overlooked\n• the world of ${year + 30}\n• milestones for ${MILESTONE_OFFSETS.map((o) => year + o).join(', ')}\n• its impact on civilization, and what could stop it\n• your confidence, from 0 to 100%\n• at least two different source links, primary research preferred\n• how you used AI, or that you did not`,
      `**Conduct.** The analysis must be your own. AI-assisted research is fine when you say how you used it. No invented sources or data, no plagiarism, no vote manipulation, no alternate accounts. Similar topics are welcome when the mechanism or the analysis differs. Keep what is demonstrated separate from what you predict, and critique ideas, not people.`,
      `EPOCH checks that an entry is complete. It does not check that a source is right, so read critically and tell staff about anything misleading. Add diagrams, papers and videos as replies in your entry’s thread.`,
    ].join('\n\n'),
  );
  field(e, 'Schedule (shown in your local time)', scheduleText(year));
  field(
    e,
    'Awards: permanent, cosmetic roles',
    awardNames(year)
      .map((name, i) => `${MEDALS[i]} ${name}`)
      .join('\n') + '\nNo cash, Nitro or other paid prizes, and no extra permissions.',
  );
  field(e, 'Credit', 'The Horizon Challenge was conceived by **Palantír**.');
  return e;
}

export function methodEmbed(year: number) {
  const launch = seconds(dates(year).launch);
  const e = base(
    'How scoring works',
    [
      `Rate entries with \`/horizon vote\`. Ballots are private: nobody sees your ratings, and no counts or scores are shown while voting is open. You have one ballot per entry, and changing it replaces the old one.`,
      `**Rate each criterion from 1 to 5**\n• **30%** potential civilizational impact\n• **25%** scientific and technical plausibility\n• **20%** originality and obscurity\n• **15%** research quality and evidence\n• **10%** explanation and forecasting`,
      `**Who can vote.** Members who joined this server before <t:${launch}:F>, using an account that was at least seven days old at that moment. Leaving and rejoining after the launch resets your join date. You cannot rate your own entry.`,
    ].join('\n\n'),
  );
  field(
    e,
    'The formula',
    `\`adjusted = (n × m + ${PRIOR_STRENGTH} × μ) / (n + ${PRIOR_STRENGTH})\`\n**n** is the number of eligible ratings an entry received, **m** its weighted average, and **μ** the weighted average of all eligible ballots (3 if there are none). This keeps one or two extreme ratings from deciding the result.`,
  );
  field(
    e,
    'Minimums and ties',
    `An entry needs ratings from at least ${MIN_RATERS} different eligible voters to win anything. If too few entries qualify, awards stay unfilled. Ties are broken by adjusted impact, then adjusted plausibility, then the earlier submission.`,
  );
  field(
    e,
    'Archive recognitions',
    [
      '**Most Overlooked Discovery:** highest adjusted originality',
      '**Most Transformative Technology:** highest adjusted impact',
      '**Best Scientific Analysis:** highest average of plausibility and research',
      '**Most Ambitious Prediction:** highest average of impact and originality',
      '**Community Favorite:** highest weighted average before adjustment',
    ].join('\n') + '\nThe tie rules above apply. One entry can hold several.',
  );
  field(
    e,
    'Review',
    'Staff can exclude an entry or a voter for a documented rule violation until results are final. Every exclusion is logged with a reason. Staff cannot edit scores.',
  );
  return e;
}

export type AnnouncementKind =
  | 'teaser'
  | 'launch'
  | 'launch-summary'
  | 'submit-reminder'
  | 'closed'
  | 'voting'
  | 'vote-reminder'
  | 'vote-closed'
  | 'annual-review';

const OPENING = `Somewhere in a laboratory, a university, a research paper, or an overlooked experiment, the foundations of humanity’s future may already exist.

The technologies that will define civilization thirty years from now could be sitting right in front of us.

**Your challenge is to find them.**`;

export function announcement(year: number, kind: AnnouncementKind, l: LaneIds) {
  const horizon = year + 30;
  const d = dates(year);
  switch (kind) {
    case 'teaser': {
      const e = base(
        `🌌 The Horizon Challenge · ${year} Edition: The World of ${horizon}`,
        `${OPENING}\n\nThe Next Epoch’s annual forecasting competition, conceived by **Palantír**, opens ${when(d.launch)}. Until then, read the rules in <#${l['challenge-rules']}> and start looking for the discovery everyone else has missed.`,
      );
      return field(e, 'Schedule', scheduleText(year));
    }
    case 'launch': {
      const e = base(
        `🌌 The Horizon Challenge ${year} is open`,
        `Pick one discovery whose potential the world is underestimating. Show the evidence, explain the mechanism, and forecast what it does to civilization by **${horizon}**.\n\n**To enter,** run \`/horizon submit\`. It takes you through a short form and saves a draft as you go. You can revise until ${when(d.submissionsClose)}.\n\nThe strongest entries earn permanent winner roles. Every accepted forecast goes into the archive, where we will check it against reality each year.\n\nThank you to **Palantír**, who came up with the challenge.`,
        CYAN,
      );
      field(e, 'Schedule', scheduleText(year));
      return field(
        e,
        'Where to go',
        `Rules and scoring: <#${l['challenge-rules']}>\nEntries: <#${l['research-submissions']}>\nDiscussion: <#${l['horizon-discussion']}>`,
      );
    }
    case 'launch-summary':
      return base(
        `🌌 The Horizon Challenge ${year} is open`,
        `Find one overlooked discovery that could reshape civilization by **${horizon}**, and make the case for it. Conceived by **Palantír**, the challenge is open to everyone here until ${when(d.submissionsClose)}.\n\nEnter with \`/horizon submit\`. Details are in <#${l['horizon-challenge']}> and the rules are in <#${l['challenge-rules']}>.`,
        CYAN,
      );
    case 'submit-reminder':
      return base(
        '🔬 Submissions close soon',
        `Enter or revise with \`/horizon submit\` before ${when(d.submissionsClose)}. A saved draft is not an entry until you press **Submit entry**.`,
      );
    case 'closed':
      return base(
        '⌛ Submissions are closed',
        `Every accepted forecast is now final. Read them in <#${l['research-submissions']}>. Voting opens ${when(d.votingOpen)}.`,
      );
    case 'voting':
      return base(
        '🗳️ Community voting is open',
        `Read the entries in <#${l['research-submissions']}>, then rate them privately with \`/horizon vote\`. The entry number is at the start of each thread’s title.\n\nScore five criteria from 1 to 5: impact, plausibility, originality, research, and explanation. Rate as many entries as you like, and change a rating any time before ${when(d.votingClose)}.\n\nCounts and scores stay hidden until winners are announced ${when(d.winners)}. How scoring works: <#${l['challenge-rules']}>.`,
        CYAN,
      );
    case 'vote-reminder':
      return base(
        '🗳️ Voting closes soon',
        `Rate entries privately with \`/horizon vote\` before ${when(d.votingClose)}.`,
      );
    case 'vote-closed':
      return base(
        '⌛ Voting is closed',
        `Thank you to everyone who read and rated the entries. Winners will be announced in <#${l['hall-of-fame']}> ${when(d.winners)}.`,
      );
    case 'annual-review':
      return base(
        '🔭 How are the earlier forecasts doing?',
        `Look back with \`/horizon archive\` and share new evidence in <#${l['horizon-discussion']}>. Staff record each assessment with a source; the original forecasts never change.\n\n${Object.entries(
          STATUS_EMOJI,
        )
          .map(([status, emoji]) => `${emoji} ${status}`)
          .join(' · ')}`,
      );
  }
}

const rankText = (r: Ranked) =>
  `#${r.entryId} · **${safe(r.title)}** by <@${r.authorId}>\n${r.score.toFixed(2)} out of 5 from ${r.ratings} ratings`;
export function resultEmbed(result: Results) {
  const e = base(
    `🏆 Horizon Challenge ${result.year} · Hall of Fame`,
    result.podium.length
      ? result.podium
          .map((r, i) => `${MEDALS[i]} **${awardNames(result.year)[i]}**\n${rankText(r)}`)
          .join('\n\n')
      : `No entry received ratings from at least ${MIN_RATERS} eligible voters, so no awards were given this year.`,
    CYAN,
  );
  field(
    e,
    'Archive recognitions',
    Object.entries(result.secondary)
      .map(([award, r]) => `**${award}:** ${r ? `#${r.entryId} · ${safe(r.title)}` : 'not awarded'}`)
      .join('\n'),
  );
  return field(
    e,
    'Scoring',
    `Adjusted weighted scores from 1 to 5. The average across all eligible ballots was ${result.priorMean.toFixed(2)}. Individual ballots stay private. Full ranking: \`/horizon leaderboard year:${result.year}\`.`,
  );
}
export function winnersNotice(result: Results, l: LaneIds) {
  return base(
    `🏆 The Horizon Challenge ${result.year} has concluded`,
    `The results are in <#${l['hall-of-fame']}>. Every accepted forecast is preserved in <#${l['prediction-archive']}>, ready to be checked against reality.\n\nThank you to everyone who researched, wrote, read and voted, and to **Palantír** for the idea.`,
    CYAN,
  );
}
export function assessmentEmbed(e: Entry, a: Pick<Assessment, 'assessed_year' | 'status' | 'evidence'>) {
  return base(
    `${STATUS_EMOJI[a.status]} ${a.status} · #${e.id} ${truncate(safe(content(e).title), 90)}`,
    `${a.assessed_year} assessment of a ${e.year} forecast by <@${e.author_id}>. The original is unchanged: \`/horizon archive id:${e.id}\`.\n\n${safe(a.evidence)}`,
  );
}

/** Every scheduled message as plain text, for review before anything is published. */
export function previewText(year: number): string {
  const ids = Object.fromEntries(CHANNELS.map((c) => [c, c])) as LaneIds;
  const d = dates(year);
  const show = (at: number, where: string, e: EmbedBuilder, note = '') => {
    const text = [
      e.data.title,
      e.data.description,
      ...(e.data.fields ?? []).map((f) => `[${f.name}]\n${f.value}`),
    ].join('\n\n');
    // Channel mentions and timestamps read as names and Pacific times here.
    const plain = text
      .replace(/<#([a-z-]+)>/g, '#$1')
      .replace(/ \(<t:\d+:R>\)/g, '')
      .replace(/<t:(\d+):[Ff]>/g, (_, s: string) => pacificText(Number(s) * 1000));
    return `=== ${pacificText(at)} · #${where}${note}\n\n${plain}\n`;
  };
  const say = (at: number, where: HorizonChannel, kind: AnnouncementKind) =>
    show(at, where, announcement(year, kind, ids));
  const empty: Results = { year, priorMean: 3, ranked: [], podium: [], secondary: {} };
  return [
    show(d.teaser, 'challenge-rules', rulesEmbed(year)),
    show(d.teaser, 'challenge-rules', methodEmbed(year)),
    say(d.teaser, 'horizon-challenge', 'teaser'),
    say(d.launch, 'horizon-challenge', 'launch'),
    show(d.launch, 'announcements', announcement(year, 'launch-summary', ids), ' · the only @everyone'),
    say(d.reminder, 'horizon-challenge', 'submit-reminder'),
    say(d.submissionsClose, 'horizon-challenge', 'closed'),
    say(d.votingOpen, 'community-voting', 'voting'),
    say(d.voteReminder, 'community-voting', 'vote-reminder'),
    say(d.votingClose, 'community-voting', 'vote-closed'),
    show(d.winners, 'hall-of-fame', resultEmbed(empty), ' · as it reads if nobody qualifies'),
    show(d.winners, 'horizon-challenge', winnersNotice(empty, ids)),
  ].join('\n');
}
const pacificText = (ms: number) =>
  new Intl.DateTimeFormat('en-US', { timeZone: HORIZON_TZ, dateStyle: 'full', timeStyle: 'short' }).format(
    ms,
  ) + ' Pacific';
