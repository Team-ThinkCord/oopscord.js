import { describe, expect, it, vi } from "vitest";
import { CommandModule, EventHandler, EventModule, MessageComponentModule, Plugin, PluginModule } from "../src";
import { button, click, command, createApp, decorateMethod, interaction, resolveOptions, settle } from "./helpers";

function plugin(options: Parameters<typeof PluginModule>[0], members: Record<string, (...args: any[]) => unknown> = {}) {
    class Example extends Plugin {}
    Object.assign(Example.prototype, members);
    PluginModule(options)(Example);
    return Example;
}

// Plugins are registered through the `plugins` option; the first three arguments are the root module's handlers.
function appWith(plugins: unknown[], components: any[] = [], commands: any[] = []) {
    return createApp(commands, components, [], {}, { plugins });
}

describe("plugins that work like modules", () => {
    it("constructs a plugin class with the client and logger and binds hooks to it", async () => {
        const order: string[] = [];
        let received: unknown[] = [];
        class Audit extends Plugin {
            label = "audit";
            constructor(...args: unknown[]) { super(); received = args; }
            onEnable() { order.push(this.label + ":enable"); }
            prefix() { order.push(this.label + ":prefix"); }
            postfix() { order.push(this.label + ":postfix"); }
            onDisable() { order.push(this.label + ":disable"); }
        }
        PluginModule({ components: [button("own", () => order.push("run"))] })(Audit);
        const { app, client, logger } = appWith([Audit]);
        expect(received[0]).toBe(client);
        // The application copies the logger option, so check that it writes to the same sink.
        (received[1] as typeof logger).info("hello");
        expect(logger.info).toHaveBeenCalledWith("hello");
        await app.initialize();
        await click(client, "own");
        await app.stop();
        expect(order).toEqual(["audit:enable", "audit:prefix", "run", "audit:postfix", "audit:disable"]);
    });

    it("accepts a configured plugin instance that owns handlers", async () => {
        const seen: string[] = [];
        class Configured extends Plugin {
            constructor(private readonly label: string) { super(); }
            prefix() { seen.push(this.label); }
        }
        PluginModule({ components: [button("own")] })(Configured);
        const { app, client } = appWith([new Configured("configured")], [button("other")]);
        await click(client, "own");
        await click(client, "other");
        await app.stop();
        expect(seen).toEqual(["configured"]);
    });

    it("observes the whole application unless it declares what it owns", async () => {
        const seen: string[] = [];
        class Observer extends Plugin {
            prefix({ interaction }: any) { seen.push((interaction as any).customId); }
        }
        const { app, client } = appWith([Observer, new Observer()], [button("a"), button("b")]);
        await click(client, "a");
        await click(client, "b");
        await app.stop();
        expect(seen).toEqual(["a", "a", "b", "b"]);
    });

    it("scopes prefix and postfix to the handlers the plugin owns unless it is global", async () => {
        const seen: string[] = [];
        const record = (name: string) => ({ interaction }: any) => { seen.push(name + ":" + interaction.customId); };
        const Scoped = plugin({ components: [button("own")] }, { prefix: record("scoped-prefix"), postfix: record("scoped-postfix") });
        const Global = plugin({ scope: "global" }, { prefix: record("global-prefix") });
        const { app, client } = appWith([{ postfix: record("plain-postfix") }, Scoped, Global], [button("other")]);
        await click(client, "own");
        await click(client, "other");
        await app.stop();
        expect(seen).toEqual([
            "scoped-prefix:own", "global-prefix:own", "plain-postfix:own", "scoped-postfix:own",
            "global-prefix:other", "plain-postfix:other"
        ]);
    });

    it("lets a plugin reject only the interactions it owns", async () => {
        const own = vi.fn();
        const other = vi.fn();
        const Strict = plugin({ components: [button("own", own)] }, { prefix: () => false });
        const { app, client } = appWith([Strict], [button("other", other)]);
        const rejected = await click(client, "own");
        await click(client, "other");
        await app.stop();
        expect(rejected).toHaveBeenCalledOnce();
        expect(own).not.toHaveBeenCalled();
        expect(other).toHaveBeenCalledOnce();
    });

    it("reports a handler failure to the owning plugin and global observers only", async () => {
        const failure = () => { throw new Error("boom"); };
        const scoped = vi.fn();
        const bystander = vi.fn();
        const global = vi.fn();
        const Owner = plugin({ components: [button("own", failure)] }, { onError: scoped });
        const Bystander = plugin({ components: [button("quiet")] }, { onError: bystander });
        const { app, client } = appWith([Owner, Bystander, { onError: global }], [button("other", failure)]);
        await click(client, "own");
        await click(client, "other");
        await app.stop();
        expect(scoped).toHaveBeenCalledOnce();
        expect(bystander).not.toHaveBeenCalled();
        expect(global).toHaveBeenCalledTimes(2);
    });

    it("registers event handlers on the plugin and reports their failures to it", async () => {
        const handled = vi.fn();
        const failed = vi.fn();
        const bystander = vi.fn();
        class Watcher extends Plugin {
            ready() { handled(); throw new Error("event failed"); }
            onError(error: unknown) { failed(error); }
        }
        decorateMethod(Watcher, "ready", EventHandler("clientReady"));
        PluginModule()(Watcher);
        const Bystander = plugin({}, { onError: bystander });
        const { app, client } = appWith([Watcher, Bystander]);
        await app.initialize();
        client.emit("clientReady", client as any);
        await app.stop();
        expect(handled).toHaveBeenCalledOnce();
        expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: "event failed" }));
        expect(bystander).not.toHaveBeenCalled();
    });

    it("owns what its imported command, component, and event modules provide", async () => {
        const seen: string[] = [];
        const failed = vi.fn();
        class Commands {}
        CommandModule({ commands: [command("ping")] })(Commands);
        class Components {}
        MessageComponentModule({ components: [button("pong")] })(Components);
        class Events { ready() { throw new Error("module event failed"); } }
        decorateMethod(Events, "ready", EventHandler("clientReady"));
        EventModule({})(Events);
        const Bundle = plugin({ imports: [Commands, Components, Events] }, {
            prefix: ({ interaction }: any) => { seen.push(interaction.commandName ?? interaction.customId); },
            onError: failed
        });
        const { app, client } = appWith([Bundle]);
        expect(app.getCommandManifest().global.map(data => data.name)).toEqual(["ping"]);
        await app.initialize();
        client.emit("interactionCreate", interaction("chat", { commandName: "ping", guildId: null, options: resolveOptions(client, []) }));
        await settle();
        await click(client, "pong");
        client.emit("clientReady", client as any);
        await app.stop();
        expect(seen).toEqual(["ping", "pong"]);
        expect(failed).toHaveBeenCalledOnce();
    });

    it("enables plugins in the order given and disables them in reverse", async () => {
        const order: string[] = [];
        const lifecycle = (name: string) => ({ onEnable: () => { order.push(name + ":enable"); }, onDisable: () => { order.push(name + ":disable"); } });
        const First = plugin({}, lifecycle("first"));
        const { app } = appWith([First, lifecycle("plain"), plugin({}, lifecycle("last"))]);
        await app.initialize();
        await app.stop();
        expect(order).toEqual(["first:enable", "plain:enable", "last:enable", "last:disable", "plain:disable", "first:disable"]);
    });

    it("validates plugin commands together with the rest of the application", () => {
        const Bundle = plugin({ commands: [command("same")] });
        expect(() => appWith([Bundle], [], [command("same")])).toThrow("Duplicate command");
    });

    it("is not importable as a module", () => {
        const Bundle = plugin({});
        expect(() => createApp([], [], [Bundle])).toThrow("not a module");
    });

    it("rejects invalid plugin declarations", () => {
        const Bundle = plugin({});
        expect(() => plugin({ imports: [Bundle] })).toThrow("not a module");
        expect(() => plugin({ imports: [class {}] })).toThrow("not a module");
        expect(() => plugin({ scope: "everything" as any })).toThrow("scope");
        expect(() => appWith([Bundle, new Bundle()])).toThrow("Duplicate plugin");
    });
});
