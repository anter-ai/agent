import type { FinishReason, NormalizedUsage } from "./execution.types.js";

/** AI SDK 6+ may report a token count as `{ total }` instead of a number. */
export function tokenCount(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value && typeof value === "object") {
    const total = (value as { total?: unknown }).total;
    if (typeof total === "number" && Number.isFinite(total)) return total;
  }
  return undefined;
}

export function normalizeUsage(usage: unknown): NormalizedUsage | undefined {
  if (!usage || typeof usage !== "object") return undefined;
  const record = usage as { inputTokens?: unknown; outputTokens?: unknown };
  const inputTokens = tokenCount(record.inputTokens);
  const outputTokens = tokenCount(record.outputTokens);
  if (inputTokens === undefined && outputTokens === undefined) return undefined;
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
  };
}

export function readFinishReason(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "unified" in value) {
    const unified = (value as { unified?: unknown }).unified;
    if (typeof unified === "string") return unified;
  }
  return undefined;
}

/**
 * A turn that stops because `maxSteps` cut off another tool call is not a
 * completed answer. Other provider reasons pass through.
 */
export function normalizeFinishReason(raw: unknown, steps: number, maxSteps: number): FinishReason {
  const reason = readFinishReason(raw);
  if (reason === "length") return "length";
  if (reason === "content-filter") return "content-filter";
  if (reason === "error") return "error";
  if (reason === "tool-calls") return steps >= maxSteps ? "step-limit" : "tool-calls";
  if (reason === "stop" || reason === undefined) return "stop";
  return "other";
}
