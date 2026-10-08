import { CommandInteractionOptionResolver } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { Autocomplete, Command, Interaction, Run, StringOption } from "../src";
import { createApp, interaction } from "./helpers";

describe("autocomplete", () => {
    it("awaits choices from the option handler and injects the interaction", async () => {
        class Example {
            constructor(readonly itr: any) {}
            run() {}
            async complete() { return [{ name: this.itr.options.getFocused(), value: "chosen" }]; }
        }
        Command({ name: "search", description: "Search" })(Example);
        StringOption({ name: "query", description: "Query", autocomplete: true })(Example);
        Interaction(Example, undefined, 0);
        Run(Example.prototype, "run", Object.getOwnPropertyDescriptor(Example.prototype, "run")!);
        Autocomplete("query")(Example.prototype, "complete", Object.getOwnPropertyDescriptor(Example.prototype, "complete")!);
        const { client } = createApp([Example]);
        const respond = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("autocomplete", { commandName: "search", options: new CommandInteractionOptionResolver(client, [{ name: "query", type: 3, value: "hello", focused: true }]), respond }));
        await vi.waitFor(() => expect(respond).toHaveBeenCalledWith([{ name: "hello", value: "chosen" }]));
    });

    it("responds with empty choices when a completion handler fails", async () => {
        class Example { run() {} async complete() { throw new Error("completion failed"); } }
        Command({ name: "search", description: "Search" })(Example);
        StringOption({ name: "query", description: "Query", autocomplete: true })(Example);
        Run(Example.prototype, "run", Object.getOwnPropertyDescriptor(Example.prototype, "run")!);
        Autocomplete("query")(Example.prototype, "complete", Object.getOwnPropertyDescriptor(Example.prototype, "complete")!);
        const { client, logger } = createApp([Example]);
        const respond = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("autocomplete", { commandName: "search", options: new CommandInteractionOptionResolver(client, [{ name: "query", type: 3, value: "hello", focused: true }]), respond }));
        await vi.waitFor(() => expect(respond).toHaveBeenCalledWith([]));
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("completion failed"));
    });

    it("rejects autocomplete flags with no handler", () => {
        class Example { run() {} }
        Command({ name: "search", description: "Search" })(Example);
        StringOption({ name: "query", description: "Query", autocomplete: true })(Example);
        Run(Example.prototype, "run", Object.getOwnPropertyDescriptor(Example.prototype, "run")!);
        expect(() => createApp([Example])).toThrow("missing @Autocomplete");
    });
});
