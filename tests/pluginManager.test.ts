import { describe, expect, it, vi } from "vitest";
import { EventHandler, Plugin, PluginContext, PluginError, PluginModule } from "../src";
import { appWith, button, click, command, decorateMethod } from "./helpers";

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

describe("plugin identity", () => {
    it("names plugins by class, explicit name, or position, and describes them", async () => {
        class Database extends Plugin { readonly version = "1.2.3"; }
        class Web extends Plugin { readonly depends = [Database]; }
        const { app } = appWith([Web, Database, {}, { name: "audit" }, new Database()]);
        expect(app.plugins.list().map(info => info.name)).toEqual(["Database", "Web", "plugin-3", "audit", "Database#2"]);
        expect(app.plugins.list()[0]).toMatchObject({ name: "Database", version: "1.2.3", state: "pending", depends: [] });
        expect(app.plugins.list()[1]).toMatchObject({ name: "Web", depends: ["Database"] });
        await app.initialize();
        expect(app.plugins.list().every(info => info.state === "enabled")).toBe(true);
        await app.stop();
    });

    it("rejects duplicate and invalid names", () => {
        expect(() => appWith([{ name: "same" }, { name: "same" }])).toThrow("Duplicate plugin name: same");
        expect(() => appWith([{ name: "" }])).toThrow("non-empty");
    });

    it("finds plugins by class, name, or instance", () => {
        class Database extends Plugin {}
        // Plain object plugins are copied when the application is created, so look up an instance of a class.
        class Audit extends Plugin {}
        const instance = new Audit();
        const { app } = appWith([Database, instance]);
        expect(app.plugins.get(Database)).toBeInstanceOf(Database);
        expect(app.plugins.get("Database")).toBe(app.plugins.get(Database));
        expect(app.plugins.get(instance)).toBe(instance);
        expect(app.plugins.get("missing")).toBeUndefined();
        expect(app.plugins.get(class Other extends Plugin {})).toBeUndefined();
    });

    it("lets hooks reach other plugins through the context", async () => {
        let found: unknown;
        class Database extends Plugin {}
        class Web extends Plugin {
            readonly depends = [Database];
            onEnable({ plugins }: PluginContext) { found = plugins.get(Database); }
        }
        const { app } = appWith([Web, Database]);
        await app.initialize();
        expect(found).toBe(app.plugins.get(Database));
        await app.stop();
    });
});

describe("plugin dependencies", () => {
    it("enables dependencies first and disables dependents first", async () => {
        const order: string[] = [];
        class Database extends Plugin {
            onEnable() { order.push("db:enable"); }
            onDisable() { order.push("db:disable"); }
        }
        class Web extends Plugin {
            readonly depends = [Database];
            onEnable() { order.push("web:enable"); }
            onDisable() { order.push("web:disable"); }
        }
        const { app } = appWith([Web, Database, { name: "last", onEnable: () => { order.push("last:enable"); } }]);
        await app.initialize();
        await app.stop();
        expect(order).toEqual(["db:enable", "web:enable", "last:enable", "web:disable", "db:disable"]);
    });

    it("rejects missing, circular, and self dependencies at startup", () => {
        expect(() => appWith([{ depends: ["ghost"] }])).toThrow('depends on missing plugin "ghost"');
        expect(() => appWith([{ name: "a", depends: ["b"] }, { name: "b", depends: ["a"] }])).toThrow("Circular plugin dependency: a -> b -> a");
        expect(() => appWith([{ name: "a", depends: ["a"] }])).toThrow("cannot depend on itself");
    });

    it("skips plugins whose dependency did not enable", async () => {
        const web = vi.fn();
        const { app, logger } = appWith([
            { name: "db", isolate: true, onEnable: () => { throw new Error("offline"); } },
            { name: "web", depends: ["db"], onEnable: web }
        ]);
        await app.initialize();
        expect(web).not.toHaveBeenCalled();
        expect(app.plugins.list().map(info => info.state)).toEqual(["failed", "disabled"]);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('"web" was not enabled because "db" is failed'));
        await app.stop();
    });
});

