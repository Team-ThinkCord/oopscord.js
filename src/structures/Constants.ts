import { SlashCommandAttachmentOption, SlashCommandBooleanOption, SlashCommandChannelOption, SlashCommandIntegerOption, SlashCommandMentionableOption, SlashCommandNumberOption, SlashCommandRoleOption, SlashCommandStringOption, SlashCommandSubcommandBuilder, SlashCommandSubcommandGroupBuilder, SlashCommandUserOption } from "discord.js";

/** The type of all slash command options. */
export type SlashCommandOptions =
    SlashCommandAttachmentOption |
    SlashCommandBooleanOption |
    SlashCommandChannelOption |
    SlashCommandIntegerOption | 
    SlashCommandMentionableOption |
    SlashCommandNumberOption |
    SlashCommandRoleOption |
    SlashCommandStringOption |
    SlashCommandUserOption |
    SlashCommandSubcommandBuilder |
    SlashCommandSubcommandGroupBuilder;

/** The interaction type enum. */
export enum InteractionType {
    CHAT_INPUT_COMMAND,
    CONTEXT_MENU_COMMAND,
    BUTTON,
    SELECT_MENU,
    MODAL_SUBMIT
}