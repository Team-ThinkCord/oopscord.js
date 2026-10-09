import { describe, expect, it } from "vitest";
import { COMMAND_OPTIONS_KEY, EventHandler, EventModule, INTERNAL_EVENTS_KEY, StringOption } from "../src";
import { decorateMethod, createApp } from "./helpers";
import { getMetadata } from "../src/structures/decorators/Metadata";

describe("event modules and metadata", () => {
    it("initializes a root module with no event handlers", () => {
        expect(() => createApp()).not.toThrow();
    });

    it("shares state across event handlers in a module", () => {
        let instances = 0;
        let count = 0;
        class Events {
            value = 0;
            constructor() { instances++; }
            ready() { this.value++; }
            warn() { count = this.value; }
        }
        EventModule({})(Events);
        decorateMethod(Events, "ready", EventHandler("clientReady"));
        decorateMethod(Events, "warn", EventHandler("warn"));
        const { client } = createApp([], [], [Events]);
        client.emit("clientReady", client as any);
        client.emit("warn", "warning");
        expect(instances).toBe(1);
        expect(count).toBe(1);
    });

    it("does not append child events to parent metadata", () => {
        class Parent { ready() {} }
        decorateMethod(Parent, "ready", EventHandler("clientReady"));
        class Child extends Parent { warn() {} }
        decorateMethod(Child, "warn", EventHandler("warn"));
        expect(getMetadata(INTERNAL_EVENTS_KEY, Parent)).toHaveLength(1);
        expect(getMetadata(INTERNAL_EVENTS_KEY, Child)).toHaveLength(2);
    });

    it("does not append child options to parent metadata", () => {
        class Parent { @StringOption({ description: "Parent" }) parent!: string; }
        class Child extends Parent { @StringOption({ description: "Child" }) child!: string; }
        expect(getMetadata(COMMAND_OPTIONS_KEY, Parent)).toHaveLength(1);
        expect(getMetadata(COMMAND_OPTIONS_KEY, Child)).toHaveLength(2);
    });
});
