import { EventEmitter } from "node:events";
import { ComponentType, MessageFlags } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { Resources, Topics } from "../examples/Huruhuru";
import { createApp, interaction, resolveOptions } from "./helpers";

describe("huruhuru examples", () => {
    it("sends a Components V2 container with a decorated link button", async () => {
        const { app, client, logger } = createApp([Resources]);
        const reply = vi.fn().mockResolvedValue(undefined);
        client.emit("interactionCreate", interaction("chat", {
            token: "test-token", commandName: "resources", options: resolveOptions(client, []), reply
        }));
        await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce());
        const payload = reply.mock.calls[0][0];
        expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
        expect(payload.allowedMentions).toEqual({ parse: [] });
        expect(payload.components[0].toJSON()).toMatchObject({
            type: ComponentType.Container,
            components: [
                { type: ComponentType.TextDisplay, content: "Explore the Discord.js documentation." },
                { type: ComponentType.ActionRow, components: [{ label: "Discord documentation", url: "https://discord.js.org/docs" }] }
            ]
        });
        expect(logger.error).not.toHaveBeenCalled();
        await app.stop();
    });

    it("replaces a deferred reply with pagination and collects only the invoking user's buttons", async () => {
        const { app, client, logger } = createApp([Topics]);
        const collector = Object.assign(new EventEmitter(), { ended: false });
        const createMessageComponentCollector = vi.fn((_options: any) => collector);
        const raw = interaction("chat", {
            token: "test-token", commandName: "topics", deferred: false, options: resolveOptions(client, []),
            deferReply: vi.fn(async () => { raw.deferred = true; }),
            editReply: vi.fn().mockResolvedValue({ createMessageComponentCollector })
        });
        client.emit("interactionCreate", raw);
        await vi.waitFor(() => expect(createMessageComponentCollector).toHaveBeenCalledOnce());
        expect(raw.deferReply).toHaveBeenCalledOnce();
        const payload = raw.editReply.mock.calls[0][0];
        expect(payload).toMatchObject({ content: null, embeds: [], flags: MessageFlags.IsComponentsV2 });
        const container = payload.components[0].toJSON();
        expect(container.components[0]).toMatchObject({ content: "Topics — 1/2" });
        const buttons = container.components.at(-1).components;
        expect(buttons[0].disabled).toBe(true);
        expect(buttons[2].disabled).toBe(false);
        const { filter, idle } = createMessageComponentCollector.mock.calls[0][0];
        expect(idle).toBe(60_000);
        expect(filter({ user: raw.user, customId: buttons[2].custom_id })).toBe(true);
        expect(filter({ user: { id: "other" }, customId: buttons[2].custom_id })).toBe(false);
        expect(filter({ user: raw.user, customId: "unrelated" })).toBe(false);
        collector.ended = true;
        collector.emit("end", [], "messageDelete");
        expect(logger.error).not.toHaveBeenCalled();
        await app.stop();
    });
});
