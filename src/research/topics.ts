/** Topic families drive embed colour and briefing sections. */
export type TopicFamily =
  | 'si'
  | 'robotics'
  | 'longevity'
  | 'biotech'
  | 'neuro'
  | 'digital'
  | 'space'
  | 'quantum'
  | 'energy'
  | 'philosophy'
  | 'economics'
  | 'emerging';

export const FAMILY_COLORS: Record<TopicFamily, number> = {
  si: 0x00e5ff, // electric cyan
  longevity: 0x2ecc71, // emerald
  space: 0x6a2cff, // deep violet
  robotics: 0xc0c7d1, // silver
  digital: 0xff2bd6, // magenta (digital consciousness)
  neuro: 0xff2bd6,
  biotech: 0x14b8a6, // teal
  quantum: 0x4f46e5, // indigo
  energy: 0xffb020, // amber
  philosophy: 0xf5f7fa, // white
  economics: 0xf5f7fa,
  emerging: 0x00e5ff,
};

export const FAMILY_LABELS: Record<TopicFamily, string> = {
  si: 'Synthetic Intelligence',
  robotics: 'Robotics & Automation',
  longevity: 'Longevity',
  biotech: 'Biotechnology',
  neuro: 'Neuroscience & BCIs',
  digital: 'Digital Consciousness',
  space: 'Space Exploration',
  quantum: 'Quantum Computing',
  energy: 'Energy Technology',
  philosophy: 'Philosophy',
  economics: 'Future Economics',
  emerging: 'Emerging Technologies',
};

export interface TopicDef {
  slug: string;
  name: string;
  family: TopicFamily;
  /** Case-insensitive keyword phrases; `\b` word boundaries are applied automatically. */
  keywords: string[];
  exclusions?: string[];
  /** Provisioned channel keys, most specific first. The first resolvable one is canonical. */
  channels: string[];
}

const t = (
  slug: string,
  name: string,
  family: TopicFamily,
  keywords: string[],
  channels: string[],
  exclusions: string[] = [],
): TopicDef => ({
  slug,
  name,
  family,
  keywords,
  channels,
  exclusions,
});

