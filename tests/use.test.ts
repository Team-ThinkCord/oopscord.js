import { ButtonStyle } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { Button, EventHandler, Interaction, Plugin, PluginModule, Run, Use } from "../src";
import { appWith, click, decorateMethod } from "./helpers";

class Support extends Plugin {
    greet() { return "hello"; }
}

function register(constructor: any, customId: string) {
    Button({ customId, label: customId, style: ButtonStyle.Primary })(constructor);
    decorateMethod(constructor, "run", Run);
    return constructor;
}

describe("@Use in interaction handlers", () => {
    it("injects the registered plugin, whether it was given as a class or an instance", async () => {
        const seen: Support[] = [];
        class Greeter {
            @Use(Support) support!: Support;
            run() { seen.push(this.support); }
        }
        register(Greeter, "greet");
        for (const plugin of [Support, new Support()]) {
            const { app, client } = appWith([plugin], [Greeter]);
            await click(client, "greet");
            expect(seen.at(-1)).toBeInstanceOf(Support);
            expect(seen.at(-1)).toBe(app.plugins.get(Support));
            await app.stop();
        }
        expect(seen).toHaveLength(2);
    });

    it("accepts an arrow function so a plugin and the handler it owns can refer to each other", async () => {
        const seen: unknown[] = [];
        class Ticket {
            @Use(() => Desk) desk!: Desk;
            run() { seen.push(this.desk.open()); }
        }
        register(Ticket, "ticket");
        @PluginModule({ components: [Ticket] })
        class Desk extends Plugin { open() { return "opened"; } }
        const { app, client } = appWith([Desk]);
        await click(client, "ticket");
        await app.stop();
        expect(seen).toEqual(["opened"]);
    });

    it("rejects the interaction while the plugin is disabled", async () => {
        const seen: unknown[] = [];
        class Greeter {
            @Use(Support) support!: Support;
            run() { seen.push(this.support.greet()); }
        }
        register(Greeter, "greet");
        const { app, client } = appWith([Support], [Greeter]);
        await app.initialize();
        await app.plugins.disable(Support);
        const rejected = await click(client, "greet");
        expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ content: "This feature is currently disabled." }));
        expect(seen).toEqual([]);
        await app.plugins.enable(Support);
        await click(client, "greet");
        expect(seen).toEqual(["hello"]);
        await app.stop();
    });

    it("fails at startup when the plugin is not registered", () => {
        class Greeter {
            @Use(Support) support!: Support;
            run() {}
        }
        register(Greeter, "greet");
        expect(() => appWith([], [Greeter])).toThrow("Greeter: @Use(Support) requires that plugin to be registered");
    });

    it("keeps the field types honest", () => {
        class Fields {
            @Use(Support) exact!: Support;
            @Use(Support) nullable!: Support | null;
            @Use(Support) base!: Plugin;
            // @ts-expect-error the field type cannot hold a Support
            @Use(Support) wrong!: string;
        }
        expect(Fields).toBeDefined();
    });
});

describe("@Use in plugins", () => {
    it("injects the plugin before onEnable and enables it first", async () => {
        const order: string[] = [];
        class Database extends Plugin {
            onEnable() { order.push("db:enable"); }
            onDisable() { order.push("db:disable"); }
        }
        class Web extends Plugin {
            @Use(Database) db!: Database;
            onEnable() { order.push("web:enable:" + (this.db instanceof Database)); }
            onDisable() { order.push("web:disable"); }
        }
        const { app } = appWith([Web, Database]);
        expect(app.plugins.list()[1]).toMatchObject({ name: "Web", depends: ["Database"] });
        await app.initialize();
        expect(await app.plugins.disable(Database)).toEqual(["Web", "Database"]);
        expect(order).toEqual(["db:enable", "web:enable:true", "web:disable", "db:disable"]);
        await app.stop();
    });

    it("injects into plugin instances created by the caller", async () => {
        class Web extends Plugin {
            @Use(Support) support!: Support;
        }
        const web = new Web();
        const { app } = appWith([web, Support]);
        expect(web.support).toBe(app.plugins.get(Support));
        await app.stop();
    });

    it("rejects unregistered, circular, and self uses", () => {
        class Web extends Plugin {
            @Use(Support) support!: Support;
        }
        expect(() => appWith([Web])).toThrow('Plugin "Web" depends on missing plugin "Support"');

        class First extends Plugin {
            @Use(() => Second) second!: Plugin;
        }
        class Second extends Plugin {
            @Use(First) first!: First;
        }
        expect(() => appWith([First, Second])).toThrow("Circular plugin dependency: First -> Second -> First");

        class Loner extends Plugin {
            @Use(() => Loner) self!: Loner;
        }
        expect(() => appWith([Loner])).toThrow("cannot depend on itself");
    });
});

