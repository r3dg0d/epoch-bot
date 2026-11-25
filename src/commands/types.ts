import type {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import type { AppContext } from '../context.js';
import type { ActorInfo } from './util.js';

export interface Command {
  data: RESTPostAPIChatInputApplicationCommandsJSONBody;
  execute(ctx: AppContext, i: ChatInputCommandInteraction<'cached'>, who: ActorInfo): Promise<unknown>;
  autocomplete?(ctx: AppContext, i: AutocompleteInteraction<'cached'>): Promise<void>;
}
