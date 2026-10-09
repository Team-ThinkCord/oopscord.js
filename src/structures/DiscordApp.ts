import { getMetadata } from "./decorators/Metadata";
import { AutocompleteInteraction, ChatInputCommandInteraction, Client, ClientEvents, Collection, ContextMenuCommandBuilder, ContextMenuCommandInteraction, ContextMenuCommandType, Interaction, MessageFlags, REST, SlashCommandBuilder } from "discord.js";
import { APIApplicationCommandOption, ApplicationIntegrationType, RESTPostAPIApplicationCommandsJSONBody, Routes } from "discord-api-types/v10";
import { DiscordModuleEvents, ModuleOptions } from "./decorators/DiscordModuleDecorator";
import { AUTOCOMPLETE_METHODS_KEY, CUSTOM_ID_PATTERN_KEY, INJECTION_PROPERTIES_KEY, INTERACTION_GUARDS_KEY, INTERACTION_COOLDOWN_KEY, COMMAND_DESCRIPTION_KEY, COMMAND_NAME_KEY, COMMAND_PRIVATE_KEY, DICSORD_MODULE_OPTIONS_KEY, INTERNAL_EVENTS_KEY, INTERACTION_TYPE_KEY, COMMAND_OPTIONS_KEY, COMMAND_PRIVATE_GUILD_KEY, INTERACTION_RUN_METHOD_KEY, COMMAND_SUBCOMMAND_GROUPS_KEY, COMMAND_SUBCOMMANDS_KEY, MODULE_TYPE_KEY, ModuleType, COMMAND_MODULE_COMMANDS_KEY, MESSAGE_COMPONENT_MODULE_COMPONENTS_KEY, BUTTON_OPTIONS_KEY, SELECT_MENU_OPTIONS_KEY, MODAL_OPTIONS_KEY, CONTEXT_MENU_TYPE_KEY, INTERACTION_INTEGRATION_TYPES_KEY, MODAL_COMPONENTS_KEY, EVENT_MODULE_LISTENERS_KEY, PLUGIN_MODULE_OPTIONS_KEY } from "./decorators/Constants";
import { PluginModuleOptions } from "./decorators/PluginDecorator";
import { resolveUsed, SupportSource, UseTarget } from "./decorators/UseDecorator";
import { Plugin } from "./Plugin";
import { InteractionType, SlashCommandOptions } from "./Constants";
import { ModalComponentData, ModalLabelComponentData, PluginClass, PluginContext, PluginInteractionContext } from ".";
import { describeError, PluginEntry, PluginManager, PluginRegistration, PluginRuntime } from "./PluginManager";
import { CooldownOptions, InteractionGuard } from "./decorators/ExecutionDecorator";
import { Util } from "../utils/Util";
import { compileCustomId, CustomIdRoute, customIdRoutesOverlap } from "../utils/customId";
import { createUncachedFactory } from "../utils/cache";
import { CommandContext } from "huruhuru";
import { PropertyInjection } from "./decorators/InjectionMetadata";

/** The logger interface used for logging application events and errors. You can implement this interface to create a custom logger or use the default console logger. */
export interface Logger {
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
}

/**
 * Options for configuring the Discord application, including logger and plugins.
 * @param logger An optional logger object for logging application events and errors. Defaults to the console if not provided.
 * @param plugins An optional array of plugins, as instances or classes. A class is constructed with `(client, logger)`. Plugins observe the whole application unless they are decorated with `@PluginModule`, which lets them own commands, components, and listeners.
 * @param pluginTimeout Milliseconds any plugin hook may take before it fails with a `PluginError`. A plugin's own `timeout` overrides it. Defaults to 0, which disables the limit.
 * @public
 */
export interface DiscordAppOptions {
    logger?: Logger;
    plugins?: (Plugin | (new (...args: any[]) => Plugin))[];
    pluginTimeout?: number;
}

/** Command JSON grouped by deployment scope, suitable for inspecting before deployment. */
export interface CommandManifest {
    global: RESTPostAPIApplicationCommandsJSONBody[];
    guilds: Record<string, RESTPostAPIApplicationCommandsJSONBody[]>;
}

