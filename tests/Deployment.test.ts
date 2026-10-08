import { Client, REST } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { AddSubcommand, Command, Private, Run, StringOption, Subcommand } from "../src";
import { createApp } from "./helpers";

function command(name: string, guild?: string) {
    class Example { run() {} }
    Run(Example.prototype, "run", Object.getOwnPropertyDescriptor(Example.prototype, "run")!);
    Command({ name, description: name })(Example);
    if (guild) Private(guild)(Example);
    return Example;
}

function mockLogin() {
    vi.spyOn(Client.prototype, "login").mockImplementation(async function(this: Client) {
        this.user = { id: "application" } as any;
        return "test-token";
    });
}

describe("command deployment", () => {
    it("combines test and private commands into a single guild request", async () => {
        mockLogin();
        const put = vi.spyOn(REST.prototype, "put").mockResolvedValue([]);
        const { app } = createApp([command("global"), command("private", "test-guild")], [], [], { test: { enable: true, guild: "test-guild" } });
        await app.login();
        expect(put).toHaveBeenCalledOnce();
        expect(put.mock.calls[0][0]).toContain("guilds/test-guild/commands");
        expect((put.mock.calls[0][1]!.body as any[]).map(c => c.name)).toEqual(["global", "private"]);
    });

    it("can log in without deploying and deploy later", async () => {
        mockLogin();
        const put = vi.spyOn(REST.prototype, "put").mockResolvedValue([]);
        const { app } = createApp([command("example")]);
        await app.login({ deployCommands: false });
        expect(put).not.toHaveBeenCalled();
        await app.deployCommands();
        expect(put).toHaveBeenCalledOnce();
    });

    it("builds independent manifests without network access", () => {
        const put = vi.spyOn(REST.prototype, "put");
        const { app } = createApp([command("example")]);
        const manifest = app.getCommandManifest();
        manifest.global[0].name = "changed";
        expect(app.getCommandManifest().global[0].name).toBe("example");
        expect(put).not.toHaveBeenCalled();
    });

    it("propagates deployment failures", async () => {
        mockLogin();
        vi.spyOn(REST.prototype, "put").mockRejectedValue(new Error("REST failed"));
        await expect(createApp([command("example")]).app.login()).rejects.toThrow("REST failed");
    });

    it("sorts required options inside subcommands", () => {
        const Child = command("child");
        Subcommand({ name: "child", description: "Child" })(Child);
        StringOption({ name: "optional", description: "Optional" })(Child);
        StringOption({ name: "required", description: "Required", required: true })(Child);
        class Parent {}
        Command({ name: "parent", description: "Parent" })(Parent);
        AddSubcommand(Child)(Parent);
        const data = createApp([Parent]).app.getCommandManifest().global[0] as any;
        expect(data.options[0].options.map((o: any) => o.name)).toEqual(["required", "optional"]);
    });

    it("rejects collisions introduced by test deployment scope", () => {
        const { app } = createApp([command("same"), command("same", "test-guild")], [], [], { test: { enable: true, guild: "test-guild" } });
        expect(() => app.getCommandManifest()).toThrow("Duplicate deployed command");
    });
});
