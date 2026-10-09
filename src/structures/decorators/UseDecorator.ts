import { registerInjection } from "./InjectionMetadata";

/** A class to inject, concrete or abstract. */
export type UseTarget<T = any> = abstract new (...args: any[]) => T;

/**
 * A support to register with `supports`: a class, created once with `(client, logger)`, or an instance you made,
 * for example one that holds configuration. `@Use` finds it by class, including through a base class.
 */
export type SupportSource = UseTarget | object;

/**
 * Injects a shared instance of a class into an instance field, so classes can use what another class provides.
 * The field type must accept the class type. It works in interaction handlers, listeners, event modules, the root
 * module, plugins, and the classes injected this way.
 *
 * - A registered plugin (a plugin of that class, or a subclass) is injected as it is.
 * - A support registered with `supports`, in `DiscordModule` or provided by a plugin through `PluginModule`, is
 *   injected as it is. Its own `@Use` fields are injected too, so supports may use each other.
 * - Any other class needs no registration: it is created once per application with `(client, logger)`, when the
 *   application is created, and shared by everyone who uses it.
 * - A `Plugin` subclass that is not registered fails startup, since a second copy without lifecycle is never wanted.
 *
 * While a plugin that a handler uses, or that provides a support it uses, is not enabled, the handler answers
 * "This feature is currently disabled." and a listener's event handlers do not run. On a plugin, `@Use(Other)` also
 * declares a dependency on `Other`, or on the plugin that provides it: that plugin is enabled first and disabled
 * last, and circular uses fail at startup. Plugin fields are set after every plugin is registered and before any
 * hook runs, so they are not available in constructors.
 *
 * Pass the class, or an arrow function returning it when two declarations refer to each other: a plugin that owns
 * a handler through `@PluginModule` is usually declared after it, so the handler writes `@Use(() => Support)`.
 *
 * @example
 * ```ts
 * ＠Command({ name: "ticket", description: "Open a ticket" })
 * class Ticket {
 *     ＠Use(TicketStore) store!: TicketStore;
 *     ＠Use(() => Support) support!: Support;
 *
 *     ＠Run
 *     async run() { await this.support.open(await this.store.create()); }
 * }
 * ```
 */
export function Use<T extends object>(target: UseTarget<T> | (() => UseTarget<T>)) {
    return <This, Value>(_value: undefined, context: ClassFieldDecoratorContext<This, Value> & (T extends Value ? unknown : never)): void => {
        registerInjection(context, { kind: "use", use: target });
    };
}

/** Resolves what `@Use` was given: a class, or an arrow function returning one. @internal */
export function resolveUsed(reference: UseTarget | (() => UseTarget)): UseTarget {
    // Class prototypes are not writable; the prototype of an ordinary function is, and an arrow function has none.
    return Object.getOwnPropertyDescriptor(reference, "prototype")?.writable === false ? reference as UseTarget : (reference as () => UseTarget)();
}
