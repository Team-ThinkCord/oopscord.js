import { classDecorator, getMetadata, StandardClassDecorator } from "./Metadata";
import { ClientEvents, ClientOptions } from "discord.js";
import { DICSORD_MODULE_OPTIONS_KEY, MODULE_TYPE_KEY } from "./Constants";
import { Util } from "../../utils/Util";
import { Listener } from "../components/Listener";
import type { SupportSource } from "./UseDecorator";

export interface ModuleOptions extends ClientOptions {
    token: string;
    imports: (new (...args: any[]) => any)[];
    commands?: (new (...args: any[]) => any)[];
    components?: (new (...args: any[]) => any)[];
    listeners?: typeof Listener[];
    /** Classes or instances that `@Use` injects. Classes are created once with `(client, logger)`. */
    supports?: SupportSource[];
    test?: {
        enable: boolean,
        guild: null | string
    };
    /** Disables optional manager caches while preserving caches required by Discord.js. */
    disableCache?: boolean;
}

/**
 * Default configuration options for Discord modules.
 */
export const defaultModuleOptions: ModuleOptions = {
    token: "",
    imports: [],
    commands: [],
    components: [],
    listeners: [],
    supports: [],
    test: {
        enable: false,
        guild: null,
    },
    disableCache: false,
    intents: []
}

export interface DiscordModuleEvents {
    eventName: keyof ClientEvents;
    methodName: string | symbol;
}

/**
 * Decorator that marks a class as a Discord module.
 * 
 * @param option1 - The configuration options for the module
 * @returns A decorator function that applies module metadata to the target class
 * 
 * @throws {TypeError} If any of the imported modules are not valid Discord modules
 */
export function DiscordModule(option1: ModuleOptions): StandardClassDecorator {
    return classDecorator(metadata => {
        const options = Util.mergeDefault(defaultModuleOptions, option1);

        options.imports.forEach(module => {
            if (typeof getMetadata(MODULE_TYPE_KEY, module) != "number") throw new TypeError(`${module.name} is not a module.`);
        });

        metadata[DICSORD_MODULE_OPTIONS_KEY] = options;
    });
}
