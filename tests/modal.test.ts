import { TextInputStyle } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { BaseModal, Modal, ModalLabel, ModalTextDisplay } from "../src";

function textModal() {
    class Example extends BaseModal {}
    Modal({ customId: "example", title: "Example" })(Example);
    ModalLabel({ customId: "label", label: "Original", component: { type: "text_input", customId: "field", style: TextInputStyle.Short } })(Example);
    return Example;
}

describe("modal overrides", () => {
    it("sets text values without an existing default and uses the label ID", () => {
        const Example = textModal();
        const result = Example.override({}, { type: "text_input", customId: "field", value: "New" }, { type: "label", customId: "label", label: "Changed" }).toJSON() as any;
        expect(result.components[0].component.value).toBe("New");
        expect(result.components[0].label).toBe("Changed");
        expect((Example.getModal().toJSON() as any).components[0].component.value).toBeUndefined();
    });

    it.each(["string_select", "radio_group", "checkbox_group"] as const)("overrides %s without mutating the original", type => {
        class Example extends BaseModal {}
        Modal({ customId: "example", title: "Example" })(Example);
        ModalLabel({ customId: "label", label: "Options", component: { type, customId: "field", options: [{ label: "A", value: "a" }, { label: "AA", value: "aa" }] } })(Example);
        const original = Example.getModal().toJSON();
        const result = Example.override({}, { type, customId: "field", options: [{ label: "B", value: "b" }, { label: "BB", value: "bb" }] }).toJSON() as any;
        expect(result.components[0].component.options[0].value).toBe("b");
        expect(Example.getModal().toJSON()).toEqual(original);
    });

    it("overrides checkbox defaults without modifying the template", () => {
        class Example extends BaseModal {}
        Modal({ customId: "example", title: "Example" })(Example);
        ModalLabel({ customId: "label", label: "Check", component: { type: "checkbox", customId: "field", default: true } })(Example);
        expect((Example.override({}, { type: "checkbox", customId: "field", default: false }).toJSON() as any).components[0].component.default).toBe(false);
        expect((Example.getModal().toJSON() as any).components[0].component.default).toBe(true);
    });

    it("keeps component order stable before the first getModal call", () => {
        class Example extends BaseModal {}
        Modal({ customId: "example", title: "Example" })(Example);
        ModalTextDisplay({ customId: "second", content: "Second" })(Example);
        ModalTextDisplay({ customId: "first", content: "First" })(Example);
        expect(Example.override().toJSON()).toEqual(Example.override().toJSON());
        expect(Example.override().toJSON()).toEqual(Example.getModal().toJSON());
    });
});

describe("modal input collection", () => {
    it("propagates show failures without starting a collector", async () => {
        const itr = { showModal: vi.fn().mockRejectedValue(new Error("show failed")), awaitModalSubmit: vi.fn() };
        await expect(textModal().getInput(itr as any)).rejects.toThrow("show failed");
        expect(itr.awaitModalSubmit).not.toHaveBeenCalled();
    });

    it("filters by user and modal ID, awaits acknowledgement, and returns fields", async () => {
        let modalId: string;
        const fields = {};
        const submission = { fields, isFromMessage: () => true, deferUpdate: vi.fn().mockResolvedValue(undefined) };
        const itr = {
            user: { id: "owner" },
            showModal: vi.fn(async modal => { modalId = modal.toJSON().custom_id; }),
            awaitModalSubmit: vi.fn(async ({ filter, time }) => {
                expect(time).toBe(5000);
                expect(filter({ customId: modalId, user: { id: "other" } })).toBe(false);
                expect(filter({ customId: "wrong", user: { id: "owner" } })).toBe(false);
                expect(filter({ customId: modalId, user: { id: "owner" } })).toBe(true);
                return submission;
            })
        };
        expect(await textModal().getInput(itr as any, { time: 5000 })).toBe(fields);
        expect(submission.deferUpdate).toHaveBeenCalledOnce();
    });

    it("propagates timeout and acknowledgement failures", async () => {
        const itr = { user: { id: "owner" }, showModal: vi.fn().mockResolvedValue(undefined), awaitModalSubmit: vi.fn().mockRejectedValue(new Error("Timed out")) };
        await expect(textModal().getInput(itr as any)).rejects.toThrow("Timed out");
        itr.awaitModalSubmit.mockResolvedValue({ isFromMessage: () => true, deferUpdate: vi.fn().mockRejectedValue(new Error("ack failed")) });
        await expect(textModal().getInput(itr as any)).rejects.toThrow("ack failed");
    });

    it("acknowledges command-origin modals without leaving a pending reply", async () => {
        const submission = { fields: {}, isFromMessage: () => false, deferReply: vi.fn().mockResolvedValue(undefined), deleteReply: vi.fn().mockResolvedValue(undefined) };
        const itr = { user: { id: "owner" }, showModal: vi.fn().mockResolvedValue(undefined), awaitModalSubmit: vi.fn().mockResolvedValue(submission) };
        await textModal().getInput(itr as any);
        expect(submission.deferReply).toHaveBeenCalledOnce();
        expect(submission.deleteReply).toHaveBeenCalledOnce();
    });
});
