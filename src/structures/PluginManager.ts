import type { Interaction } from "discord.js";
import type { Logger } from "./DiscordApp";
import { Plugin as PluginBase, PluginError } from "./Plugin";
import type { Plugin, PluginClass, PluginContext, PluginHook, PluginInteractionContext } from "./Plugin";
import type { UseTarget } from "./decorators/UseDecorator";

type Handler = new (...args: any[]) => any;

/**
 * Where a plugin is in its lifecycle. Interactions for handlers a plugin owns are rejected unless it is `enabled`.
 * `failed` means `onEnable` threw or timed out; `disabled` also covers plugins skipped because a dependency was not enabled.
 */
export type PluginState = "pending" | "enabling" | "enabled" | "disabling" | "disabled" | "failed";

/** A plugin instance, its class, or its name. */
export type PluginReference = Plugin | string | PluginClass;

export interface PluginInfo {
    name: string;
    version?: string;
    state: PluginState;
    plugin: Plugin;
    /** Names of the plugins this one depends on. */
    depends: string[];
    /** Names of the registered plugins it soft-depends on, which it follows in the enable order. */
    softDepends: string[];
}

/** @internal */
export interface PluginRegistration {
    plugin: Plugin;
    global: boolean;
    owned: Set<Handler>;
    /** Supports the plugin provides. They are available to `@Use` only while it is enabled. */
    supports: object[];
    /** Classes the plugin declares with `@Use`. Plugins, and the plugins providing supports, are also dependencies. */
    uses?: UseTarget[];
}

/** @internal */
export interface PluginEntry extends PluginRegistration {
    name: string;
    state: PluginState;
    depends: PluginEntry[];
    /** Registered soft dependencies. They only order the plugins: they are not required and do not cascade. */
    softDepends: PluginEntry[];
    /** The enable or disable in progress, so overlapping calls wait for it. */
    transition?: Promise<void>;
}

/** @internal */
export interface PluginHost {
    logger: Logger;
    /** Default hook timeout in milliseconds; 0 disables it. */
    timeout: number;
    context(): PluginContext;
    initialize(): Promise<void>;
}

/** Formats an error for logging, including the original error of a {@link PluginError}. @internal */
export function describeError(error: unknown): string {
    if (!(error instanceof Error)) return String(error);
    const text = error.stack ?? error.message;
    return error instanceof PluginError && error.cause !== undefined ? text + "\nCaused by: " + describeError(error.cause) : text;
}

const ignore = () => {};

/**
 * Looks up the plugins of an application and enables or disables them at runtime, as `app.plugins`.
 *
 * Disabling runs `onDisable` and takes the plugin out of service without a restart: its hooks stop running,
 * interactions for handlers it owns are rejected, its event handlers stop firing, and `getCommandManifest()` leaves
 * its commands out (call `deployCommands()` afterwards to remove them from Discord). Handlers already running are not
 * interrupted. Plugins that depend on it are disabled first. Enabling requires its dependencies to be enabled.
 */
export class PluginManager {
    /** In dependency order: every plugin comes after the plugins it depends on. */
    protected entries: PluginEntry[] = [];

    constructor(protected readonly host: PluginHost) {}

    /** Returns the registered plugin, whatever its state, or undefined. Check {@link PluginManager.isEnabled} before using it. */
    get<T extends Plugin>(plugin: PluginClass<T>): T | undefined;
    get(plugin: string | Plugin): Plugin | undefined;
    get(plugin: PluginReference): Plugin | undefined {
        return this.find(plugin)?.plugin;
    }

    /** Lists every plugin in dependency order. */
    list(): PluginInfo[] {
        return this.entries.map(entry => ({
            name: entry.name,
            version: entry.plugin.version,
            state: entry.state,
            plugin: entry.plugin,
            depends: entry.depends.map(dependency => dependency.name),
            softDepends: entry.softDepends.map(dependency => dependency.name)
        }));
    }

    isEnabled(plugin: PluginReference): boolean {
        return this.find(plugin)?.state === "enabled";
    }

