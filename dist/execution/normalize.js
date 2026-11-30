/** AI SDK 6+ may report a token count as `{ total }` instead of a number. */
export function tokenCount(value) {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (value && typeof value === "object") {
        const total = value.total;
        if (typeof total === "number" && Number.isFinite(total))
            return total;
    }
    return undefined;
}
export function normalizeUsage(usage) {
    if (!usage || typeof usage !== "object")
        return undefined;
    const record = usage;
    const inputTokens = tokenCount(record.inputTokens);
    const outputTokens = tokenCount(record.outputTokens);
    if (inputTokens === undefined && outputTokens === undefined)
        return undefined;
    return {
        ...(inputTokens === undefined ? {} : { inputTokens }),
        ...(outputTokens === undefined ? {} : { outputTokens }),
    };
}
export function readFinishReason(value) {
    if (typeof value === "string")
        return value;
    if (value && typeof value === "object" && "unified" in value) {
        const unified = value.unified;
        if (typeof unified === "string")
            return unified;
    }
    return undefined;
}
/**
 * A turn that stops because `maxSteps` cut off another tool call is not a
 * completed answer. Other provider reasons pass through.
 */
export function normalizeFinishReason(raw, steps, maxSteps) {
    const reason = readFinishReason(raw);
    if (reason === "length")
        return "length";
    if (reason === "content-filter")
        return "content-filter";
    if (reason === "error")
        return "error";
    if (reason === "tool-calls")
        return steps >= maxSteps ? "step-limit" : "tool-calls";
    if (reason === "stop" || reason === undefined)
        return "stop";
    return "other";
}
