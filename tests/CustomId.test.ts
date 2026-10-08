import { ButtonStyle } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { Button, CustomId, CustomIdInjection, Run } from "../src";
import { createApp, interaction } from "./helpers";

function button(Handler: any, id: string) {
    Button({ customId: id, label: "Close", style: ButtonStyle.Primary })(Handler);
    Run(Handler.prototype, "run", Object.getOwnPropertyDescriptor(Handler.prototype, "run")!);
}

describe("custom ID patterns", () => {
    it("captures and injects named parameters", async () => {
        const seen = vi.fn();
        class Example { constructor(_itr: unknown, readonly ticket: string) {} run() { seen(this.ticket); } }
        button(Example, "ticket:close");
        CustomId("ticket:close:{ticketId}")(Example);
        CustomIdInjection("ticketId")(Example, undefined, 1);
        const { client } = createApp([], [Example]);
        client.emit("interactionCreate", interaction("button", { customId: "ticket:close:123" }));
        await vi.waitFor(() => expect(seen).toHaveBeenCalledWith("123"));
    });

    it("prefers exact routes over parameterized routes", async () => {
        const seen: string[] = [];
        class Dynamic { run() { seen.push("dynamic"); } }
        class Exact { run() { seen.push("exact"); } }
        button(Dynamic, "ticket:close");
        CustomId("ticket:close:{id}")(Dynamic);
        button(Exact, "ticket:close:all");
        const { client } = createApp([], [Dynamic, Exact]);
        client.emit("interactionCreate", interaction("button", { customId: "ticket:close:all" }));
        await vi.waitFor(() => expect(seen).toEqual(["exact"]));
    });

    it("rejects overlapping patterns at startup", () => {
        class First { run() {} }
        class Second { run() {} }
        button(First, "first"); button(Second, "second");
        CustomId("ticket:{action}:123")(First);
        CustomId("ticket:close:{id}")(Second);
        expect(() => createApp([], [First, Second])).toThrow("Ambiguous");
    });

    it("rejects undeclared injection names", () => {
        class Example { run() {} }
        button(Example, "example");
        CustomId("ticket:close:{id}")(Example);
        CustomIdInjection("missing")(Example, undefined, 0);
        expect(() => createApp([], [Example])).toThrow("unknown custom ID parameter");
    });
});
