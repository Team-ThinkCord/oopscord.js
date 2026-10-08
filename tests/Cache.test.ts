import { describe, expect, it } from "vitest";
import { createUncachedFactory } from "../src/utils/Cache";
import { createApp } from "./helpers";

describe("cache configuration", () => {
    it("does not retain messages when optional caches are disabled", async () => {
        const { app, client } = createApp([], [], [], { disableCache: true });
        const cache = client.options.makeCache!({ name: "MessageManager" } as any, undefined as any, undefined as any);
        cache.set("message", {} as any);
        expect(cache.size).toBe(0);
        await app.stop();
    });

    it("preserves required managers and the bot's own guild member", () => {
        const factory = createUncachedFactory();
        const guilds = factory({ name: "GuildManager" } as any, undefined as any, undefined as any);
        guilds.set("guild", {} as any);
        expect(guilds.size).toBe(1);
        const members = factory({ name: "GuildMemberManager" } as any, undefined as any, undefined as any);
        members.set("self", { id: "self", client: { user: { id: "self" } } } as any);
        members.set("other", { id: "other", client: { user: { id: "self" } } } as any);
        expect([...members.keys()]).toEqual(["self"]);
    });

    it("rejects conflicting custom cache configuration", () => {
        expect(() => createApp([], [], [], { disableCache: true, makeCache: createUncachedFactory() })).toThrow("either disableCache or makeCache");
    });
});