    /**
     * Enables a plugin that is disabled or failed, running `onEnable`. The application initializes first if it has
     * not. Rejects if a dependency is not enabled or `onEnable` fails; do not call it from inside an `onEnable`.
     */
    async enable(plugin: PluginReference): Promise<void> {
        const entry = this.require(plugin);
        await this.host.initialize();
        // Join an enable in progress instead of running onEnable twice; let a disable finish first.
        while (entry.transition) {
            if (entry.state === "enabling") return entry.transition;
            await this.settle(entry);
        }
        if (entry.state === "enabled") return;
        const missing = entry.depends.find(dependency => dependency.state !== "enabled");
        if (missing) throw new Error(`Plugin "${entry.name}" requires "${missing.name}" to be enabled first.`);
        await this.enableEntry(entry);
    }

    /**
     * Disables a plugin and, first, every enabled plugin that depends on it. Resolves with the names disabled, in order.
     * Every plugin ends up disabled even when an `onDisable` fails; the failures reject together as an `AggregateError`.
     */
    async disable(plugin: PluginReference): Promise<string[]> {
        const target = this.require(plugin);
        await this.host.initialize();
        const affected = new Set<PluginEntry>([target]);
        for (const entry of this.entries) if (entry.depends.some(dependency => affected.has(dependency))) affected.add(entry);
        const { disabled, errors } = await this.disableEntries(this.entries.filter(entry => affected.has(entry)).reverse());
        if (errors.length) throw new AggregateError(errors, `Disabling plugin "${target.name}" failed.`);
        return disabled;
    }

    protected find(plugin: PluginReference): PluginEntry | undefined {
        if (typeof plugin === "string") return this.entries.find(entry => entry.name === plugin);
        if (typeof plugin === "function") return this.entries.find(entry => entry.plugin instanceof plugin);
        return this.entries.find(entry => entry.plugin === plugin);
    }

    protected require(plugin: PluginReference): PluginEntry {
        const entry = this.find(plugin);
        if (!entry) throw new Error(`Unknown plugin ${typeof plugin === "string" ? `"${plugin}"` : typeof plugin === "function" ? plugin.name : "instance"}.`);
        return entry;
    }

    /** Waits for any enable or disable in progress. */
    protected async settle(entry: PluginEntry): Promise<void> {
        while (entry.transition) await entry.transition.catch(ignore);
    }

    /** Runs a hook, failing with a {@link PluginError} when it throws or exceeds the timeout. */
    protected async call<T>(entry: PluginEntry, hook: PluginHook, run: () => T | Promise<T>): Promise<T> {
        const limit = entry.plugin.timeout ?? this.host.timeout;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let timeout: PluginError | undefined;
        try {
            let pending: Promise<T>;
            try { pending = Promise.resolve(run()); }
            catch (error) { pending = Promise.reject(error); }
            if (!(limit > 0)) return await pending;
            const expiry = new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    timeout = new PluginError(entry.name, hook, `Plugin "${entry.name}" timed out in ${hook} after ${limit}ms.`);
                    reject(timeout);
                }, limit);
            });
            // A hook that fails after its timeout must not become an unhandled rejection.
            pending.catch(ignore);
            return await Promise.race([pending, expiry]);
        } catch (error) {
            if (error === timeout) throw error;
            const reason = error instanceof Error ? error.message : String(error);
            throw new PluginError(entry.name, hook, `Plugin "${entry.name}" failed in ${hook}: ${reason}`, { cause: error });
        } finally {
            clearTimeout(timer);
        }
    }

    protected enableEntry(entry: PluginEntry): Promise<void> {
        const transition = (async () => {
            entry.state = "enabling";
            try {
                await this.call(entry, "onEnable", () => entry.plugin.onEnable?.(this.host.context()));
                entry.state = "enabled";
            } catch (error) {
                entry.state = "failed";
                // onDisable always follows an attempted onEnable, so partly acquired resources can be released.
                try { await this.call(entry, "onDisable", () => entry.plugin.onDisable?.(this.host.context())); }
                catch (cleanupError) { this.logError(cleanupError); }
                throw error;
            }
        })().finally(() => { entry.transition = undefined; });
        entry.transition = transition;
        return transition;
    }

    protected disableEntry(entry: PluginEntry): Promise<void> {
        const transition = (async () => {
            entry.state = "disabling";
            try { await this.call(entry, "onDisable", () => entry.plugin.onDisable?.(this.host.context())); }
            finally { entry.state = "disabled"; }
        })().finally(() => { entry.transition = undefined; });
        entry.transition = transition;
        return transition;
    }

    /** Disables the enabled plugins among `entries`, in the order given, collecting failures instead of stopping. */
    protected async disableEntries(entries: PluginEntry[]): Promise<{ disabled: string[], errors: unknown[] }> {
        const disabled: string[] = [];
        const errors: unknown[] = [];
        for (const entry of entries) {
            // Check again after waiting: another call may have started a transition before this one resumed.
            while (entry.transition) await this.settle(entry);
            if (entry.state !== "enabled") continue;
            try { await this.disableEntry(entry); }
            catch (error) { errors.push(error); }
            disabled.push(entry.name);
        }
        return { disabled, errors };
    }

    protected logError(error: unknown): void {
        this.host.logger.error(describeError(error));
    }
}

