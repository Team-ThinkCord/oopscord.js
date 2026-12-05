import { ButtonStyle, Client, CommandInteractionOptionResolver } from "discord.js";
import type { RESTPostAPIApplicationCommandsJSONBody } from "discord-api-types/v10";
import { vi } from "vitest";
import { BaseDiscordModule, Button, Command, CommandModule, DiscordApp, DiscordModule, MessageComponentModule, Run } from "../src";
import { classDecorator } from "../src/structures/decorators/Metadata";

// Reads a manifest entry's options; only chat input commands declare them.
export function commandOptions(command: RESTPostAPIApplicationCommandsJSONBody | undefined) {
    return command && "options" in command ? command.options : undefined;
}

// Applies routed-method decorators programmatically using a standard context.
export function decorateMethod(constructor: any, name: string | symbol, decorator: (value: any, context: ClassMethodDecoratorContext<any, any>) => void): void {
    classDecorator(metadata => {
        decorator(constructor.prototype[name], {
            kind: "method", name, static: false, private: false, metadata,
            access: { has: target => name in target, get: target => target[name] },
            addInitializer: () => { throw new Error("Unexpected method initializer in test helper."); }
        });
    })(constructor);
}

// Discord.js constructs this internally; tests use the real resolver without a gateway.
export function resolveOptions(client: Client, options: any[]) {
    const Resolver = CommandInteractionOptionResolver as unknown as new (client: Client, options: any[]) => CommandInteractionOptionResolver;
    return new Resolver(client, options);
}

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

// Plugins are registered through `plugins`; the remaining arguments are the root module's handlers, module options, and app options.
export function appWith(plugins: unknown[], components: any[] = [], commands: any[] = [], appOptions: object = {}, moduleOptions: object = {}) {
    return createApp(commands, components, [], moduleOptions, { plugins, ...appOptions });
}

// A button handler whose `@Run` method calls `callback`.
export function button(customId: string, callback: () => unknown = () => {}) {
    class Example { run() { return callback(); } }
    Button({ customId, label: customId, style: ButtonStyle.Primary })(Example);
    decorateMethod(Example, "run", Run);
    return Example;
}

// A slash command handler whose `@Run` method calls `callback`.
export function command(name: string, callback: () => unknown = () => {}) {
    class Example { run() { return callback(); } }
    Command({ name, description: name })(Example);
    decorateMethod(Example, "run", Run);
    return Example;
}

// Lets handlers that only await microtasks finish.
export async function settle() {
    await new Promise<void>(resolve => setImmediate(resolve));
}

// Clicks a button and resolves with its reply mock.
export async function click(client: Client, customId: string) {
    const reply = vi.fn().mockResolvedValue(undefined);
    client.emit("interactionCreate", interaction("button", { customId, reply }));
    await settle();
    return reply;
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
