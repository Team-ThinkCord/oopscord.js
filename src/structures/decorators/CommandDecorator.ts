import { classDecorator, getMetadata, StandardClassDecorator } from "./Metadata";
import { ApplicationCommandOptionAllowedChannelTypes, ContextMenuCommandType, SlashCommandAttachmentOption, SlashCommandBooleanOption, SlashCommandChannelOption, SlashCommandIntegerOption, SlashCommandMentionableOption, SlashCommandNumberOption, SlashCommandRoleOption, SlashCommandStringOption, SlashCommandSubcommandBuilder, SlashCommandSubcommandGroupBuilder, SlashCommandUserOption, ToAPIApplicationCommandOptions } from "discord.js";
import { ChannelType, APIApplicationCommandOptionChoice, ApplicationIntegrationType } from "discord-api-types/v10";
import { COMMAND_DESCRIPTION_KEY, COMMAND_NAME_KEY, COMMAND_PRIVATE_GUILD_KEY, COMMAND_PRIVATE_KEY, COMMAND_OPTIONS_KEY, INTERACTION_TYPE_KEY, COMMAND_SUBCOMMANDS_KEY, COMMAND_SUBCOMMAND_GROUPS_KEY, MODULE_TYPE_KEY, ModuleType, COMMAND_MODULE_COMMANDS_KEY, INTERACTION_INTEGRATION_TYPES_KEY, CONTEXT_MENU_TYPE_KEY } from "./Constants";
import { InteractionType, SlashCommandOptions } from "../Constants";
import { InjectionDecorator, OptionGetter, registerInjection } from "./InjectionMetadata";

export type CommandModuleOptions = { commands?: (new (...args: any[]) => any)[] }
export type CommandOptions = { name: string, description: string }
export type ContextMenuOptions = { name: string, type: ContextMenuCommandType }
/** Option names default to the decorated property name. Optional values are injected as null. */
export type BaseOptions = { name?: string, description: string, required?: boolean }
export type OptionWithChoices<ValueType extends (string | number)> = BaseOptions & { choices: APIApplicationCommandOptionChoice<ValueType>[] }
export type StringOptions = BaseOptions & { minLength?: number, maxLength?: number, autocomplete?: boolean }
export type NumericOptions = BaseOptions & { minValue?: number, maxValue?: number, autocomplete?: boolean }
export type ChannelOptions = BaseOptions & { channelTypes?: ApplicationCommandOptionAllowedChannelTypes[] }

// CommandModule decorator
export function CommandModule(options: CommandModuleOptions): StandardClassDecorator {
    return classDecorator(metadata => {
        metadata[MODULE_TYPE_KEY] = ModuleType.COMMAND;
        metadata[COMMAND_MODULE_COMMANDS_KEY] = options.commands ?? [];
    });
}

export function IntegrationTypes(...types: ApplicationIntegrationType[][] | ApplicationIntegrationType[]): StandardClassDecorator {
    return classDecorator(metadata => {
        metadata[INTERACTION_INTEGRATION_TYPES_KEY] = types.flat();
    });
}

// Define command
export function Command(option: CommandOptions): StandardClassDecorator {
    return classDecorator(metadata => {
        metadata[INTERACTION_TYPE_KEY] = InteractionType.CHAT_INPUT_COMMAND;
        metadata[COMMAND_NAME_KEY] = option.name;
        metadata[COMMAND_DESCRIPTION_KEY] = option.description;
    });
}

export function Subcommand(option: CommandOptions): StandardClassDecorator {
    return classDecorator(metadata => {
        metadata[INTERACTION_TYPE_KEY] = InteractionType.CHAT_INPUT_COMMAND;
        metadata[COMMAND_NAME_KEY] = option.name;
        metadata[COMMAND_DESCRIPTION_KEY] = option.description;
    });
}

export function Private(guild: string): StandardClassDecorator {
    return classDecorator(metadata => {
        metadata[COMMAND_PRIVATE_KEY] = true;
        metadata[COMMAND_PRIVATE_GUILD_KEY] = guild;
    });
}

// Options
export function AddSubcommand(subcommand: Function): StandardClassDecorator {
    return classDecorator(metadata => {
        const options: ToAPIApplicationCommandOptions[] = [...(metadata[COMMAND_OPTIONS_KEY] as ToAPIApplicationCommandOptions[] ?? [])];
        const subcommands: Function[] = [...(metadata[COMMAND_SUBCOMMANDS_KEY] as Function[] ?? [])];

        const name: string = getMetadata(COMMAND_NAME_KEY, subcommand);
        const description: string = getMetadata(COMMAND_DESCRIPTION_KEY, subcommand);
        const options1: ToAPIApplicationCommandOptions[] = [...(getMetadata(COMMAND_OPTIONS_KEY, subcommand) ?? [])];

        const data = new SlashCommandSubcommandBuilder()
            .setName(name)
            .setDescription(description);

        Reflect.set(data, "options", options1);

        options.push(data);
        subcommands.push(subcommand);

        metadata[COMMAND_OPTIONS_KEY] = options;
        metadata[COMMAND_SUBCOMMANDS_KEY] = subcommands;
    });
}