/** The part of the manager that only the application uses. @internal */
export class PluginRuntime extends PluginManager {
    /**
     * Names the plugins, resolves their dependencies, and fixes the enable order.
     * Returns one entry per registration, in the order given.
     */
    register(registrations: PluginRegistration[]): PluginEntry[] {
        if (this.entries.length > 0) throw new Error("Plugins are already registered.");
        const entries = registrations.map<PluginEntry>(registration => ({ ...registration, name: "", state: "pending", depends: [], softDepends: [] }));
        const used = new Set<string>();
        for (const entry of entries) {
            const name = entry.plugin.name;
            if (name === undefined) continue;
            if (typeof name !== "string" || name.length === 0) throw new TypeError("Plugin name must be a non-empty string.");
            if (used.has(name)) throw new TypeError("Duplicate plugin name: " + name);
            used.add(name);
            entry.name = name;
        }
        entries.forEach((entry, index) => {
            if (entry.name) return;
            // Unnamed plugins take their class name, with a suffix when it is already taken.
            const constructor = (entry.plugin as { constructor?: Function }).constructor;
            const base = constructor && constructor !== Object && constructor.name ? constructor.name : "plugin-" + (index + 1);
            let name = base;
            for (let n = 2; used.has(name); n++) name = base + "#" + n;
            used.add(name);
            entry.name = name;
        });
        const lookup = (entry: PluginEntry, reference: string | UseTarget): PluginEntry | undefined => {
            if (typeof reference === "string") return entries.find(candidate => candidate.name === reference);
            // Prefer another plugin of that class; matching only itself is a self dependency.
            const matches = entries.filter(candidate => candidate.plugin instanceof reference);
            return matches.find(candidate => candidate !== entry) ?? matches[0]
                ?? entries.find(candidate => candidate !== entry && candidate.supports.some(support => support instanceof reference));
        };
        for (const entry of entries) {
            // `depends` must resolve. A `@Use` is a dependency only when it names a plugin (registered, or a Plugin
            // subclass that is missing) or a support another plugin provides. Anything else is shared by the application.
            const references = [
                ...(entry.plugin.depends ?? []).map(reference => ({ reference, required: true })),
                ...(entry.uses ?? []).map(reference => ({ reference, required: reference.prototype instanceof PluginBase }))
            ];
            for (const { reference, required } of references) {
                const dependency = lookup(entry, reference);
                if (!dependency && !required) continue;
                if (dependency === entry) throw new TypeError(`Plugin "${entry.name}" cannot depend on itself.`);
                if (!dependency) throw new TypeError(`Plugin "${entry.name}" depends on missing plugin "${typeof reference === "string" ? reference : reference.name}".`);
                if (!entry.depends.includes(dependency)) entry.depends.push(dependency);
            }
        }
        // Soft dependencies only order the plugins: a missing one is ignored, a hard dependency takes precedence,
        // and an edge that would close a cycle is dropped because nothing requires it.
        const reaches = (from: PluginEntry, target: PluginEntry, seen = new Set<PluginEntry>()): boolean => {
            if (from === target) return true;
            if (seen.has(from)) return false;
            seen.add(from);
            return [...from.depends, ...from.softDepends].some(next => reaches(next, target, seen));
        };
        for (const entry of entries) {
            for (const reference of entry.plugin.softDepends ?? []) {
                const dependency = lookup(entry, reference);
                if (!dependency) continue;
                if (dependency === entry) throw new TypeError(`Plugin "${entry.name}" cannot depend on itself.`);
                if (entry.depends.includes(dependency) || entry.softDepends.includes(dependency)) continue;
                if (reaches(dependency, entry)) {
                    this.host.logger.warn(`Plugin "${entry.name}" soft-depends on "${dependency.name}", which already follows it, so the order is not applied.`);
                    continue;
                }
                entry.softDepends.push(dependency);
            }
        }
        // Depth-first in registration order: dependencies and soft dependencies first, otherwise the order given.
        const sorted: PluginEntry[] = [];
        const visiting: PluginEntry[] = [];
        const visit = (entry: PluginEntry): void => {
            if (sorted.includes(entry)) return;
            const cycleStart = visiting.indexOf(entry);
            if (cycleStart >= 0) throw new TypeError("Circular plugin dependency: " + [...visiting.slice(cycleStart), entry].map(member => member.name).join(" -> "));
            visiting.push(entry);
            [...entry.depends, ...entry.softDepends].forEach(visit);
            visiting.pop();
            sorted.push(entry);
        };
        entries.forEach(visit);
        this.entries = sorted;
        return entries;
    }

