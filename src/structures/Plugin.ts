import type { Client, Interaction } from "discord.js";
import type { DiscordApp, Logger } from "./DiscordApp";

export interface PluginContext {
    app: DiscordApp;
    client: Client;
    logger: Logger;
}

export interface PluginInteractionContext extends PluginContext {
    interaction: Interaction;
    handler: Function;
    parameters: Readonly<Record<string, string>>;
    result?: unknown;
}

/** Extend this class to observe initialization, execution, failures, and shutdown. */
export class Plugin {
    onInit?(context: PluginContext): void | Promise<void>;
    onBeforeInteraction?(context: PluginInteractionContext): boolean | void | Promise<boolean | void>;
    onAfterInteraction?(context: PluginInteractionContext): void | Promise<void>;
    onError?(error: unknown, context: PluginContext & { interaction?: Interaction }): void | Promise<void>;
    onStop?(context: PluginContext): void | Promise<void>;
}
