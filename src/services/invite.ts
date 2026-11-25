import { REQUIRED_PERMISSION_BITS } from '../provisioning/permissions.js';

/**
 * OAuth2 install URL with exactly the permissions EPOCH needs (no Administrator).
 * Scopes: `bot` (gateway presence) + `applications.commands` (slash commands).
 */
export function inviteUrl(clientId: string, guildId?: string): string {
  const u = new URL('https://discord.com/oauth2/authorize');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('scope', 'bot applications.commands');
  u.searchParams.set('permissions', REQUIRED_PERMISSION_BITS.toString());
  u.searchParams.set('integration_type', '0');
  if (guildId) {
    u.searchParams.set('guild_id', guildId);
    u.searchParams.set('disable_guild_select', 'true');
  }
  return u.toString();
}
