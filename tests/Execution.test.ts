import { ButtonStyle } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { Button, Cooldown, Guard, Run } from "../src";
import { createApp, interaction } from "./helpers";

function button(Handler: any) {
    Button({ customId: "example", label: "Example", style: ButtonStyle.Primary })(Handler);
    Run(Handler.prototype, "run", Object.getOwnPropertyDescriptor(Handler.prototype, "run")!);
}

async function dispatch(client: any, user: string = "user") {
    const reply = vi.fn().mockResolvedValue(undefined);
    client.emit("interactionCreate", interaction("button", { customId: "example", user: { id: user }, reply }));
    await new Promise<void>(resolve => setImmediate(resolve));
    return reply;
}

describe("execution policies", () => {
    it("blocks construction and execution when an async guard denies access", async () => {
        const constructed = vi.fn();
        class Example { constructor() { constructed(); } run() {} }
        button(Example);
        Guard(async () => false)(Example);
        const { client } = createApp([], [Example]);
        const reply = await dispatch(client);
        expect(constructed).not.toHaveBeenCalled();
        expect(reply).toHaveBeenCalledWith(expect.objectContaining({ content: "You cannot use this interaction." }));
    });

    it("catches guard errors through the common error boundary", async () => {
        class Example { run() {} }
        button(Example);
        Guard(async () => { throw new Error("guard failed"); })(Example);
        const { client, logger } = createApp([], [Example]);
        await dispatch(client);
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("guard failed"));
    });

    it("limits each user independently and expires without timers", async () => {
        const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
        const called = vi.fn();
        class Example { run() { called(); } }
        button(Example); Cooldown(1000)(Example);
        const { client } = createApp([], [Example]);
        await dispatch(client, "first");
        expect(await dispatch(client, "first")).toHaveBeenCalledWith(expect.objectContaining({ content: "Try again in 1 seconds." }));
        await dispatch(client, "second");
        expect(called).toHaveBeenCalledTimes(2);
        clock.mockReturnValue(2001);
        await dispatch(client, "first");
        expect(called).toHaveBeenCalledTimes(3);
    });

    it("reserves cooldowns atomically for simultaneous dispatches", async () => {
        const called = vi.fn();
        class Example { run() { called(); } }
        button(Example); Guard(async () => true)(Example); Cooldown(1000, "global")(Example);
        const { client } = createApp([], [Example]);
        await Promise.all([dispatch(client, "first"), dispatch(client, "second")]);
        expect(called).toHaveBeenCalledOnce();
    });

    it("does not share cooldowns across application instances", async () => {
        const called = vi.fn();
        class Example { run() { called(); } }
        button(Example); Cooldown(1000)(Example);
        await dispatch(createApp([], [Example]).client);
        await dispatch(createApp([], [Example]).client);
        expect(called).toHaveBeenCalledTimes(2);
    });
});
