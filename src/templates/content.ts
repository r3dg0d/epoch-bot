/** Community-facing copy. All of it can be overridden per guild (rules) or via branding config. */

export const DEFAULT_RULES: string[] = [
  'Respect other members. Disagree with ideas, never attack people.',
  'Intellectual freedom matters: constructive disagreement is welcome and expected.',
  'Distinguish scientific evidence from speculation, and label predictions as predictions.',
  'No harassment, threats, hate speech, or targeted abuse.',
  'No scams, malicious links, or spam.',
  'Do not present unverified medical claims as established treatments. Nothing here is medical advice.',
  'Respect privacy and personal autonomy. Do not share anyone’s personal information.',
  'Do not pressure anyone to adopt philosophical, political, or religious beliefs.',
  'Skeptics and alternative viewpoints are welcome — evidence-based criticism of SI, transhumanism, accelerationism, and every other idea here is part of the mission.',
  'Follow Discord’s Terms of Service and Community Guidelines.',
];

export const WELCOME_TEXT = [
  'Humanity stands at the threshold of unprecedented technological transformation.',
  '',
  'The Next Epoch is a community dedicated to exploring synthetic intelligence, transhumanism, radical longevity, digital consciousness, and the future of civilization.',
  '',
  'Whether you are a researcher, developer, futurist, philosopher, or curious observer, you are welcome here.',
  '',
  'Verify your account to begin exploring the community.',
].join('\n');

export const VERIFICATION_TEXT = [
  'EPOCH uses a short, privacy-preserving check to keep automated accounts out.',
  '',
  '**How it works**',
  '1. Acknowledge the community rules.',
  '2. Complete a quick challenge — a visual one, or an accessible text alternative.',
  '3. You receive access to the community.',
  '',
  'EPOCH never asks for passwords, tokens, identification documents, or biometric data. Completing the check is an anti-spam measure only — it does not prove anyone’s real-world identity.',
].join('\n');

export const SERVER_GUIDE_SECTIONS: Array<{ title: string; body: string }> = [
  { title: '◈ Information', body: 'Rules, announcements, this guide, and role selection.' },
  {
    title: '◈ The Commons',
    body: 'General conversation, introductions, questions, suggestions, and off-topic.',
  },
  {
    title: '◈ Synthetic Intelligence',
    body: 'SI capabilities, AGI/ASI, the singularity, local models, development, robotics, and alignment.',
  },
  {
    title: '◈ Transhumanism',
    body: 'Longevity, augmentation, and brain-computer interfaces — evidence first, never medical advice.',
  },
  {
    title: '◈ Digital Transcendence',
    body: 'Consciousness, mind uploading, simulation theory, and full-dive VR.',
  },
  {
    title: '◈ Philosophy & Civilization',
    body: 'Philosophy, accelerationism, cosmism, future economics, and structured debates.',
  },
  {
    title: '◈ Science & Research',
    body: 'Discoveries, papers, space exploration, emerging technology, and predictions.',
  },
  {
    title: '◈ Intelligence Network',
    body: 'Automated, source-linked research briefings from the EPOCH Intelligence Network.',
  },
  {
    title: '◈ Build the Future',
    body: 'Show your projects, find collaborators, and contribute to open source.',
  },
  {
    title: 'Useful commands',
    body: '`/verify` · `/research latest` · `/research search` · `/topic random` · `/suggest` · `/report` · `/profile`',
  },
];

/** Discussion prompts for `/topic random` and the optional daily discussion question. */
export const DISCUSSION_TOPICS: string[] = [
  'What capability would convince you that a synthetic intelligence is generally intelligent?',
  'Which is more likely first: robust longevity escape velocity or AGI? Why?',
  'Would a perfect mind upload be you, or a copy of you? Does the distinction matter?',
  'What is the strongest argument against accelerationism you have encountered?',
  'Which biomarker of ageing do you trust least, and why?',
  'How should a society distribute the gains from widespread automation?',
  'What would change your mind about the simulation hypothesis?',
  'Which open problem in AI alignment deserves more attention than it gets?',
  'What does a responsible path to brain-computer interfaces look like?',
  'If you could fund one moonshot research programme, which would it be?',
  'Is consciousness substrate-independent? What evidence could settle it?',
  'What is the most over-hyped technology right now, and what is under-hyped?',
  'What would a post-scarcity economy still need to ration?',
  'Should space settlement be a priority before Earth’s problems are solved?',
  'What is the best evidence that a longevity intervention works in humans today?',
  'How do we tell genuine scientific breakthroughs from press-release hype?',
  'Is full-dive VR a liberation or a trap?',
  'What role should open-source models play in the future of SI?',
  'Which skeptical critique of transhumanism do you find most compelling?',
  'What should the first contact protocol with a superintelligence look like?',
  'Which historical technological transition is the best analogy for SI?',
  'How would universal high income change what people choose to do?',
  'What is one prediction about 2035 you would bet on?',
  'Which ethical framework best handles digital minds?',
  'What makes a forecast useful even when it turns out wrong?',
  'How much of human identity survives radical cognitive enhancement?',
  'Which robotics bottleneck — hardware, data, or control — matters most?',
  'Is recursive self-improvement bounded by physics, data, or something else?',
  'Should cryonics be considered a medical procedure, a gamble, or neither?',
  'What does “technological spirituality” mean to you — if anything?',
];

export const STATUS_LINES = {
  ok: '◈ Operational',
  degraded: '◇ Degraded',
  down: '◆ Offline',
};
