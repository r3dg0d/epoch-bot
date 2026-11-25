/** Print the least-privilege OAuth2 install URL. Usage: DISCORD_CLIENT_ID=… node dist/scripts/invite-url.js */
import { REQUIRED_BOT_PERMISSIONS } from '../src/provisioning/permissions.js';
import { inviteUrl } from '../src/services/invite.js';

const clientId = process.env.DISCORD_CLIENT_ID ?? process.argv[2];
if (!clientId || !/^\d{17,20}$/.test(clientId)) {
  console.error('Set DISCORD_CLIENT_ID (or pass it as an argument).');
  process.exit(1);
}
console.log(inviteUrl(clientId, process.env.DISCORD_GUILD_ID));
console.log(
  `\nPermissions requested (${REQUIRED_BOT_PERMISSIONS.length}, no Administrator):\n  ${REQUIRED_BOT_PERMISSIONS.map(([n]) => n).join(', ')}`,
);