describe("@Use in listeners", () => {
    it("injects the plugin and runs event handlers only while it is enabled", async () => {
        const seen: unknown[] = [];
        class Watcher {
            @Use(Support) support!: Support;
            ready() { seen.push(this.support); }
        }
        decorateMethod(Watcher, "ready", EventHandler("clientReady"));
        const { app, client } = appWith([Support], [], [], {}, { listeners: [Watcher] });
        await app.initialize();
        client.emit("clientReady", client as any);
        expect(seen).toEqual([app.plugins.get(Support)]);
        await app.plugins.disable(Support);
        client.emit("clientReady", client as any);
        expect(seen).toHaveLength(1);
        await app.plugins.enable(Support);
        client.emit("clientReady", client as any);
        expect(seen).toHaveLength(2);
        await app.stop();
    });

    it("rejects an unregistered plugin and injections that listeners cannot receive", () => {
        class Needy {
            @Use(Support) support!: Support;
            ready() {}
        }
        expect(() => appWith([], [], [], {}, { listeners: [Needy] })).toThrow("Needy: @Use(Support) requires that plugin to be registered");

        class Confused {
            @Interaction interaction!: unknown;
            ready() {}
        }
        expect(() => appWith([], [], [], {}, { listeners: [Confused] })).toThrow("Confused: only @Use can be injected into this class");
    });
});

describe("@Use with any class", () => {
    it("shares one instance, created with the client and logger when the application is created", async () => {
        const created: unknown[][] = [];
        class Store {
            readonly args: unknown[];
            constructor(...args: unknown[]) { this.args = args; created.push(args); }
        }
        const seen: Store[] = [];
        class First {
            @Use(Store) store!: Store;
            run() { seen.push(this.store); }
        }
        class Second {
            @Use(Store) store!: Store;
            run() { seen.push(this.store); }
        }
        register(First, "first");
        register(Second, "second");
        const { app, client, logger } = appWith([], [First, Second]);
        expect(created).toHaveLength(1);
        expect(created[0][0]).toBe(client);
        (created[0][1] as typeof logger).info("hello");
        expect(logger.info).toHaveBeenCalledWith("hello");
        await click(client, "first");
        await click(client, "first");
        await click(client, "second");
        await app.stop();
        expect(seen).toHaveLength(3);
        expect(new Set(seen).size).toBe(1);
        expect(created).toHaveLength(1);
    });

    it("injects the classes into each other, into plugins, and into listeners", async () => {
        class Tickets {
            @Use(() => Audit) audit!: Audit;
        }
        class Audit {
            @Use(Tickets) tickets!: Tickets;
        }
        class Web extends Plugin {
            @Use(Tickets) tickets!: Tickets;
        }
        const heard: unknown[] = [];
        class Watcher {
            @Use(Audit) audit!: Audit;
            ready() { heard.push(this.audit); }
        }
        decorateMethod(Watcher, "ready", EventHandler("clientReady"));
        const web = new Web();
        const { app, client } = appWith([web], [], [], {}, { listeners: [Watcher] });
        await app.initialize();
        client.emit("clientReady", client as any);
        const audit = heard[0] as Audit;
        expect(audit.tickets.audit).toBe(audit);
        expect(web.tickets).toBe(audit.tickets);
        await app.stop();
    });

    it("does not make a plugin depend on a plain class", async () => {
        class Store {}
        class Web extends Plugin {
            @Use(Store) store!: Store;
        }
        const web = new Web();
        const { app } = appWith([web]);
        expect(web.store).toBeInstanceOf(Store);
        expect(app.plugins.list()[0].depends).toEqual([]);
        await app.stop();
    });

    it("injects the registered plugin rather than a copy, even when the class is not a Plugin", async () => {
        class Duck { prefix() {} }
        const seen: unknown[] = [];
        class Quacker {
            @Use(Duck) duck!: Duck;
            run() { seen.push(this.duck); }
        }
        register(Quacker, "quack");
        const { app, client } = appWith([Duck], [Quacker]);
        await click(client, "quack");
        await app.stop();
        expect(seen).toEqual([app.plugins.get(Duck)]);
    });

    it("fails at startup when a used class cannot be created or injects anything but @Use", () => {
        class Broken {
            constructor() { throw new Error("no connection"); }
        }
        class NeedsBroken {
            @Use(Broken) broken!: Broken;
            run() {}
        }
        register(NeedsBroken, "broken");
        expect(() => appWith([], [NeedsBroken])).toThrow("no connection");

        class Confused {
            @Interaction interaction!: unknown;
        }
        class NeedsConfused {
            @Use(Confused) confused!: Confused;
            run() {}
        }
        register(NeedsConfused, "confused");
        expect(() => appWith([], [NeedsConfused])).toThrow("Confused: only @Use can be injected into this class");
    });

    it("keeps the field types honest", () => {
        class Store { get() { return 1; } }
        class Fields {
            @Use(Store) exact!: Store;
            @Use(Store) nullable!: Store | undefined;
            @Use(Store) base!: object;
            // @ts-expect-error the field type cannot hold a Store
            @Use(Store) wrong!: string;
        }
        expect(Fields).toBeDefined();
    });
});

