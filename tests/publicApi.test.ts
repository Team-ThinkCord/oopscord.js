import { describe, expect, it } from "vitest";
import { BaseButton, BaseModal, BaseSelectMenu, Context, DiscordApp, EventHandler } from "../src";

describe("public API", () => {
    it("exports the application, decorators, and component builders", () => {
        expect(DiscordApp.create).toBeTypeOf("function");
        expect(EventHandler).toBeTypeOf("function");
        expect(Context).toBeTypeOf("function");
        expect(BaseButton.getButton).toBeTypeOf("function");
        expect(BaseSelectMenu.getSelectMenu).toBeTypeOf("function");
        expect(BaseModal.getModal).toBeTypeOf("function");
    });
});
