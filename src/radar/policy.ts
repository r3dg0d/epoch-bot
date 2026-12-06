import type { Verification } from './analysis.js';

export const publicationModes = ['disabled', 'manual', 'hybrid', 'confirmed-only'] as const;
export type PublicationMode = (typeof publicationModes)[number];

export interface PublicationSettings {
  publication_mode: PublicationMode;
  auto_publish_threshold: number;
  flash_threshold: number;
  flash_channel_id: string | null;
  notifications: number;
}
export interface VerificationGates {
  authentic: boolean;
  integrity: boolean;
  reproducible: boolean;
  novel: boolean;
  specific: boolean;
  meaningful: boolean;
  independent: boolean;
  clean: boolean;
  fresh: boolean;
}
export type PolicyDecision = {
  action: 'discard' | 'archive' | 'review' | 'priority-review' | 'technical' | 'official';
  flash: boolean;
  failed: string[];
};

export function publicationPolicy(
  settings: PublicationSettings,
  evidence: {
    score: number;
    status: Verification;
    gates?: VerificationGates;
    officialVerified: boolean;
    alreadyAnnounced: boolean;
    alreadyConfirmed: boolean;
    hasChannel: boolean;
  },
): PolicyDecision {
  const { score, status, gates, alreadyAnnounced, alreadyConfirmed, officialVerified, hasChannel } = evidence;
  const autoOfficial =
    settings.publication_mode === 'hybrid' || settings.publication_mode === 'confirmed-only';
  const official = status === 'released' || status === 'officially-announced';
  const result = (
    action: PolicyDecision['action'],
    failed: string[] = [],
    flash = false,
  ): PolicyDecision => ({
    action,
    failed,
    flash,
  });
  if (official) {
    if (alreadyConfirmed) return result('archive', ['confirmation already published']);
    if (autoOfficial && officialVerified && hasChannel) return result('official');
    return result('priority-review', [
      ...(!officialVerified ? ['official provenance'] : []),
      ...(!hasChannel ? ['missing alert channel'] : []),
      ...(!autoOfficial ? ['administrator-selected publication mode'] : []),
    ]);
  }
  if (score < 30) return result('discard');
  if (score < 50) return result('archive');
  if (settings.publication_mode !== 'hybrid' || score < settings.auto_publish_threshold)
    return result(score >= 70 ? 'priority-review' : 'review');
  const failed = gates
    ? Object.entries(gates)
        .filter(([, pass]) => !pass)
        .map(([gate]) => gate)
    : ['missing verification record'];
  if (status !== 'corroborated') failed.push('technical status');
  if (!hasChannel) failed.push('missing alert channel');
  if (alreadyAnnounced) failed.push('discovery already announced');
  return failed.length
    ? result('priority-review', failed)
    : result('technical', [], score >= Math.max(settings.flash_threshold, settings.auto_publish_threshold));
}
