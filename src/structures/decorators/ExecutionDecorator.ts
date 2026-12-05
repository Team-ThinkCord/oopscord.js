import type { Interaction } from "discord.js";
import type { Logger } from "../DiscordApp";
import { INTERACTION_COOLDOWN_KEY, INTERACTION_GUARDS_KEY } from "./Constants";
import { classDecorator, StandardClassDecorator } from "./Metadata";

export interface GuardContext {
    interaction: Interaction;
    handler: Function;
    parameters: Readonly<Record<string, string>>;
    logger: Logger;
}

export type InteractionGuard = (context: GuardContext) => boolean | Promise<boolean>;
export interface CooldownOptions {
    duration: number;
    scope: "user" | "guild" | "global";
}

/** Runs predicates before constructing a handler; false prevents execution. */
export function Guard(...guards: InteractionGuard[]): StandardClassDecorator {
    if (guards.some(guard => typeof guard !== "function")) throw new TypeError("Guards must be functions.");
    return classDecorator(metadata => {
        metadata[INTERACTION_GUARDS_KEY] = [...(metadata[INTERACTION_GUARDS_KEY] as InteractionGuard[] ?? []), ...guards];
    });
}

/** Limits successful dispatch attempts; storage is local to each application instance. */
export function Cooldown(duration: number, scope: CooldownOptions["scope"] = "user"): StandardClassDecorator {
    if (!Number.isFinite(duration) || duration <= 0) throw new RangeError("Cooldown duration must be positive.");
    if (!["user", "guild", "global"].includes(scope)) throw new TypeError("Invalid cooldown scope.");
    return classDecorator(metadata => { metadata[INTERACTION_COOLDOWN_KEY] = { duration, scope }; });
}
