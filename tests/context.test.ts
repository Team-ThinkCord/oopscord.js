import { ButtonStyle, ChatInputCommandInteraction } from "discord.js";
import { CommandContext } from "huruhuru";
import { describe, expect, it, vi } from "vitest";
import { AddSubcommand, Autocomplete, Button, Command, Context, Interaction, Run, StringOption, StringOptionInjection, Subcommand } from "../src";
import { createApp, interaction, resolveOptions } from "./helpers";

function executable(handler: any) {
    Run(handler.prototype, "run", Object.getOwnPropertyDescriptor(handler.prototype, "run")!);
    return handler;
}

describe("huruhuru command contexts", () => {
    it("shares the original interaction and supports deferred replies with option injection", async () => {
        const contexts: CommandContext[] = [];
        class Example {
            constructor(readonly raw: ChatInputCommandInteraction, readonly ctx: CommandContext<ChatInputCommandInteraction>, readonly value: string) {}
            async run() {
                contexts.push(this.ctx);
                expect(this.ctx.interaction).toBe(this.raw);
                await this.ctx.deferReply();
                expect(this.ctx.deferred).toBe(true);
                await this.ctx.editReply(this.value);
            }
        }
        Command({ name: "context", description: "Context" })(executable(Example));
        StringOption({ name: "value", description: "Value" })(Example);
        Interaction(Example, undefined, 0);
        Context(Example, undefined, 1);
        StringOptionInjection("value")(Example, undefined, 2);
        const { app, client, logger } = createApp([Example]);
        const raw = interaction("chat", {
            token: "test-token", commandName: "context", deferred: false,
            options: resolveOptions(client, [{ name: "value", type: 3, value: "Done" }]),
            deferReply: vi.fn(async () => { raw.deferred = true; }),
            editReply: vi.fn().mockResolvedValue(undefined)
        });
        client.emit("interactionCreate", raw);
        await vi.waitFor(() => expect(raw.editReply).toHaveBeenCalledWith("Done"));
        expect(contexts[0]).toBeInstanceOf(CommandContext);
        expect(logger.error).not.toHaveBeenCalled();
        await app.stop();
    });

    it("creates independent contexts for subcommand invocations", async () => {
        const contexts: CommandContext[] = [];
        class Child { constructor(readonly ctx: CommandContext) {} run() { contexts.push(this.ctx); } }
        Subcommand({ name: "child", description: "Child" })(executable(Child));
        Context(Child, undefined, 0);
        class Parent {}
        Command({ name: "parent", description: "Parent" })(Parent);
        AddSubcommand(Child)(Parent);
        const { app, client } = createApp([Parent]);
        const requests = [1, 2].map(index => interaction("chat", {
            token: "token-" + index, commandName: "parent",
            options: resolveOptions(client, [{ name: "child", type: 1, options: [] }])
        }));
        for (const request of requests) client.emit("interactionCreate", request);
        await vi.waitFor(() => expect(contexts).toHaveLength(2));
        expect(contexts[0]).not.toBe(contexts[1]);
        expect(contexts.map(ctx => ctx.interaction)).toEqual(requests);
        await app.stop();
    });

    it("leaves context undefined during autocomplete while preserving raw interaction injection", async () => {
        class Example {
            constructor(readonly ctx: CommandContext | undefined, readonly raw: any) {}
            run() {}
            complete() {
                expect(this.ctx).toBeUndefined();
                return [{ name: this.raw.options.getFocused(), value: "chosen" }];
            }
        }
        Command({ name: "search", description: "Search" })(executable(Example));
        StringOption({ name: "query", description: "Query", autocomplete: true })(Example);
        Context(Example, undefined, 0);
        Interaction(Example, undefined, 1);
        Autocomplete("query")(Example.prototype, "complete", Object.getOwnPropertyDescriptor(Example.prototype, "complete")!);
        const { app, client, logger } = createApp([Example]);
        const respond = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("autocomplete", {
            commandName: "search", respond,
            options: resolveOptions(client, [{ name: "query", type: 3, value: "hello", focused: true }])
        }));
        await vi.waitFor(() => expect(respond).toHaveBeenCalledWith([{ name: "hello", value: "chosen" }]));
        expect(logger.error).not.toHaveBeenCalled();
        await app.stop();
    });

    it("rejects contexts on component handlers", () => {
        class Example { run() {} }
        Button({ customId: "button", label: "Button", style: ButtonStyle.Primary })(executable(Example));
        Context(Example, undefined, 0);
        expect(() => createApp([], [Example])).toThrow("@Context requires a slash command");
    });

    it("rejects conflicting injection indexes and repeated context injections", () => {
        class Example { run() {} }
        Command({ name: "context", description: "Context" })(executable(Example));
        Context(Example, undefined, 0);
        expect(() => Context(Example, undefined, 1)).toThrow("Duplicate @Context");
        Interaction(Example, undefined, 0);
        expect(() => createApp([Example])).toThrow("duplicate or invalid injection index");
        expect(() => Context(Example.prototype, "run", 0)).toThrow("constructor parameter");
    });
});
