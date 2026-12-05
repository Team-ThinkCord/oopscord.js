import { ButtonStyle, Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { Button, Cooldown, Plugin, Run } from "../src";
import { decorateMethod, createApp, interaction } from "./helpers";

function handler(callback: () => unknown) {
    class Example { run() { return callback(); } }
    Button({ customId: "example", label: "Example", style: ButtonStyle.Primary })(Example);
    decorateMethod(Example, "run", Run);
    return Example;
}

describe("plugin lifecycle", () => {
    it("does not consume cooldown when a before hook rejects a request", async () => {
        const called = vi.fn();
        const Example = handler(called);
        Cooldown(60_000)(Example);
        const prefix = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
        const { app, client } = createApp([], [Example], [], {}, { plugins: [{ prefix }] });
        const reply = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("button", { customId: "example", reply }));
        await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce());
        client.emit("interactionCreate", interaction("button", { customId: "example", reply }));
        await vi.waitFor(() => expect(called).toHaveBeenCalledOnce());
        await app.stop();
    });

    it("initializes once and surrounds execution with awaited hooks", async () => {
        const order: string[] = [];
        class ExamplePlugin extends Plugin {
            async onEnable() { order.push("enable"); }
            async prefix() { order.push("prefix"); }
            async postfix() { order.push("postfix"); }
            async onDisable() { order.push("disable"); }
        }
        const { app, client } = createApp([], [handler(() => order.push("run"))], [], {}, { plugins: [new ExamplePlugin()] });
        await Promise.all([app.initialize(), app.initialize()]);
        client.emit("interactionCreate", interaction("button", { customId: "example" }));
        await vi.waitFor(() => expect(order).toEqual(["enable", "prefix", "run", "postfix"]));
        await app.stop();
        expect(order).toEqual(["enable", "prefix", "run", "postfix", "disable"]);
    });

    it("reports handler errors and isolates errors in error hooks", async () => {
        const onError = vi.fn().mockRejectedValue(new Error("plugin failed"));
        const { app, client, logger } = createApp([], [handler(() => { throw new Error("handler failed"); })], [], {}, { plugins: [{ onError }] });
        client.emit("interactionCreate", interaction("button", { customId: "example", reply: vi.fn().mockResolvedValue(undefined) }));
        await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
        await app.stop();
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("plugin failed"));
    });

    it("allows a before hook to prevent execution", async () => {
        const called = vi.fn();
        const { app, client } = createApp([], [handler(called)], [], {}, { plugins: [{ prefix: async () => false }] });
        const reply = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("button", { customId: "example", reply }));
        await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce());
        expect(called).not.toHaveBeenCalled();
        await app.stop();
    });

    it("drains pending execution before stopping plugins and is idempotent", async () => {
        let finish!: () => void;
        const pending = new Promise<void>(resolve => { finish = resolve; });
        const called = vi.fn(() => pending);
        const onDisable = vi.fn();
        const destroy = vi.spyOn(Client.prototype, "destroy").mockResolvedValue(undefined);
        const { app, client } = createApp([], [handler(called)], [], {}, { plugins: [{ onDisable }] });
        client.emit("interactionCreate", interaction("button", { customId: "example" }));
        await vi.waitFor(() => expect(called).toHaveBeenCalledOnce());
        const stopping = app.stop();
        expect(client.listenerCount("interactionCreate")).toBe(0);
        expect(onDisable).not.toHaveBeenCalled();
        finish();
        await stopping;
        await app.stop();
        expect(onDisable).toHaveBeenCalledOnce();
        expect(destroy).toHaveBeenCalledOnce();
        await expect(app.initialize()).rejects.toThrow("stopped");
    });

    it("destroys the client even when a stop hook fails", async () => {
        const destroy = vi.spyOn(Client.prototype, "destroy").mockResolvedValue(undefined);
        const { app } = createApp([], [], [], {}, { plugins: [{ onDisable: async () => { throw new Error("stop failed"); } }] });
        await app.initialize();
        await expect(app.stop()).rejects.toThrow("shutdown failed");
        expect(destroy).toHaveBeenCalledOnce();
    });
});
