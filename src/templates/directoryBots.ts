/**
 * Discord bots of public server-listing directories, keyed by directory (provider) key. The single source
 * for both channel provisioning (which bots get listing-bot overwrites) and the directory registry
 * (which bot belongs to which listing). IDs are the bots' public Discord user IDs.
 */
export const DIRECTORY_BOTS = {
  disboard: { id: '302050872383242240', name: 'DISBOARD' },
  topgg: { id: '422087909634736160', name: 'Top.gg' },
  discordme: { id: '493224032167002123', name: 'DS.ME (Discord.me)' },
  discordservers: { id: '115385224119975941', name: 'DiscordServers' },
  discordhome: { id: '826100334534328340', name: 'DH Bump (DiscordHome)' },
  discadia: { id: '1222548162741538938', name: 'Discadia' },
  tdl: { id: '1522501063456985179', name: 'TDL' },
  discolisting: { id: '1558376581318049792', name: 'DiscoListing' },
  disradar: { id: '1565852726120812574', name: 'Disradar' },
} as const satisfies Record<string, { id: string; name: string }>;

export type DirectoryWithBot = keyof typeof DIRECTORY_BOTS;
export const botIdOf = (key: DirectoryWithBot): string => DIRECTORY_BOTS[key].id;