const defaultDiscordAppOptions: DiscordAppOptions = {
    logger: console,
    plugins: [],
    pluginTimeout: 0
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

/** A plugin as supplied by the user, before classes are constructed with the client. */
type PluginSlot = Omit<PluginRegistration, "plugin" | "supports" | "uses"> & { source: Plugin | Handler, constructor: Function };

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
 * - Uses standard decorator metadata for configuration and property injection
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
    #plugins!: PluginRuntime;
    #validatedHandlers: Handler[] = [];
    /** Every support: registered with `supports`, provided by a plugin, or created on first use. */
    #supports: object[] = [];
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
        return { app: this, client: this.#client, logger: this.#module.logger, plugins: this.#plugins };
    }

    /** Looks up plugins and enables or disables them at runtime. */
    get plugins(): PluginManager {
        return this.#plugins;
    }

    /** Enables plugins once, including concurrent calls; no Discord connection is required. */
    async initialize(): Promise<void> {
        if (this.#stopped) throw new Error("Application has stopped.");
        this.#initialization ??= this.#plugins.enableAll();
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

    /** Stops accepting events, drains handlers, disables plugins in reverse order, and destroys the client. */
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
        const errors = await this.#plugins.disableAll();
        try { await this.#client.destroy(); }
        catch (error) { this.#logError(error); errors.push(error); }
        this.#rest.clearHashSweeper();
        this.#rest.clearHandlerSweeper();
        this.#cooldowns.clear();
        if (errors.length) throw new AggregateError(errors, "Application shutdown failed.");
    }

    /** Builds command JSON without logging in or making REST requests. Commands of disabled plugins are left out. */
    getCommandManifest(): CommandManifest {
        const manifest: CommandManifest = { global: [], guilds: {} };
        for (const command of this.#commands) {
            if (this.#plugins.withdrawn(command)) continue;
            const type = getMetadata(INTERACTION_TYPE_KEY, command);
            const integrationTypes = getMetadata(INTERACTION_INTEGRATION_TYPES_KEY, command);
            const name = getMetadata(COMMAND_NAME_KEY, command);
            const data = type === InteractionType.CHAT_INPUT_COMMAND
                ? this.#mapSlashCommand(name, getMetadata(COMMAND_DESCRIPTION_KEY, command), getMetadata(COMMAND_OPTIONS_KEY, command), integrationTypes)
                : this.#mapContextMenuCommand(name, getMetadata(CONTEXT_MENU_TYPE_KEY, command), integrationTypes);
            const privateGuild = getMetadata(COMMAND_PRIVATE_KEY, command) ? getMetadata(COMMAND_PRIVATE_GUILD_KEY, command) : undefined;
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
            const groups = getMetadata(COMMAND_SUBCOMMAND_GROUPS_KEY, command) ?? {};
            return (groups[group] as Handler[] | undefined)?.find(c => getMetadata(COMMAND_NAME_KEY, c) === subcommand);
        }
        if (subcommand) {
            const children = (getMetadata(COMMAND_SUBCOMMANDS_KEY, command) ?? []) as Handler[];
            return children.find(c => getMetadata(COMMAND_NAME_KEY, c) === subcommand);
        }
        return command;
    }

    #injections(constructor: Function): PropertyInjection[] {
        return (getMetadata(INJECTION_PROPERTIES_KEY, constructor) ?? []) as PropertyInjection[];
    }

    /** The classes a class declares with `@Use`. */
    #usedClasses(constructor: Function): UseTarget[] {
        return this.#injections(constructor).flatMap(property => property.kind === "use" ? [resolveUsed(property.use)] : []);
    }

    /** What `@Use` injects for a class: the registered plugin, then a registered support, otherwise a shared instance created on first use. */
    #provide(target: UseTarget): unknown {
        const plugin = this.#plugins.get(target as PluginClass);
        if (plugin) return plugin;
        let support = this.#supports.find(candidate => candidate instanceof target);
        if (!support) {
            support = new (target as Handler)(this.#client, this.#appOptions.logger!) as object;
            // Stored before its own fields are injected, so classes that use each other get the same instances.
            this.#supports.push(support);
            this.#validateUses(target, false);
            this.#injectUses(support, target);
        }
        return support;
    }

    /** Sets the `@Use` fields of an instance the application constructs itself: modules, listeners, plugins, and shared instances. */
    #injectUses(instance: any, constructor: Function): void {
        for (const property of this.#injections(constructor)) {
            if (property.kind === "use") property.set(instance, this.#provide(resolveUsed(property.use)));
        }
    }

    /**
     * Fails startup when a class uses a `Plugin` that is not registered, or injects anything but `@Use` where nothing
     * else is available. Other classes used are created now, so their constructors fail at startup too.
     */
    #validateUses(constructor: Function, handler: boolean): void {
        for (const property of this.#injections(constructor)) {
            if (property.kind !== "use") {
                if (!handler) throw new TypeError(constructor.name + ": only @Use can be injected into this class.");
                continue;
            }
            const target = resolveUsed(property.use);
            if (this.#plugins.get(target as PluginClass)) continue;
            if (target.prototype instanceof Plugin) throw new TypeError(`${constructor.name}: @Use(${target.name}) requires that plugin to be registered.`);
            this.#provide(target);
        }
    }

    #injectProperties(handler: Handler, instance: any, itr: Interaction, parameters: Record<string, string>): void {
        const properties = this.#injections(handler);
        let commandContext: CommandContext | undefined;
        for (const property of properties) {
            let value: unknown;
            switch (property.kind) {
                case "interaction": value = itr; break;
                case "use": value = this.#provide(resolveUsed(property.use)); break;
                case "context":
                    if (itr.isChatInputCommand()) value = commandContext ??= new CommandContext(itr);
                    break;
                case "custom_id": value = parameters[property.name]; break;
                case "option":
                    if (itr.isChatInputCommand() || itr.isAutocomplete()) {
                        const getter = (itr.options as any)[property.getMethod] as ((name: string) => any) | undefined;
                        value = typeof getter === "function" ? getter.call(itr.options, property.name) : itr.options.get(property.name)?.value ?? null;
                    }
                    break;
                case "modal_field":
                    if (!itr.isModalSubmit()) break;
                    switch (property.type) {
                        case "text_input": value = itr.fields.getTextInputValue(property.customId); break;
                        case "file_upload": value = itr.fields.getUploadedFiles(property.customId); break;
                        case "radio_group": value = itr.fields.getRadioGroup(property.customId); break;
                        case "checkbox": value = itr.fields.getCheckbox(property.customId); break;
                        case "checkbox_group": value = itr.fields.getCheckboxGroup(property.customId); break;
                        case "select_menu": {
                            const components = (getMetadata(MODAL_COMPONENTS_KEY, handler) ?? []) as ModalComponentData[];
                            const label = components.find(c => c.outerType === "label" && c.component.data.component?.data.custom_id === property.customId) as ModalLabelComponentData;
                            const methods: Record<string, (customId: string) => any> = {
                                string_select: itr.fields.getStringSelectValues, user_select: itr.fields.getSelectedUsers,
                                role_select: itr.fields.getSelectedRoles, mentionable_select: itr.fields.getSelectedMentionables,
                                channel_select: itr.fields.getSelectedChannels
                            };
                            const result = methods[label.innerType].call(itr.fields, property.customId);
                            value = result instanceof Collection ? result.toJSON() : result;
                            break;
                        }
                    }
                    break;
            }
            property.set(instance, value);
        }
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
            const guards = (getMetadata(INTERACTION_GUARDS_KEY, current) ?? []) as InteractionGuard[];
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
            const cooldown = getMetadata(INTERACTION_COOLDOWN_KEY, current) as CooldownOptions | undefined;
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

    async #execute(handler: Handler, itr: Interaction, parameters: Record<string, string> = {}, parents: Handler[] = [], methodOverride?: string | symbol, useCooldown: boolean = true): Promise<any> {
        const chain = [...parents, handler];
        if (this.#plugins.blocked(chain, this.#usedClasses(handler))) {
            await this.#deny(itr, "This feature is currently disabled.");
            return;
        }
        if (!await this.#checkGuards(handler, itr, parameters, parents)) return;
        const context: PluginInteractionContext = { ...this.#pluginContext(), interaction: itr, handler, parameters };
        const entries = this.#plugins.observers(chain);
        if (!await this.#plugins.prefix(entries, context)) {
            await this.#deny(itr, "You cannot use this interaction.");
            return;
        }
        if (useCooldown && !await this.#checkCooldowns(handler, itr, parents)) return;
        const method = methodOverride ?? getMetadata(INTERACTION_RUN_METHOD_KEY, handler) as string | symbol;
        const instance = new handler();
        this.#injectProperties(handler, instance, itr, parameters);
        context.result = await instance[method]();
        await this.#plugins.postfix(entries, context);
        return context.result;
    }

    async #autoHandler(itr: Interaction): Promise<void> {
        // Handlers resolved so far, so a failure reaches the plugins that own them.
        let scope: Handler[] = [];
        try {
            await this.initialize();
            if (this.#stopped) return;
            if (itr.isAutocomplete()) {
                const command = this.#findCommand(itr);
                const handler = command && this.#resolveChatHandler(command, itr);
                const optionName = itr.options.getFocused(true).name;
                const method = handler && getMetadata(AUTOCOMPLETE_METHODS_KEY, handler)?.[optionName];
                if (!handler || method === undefined) { await itr.respond([]); return; }
                scope = command ? [command, handler] : [handler];
                const choices = await this.#execute(handler, itr, {}, command ? [command] : [], method, false);
                if (!itr.responded) await itr.respond(choices ?? []);
            } else if (itr.isChatInputCommand()) {
                const command = this.#findCommand(itr);
                const handler = command && this.#resolveChatHandler(command, itr);
                if (handler) {
                    scope = command ? [command, handler] : [handler];
                    await this.#execute(handler, itr, {}, command ? [command] : []);
                }
            } else if (itr.isContextMenuCommand()) {
                const handler = this.#findCommand(itr);
                if (handler) {
                    scope = [handler];
                    await this.#execute(handler, itr);
                }
            } else {
                let type: InteractionType;
                if (itr.isButton()) type = InteractionType.BUTTON;
                else if (itr.isAnySelectMenu()) type = InteractionType.SELECT_MENU;
                else if (itr.isModalSubmit()) type = InteractionType.MODAL_SUBMIT;
                else return;
                const match = this.#matchComponent(type, itr.customId);
                if (match) {
                    scope = [match.handler];
                    await this.#execute(match.handler, itr, match.parameters);
                }
            }
        } catch (error) {
            await this.#reportError(error, itr, scope);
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
        this.#module.logger.error(describeError(error));
    }

    async #reportError(error: unknown, interaction?: Interaction, handlers: Handler[] = [], owner?: PluginEntry): Promise<void> {
        this.#logError(error);
        await this.#plugins.error(error, interaction, handlers, owner);
    }

    /** Binds `@EventHandler` methods of an instance; `owner` receives their errors and must be enabled for them to run. */
    #registerEvents(instance: any, constructor: Handler, owner?: PluginEntry): void {
        const events = (getMetadata(INTERNAL_EVENTS_KEY, constructor) ?? []) as DiscordModuleEvents[];
        const uses = this.#usedClasses(constructor);
        for (const event of events) {
            if (typeof instance[event.methodName] !== "function") throw new TypeError(constructor.name + ": invalid event method " + String(event.methodName));
            const listener = (...args: any[]) => {
                if (this.#stopped || (owner && owner.state !== "enabled") || this.#plugins.blocked([], uses)) return;
                try { this.#track(Promise.resolve(instance[event.methodName](...args)).catch(error => this.#reportError(error, undefined, [], owner))); }
                catch (error) { this.#track(this.#reportError(error, undefined, [], owner)); }
            };
            this.#client.on(event.eventName, listener);
            this.#eventBindings.push({ event: event.eventName, listener });
        }
    }

    #init(): void {
        const options = getMetadata(DICSORD_MODULE_OPTIONS_KEY, this.#moduleFunction) as ModuleOptions | undefined;
        if (!options) throw new TypeError(this.#moduleFunction.name + ": missing @DiscordModule decorator.");
        if (options.test?.enable && !options.test.guild) throw new TypeError("Test mode requires a guild ID.");
        this.#moduleOptions = options;
        this.#plugins = new PluginRuntime({
            logger: this.#appOptions.logger!,
            timeout: this.#appOptions.pluginTimeout ?? 0,
            context: () => this.#pluginContext(),
            initialize: () => this.initialize()
        });
        this.#commands = [];
        const components: Handler[] = [];
        const eventModules: { module: Handler, owner?: PluginSlot }[] = [];
        const listeners: { listener: Handler, owner?: PluginSlot }[] = [];
        const supportSources: { source: SupportSource, owner?: PluginSlot }[] = [];
        // What a plugin owns is recorded on its slot, so its hooks can be scoped to those handlers.
        const gather = (source: { imports?: Handler[], commands?: Handler[], components?: Handler[], listeners?: Handler[], supports?: SupportSource[] }, owner?: PluginSlot): void => {
            for (const command of source.commands ?? []) { this.#commands.push(command); owner?.owned.add(command); }
            for (const component of source.components ?? []) { components.push(component); owner?.owned.add(component); }
            for (const listener of source.listeners ?? []) listeners.push({ listener, owner });
            for (const support of source.supports ?? []) supportSources.push({ source: support, owner });
            for (const module of source.imports ?? []) {
                switch (getMetadata(MODULE_TYPE_KEY, module)) {
                    case ModuleType.COMMAND: gather({ commands: getMetadata(COMMAND_MODULE_COMMANDS_KEY, module) }, owner); break;
                    case ModuleType.MESSAGE_COMPONENT: gather({ components: getMetadata(MESSAGE_COMPONENT_MODULE_COMPONENTS_KEY, module) }, owner); break;
                    case ModuleType.EVENT:
                        eventModules.push({ module, owner });
                        gather({ listeners: getMetadata(EVENT_MODULE_LISTENERS_KEY, module) }, owner);
                        break;
                    default: throw new TypeError(module.name + ": invalid imported module.");
                }
            }
        };
        gather(options);
        const slots: PluginSlot[] = [];
        const declared = new Set<Handler>();
        for (const source of this.#appOptions.plugins ?? []) {
            const constructor: Function = typeof source === "function" ? source : source.constructor;
            const config = getMetadata(PLUGIN_MODULE_OPTIONS_KEY, constructor) as PluginModuleOptions | undefined;
            // Without @PluginModule a plugin owns nothing, so it observes the whole application.
            const slot: PluginSlot = { source, constructor, global: !config || config.scope === "global", owned: new Set() };
            if (config) {
                if (declared.has(constructor as Handler)) throw new TypeError("Duplicate plugin: " + constructor.name);
                declared.add(constructor as Handler);
                gather(config, slot);
            }
            slots.push(slot);
        }
        for (const command of this.#commands) this.#registerCommand(command);
        for (const component of components) this.#registerComponent(component);
        this.getCommandManifest();
        const { token: _token, imports: _imports, commands: _commands, components: _components, listeners: _listeners, supports: _supports, test: _test, disableCache, ...clientOptions } = options;
        if (disableCache) {
            if (clientOptions.makeCache) throw new TypeError("Use either disableCache or makeCache, not both.");
            clientOptions.makeCache = createUncachedFactory();
        }
        this.#client = new Client(clientOptions);
        this.#module = new this.#moduleFunction(this.#client, this.#appOptions.logger!);
        const logger = this.#appOptions.logger!;
        // Supports are created first, so each plugin knows which ones it provides.
        const supports = supportSources.map(({ source, owner }) => {
            if (typeof source !== "function" && (typeof source !== "object" || source === null)) throw new TypeError("Supports must be classes or objects.");
            const instance = (typeof source === "function" ? new (source as Handler)(this.#client, logger) : source) as object;
            if (instance instanceof Plugin) throw new TypeError(instance.constructor.name + ": register plugins through the plugins option, not supports.");
            return { instance, owner };
        });
        supports.forEach(({ instance }, index) => {
            if (instance.constructor !== Object && supports.slice(0, index).some(other => other.instance.constructor === instance.constructor)) throw new TypeError("Duplicate support: " + instance.constructor.name);
        });
        this.#supports = supports.map(({ instance }) => instance);
        const registeredSupports = [...this.#supports];
        // Registration returns one entry per slot, in the order given. A plugin that @Use-s another depends on it.
        const pluginEntries = this.#plugins.register(slots.map(slot => ({
            plugin: typeof slot.source === "function" ? new slot.source(this.#client, logger) : slot.source,
            global: slot.global,
            owned: slot.owned,
            supports: supports.filter(({ owner }) => owner === slot).map(({ instance }) => instance),
            uses: this.#usedClasses(slot.constructor)
        })));
        const entries = new Map<PluginSlot, PluginEntry>(slots.map((slot, index) => [slot, pluginEntries[index]]));
        // Every plugin is registered, so @Use can be checked and injected before any hook or event handler runs.
        for (const handler of this.#validatedHandlers) this.#validateUses(handler, true);
        const constructed = [this.#moduleFunction, ...slots.map(slot => slot.constructor), ...registeredSupports.map(support => support.constructor), ...eventModules.map(({ module }) => module), ...listeners.map(({ listener }) => listener)];
        for (const constructor of constructed) this.#validateUses(constructor, false);
        this.#injectUses(this.#module, this.#moduleFunction);
        for (const entry of pluginEntries) this.#injectUses(entry.plugin, entry.plugin.constructor);
        for (const support of registeredSupports) this.#injectUses(support, support.constructor);
        const create = (constructor: Handler) => {
            const instance = new constructor(this.#client, logger);
            this.#injectUses(instance, constructor);
            return instance;
        };
        this.#registerEvents(this.#module, this.#moduleFunction);
        for (const entry of pluginEntries) this.#registerEvents(entry.plugin, entry.plugin.constructor as Handler, entry);
        for (const { module, owner } of eventModules) this.#registerEvents(create(module), module, owner && entries.get(owner));
        for (const { listener, owner } of listeners) this.#registerEvents(create(listener), listener, owner && entries.get(owner));
        this.#client.on("interactionCreate", this.#interactionListener);
    }

    #registerCommand(command: Handler): void {
        const type = getMetadata(INTERACTION_TYPE_KEY, command);
        if (type !== InteractionType.CHAT_INPUT_COMMAND && type !== InteractionType.CONTEXT_MENU_COMMAND) throw new TypeError(command.name + ": missing command decorator.");
        const name = getMetadata(COMMAND_NAME_KEY, command);
        const guild = getMetadata(COMMAND_PRIVATE_KEY, command) ? getMetadata(COMMAND_PRIVATE_GUILD_KEY, command) : "global";
        if (!guild) throw new TypeError(command.name + ": private command requires a guild ID.");
        const contextType = type === InteractionType.CONTEXT_MENU_COMMAND ? getMetadata(CONTEXT_MENU_TYPE_KEY, command) : 0;
        const key = this.#commandKey(type, name, guild, contextType);
        if (this.#commandRegistry.has(key)) throw new TypeError("Duplicate command: " + name + " in " + guild);
        const children = [
            ...(getMetadata(COMMAND_SUBCOMMANDS_KEY, command) ?? []),
            ...Object.values(getMetadata(COMMAND_SUBCOMMAND_GROUPS_KEY, command) ?? {}).flat()
        ] as Handler[];
        if (children.length === 0) this.#validateHandler(command);
        else for (const child of children) this.#validateHandler(child);
        if (type === InteractionType.CHAT_INPUT_COMMAND) this.#mapSlashCommand(name, getMetadata(COMMAND_DESCRIPTION_KEY, command), getMetadata(COMMAND_OPTIONS_KEY, command));
        else this.#mapContextMenuCommand(name, contextType);
        this.#commandRegistry.set(key, command);
    }

    #registerComponent(component: Handler): void {
        const type = getMetadata(INTERACTION_TYPE_KEY, component);
        const keys = new Map([
            [InteractionType.BUTTON, BUTTON_OPTIONS_KEY],
            [InteractionType.SELECT_MENU, SELECT_MENU_OPTIONS_KEY],
            [InteractionType.MODAL_SUBMIT, MODAL_OPTIONS_KEY]
        ]);
        const metadataKey = keys.get(type);
        const options = metadataKey && getMetadata(metadataKey, component);
        if (!options) throw new TypeError(component.name + ": missing component decorator.");
        // Link and premium buttons are rendered by Discord and have no interaction handler.
        if (type === InteractionType.BUTTON && options.customId === undefined) return;
        if (typeof options.customId !== "string" || options.customId.length === 0 || options.customId.length > 100) throw new TypeError(component.name + ": custom ID must contain 1-100 characters.");
        this.#validateHandler(component);
        const pattern = getMetadata(CUSTOM_ID_PATTERN_KEY, component);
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
        this.#validatedHandlers.push(handler);
        const method = getMetadata(INTERACTION_RUN_METHOD_KEY, handler);
        if (method === undefined || typeof handler.prototype[method] !== "function") throw new TypeError(handler.name + ": missing or invalid @Run method.");
        const definitions = getMetadata(COMMAND_OPTIONS_KEY, handler) ?? [];
        const autocomplete = (getMetadata(AUTOCOMPLETE_METHODS_KEY, handler) ?? {}) as Record<string, string | symbol>;
        for (const definition of definitions) {
            if (definition.autocomplete && autocomplete[definition.name] === undefined) throw new TypeError(handler.name + ": missing @Autocomplete for " + definition.name);
        }
        for (const [name, autocompleteMethod] of Object.entries(autocomplete)) {
            if (!definitions.some((definition: any) => definition.name === name && definition.autocomplete) || typeof handler.prototype[autocompleteMethod] !== "function") throw new TypeError(handler.name + ": invalid autocomplete handler " + name);
        }
        this.#validateInjections(handler);
    }

    #validateInjections(handler: Handler): void {
        const properties = (getMetadata(INJECTION_PROPERTIES_KEY, handler) ?? []) as PropertyInjection[];
        const type = getMetadata(INTERACTION_TYPE_KEY, handler);
        const pattern = getMetadata(CUSTOM_ID_PATTERN_KEY, handler);
        const names = pattern === undefined ? [] : compileCustomId(pattern).names;
        for (const property of properties) {
            if (property.kind === "context" && type !== InteractionType.CHAT_INPUT_COMMAND) throw new TypeError(handler.name + ": @Context requires a slash command.");
            if (property.kind === "option" && type !== InteractionType.CHAT_INPUT_COMMAND) throw new TypeError(handler.name + ": option properties require a slash command.");
            if (property.kind === "custom_id" && !names.includes(property.name)) throw new TypeError(handler.name + ": unknown custom ID parameter " + property.name);
        }
        const components = (getMetadata(MODAL_COMPONENTS_KEY, handler) ?? []) as ModalComponentData[];
        const fieldIds = new Set<string>();
        for (const component of components) {
            if (component.outerType !== "label") continue;
            const id = component.component.data.component?.data.custom_id;
            if (id && fieldIds.has(id)) throw new TypeError(handler.name + ": duplicate modal field " + id);
            if (id) fieldIds.add(id);
        }
        for (const field of properties) {
            if (field.kind !== "modal_field") continue;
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