export const DEFAULT_TOPICS: TopicDef[] = [
  t(
    'synthetic-intelligence',
    'Synthetic intelligence',
    'si',
    [
      'artificial intelligence',
      'machine learning',
      'deep learning',
      'neural network',
      'foundation model',
      'reinforcement learning',
    ],
    ['si-discussion'],
  ),
  t(
    'agi',
    'Artificial general intelligence',
    'si',
    ['artificial general intelligence', 'AGI', 'general-purpose agent', 'generalist agent'],
    ['agi-and-asi', 'si-discussion'],
  ),
  t(
    'asi',
    'Artificial superintelligence',
    'si',
    ['superintelligence', 'ASI', 'superhuman performance'],
    ['agi-and-asi', 'singularity'],
  ),
  t(
    'recursive-self-improvement',
    'Recursive self-improvement',
    'si',
    [
      'recursive self-improvement',
      'self-improving',
      'automated AI research',
      'AI-driven research automation',
    ],
    ['singularity', 'agi-and-asi'],
  ),
  t(
    'local-models',
    'Local language models',
    'si',
    [
      'llama.cpp',
      'GGUF',
      'quantization',
      'quantisation',
      'on-device',
      'local inference',
      'open-weight',
      'open weights',
      'small language model',
    ],
    ['local-models', 'si-development'],
  ),
  t(
    'si-development',
    'SI development',
    'si',
    [
      'large language model',
      'LLM',
      'transformer',
      'agentic',
      'AI agent',
      'benchmark',
      'fine-tuning',
      'inference',
      'code generation',
    ],
    ['si-development', 'si-discussion'],
  ),
  t(
    'robotics',
    'Robotics',
    'robotics',
    ['robot', 'robotics', 'humanoid', 'manipulation', 'locomotion', 'embodied'],
    ['robotics'],
  ),
  t(
    'automation',
    'Automation',
    'robotics',
    ['automation', 'autonomous system', 'self-driving', 'autonomous vehicle'],
    ['robotics', 'future-economics'],
  ),
  t(
    'alignment',
    'SI alignment and safety',
    'si',
    [
      'alignment',
      'AI safety',
      'interpretability',
      'mechanistic interpretability',
      'red teaming',
      'jailbreak',
      'reward hacking',
      'scalable oversight',
    ],
    ['alignment-and-safety'],
    ['sequence alignment', 'multiple alignment'],
  ),
  t(
    'singularity',
    'Technological singularity',
    'si',
    ['technological singularity', 'intelligence explosion'],
    ['singularity'],
  ),
  t(
    'transhumanism',
    'Transhumanism',
    'philosophy',
    ['transhumanism', 'transhumanist', 'posthuman'],
    ['transhumanism'],
  ),
  t(
    'longevity',
    'Longevity',
    'longevity',
    ['longevity', 'lifespan', 'healthspan', 'aging', 'ageing', 'life extension'],
    ['longevity', 'anti-aging-research'],
  ),
  t(
    'anti-aging',
    'Anti-aging research',
    'longevity',
    ['senolytic', 'senescence', 'geroscience', 'epigenetic clock', 'hallmarks of aging', 'rapamycin', 'mTOR'],
    ['anti-aging-research', 'longevity'],
  ),
  t(
    'biological-immortality',
    'Biological immortality',
    'longevity',
    ['negligible senescence', 'biological immortality', 'longevity escape velocity'],
    ['biological-immortality', 'longevity'],
  ),
  t(
    'cellular-rejuvenation',
    'Cellular rejuvenation',
    'longevity',
    ['partial reprogramming', 'Yamanaka factors', 'cellular rejuvenation', 'epigenetic reprogramming', 'OSK'],
    ['anti-aging-research', 'longevity'],
  ),
  t(
    'regenerative-medicine',
    'Regenerative medicine',
    'biotech',
    ['regenerative medicine', 'stem cell', 'organoid', 'tissue engineering', 'organ regeneration'],
    ['anti-aging-research', 'emerging-technologies'],
  ),
  t(
    'genetic-engineering',
    'Genetic engineering',
    'biotech',
    ['CRISPR', 'gene editing', 'base editing', 'prime editing', 'gene therapy'],
    ['human-augmentation', 'emerging-technologies'],
  ),
  t(
    'human-augmentation',
    'Human augmentation',
    'biotech',
    ['human augmentation', 'exoskeleton', 'prosthetic', 'bionic', 'cognitive enhancement'],
    ['human-augmentation'],
  ),
  t(
    'cryonics',
    'Cryonics',
    'longevity',
    ['cryonics', 'cryopreservation', 'vitrification'],
    ['biological-immortality', 'longevity'],
  ),
  t(
    'bci',
    'Brain-computer interfaces',
    'neuro',
    [
      'brain-computer interface',
      'brain–computer interface',
      'BCI',
      'neural implant',
      'neuroprosthetic',
      'intracortical',
    ],
    ['brain-computer-interfaces'],
  ),
  t(
    'neuroscience',
    'Neuroscience',
    'neuro',
    ['neuroscience', 'neuron', 'cortex', 'neural circuit', 'synapse'],
    ['consciousness', 'brain-computer-interfaces'],
  ),
  t(
    'connectomics',
    'Connectomics',
    'neuro',
    ['connectome', 'connectomics'],
    ['mind-uploading', 'consciousness'],
  ),
  t(
    'consciousness',
    'Consciousness research',
    'digital',
    ['consciousness', 'sentience', 'global workspace', 'integrated information theory', 'qualia'],
    ['consciousness'],
  ),
  t(
    'mind-uploading',
    'Mind uploading',
    'digital',
    ['mind uploading', 'mind upload', 'substrate-independent mind'],
    ['mind-uploading'],
  ),
  t(
    'digital-immortality',
    'Digital immortality',
    'digital',
    ['digital immortality', 'digital afterlife', 'digital twin of a person'],
    ['digital-immortality', 'mind-uploading'],
  ),
  t(
    'whole-brain-emulation',
    'Whole-brain emulation',
    'digital',
    ['whole-brain emulation', 'whole brain emulation', 'brain simulation'],
    ['mind-uploading'],
  ),
  t(
    'simulation-theory',
    'Simulation theory',
    'philosophy',
    ['simulation hypothesis', 'simulation argument', 'simulated universe'],
    ['simulation-theory'],
  ),
  t(
    'full-dive-vr',
    'Full-dive virtual reality',
    'digital',
    ['full-dive', 'full dive', 'haptic', 'immersive virtual reality'],
    ['full-dive-vr', 'virtual-worlds'],
  ),
  t(
    'virtual-worlds',
    'Virtual worlds',
    'digital',
    ['virtual world', 'metaverse', 'virtual reality', 'VR headset'],
    ['virtual-worlds', 'full-dive-vr'],
  ),
  t(
    'augmented-reality',
    'Augmented reality',
    'digital',
    ['augmented reality', 'mixed reality', 'AR glasses'],
    ['virtual-worlds'],
  ),
  t('cosmism', 'Cosmism', 'philosophy', ['cosmism', 'cosmist'], ['cosmism']),
  t(
    'accelerationism',
    'Accelerationism',
    'philosophy',
    ['accelerationism', 'e/acc', 'effective accelerationism'],
    ['accelerationism'],
  ),
  t(
    'technological-spirituality',
    'Technological spirituality',
    'philosophy',
    ['technological spirituality', 'techno-spirituality', 'religion and AI'],
    ['technological-spirituality'],
  ),
  t(
    'philosophy',
    'Philosophy',
    'philosophy',
    ['philosophy of mind', 'ethics of AI', 'moral status', 'existential risk'],
    ['philosophy'],
  ),
  t(
    'ubi',
    'Universal basic income',
    'economics',
    ['universal basic income', 'UBI', 'basic income', 'cash transfer'],
    ['future-economics'],
  ),
  t('uhi', 'Universal high income', 'economics', ['universal high income'], ['future-economics']),
  t(
    'future-economics',
    'Future economics',
    'economics',
    ['post-scarcity', 'labor market', 'labour market', 'productivity growth', 'automation and jobs'],
    ['future-economics'],
  ),
  t(
    'space-exploration',
    'Space exploration',
    'space',
    ['spacecraft', 'launch', 'lunar', 'Mars', 'Artemis', 'orbit', 'space station', 'probe', 'rover'],
    ['space-exploration'],
  ),
  t(
    'space-colonization',
    'Space colonization',
    'space',
    [
      'space settlement',
      'space colonization',
      'space colonisation',
      'lunar base',
      'Mars habitat',
      'in-situ resource utilization',
    ],
    ['space-exploration', 'future-of-humanity'],
  ),
  t(
    'astronomy',
    'Astronomy',
    'space',
    ['telescope', 'exoplanet', 'galaxy', 'astronomer', 'JWST', 'James Webb', 'black hole'],
    ['space-exploration', 'scientific-discoveries'],
  ),
  t(
    'astrobiology',
    'Astrobiology',
    'space',
    ['astrobiology', 'biosignature', 'extraterrestrial life', 'habitability'],
    ['space-exploration'],
  ),
  t(
    'quantum-computing',
    'Quantum computing',
    'quantum',
    ['quantum computing', 'quantum computer', 'qubit', 'quantum error correction', 'logical qubit'],
    ['emerging-technologies'],
  ),
  t(
    'fusion-energy',
    'Fusion energy',
    'energy',
    ['nuclear fusion', 'fusion energy', 'tokamak', 'stellarator', 'inertial confinement', 'fusion ignition'],
    ['emerging-technologies'],
  ),
  t(
    'nanotechnology',
    'Nanotechnology',
    'emerging',
    ['nanotechnology', 'nanoscale', 'molecular machine', 'nanorobot'],
    ['emerging-technologies'],
  ),
  t(
    'advanced-materials',
    'Advanced materials',
    'emerging',
    ['superconductor', 'metamaterial', 'graphene', 'novel material', 'materials discovery'],
    ['emerging-technologies'],
  ),
  t(
    'emerging-technologies',
    'Emerging technologies',
    'emerging',
    ['breakthrough technology', 'emerging technology'],
    ['emerging-technologies', 'scientific-discoveries'],
  ),
  t(
    'future-civilization',
    'Future civilization',
    'philosophy',
    ['future of humanity', 'long-term future', 'civilization', 'civilisation', 'longtermism'],
    ['future-of-humanity'],
  ),
];

