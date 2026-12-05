# oopscord.js

A TypeScript framework for Discord commands, events, buttons, select menus, and modals using standard decorators and property injection.

## Installation

Requires Node.js 20.19 or newer and discord.js 14.28.1 or newer within major version 14. Upgrading from 0.0.x? See [MIGRATING.md](MIGRATING.md).

```sh
npm install oopscord.js discord.js huruhuru@0.0.2
npm install --save-dev typescript @types/node
```

Use TypeScript 5.2 or newer with standard decorators in your application's `tsconfig.json`. Remove `experimentalDecorators` and `emitDecoratorMetadata` from existing configurations:

```json
{
    "compilerOptions": {
        "target": "ES2022",
        "module": "Node16",
        "moduleResolution": "Node16",
        "lib": ["ES2022", "ESNext.Decorators"],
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
    @Context
    ctx!: CommandContext<ChatInputCommandInteraction>;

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

Handlers are constructed without arguments, then the framework injects their decorated properties before calling `@Run` or `@Autocomplete`. Constructors and property initializers run before injection, so access injected values inside the handler methods.

Option decorators register the Discord option and inject its value together. The property name is the default option name; specify `name` to use another name:

```ts
@Command({ name: "echo", description: "Repeat a message" })
class Echo {
    @Interaction
    interaction!: ChatInputCommandInteraction;

    @StringOption({ description: "Message", required: true })
    text!: string;

    @Run
    async run() {
        await this.interaction.reply(this.text);
    }
}
```

Import `Interaction` and `StringOption` from `oopscord.js` alongside the command decorators. `IntegerOption`, `NumberOption`, `BooleanOption`, `UserOption`, `ChannelOption`, `RoleOption`, `MentionableOption`, `AttachmentOption`, and the choice variants work the same way. Use nullable property types for optional options. Symbol and private fields require an explicit option `name`.

Move former constructor or method parameter injections to properties. Separate decorators such as `StringOptionInjection` have been removed. Decorated properties are inherited; decorating the same property in a subclass replaces its inherited injection and option definition. Static injections are rejected. The library provides the `Symbol.metadata` polyfill needed by supported Node versions.

`login()` deploys commands by default and rejects on deployment failure. To manage deployment separately:

```ts
console.log(app.getCommandManifest()); // No login or REST request.
await app.login({ deployCommands: false });
await app.deployCommands();
```

Deployment replaces each target scope's complete command list. Test and private commands targeting the same guild are merged into one request; conflicting names/types are rejected. Removing a private guild from configuration does not clear that guild's existing commands automatically.

## huruhuru contexts and messages

`@Context` injects a new `huruhuru.CommandContext<ChatInputCommandInteraction>` into each slash command invocation, including subcommands. Its `reply`, `deferReply`, `editReply`, and `followUp` methods operate on the original interaction. After `deferReply()`, finish with `editReply()`. `@Interaction` can be used alongside `@Context` on another property.

Contexts are supported only for slash commands. During autocomplete, `@Context` receives `undefined`; declare that union on the property and use `@Interaction` for the autocomplete interaction. Buttons, select menus, modals, and context menus use `@Interaction` properties.

oopscord.js depends on `huruhuru` 0.0.2, currently published under its `dev` tag, and installs it for you. When your application imports from `huruhuru`, install that same version so npm shares one copy with the library. Import its message and pagination helpers directly from `huruhuru`:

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

Set `autocomplete: true` on an option property and decorate a method with `@Autocomplete("optionName")`. Return up to 25 `{ name, value }` choices; the framework awaits the method and responds. Both autocomplete and `@Run` use the injected properties through `this`.

`@Guard(predicate)` accepts an asynchronous predicate with `{ interaction, handler, parameters, logger }`. Returning false prevents construction and execution. Guards on command containers apply to their subcommands and autocomplete. `@Cooldown(milliseconds, "user" | "guild" | "global")` limits dispatch attempts per application instance; the default scope is `user`. Autocomplete does not consume cooldowns. Multi-process deployments need shared rate limiting through a guard or plugin.

## Components and modals

Import handlers through `@MessageComponentModule({ components: [...] })`. Extend `BaseButton`, `BaseSelectMenu`, or `BaseModal` to create builders. Getter and override methods return independent copies; arrays supplied to overrides replace the defaults.

Use `@CustomId("ticket:close:{ticketId}")` with `@CustomIdInjection("ticketId")` to route colon-separated component IDs and inject captured values. Build a concrete ID with `CloseTicket.override({ customId: "ticket:close:123" })`. Exact routes take precedence, and overlapping patterns fail at startup. See [examples/Features.ts](examples/Features.ts).

For modal labels, `ModalLabel.customId` identifies the outer label for overrides; the inner component's `customId` identifies a submitted field. Use `@TextInputFieldInjection`, `@SelectMenuFieldInjection`, or the corresponding upload/checkbox/radio injection decorator on instance properties. Registered submit handlers require `@Run`.

For a one-off prompt, `await MyModal.getInput(interaction, { time: 60_000 })` returns the invoking user's submitted fields and handles acknowledgement. Display, acknowledgement, and timeout errors reject. Prompt-only templates do not need registration or `@Run`.

## Events, plugins, and shutdown

Use `@EventHandler("eventName")` on a method and import listeners through `@EventModule({ listeners: [...] })`. Event methods in a module share one instance. The root module can have no event handlers.

Extend `Plugin` to hook into the application lifecycle. Available hooks are `onEnable`, `prefix`, `postfix`, `onError`, and `onDisable`. Hooks are awaited; returning false from `prefix` prevents execution. Plugins are enabled once on `initialize()`, `login()`, or the first interaction, before the client connects.

Register plugins through `DiscordApp.create(AppModule, { plugins: [...] })`, as instances or as classes. A class is constructed once with `(client, logger)`. A plain plugin observes the whole application.

Decorate a plugin with `@PluginModule({ imports, commands, components, listeners })` to let it own handlers like a module. The application registers everything it owns, plus the plugin's own `@EventHandler` methods. `prefix`, `postfix`, and `onError` then cover only the interactions and event failures of what the plugin owns; set `scope: "global"` to cover the whole application. A plugin is not a module, so it cannot be listed in `imports`, and the same plugin class cannot be registered twice.

Plugins can declare these members:

- `name` and `version`: `name` is unique and defaults to the class name (`plugin-N` for plain objects). Logs and errors from hooks name the plugin, and hook failures arrive in `onError` as a `PluginError` whose `cause` is the original error.
- `depends`: classes or names of plugins that must be enabled first. `@Use(Other)` on a plugin field declares the same dependency. Missing, circular, or self dependencies fail at startup. Plugins enable dependencies first, in the order given otherwise, and disable in reverse.
- `softDepends`: classes or names of plugins to enable first when they happen to be registered. Unlike `depends`, a missing one is not an error, and disabling or failing one does not disable this plugin, so check `plugins.isEnabled(Other)` before relying on it. A plugin listed in both `depends` and `softDepends` is a hard dependency. A soft dependency that would close a cycle is ignored with a warning.
- `timeout`: milliseconds a hook may take before failing with a `PluginError`. It overrides `DiscordApp.create(AppModule, { pluginTimeout })`; the default 0 means no limit. Keep `prefix` fast, since Discord expects a response within three seconds.
- `isolate`: when `onEnable` fails, disable only this plugin and its dependents instead of failing `initialize()`. `onDisable` still runs to release anything `onEnable` acquired.

Use `@Use(SomeClass)` on an instance field to inject a shared instance of a class, so classes can use what another class provides:

```ts
@Command({ name: "ticket", description: "Open a ticket" })
class Ticket {
    @Use(TicketStore) store!: TicketStore;
    @Use(() => Support) support!: Support;

