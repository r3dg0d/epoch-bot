/**
 * Per-provider, per-technique permissions for Radar monitoring. Every source declares the provider whose
 * material it touches and the technique it uses; Radar runs it only when this registry allows it.
 *
 * Status meanings (kept deliberately distinct):
 * - permitted: the material is published for this use (open-source licence, public API, public feed).
 * - restricted: a clause we have read restricts it; `basis` quotes it and `url` links it.
 * - robots-disallowed: the site's robots.txt disallows automated access to the path used.
 * - unverified: we could not read the provider's terms. This is NOT treated as a prohibition; such
 *   techniques may run when they only read public, robots-allowed material, and the reason is shown.
 *
 * This is a reading of published terms, not legal advice. Review `checked` dates periodically.
 */
export type Technique =
  | 'public-feed' // RSS/Atom, public posts, release notes
  | 'public-api' // documented public or keyed API used as intended (model lists, app lookup)
  | 'public-docs' // documentation pages, changelogs, llms.txt, sitemaps
  | 'open-source-static' // string/config analysis of openly licensed packages
  | 'proprietary-static' // string/resource analysis of proprietary apps, binaries or bundles
  | 'web-app-bundle' // JavaScript bundles of signed-in or app web pages
  | 'url-guessing' // probing unpublished URLs
  | 'ocr-published-image'; // reading text in images that were publicly published by a third party

export const TECHNIQUES: readonly Technique[] = [
  'public-feed',
  'public-api',
  'public-docs',
  'open-source-static',
  'proprietary-static',
  'web-app-bundle',
  'url-guessing',
  'ocr-published-image',
];

export type PermissionStatus = 'permitted' | 'restricted' | 'robots-disallowed' | 'unverified';

export interface Permission {
  provider: string;
  technique: Technique;
  status: PermissionStatus;
  basis: string;
  url?: string;
  checked: string;
}

const P = (
  provider: string,
  technique: Technique,
  status: PermissionStatus,
  basis: string,
  url?: string,
): Permission => ({ provider, technique, status, basis, ...(url ? { url } : {}), checked: '2026-12-10' });

export const PERMISSIONS: readonly Permission[] = [
  // Proprietary app and web-app internals: clauses read on 2026-12-10.
  P(
    'openai',
    'proprietary-static',
    'restricted',
    'Terms of Use: may not "reverse engineer, decompile or discover the source code or underlying components of our Services".',
    'https://openai.com/policies/terms-of-use/',
  ),
  P(
    'openai',
    'web-app-bundle',
    'robots-disallowed',
    'chatgpt.com robots.txt allows only the homepage and /unauth-mweb/assets/; app pages are signed-in.',
    'https://chatgpt.com/robots.txt',
  ),
  P(
    'anthropic',
    'proprietary-static',
    'restricted',
    'Consumer Terms: may not "decompile, reverse engineer, disassemble, or otherwise reduce our Services to human-readable form".',
    'https://www.anthropic.com/legal/consumer-terms',
  ),
  P(
    'anthropic',
    'web-app-bundle',
    'restricted',
    'Same Consumer Terms clause; claude.ai robots.txt also disallows /api/*.',
    'https://www.anthropic.com/legal/consumer-terms',
  ),
  P(
    'google',
    'proprietary-static',
    'restricted',
    'Gemini API terms: may not "reverse engineer, extract or replicate any component of the Services"; Google Terms: no reverse engineering "to extract trade secrets or other proprietary information".',
    'https://ai.google.dev/gemini-api/terms',
  ),
  P(
    'google',
    'web-app-bundle',
    'robots-disallowed',
    'gemini.google.com robots.txt disallows /app/; Google Terms prohibit automated access that ignores robots.txt.',
    'https://gemini.google.com/robots.txt',
  ),
  P(
    '*',
    'url-guessing',
    'restricted',
    'Probing unpublished URLs is access the publisher did not offer; never used.',
  ),
  P(
    'xai',
    'proprietary-static',
    'unverified',
    'Terms page did not render readable text when checked; not assumed either way.',
    'https://x.ai/legal/terms-of-service',
  ),
  P(
    'perplexity',
    'proprietary-static',
    'unverified',
    'Terms page returned HTTP 403 when checked; not assumed either way.',
    'https://www.perplexity.ai/hub/legal/terms-of-service',
  ),
  // Open-source releases: the licence grants analysis.
  P('openai', 'open-source-static', 'permitted', 'Codex CLI and the SDKs are Apache-2.0.'),
  P(
    'anthropic',
    'open-source-static',
    'permitted',
    'The SDKs are Apache-2.0/MIT. Claude Code is proprietary and falls under proprietary-static.',
  ),
  P('google', 'open-source-static', 'permitted', 'Gemini CLI and the Google GenAI SDKs are Apache-2.0.'),
  P(
    '*',
    'open-source-static',
    'permitted',
    'Only packages published under an open-source licence are scanned.',
  ),
  // Public material used as published.
  P(
    '*',
    'public-feed',
    'permitted',
    'Public RSS/Atom feeds and public posts at the publisher’s cadence; robots.txt honoured.',
  ),
  P(
    '*',
    'public-api',
    'permitted',
    'Documented APIs used as intended, with the operator’s own keys where required.',
  ),
  P('*', 'public-docs', 'permitted', 'Public documentation pages; robots.txt honoured.'),
  P(
    '*',
    'ocr-published-image',
    'permitted',
    'Text read from images a third party chose to publish; cited with a link, never re-hosted.',
  ),
  P(
    'apkmirror',
    'public-feed',
    'permitted',
    'robots.txt allows release pages (crawl-delay 3 s) and disallows /wp-content/themes/APKMirror/download.php, which Radar never requests.',
    'https://www.apkmirror.com/robots.txt',
  ),
  P(
    'apkmirror',
    'proprietary-static',
    'robots-disallowed',
    'APK downloads are disallowed for crawlers by robots.txt.',
    'https://www.apkmirror.com/robots.txt',
  ),
  P(
    'uspto',
    'public-api',
    'unverified',
    'Public trademark search backend used at a low rate; no restricting terms found, none confirmed.',
  ),
];

/** The most specific entry: provider match first, then the '*' default. */
export function permission(provider: string, technique: Technique): Permission | undefined {
  return (
    PERMISSIONS.find((p) => p.provider === provider && p.technique === technique) ??
    PERMISSIONS.find((p) => p.provider === '*' && p.technique === technique)
  );
}

/** Whether a source may run: restricted or robots-disallowed never; unverified only for public reads. */
export function allowed(provider: string, technique: Technique): { ok: boolean; why: string } {
  const p = permission(provider, technique);
  if (!p) return { ok: false, why: `no permission entry for ${provider}/${technique}` };
  if (p.status === 'permitted') return { ok: true, why: p.basis };
  if (p.status === 'unverified')
    return technique === 'public-api' || technique === 'public-feed' || technique === 'public-docs'
      ? { ok: true, why: `terms unverified; public read only. ${p.basis}` }
      : { ok: false, why: `terms unverified for a non-public technique. ${p.basis}` };
  return { ok: false, why: `${p.status}: ${p.basis}` };
}
