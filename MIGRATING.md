# Migrating to 0.1.0

0.1.0 moves oopscord.js from TypeScript's legacy decorators to standard (TC39) decorators. Handlers no longer receive values through constructor parameters; they declare decorated properties instead. Plugin hooks are renamed, and `huruhuru` becomes a peer dependency.

Your code will not compile against 0.1.0 until you complete the steps below. Most changes are mechanical.

## Checklist

1. [Update `tsconfig.json`](#1-tsconfigjson): remove `experimentalDecorators` and `emitDecoratorMetadata`.
2. [Update dependencies](#2-dependencies): remove `reflect-metadata`, install `huruhuru` yourself.
3. [Move constructor injections to properties](#3-constructor-injections-become-properties).
4. [Merge option declarations with their injections](#4-command-options).
5. [Rename plugin hooks](#5-plugin-hooks).
6. Run `tsc` and start the bot against a test guild. Most mistakes are reported at startup.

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
npm install huruhuru@0.0.2
```

- `reflect-metadata` is no longer used. Remove `import "reflect-metadata"` unless another library needs it.
- `huruhuru` is now a peer dependency, like `discord.js`. Install it in your application even if you do not use `@Context`. npm 7 and newer install peer dependencies automatically, but a direct dependency keeps the version explicit.

## 3. Constructor injections become properties

Handlers are now constructed without arguments. Each injection decorator moves from a constructor parameter to an instance field. The framework sets these fields after construction and before calling `@Run` or `@Autocomplete`.

```diff
 @Button({ customId: "ticket:close", label: "Close", style: ButtonStyle.Primary })
 @CustomId("ticket:close:{ticketId}")
 export class CloseTicket extends BaseButton {
-    constructor(@Interaction readonly interaction: ButtonInteraction, @CustomIdInjection("ticketId") readonly ticketId: string) {
-        super();
-    }
+    @Interaction
+    interaction!: ButtonInteraction;
+
+    @CustomIdInjection("ticketId")
+    ticketId!: string;

     @Run
     async run() {
         await this.interaction.reply("Selected ticket: " + this.ticketId);
     }
 }
```

The same change applies to `@Context`, `@Interaction`, `@CustomIdInjection`, and the modal field decorators (`@TextInputFieldInjection`, `@SelectMenuFieldInjection`, `@FileUploadFieldInjection`, `@RadioGroupFieldInjection`, `@CheckboxFieldInjection`, `@CheckboxGroupFieldInjection`).

Things to watch for:

- **Use the `!` definite assignment assertion** (`ctx!: ...`) so strict mode accepts fields that the framework sets.
- **Do not read injected fields in the constructor or in field initializers.** They run before injection. Move that logic into the `@Run` or `@Autocomplete` method.
- **Remove constructors that only stored injections.** For a class that extends `BaseButton`, `BaseSelectMenu`, or `BaseModal`, the `super()` call goes away with the constructor.
- **Static and duplicate injections are rejected.** A field can carry only one injection decorator.
- **Injections are inherited.** Decorating the same field in a subclass replaces the inherited injection.

## 4. Command options

Option decorators used to be class decorators. A separate `*OptionInjection` parameter decorator read the value. Now a single field decorator does both: it registers the Discord option and injects its value. The field name is the default option name.

```diff
 @Command({ name: "search", description: "Search available topics" })
-@StringOption({ name: "query", description: "Topic", autocomplete: true })
 export class Search {
-    constructor(
-        @Interaction readonly interaction: ChatInputCommandInteraction | AutocompleteInteraction,
-        @StringOptionInjection("query") readonly query: string | null
-    ) {}
+    @Interaction
+    interaction!: ChatInputCommandInteraction | AutocompleteInteraction;
+
+    @StringOption({ description: "Topic", autocomplete: true })
+    query!: string | null;
```

- **`name` is now optional.** Pass it when the Discord option name differs from the field name. Symbol and `#private` fields require an explicit `name`.
- **Optional options inject `null` when absent.** Type them as `T | null`.
- **The removed injection decorators are** `StringOptionInjection`, `IntegerOptionInjection`, `NumberOptionInjection`, `BooleanOptionInjection`, `UserOptionInjection`, `ChannelOptionInjection`, `RoleOptionInjection`, `MentionableOptionInjection`, and `AttachmentOptionInjection`. Use the matching `*Option` or `*OptionWithChoices` decorator on the field instead.
- **Options are deployed in field declaration order**, with required options sorted before optional ones.
- **During autocomplete, option fields hold the values typed so far.** This includes the focused option, so `this.query` replaces `interaction.options.getFocused()` for string options.
- **`ChannelOptions.channelTypes` is now optional.**

Option decorators are valid only on slash commands. Using them on another handler fails at startup.

## 5. Plugin hooks

Plugin hooks are renamed. Their context objects are unchanged, except that they gain a `plugins` field.

| 0.0.x | 0.1.0 |
|---|---|
| `onInit(context)` | `onEnable(context)` |
| `onBeforeInteraction(context)` | `prefix(context)` |
| `onAfterInteraction(context)` | `postfix(context)` |
| `onError(error, context)` | `onError(error, context)` (unchanged) |
| `onStop(context)` | `onDisable(context)` |

```diff
 export class LoggingPlugin extends Plugin {
-    onInit({ logger }: PluginContext) { logger.info("Plugin initialized."); }
-    onStop({ logger }: PluginContext) { logger.info("Plugin stopped."); }
+    onEnable({ logger }: PluginContext) { logger.info("Plugin enabled."); }
+    onDisable({ logger }: PluginContext) { logger.info("Plugin disabled."); }
 }
```

TypeScript does not warn about the old names, because hooks are optional methods. Search your code for `onInit`, `onBeforeInteraction`, `onAfterInteraction`, and `onStop`.

Behavior that changed:

- **Hook failures are wrapped.** A hook that throws now reaches `onError` and the logs as a `PluginError`; the original error is in `cause`.
- **`onEnable` failures still trigger `onDisable`.** If `onEnable` fails, `onDisable` runs so the plugin can release what it acquired. `initialize()` and `login()` then reject, unless the plugin sets `isolate = true`.
- **Names must be unique.** Each plugin gets a unique `name` (the class name by default), and duplicate explicit names fail at startup.

Plugins can now be registered as classes as well as instances: `plugins: [LoggingPlugin]`. The class is constructed with `(client, logger)`.

## Removed exports

These exports were internal to the legacy implementation and have been removed:

- Metadata keys: `CUSTOM_ID_PARAMETER_INDEX_KEY`, `INTERACTION_PARAMETER_INDEX_KEY`, `COMMAND_CONTEXT_PARAMETER_INDEX_KEY`, `OPTIONS_PARAMETER_INDEX_KEY`, `MODAL_TEXT_INPUT_VALUE_INDEX_KEY`, `MODAL_SELECT_MENU_VALUE_INDEX_KEY`, and `MODAL_FILE_UPLOAD_VALUE_INDEX_KEY`. Injections are stored under `INJECTION_PROPERTIES_KEY`.
- Types: `OptionsIndex`, `FieldIndex`, and the `*FieldIndex` / `ModalFieldIndex` variants.

Class decorators now return `StandardClassDecorator` instead of `ClassDecorator`. You can still apply them programmatically: `Command({ ... })(MyClass)`.

## New in 0.1.0 (optional)

These features need no migration, but they replace patterns that 0.0.x code often worked around:

- **`@Use(SomeClass)`** injects a shared instance of a class into handlers, listeners, modules, and plugins. Register configured instances with `@DiscordModule({ supports: [...] })`.
- **`@PluginModule({ commands, components, listeners, imports, supports })`** lets a plugin own handlers. Its `prefix`, `postfix`, and `onError` hooks then cover only those handlers.
- **Plugin dependencies** are declared with `depends`, `softDepends`, or `@Use(OtherPlugin)`, along with per-plugin `timeout` and `isolate`.
- **`app.plugins`** (a `PluginManager`) lists plugins and enables or disables them at runtime. Call `deployCommands()` afterwards to add or remove their commands in Discord.

See the [README](README.md) and [examples/Features.ts](examples/Features.ts) for details.
