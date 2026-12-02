import { source } from '../page.js';
import type { Tree } from './types.js';

const chm = (label: string, slug: string) =>
  source(`Computer History Museum · ${label}`, `https://www.computerhistory.org/siliconengine/${slug}/`);

export const COMPUTING_TREES: readonly Tree[] = [
  {
    key: 'microprocessors',
    name: 'Microprocessors',
    collection: 'computing',
    question: 'How did a room full of switches shrink onto a chip smaller than a fingernail?',
    summary:
      'The transistor replaced fragile vacuum tubes. Integrated circuits put many on one piece of silicon, and the microprocessor put a whole computer’s logic on a single chip.',
    trunk: ['transistor', 'planar', 'ic', 'i4004', 'scaling'],
    nodes: {
      tubes: {
        date: '1945',
        title: 'Computers built from vacuum tubes',
        account: 'ENIAC used about 18,000 vacuum tubes, filled a large room and drew around 150 kilowatts.',
        inherited: 'Radio valves and wartime electronics.',
        enabled: 'Electronic computing, along with a clear need for something smaller and more reliable.',
        links: [
          source('Penn Engineering · ENIAC', 'https://www.seas.upenn.edu/about/history-heritage/eniac/'),
        ],
        edges: [{ to: 'transistor', kind: 'parallel', label: 'The replacement' }],
        branch: 'side branch',
      },
      transistor: {
        date: '1947',
        title: 'The transistor',
        account:
          'John Bardeen and Walter Brattain, in William Shockley’s group at Bell Labs, built the first point-contact transistor from germanium.',
        inherited: 'Quantum theory of solids and wartime radar crystal research.',
        enabled: 'Small, low-power switches and amplifiers without heated filaments.',
        links: [
          source('Nobel Prize in Physics 1956', 'https://www.nobelprize.org/prizes/physics/1956/summary/'),
          chm('point-contact transistor', 'invention-of-the-point-contact-transistor'),
        ],
        edges: [
          { to: 'tubes', kind: 'parallel', label: 'What it replaced' },
          { to: 'planar', kind: 'dependency', label: 'Make them flat' },
          { to: 'solar-panels_junction', kind: 'dependency', label: 'Lent to solar cells' },
        ],
      },
      planar: {
        date: '1959',
        title: 'The planar process',
        account:
          'Jean Hoerni at Fairchild protected silicon with an oxide layer and built transistors flat on the surface using photographic patterning.',
        inherited: 'Silicon transistors and oxide-masking techniques.',
        enabled: 'Reliable transistors that could be wired together on the same flat surface.',
        links: [chm('the planar process', 'practical-monolithic-integrated-circuit-concept-patented')],
        edges: [
          { to: 'transistor', kind: 'dependency', label: 'Better transistors' },
          { to: 'ic', kind: 'dependency', label: 'Wire them on-chip' },
        ],
      },
      ic: {
        date: '1958–1959',
        title: 'The integrated circuit',
        account:
          'Jack Kilby at Texas Instruments built a circuit from one piece of germanium. Robert Noyce at Fairchild patented a silicon version with planar wiring, the design industry adopted.',
        inherited: 'The planar process and the push to shrink military electronics.',
        enabled: 'Whole circuits manufactured at once, getting cheaper as they shrank.',
        links: [
          source(
            'Nobel Prize in Physics 2000 · Jack Kilby',
            'https://www.nobelprize.org/prizes/physics/2000/kilby/facts/',
          ),
          source('Google Patents · Noyce, US2981877', 'https://patents.google.com/patent/US2981877A'),
        ],
        edges: [
          { to: 'planar', kind: 'dependency', label: 'Built with planar' },
          { to: 'kilby', kind: 'parallel', label: 'Two inventors' },
          { to: 'i4004', kind: 'dependency', label: 'A CPU on one chip' },
        ],
      },
      kilby: {
        date: '1958',
        title: 'Kilby’s germanium chip',
        account:
          'Kilby’s first circuits used gold wires bonded between components on a germanium slab. They proved the concept but were hard to mass-produce.',
        inherited: 'Discrete components and hand assembly.',
        enabled: 'A shared patent dispute and recognition; Noyce’s planar version won in manufacturing.',
        links: [
          source(
            'Nobel Prize in Physics 2000 · Jack Kilby',
            'https://www.nobelprize.org/prizes/physics/2000/kilby/facts/',
          ),
        ],
        edges: [{ to: 'ic', kind: 'parallel', label: 'Noyce’s version' }],
        branch: 'parallel',
      },
      i4004: {
        date: '1971',
        title: 'The Intel 4004',
        account:
          'Intel’s 4004, designed for a Busicom calculator, put a 4-bit central processor on one chip with about 2,300 transistors.',
        inherited: 'Integrated-circuit manufacturing and MOS silicon-gate technology.',
        enabled: 'Programmable logic cheap enough for calculators, then personal computers.',
        links: [
          source(
            'Intel · the story of the 4004',
            'https://www.intel.com/content/www/us/en/history/virtual-vault/articles/the-intel-4004.html',
          ),
        ],
        edges: [
          { to: 'ic', kind: 'dependency', label: 'Built on ICs' },
          { to: 'scaling', kind: 'dependency', label: 'Then: scaling' },
          { to: 'gui_alto', kind: 'influence', label: 'Personal computers' },
        ],
      },
      scaling: {
        date: '1965 onward',
        title: 'Moore’s Law',
        account:
          'Gordon Moore observed in 1965 that the number of components per chip was doubling yearly, later revised to about every two years.',
        inherited: 'Steady gains in lithography and manufacturing.',
        enabled:
          'A planning target the industry pursued for decades, putting billions of transistors on a chip.',
        links: [
          source(
            'Moore · “Cramming more components onto integrated circuits” (reprint)',
            'https://doi.org/10.1109/JPROC.1998.658762',
          ),
        ],
        edges: [
          { to: 'i4004', kind: 'dependency', label: 'From 2,300 transistors' },
          { to: 'gpus_cuda', kind: 'influence', label: 'Parallel chips' },
        ],
      },
    },
  },
  {
    key: 'ssd',
    name: 'Solid-state storage',
    collection: 'computing',
    question: 'How did storage lose its moving parts?',
    summary:
      'Spinning disks stored data magnetically. A transistor that could trap charge on a floating gate led to flash memory, which became cheap enough to replace disks in most devices.',
    trunk: ['floating', 'eprom', 'flash', 'nand', 'vnand'],
    nodes: {
      ramac: {
        date: '1956',
        title: 'The first hard disk',
        account:
          'IBM’s 350 disk unit, part of the RAMAC computer, stored about 5 million characters on fifty spinning platters.',
        inherited: 'Magnetic recording on tape and drums.',
        enabled: 'Random-access storage, the incumbent flash memory would later challenge.',
        links: [source('IBM · RAMAC', 'https://www.ibm.com/history/ramac')],
        edges: [{ to: 'flash', kind: 'parallel', label: 'The rival' }],
        branch: 'parallel',
      },
      floating: {
        date: '1967',
        title: 'The floating gate',
        account:
          'Dawon Kahng and Simon Sze at Bell Labs proposed a transistor with an isolated gate that could store electric charge for long periods.',
        inherited: 'MOS transistors.',
        enabled: 'Memory that keeps data with the power off.',
        links: [
          source(
            'Kahng & Sze · Bell System Technical Journal (1967)',
            'https://doi.org/10.1002/j.1538-7305.1967.tb01738.x',
          ),
        ],
        edges: [
          { to: 'microprocessors_planar', kind: 'dependency', label: 'MOS transistors' },
          { to: 'eprom', kind: 'dependency', label: 'Make it erasable' },
        ],
      },
      eprom: {
        date: '1971',
        title: 'EPROM',
        account:
          'Dov Frohman at Intel invented erasable programmable read-only memory, cleared by shining ultraviolet light through a quartz window.',
        inherited: 'The floating-gate idea.',
        enabled: 'Rewritable firmware for early microprocessor systems.',
        links: [chm('EPROM', 'timeline')],
        edges: [
          { to: 'floating', kind: 'dependency', label: 'Floating gate' },
          { to: 'flash', kind: 'dependency', label: 'Erase electrically' },
        ],
      },
      flash: {
        date: '1980–1984',
        title: 'Flash memory',
        account:
          'Fujio Masuoka at Toshiba developed flash memory, which erases whole blocks electrically in a “flash”.',
        inherited: 'EPROM and electrically erasable memory.',
        enabled: 'Dense rewritable memory with no moving parts.',
        links: [chm('flash memory', 'timeline')],
        edges: [
          { to: 'eprom', kind: 'dependency', label: 'From EPROM' },
          { to: 'nand', kind: 'dependency', label: 'Denser layout' },
          { to: 'ramac', kind: 'parallel', label: 'Disk rival' },
        ],
      },
      bubble: {
        date: '1970s',
        title: 'Bubble memory',
        account:
          'Magnetic bubble memory stored data as tiny magnetised domains moved through a film. It was briefly expected to replace disks.',
        inherited: 'Magnetic materials research.',
        enabled: 'Niche rugged storage; falling disk and semiconductor costs overtook it.',
        links: [chm('magnetic bubble memory', 'timeline')],
        edges: [{ to: 'flash', kind: 'parallel', label: 'Lost to flash' }],
        branch: 'false start',
      },
      nand: {
        date: '1987 onward',
        title: 'NAND flash and the memory card',
        account:
          'NAND flash packed cells in series for density. It went into memory cards, music players and USB drives.',
        inherited: 'Toshiba’s flash cell.',
        enabled: 'Cheap portable storage and, by the 2000s, solid-state drives.',
        links: [chm('flash memory', 'timeline')],
        edges: [
          { to: 'flash', kind: 'dependency', label: 'Same cell' },
          { to: 'vnand', kind: 'dependency', label: 'Build upward' },
          { to: 'digital-photo_card', kind: 'influence', label: 'Into cameras' },
        ],
      },
      vnand: {
        date: '2013',
        title: '3D NAND',
        account:
          'Samsung began mass-producing vertical NAND, stacking memory cells in layers instead of only shrinking them.',
        inherited: 'Planar NAND reaching its shrinking limits.',
        enabled: 'Terabyte drives in laptops and phones; most new PCs ship with SSDs.',
        links: [
          source(
            'Samsung Newsroom · 3D vertical NAND mass production',
            'https://news.samsung.com/global/samsung-starts-mass-producing-industrys-first-3d-vertical-nand-flash',
          ),
        ],
        edges: [{ to: 'nand', kind: 'dependency', label: 'Stack NAND' }],
      },
    },
  },
  {
    key: 'gui',
    name: 'Graphical interfaces',
    collection: 'computing',
    question: 'How did pointing at pictures replace typing commands?',
    summary:
      'Researchers showed people could manipulate images directly on screen. Xerox combined the mouse and windows; Apple made them a mass product; touch removed the mouse.',
    trunk: ['sketchpad', 'nls', 'alto', 'mac', 'touch'],
    nodes: {
      sketchpad: {
        date: '1963',
        title: 'Sketchpad',
        account:
          'Ivan Sutherland’s Sketchpad let a user draw and manipulate shapes directly on a screen with a light pen.',
        inherited: 'Interactive computers at MIT Lincoln Laboratory.',
        enabled: 'Direct manipulation and object-based graphics.',
        links: [
          source(
            'University of Cambridge · Sutherland’s Sketchpad thesis (tech report)',
            'https://www.cl.cam.ac.uk/techreports/UCAM-CL-TR-574.pdf',
          ),
        ],
        edges: [{ to: 'nls', kind: 'influence', label: 'Direct interaction' }],
      },
      nls: {
        date: '1968',
        title: 'Mouse and hypertext',
        account:
          'Douglas Engelbart’s team demonstrated the mouse, windows of text, hyperlinks and shared editing.',
        inherited: 'Interactive graphics and a vision of augmented intellect.',
        enabled: 'The toolkit later refined at Xerox PARC.',
        links: [
          source(
            'Doug Engelbart Institute · the 1968 demo',
            'https://www.dougengelbart.org/firsts/dougs-1968-demo.html',
          ),
        ],
        edges: [
          { to: 'sketchpad', kind: 'influence', label: 'After Sketchpad' },
          { to: 'alto', kind: 'influence', label: 'Staff moved to PARC' },
          { to: 'web_hypertext', kind: 'influence', label: 'Hypertext' },
        ],
      },
      alto: {
        date: '1973',
        title: 'Xerox Alto',
        account:
          'The Alto combined a bitmapped display, mouse, overlapping windows and networking in a personal workstation.',
        inherited: 'Engelbart’s ideas and Alan Kay’s work on personal computing.',
        enabled: 'The desktop metaphor that inspired commercial GUIs.',
        links: [
          source(
            'Computer History Museum · Xerox Alto',
            'https://www.computerhistory.org/revolution/input-output/14/347',
          ),
        ],
        edges: [
          { to: 'nls', kind: 'influence', label: 'Mouse heritage' },
          { to: 'star', kind: 'dependency', label: 'Xerox’s product' },
          { to: 'mac', kind: 'influence', label: 'Apple’s visit' },
        ],
      },
      star: {
        date: '1981',
        title: 'Xerox Star',
        account:
          'Xerox sold the Star office workstation with icons and windows, at a price that kept sales small.',
        inherited: 'Alto research.',
        enabled: 'Few sales; others brought the ideas to market.',
        links: [
          source(
            'Computer History Museum · Xerox Star',
            'https://www.computerhistory.org/revolution/input-output/14/348',
          ),
        ],
        edges: [{ to: 'alto', kind: 'dependency', label: 'From the Alto' }],
        branch: 'false start',
      },
      mac: {
        date: '1984',
        title: 'Apple Macintosh',
        account: 'The Macintosh brought a mouse-driven graphical interface to a mass-market computer.',
        inherited: 'Alto ideas, Apple’s earlier Lisa and cheaper microprocessors.',
        enabled: 'GUIs became the expected way to use a computer; Windows followed.',
        links: [
          source(
            'Computer History Museum · Apple Macintosh',
            'https://www.computerhistory.org/revolution/personal-computers/17/303',
          ),
        ],
        edges: [
          { to: 'alto', kind: 'influence', label: 'Inspired by PARC' },
          { to: 'touch', kind: 'influence', label: 'Then: fingers' },
          { to: 'microprocessors_i4004', kind: 'dependency', label: 'Cheap processors' },
        ],
      },
      penpc: {
        date: '1990s',
        title: 'Pen computers',
        account:
          'Pen-based tablets and handhelds such as Apple’s Newton tried handwriting input. Recognition errors and cost limited them.',
        inherited: 'GUIs and stylus digitisers.',
        enabled: 'Lessons for later touch devices.',
        links: [
          source(
            'Computer History Museum · Apple Newton',
            'https://www.computerhistory.org/collections/catalog/102716240',
          ),
        ],
        edges: [{ to: 'touch', kind: 'parallel', label: 'Stylus vs finger' }],
        branch: 'false start',
      },
      touch: {
        date: '2007',
        title: 'Multi-touch phones',
        account:
          'Apple introduced the iPhone, controlled by fingers on a multi-touch screen with no stylus or keyboard.',
        inherited: 'Graphical interfaces and capacitive touch sensing.',
        enabled: 'Touch as the main interface for billions of people.',
        links: [
          source(
            'Apple Newsroom · iPhone introduced (2007)',
            'https://www.apple.com/newsroom/2007/01/09Apple-Reinvents-the-Phone-with-iPhone/',
          ),
        ],
        edges: [
          { to: 'mac', kind: 'influence', label: 'GUI heritage' },
          { to: 'penpc', kind: 'parallel', label: 'Earlier attempts' },
        ],
      },
    },
  },
  {
    key: 'gpus',
    name: 'GPUs',
    collection: 'computing',
    question: 'How did chips built for video games end up training AI?',
    summary:
      'Drawing 3D scenes means doing the same arithmetic on millions of pixels. Chips built for that became programmable, and researchers discovered they suited neural networks.',
    trunk: ['sgi', 'voodoo', 'geforce', 'cuda', 'alexnet'],
    nodes: {
      sgi: {
        date: '1980s',
        title: 'Graphics workstations',
        account:
          'Silicon Graphics built specialised hardware pipelines for 3D graphics in expensive engineering and film workstations.',
        inherited: 'Computer-graphics research on rendering pipelines.',
        enabled: 'The 3D pipeline later brought to consumer chips.',
        links: [
          source(
            'Computer History Museum · Silicon Graphics',
            'https://www.computerhistory.org/collections/search/?s=silicon%20graphics',
          ),
        ],
        edges: [{ to: 'voodoo', kind: 'influence', label: 'Down to consumers' }],
      },
      voodoo: {
        date: '1996',
        title: '3D accelerator cards',
        account: '3dfx’s Voodoo card took over texture mapping and other 3D work from the CPU for PC games.',
        inherited: 'Workstation graphics pipelines.',
        enabled: 'A large consumer market funding graphics-chip development.',
        links: [
          source(
            'Computer History Museum · 3dfx collection',
            'https://www.computerhistory.org/collections/search/?s=3dfx',
          ),
        ],
        edges: [
          { to: 'sgi', kind: 'influence', label: 'Workstation ideas' },
          { to: 'geforce', kind: 'dependency', label: 'Do more on-chip' },
        ],
      },
      geforce: {
        date: '1999',
        title: 'The GPU',
        account:
          'NVIDIA’s GeForce 256, marketed as the first GPU, moved geometry transformation and lighting onto the graphics chip.',
        inherited: '3D accelerators and Moore’s Law.',
        enabled: 'Chips with growing arrays of parallel arithmetic units.',
        links: [
          source('NVIDIA · GeForce 256', 'https://www.nvidia.com/en-us/about-nvidia/corporate-timeline/'),
        ],
        edges: [
          { to: 'voodoo', kind: 'dependency', label: 'From accelerators' },
          { to: 'shaders', kind: 'dependency', label: 'Programmable' },
        ],
      },
      shaders: {
        date: '2001',
        title: 'Programmable shaders',
        account:
          'GPUs gained small programs that ran on every vertex and pixel. Researchers used them for general calculations by disguising data as images.',
        inherited: 'Fixed graphics pipelines.',
        enabled: '“GPGPU” experiments in physics and science.',
        links: [
          source(
            'GPGPU.org · general-purpose GPU computing history',
            'https://web.archive.org/web/2010/http://gpgpu.org/about',
          ),
        ],
        edges: [
          { to: 'geforce', kind: 'dependency', label: 'Same chips' },
          { to: 'cuda', kind: 'dependency', label: 'Drop the disguise' },
        ],
        branch: 'side branch',
      },
      cuda: {
        date: '2007',
        title: 'CUDA',
        account:
          'NVIDIA released CUDA, letting programmers write general parallel code for its GPUs in a C-like language.',
        inherited: 'Programmable shaders and GPGPU research.',
        enabled: 'GPUs as accelerators for science and machine learning.',
        links: [source('NVIDIA · CUDA Zone', 'https://developer.nvidia.com/cuda-zone')],
        edges: [
          { to: 'geforce', kind: 'dependency', label: 'Same hardware' },
          { to: 'alexnet', kind: 'dependency', label: 'Train networks' },
          { to: 'larrabee', kind: 'parallel', label: 'A rival approach' },
        ],
      },
      larrabee: {
        date: '2008–2010',
        title: 'Larrabee',
        account:
          'Intel designed a graphics chip from many x86 cores. It was cancelled as a consumer GPU; the design became the Xeon Phi accelerator.',
        inherited: 'General-purpose CPU cores.',
        enabled: 'Lessons that specialised GPU designs were hard to beat.',
        links: [
          source('Seiler et al. · Larrabee, ACM SIGGRAPH 2008', 'https://doi.org/10.1145/1360612.1360617'),
        ],
        edges: [{ to: 'cuda', kind: 'parallel', label: 'Lost to GPUs' }],
        branch: 'false start',
      },
      alexnet: {
        date: '2012',
        title: 'AlexNet',
        account:
          'Alex Krizhevsky, Ilya Sutskever and Geoffrey Hinton trained a deep neural network on two GPUs and won the ImageNet challenge by a wide margin.',
        inherited: 'CUDA, GPUs and decades of neural-network research.',
        enabled: 'The deep-learning boom and GPU-based AI training at scale.',
        links: [
          source(
            'Krizhevsky et al. · NeurIPS 2012',
            'https://papers.nips.cc/paper/2012/hash/c399862d3b9d6b76c8436e924a68c45b-Abstract.html',
          ),
        ],
        edges: [{ to: 'cuda', kind: 'dependency', label: 'Trained with CUDA' }],
      },
    },
  },
  {
    key: 'public-key',
    name: 'Public-key cryptography',
    collection: 'computing',
    question: 'How did strangers learn to share secrets over an open network?',
    summary:
      'For centuries, secret messages needed a shared secret key first. Public-key cryptography split the key in two, so anyone could encrypt to you without a prior meeting.',
    trunk: ['dh', 'rsa', 'pgp', 'tls', 'pqc'],
    nodes: {
      gchq: {
        date: '1970–1974',
        title: 'Discovered in secret',
        account:
          'At GCHQ, James Ellis, Clifford Cocks and Malcolm Williamson devised equivalent ideas, kept classified until 1997.',
        inherited: 'Military cryptography and number theory.',
        enabled: 'No public effect at the time; a parallel invention revealed decades later.',
        links: [source('GCHQ · James Ellis', 'https://www.gchq.gov.uk/person/james-ellis')],
        edges: [
          { to: 'dh', kind: 'parallel', label: 'Same idea, secret' },
          { to: 'rsa', kind: 'parallel', label: 'Cocks’ version' },
        ],
        branch: 'parallel',
      },
      dh: {
        date: '1976',
        title: 'New Directions in Cryptography',
        account:
          'Whitfield Diffie and Martin Hellman published a method for two parties to agree a shared secret over a public channel.',
        inherited: 'Number theory and Ralph Merkle’s work on public key distribution.',
        enabled: 'Key exchange without a prior meeting, the basis of secure web connections.',
        links: [
          source(
            'Diffie & Hellman · IEEE Trans. Inf. Theory (1976)',
            'https://doi.org/10.1109/TIT.1976.1055638',
          ),
          source('ACM · 2015 Turing Award', 'https://amturing.acm.org/award_winners/diffie_8371646.cfm'),
        ],
        edges: [
          { to: 'rsa', kind: 'influence', label: 'Inspired RSA' },
          { to: 'gchq', kind: 'parallel', label: 'Secret precursor' },
        ],
      },
      rsa: {
        date: '1977',
        title: 'RSA',
        account:
          'Ron Rivest, Adi Shamir and Leonard Adleman built a public-key system based on the difficulty of factoring large numbers.',
        inherited: 'Diffie and Hellman’s public-key concept.',
        enabled: 'Public-key encryption and digital signatures.',
        links: [
          source(
            'Rivest, Shamir & Adleman · Communications of the ACM (1978)',
            'https://doi.org/10.1145/359340.359342',
          ),
        ],
        edges: [
          { to: 'dh', kind: 'influence', label: 'After Diffie–Hellman' },
          { to: 'pgp', kind: 'dependency', label: 'Encryption for all' },
        ],
      },
      pgp: {
        date: '1991',
        title: 'PGP',
        account:
          'Phil Zimmermann released Pretty Good Privacy, bringing public-key email encryption to personal computers.',
        inherited: 'RSA and symmetric ciphers.',
        enabled: 'Strong encryption in public hands, and a fight over export rules.',
        links: [
          source(
            'Phil Zimmermann · Why I wrote PGP',
            'https://www.philzimmermann.com/EN/essays/WhyIWrotePGP.html',
          ),
        ],
        edges: [
          { to: 'rsa', kind: 'dependency', label: 'Uses RSA' },
          { to: 'export', kind: 'dependency', label: 'The crypto wars' },
          { to: 'tls', kind: 'parallel', label: 'Web encryption' },
        ],
      },
      export: {
        date: '1990s',
        title: 'The crypto wars',
        account:
          'The U.S. treated strong encryption as a munition, limiting exports. Rules were largely relaxed by 2000.',
        inherited: 'Cold War export controls.',
        enabled: 'Weakened “export-grade” keys that later enabled real attacks, such as FREAK and Logjam.',
        links: [source('Logjam · weak Diffie-Hellman research', 'https://weakdh.org/')],
        edges: [{ to: 'pgp', kind: 'dependency', label: 'Triggered by PGP' }],
        branch: 'side branch',
      },
      tls: {
        date: '1995 onward',
        title: 'SSL and TLS',
        account: 'Netscape introduced SSL to secure web traffic; it evolved into TLS, now version 1.3.',
        inherited: 'Diffie–Hellman, RSA and certificates.',
        enabled: 'Online shopping, banking and the padlock in every browser.',
        links: [source('IETF · TLS 1.3 (RFC 8446)', 'https://www.rfc-editor.org/rfc/rfc8446')],
        edges: [
          { to: 'dh', kind: 'dependency', label: 'Key exchange' },
          { to: 'pqc', kind: 'dependency', label: 'Quantum-safe next' },
          { to: 'web_www', kind: 'dependency', label: 'Secures the web' },
        ],
      },
      pqc: {
        date: '2024',
        title: 'Post-quantum standards',
        account:
          'NIST finalised its first post-quantum encryption standards, designed to resist attacks by future quantum computers.',
        inherited: 'Lattice-based cryptography and an open public competition.',
        enabled: 'A migration path before quantum computers can break RSA and Diffie–Hellman.',
        links: [
          source(
            'NIST · first finalized post-quantum encryption standards',
            'https://www.nist.gov/news-events/news/2024/08/nist-releases-first-3-finalized-post-quantum-encryption-standards',
          ),
        ],
        edges: [{ to: 'tls', kind: 'dependency', label: 'Upgrades TLS' }],
      },
    },
  },
];
