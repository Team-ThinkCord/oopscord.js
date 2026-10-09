# oopscord.js

A TypeScript framework for Discord commands, events, buttons, select menus, and modals using legacy decorators.

## Installation

Requires Node.js 20.19 or newer and discord.js 14.26.4 or newer within major version 14.

```sh
npm install oopscord.js discord.js huruhuru@0.0.2
npm install --save-dev typescript @types/node
```

Enable legacy decorators in your application's `tsconfig.json`:

```json
{
    "compilerOptions": {
        "target": "ES2022",
        "module": "Node16",
        "moduleResolution": "Node16",
        "experimentalDecorators": true,
        "emitDecoratorMetadata": true,
        "strict": true,
        "outDir": "dist"
    }
}
```

For this CommonJS configuration, set your application's package `type` to `commonjs`. The library also supports importing its public exports from ESM.

## Your first bot

Create `app.ts`, supply `DISCORD_TOKEN` through the environment, compile with `npx tsc`, and run `node dist/app.js`.

```ts
import { ChatInputCommandInteraction, GatewayIntentBits } from "discord.js";
import { CommandContext } from "huruhuru";
import { BaseDiscordModule, Command, CommandModule, Context, DiscordApp, DiscordModule, Run } from "oopscord.js";

@Command({ name: "ping", description: "Check whether the bot is online" })
class Ping {
    constructor(@Context readonly ctx: CommandContext<ChatInputCommandInteraction>) {}

    @Run
    async run() {
        await this.ctx.reply("Pong!");
    }
}

@CommandModule({ commands: [Ping] })
class Commands {}

@DiscordModule({
    token: process.env.DISCORD_TOKEN!,
    intents: [GatewayIntentBits.Guilds],
    imports: [Commands],
    test: { enable: true, guild: process.env.TEST_GUILD_ID! }
})
class AppModule extends BaseDiscordModule {}

const app = DiscordApp.create(AppModule);
process.once("SIGINT", () => { void app.stop().catch(console.error); });
void app.login().catch(console.error);
```

Set `TEST_GUILD_ID` to a dedicated development guild. Disable test mode to deploy global commands. A version that validates environment variables and handles both shutdown signals is in [examples/App.ts](examples/App.ts); replace `../src` with `oopscord.js` when copying it into a consumer project, then call `bootstrap()`.

## Commands and deployment

Use `@Private(guildId)` for guild commands, `@ContextMenu({ name, type })` for user/message commands, and `@AddSubcommand` or `@AddSubcommandGroup` for command containers. Every registered executable handler requires `@Run`; containers with subcommands do not. Optional option injections return `null` when absent.

`login()` deploys commands by default and rejects on deployment failure. To manage deployment separately:

```ts
console.log(app.getCommandManifest()); // No login or REST request.
await app.login({ deployCommands: false });
await app.deployCommands();
```

Deployment replaces each target scope's complete command list. Test and private commands targeting the same guild are merged into one request; conflicting names/types are rejected. Removing a private guild from configuration does not clear that guild's existing commands automatically.

## huruhuru contexts and messages

`@Context` injects a new `huruhuru.CommandContext<ChatInputCommandInteraction>` into each slash command invocation, including subcommands. Its `reply`, `deferReply`, `editReply`, and `followUp` methods operate on the original interaction. After `deferReply()`, finish with `editReply()`. `@Interaction` remains available and can be used alongside `@Context` on a different constructor parameter.

Contexts are supported only for slash commands. During autocomplete, `@Context` receives `undefined`; declare that union in the constructor and use `@Interaction` for the autocomplete interaction. Buttons, select menus, modals, and context menus continue using `@Interaction`.

The dependency is pinned to `huruhuru@0.0.2`, currently published under its `dev` tag. Import its message and pagination helpers directly from `huruhuru`:

```ts
import { createSimpleContainer, paginate } from "huruhuru";
import { MessageFlags } from "discord.js";

await ctx.reply({
    components: [createSimpleContainer("Hello!", [100, 150, 255])],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] }
});

// In a separate command, or after deferring its reply:
await paginate(ctx, ["{{number}}. Commands", "{{number}}. Modals"], null, 1, 1, "{{page}}/{{pages}}");
```

Pagination uses its own collector and does not need a registered button handler. Supply an `onError` callback for background errors. See [examples/Huruhuru.ts](examples/Huruhuru.ts) for two complete commands and their command module.

## Autocomplete and execution policies

Set `autocomplete: true` on an option and decorate a method with `@Autocomplete("optionName")`. Return up to 25 `{ name, value }` choices; the framework awaits the method and responds. Autocomplete methods also receive constructor injections through `@Interaction`.

`@Guard(predicate)` accepts an asynchronous predicate with `{ interaction, handler, parameters, logger }`. Returning false prevents construction and execution. Guards on command containers apply to their subcommands and autocomplete. `@Cooldown(milliseconds, "user" | "guild" | "global")` limits dispatch attempts per application instance; the default scope is `user`. Autocomplete does not consume cooldowns. Multi-process deployments need shared rate limiting through a guard or plugin.

## Components and modals

Import handlers through `@MessageComponentModule({ components: [...] })`. Extend `BaseButton`, `BaseSelectMenu`, or `BaseModal` to create builders. Getter and override methods return independent copies; arrays supplied to overrides replace the defaults.

Use `@CustomId("ticket:close:{ticketId}")` with `@CustomIdInjection("ticketId")` to route colon-separated component IDs and inject captured values. Build a concrete ID with `CloseTicket.override({ customId: "ticket:close:123" })`. Exact routes take precedence, and overlapping patterns fail at startup. See [examples/Features.ts](examples/Features.ts).

For modal labels, `ModalLabel.customId` identifies the outer label for overrides; the inner component's `customId` identifies a submitted field. Use `@TextInputFieldInjection`, `@SelectMenuFieldInjection`, or the corresponding upload/checkbox/radio injection decorator in the constructor. Registered submit handlers require `@Run`.

For a one-off prompt, `await MyModal.getInput(interaction, { time: 60_000 })` returns the invoking user's submitted fields and handles acknowledgement. Display, acknowledgement, and timeout errors reject. Prompt-only templates do not need registration or `@Run`.

## Events, plugins, and shutdown

Use `@EventHandler("eventName")` on a method and import listeners through `@EventModule({ listeners: [...] })`. Event methods in a module share one instance. The root module can have no event handlers.

Extend `Plugin` and supply instances through `DiscordApp.create(AppModule, { plugins: [...] })`. Available hooks are `onInit`, `onBeforeInteraction`, `onAfterInteraction`, `onError`, and `onStop`. Hooks are awaited; returning false from a before hook prevents execution. Plugins initialize once on `initialize()`, `login()`, or the first interaction. See [examples/Features.ts](examples/Features.ts).

`await app.stop()` stops accepting events, waits for active handlers, stops initialized plugins in reverse order, and destroys the client. Repeated calls share the same shutdown operation. Applications cannot restart after stopping.

`@DiscordModule({ disableCache: true, ... })` disables optional manager caches while preserving Discord.js's required caches and the bot's own guild member. Use `makeCache` instead when specifying custom limits; the two options cannot be combined.

## Development

```sh
npm ci
npm run typecheck
npm test
npm run test:package
```

Sources are in `src/`, regression tests in `tests/`, and checked examples in `examples/`. `npm run build` generates `dist/`; do not edit generated files. CI checks Node 20, 22, and 24 on Linux and Windows. Package checks verify CommonJS/ESM imports and published file contents. Tests use mocked Discord connections and REST calls.
