import { MessageFlags } from 'discord.js';
import { autocompleteChoices, resolveSelection, type Catalog } from '../explore/catalog.js';
import { getPage, pagePayload, personalFor, resolveTarget } from '../explore/discord.js';
import { loadProgress } from '../explore/progress.js';
import { evidenceCatalog } from '../explore/evidence.js';
import { forkCatalog } from '../explore/futureFork.js';
import { lineageCatalog } from '../explore/lineage.js';
import { museumCatalog } from '../explore/museum.js';
import { slash } from '../features/commandOptions.js';
import type { Command } from './types.js';
import { replyError } from './util.js';

function experience(
  name: string,
  description: string,
  catalog: Catalog,
  option: { name: string; description: string },
): Command {
  const data = slash(name, description).addStringOption((o) =>
    o.setName(option.name).setDescription(option.description).setMaxLength(100).setAutocomplete(true),
  );
  return {
    data: data.toJSON(),
    async execute(ctx, i) {
      const selection = resolveSelection(catalog, i.options.getString(option.name));
      let progress;
      try {
        progress = loadProgress(ctx.db, i.guildId, i.user.id);
      } catch {
        progress = undefined;
      }
      const id = resolveTarget(selection.page, Math.random, progress);
      const page = getPage(id);
      if (!page) return replyError(ctx, i, 'That page is unavailable. Run the command without an option.');
      const payload = {
        ...pagePayload(i.user.id, id, page, i.attachmentSizeLimit, progress ? personalFor(progress, id) : {}),
        ...(selection.missed
          ? { content: `No match for “${selection.missed.slice(0, 80)}”. Here is the full catalog.` }
          : {}),
      };
      if (!payload.files.length) return i.reply({ ...payload, flags: MessageFlags.Ephemeral });
      // Uploading an illustration can take longer than Discord's three-second window.
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      return i.editReply(payload);
    },
    async autocomplete(_ctx, i) {
      await i.respond(autocompleteChoices(catalog, String(i.options.getFocused())));
    },
  };
}

export const exploreCommands = [
  experience(
    'future-fork',
    'Play a branching scenario and test the consequences of your choices',
    forkCatalog,
    { name: 'scenario', description: 'Open a particular scenario, a collection, or Surprise me' },
  ),
  experience(
    'evidence-detective',
    'Investigate a headline and decide what its evidence actually shows',
    evidenceCatalog,
    { name: 'case', description: 'Open a case, browse a reasoning skill, or Surprise me' },
  ),
  experience('lineage', 'Trace the discoveries and engineering behind a technology', lineageCatalog, {
    name: 'technology',
    description: 'Open a technology family tree, a collection, or Surprise me',
  }),
  experience(
    'futures-museum',
    'Explore historical visions of the future and reveal what actually happened',
    museumCatalog,
    { name: 'exhibit', description: 'Open an exhibit, a gallery, or Surprise me' },
  ),
];
