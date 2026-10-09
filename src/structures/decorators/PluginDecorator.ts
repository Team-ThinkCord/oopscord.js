import { classDecorator, getMetadata, StandardClassDecorator } from "./Metadata";
import { MODULE_TYPE_KEY, PLUGIN_MODULE_OPTIONS_KEY } from "./Constants";
import type { Plugin } from "../Plugin";
import { Listener } from "../components/Listener";
import type { SupportSource } from "./UseDecorator";

/**
 * Configuration for the `PluginModule` decorator.
 *
 * - `imports`: command, message component, and event modules that belong to the plugin.
 * - `commands`, `components`, `listeners`: handlers registered directly, like the options of `DiscordModule`.
 * - `supports`: classes or instances the plugin provides to `@Use`. They are available only while the plugin is enabled,
 *   and a plugin that uses one depends on this plugin.
 * - `scope`: `"module"` (default) runs `prefix`, `postfix`, and `onError` only for what the plugin owns;
 *   `"global"` runs them for every interaction and error in the application.
 */
export interface PluginModuleOptions {
    imports?: (new (...args: any[]) => any)[];
    commands?: (new (...args: any[]) => any)[];
    components?: (new (...args: any[]) => any)[];
    listeners?: typeof Listener[];
    supports?: SupportSource[];
    scope?: "module" | "global";
}

/**
 * Class decorator that lets a {@link Plugin} own commands, components, and listeners, so it works like a module.
 *
 * The plugin is still registered as a plugin, through `DiscordApp.create(AppModule, { plugins: [...] })`, either as
 * an instance or as a class. A class is constructed once with `(client, logger)`. Everything the plugin owns is
 * registered with the application, and `@EventHandler` methods on the plugin class itself are registered too.
 *
 * @example
 * ```ts
 * ＠PluginModule({ commands: [Ban], components: [ConfirmBan] })
 * class Moderation extends Plugin {
 *     onEnable({ logger }: PluginContext) { logger.info("Moderation enabled."); }
 *     prefix({ interaction }: PluginInteractionContext) { return interaction.inGuild(); }
 * }
 *
 * DiscordApp.create(AppModule, { plugins: [Moderation] });
 * ```
 */
export function PluginModule(options: PluginModuleOptions = {}): StandardClassDecorator {
    const scope = options.scope ?? "module";
    if (scope !== "module" && scope !== "global") throw new TypeError("Plugin scope must be \"module\" or \"global\".");
    return classDecorator(metadata => {
        for (const module of options.imports ?? []) {
            if (typeof getMetadata(MODULE_TYPE_KEY, module) !== "number") throw new TypeError(`${module.name} is not a module.`);
        }
        metadata[PLUGIN_MODULE_OPTIONS_KEY] = { ...options, scope };
    });
}
