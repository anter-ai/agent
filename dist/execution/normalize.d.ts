import type { FinishReason, NormalizedUsage } from "./execution.types.js";
/** AI SDK 6+ may report a token count as `{ total }` instead of a number. */
export declare function tokenCount(value: unknown): number | undefined;
export declare function normalizeUsage(usage: unknown): NormalizedUsage | undefined;
export declare function readFinishReason(value: unknown): string | undefined;
/**
 * A turn that stops because `maxSteps` cut off another tool call is not a
 * completed answer. Other provider reasons pass through.
 */
export declare function normalizeFinishReason(raw: unknown, steps: number, maxSteps: number): FinishReason;
//# sourceMappingURL=normalize.d.ts.map