# Migrating from 0.0.30 to 0.1.0

0.1.0 moves oopscord.js from TypeScript's legacy decorators to standard (TC39) decorators. Handlers no longer receive values through constructor parameters; they declare decorated properties instead. It also adds plugins, autocomplete, dynamic custom IDs, guards, cooldowns, and more. Those additions need no migration; see [New in 0.1.0](#new-in-010).

Your code will not compile against 0.1.0 until you complete the steps below. Most changes are mechanical.

## Checklist

1. [Update `tsconfig.json`](#1-tsconfigjson): remove `experimentalDecorators` and `emitDecoratorMetadata`.
2. [Update dependencies](#2-dependencies): remove `reflect-metadata`, install `discord.js` yourself, and install `huruhuru` if your application imports from it.
3. [Move constructor injections to properties](#3-constructor-injections-become-properties).
4. [Merge option declarations with their injections](#4-command-options).
5. [Review behavior changes](#5-behavior-changes), mainly in `login()` and startup validation.
6. Run `tsc` and start the bot against a test guild. Most mistakes are now reported when the application is created.

## 1. `tsconfig.json`

Standard decorators require TypeScript 5.2 or newer.

```diff
 {
     "compilerOptions": {
         "target": "ES2022",
         "module": "Node16",
         "moduleResolution": "Node16",
-        "experimentalDecorators": true,
-        "emitDecoratorMetadata": true,
+        "lib": ["ES2022", "ESNext.Decorators"],
         "strict": true,
         "outDir": "dist"
     }
 }
```

If `experimentalDecorators` stays enabled, TypeScript emits legacy decorator calls, and field and method decorators such as `@Run` and `@StringOption` fail to type-check.

oopscord.js reads its configuration from `Symbol.metadata`, which TypeScript fills in when compiling standard decorators. The library installs the `Symbol.metadata` polyfill that Node.js 20 and 22 need. If you compile with a tool other than `tsc` (esbuild, swc, Bun), check that it emits decorator metadata. If it does not, startup fails with `oopscord.js requires standard decorators with Symbol.metadata support.`

## 2. Dependencies

```sh
npm uninstall reflect-metadata   # only if nothing else in your app uses it
npm install discord.js@^14.26.4
npm install huruhuru@0.0.2       # only if your app imports from huruhuru
```

- **`reflect-metadata` is no longer used.** Remove `import "reflect-metadata"` unless another library needs it.
- **`discord.js` is now a peer dependency.** 0.0.30 did not declare it at all. Now it requires `discord.js` 14.26.4 or newer within major version 14.
- **`huruhuru` is a new dependency.** It provides the `CommandContext` behind the new `@Context` decorator, and oopscord.js installs it for you. If your application imports from `huruhuru`, for example to type a `@Context` property, install the same version, 0.0.2, so npm shares one copy with the library.
- **Node.js 20.19 or newer is required.**

## 3. Constructor injections become properties

Handlers are now constructed without arguments. Each injection decorator moves from a constructor parameter to an instance field. The framework sets these fields after construction and before calling the `@Run` method.

```diff
 @Button({ customId: "greet", label: "Greet", style: ButtonStyle.Primary })
 export class Greet extends BaseButton {
-    constructor(@Interaction readonly interaction: ButtonInteraction) {
-        super();
-    }
+    @Interaction
+    interaction!: ButtonInteraction;

     @Run
     async run() {
         await this.interaction.reply("Hello!");
     }
 }
```

The same change applies to the modal field decorators (`@TextInputFieldInjection`, `@SelectMenuFieldInjection`, `@FileUploadFieldInjection`, `@RadioGroupFieldInjection`, `@CheckboxFieldInjection`, `@CheckboxGroupFieldInjection`):

```diff
-    constructor(@Interaction readonly interaction: ModalSubmitInteraction, @TextInputFieldInjection("reason") readonly reason: string) {
-        super();
-    }
+    @Interaction
+    interaction!: ModalSubmitInteraction;
+
+    @TextInputFieldInjection("reason")
+    reason!: string;
```

Things to watch for:

- **Use the `!` definite assignment assertion** (`interaction!: ...`) so strict mode accepts fields that the framework sets.
- **Do not read injected fields in the constructor or in field initializers.** They run before injection. Move that logic into the `@Run` method.
- **Remove constructors that only stored injections.** For a class that extends `BaseButton`, `BaseSelectMenu`, or `BaseModal`, the `super()` call goes away with the constructor.
- **Static and duplicate injections are rejected.** A field can carry only one injection decorator.
- **Injections are inherited.** Decorating the same field in a subclass replaces the inherited injection.

## 4. Command options

Option decorators used to be class decorators. A separate `*OptionInjection` parameter decorator read the value. Now a single field decorator does both: it registers the Discord option and injects its value. The field name is the default option name.

```diff
 @Command({ name: "echo", description: "Repeat a message" })
-@StringOption({ name: "text", description: "Message", required: true })
-@IntegerOption({ name: "times", description: "Repetitions" })
 export class Echo {
-    constructor(
-        @Interaction readonly interaction: ChatInputCommandInteraction,
-        @StringOptionInjection("text") readonly text: string,
-        @IntegerOptionInjection("times") readonly times: number | null
-    ) {}
+    @Interaction
+    interaction!: ChatInputCommandInteraction;
+
+    @StringOption({ description: "Message", required: true })
+    text!: string;
+
+    @IntegerOption({ description: "Repetitions" })
+    times!: number | null;

     @Run
     async run() {
         await this.interaction.reply(this.text.repeat(this.times ?? 1));
     }
 }
```

- **`name` is now optional.** Pass it when the Discord option name differs from the field name. Symbol and `#private` fields require an explicit `name`.
- **Optional options inject `null` when absent.** Type them as `T | null`.
- **The removed injection decorators are** `StringOptionInjection`, `IntegerOptionInjection`, `NumberOptionInjection`, `BooleanOptionInjection`, `UserOptionInjection`, `ChannelOptionInjection`, `RoleOptionInjection`, `MentionableOptionInjection`, and `AttachmentOptionInjection`. Use the matching `*Option` or `*OptionWithChoices` decorator on the field instead.
- **Options are deployed in field declaration order**, with required options sorted before optional ones.
- **`ChannelOptions.channelTypes` is now optional.**

Option decorators are valid only on slash commands. Using them on another handler fails at startup.

## 5. Behavior changes

### `login()` and deployment

- **Deployment failures reject.** In 0.0.30, `login()` logged a warning when command deployment failed and resolved anyway. Now the returned promise rejects, so handle the error where you call `login()`.
- **Deployment can be skipped or run separately.** Pass `login({ deployCommands: false })` to skip it, and call `app.deployCommands()` when you are ready. `app.getCommandManifest()` returns the command JSON without logging in.
- **Test mode merges guild requests.** When test mode deploys to a guild that also has `@Private` commands, both sets go out in one request. In 0.0.30, the second request replaced the first. Commands with the same name and type in one scope now fail instead.

### Startup validation

`DiscordApp.create()` now checks the configuration and throws a `TypeError` instead of failing later or ignoring the problem. Expect errors for:

- a root module without `@DiscordModule`, an imported class that is not a module, or a registered class without its command or component decorator;
- test mode without a guild ID, or `@Private` without a guild ID;
- duplicate command names in the same deployment scope, or duplicate component custom IDs;
- an executable handler without a valid `@Run` method;
- custom IDs outside 1 to 100 characters;
- more than 25 options, duplicate option names, or subcommands mixed with ordinary options;
- injection decorators that do not fit the handler, such as option decorators outside slash commands, or a modal field decorator whose custom ID matches no field of the matching type.

### `BaseModal.getInput`

- **The return value is unchanged.** `getInput` still resolves with the submitted `ModalSubmitFields`.
- **It accepts a timeout.** Pass `getInput(interaction, { time })` in milliseconds; the default is still 3 minutes.
- **It accepts only the invoking user's submission.** Submissions from other users are ignored.
- **It rejects with `Error` objects instead of strings.** Code that compared the rejection to `"Timed out"` or `"Interaction already replied."` must check the error instead. A timeout now rejects with the error from discord.js's `awaitModalSubmit`.

## Removed exports

These exports belonged to the legacy implementation and have been removed:

- Metadata keys: `INTERACTION_PARAMETER_INDEX_KEY`, `OPTIONS_PARAMETER_INDEX_KEY`, `MODAL_TEXT_INPUT_VALUE_INDEX_KEY`, `MODAL_SELECT_MENU_VALUE_INDEX_KEY`, and `MODAL_FILE_UPLOAD_VALUE_INDEX_KEY`. Injections are stored under `INJECTION_PROPERTIES_KEY`.
- Types: `OptionsIndex`, `FieldIndex`, and the `*FieldIndex` / `ModalFieldIndex` variants.

Class decorators now return `StandardClassDecorator` instead of `ClassDecorator`. You can still apply them programmatically: `Command({ ... })(MyClass)`.

## New in 0.1.0

These features need no migration. See the [README](README.md) and [examples/Features.ts](examples/Features.ts) for details.

- **Plugins.** `Plugin` was an empty placeholder in 0.0.30. It now has lifecycle hooks (`onEnable`, `prefix`, `postfix`, `onError`, `onDisable`), dependencies, timeouts, and isolation. `@PluginModule` lets a plugin own commands, components, and listeners. `app.plugins` enables and disables plugins at runtime. Plugins can be registered as classes as well as instances.
- **`@Use(SomeClass)`** injects a shared instance of a class into handlers, listeners, modules, and plugins. Register configured instances with `@DiscordModule({ supports: [...] })`.
- **`@Context`** injects a huruhuru `CommandContext` into slash command handlers.
- **`@Autocomplete("option")`** answers autocomplete for options declared with `autocomplete: true`.
- **`@CustomId("ticket:close:{id}")` with `@CustomIdInjection("id")`** routes dynamic component IDs and injects their parameters.
- **`@Guard(predicate)` and `@Cooldown(ms, scope)`** restrict who can run a handler, and how often.
- **`app.initialize()` and `app.stop()`.** `initialize()` enables plugins before connecting. `stop()` waits for running handlers, disables plugins, and destroys the client.
- **`@DiscordModule({ disableCache: true })`** turns off optional discord.js caches.
- **Package entry points.** The package declares `exports`, and both CommonJS and ESM imports are tested.
