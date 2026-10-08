import { AUTOCOMPLETE_METHODS_KEY, CUSTOM_ID_PARAMETER_INDEX_KEY, CUSTOM_ID_PATTERN_KEY, INTERACTION_PARAMETER_INDEX_KEY, INTERACTION_RUN_METHOD_KEY } from "./Constants";

/** Matches colon-separated IDs such as ticket:close:{ticketId}. Exact routes take precedence. */
export function CustomId(pattern: string): ClassDecorator {
    return constructor => Reflect.defineMetadata(CUSTOM_ID_PATTERN_KEY, pattern, constructor);
}

/** Injects a named parameter captured by @CustomId into the constructor. */
export function CustomIdInjection(name: string): ParameterDecorator {
    return (target, _propertyKey, index) => {
        const parameters = [...(Reflect.getMetadata(CUSTOM_ID_PARAMETER_INDEX_KEY, target) ?? [])];
        parameters.push({ name, index });
        Reflect.defineMetadata(CUSTOM_ID_PARAMETER_INDEX_KEY, parameters, target);
    };
}

/** Registers a method that returns autocomplete choices for the named option. */
export function Autocomplete(optionName: string): MethodDecorator {
    return (target, propertyKey) => {
        const methods = { ...(Reflect.getMetadata(AUTOCOMPLETE_METHODS_KEY, target.constructor) ?? {}) };
        if (Object.hasOwn(methods, optionName)) throw new TypeError("Duplicate autocomplete handler for " + optionName);
        methods[optionName] = propertyKey;
        Reflect.defineMetadata(AUTOCOMPLETE_METHODS_KEY, methods, target.constructor);
    };
}

// Method
export function Run<T>(target: Object, propertyKey: string | symbol, propertyDescriptor: TypedPropertyDescriptor<T>) {
    Reflect.defineMetadata(INTERACTION_RUN_METHOD_KEY, propertyKey, target.constructor);
}

// Injection
export function Interaction(target: Object, _propertyKey: string | symbol | undefined, parameterIndex: number) {
    const constructor = target;

    Reflect.defineMetadata(INTERACTION_PARAMETER_INDEX_KEY, parameterIndex, constructor);
}