describe("soft dependencies", () => {
    it("enables soft dependencies first and disables them last when they are registered", async () => {
        const order: string[] = [];
        class Analytics extends Plugin {
            onEnable() { order.push("analytics:enable"); }
            onDisable() { order.push("analytics:disable"); }
        }
        class Shop extends Plugin {
            readonly softDepends = [Analytics];
            onEnable() { order.push("shop:enable"); }
            onDisable() { order.push("shop:disable"); }
        }
        const { app } = appWith([Shop, Analytics]);
        expect(app.plugins.list().map(info => [info.name, info.depends, info.softDepends])).toEqual([["Analytics", [], []], ["Shop", [], ["Analytics"]]]);
        await app.initialize();
        await app.stop();
        expect(order).toEqual(["analytics:enable", "shop:enable", "shop:disable", "analytics:disable"]);
    });

    it("ignores soft dependencies that are not registered", async () => {
        class Ghost extends Plugin {}
        const { app, logger } = appWith([{ name: "shop", softDepends: ["ghost", Ghost] }]);
        expect(app.plugins.list()[0].softDepends).toEqual([]);
        await app.initialize();
        expect(app.plugins.isEnabled("shop")).toBe(true);
        expect(logger.warn).not.toHaveBeenCalled();
        await app.stop();
    });

    it("neither requires nor cascades to the plugin that soft-depends on them", async () => {
        const { app } = appWith([
            { name: "analytics", isolate: true, onEnable: () => { throw new Error("offline"); } },
            { name: "search" },
            { name: "shop", softDepends: ["analytics", "search"] }
        ]);
        await app.initialize();
        expect(app.plugins.list().map(info => [info.name, info.state])).toEqual([["analytics", "failed"], ["search", "enabled"], ["shop", "enabled"]]);
        expect(await app.plugins.disable("search")).toEqual(["search"]);
        expect(app.plugins.isEnabled("shop")).toBe(true);
        await app.plugins.disable("shop");
        await app.plugins.enable("shop");
        expect(app.plugins.isEnabled("shop")).toBe(true);
        await app.stop();
    });

    it("treats a plugin listed in both depends and softDepends as a hard dependency", async () => {
        const { app } = appWith([{ name: "shop", depends: ["analytics"], softDepends: ["analytics"] }, { name: "analytics" }]);
        expect(app.plugins.list()[1]).toMatchObject({ name: "shop", depends: ["analytics"], softDepends: [] });
        await app.initialize();
        expect(await app.plugins.disable("analytics")).toEqual(["shop", "analytics"]);
        await app.stop();
    });

    it("drops a soft dependency that would close a cycle and warns", async () => {
        const order: string[] = [];
        const enable = (name: string) => () => { order.push(name); };
        const { app, logger } = appWith([
            { name: "a", softDepends: ["b"], onEnable: enable("a") },
            { name: "b", softDepends: ["a"], onEnable: enable("b") },
            { name: "c", depends: ["d"], onEnable: enable("c") },
            { name: "d", softDepends: ["c"], onEnable: enable("d") }
        ]);
        await app.initialize();
        expect(order).toEqual(["b", "a", "d", "c"]);
        expect(logger.warn).toHaveBeenCalledTimes(2);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('"b" soft-depends on "a"'));
        await app.stop();
    });

    it("rejects a plugin that soft-depends on itself", () => {
        expect(() => appWith([{ name: "shop", softDepends: ["shop"] }])).toThrow("cannot depend on itself");
    });
});

