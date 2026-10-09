import { AutocompleteInteraction, ChatInputCommandInteraction, Client, ClientEvents, Collection, ContextMenuCommandBuilder, ContextMenuCommandInteraction, ContextMenuCommandType, Interaction, MessageFlags, REST, SlashCommandBuilder } from "discord.js";
import { APIApplicationCommandOption, ApplicationIntegrationType, RESTPostAPIApplicationCommandsJSONBody, Routes } from "discord-api-types/v10";
import { DiscordModuleEvents, ModuleOptions } from "./decorators/DiscordModuleDecorator";
import { AUTOCOMPLETE_METHODS_KEY, CUSTOM_ID_PATTERN_KEY, CUSTOM_ID_PARAMETER_INDEX_KEY, INTERACTION_GUARDS_KEY, INTERACTION_COOLDOWN_KEY, COMMAND_DESCRIPTION_KEY, COMMAND_NAME_KEY, COMMAND_PRIVATE_KEY, DICSORD_MODULE_OPTIONS_KEY, INTERNAL_EVENTS_KEY, INTERACTION_TYPE_KEY, COMMAND_OPTIONS_KEY, COMMAND_PRIVATE_GUILD_KEY, INTERACTION_RUN_METHOD_KEY, OPTIONS_PARAMETER_INDEX_KEY, INTERACTION_PARAMETER_INDEX_KEY, COMMAND_SUBCOMMAND_GROUPS_KEY, COMMAND_SUBCOMMANDS_KEY, MODULE_TYPE_KEY, ModuleType, COMMAND_MODULE_COMMANDS_KEY, MESSAGE_COMPONENT_MODULE_COMPONENTS_KEY, BUTTON_OPTIONS_KEY, SELECT_MENU_OPTIONS_KEY, MODAL_OPTIONS_KEY, MODAL_TEXT_INPUT_VALUE_INDEX_KEY, CONTEXT_MENU_TYPE_KEY, INTERACTION_INTEGRATION_TYPES_KEY, MODAL_SELECT_MENU_VALUE_INDEX_KEY, MODAL_FILE_UPLOAD_VALUE_INDEX_KEY, MODAL_COMPONENTS_KEY, EVENT_MODULE_LISTENERS_KEY } from "./decorators/Constants";
import { InteractionType, SlashCommandOptions } from "./Constants";
import { OptionsIndex } from "./decorators/CommandDecorator";
import { ModalComponentData, ModalFieldIndex, ModalLabelComponentData, Plugin, PluginContext, PluginInteractionContext } from ".";
import { CooldownOptions, InteractionGuard } from "./decorators/ExecutionDecorator";
import { Util } from "../utils/Util";
import { compileCustomId, CustomIdRoute, customIdRoutesOverlap } from "../utils/customId";
import { createUncachedFactory } from "../utils/cache";
import { CommandContext } from "huruhuru";
import { COMMAND_CONTEXT_PARAMETER_INDEX_KEY } from "./decorators/Constants";

/** The logger interface used for logging application events and errors. You can implement this interface to create a custom logger or use the default console logger. */
export interface Logger {
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
}

/**
 * Options for configuring the Discord application, including logger and plugins.
 * @param logger An optional logger object for logging application events and errors. Defaults to the console if not provided.
 * @param plugins An optional array of plugins to extend the functionality of the Discord application. Plugins can be used to add additional features or integrations.
 * @public
 */
export interface DiscordAppOptions {
    logger?: Logger;
    plugins?: Plugin[]
}

/** Command JSON grouped by deployment scope, suitable for inspecting before deployment. */
export interface CommandManifest {
    global: RESTPostAPIApplicationCommandsJSONBody[];
    guilds: Record<string, RESTPostAPIApplicationCommandsJSONBody[]>;
}

const defaultDiscordAppOptions: DiscordAppOptions = {
    logger: console,
    plugins: []
}

/**
 * The main class that you must extend to create a Discord application. You create an instance by using the `DiscordApp.create()` method.
 *
 * @example
 * 
 * ```ts
 * import { DiscordApp, BaseDiscordModule } from "oopscord.js";
 *
 * ＠DiscordModule({
 *     token: "your-token-goes-here",
 *     intents: [ IntentsBitField.Flags.Guilds, IntentsBitField.Flags.GuildMessages, IntentsBitField.Flags.MessageContent ],
 *     imports: [ MyCommandModule, MyComponentModule ]
 * })
 * export class AppModule extends BaseDiscordModule {
 *     ＠EventHandler("clientReady")
 *     onReady() {
 *         this.logger.info("Client is ready!");
 *     }
 * }
 * ```
 * 
 * @see {@link DiscordApp.create}
 */
