import type { SlashCommandOptions } from "../Constants";
import type { UseTarget } from "./UseDecorator";
import { COMMAND_OPTIONS_KEY, INJECTION_PROPERTIES_KEY } from "./Constants";
import { requireMetadata } from "./Metadata";

export type OptionGetter = "getString" | "getInteger" | "getNumber" | "getBoolean" | "getUser" | "getChannel" | "getRole" | "getMentionable" | "getAttachment";
export type ModalFieldType = "text_input" | "select_menu" | "file_upload" | "radio_group" | "checkbox" | "checkbox_group";
export type InjectionSource =
    | { kind: "interaction" }
    | { kind: "context" }
    | { kind: "custom_id", name: string }
    | { kind: "use", use: UseTarget | (() => UseTarget) }
    | { kind: "option", name: string, getMethod: OptionGetter, option: SlashCommandOptions }
    | { kind: "modal_field", customId: string, type: ModalFieldType };
export type PropertyInjection = InjectionSource & {
    property: string | symbol;
    private: boolean;
    set(instance: any, value: any): void;
};
export type InjectionDecorator = <This, Value>(value: undefined, context: ClassFieldDecoratorContext<This, Value>) => void;

const ownProperties = new WeakMap<DecoratorMetadataObject, Set<string | symbol>>();

/** Registers a field injection and replaces inherited configuration for that field. */
export function registerInjection<This, Value>(context: ClassFieldDecoratorContext<This, Value>, source: InjectionSource): void {
    if (context.kind !== "field" || context.static) throw new TypeError("Injection decorators require an instance field.");
    const metadata = requireMetadata(context);
    const own = ownProperties.get(metadata) ?? new Set<string | symbol>();
    if (own.has(context.name)) throw new TypeError("Duplicate injection for " + String(context.name));
    own.add(context.name);
    ownProperties.set(metadata, own);

    const properties = (metadata[INJECTION_PROPERTIES_KEY] ?? []) as PropertyInjection[];
    const previous = context.private ? undefined : properties.find(property => !property.private && property.property === context.name);
    const options = (metadata[COMMAND_OPTIONS_KEY] ?? []) as SlashCommandOptions[];
    if (previous?.kind === "option") metadata[COMMAND_OPTIONS_KEY] = options.filter(option => option !== previous.option);
    if (source.kind === "option") metadata[COMMAND_OPTIONS_KEY] = [...(metadata[COMMAND_OPTIONS_KEY] as SlashCommandOptions[] ?? []), source.option];
    metadata[INJECTION_PROPERTIES_KEY] = [
        ...properties.filter(property => property !== previous),
        { ...source, property: context.name, private: context.private, set: context.access.set }
    ];
}

/** Creates a field decorator for an explicit injection source. */
export function injectionDecorator(source: InjectionSource): InjectionDecorator {
    return (_value, context) => registerInjection(context, source);
}
