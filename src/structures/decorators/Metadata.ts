// Node versions supported by the package may not provide Symbol.metadata yet.
if (!Symbol.metadata) {
    Object.defineProperty(Symbol, "metadata", { value: Symbol("Symbol.metadata") });
}

export type StandardClassDecorator = <T extends abstract new (...args: any[]) => any>(
    constructor: T,
    context?: ClassDecoratorContext<T>
) => void;

/** Reads standard decorator metadata, including inherited values. */
export function getMetadata(key: symbol, constructor: Function): any {
    return (constructor as Function & { [Symbol.metadata]?: DecoratorMetadataObject })[Symbol.metadata]?.[key];
}

/** Requires the shared metadata object provided by standard decorators. */
export function requireMetadata(context: { metadata?: DecoratorMetadataObject }): DecoratorMetadataObject {
    if (!context.metadata) throw new TypeError("oopscord.js requires standard decorators with Symbol.metadata support.");
    return context.metadata;
}

/** Creates a standard class decorator that can also be applied programmatically. */
export function classDecorator(apply: (metadata: DecoratorMetadataObject) => void): StandardClassDecorator {
    return (constructor, context) => {
        let metadata: DecoratorMetadataObject;
        if (context) {
            if (context.kind !== "class") throw new TypeError("Expected a class decorator context.");
            metadata = requireMetadata(context);
        } else {
            const target = constructor as typeof constructor & { [Symbol.metadata]?: DecoratorMetadataObject };
            if (!Object.hasOwn(target, Symbol.metadata)) {
                Object.defineProperty(target, Symbol.metadata, {
                    value: Object.create(target[Symbol.metadata] ?? null),
                    configurable: true,
                    writable: true
                });
            }
            metadata = target[Symbol.metadata]!;
        }
        apply(metadata);
    };
}

/** Restricts routed methods to instance methods accessible by the dispatcher. */
export function assertHandlerMethod(context: { kind: string, static: boolean, private: boolean }): void {
    if (context.kind !== "method" || context.static || context.private) {
        throw new TypeError("Handler decorators require a public instance method.");
    }
}
