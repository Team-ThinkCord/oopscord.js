import { ButtonStyle, ChatInputCommandInteraction } from "discord.js";
import { CommandContext } from "huruhuru";
import { describe, expect, it, vi } from "vitest";
import { AddSubcommand, Autocomplete, Button, Command, Context, Interaction, Run, StringOption, Subcommand } from "../src";
import { decorateMethod, createApp, interaction, resolveOptions } from "./helpers";

function executable(handler: any) {
    decorateMethod(handler, "run", Run);
    return handler;
}

describe("huruhuru command contexts", () => {
    it("shares the original interaction and supports deferred replies with option injection", async () => {
        const contexts: CommandContext[] = [];
        class Example {
            @Interaction raw!: ChatInputCommandInteraction;
            @Context ctx!: CommandContext<ChatInputCommandInteraction>;
            @StringOption({ description: "Value" }) value!: string;

            async run() {
                contexts.push(this.ctx);
                expect(this.ctx.interaction).toBe(this.raw);
                await this.ctx.deferReply();
                expect(this.ctx.deferred).toBe(true);
                await this.ctx.editReply(this.value);
            }
        }
        Command({ name: "context", description: "Context" })(executable(Example));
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
        class Child {
            @Context ctx!: CommandContext;
            run() { contexts.push(this.ctx); }
        }
        Subcommand({ name: "child", description: "Child" })(executable(Child));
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
            @Context ctx!: CommandContext | undefined;
            @Interaction raw!: any;
            @StringOption({ description: "Query", autocomplete: true }) query!: string | null;
            run() {}
            complete() {
                expect(this.ctx).toBeUndefined();
                return [{ name: this.raw.options.getFocused(), value: "chosen" }];
            }
        }
        Command({ name: "search", description: "Search" })(executable(Example));
        decorateMethod(Example, "complete", Autocomplete("query"));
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
        class Example { @Context ctx!: CommandContext; run() {} }
        Button({ customId: "button", label: "Button", style: ButtonStyle.Primary })(executable(Example));
        expect(() => createApp([], [Example])).toThrow("@Context requires a slash command");
    });

    it("rejects conflicting injections on one property and static injections", () => {
        expect(() => {
            class Example { @Context @Interaction value!: unknown; }
            return Example;
        }).toThrow("Duplicate injection");
        expect(() => {
            class Example { @Context static value: unknown; }
            return Example;
        }).toThrow("instance field");
    });
});
