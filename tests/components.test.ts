import { ButtonStyle } from "discord.js";
import { describe, expect, it } from "vitest";
import { BaseButton, BaseSelectMenu, Button, ChannelSelectMenu, MentionableSelectMenu, StringSelectMenu } from "../src";
import { Util } from "../src/utils/Util";

describe("component templates", () => {
    it("returns independent button builders on every call", () => {
        class Example extends BaseButton {}
        Button({ customId: "example", label: "Original", style: ButtonStyle.Primary })(Example);
        Example.getButton().setLabel("First");
        Example.getButton().setLabel("Second");
        expect(Example.getButton().toJSON()).toMatchObject({ label: "Original" });
    });

    it("does not reuse a parent class's template", () => {
        class Parent extends BaseButton {}
        Button({ customId: "parent", label: "Parent", style: ButtonStyle.Primary })(Parent);
        Parent.getButton();
        class Child extends Parent {}
        Button({ customId: "child", label: "Child", style: ButtonStyle.Primary })(Child);
        expect(Child.getButton().toJSON()).toMatchObject({ label: "Child" });
    });

    it("replaces select choices without changing defaults", () => {
        class Example extends BaseSelectMenu {}
        StringSelectMenu({ customId: "select", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }] })(Example);
        const defaults = Example.getSelectMenu().toJSON();
        expect(Example.override<"string">({}, { label: "R", value: "r" }).toJSON().options.map(o => o.value)).toEqual(["r"]);
        expect(Example.getSelectMenu().toJSON()).toEqual(defaults);
        expect(Example.override<"string">({ options: [{ label: "Only", value: "only" }] }).toJSON().options).toHaveLength(1);
    });

    it("applies channel defaults independently of channel restrictions", () => {
        class Example extends BaseSelectMenu {}
        ChannelSelectMenu({ customId: "channel", defaultChannels: ["123456789012345678"] })(Example);
        expect(Example.getSelectMenu().toJSON()).toMatchObject({ default_values: [{ id: "123456789012345678", type: "channel" }] });
    });

    it("applies mentionable defaults when only users are supplied", () => {
        class Example extends BaseSelectMenu {}
        MentionableSelectMenu({ customId: "mentionable", defaultUsers: ["123456789012345678"] })(Example);
        expect(Example.getSelectMenu().toJSON()).toMatchObject({ default_values: [{ id: "123456789012345678", type: "user" }] });
    });

    it("clones plain data, replaces arrays, and preserves class instances", () => {
        class Service {}
        const service = new Service();
        const defaults = { data: { values: [1, 2], enabled: true }, service };
        const given = { data: { values: [3] } };
        const result = Util.mergeDefault(defaults, given as any);
        expect(result.data).toEqual({ values: [3], enabled: true });
        expect(result.service).toBe(service);
        result.data.values.push(4);
        expect(defaults.data.values).toEqual([1, 2]);
        expect(given.data.values).toEqual([3]);
    });
});
