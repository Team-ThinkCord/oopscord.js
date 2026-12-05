import { describe, expect, it, vi } from "vitest";
import { Autocomplete, Command, Interaction, Run, StringOption } from "../src";
import { decorateMethod, createApp, interaction, resolveOptions } from "./helpers";

describe("autocomplete", () => {
    it("awaits choices from the option handler and injects the interaction", async () => {
        class Example {
            @Interaction itr!: any;
            @StringOption({ description: "Query", autocomplete: true }) query!: string | null;
            run() {}
            async complete() { return [{ name: this.itr.options.getFocused(), value: "chosen" }]; }
        }
        Command({ name: "search", description: "Search" })(Example);
        decorateMethod(Example, "run", Run);
        decorateMethod(Example, "complete", Autocomplete("query"));
        const { client } = createApp([Example]);
        const respond = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("autocomplete", { commandName: "search", options: resolveOptions(client, [{ name: "query", type: 3, value: "hello", focused: true }]), respond }));
        await vi.waitFor(() => expect(respond).toHaveBeenCalledWith([{ name: "hello", value: "chosen" }]));
    });

    it("responds with empty choices when a completion handler fails", async () => {
        class Example {
            @StringOption({ description: "Query", autocomplete: true }) query!: string | null;
            run() {}
            async complete() { throw new Error("completion failed"); }
        }
        Command({ name: "search", description: "Search" })(Example);
        decorateMethod(Example, "run", Run);
        decorateMethod(Example, "complete", Autocomplete("query"));
        const { client, logger } = createApp([Example]);
        const respond = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("autocomplete", { commandName: "search", options: resolveOptions(client, [{ name: "query", type: 3, value: "hello", focused: true }]), respond }));
        await vi.waitFor(() => expect(respond).toHaveBeenCalledWith([]));
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("completion failed"));
    });

    it("rejects autocomplete flags with no handler", () => {
        class Example {
            @StringOption({ description: "Query", autocomplete: true }) query!: string | null;
            run() {}
        }
        Command({ name: "search", description: "Search" })(Example);
        decorateMethod(Example, "run", Run);
        expect(() => createApp([Example])).toThrow("missing @Autocomplete");
    });
});