describe("supports", () => {
    it("registers classes and ready instances in the module, shared and found through a base class", async () => {
        const created: unknown[][] = [];
        class Mailer { constructor(...args: unknown[]) { created.push(args); } }
        abstract class Database { abstract url(): string; }
        class Postgres extends Database {
            constructor(readonly connection: string) { super(); }
            url() { return this.connection; }
        }
        const postgres = new Postgres("postgres://db");
        const seen: unknown[] = [];
        class Reporter {
            @Use(Mailer) mailer!: Mailer;
            @Use(Database) database!: Database;
            run() { seen.push(this.mailer, this.database); }
        }
        register(Reporter, "report");
        const { app, client } = appWith([], [Reporter], [], {}, { supports: [Mailer, postgres] });
        expect(created).toHaveLength(1);
        expect(created[0][0]).toBe(client);
        await click(client, "report");
        await click(client, "report");
        await app.stop();
        expect(created).toHaveLength(1);
        expect(seen[0]).toBeInstanceOf(Mailer);
        expect(seen[0]).toBe(seen[2]);
        expect(seen[1]).toBe(postgres);
    });

    it("injects the @Use fields of a registered instance", async () => {
        class Cache {
            @Use(Support) support!: Support;
        }
        const cache = new Cache();
        const { app } = appWith([Support], [], [], {}, { supports: [cache] });
        expect(cache.support).toBe(app.plugins.get(Support));
        await app.stop();
    });

    it("lets a plugin provide supports that are available only while it is enabled", async () => {
        class Mailer {}
        const seen: unknown[] = [];
        class Sender {
            @Use(Mailer) mailer!: Mailer;
            run() { seen.push(this.mailer); }
        }
        register(Sender, "send");
        @PluginModule({ supports: [Mailer] })
        class Postal extends Plugin {}
        const { app, client } = appWith([Postal], [Sender]);
        await app.initialize();
        await click(client, "send");
        await app.plugins.disable(Postal);
        const rejected = await click(client, "send");
        expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ content: "This feature is currently disabled." }));
        expect(seen).toHaveLength(1);
        await app.plugins.enable(Postal);
        await click(client, "send");
        expect(seen).toHaveLength(2);
        expect(seen[1]).toBe(seen[0]);
        await app.stop();
    });

    it("makes a plugin that uses another plugin's support depend on it", async () => {
        class Mailer {}
        @PluginModule({ supports: [Mailer] })
        class Postal extends Plugin {
            @Use(Mailer) mailer!: Mailer;
        }
        class Newsletter extends Plugin {
            @Use(Mailer) mailer!: Mailer;
        }
        const postal = new Postal();
        const newsletter = new Newsletter();
        const { app } = appWith([newsletter, postal]);
        expect(app.plugins.list().map(info => [info.name, info.depends])).toEqual([["Postal", []], ["Newsletter", ["Postal"]]]);
        expect(newsletter.mailer).toBeInstanceOf(Mailer);
        expect(newsletter.mailer).toBe(postal.mailer);
        await app.initialize();
        expect(await app.plugins.disable(Postal)).toEqual(["Newsletter", "Postal"]);
        await app.stop();
    });

    it("runs a listener's event handlers only while the plugin providing its support is enabled", async () => {
        class Mailer {}
        const heard: unknown[] = [];
        class Watcher {
            @Use(Mailer) mailer!: Mailer;
            ready() { heard.push(this.mailer); }
        }
        decorateMethod(Watcher, "ready", EventHandler("clientReady"));
        @PluginModule({ supports: [Mailer] })
        class Postal extends Plugin {}
        const { app, client } = appWith([Postal], [], [], {}, { listeners: [Watcher] });
        await app.initialize();
        client.emit("clientReady", client as any);
        await app.plugins.disable(Postal);
        client.emit("clientReady", client as any);
        expect(heard).toHaveLength(1);
        await app.plugins.enable(Postal);
        client.emit("clientReady", client as any);
        expect(heard).toHaveLength(2);
        await app.stop();
    });

    it("rejects duplicate supports, plugins, and values that are not classes or objects", () => {
        class Mailer {}
        @PluginModule({ supports: [Mailer] })
        class Postal extends Plugin {}
        expect(() => appWith([], [], [], {}, { supports: [Mailer, new Mailer()] })).toThrow("Duplicate support: Mailer");
        expect(() => appWith([Postal], [], [], {}, { supports: [Mailer] })).toThrow("Duplicate support: Mailer");
        expect(() => appWith([], [], [], {}, { supports: [Support] })).toThrow("register plugins through the plugins option");
        expect(() => appWith([], [], [], {}, { supports: [42] })).toThrow("Supports must be classes or objects");
    });
});
