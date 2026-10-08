export interface CustomIdRoute {
    segments: { name?: string, literal?: string }[];
    names: string[];
    match(value: string): Record<string, string> | undefined;
}

/** Parses whole-segment parameters; no regular expression supplied by callers is executed. */
export function compileCustomId(pattern: string): CustomIdRoute {
    if (typeof pattern !== "string" || !pattern || pattern.length > 100) throw new TypeError("Custom ID patterns must contain 1-100 characters.");
    const names: string[] = [];
    const segments = pattern.split(":").map(segment => {
        const parameter = /^\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(segment);
        if (parameter) {
            if (names.includes(parameter[1])) throw new TypeError("Duplicate custom ID parameter " + parameter[1]);
            names.push(parameter[1]);
            return { name: parameter[1] };
        }
        if (!segment || /[{}]/.test(segment)) throw new TypeError("Parameters must occupy a whole colon-separated custom ID segment.");
        return { literal: segment };
    });
    if (!names.length) throw new TypeError("Custom ID patterns require at least one parameter.");
    return {
        segments,
        names,
        match(value) {
            const parts = value.split(":");
            if (parts.length !== segments.length || value.length > 100) return undefined;
            const parameters: Record<string, string> = {};
            for (let index = 0; index < segments.length; index++) {
                const segment = segments[index];
                if (segment.name) {
                    if (!parts[index]) return undefined;
                    Object.defineProperty(parameters, segment.name, { value: parts[index], enumerable: true });
                } else if (segment.literal !== parts[index]) return undefined;
            }
            return parameters;
        }
    };
}

export function customIdRoutesOverlap(a: CustomIdRoute, b: CustomIdRoute): boolean {
    return a.segments.length === b.segments.length && a.segments.every((segment, index) =>
        segment.name !== undefined || b.segments[index].name !== undefined || segment.literal === b.segments[index].literal);
}
