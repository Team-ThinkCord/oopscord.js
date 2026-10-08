import { ButtonStyle, Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { Button, Cooldown, Plugin, Run } from "../src";
import { createApp, interaction } from "./helpers";

function handler(callback: () => unknown) {
    class Example { run() { return callback(); } }
    Button({ customId: "example", label: "Example", style: ButtonStyle.Primary })(Example);
    Run(Example.prototype, "run", Object.getOwnPropertyDescriptor(Example.prototype, "run")!);
    return Example;
}

describe("plugin lifecycle", () => {
    it("does not consume cooldown when a before hook rejects a request", async () => {
        const called = vi.fn();
        const Example = handler(called);
        Cooldown(60_000)(Example);
        const onBeforeInteraction = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
        const { app, client } = createApp([], [Example], [], {}, { plugins: [{ onBeforeInteraction }] });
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
            async onInit() { order.push("init"); }
            async onBeforeInteraction() { order.push("before"); }
            async onAfterInteraction() { order.push("after"); }
            async onStop() { order.push("stop"); }
        }
        const { app, client } = createApp([], [handler(() => order.push("run"))], [], {}, { plugins: [new ExamplePlugin()] });
        await Promise.all([app.initialize(), app.initialize()]);
        client.emit("interactionCreate", interaction("button", { customId: "example" }));
        await vi.waitFor(() => expect(order).toEqual(["init", "before", "run", "after"]));
        await app.stop();
        expect(order).toEqual(["init", "before", "run", "after", "stop"]);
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
        const { app, client } = createApp([], [handler(called)], [], {}, { plugins: [{ onBeforeInteraction: async () => false }] });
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
        const onStop = vi.fn();
        const destroy = vi.spyOn(Client.prototype, "destroy").mockResolvedValue(undefined);
        const { app, client } = createApp([], [handler(called)], [], {}, { plugins: [{ onStop }] });
        client.emit("interactionCreate", interaction("button", { customId: "example" }));
        await vi.waitFor(() => expect(called).toHaveBeenCalledOnce());
        const stopping = app.stop();
        expect(client.listenerCount("interactionCreate")).toBe(0);
        expect(onStop).not.toHaveBeenCalled();
        finish();
        await stopping;
        await app.stop();
        expect(onStop).toHaveBeenCalledOnce();
        expect(destroy).toHaveBeenCalledOnce();
        await expect(app.initialize()).rejects.toThrow("stopped");
    });

    it("destroys the client even when a stop hook fails", async () => {
        const destroy = vi.spyOn(Client.prototype, "destroy").mockResolvedValue(undefined);
        const { app } = createApp([], [], [], {}, { plugins: [{ onStop: async () => { throw new Error("stop failed"); } }] });
        await app.initialize();
        await expect(app.stop()).rejects.toThrow("shutdown failed");
        expect(destroy).toHaveBeenCalledOnce();
    });
});
