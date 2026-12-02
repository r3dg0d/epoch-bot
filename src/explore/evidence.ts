import type { Catalog } from './catalog.js';
import { CASES } from './evidence/cases.js';
import { SKILLS, type EvidenceCase, type SkillKey } from './evidence/types.js';
import { neighbours, palette, source, type Page } from './page.js';

export const EVIDENCE_HOME = 'e1';
const LETTERS = ['A', 'B', 'C'] as const;
const START_HERE = 'webb';

const byKey = new Map(CASES.map((c) => [c.key, c]));
const skillKeys = Object.keys(SKILLS) as SkillKey[];
const skillPage = (skill: SkillKey) => `e1s-${skill}`;
const casePage = (key: string) => `${EVIDENCE_HOME}-${key}`;
const inSkill = (skill: SkillKey) => CASES.filter((c) => c.skill === skill);
const level = (n: 1 | 2 | 3) => ['', 'Warm-up', 'Standard', 'Tricky'][n];

export const evidenceCatalog: Catalog = {
  name: 'Evidence Detective',
  home: EVIDENCE_HOME,
  surprise: `${EVIDENCE_HOME}-rnd`,
  resume: `${EVIDENCE_HOME}-cont`,
  startHere: casePage(START_HERE),
  groups: skillKeys.map((k) => ({
    key: k,
    title: SKILLS[k].title,
    blurb: SKILLS[k].blurb,
    page: skillPage(k),
  })),
  entries: CASES.map((c) => ({
    key: c.key,
    title: c.title,
    group: c.skill,
    blurb: `${c.field} · ${level(c.level)} · ${SKILLS[c.skill].title}`,
    page: casePage(c.key),
    tags: c.field,
  })),
};

const base = { series: 'Evidence Detective', color: palette.evidence };

function casePrompt(item: EvidenceCase, withHint: boolean): Page {
  const list = inSkill(item.skill);
  const position = list.indexOf(item) + 1;
  const id = casePage(item.key);
  return {
    ...base,
    series: `Evidence Detective · ${SKILLS[item.skill].title}`,
    title: item.title,
    description: [
      `**The real headline** · ${item.headline.outlet}\n${source(item.headline.text, item.headline.url)}`,
      `**Practice claim** · written by EPOCH\n“${item.claim}”`,
      `**Evidence**\n${item.clues.map((clue, i) => `**${i + 1}.** ${clue}`).join('\n')}`,
    ].join('\n\n'),
    fields: [
      ...(withHint ? [{ name: 'Hint · where to look', value: item.hint }] : []),
      {
        name: 'Which conclusion does the evidence support best?',
        value: item.answers.map((a, i) => `**${LETTERS[i]}.** ${a.text}`).join('\n'),
      },
    ],
    footer: `${item.field} · ${level(item.level)} · case ${position} of ${list.length} in this skill`,
    actions: [
      ...LETTERS.map((letter) => ({ label: letter, target: `${id}-${letter}`, tone: 'primary' as const })),
      ...(withHint ? [] : [{ label: 'Hint', target: `${id}-h` }]),
      { label: 'Skill cases', target: skillPage(item.skill) },
    ],
  };
}

function reveal(item: EvidenceCase, picked: 0 | 1 | 2): Page {
  const list = inSkill(item.skill);
  const { next } = neighbours(list, list.indexOf(item));
  const chosen = item.answers[picked];
  const best = item.answers[item.correct];
  const solved = picked === item.correct;
  const others = ([0, 1, 2] as const).filter((i) => i !== picked && i !== item.correct);
  return {
    ...base,
    series: `Evidence Detective · ${SKILLS[item.skill].title}`,
    title: solved ? 'Case solved' : 'Case reviewed',
    description: `You chose **${LETTERS[picked]}. ${chosen.text}**\n${solved ? '' : `The strongest conclusion is **${LETTERS[item.correct]}. ${best.text}**\n`}\n**The deciding evidence**\n${item.decisive}`,
    fields: [
      {
        name: `Your answer · ${LETTERS[picked]}`,
        value: `**Right:** ${chosen.right}\n**${solved ? 'Where to stop' : 'Too far'}:** ${chosen.far}`,
      },
      ...(solved
        ? []
        : [
            {
              name: `Best answer · ${LETTERS[item.correct]}`,
              value: `**Right:** ${best.right}\n**Where to stop:** ${best.far}`,
            },
          ]),
      ...others.map((i) => ({
        name: `Why ${LETTERS[i]} tempts`,
        value: `${item.answers[i].right} ${item.answers[i].far}`,
      })),
      { name: 'A better headline', value: `“${item.corrected}”` },
      {
        name: 'Sources',
        value: [source(item.headline.text, item.headline.url), ...item.sources].join('\n'),
      },
    ],
    footer: `Skill · ${SKILLS[item.skill].title}. ${SKILLS[item.skill].tip}`,
    actions: [
      {
        label: `Next ${SKILLS[item.skill].title.toLowerCase()} case`,
        target: casePage(next.key),
        tone: 'primary',
      },
      { label: 'Surprise me', target: evidenceCatalog.surprise },
      { label: 'Skill cases', target: skillPage(item.skill) },
      { label: 'All skills', target: EVIDENCE_HOME },
    ],
  };
}

export function evidencePage(id: string): Page | undefined {
  if (id === EVIDENCE_HOME)
    return {
      ...base,
      title: 'The case files',
      description: `Each case pairs a real headline with a claim EPOCH wrote to test you. Read three clues, pick the conclusion the evidence actually supports, then see the measurement that settles it.\n\n**${CASES.length} cases** across eight reasoning skills. New here? Start with the Webb case.`,
      fields: skillKeys.map((k) => ({
        name: `${SKILLS[k].title} · ${inSkill(k).length}`,
        value: SKILLS[k].blurb,
        inline: true,
      })),
      actions: [
        { label: 'Start here', target: casePage(START_HERE), tone: 'primary' },
        { label: 'Surprise me', target: evidenceCatalog.surprise, tone: 'primary' },
        { label: 'Continue where you left off', target: evidenceCatalog.resume },
      ],
      menu: {
        placeholder: 'Browse by reasoning skill',
        options: skillKeys.map((k) => ({
          label: `${SKILLS[k].title} · ${inSkill(k).length} cases`,
          description: SKILLS[k].blurb,
          target: skillPage(k),
        })),
      },
    };
  const skill = skillKeys.find((k) => skillPage(k) === id);
  if (skill) {
    const list = inSkill(skill);
    return {
      ...base,
      title: SKILLS[skill].title,
      description: `${SKILLS[skill].blurb}\n**Tip:** ${SKILLS[skill].tip}`,
      fields: list.map((c, i) => ({
        name: `${i + 1}. ${c.title}`,
        value: `${c.field} · ${level(c.level)}`,
        inline: true,
      })),
      actions: [
        { label: 'All skills', target: EVIDENCE_HOME },
        { label: 'Surprise me', target: evidenceCatalog.surprise },
      ],
      menu: {
        placeholder: 'Open a case',
        options: list.map((c) => ({
          label: c.title,
          description: `${c.field} · ${level(c.level)}`,
          target: casePage(c.key),
        })),
      },
    };
  }
  const match = /^e1-([a-z0-9]+)(?:-(h|[ABC]))?$/.exec(id);
  const item = match ? byKey.get(match[1]!) : undefined;
  if (!match || !item) return;
  const view = match[2];
  if (!view) return casePrompt(item, false);
  if (view === 'h') return casePrompt(item, true);
  return reveal(item, LETTERS.indexOf(view as 'A') as 0 | 1 | 2);
}
