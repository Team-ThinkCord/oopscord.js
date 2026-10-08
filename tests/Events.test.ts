import { describe, expect, it } from "vitest";
import { COMMAND_OPTIONS_KEY, EventHandler, EventModule, INTERNAL_EVENTS_KEY, StringOption } from "../src";
import { createApp } from "./helpers";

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
        EventHandler("clientReady")(Events.prototype, "ready", Object.getOwnPropertyDescriptor(Events.prototype, "ready")!);
        EventHandler("warn")(Events.prototype, "warn", Object.getOwnPropertyDescriptor(Events.prototype, "warn")!);
        const { client } = createApp([], [], [Events]);
        client.emit("clientReady", client as any);
        client.emit("warn", "warning");
        expect(instances).toBe(1);
        expect(count).toBe(1);
    });

    it("does not append child events to parent metadata", () => {
        class Parent { ready() {} }
        EventHandler("clientReady")(Parent.prototype, "ready", Object.getOwnPropertyDescriptor(Parent.prototype, "ready")!);
        class Child extends Parent { warn() {} }
        EventHandler("warn")(Child.prototype, "warn", Object.getOwnPropertyDescriptor(Child.prototype, "warn")!);
        expect(Reflect.getMetadata(INTERNAL_EVENTS_KEY, Parent)).toHaveLength(1);
        expect(Reflect.getMetadata(INTERNAL_EVENTS_KEY, Child)).toHaveLength(2);
    });

    it("does not append child options to parent metadata", () => {
        class Parent {}
        StringOption({ name: "parent", description: "Parent" })(Parent);
        class Child extends Parent {}
        StringOption({ name: "child", description: "Child" })(Child);
        expect(Reflect.getMetadata(COMMAND_OPTIONS_KEY, Parent)).toHaveLength(1);
        expect(Reflect.getMetadata(COMMAND_OPTIONS_KEY, Child)).toHaveLength(2);
    });
});