describe("runtime enable and disable", () => {
    it("takes a plugin out of service and restores it", async () => {
        const seen: string[] = [];
        const ran = vi.fn();
        class Support extends Plugin {
            onEnable() { seen.push("enable"); }
            prefix() { seen.push("prefix"); }
            postfix() { seen.push("postfix"); }
            onDisable() { seen.push("disable"); }
        }
        PluginModule({ commands: [command("help")], components: [button("own", ran)] })(Support);
        const { app, client } = appWith([Support]);
        await app.initialize();
        expect(app.getCommandManifest().global.map(data => data.name)).toEqual(["help"]);
        await click(client, "own");

        expect(await app.plugins.disable(Support)).toEqual(["Support"]);
        expect(app.plugins.isEnabled(Support)).toBe(false);
        const rejected = await click(client, "own");
        expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ content: "This feature is currently disabled." }));
        expect(ran).toHaveBeenCalledOnce();
        expect(app.getCommandManifest().global).toEqual([]);

        await app.plugins.enable(Support);
        await click(client, "own");
        expect(ran).toHaveBeenCalledTimes(2);
        expect(app.getCommandManifest().global).toHaveLength(1);
        expect(seen).toEqual(["enable", "prefix", "postfix", "disable", "enable", "prefix", "postfix"]);
        await app.stop();
    });

    it("stops global observers and event handlers while disabled", async () => {
        const handled = vi.fn();
        const prefix = vi.fn();
        class Watcher extends Plugin { ready() { handled(); } }
        decorateMethod(Watcher, "ready", EventHandler("clientReady"));
        PluginModule()(Watcher);
        const { app, client } = appWith([Watcher, { name: "observer", prefix }], [button("any")]);
        await app.initialize();
        client.emit("clientReady", client as any);
        await app.plugins.disable("observer");
        await click(client, "any");
        await app.plugins.disable(Watcher);
        client.emit("clientReady", client as any);
        expect(handled).toHaveBeenCalledOnce();
        expect(prefix).not.toHaveBeenCalled();
        await app.plugins.enable(Watcher);
        client.emit("clientReady", client as any);
        expect(handled).toHaveBeenCalledTimes(2);
        await app.stop();
    });

    it("disables dependents first and requires dependencies to be enabled", async () => {
        class Database extends Plugin {}
        class Web extends Plugin { readonly depends = [Database]; }
        const { app } = appWith([Database, Web]);
        await app.initialize();
        expect(await app.plugins.disable(Database)).toEqual(["Web", "Database"]);
        await expect(app.plugins.enable(Web)).rejects.toThrow('requires "Database" to be enabled first');
        await app.plugins.enable(Database);
        await app.plugins.enable(Web);
        expect(app.plugins.list().map(info => info.state)).toEqual(["enabled", "enabled"]);
        expect(await app.plugins.disable(Web)).toEqual(["Web"]);
        expect(await app.plugins.disable(Web)).toEqual([]);
        await app.stop();
    });

    it("rejects unknown plugins and still disables when onDisable fails", async () => {
        const { app } = appWith([{ name: "fragile", onDisable: () => { throw new Error("bad cleanup"); } }]);
        await expect(app.plugins.disable("nope")).rejects.toThrow('Unknown plugin "nope"');
        await expect(app.plugins.disable("fragile")).rejects.toThrow('Disabling plugin "fragile" failed');
        expect(app.plugins.isEnabled("fragile")).toBe(false);
        await app.stop();
    });

    it("runs each hook once when enable or disable is called concurrently", async () => {
        const order: string[] = [];
        class Slow extends Plugin {
            async onEnable() { order.push("enable"); await sleep(10); }
            async onDisable() { order.push("disable"); await sleep(10); }
        }
        const { app } = appWith([Slow]);
        await app.initialize();
        const disabled = await Promise.all([app.plugins.disable(Slow), app.plugins.disable(Slow)]);
        expect(disabled).toEqual([["Slow"], []]);
        await Promise.all([app.plugins.enable(Slow), app.plugins.enable(Slow)]);
        expect(order).toEqual(["enable", "disable", "enable"]);
        expect(app.plugins.isEnabled(Slow)).toBe(true);
        await app.stop();
    });

    it("shares the outcome of an enable in progress", async () => {
        let attempts = 0;
        class Flaky extends Plugin {
            readonly isolate = true;
            async onEnable() { attempts++; await sleep(10); throw new Error("down"); }
        }
        const { app, logger } = appWith([Flaky]);
        await app.initialize();
        expect(logger.error).toHaveBeenCalled();
        const results = await Promise.allSettled([app.plugins.enable(Flaky), app.plugins.enable(Flaky)]);
        expect(results.map(result => result.status)).toEqual(["rejected", "rejected"]);
        expect(attempts).toBe(2);
        await app.stop();
    });

    it("lets a handler disable its own plugin without waiting for itself", async () => {
        const postfix = vi.fn();
        class Admin extends Plugin { postfix() { postfix(); } }
        // The handler runs later, so it can refer to the application created below.
        PluginModule({ components: [button("self", () => created.app.plugins.disable(Admin))] })(Admin);
        const created = appWith([Admin]);
        await created.app.initialize();
        await click(created.client, "self");
        expect(created.app.plugins.isEnabled(Admin)).toBe(false);
        expect(postfix).not.toHaveBeenCalled();
        await created.app.stop();
    });
});