export class BaseDiscordModule {
    client: Client;
    logger: Logger;

    constructor(client: Client, logger: Logger) {
        this.client = client;
        this.logger = logger;
    }

    /** Dummy. */
    _onReady() {

    }
}

type Handler = new (...args: any[]) => any;

/**
 * Main application class for managing Discord bot functionality.
 * 
 * Handles initialization, login, command deployment, and interaction routing for a Discord application.
 * This class uses the Discord.js library and implements a decorator-based command and component system.
 * 
 * @example
 * ```ts
 * import { DiscordApp } from "oopscord.js";
 * import { AppModule } from "./app.module";
 * 
 * async function bootstrap() {
 *    const app = DiscordApp.create(AppModule);
 *    await app.login();
 * }
 * 
 * bootstrap();
 * ```
 * 
 * @remarks
 * - Must be instantiated using the static `create()` method
 * - Supports global and guild-specific (private) command deployment
 * - Routes interactions (commands, buttons, select menus, modals) to appropriate handlers
 * - Uses reflection metadata for decorator-based configuration
 * 
 * @public
 */
export class DiscordApp {
    #rest: REST;
    #client!: Client;
    #moduleFunction!: typeof BaseDiscordModule;
    #module!: BaseDiscordModule & { [key in keyof ClientEvents]?: ClientEvents[key] };
    #appOptions!: DiscordAppOptions;
    #moduleOptions!: ModuleOptions;
    #commands!: (new (...args: any[]) => any)[];
    #initialization?: Promise<void>;
    #initializedPlugins: Plugin[] = [];
    #stopPromise?: Promise<void>;
    #stopped = false;
    #inFlight = new Set<Promise<unknown>>();
    #interactionListener = (itr: Interaction) => {
        if (!this.#stopped) this.#track(this.#autoHandler(itr));
    };
    #cooldowns = new Map<Handler, Map<string, number>>();
    #commandRegistry = new Map<string, Handler>();
    #componentRegistry = new Map<string, Handler>();
    #componentPatterns = new Map<InteractionType, { handler: Handler, route: CustomIdRoute }[]>();
    #eventBindings: { event: keyof ClientEvents, listener: (...args: any[]) => void }[] = [];

    private constructor() {
        this.#rest = new REST({ version: "10" });
    }

    /** Logs in and deploys commands by default. Pass false to manage deployment separately. */
    async login(options: { deployCommands?: boolean } = {}): Promise<void> {
        await this.initialize();
        this.#rest.setToken(this.#moduleOptions.token);
        await this.#client.login(this.#moduleOptions.token);
        this.#module.logger.info("Successfully logged in.");
        if (options.deployCommands !== false) await this.deployCommands();
    }

    #pluginContext(): PluginContext {
        return { app: this, client: this.#client, logger: this.#module.logger };
    }

