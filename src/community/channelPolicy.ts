/**
 * #bot-commands hygiene: nonessential EPOCH commands that post publicly are redirected (privately, with a
 * link) to the channels they belong in. Moderation, verification, reporting, accessibility, assistant and
 * other context-sensitive commands are never restricted. Staff are exempt.
 */

/** Command path → channel keys where it may run. Only public-output, nonessential commands are listed. */
export const RESTRICTED: Readonly<Record<string, readonly string[]>> = {
  stats: ['bot-commands'],
  profile: ['bot-commands'],
  'topic random': ['bot-commands'],
  'epoch statistics': ['bot-commands'],
  'intelligence latest': ['bot-commands', 'epoch-assistant'],
  'research latest': ['bot-commands', 'epoch-assistant'],
  'research search': ['bot-commands', 'epoch-assistant'],
  'research related': ['bot-commands', 'epoch-assistant'],
  'promotion status': ['bump', 'bot-commands'],
  'promotion leaderboard': ['bump', 'bot-commands'],
  'promotion listings': ['bump', 'bot-commands'],
  'promotion stats': ['bump', 'bot-commands'],
};

/**
 * Where a command must go instead, or null when it may run here.
 * `channelIds` resolves channel keys to live IDs (unprovisioned channels never cause a redirect).
 */
export function redirectFor(
  command: string,
  sub: string | null,
  here: { channelId: string; parentId: string | null },
  channelIds: (key: string) => string | undefined,
): string | null {
  const allowed = RESTRICTED[sub ? `${command} ${sub}` : command];
  if (!allowed) return null;
  const ids = allowed.map(channelIds).filter((x): x is string => !!x);
  if (!ids.length) return null;
  if (ids.includes(here.channelId) || (here.parentId && ids.includes(here.parentId))) return null;
  return ids[0]!;
}
