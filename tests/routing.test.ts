import { ApplicationCommandType, ButtonStyle, TextInputStyle } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { AddSubcommand, Button, Command, ContextMenu, IntegerOptionInjection, Interaction, Modal, ModalLabel, Private, Run, StringOption, StringOptionInjection, Subcommand, TextInputFieldInjection } from "../src";
import { createApp, interaction, resolveOptions } from "./helpers";

function run(constructor: any) {
    Run(constructor.prototype, "run", Object.getOwnPropertyDescriptor(constructor.prototype, "run")!);
    return constructor;
}

async function dispatch(client: any, itr: any) {
    client.emit("interactionCreate", itr);
    await new Promise<void>(resolve => setImmediate(resolve));
}

describe("interaction routing", () => {
    it("routes user and message context menus with identical names separately", async () => {
        const seen: string[] = [];
        class User { run() { seen.push("user"); } }
        class Message { run() { seen.push("message"); } }
        ContextMenu({ name: "Inspect", type: ApplicationCommandType.User })(run(User));
        ContextMenu({ name: "Inspect", type: ApplicationCommandType.Message })(run(Message));
        const { client } = createApp([User, Message]);
        await dispatch(client, interaction("context", { commandName: "Inspect", commandType: ApplicationCommandType.User }));
        await dispatch(client, interaction("context", { commandName: "Inspect", commandType: ApplicationCommandType.Message }));
        expect(seen).toEqual(["user", "message"]);
    });

    it("prefers matching guild commands and otherwise selects the global command", async () => {
        const seen: string[] = [];
        class PrivateCommand { run() { seen.push("private"); } }
        class GlobalCommand { run() { seen.push("global"); } }
        for (const Handler of [PrivateCommand, GlobalCommand]) Command({ name: "same", description: "Same" })(run(Handler));
        Private("guild-a")(PrivateCommand);
        const { client } = createApp([PrivateCommand, GlobalCommand]);
        for (const guildId of ["guild-b", "guild-a", null]) {
            await dispatch(client, interaction("chat", { commandName: "same", guildId, options: resolveOptions(client, []) }));
        }
        expect(seen).toEqual(["global", "private", "global"]);
    });

    it("injects sparse constructor arguments and preserves resolver method binding", async () => {
        let received: unknown;
        class Example { constructor(_unused: unknown, value: string) { received = value; } run() {} }
        Command({ name: "inject", description: "Inject" })(run(Example));
        StringOption({ name: "value", description: "Value" })(Example);
        StringOptionInjection("value")(Example, undefined, 1);
        const { client } = createApp([Example]);
        await dispatch(client, interaction("chat", { commandName: "inject", options: resolveOptions(client, [{ name: "value", type: 3, value: "OK" }]) }));
        expect(received).toBe("OK");
    });

    it("dispatches a subcommand without requiring a run method on its container", async () => {
        const called = vi.fn();
        class Child { run() { called(); } }
        Subcommand({ name: "child", description: "Child" })(run(Child));
        class Parent {}
        Command({ name: "parent", description: "Parent" })(Parent);
        AddSubcommand(Child)(Parent);
        const { client } = createApp([Parent]);
        await dispatch(client, interaction("chat", { commandName: "parent", options: resolveOptions(client, [{ name: "child", type: 1, options: [] }]) }));
        expect(called).toHaveBeenCalledOnce();
    });

    it("catches asynchronous failures and replies without leaking rejections", async () => {
        class Example { async run() { throw new Error("handler failed"); } }
        Button({ customId: "button", label: "Button", style: ButtonStyle.Primary })(run(Example));
        const { client, logger } = createApp([], [Example]);
        const reply = vi.fn().mockResolvedValue(undefined);
        await dispatch(client, interaction("button", { customId: "button", reply }));
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("handler failed"));
        expect(reply).toHaveBeenCalledOnce();
    });

    it("also catches failures while sending the error response", async () => {
        class Example { run() { throw new Error("handler failed"); } }
        Button({ customId: "button", label: "Button", style: ButtonStyle.Primary })(run(Example));
        const { client, logger } = createApp([], [Example]);
        await dispatch(client, interaction("button", { customId: "button", reply: vi.fn().mockRejectedValue(new Error("reply failed")) }));
        expect(logger.error).toHaveBeenCalledTimes(2);
    });

    it("injects modal text fields independently of the label ID", async () => {
        let received: unknown;
        class Example { constructor(_itr: unknown, text: string) { received = text; } run() {} }
        Modal({ customId: "modal", title: "Modal" })(run(Example));
        ModalLabel({ customId: "label", label: "Text", component: { type: "text_input", customId: "field", style: TextInputStyle.Short } })(Example);
        Interaction(Example, undefined, 0);
        TextInputFieldInjection("field")(Example, undefined, 1);
        const { client } = createApp([], [Example]);
        await dispatch(client, interaction("modal", { customId: "modal", fields: { getTextInputValue: () => "Submitted" } }));
        expect(received).toBe("Submitted");
    });
});

describe("startup validation", () => {
    it("rejects option injections with incompatible types", () => {
        class Example { run() {} }
        Command({ name: "example", description: "Example" })(run(Example));
        StringOption({ name: "value", description: "Value" })(Example);
        IntegerOptionInjection("value")(Example, undefined, 0);
        expect(() => createApp([Example])).toThrow("option injection type mismatch");
    });

    it("rejects missing run methods", () => {
        class Example {}
        Command({ name: "example", description: "Example" })(Example);
        expect(() => createApp([Example])).toThrow("@Run");
    });

    it("rejects duplicate commands and component IDs", () => {
        class First { run() {} }
        class Second { run() {} }
        for (const Handler of [First, Second]) Command({ name: "same", description: "Same" })(run(Handler));
        expect(() => createApp([First, Second])).toThrow("Duplicate command");
        for (const Handler of [First, Second]) Button({ customId: "same", label: "Same", style: ButtonStyle.Primary })(Handler);
        expect(() => createApp([], [First, Second])).toThrow("Duplicate component");
    });

    it("rejects invalid field injections and missing test guilds", () => {
        class Example { run() {} }
        Modal({ customId: "modal", title: "Modal" })(run(Example));
        TextInputFieldInjection("missing")(Example, undefined, 0);
        expect(() => createApp([], [Example])).toThrow("invalid modal field injection");
        expect(() => createApp([], [], [], { test: { enable: true, guild: null } })).toThrow("guild ID");
    });
});
