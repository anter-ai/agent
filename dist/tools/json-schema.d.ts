/**
 * JSON Schema subset enforced before a tool host runs.
 * Unknown keywords are rejected at definition time so a constraint cannot be ignored.
 */
export interface JsonSchema {
    type?: string;
    properties?: Record<string, JsonSchema>;
    required?: readonly string[];
    additionalProperties?: boolean;
    items?: JsonSchema;
    enum?: readonly unknown[];
    const?: unknown;
    description?: string;
    minimum?: number;
    maximum?: number;
    exclusiveMinimum?: number;
    exclusiveMaximum?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    minItems?: number;
    maxItems?: number;
}
type RequiredKeys<S> = S extends {
    required: readonly (infer R)[];
} ? R extends string ? R : never : never;
export type InferJsonSchema<S> = S extends {
    enum: readonly (infer E)[];
} ? E : S extends {
    type: "string";
} ? string : S extends {
    type: "integer" | "number";
} ? number : S extends {
    type: "boolean";
} ? boolean : S extends {
    type: "null";
} ? null : S extends {
    type: "array";
    items: infer I;
} ? Array<InferJsonSchema<I>> : S extends {
    type: "array";
} ? unknown[] : S extends {
    type: "object";
    properties: infer P;
} ? P extends Record<string, JsonSchema> ? {
    [K in keyof P as K extends RequiredKeys<S> ? K : never]: InferJsonSchema<P[K]>;
} & {
    [K in keyof P as K extends RequiredKeys<S> ? never : K]?: InferJsonSchema<P[K]>;
} : Record<string, unknown> : unknown;
export type ValidationResult = {
    ok: true;
    value: unknown;
} | {
    ok: false;
    message: string;
};
/** Rejects keywords this package does not enforce, including nested property schemas. */
export declare function assertSupportedSchema(schema: JsonSchema, path?: string): void;
/** Validates a tool argument tree against the supported JSON Schema subset. */
export declare function validateToolInput(schema: JsonSchema, value: unknown, path?: string): ValidationResult;
export {};
//# sourceMappingURL=json-schema.d.ts.map