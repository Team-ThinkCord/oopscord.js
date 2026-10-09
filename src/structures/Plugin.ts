import type { Client, Interaction } from "discord.js";
import type { DiscordApp, Logger } from "./DiscordApp";
import type { PluginManager } from "./PluginManager";

export interface PluginContext {
    app: DiscordApp;
    client: Client;
    logger: Logger;
    /** Looks up, enables, and disables the plugins of this application. */
    plugins: PluginManager;
}

export interface PluginInteractionContext extends PluginContext {
    interaction: Interaction;
    handler: Function;
    parameters: Readonly<Record<string, string>>;
    result?: unknown;
}

/** A plugin class, concrete or abstract, used to look plugins up and to declare dependencies. */
export type PluginClass<T extends Plugin = Plugin> = abstract new (...args: any[]) => T;

/** The lifecycle hooks the application calls, as named in {@link PluginError}. */
export type PluginHook = "onEnable" | "onDisable" | "prefix" | "postfix" | "onError";

/**
 * Wraps a failure inside a plugin hook with the plugin's name. `cause` holds the original error.
 * Hooks that throw or time out reach `onError` handlers and logs as a `PluginError`.
 */
export class PluginError extends Error {
    constructor(readonly plugin: string, readonly hook: PluginHook, message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = "PluginError";
    }
}

/**
 * Extend this class to observe enabling, execution, failures, and disabling.
 *
 * Register plugins through `DiscordApp.create(AppModule, { plugins })`, as instances or classes. A plain plugin
 * observes the whole application. Decorate the subclass with `@PluginModule` to let it own commands, components,
 * and listeners like a module; its `prefix`, `postfix`, and `onError` hooks then cover only what it owns.
 * Hooks are awaited; failures inside `onError` are logged and isolated.
 *
 * Applications expose a {@link PluginManager} as `app.plugins` (and `context.plugins`) to look plugins up and to
 * disable or enable them at runtime.
 */
export class Plugin {
    /** Unique name for logs, errors, dependencies, and the plugin manager. Defaults to the class name. */
    declare readonly name?: string;
    declare readonly version?: string;
    /** Plugins that must be enabled first, by class or name. They are enabled before, and disabled after, this one. */
    declare readonly depends?: readonly (string | PluginClass)[];
    /**
     * Plugins to enable first, by class or name, when they are registered. Unlike `depends`, a missing one is not an
     * error, and disabling or failing one does not disable this plugin. Use `plugins.get(...)` to see which exist.
     */
    declare readonly softDepends?: readonly (string | PluginClass)[];
    /** Milliseconds each hook may take before it fails with a {@link PluginError}. Overrides `pluginTimeout`; 0 disables it. */
    declare readonly timeout?: number;
    /** When `onEnable` fails, disable only this plugin and its dependents instead of failing the application. */
    declare readonly isolate?: boolean;

    /** Runs once when the plugin is enabled: dependencies first, in registration order, before login. */
    onEnable?(context: PluginContext): void | Promise<void>;
    /** Runs when the plugin is disabled: dependents first, after `app.stop()` drains handlers or at runtime. */
    onDisable?(context: PluginContext): void | Promise<void>;
    /** Runs before an interaction handler; returning `false` rejects the interaction. */
    prefix?(context: PluginInteractionContext): boolean | void | Promise<boolean | void>;
    /** Runs after an interaction handler succeeds, with its return value in `context.result`. */
    postfix?(context: PluginInteractionContext): void | Promise<void>;
    /** Runs when an interaction handler or event handler fails. */
    onError?(error: unknown, context: PluginContext & { interaction?: Interaction }): void | Promise<void>;
}
