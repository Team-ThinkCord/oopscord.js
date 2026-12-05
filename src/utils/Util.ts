import { ButtonStyle } from "discord-api-types/v10";
import { InteractionButtonOptions, LinkButtonOptions } from "../structures/decorators/MessageComponentDecorator";

export class Util {
    static isInteractionButtonOptions(options: InteractionButtonOptions | LinkButtonOptions): options is InteractionButtonOptions {
        return options.style != ButtonStyle.Link;
    }

    static mergeDefault<T extends { [key: PropertyKey]: any }>(def: T, given: Partial<T>): T {
        const result = { ...def };
        for (const key of new Set([...Object.keys(def), ...Object.keys(given ?? {})])) {
            const value = given?.[key] === undefined ? def[key] : given[key];
            if (Array.isArray(value)) {
                (result as Record<string, unknown>)[key] = value.map(item => this.clone(item));
            } else if (this.isPlainObject(value)) {
                (result as Record<string, unknown>)[key] = this.mergeDefault(this.isPlainObject(def[key]) ? def[key] : {}, value);
            } else {
                (result as Record<string, unknown>)[key] = value;
            }
        }
        return result;
    }

    private static isPlainObject(value: unknown): value is Record<string, any> {
        return value !== null && typeof value === "object" &&
            (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
    }

    private static clone(value: any): any {
        if (Array.isArray(value)) return value.map(item => this.clone(item));
        if (this.isPlainObject(value)) return this.mergeDefault({}, value);
        return value;
    }
}
