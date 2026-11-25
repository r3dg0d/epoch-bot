import { domainToUnicode } from 'node:url';

const URL_RE = /\bhttps?:\/\/[^\s<>()"']+/gi;
const MASKED_RE = /\[([^\]]{1,200})\]\(\s*<?(https?:\/\/[^\s)>]+)>?\s*\)/gi;

/** Brands commonly impersonated in Discord phishing. */
const BRANDS = [
  'discord',
  'steam',
  'steamcommunity',
  'nitro',
  'github',
  'google',
  'paypal',
  'metamask',
  'opensea',
  'epicgames',
  'roblox',
];
const OFFICIAL: Record<string, string[]> = {
  discord: [
    'discord.com',
    'discord.gg',
    'discordapp.com',
    'discord.media',
    'discordapp.net',
    'discord.new',
    'discord.gift',
    'discord.co',
  ],
  steam: ['steampowered.com', 'steamcommunity.com', 'steamstatic.com'],
  steamcommunity: ['steamcommunity.com'],
  nitro: ['discord.com', 'discord.gift'],
  github: ['github.com', 'githubusercontent.com', 'github.io'],
  google: ['google.com', 'goo.gl', 'googleusercontent.com', 'youtube.com', 'youtu.be'],
  paypal: ['paypal.com', 'paypal.me'],
  metamask: ['metamask.io'],
  opensea: ['opensea.io'],
  epicgames: ['epicgames.com'],
  roblox: ['roblox.com'],
};
const RISKY_TLDS = new Set([
  'zip',
  'mov',
  'xyz',
  'top',
  'click',
  'gq',
  'tk',
  'ml',
  'cf',
  'ga',
  'cam',
  'rest',
  'country',
  'kim',
  'work',
]);
const LURE_WORDS =
  /\b(free\s+nitro|nitro\s+gift|gift|airdrop|claim|giveaway|steam\s+gift|wallet|verify\s+your\s+account)\b/i;

export interface LinkVerdict {
  url: string;
  host: string;
  reasons: string[];
}

export function extractUrls(text: string): string[] {
  return [...new Set(text.match(URL_RE) ?? [])].slice(0, 25);
}

/** Collapse common homoglyph substitutions so "dlscord" / "disc0rd" / "dіscord" compare equal to "discord". */
export function skeleton(s: string): string {
  return domainToUnicode(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/rn/g, 'm')
    .replace(/cl/g, 'd')
    .replace(/vv/g, 'w')
    .replace(/[0]/g, 'o')
    .replace(/[1|l]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[5$]/g, 's')
    .replace(/[@4]/g, 'a')
    .replace(/[а]/g, 'a')
    .replace(/[е]/g, 'e')
    .replace(/[о]/g, 'o')
    .replace(/[р]/g, 'p')
    .replace(/[с]/g, 'c')
    .replace(/[іı]/g, 'i')
    .replace(/[^a-z]/g, '');
}

const isUnder = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
  return dp[a.length]![b.length]!;
}

/**
 * Heuristic phishing/malicious-link assessment. Returns only *suspicion reasons*; callers must not
 * impose irreversible punishment on this basis — EPOCH deletes/flags and queues for human review.
 */
export function assessLinks(text: string, allowedDomains: string[] = []): LinkVerdict[] {
  const out: LinkVerdict[] = [];
  const lure = LURE_WORDS.test(text);
  const masked = [...text.matchAll(MASKED_RE)];
  for (const raw of extractUrls(text)) {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    if (allowedDomains.some((d) => isUnder(host, d.toLowerCase()))) continue;
    const reasons: string[] = [];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[')) reasons.push('raw IP address link');
    if (host.includes('xn--')) reasons.push('punycode (possible homoglyph) domain');
    if (raw.includes('@') && /https?:\/\/[^/]*@/.test(raw)) reasons.push('credentials-style “@” in link');
    const labels = host.split('.');
    const tld = labels.at(-1) ?? '';
    const registrable = labels.slice(-2).join('.');
    for (const brand of BRANDS) {
      const official = OFFICIAL[brand] ?? [];
      if (official.some((d) => isUnder(host, d))) continue;
      const sk = skeleton(labels.slice(0, -1).join(''));
      const firstLabel = skeleton(labels.at(-2) ?? '');
      // Exact homoglyph match or a one-edit typo of the brand is suspicious on its own; mere containment
      // ("steamy-recipes") only counts when paired with lure wording, to limit false positives.
      if (firstLabel === brand || editDistance(firstLabel, brand) === 1 || (sk.includes(brand) && lure)) {
        reasons.push(`imitates ${brand} (${registrable})`);
        break;
      }
    }
    if (RISKY_TLDS.has(tld) && lure) reasons.push(`lure wording with high-risk TLD .${tld}`);
    for (const m of masked) {
      if (m[2] !== raw) continue;
      const label = m[1]!.trim();
      const labelHost = /([a-z0-9-]+\.)+[a-z]{2,}/i.exec(label)?.[0]?.toLowerCase();
      if (labelHost && !isUnder(host, labelHost.replace(/^www\./, '')) && !isUnder(labelHost, host)) {
        reasons.push(`masked link text shows ${labelHost} but points to ${host}`);
      }
    }
    if (reasons.length) out.push({ url: raw, host, reasons });
  }
  return out;
}