    @Run
    async run() { await this.support.open(await this.store.create()); }
}
```

- A registered plugin (of that class or a subclass) is injected as it is. Use a plugin for anything that needs a lifecycle.
- A support registered with `supports` is injected as it is. List classes, which are created once with `(client, logger)`, or instances you made, which can carry configuration: `@DiscordModule({ supports: [Mailer, new Database(url)] })`. A plugin can provide supports with `@PluginModule({ supports: [...] })`. They are available only while the plugin is enabled, and a plugin that uses one depends on the plugin that provides it. `@Use(Database)` also finds a registered subclass, so an abstract base class works as the key.
- Any other class needs no registration. One instance is created for the application, with `(client, logger)`, when the application is created, and everyone who uses it shares it.
- A support's own `@Use` fields are injected too, so supports may use each other. Registering the same support class twice, or a plugin in `supports`, fails startup.
- A `Plugin` subclass that is not registered fails startup instead of being created without a lifecycle.
- It works in interaction handlers, listeners, event modules, the root module, plugins, and the classes injected this way. The field type must accept the class type, and startup fails when a constructor throws.
- While a plugin that a handler uses, or that provides a support it uses, is not enabled, the handler answers "This feature is currently disabled." and a listener's event handlers do not run. Only direct uses count, not a plugin used by a support.
- On a plugin, `@Use(OtherPlugin)` also declares a dependency, as does using a support that another plugin provides. Plugin fields are set after every plugin is registered, so read them in hooks rather than in a constructor. Handlers are created per interaction, so their fields are always set when `@Run` runs.
- When two declarations refer to each other, pass an arrow function: a plugin that owns a handler through `@PluginModule` is declared after it, so the handler writes `@Use(() => Support)`.

`app.plugins`, also available as `context.plugins` in every hook, is a `PluginManager`:

```ts
app.plugins.get(Database);              // the registered plugin by class, name, or instance
app.plugins.list();                     // name, version, state, and dependencies, in dependency order
await app.plugins.disable(Support);     // also disables dependents first; resolves with the names disabled
await app.plugins.enable(Support);      // requires its dependencies to be enabled
```

Disabling runs `onDisable` and takes the plugin out of service without a restart: its hooks and event handlers stop, interactions for handlers it owns are answered with "This feature is currently disabled.", and `getCommandManifest()` leaves its commands out. Call `deployCommands()` afterwards to remove them from Discord. Handlers that are already running finish normally. `enable` and `disable` initialize the application first, so do not call them from inside `onEnable`. See [examples/Features.ts](examples/Features.ts).

`await app.stop()` stops accepting events, waits for active handlers, disables plugins in reverse order, and destroys the client. Repeated calls share the same shutdown operation. Applications cannot restart after stopping.

`@DiscordModule({ disableCache: true, ... })` disables optional manager caches while preserving Discord.js's required caches and the bot's own guild member. Use `makeCache` instead when specifying custom limits; the two options cannot be combined.

## Development

```sh
npm ci
npm run typecheck
npm test
npm run test:package
```

Sources are in `src/`, regression tests in `tests/`, and checked examples in `examples/`. `npm run build` generates `dist/`; do not edit generated files. CI checks Node 20, 22, and 24 on Linux and Windows. Package checks verify CommonJS/ESM imports and published file contents. Tests use mocked Discord connections and REST calls.
