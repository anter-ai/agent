/**
 * Tool and trace shapes for the shared model loop.
 *
 * These match the runtime `LlmClient` tool trace structurally so an adapter can
 * pass runtime tool definitions through without converting call records.
 */
export declare const DEFAULT_MAX_STEPS = 8;
export declare const DEFAULT_TEMPERATURE = 0.3;
export interface LoopToolExecuteOptions {
    toolCallId?: string;
    abortSignal?: AbortSignal;
}
export interface LoopToolDefinition {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    execute: (args: Record<string, unknown>, options?: LoopToolExecuteOptions) => Promise<string>;
    mergeConcurrentCalls?: (argsList: Record<string, unknown>[]) => Record<string, unknown>;
}
export interface LoopToolCallEntry {
    id?: string;
    name: string;
    args: Record<string, unknown>;
    output: string | null;
    error: string | null;
    llmStep?: number;
}
export type LoopToolCallTrace = LoopToolCallEntry[];
export type FinishReason = "stop" | "length" | "tool-calls" | "step-limit" | "content-filter" | "error" | "other";
export interface NormalizedUsage {
    inputTokens?: number;
    outputTokens?: number;
}
//# sourceMappingURL=execution.types.d.ts.map