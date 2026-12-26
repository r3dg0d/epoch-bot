/**
 * Component custom IDs: `ep:<namespace>:<action>[:<arg>...]`.
 * Persistent controls (verification, role menus) carry no secrets and re-check authorisation on every use.
 * Privileged one-shot controls carry an opaque single-use token bound to the invoking user (see security/tokens.ts).
 */
export const CID = {
  verifyBegin: 'ep:verify:begin',
  verifyAck: 'ep:verify:ack',
  verifyPick: (challengeId: string, option: number) => `ep:verify:pick:${challengeId}:${option}`,
  verifyText: (challengeId: string) => `ep:verify:text:${challengeId}`,
  verifyModal: (challengeId: string) => `ep:verify:modal:${challengeId}`,
  rulesShow: 'ep:info:rules',
  /** Welcome-page button: opens a random warm-up explore card for whoever clicks it. */
  exploreTry: 'ep:explore:try',
  sharedOptIn: 'ep:shared:optin',
  sharedOptOut: 'ep:shared:optout',
  /** Public post button (case of the week): opens that entry privately for whoever clicks it. */
  exploreOpen: (page: string) => `ep:explore:open:${page}`,
  searchView: (
    source: 'answer' | 'sources' | 'plan' | 'wikipedia' | 'searxng' | 'x',
    id: string,
    page: number,
    rev: number,
  ) => `ep:search:${source}:${id}:${page}:${rev}`,
  searchSave: (id: string, rev: number) => `ep:search:save:${id}:${rev}`,
  searchDeeper: (id: string, rev: number) => `ep:search:deeper:${id}:${rev}`,
  guideShow: 'ep:info:guide',
  rolesInterest: 'ep:roles:interest',
  rolesNotify: 'ep:roles:notify',
  rolesPhilosophy: 'ep:roles:philosophy',
  rolesScience: 'ep:roles:science',
  rolesTechnology: 'ep:roles:technology',
  rolesPanel: 'ep:info:roles',
  verifyHelp: 'ep:info:verifyhelp',
  confirm: (token: string) => `ep:token:confirm:${token}`,
  cancel: (token: string) => `ep:token:cancel:${token}`,
  review: (action: 'approve' | 'reject', id: number) => `ep:review:${action}:${id}`,
  radar: (action: 'evidence' | 'timeline' | 'follow' | 'report', id: number) => `ep:radar:${action}:${id}`,
  intel: (action: 'approve' | 'reject' | 'evidence', id: number) => `ep:intel:${action}:${id}`,
  einRelated: (id: number) => `ep:ein:related:${id}`,
  einAnalyze: (id: number) => `ep:ein:analyze:${id}`,
  einDiscuss: (id: number) => `ep:ein:discuss:${id}`,
  einSave: (id: number) => `ep:ein:save:${id}`,
  einReport: (id: number) => `ep:ein:report:${id}`,
  einReportModal: (id: number) => `ep:ein:reportmodal:${id}`,
  appealModal: (caseNumber: number) => `ep:appeal:modal:${caseNumber}`,
  suggestModal: 'ep:suggest:modal',
  // The Horizon Challenge entry form (state lives in the database, keyed by whoever clicks)
  horizonField: 'ep:horizon:field',
  horizonStep: (n: number) => `ep:horizon:step:${n}`,
  horizonModal: (n: number) => `ep:horizon:modal:${n}`,
  horizonSubmit: 'ep:horizon:submit',
  horizonDiscard: 'ep:horizon:discard',
  caseSubmitModal: (skill: string) => `ep:casesub:modal:${skill}`,
  // Community promotion (persistent dashboard / reminder buttons — re-checked on every use)
  promoSub: 'ep:promo:sub',
  promoUnsub: 'ep:promo:unsub',
  promoHowTo: 'ep:promo:howto',
  promoMine: 'ep:promo:mine',
  promoListings: 'ep:promo:listings',
  promoBoard: (period: 'daily' | 'weekly' | 'monthly' | 'all') => `ep:promo:board:${period}`,
  // Partnerships
  partnerApply: 'ep:partner:apply',
  partnerForm: 'ep:partner:form',
  partnerNext: (token: string) => `ep:partner:next:${token}`,
  partnerFinish: (token: string) => `ep:partner:finish:${token}`,
  partner: (action: 'review' | 'approve' | 'reject' | 'suspend' | 'reinstate' | 'terminate', id: number) =>
    `ep:partner:${action}:${id}`,
  partnerRejectModal: (id: number) => `ep:partner:rejectmodal:${id}`,
  // Administrator community dashboard navigation
  // EPOCH Forecasts and Observatory (members; predictions are re-validated server-side)
  predictOpen: (id: number) => `ep:predict:open:${id}`,
  predictMine: (id: number) => `ep:predict:mine:${id}`,
  predictModal: (id: number) => `ep:predict:modal:${id}`,
  forecastInbox: 'ep:forecastx:inbox',
  forecastFollow: (id: number) => `ep:forecastx:follow:${id}`,
  forecastEvidence: (id: number) => `ep:forecastx:evidence:${id}`,
  forecastEvidenceForm: (id: number) => `ep:forecastx:attach:${id}`,
  forecastPostmortem: (id: number) => `ep:forecastx:postmortem:${id}`,
  proposal: (action: 'approve' | 'refine' | 'decline' | 'edit', id: number, version: number) =>
    `ep:proposal:${action}:${id}:${version}`,
  observatoryView: 'ep:obs:view',
  // Unified publication drafts (administrators only; approval is bound to the draft version)
  publication: (action: 'approve' | 'discard' | 'retry' | 'handoff', id: number, version?: number) =>
    `ep:pub:${action}:${id}${version !== undefined ? `:${version}` : ''}`,
  communityView: (section: 'overview' | 'promotion' | 'growth' | 'partners' | 'assistant') =>
    `ep:cdash:view:${section}`,
} as const;

export interface ParsedId {
  ns: string;
  action: string;
  args: string[];
}

const SAFE = /^ep:[a-z]+:[a-z]+(?::[A-Za-z0-9_-]{1,64}){0,3}$/;

/** Parse and validate a custom ID; rejects anything not produced by EPOCH. */
export function parseCustomId(id: string): ParsedId | null {
  if (id.length > 100 || !SAFE.test(id)) return null;
  const [, ns, action, ...args] = id.split(':');
  return { ns: ns!, action: action!, args };
}

export function intArg(p: ParsedId, i: number): number | null {
  const v = p.args[i];
  if (!v || !/^\d{1,12}$/.test(v)) return null;
  return Number(v);
}