export interface DefaultSource {
  name: string;
  kind: string;
  url?: string;
  query?: string;
  config?: Record<string, unknown>;
  tier: 'priority' | 'general' | 'database' | 'longform';
  credibility: number;
  priority: number;
}

/** Default monitoring interval per tier (minutes): official 15, news 30, databases 120, long-form 360. */
export const TIER_INTERVALS: Record<DefaultSource['tier'], number> = {
  priority: 15,
  general: 30,
  database: 120,
  longform: 360,
};

export const DEFAULT_SOURCES: DefaultSource[] = [
  {
    name: 'arXiv · AI & ML',
    kind: 'arxiv',
    query: 'cat:cs.AI OR cat:cs.LG OR cat:cs.CL',
    tier: 'database',
    credibility: 0.6,
    priority: 60,
  },
  {
    name: 'arXiv · Robotics',
    kind: 'arxiv',
    query: 'cat:cs.RO',
    tier: 'database',
    credibility: 0.6,
    priority: 55,
  },
  {
    name: 'arXiv · Neurons & Cognition',
    kind: 'arxiv',
    query: 'cat:q-bio.NC',
    tier: 'database',
    credibility: 0.6,
    priority: 50,
  },
  {
    name: 'arXiv · Quantum Physics (computing)',
    kind: 'arxiv',
    query: 'cat:quant-ph AND (abs:"quantum computer" OR abs:"error correction")',
    tier: 'database',
    credibility: 0.6,
    priority: 45,
  },
  {
    name: 'PubMed · Ageing & longevity',
    kind: 'pubmed',
    query:
      '(aging[MeSH Terms] OR longevity[MeSH Terms] OR senolytic*[tiab] OR "epigenetic clock"[tiab] OR "partial reprogramming"[tiab])',
    tier: 'database',
    credibility: 0.85,
    priority: 70,
  },
  {
    name: 'Europe PMC · Brain-computer interfaces',
    kind: 'europepmc',
    query: '"brain-computer interface" OR "brain computer interface" OR "neuroprosthesis"',
    tier: 'database',
    credibility: 0.85,
    priority: 65,
  },
  {
    name: 'ClinicalTrials.gov · Ageing interventions',
    kind: 'clinicaltrials',
    query: 'aging OR senolytic OR rapamycin OR "healthy longevity"',
    tier: 'longform',
    credibility: 0.9,
    priority: 60,
  },
  {
    name: 'bioRxiv · Neuroscience & ageing',
    kind: 'biorxiv',
    config: { server: 'biorxiv', categories: ['neuroscience', 'cell biology', 'genetics', 'bioengineering'] },
    tier: 'database',
    credibility: 0.55,
    priority: 45,
  },
  {
    name: 'medRxiv · Preprints',
    kind: 'biorxiv',
    config: { server: 'medrxiv', categories: [] },
    tier: 'database',
    credibility: 0.5,
    priority: 40,
  },
  {
    name: 'OpenAlex · Connectomics & emulation',
    kind: 'openalex',
    query: 'connectome OR "whole brain emulation" OR connectomics',
    tier: 'longform',
    credibility: 0.75,
    priority: 50,
  },
  {
    name: 'Crossref · Fusion energy',
    kind: 'crossref',
    query: 'fusion plasma tokamak stellarator ignition',
    tier: 'longform',
    credibility: 0.75,
    priority: 45,
  },
  {
    name: 'Semantic Scholar · Alignment',
    kind: 'semanticscholar',
    query: 'AI alignment interpretability',
    tier: 'longform',
    credibility: 0.7,
    priority: 45,
  },
  {
    name: 'NASA · News releases',
    kind: 'rss',
    url: 'https://www.nasa.gov/news-release/feed/',
    config: { sourceType: 'official' },
    tier: 'priority',
    credibility: 0.95,
    priority: 80,
  },
  {
    name: 'ESA · Top news',
    kind: 'rss',
    url: 'https://www.esa.int/rssfeed/TopNews',
    config: { sourceType: 'official' },
    tier: 'general',
    credibility: 0.95,
    priority: 70,
  },
  {
    name: 'GitHub · llama.cpp releases',
    kind: 'github-releases',
    config: { repo: 'ggml-org/llama.cpp' },
    tier: 'general',
    credibility: 0.8,
    priority: 40,
  },
];