    /** Enables every pending plugin in dependency order. A failure rejects unless that plugin is `isolate`d. */
    async enableAll(): Promise<void> {
        for (const entry of this.entries) {
            if (entry.state !== "pending") continue;
            const missing = entry.depends.find(dependency => dependency.state !== "enabled");
            if (missing) {
                entry.state = "disabled";
                this.host.logger.warn(`Plugin "${entry.name}" was not enabled because "${missing.name}" is ${missing.state}.`);
                continue;
            }
            try { await this.enableEntry(entry); }
            catch (error) {
                if (!entry.plugin.isolate) throw error;
                this.logError(error);
            }
        }
    }

    /** Disables every enabled plugin, dependents first. Failures are logged and returned. */
    async disableAll(): Promise<unknown[]> {
        const { errors } = await this.disableEntries([...this.entries].reverse());
        for (const error of errors) this.logError(error);
        return errors;
    }

    /** Enabled plugins that observe these handlers: global plugins, their owners, and an explicit owner. */
    observers(handlers: Handler[], owner?: PluginEntry): PluginEntry[] {
        return this.entries.filter(entry => entry.state === "enabled" && (entry.global || entry === owner || handlers.some(handler => entry.owned.has(handler))));
    }

    /** Whether a plugin that owns any of these handlers, that `uses` names, or that provides a support `uses` names, is not enabled. */
    blocked(handlers: Handler[], uses: UseTarget[] = []): boolean {
        return this.entries.some(entry => entry.state !== "enabled" && (
            handlers.some(handler => entry.owned.has(handler))
            || uses.some(use => this.find(use) === entry || entry.supports.some(support => support instanceof use))
        ));
    }

    /** Whether the plugin owning this handler has been taken out of service, so it should leave the deployed manifest. */
    withdrawn(handler: Handler): boolean {
        return this.entries.some(entry => entry.owned.has(handler) && (entry.state === "disabling" || entry.state === "disabled" || entry.state === "failed"));
    }

    /** Runs `prefix` hooks in order. Resolves false when one rejects the interaction. */
    async prefix(entries: PluginEntry[], context: PluginInteractionContext): Promise<boolean> {
        for (const entry of entries) {
            if (entry.state !== "enabled") continue;
            if (await this.call(entry, "prefix", () => entry.plugin.prefix?.(context)) === false) return false;
        }
        return true;
    }

    /** Runs `postfix` hooks in order, skipping plugins disabled while the handler ran. */
    async postfix(entries: PluginEntry[], context: PluginInteractionContext): Promise<void> {
        for (const entry of entries) {
            if (entry.state === "enabled") await this.call(entry, "postfix", () => entry.plugin.postfix?.(context));
        }
    }

    /** Reports a failure to the plugins that observe `handlers` (or `owner`); failures inside `onError` are logged. */
    async error(error: unknown, interaction: Interaction | undefined, handlers: Handler[], owner?: PluginEntry): Promise<void> {
        for (const entry of this.observers(handlers, owner)) {
            try { await this.call(entry, "onError", () => entry.plugin.onError?.(error, { ...this.host.context(), interaction })); }
            catch (pluginError) { this.logError(pluginError); }
        }
    }
}