describe("plugin hook safety", () => {
    it("wraps hook failures in a PluginError that names the plugin", async () => {
        const onError = vi.fn();
        const { app, client, logger } = appWith([{ name: "wrap", prefix: () => { throw new Error("nope"); }, onError }], [button("a")]);
        await click(client, "a");
        await app.stop();
        const error = onError.mock.calls[0][0] as PluginError;
        expect(error).toBeInstanceOf(PluginError);
        expect(error).toMatchObject({ plugin: "wrap", hook: "prefix", message: 'Plugin "wrap" failed in prefix: nope' });
        expect((error.cause as Error).message).toBe("nope");
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("Caused by: Error: nope"));
    });

    it("fails a hook that exceeds its timeout", async () => {
        const hang = new Promise<void>(() => {});
        const ran = vi.fn();
        const onError = vi.fn();
        const { app, client } = appWith([{ name: "slow", timeout: 20, prefix: () => hang, onError }], [button("a", ran)]);
        await click(client, "a");
        await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
        expect(onError.mock.calls[0][0]).toMatchObject({ plugin: "slow", hook: "prefix", message: 'Plugin "slow" timed out in prefix after 20ms.' });
        expect(ran).not.toHaveBeenCalled();
        await app.stop();
    });

    it("applies the application timeout unless the plugin overrides it", async () => {
        const ran = vi.fn();
        const onError = vi.fn();
        const slow = async () => { await sleep(40); };
        const { app, client } = appWith([
            { name: "limited", prefix: slow, onError },
            { name: "unlimited", timeout: 0, prefix: slow }
        ], [button("a", ran)], [], { pluginTimeout: 10 });
        await click(client, "a");
        await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
        expect(onError.mock.calls[0][0]).toMatchObject({ plugin: "limited", hook: "prefix" });
        expect(ran).not.toHaveBeenCalled();
        await app.stop();
    });

    it("fails initialization when onEnable fails, then releases the plugin", async () => {
        const order: string[] = [];
        const { app } = appWith([
            { name: "good", onEnable: () => { order.push("good:enable"); }, onDisable: () => { order.push("good:disable"); } },
            { name: "bad", onEnable: () => { throw new Error("no config"); }, onDisable: () => { order.push("bad:disable"); } }
        ]);
        await expect(app.initialize()).rejects.toThrow('Plugin "bad" failed in onEnable: no config');
        expect(app.plugins.list().map(info => info.state)).toEqual(["enabled", "failed"]);
        await app.stop();
        expect(order).toEqual(["good:enable", "bad:disable", "good:disable"]);
    });

    it("isolates a plugin whose onEnable fails and lets it be enabled again", async () => {
        const ran = vi.fn();
        let broken = true;
        class Risky extends Plugin {
            readonly isolate = true;
            onEnable() { if (broken) throw new Error("no config"); }
        }
        PluginModule({ commands: [command("risky")], components: [button("risky", ran)] })(Risky);
        const other = vi.fn();
        const { app, client, logger } = appWith([Risky, { name: "other", onEnable: other }]);
        await app.initialize();
        expect(app.plugins.list().map(info => info.state)).toEqual(["failed", "enabled"]);
        expect(other).toHaveBeenCalledOnce();
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Plugin "Risky" failed in onEnable'));
        expect(app.getCommandManifest().global).toEqual([]);
        const rejected = await click(client, "risky");
        expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ content: "This feature is currently disabled." }));

        broken = false;
        await app.plugins.enable(Risky);
        expect(app.plugins.isEnabled(Risky)).toBe(true);
        expect(app.getCommandManifest().global).toHaveLength(1);
        await click(client, "risky");
        expect(ran).toHaveBeenCalledOnce();
        await app.stop();
    });
});
