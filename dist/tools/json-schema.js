import { AgentConfigError } from "../errors.js";
function fail(path, expected) {
    return { ok: false, message: `${path} must be ${expected}` };
}
const SUPPORTED_KEYWORDS = new Set([
    "type",
    "properties",
    "required",
    "additionalProperties",
    "items",
    "enum",
    "const",
    "description",
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "minLength",
    "maxLength",
    "pattern",
    "minItems",
    "maxItems",
]);
const SCHEMA_TYPES = new Set(["string", "number", "integer", "boolean", "null", "array", "object"]);
function isSchema(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function unsupportedKeyword(schema) {
    return Object.keys(schema).find((key) => !SUPPORTED_KEYWORDS.has(key));
}
function finiteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
}
function nonNegativeInteger(value) {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
/** Rejects keywords this package does not enforce, including nested property schemas. */
export function assertSupportedSchema(schema, path = "inputSchema") {
    const unknown = unsupportedKeyword(schema);
    if (unknown) {
        throw new AgentConfigError(`${path} uses unsupported JSON Schema keyword "${unknown}"`);
    }
    if (schema.type !== undefined && !SCHEMA_TYPES.has(schema.type)) {
        throw new AgentConfigError(`${path} has unsupported schema type "${schema.type}"`);
    }
    if (schema.description !== undefined && typeof schema.description !== "string") {
        throw new AgentConfigError(`${path}.description must be a string`);
    }
    if (schema.enum !== undefined && !Array.isArray(schema.enum)) {
        throw new AgentConfigError(`${path}.enum must be an array`);
    }
    if (schema.required !== undefined) {
        if (!Array.isArray(schema.required) || schema.required.some((key) => typeof key !== "string")) {
            throw new AgentConfigError(`${path}.required must be an array of strings`);
        }
    }
    if (schema.additionalProperties !== undefined &&
        typeof schema.additionalProperties !== "boolean") {
        throw new AgentConfigError(`${path}.additionalProperties must be a boolean`);
    }
    for (const keyword of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"]) {
        if (schema[keyword] === undefined)
            continue;
        if (schema.type !== "number" && schema.type !== "integer") {
            throw new AgentConfigError(`${path}.${keyword} applies only to number schemas`);
        }
        if (!finiteNumber(schema[keyword])) {
            throw new AgentConfigError(`${path}.${keyword} must be a finite number`);
        }
    }
    for (const keyword of ["minLength", "maxLength"]) {
        if (schema[keyword] === undefined)
            continue;
        if (schema.type !== "string") {
            throw new AgentConfigError(`${path}.${keyword} applies only to string schemas`);
        }
        if (!nonNegativeInteger(schema[keyword])) {
            throw new AgentConfigError(`${path}.${keyword} must be a non-negative integer`);
        }
    }
    if (schema.pattern !== undefined) {
        if (schema.type !== "string") {
            throw new AgentConfigError(`${path}.pattern applies only to string schemas`);
        }
        if (typeof schema.pattern !== "string") {
            throw new AgentConfigError(`${path}.pattern must be a string`);
        }
        try {
            RegExp(schema.pattern);
        }
        catch {
            throw new AgentConfigError(`${path}.pattern is not a valid regular expression`);
        }
    }
    for (const keyword of ["minItems", "maxItems"]) {
        if (schema[keyword] === undefined)
            continue;
        if (schema.type !== "array") {
            throw new AgentConfigError(`${path}.${keyword} applies only to array schemas`);
        }
        if (!nonNegativeInteger(schema[keyword])) {
            throw new AgentConfigError(`${path}.${keyword} must be a non-negative integer`);
        }
    }
    if (schema.properties !== undefined) {
        if (!isSchema(schema.properties)) {
            throw new AgentConfigError(`${path}.properties must be an object`);
        }
        for (const [key, property] of Object.entries(schema.properties)) {
            if (!isSchema(property)) {
                throw new AgentConfigError(`${path}.properties.${key} must be a schema`);
            }
            assertSupportedSchema(property, `${path}.properties.${key}`);
        }
    }
    if (schema.items !== undefined) {
        if (schema.type !== "array") {
            throw new AgentConfigError(`${path}.items applies only to array schemas`);
        }
        if (!isSchema(schema.items))
            throw new AgentConfigError(`${path}.items must be a schema`);
        assertSupportedSchema(schema.items, `${path}.items`);
    }
}
function constraints(schema, value, path) {
    if ("const" in schema && !Object.is(schema.const, value)) {
        return { ok: false, message: `${path} must be ${String(schema.const)}` };
    }
    if (schema.enum && !schema.enum.some((item) => Object.is(item, value))) {
        return { ok: false, message: `${path} must be one of ${schema.enum.map(String).join(", ")}` };
    }
    return undefined;
}
function numberConstraints(schema, value, path) {
    if (schema.minimum !== undefined && value < schema.minimum) {
        return { ok: false, message: `${path} must be >= ${schema.minimum}` };
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
        return { ok: false, message: `${path} must be <= ${schema.maximum}` };
    }
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
        return { ok: false, message: `${path} must be > ${schema.exclusiveMinimum}` };
    }
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
        return { ok: false, message: `${path} must be < ${schema.exclusiveMaximum}` };
    }
    return undefined;
}
/** Validates a tool argument tree against the supported JSON Schema subset. */
export function validateToolInput(schema, value, path = "$") {
    const unknown = unsupportedKeyword(schema);
    if (unknown)
        return { ok: false, message: `${path} uses unsupported keyword "${unknown}"` };
    const constrained = constraints(schema, value, path);
    if (constrained)
        return constrained;
    switch (schema.type) {
        case undefined:
            return { ok: true, value };
        case "string": {
            if (typeof value !== "string")
                return fail(path, "a string");
            if (schema.minLength !== undefined && value.length < schema.minLength) {
                return { ok: false, message: `${path} must have length >= ${schema.minLength}` };
            }
            if (schema.maxLength !== undefined && value.length > schema.maxLength) {
                return { ok: false, message: `${path} must have length <= ${schema.maxLength}` };
            }
            if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
                return { ok: false, message: `${path} must match ${schema.pattern}` };
            }
            return { ok: true, value };
        }
        case "number":
        case "integer": {
            const integer = schema.type === "integer";
            if (typeof value !== "number" ||
                !Number.isFinite(value) ||
                (integer && !Number.isInteger(value))) {
                return fail(path, integer ? "an integer" : "a number");
            }
            const range = numberConstraints(schema, value, path);
            if (range)
                return range;
            return { ok: true, value };
        }
        case "boolean":
            return typeof value === "boolean" ? { ok: true, value } : fail(path, "a boolean");
        case "null":
            return value === null ? { ok: true, value } : fail(path, "null");
        case "array": {
            if (!Array.isArray(value))
                return fail(path, "an array");
            if (schema.minItems !== undefined && value.length < schema.minItems) {
                return { ok: false, message: `${path} must have length >= ${schema.minItems}` };
            }
            if (schema.maxItems !== undefined && value.length > schema.maxItems) {
                return { ok: false, message: `${path} must have length <= ${schema.maxItems}` };
            }
            if (!schema.items)
                return { ok: true, value };
            const items = [];
            for (let index = 0; index < value.length; index++) {
                const item = validateToolInput(schema.items, value[index], `${path}[${index}]`);
                if (!item.ok)
                    return item;
                items.push(item.value);
            }
            return { ok: true, value: items };
        }
        case "object": {
            if (value === null || typeof value !== "object" || Array.isArray(value)) {
                return fail(path, "an object");
            }
            const record = value;
            const properties = schema.properties ?? {};
            for (const key of schema.required ?? []) {
                if (record[key] === undefined) {
                    return { ok: false, message: `${path}.${key} is required` };
                }
            }
            if (schema.additionalProperties === false) {
                for (const key of Object.keys(record)) {
                    if (!(key in properties)) {
                        return { ok: false, message: `${path}.${key} is not allowed` };
                    }
                }
            }
            const output = {};
            for (const key of Object.keys(record)) {
                const property = properties[key];
                if (!property) {
                    output[key] = record[key];
                    continue;
                }
                const child = validateToolInput(property, record[key], `${path}.${key}`);
                if (!child.ok)
                    return child;
                output[key] = child.value;
            }
            return { ok: true, value: output };
        }
        default:
            return { ok: false, message: `${path} has unsupported schema type "${schema.type}"` };
    }
}