    /** Initializes plugins once, including concurrent calls; no Discord connection is required. */
    async initialize(): Promise<void> {
        if (this.#stopped) throw new Error("Application has stopped.");
        this.#initialization ??= (async () => {
            for (const plugin of this.#appOptions.plugins ?? []) {
                this.#initializedPlugins.push(plugin);
                await plugin.onInit?.(this.#pluginContext());
            }
        })();
        await this.#initialization;
        if (this.#stopped) throw new Error("Application has stopped.");
    }

    #track(task: Promise<unknown>): void {
        this.#inFlight.add(task);
        task.then(() => this.#inFlight.delete(task), error => {
            this.#inFlight.delete(task);
            this.#logError(error);
        });
    }

    /** Stops accepting events, drains handlers, stops plugins in reverse order, and destroys the client. */
    stop(): Promise<void> {
        this.#stopPromise ??= this.#stop();
        return this.#stopPromise;
    }

    async #stop(): Promise<void> {
        this.#stopped = true;
        this.#client.off("interactionCreate", this.#interactionListener);
        for (const binding of this.#eventBindings) this.#client.off(binding.event, binding.listener);
        this.#eventBindings = [];
        if (this.#initialization) await this.#initialization.catch(error => this.#logError(error));
        await Promise.allSettled([...this.#inFlight]);
        const errors: unknown[] = [];
        for (const plugin of [...this.#initializedPlugins].reverse()) {
            try { await plugin.onStop?.(this.#pluginContext()); }
            catch (error) { this.#logError(error); errors.push(error); }
        }
        try { await this.#client.destroy(); }
        catch (error) { this.#logError(error); errors.push(error); }
        this.#rest.clearHashSweeper();
        this.#rest.clearHandlerSweeper();
        this.#cooldowns.clear();
        this.#initializedPlugins = [];
        if (errors.length) throw new AggregateError(errors, "Application shutdown failed.");
    }

    /** Builds command JSON without logging in or making REST requests. */
    getCommandManifest(): CommandManifest {
        const manifest: CommandManifest = { global: [], guilds: {} };
        for (const command of this.#commands) {
            const type = Reflect.getMetadata(INTERACTION_TYPE_KEY, command);
            const integrationTypes = Reflect.getMetadata(INTERACTION_INTEGRATION_TYPES_KEY, command);
            const name = Reflect.getMetadata(COMMAND_NAME_KEY, command);
            const data = type === InteractionType.CHAT_INPUT_COMMAND
                ? this.#mapSlashCommand(name, Reflect.getMetadata(COMMAND_DESCRIPTION_KEY, command), Reflect.getMetadata(COMMAND_OPTIONS_KEY, command), integrationTypes)
                : this.#mapContextMenuCommand(name, Reflect.getMetadata(CONTEXT_MENU_TYPE_KEY, command), integrationTypes);
            const privateGuild = Reflect.getMetadata(COMMAND_PRIVATE_KEY, command) ? Reflect.getMetadata(COMMAND_PRIVATE_GUILD_KEY, command) : undefined;
            const guild = privateGuild ?? (this.#moduleOptions.test?.enable ? this.#moduleOptions.test.guild : undefined);
            if (guild) (manifest.guilds[guild] ??= []).push(data);
            else manifest.global.push(data);
        }
        // Even an empty test manifest should clear that test guild's registrations.
        if (this.#moduleOptions.test?.enable) manifest.guilds[this.#moduleOptions.test.guild!] ??= [];
        for (const [scope, commands] of [["global", manifest.global], ...Object.entries(manifest.guilds)] as [string, RESTPostAPIApplicationCommandsJSONBody[]][]) {
            const keys = new Set<string>();
            for (const command of commands) {
                const key = JSON.stringify([command.type ?? 1, command.name]);
                if (keys.has(key)) throw new TypeError("Duplicate deployed command " + command.name + " in " + scope);
                keys.add(key);
            }
        }
        return manifest;
    }

    /** Deploys each scope once; REST failures reject instead of reporting startup success. */
    async deployCommands(): Promise<void> {
        if (this.#stopped) throw new Error("Application has stopped.");
        if (!this.#client.user) throw new Error("Log in before deploying commands.");
        const manifest = this.getCommandManifest();
        if (!this.#moduleOptions.test?.enable) {
            await this.#rest.put(Routes.applicationCommands(this.#client.user.id), { body: manifest.global });
        }
        for (const [guild, commands] of Object.entries(manifest.guilds)) {
            await this.#rest.put(Routes.applicationGuildCommands(this.#client.user.id, guild), { body: commands });
        }
        this.#module.logger.info("Successfully deployed all commands.");
    }

    #commandKey(type: InteractionType, name: string, guild: string = "global", contextType: number = 0): string {
        return JSON.stringify([guild, type, contextType, name]);
    }

    #findCommand(itr: ChatInputCommandInteraction | ContextMenuCommandInteraction | AutocompleteInteraction): Handler | undefined {
        const type = itr.isContextMenuCommand() ? InteractionType.CONTEXT_MENU_COMMAND : InteractionType.CHAT_INPUT_COMMAND;
        const contextType = type === InteractionType.CONTEXT_MENU_COMMAND ? itr.commandType : 0;
        const privateHandler = itr.guildId ? this.#commandRegistry.get(this.#commandKey(type, itr.commandName, itr.guildId, contextType)) : undefined;
        return privateHandler ?? this.#commandRegistry.get(this.#commandKey(type, itr.commandName, "global", contextType));
    }

    #componentKey(type: InteractionType, customId: string): string {
        return JSON.stringify([type, customId]);
    }

    #matchComponent(type: InteractionType, customId: string): { handler: Handler, parameters: Record<string, string> } | undefined {
        const exact = this.#componentRegistry.get(this.#componentKey(type, customId));
        if (exact) return { handler: exact, parameters: {} };
        for (const { handler, route } of this.#componentPatterns.get(type) ?? []) {
            const parameters = route.match(customId);
            if (parameters) return { handler, parameters };
        }
        return undefined;
    }

    #resolveChatHandler(command: Handler, itr: ChatInputCommandInteraction | AutocompleteInteraction): Handler | undefined {
        const group = itr.options.getSubcommandGroup(false);
        const subcommand = itr.options.getSubcommand(false);
        if (group) {
            const groups = Reflect.getMetadata(COMMAND_SUBCOMMAND_GROUPS_KEY, command) ?? {};
            return (groups[group] as Handler[] | undefined)?.find(c => Reflect.getMetadata(COMMAND_NAME_KEY, c) === subcommand);
        }
        if (subcommand) {
            const children = (Reflect.getMetadata(COMMAND_SUBCOMMANDS_KEY, command) ?? []) as Handler[];
            return children.find(c => Reflect.getMetadata(COMMAND_NAME_KEY, c) === subcommand);
        }
        return command;
    }

    #arguments(handler: Handler, itr: Interaction, fallback: boolean = false, parameters: Record<string, string> = {}): any[] {
        const args: any[] = fallback ? [itr] : [];
        const interactionIndex = Reflect.getMetadata(INTERACTION_PARAMETER_INDEX_KEY, handler);
        if (typeof interactionIndex === "number") args[interactionIndex] = itr;
        const contextIndex = Reflect.getMetadata(COMMAND_CONTEXT_PARAMETER_INDEX_KEY, handler);
        if (typeof contextIndex === "number") args[contextIndex] = itr.isChatInputCommand() ? new CommandContext(itr) : undefined;
        if (itr.isChatInputCommand() || itr.isAutocomplete()) {
            const options = (Reflect.getMetadata(OPTIONS_PARAMETER_INDEX_KEY, handler) ?? []) as OptionsIndex[];
            for (const option of options) {
                const getter = (itr.options as any)[option.getMethod] as ((name: string) => any) | undefined;
                args[option.index] = typeof getter === "function" ? getter.call(itr.options, option.name) : itr.options.get(option.name)?.value ?? null;
            }
        } else if (itr.isModalSubmit()) {
            const fields = this.#modalFields(handler);
            const components = (Reflect.getMetadata(MODAL_COMPONENTS_KEY, handler) ?? []) as ModalComponentData[];
            for (const field of fields) {
                switch (field.type) {
                    case "text_input": args[field.index] = itr.fields.getTextInputValue(field.customId); break;
                    case "file_upload": args[field.index] = itr.fields.getUploadedFiles(field.customId); break;
                    case "radio_group": args[field.index] = itr.fields.getRadioGroup(field.customId); break;
                    case "checkbox": args[field.index] = itr.fields.getCheckbox(field.customId); break;
                    case "checkbox_group": args[field.index] = itr.fields.getCheckboxGroup(field.customId); break;
                    case "select_menu": {
                        const label = components.find(c => c.outerType === "label" && c.component.data.component?.data.custom_id === field.customId) as ModalLabelComponentData;
                        const methods: Record<string, (customId: string) => any> = {
                            string_select: itr.fields.getStringSelectValues,
                            user_select: itr.fields.getSelectedUsers,
                            role_select: itr.fields.getSelectedRoles,
                            mentionable_select: itr.fields.getSelectedMentionables,
                            channel_select: itr.fields.getSelectedChannels
                        };
                        const result = methods[label.innerType].call(itr.fields, field.customId);
                        args[field.index] = result instanceof Collection ? result.toJSON() : result;
                        break;
                    }
                }
            }
        }
        for (const parameter of Reflect.getMetadata(CUSTOM_ID_PARAMETER_INDEX_KEY, handler) ?? []) args[parameter.index] = parameters[parameter.name];
        return args;
    }

    #modalFields(handler: Handler): ModalFieldIndex[] {
        return [
            ...(Reflect.getMetadata(MODAL_TEXT_INPUT_VALUE_INDEX_KEY, handler) ?? []),
            ...(Reflect.getMetadata(MODAL_SELECT_MENU_VALUE_INDEX_KEY, handler) ?? []),
            ...(Reflect.getMetadata(MODAL_FILE_UPLOAD_VALUE_INDEX_KEY, handler) ?? [])
        ];
    }

    async #deny(itr: Interaction, content: string): Promise<void> {
        if (itr.isAutocomplete()) {
            if (!itr.responded) await itr.respond([]);
        } else if (itr.isRepliable() && !itr.replied) {
            if (itr.deferred) await itr.editReply({ content });
            else await itr.reply({ content, flags: MessageFlags.Ephemeral });
        }
    }

    async #checkGuards(handler: Handler, itr: Interaction, parameters: Record<string, string>, parents: Handler[] = []): Promise<boolean> {
        const handlers = [...new Set([...parents, handler])];
        for (const current of handlers) {
            const guards = (Reflect.getMetadata(INTERACTION_GUARDS_KEY, current) ?? []) as InteractionGuard[];
            for (const guard of guards) {
                if (!await guard({ interaction: itr, handler, parameters, logger: this.#module.logger })) {
                    await this.#deny(itr, "You cannot use this interaction.");
                    return false;
                }
            }
        }
        return true;
    }

    async #checkCooldowns(handler: Handler, itr: Interaction, parents: Handler[]): Promise<boolean> {
        const handlers = [...new Set([...parents, handler])];
        const now = Date.now();
        const reservations: { handler: Handler, key: string, expiry: number }[] = [];
        for (const current of handlers) {
            const cooldown = Reflect.getMetadata(INTERACTION_COOLDOWN_KEY, current) as CooldownOptions | undefined;
            if (!cooldown) continue;
            const entries = this.#cooldowns.get(current) ?? new Map<string, number>();
            for (const [key, expiry] of entries) if (expiry <= now) entries.delete(key);
            const key = cooldown.scope === "global" ? "global" : cooldown.scope === "guild" ? itr.guildId ?? "dm:" + itr.user.id : itr.user.id;
            const expiry = entries.get(key) ?? 0;
            if (expiry > now) {
                const seconds = Math.ceil((expiry - now) / 1000);
                await this.#deny(itr, "Try again in " + seconds + (seconds === 1 ? " second." : " seconds."));
                return false;
            }
            this.#cooldowns.set(current, entries);
            reservations.push({ handler: current, key, expiry: now + cooldown.duration });
        }
        // Reserve all scopes together before execution, including simultaneous dispatches.
        for (const reservation of reservations) this.#cooldowns.get(reservation.handler)!.set(reservation.key, reservation.expiry);
        return true;
    }

    async #execute(handler: Handler, itr: Interaction, fallback: boolean = false, parameters: Record<string, string> = {}, parents: Handler[] = [], methodOverride?: string | symbol, useCooldown: boolean = true): Promise<any> {
        if (!await this.#checkGuards(handler, itr, parameters, parents)) return;
        const context: PluginInteractionContext = { ...this.#pluginContext(), interaction: itr, handler, parameters };
        for (const plugin of this.#initializedPlugins) {
            if (await plugin.onBeforeInteraction?.(context) === false) {
                await this.#deny(itr, "You cannot use this interaction.");
                return;
            }
        }
        if (useCooldown && !await this.#checkCooldowns(handler, itr, parents)) return;
        const method = methodOverride ?? Reflect.getMetadata(INTERACTION_RUN_METHOD_KEY, handler) as string | symbol;
        const instance = new handler(...this.#arguments(handler, itr, fallback, parameters));
        context.result = await instance[method]();
        for (const plugin of this.#initializedPlugins) await plugin.onAfterInteraction?.(context);
        return context.result;
    }

    async #autoHandler(itr: Interaction): Promise<void> {
        try {
            await this.initialize();
            if (this.#stopped) return;
            if (itr.isAutocomplete()) {
                const command = this.#findCommand(itr);
                const handler = command && this.#resolveChatHandler(command, itr);
                const optionName = itr.options.getFocused(true).name;
                const method = handler && Reflect.getMetadata(AUTOCOMPLETE_METHODS_KEY, handler)?.[optionName];
                if (!handler || method === undefined) { await itr.respond([]); return; }
                const choices = await this.#execute(handler, itr, true, {}, command ? [command] : [], method, false);
                if (!itr.responded) await itr.respond(choices ?? []);
            } else if (itr.isChatInputCommand()) {
                const command = this.#findCommand(itr);
                const handler = command && this.#resolveChatHandler(command, itr);
                if (handler) await this.#execute(handler, itr, false, {}, command ? [command] : []);
            } else if (itr.isContextMenuCommand()) {
                const handler = this.#findCommand(itr);
                if (handler) await this.#execute(handler, itr, true);
            } else {
                let type: InteractionType;
                if (itr.isButton()) type = InteractionType.BUTTON;
                else if (itr.isAnySelectMenu()) type = InteractionType.SELECT_MENU;
                else if (itr.isModalSubmit()) type = InteractionType.MODAL_SUBMIT;
                else return;
                const match = this.#matchComponent(type, itr.customId);
                if (match) await this.#execute(match.handler, itr, type !== InteractionType.MODAL_SUBMIT, match.parameters);
            }
        } catch (error) {
            await this.#reportError(error, itr);
            try {
                if (itr.isAutocomplete() && !itr.responded) await itr.respond([]);
                else if (itr.isRepliable() && !itr.replied) {
                    if (itr.deferred) await itr.editReply({ content: "An error occurred while handling this interaction." });
                    else await itr.reply({ content: "An error occurred while handling this interaction.", flags: MessageFlags.Ephemeral });
                }
            } catch (responseError) { this.#logError(responseError); }
        }
    }

    #logError(error: unknown): void {
        this.#module.logger.error(error instanceof Error ? error.stack ?? error.message : String(error));
    }

    async #reportError(error: unknown, interaction?: Interaction): Promise<void> {
        this.#logError(error);
        for (const plugin of this.#initializedPlugins) {
            try { await plugin.onError?.(error, { ...this.#pluginContext(), interaction }); }
            catch (pluginError) { this.#logError(pluginError); }
        }
    }

    #registerEvents(instance: any, constructor: Handler): void {
        const events = (Reflect.getMetadata(INTERNAL_EVENTS_KEY, constructor) ?? []) as DiscordModuleEvents[];
        for (const event of events) {
            if (typeof instance[event.methodName] !== "function") throw new TypeError(constructor.name + ": invalid event method " + event.methodName);
            const listener = (...args: any[]) => {
                if (this.#stopped) return;
                try { this.#track(Promise.resolve(instance[event.methodName](...args)).catch(error => this.#reportError(error))); }
                catch (error) { this.#track(this.#reportError(error)); }
            };
            this.#client.on(event.eventName, listener);
            this.#eventBindings.push({ event: event.eventName, listener });
        }
    }

    #init(): void {
        const options = Reflect.getMetadata(DICSORD_MODULE_OPTIONS_KEY, this.#moduleFunction) as ModuleOptions | undefined;
        if (!options) throw new TypeError(this.#moduleFunction.name + ": missing @DiscordModule decorator.");
        if (options.test?.enable && !options.test.guild) throw new TypeError("Test mode requires a guild ID.");
        this.#moduleOptions = options;
        this.#commands = [...(options.commands ?? [])];
        const components: Handler[] = [...(options.components ?? [])];
        const eventModules: Handler[] = [];
        const listeners: Handler[] = [...(options.listeners ?? [])];
        for (const module of options.imports) {
            switch (Reflect.getMetadata(MODULE_TYPE_KEY, module)) {
                case ModuleType.COMMAND: this.#commands.push(...(Reflect.getMetadata(COMMAND_MODULE_COMMANDS_KEY, module) ?? [])); break;
                case ModuleType.MESSAGE_COMPONENT: components.push(...(Reflect.getMetadata(MESSAGE_COMPONENT_MODULE_COMPONENTS_KEY, module) ?? [])); break;
                case ModuleType.EVENT:
                    eventModules.push(module);
                    listeners.push(...(Reflect.getMetadata(EVENT_MODULE_LISTENERS_KEY, module) ?? []));
                    break;
                default: throw new TypeError(module.name + ": invalid imported module.");
            }
        }
        for (const command of this.#commands) this.#registerCommand(command);
        for (const component of components) this.#registerComponent(component);
        this.getCommandManifest();
        const { token: _token, imports: _imports, commands: _commands, components: _components, listeners: _listeners, test: _test, disableCache, ...clientOptions } = options;
        if (disableCache) {
            if (clientOptions.makeCache) throw new TypeError("Use either disableCache or makeCache, not both.");
            clientOptions.makeCache = createUncachedFactory();
        }
        this.#client = new Client(clientOptions);
        this.#module = new this.#moduleFunction(this.#client, this.#appOptions.logger!);
        this.#registerEvents(this.#module, this.#moduleFunction);
        for (const module of eventModules) this.#registerEvents(new module(this.#client, this.#appOptions.logger!), module);
        for (const listener of listeners) this.#registerEvents(new listener(this.#client, this.#appOptions.logger!), listener);
        this.#client.on("interactionCreate", this.#interactionListener);
    }

    #registerCommand(command: Handler): void {
        const type = Reflect.getMetadata(INTERACTION_TYPE_KEY, command);
        if (type !== InteractionType.CHAT_INPUT_COMMAND && type !== InteractionType.CONTEXT_MENU_COMMAND) throw new TypeError(command.name + ": missing command decorator.");
        const name = Reflect.getMetadata(COMMAND_NAME_KEY, command);
        const guild = Reflect.getMetadata(COMMAND_PRIVATE_KEY, command) ? Reflect.getMetadata(COMMAND_PRIVATE_GUILD_KEY, command) : "global";
        if (!guild) throw new TypeError(command.name + ": private command requires a guild ID.");
        const contextType = type === InteractionType.CONTEXT_MENU_COMMAND ? Reflect.getMetadata(CONTEXT_MENU_TYPE_KEY, command) : 0;
        const key = this.#commandKey(type, name, guild, contextType);
        if (this.#commandRegistry.has(key)) throw new TypeError("Duplicate command: " + name + " in " + guild);
        const children = [
            ...(Reflect.getMetadata(COMMAND_SUBCOMMANDS_KEY, command) ?? []),
            ...Object.values(Reflect.getMetadata(COMMAND_SUBCOMMAND_GROUPS_KEY, command) ?? {}).flat()
        ] as Handler[];
        if (children.length === 0) this.#validateHandler(command);
        else for (const child of children) this.#validateHandler(child);
        if (type === InteractionType.CHAT_INPUT_COMMAND) this.#mapSlashCommand(name, Reflect.getMetadata(COMMAND_DESCRIPTION_KEY, command), Reflect.getMetadata(COMMAND_OPTIONS_KEY, command));
        else this.#mapContextMenuCommand(name, contextType);
        this.#commandRegistry.set(key, command);
    }

    #registerComponent(component: Handler): void {
        const type = Reflect.getMetadata(INTERACTION_TYPE_KEY, component);
        const keys = new Map([
            [InteractionType.BUTTON, BUTTON_OPTIONS_KEY],
            [InteractionType.SELECT_MENU, SELECT_MENU_OPTIONS_KEY],
            [InteractionType.MODAL_SUBMIT, MODAL_OPTIONS_KEY]
        ]);
        const metadataKey = keys.get(type);
        const options = metadataKey && Reflect.getMetadata(metadataKey, component);
        if (!options) throw new TypeError(component.name + ": missing component decorator.");
        // Link and premium buttons are rendered by Discord and have no interaction handler.
        if (type === InteractionType.BUTTON && options.customId === undefined) return;
        if (typeof options.customId !== "string" || options.customId.length === 0 || options.customId.length > 100) throw new TypeError(component.name + ": custom ID must contain 1-100 characters.");
        this.#validateHandler(component);
        const pattern = Reflect.getMetadata(CUSTOM_ID_PATTERN_KEY, component);
        if (pattern !== undefined) {
            const route = compileCustomId(pattern);
            const routes = this.#componentPatterns.get(type) ?? [];
            if (routes.some(existing => customIdRoutesOverlap(existing.route, route))) throw new TypeError("Ambiguous custom ID pattern: " + pattern);
            routes.push({ handler: component, route });
            this.#componentPatterns.set(type, routes);
        } else {
            const key = this.#componentKey(type, options.customId);
            if (this.#componentRegistry.has(key)) throw new TypeError("Duplicate component custom ID: " + options.customId);
            this.#componentRegistry.set(key, component);
        }
    }

    #validateHandler(handler: Handler): void {
        const method = Reflect.getMetadata(INTERACTION_RUN_METHOD_KEY, handler);
        if (method === undefined || typeof handler.prototype[method] !== "function") throw new TypeError(handler.name + ": missing or invalid @Run method.");
        const indexes = new Set<number>();
        const interactionIndex = Reflect.getMetadata(INTERACTION_PARAMETER_INDEX_KEY, handler);
        const addIndex = (index: number) => {
            if (!Number.isInteger(index) || index < 0 || indexes.has(index)) throw new TypeError(handler.name + ": duplicate or invalid injection index " + index);
            indexes.add(index);
        };
        if (interactionIndex !== undefined) addIndex(interactionIndex);
        const contextIndex = Reflect.getMetadata(COMMAND_CONTEXT_PARAMETER_INDEX_KEY, handler);
        if (contextIndex !== undefined) {
            addIndex(contextIndex);
            if (Reflect.getMetadata(INTERACTION_TYPE_KEY, handler) !== InteractionType.CHAT_INPUT_COMMAND) throw new TypeError(handler.name + ": @Context requires a slash command.");
        }
        const customIdParameters = Reflect.getMetadata(CUSTOM_ID_PARAMETER_INDEX_KEY, handler) ?? [];
        const pattern = Reflect.getMetadata(CUSTOM_ID_PATTERN_KEY, handler);
        const names = pattern === undefined ? [] : compileCustomId(pattern).names;
        for (const parameter of customIdParameters) {
            addIndex(parameter.index);
            if (!names.includes(parameter.name)) throw new TypeError(handler.name + ": unknown custom ID parameter " + parameter.name);
        }
        const options = (Reflect.getMetadata(OPTIONS_PARAMETER_INDEX_KEY, handler) ?? []) as OptionsIndex[];
        const definitions = Reflect.getMetadata(COMMAND_OPTIONS_KEY, handler) ?? [];
        for (const option of options) {
            addIndex(option.index);
            const definition = definitions.find((definition: any) => definition.name === option.name);
            if (!definition) throw new TypeError(handler.name + ": unknown option injection " + option.name);
            const optionTypes: Record<string, number> = {
                getString: 3, getInteger: 4, getBoolean: 5, getUser: 6,
                getChannel: 7, getRole: 8, getMentionable: 9, getNumber: 10, getAttachment: 11
            };
            if (definition.toJSON().type !== optionTypes[option.getMethod]) throw new TypeError(handler.name + ": option injection type mismatch for " + option.name);
        }
        const autocomplete = Reflect.getMetadata(AUTOCOMPLETE_METHODS_KEY, handler) ?? {};
        for (const definition of definitions) {
            if (definition.autocomplete && autocomplete[definition.name] === undefined) throw new TypeError(handler.name + ": missing @Autocomplete for " + definition.name);
        }
        for (const [name, autocompleteMethod] of Object.entries(autocomplete)) {
            if (!definitions.some((definition: any) => definition.name === name && definition.autocomplete) || typeof handler.prototype[autocompleteMethod as string] !== "function") throw new TypeError(handler.name + ": invalid autocomplete handler " + name);
        }
        const fields = this.#modalFields(handler);
        const components = (Reflect.getMetadata(MODAL_COMPONENTS_KEY, handler) ?? []) as ModalComponentData[];
        const fieldIds = new Set<string>();
        for (const component of components) {
            if (component.outerType !== "label") continue;
            const id = component.component.data.component?.data.custom_id;
            if (id && fieldIds.has(id)) throw new TypeError(handler.name + ": duplicate modal field " + id);
            if (id) fieldIds.add(id);
        }
        for (const field of fields) {
            addIndex(field.index);
            const component = components.find(c => c.outerType === "label" && c.component.data.component?.data.custom_id === field.customId) as ModalLabelComponentData | undefined;
            const expected = field.type === "select_menu" ? component?.innerType.endsWith("_select") : component?.innerType === field.type;
            if (!expected) throw new TypeError(handler.name + ": invalid modal field injection " + field.customId);
        }
    }

    #setModule(discordModule: typeof BaseDiscordModule) {
        this.#moduleFunction = discordModule as (new (client: Client) => BaseDiscordModule);
    }

    #setOptions(options: DiscordAppOptions) {
        this.#appOptions = Util.mergeDefault(defaultDiscordAppOptions, options);
    }

    #mapSlashCommand(name: string, description: string, options: SlashCommandOptions[] = [], integrationTypes: ApplicationIntegrationType[] = []) {
        const builder = new SlashCommandBuilder().setName(name).setDescription(description);
        if (integrationTypes.length > 0) builder.setIntegrationTypes(integrationTypes);
        const data = builder.toJSON();
        data.options = options.map(option => option.toJSON());
        this.#sortOptions(data.options);
        return data;
    }

    #sortOptions(options: APIApplicationCommandOption[]): void {
        if (options.length > 25) throw new TypeError("Commands support at most 25 options.");
        const names = new Set<string>();
        for (const option of options) {
            if (names.has(option.name)) throw new TypeError("Duplicate command option " + option.name);
            names.add(option.name);
            if ("options" in option && option.options) this.#sortOptions(option.options);
        }
        if (options.some(option => option.type === 1 || option.type === 2) && options.some(option => option.type !== 1 && option.type !== 2)) throw new TypeError("Subcommands cannot be mixed with ordinary options.");
        options.sort((a, b) => Number("required" in b && b.required) - Number("required" in a && a.required));
    }

    #mapContextMenuCommand(name: string, type: ContextMenuCommandType, integrationTypes: ApplicationIntegrationType[] = []) {
        const data = new ContextMenuCommandBuilder()
            .setName(name)
            .setType(type);
        
        if (integrationTypes.length > 0) data.setIntegrationTypes(integrationTypes);

        
        return data.toJSON();
    }

    /**
     * Creates a new Discord application. This is the main entry point of the library. You must provide a class that extends {@link BaseDiscordModule}, which will be used as the main module of the application.
     * @param discordModule The main module of the application. This class must extend `BaseDiscordModule`.
     * @param options The options for the application.
     * @example
     * ```ts
     * import { DiscordApp } from "oopscord.js";
     * import { AppModule } from "./app.module";
     * 
     * async function bootstrap() {
     *    const app = DiscordApp.create(AppModule);
     * 
     *    await app.login();
     * }
     * 
     * bootstrap();
     * ```
     */
    static create(discordModule: typeof BaseDiscordModule, options: DiscordAppOptions = {}) {
        const app = new DiscordApp();

        app.#setModule(discordModule);
        app.#setOptions(options);
        app.#init();

        return app;
    }
}
