import { AUTOCOMPLETE_METHODS_KEY, CUSTOM_ID_PATTERN_KEY, INTERACTION_RUN_METHOD_KEY } from "./Constants";
import { InjectionDecorator, registerInjection, injectionDecorator } from "./InjectionMetadata";
import { assertHandlerMethod, classDecorator, requireMetadata, StandardClassDecorator } from "./Metadata";

const ownAutocompleteHandlers = new WeakMap<DecoratorMetadataObject, Set<string>>();

/**
 * Injects a huruhuru CommandContext into an instance field.
 * Autocomplete receives undefined; use @Interaction for its raw interaction.
 */
export function Context<This, Value>(_value: undefined, context: ClassFieldDecoratorContext<This, Value>): void {
    registerInjection(context, { kind: "context" });
}

/** Matches colon-separated IDs such as ticket:close:{ticketId}. Exact routes take precedence. */
export function CustomId(pattern: string): StandardClassDecorator {
    return classDecorator(metadata => { metadata[CUSTOM_ID_PATTERN_KEY] = pattern; });
}

/** Injects a named parameter captured by @CustomId into an instance field. */
export function CustomIdInjection(name: string): InjectionDecorator {
    return injectionDecorator({ kind: "custom_id", name });
}

/** Registers a method that returns autocomplete choices for the named option. */
export function Autocomplete(optionName: string) {
    return <This, Value extends (this: This, ...args: any[]) => any>(_value: Value, context: ClassMethodDecoratorContext<This, Value>): void => {
        assertHandlerMethod(context);
        const metadata = requireMetadata(context);
        const own = ownAutocompleteHandlers.get(metadata) ?? new Set<string>();
        if (own.has(optionName)) throw new TypeError("Duplicate autocomplete handler for " + optionName);
        own.add(optionName);
        ownAutocompleteHandlers.set(metadata, own);
        const methods = { ...(metadata[AUTOCOMPLETE_METHODS_KEY] as Record<string, string | symbol> ?? {}) };
        methods[optionName] = context.name;
        metadata[AUTOCOMPLETE_METHODS_KEY] = methods;
    };
}

/** Registers the instance method invoked after property injection. */
export function Run<This, Value extends (this: This, ...args: any[]) => any>(_value: Value, context: ClassMethodDecoratorContext<This, Value>): void {
    assertHandlerMethod(context);
    const metadata = requireMetadata(context);
    if (Object.hasOwn(metadata, INTERACTION_RUN_METHOD_KEY)) throw new TypeError("Duplicate @Run method.");
    metadata[INTERACTION_RUN_METHOD_KEY] = context.name;
}

/** Injects the raw Discord interaction into an instance field. */
export function Interaction<This, Value>(_value: undefined, context: ClassFieldDecoratorContext<This, Value>): void {
    registerInjection(context, { kind: "interaction" });
}
