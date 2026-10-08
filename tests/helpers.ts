import { Client } from "discord.js";
import { vi } from "vitest";
import { BaseDiscordModule, CommandModule, DiscordApp, DiscordModule, MessageComponentModule } from "../src";

export function createApp(commands: any[] = [], components: any[] = [], imports: any[] = [], options: any = {}, appOptions: any = {}) {
    class Commands {}
    CommandModule({ commands })(Commands);
    class Components {}
    MessageComponentModule({ components })(Components);
    let client!: Client;
    class Main extends BaseDiscordModule {
        constructor(c: Client, logger: any) { super(c, logger); client = c; }
    }
    DiscordModule({ token: "test-token", intents: [], imports: [Commands, Components, ...imports], ...options })(Main);
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const app = DiscordApp.create(Main, { logger, ...appOptions });
    return { app, client, logger };
}

export function interaction(kind: string, values: Record<string, unknown> = {}) {
    return {
        isChatInputCommand: () => kind === "chat",
        isContextMenuCommand: () => kind === "context",
        isButton: () => kind === "button",
        isAnySelectMenu: () => kind === "select",
        isModalSubmit: () => kind === "modal",
        isAutocomplete: () => kind === "autocomplete",
        isRepliable: () => kind !== "autocomplete",
        user: { id: "user" },
        ...values
    } as any;
}
