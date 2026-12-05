import { AutocompleteInteraction, ChannelType, Collection, TextInputStyle } from "discord.js";
import { CommandContext } from "huruhuru";
import { describe, expect, it, vi } from "vitest";
import { AttachmentOption, Autocomplete, BooleanOption, ChannelOption, CheckboxFieldInjection, CheckboxGroupFieldInjection, Command, Context, FileUploadFieldInjection, IntegerOption, IntegerOptionWithChoices, Interaction, MentionableOption, Modal, ModalLabel, ModalLabelComponent, NumberOption, NumberOptionWithChoices, RadioGroupFieldInjection, RoleOption, Run, SelectMenuFieldInjection, StringOption, StringOptionWithChoices, TextInputFieldInjection, UserOption } from "../src";
import type { InjectionDecorator } from "../src/structures/decorators/InjectionMetadata";
import { commandOptions, createApp, interaction, resolveOptions } from "./helpers";

const option = { description: "Value" };
const optionCases = [
    { decorator: StringOption(option), getter: "getString", type: 3, value: "text" },
    { decorator: IntegerOption(option), getter: "getInteger", type: 4, value: 42 },
    { decorator: NumberOption(option), getter: "getNumber", type: 10, value: 1.5 },
    { decorator: BooleanOption(option), getter: "getBoolean", type: 5, value: false },
    { decorator: UserOption(option), getter: "getUser", type: 6, value: { id: "user" } },
    { decorator: ChannelOption({ ...option, channelTypes: [ChannelType.GuildText] }), getter: "getChannel", type: 7, value: { id: "channel" } },
    { decorator: RoleOption(option), getter: "getRole", type: 8, value: { id: "role" } },
    { decorator: MentionableOption(option), getter: "getMentionable", type: 9, value: { id: "mentionable" } },
    { decorator: AttachmentOption(option), getter: "getAttachment", type: 11, value: { id: "attachment" } },
    { decorator: StringOptionWithChoices({ ...option, choices: [{ name: "Text", value: "text" }] }), getter: "getString", type: 3, value: "text" },
    { decorator: IntegerOptionWithChoices({ ...option, choices: [{ name: "Answer", value: 42 }] }), getter: "getInteger", type: 4, value: 42 },
    { decorator: NumberOptionWithChoices({ ...option, choices: [{ name: "Number", value: 1.5 }] }), getter: "getNumber", type: 10, value: 1.5 },
    { decorator: StringOption(option), getter: "getString", type: 3, value: null }
];

const selectedUsers = new Collection([["user", { id: "user" }]]);
const fieldCases: { component: ModalLabelComponent, inject: (id: string) => InjectionDecorator, getter: string, value: unknown, expected?: unknown }[] = [
    { component: { type: "text_input", customId: "field", style: TextInputStyle.Short }, inject: TextInputFieldInjection, getter: "getTextInputValue", value: "text" },
    { component: { type: "string_select", customId: "field", options: [{ label: "A", value: "a" }] }, inject: SelectMenuFieldInjection, getter: "getStringSelectValues", value: ["a"] },
    { component: { type: "user_select", customId: "field" }, inject: SelectMenuFieldInjection, getter: "getSelectedUsers", value: selectedUsers, expected: [{ id: "user" }] },
    { component: { type: "file_upload", customId: "field" }, inject: FileUploadFieldInjection, getter: "getUploadedFiles", value: { file: "upload" } },
    { component: { type: "radio_group", customId: "field", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }] }, inject: RadioGroupFieldInjection, getter: "getRadioGroup", value: "a" },
    { component: { type: "checkbox", customId: "field" }, inject: CheckboxFieldInjection, getter: "getCheckbox", value: false },
    { component: { type: "checkbox_group", customId: "field", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }] }, inject: CheckboxGroupFieldInjection, getter: "getCheckboxGroup", value: ["a"] }
];