export function AddSubcommandGroup(option: CommandOptions, ...subcommands: Function[]): StandardClassDecorator {
    return classDecorator(metadata => {
        const options: ToAPIApplicationCommandOptions[] = [...(metadata[COMMAND_OPTIONS_KEY] as ToAPIApplicationCommandOptions[] ?? [])];
        const subcommandGroups: { [groupName: string]: Function[] } = Object.fromEntries(Object.entries(metadata[COMMAND_SUBCOMMAND_GROUPS_KEY] ?? {}).map(([name, commands]) => [name, [...commands as Function[]]]));

        const subcommands1 = subcommands.map(subcommand => {
            const name: string = getMetadata(COMMAND_NAME_KEY, subcommand);
            const description: string = getMetadata(COMMAND_DESCRIPTION_KEY, subcommand);
            const options1: ToAPIApplicationCommandOptions[] = [...(getMetadata(COMMAND_OPTIONS_KEY, subcommand) ?? [])];

            const data = new SlashCommandSubcommandBuilder()
                .setName(name)
                .setDescription(description);

            Reflect.set(data, "options", options1);

            return data;
        });

        const data = new SlashCommandSubcommandGroupBuilder()
            .setName(option.name)
            .setDescription(option.description);

        Reflect.set(data, "options", subcommands1);

        if (!Array.isArray(subcommandGroups[option.name])) subcommandGroups[option.name] = [];
        subcommandGroups[option.name].push(...subcommands);

        options.push(data);

        metadata[COMMAND_OPTIONS_KEY] = options;
        metadata[COMMAND_SUBCOMMAND_GROUPS_KEY] = subcommandGroups;
    });
}

/** Declares a command option and injects its value into this property. */
export function StringOption(option: StringOptions): InjectionDecorator {
    return optionField(option, "getString", name => new SlashCommandStringOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false)
        .setAutocomplete(option.autocomplete ?? false)
        .setMinLength(option.minLength ?? 0)
        .setMaxLength(option.maxLength ?? 6000));
}

/** Declares a command option and injects its value into this property. */
export function StringOptionWithChoices(option: OptionWithChoices<string>): InjectionDecorator {
    return optionField(option, "getString", name => new SlashCommandStringOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false)
        .setChoices(...option.choices));
}

/** Declares a command option and injects its value into this property. */
export function IntegerOption(option: NumericOptions): InjectionDecorator {
    return optionField(option, "getInteger", name => new SlashCommandIntegerOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false)
        .setAutocomplete(option.autocomplete ?? false)
        .setMinValue(option.minValue ?? -2147483648)
        .setMaxValue(option.maxValue ?? 2147483647));
}

/** Declares a command option and injects its value into this property. */
export function IntegerOptionWithChoices(option: OptionWithChoices<number>): InjectionDecorator {
    return optionField(option, "getInteger", name => new SlashCommandIntegerOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false)
        .setChoices(...option.choices));
}

/** Declares a command option and injects its value into this property. */
export function NumberOption(option: NumericOptions): InjectionDecorator {
    return optionField(option, "getNumber", name => new SlashCommandNumberOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false)
        .setAutocomplete(option.autocomplete ?? false)
        .setMinValue(option.minValue ?? -2147483648)
        .setMaxValue(option.maxValue ?? 2147483647));
}

/** Declares a command option and injects its value into this property. */
export function NumberOptionWithChoices(option: OptionWithChoices<number>): InjectionDecorator {
    return optionField(option, "getNumber", name => new SlashCommandNumberOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false)
        .setChoices(...option.choices));
}

/** Declares a command option and injects its value into this property. */
export function BooleanOption(option: BaseOptions): InjectionDecorator {
    return optionField(option, "getBoolean", name => new SlashCommandBooleanOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false));
}

/** Declares a command option and injects its value into this property. */
export function UserOption(option: BaseOptions): InjectionDecorator {
    return optionField(option, "getUser", name => new SlashCommandUserOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false));
}

/** Declares a command option and injects its value into this property. */
export function ChannelOption(option: ChannelOptions): InjectionDecorator {
    return optionField(option, "getChannel", name => new SlashCommandChannelOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false)
        .addChannelTypes(...option.channelTypes ?? [
            ChannelType.GuildText,
            ChannelType.GuildVoice,
            ChannelType.GuildCategory,
            ChannelType.GuildAnnouncement,
            ChannelType.AnnouncementThread,
            ChannelType.PublicThread,
            ChannelType.PrivateThread,
            ChannelType.GuildStageVoice,
            ChannelType.GuildForum,
        ]));
}

/** Declares a command option and injects its value into this property. */
export function RoleOption(option: BaseOptions): InjectionDecorator {
    return optionField(option, "getRole", name => new SlashCommandRoleOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false));
}

/** Declares a command option and injects its value into this property. */
export function MentionableOption(option: BaseOptions): InjectionDecorator {
    return optionField(option, "getMentionable", name => new SlashCommandMentionableOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false));
}

/** Declares a command option and injects its value into this property. */
export function AttachmentOption(option: BaseOptions): InjectionDecorator {
    return optionField(option, "getAttachment", name => new SlashCommandAttachmentOption()
        .setName(name)
        .setDescription(option.description)
        .setRequired(option.required ?? false));
}

export function ContextMenu(option: ContextMenuOptions): StandardClassDecorator {
    return classDecorator(metadata => {
        metadata[INTERACTION_TYPE_KEY] = InteractionType.CONTEXT_MENU_COMMAND;
        metadata[COMMAND_NAME_KEY] = option.name;
        metadata[CONTEXT_MENU_TYPE_KEY] = option.type;
    });
}

function optionField(option: BaseOptions, getMethod: OptionGetter, build: (name: string) => SlashCommandOptions): InjectionDecorator {
    return (_value, context) => {
        if (context.kind !== "field" || context.static) throw new TypeError("Option decorators require an instance field.");
        const name = option.name ?? (!context.private && typeof context.name === "string" ? context.name : undefined);
        if (name === undefined) throw new TypeError("Symbol and private option fields require an explicit name.");
        registerInjection(context, { kind: "option", name, getMethod, option: build(name) });
    };
}