describe("property injections with standard decorators", () => {
    it.each(optionCases)("registers and injects $getter with one property decorator", async ({ decorator, getter, type, value }) => {
        const seen = vi.fn();
        @Command({ name: "option", description: "Option" })
        class Example {
            @decorator value!: unknown;
            @Run run() { seen(this.value); }
        }
        const { app, client } = createApp([Example]);
        expect(commandOptions(app.getCommandManifest().global[0])).toEqual([expect.objectContaining({ name: "value", type, description: "Value" })]);
        const options = {
            getSubcommandGroup: () => null,
            getSubcommand: () => null,
            [getter]: vi.fn(function (this: unknown, name: string) {
                expect(this).toBe(options);
                expect(name).toBe("value");
                return value;
            })
        };
        client.emit("interactionCreate", interaction("chat", { commandName: "option", options }));
        await vi.waitFor(() => expect(seen).toHaveBeenCalledWith(value));
        await app.stop();
    });

    it.each(fieldCases)("injects $getter into modal properties", async ({ component, inject, getter, value, expected }) => {
        const seen = vi.fn();
        @Modal({ customId: "modal", title: "Modal" })
        @ModalLabel({ customId: "label", label: "Field", component })
        class Example {
            @Interaction raw!: unknown;
            @inject("field") value!: unknown;
            @Run run() { seen(this.raw, this.value); }
        }
        const { app, client } = createApp([], [Example]);
        const fields = {
            [getter]: vi.fn(function (this: unknown, id: string) {
                expect(this).toBe(fields);
                expect(id).toBe("field");
                return value;
            })
        };
        const raw = interaction("modal", { customId: "modal", fields });
        client.emit("interactionCreate", raw);
        await vi.waitFor(() => expect(seen).toHaveBeenCalledWith(raw, expected ?? value));
        await app.stop();
    });

    it("shares injected properties between run and autocomplete and injects after construction", async () => {
        const constructed = vi.fn();
        const seen = vi.fn();
        @Command({ name: "search", description: "Search" })
        class Example {
            @Context ctx!: CommandContext | undefined;
            @Context otherContext!: CommandContext | undefined;
            @Interaction raw!: AutocompleteInteraction;
            @StringOption({ description: "Query", autocomplete: true }) query = "initial";
            constructor(...args: unknown[]) { constructed(args, this.query, this.ctx); }

            @Run
            run() {
                expect(this.ctx).toBeInstanceOf(CommandContext);
                expect(this.otherContext).toBe(this.ctx);
                seen(this.ctx!.interaction, this.query);
            }

            @Autocomplete("query")
            async complete() {
                expect(this.ctx).toBeUndefined();
                expect(this.raw.isAutocomplete()).toBe(true);
                return [{ name: this.query, value: "chosen" }];
            }
        }
        const { app, client, logger } = createApp([Example]);
        const respond = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("autocomplete", {
            commandName: "search", respond,
            options: resolveOptions(client, [{ name: "query", type: 3, value: "hello", focused: true }])
        }));
        await vi.waitFor(() => expect(respond).toHaveBeenCalledWith([{ name: "hello", value: "chosen" }]));
        const raw = interaction("chat", { token: "test-token", commandName: "search", options: resolveOptions(client, [{ name: "query", type: 3, value: "selected" }]) });
        client.emit("interactionCreate", raw);
        await vi.waitFor(() => expect(seen).toHaveBeenCalledWith(raw, "selected"));
        expect(constructed.mock.calls).toEqual([[[], "initial", undefined], [[], "initial", undefined]]);
        expect(logger.error).not.toHaveBeenCalled();
        await app.stop();
    });

    it("uses explicit option names and keeps concurrent instances independent", async () => {
        const seen: { instance: Example, value: string | null }[] = [];
        @Command({ name: "names", description: "Names" })
        class Example {
            @StringOption({ name: "display-name", description: "Name" }) displayName!: string | null;
            @Run async run() { await Promise.resolve(); seen.push({ instance: this, value: this.displayName }); }
        }
        const { app, client } = createApp([Example]);
        expect(commandOptions(app.getCommandManifest().global[0])).toEqual([expect.objectContaining({ name: "display-name" })]);
        for (const value of ["first", "second"]) client.emit("interactionCreate", interaction("chat", {
            commandName: "names", options: resolveOptions(client, [{ name: "display-name", type: 3, value }])
        }));
        await vi.waitFor(() => expect(seen).toHaveLength(2));
        expect(seen.map(entry => entry.value)).toEqual(["first", "second"]);
        expect(seen[0].instance).not.toBe(seen[1].instance);
        await app.stop();
    });

    it("inherits properties and replaces overridden option definitions without mutating parents", async () => {
        const seen = vi.fn();
        @Command({ name: "parent", description: "Parent" })
        class Parent {
            @StringOption({ description: "Parent value" }) value: unknown = undefined;
            @Run run() { seen(this.constructor.name, this.value); }
        }
        @Command({ name: "inherited", description: "Inherited" })
        class Inherited extends Parent {}
        @Command({ name: "child", description: "Child" })
        class Child extends Parent {
            @IntegerOption({ description: "Child value" }) override value: unknown = undefined;
        }
        @Command({ name: "raw", description: "Raw" })
        class Raw extends Parent {
            @Interaction override value: unknown = undefined;
        }
        const { app, client } = createApp([Parent, Inherited, Child, Raw]);
        const manifest = app.getCommandManifest().global;
        expect(commandOptions(manifest[0])).toEqual([expect.objectContaining({ name: "value", type: 3 })]);
        expect(commandOptions(manifest[1])).toEqual([expect.objectContaining({ name: "value", type: 3 })]);
        expect(commandOptions(manifest[2])).toEqual([expect.objectContaining({ name: "value", type: 4 })]);
        expect(commandOptions(manifest[3])).toEqual([]);
        for (const commandName of ["parent", "inherited"]) client.emit("interactionCreate", interaction("chat", {
            commandName, options: resolveOptions(client, [{ name: "value", type: 3, value: "chosen" }])
        }));
        client.emit("interactionCreate", interaction("chat", { commandName: "child", options: resolveOptions(client, [{ name: "value", type: 4, value: 42 }]) }));
        const raw = interaction("chat", { commandName: "raw", options: resolveOptions(client, []) });
        client.emit("interactionCreate", raw);
        await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(4));
        expect(seen.mock.calls).toEqual([["Parent", "chosen"], ["Inherited", "chosen"], ["Child", 42], ["Raw", raw]]);
        await app.stop();
    });

    it("supports symbol and private fields and symbol-named run methods", async () => {
        const field = Symbol("value");
        const method = Symbol("run");
        const seen = vi.fn();
        @Command({ name: "symbol", description: "Symbol" })
        class Example {
            @StringOption({ name: "symbol-value", description: "Symbol value" }) [field]!: string;
            @StringOption({ name: "private-value", description: "Private value" }) #value!: string;
            @Run [method]() { seen(this[field], this.#value); }
        }
        const { app, client } = createApp([Example]);
        client.emit("interactionCreate", interaction("chat", {
            commandName: "symbol", options: resolveOptions(client, [
                { name: "symbol-value", type: 3, value: "symbol" }, { name: "private-value", type: 3, value: "private" }
            ])
        }));
        await vi.waitFor(() => expect(seen).toHaveBeenCalledWith("symbol", "private"));
        await app.stop();
    });

    it("rejects duplicate option names at startup", () => {
        @Command({ name: "duplicate", description: "Duplicate" })
        class Example {
            @StringOption({ name: "same", description: "First" }) first!: string;
            @StringOption({ name: "same", description: "Second" }) second!: string;
            @Run run() {}
        }
        expect(() => createApp([Example])).toThrow("Duplicate command option");
    });

    it("requires explicit option names for symbol fields and rejects static fields", () => {
        const field = Symbol("value");
        expect(() => { class Example { @StringOption(option) [field]!: string; } return Example; }).toThrow("explicit name");
        expect(() => { class Example { @StringOption(option) static value: string; } return Example; }).toThrow("instance field");
    });

    it("reports injection failures through the interaction error boundary", async () => {
        const run = vi.fn();
        @Command({ name: "failure", description: "Failure" })
        class Example { @StringOption(option) value!: string; @Run run() { run(); } }
        const { app, client, logger } = createApp([Example]);
        const reply = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("chat", {
            commandName: "failure", reply, options: {
                getSubcommandGroup: () => null, getSubcommand: () => null,
                getString: () => { throw new Error("injection failed"); }
            }
        }));
        await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce());
        expect(run).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("injection failed"));
        await app.stop();
    });
});
