import type { GenerateTextResult, LanguageModel, ModelMessage, StreamTextResult } from "ai";
import type { LoopToolCallTrace, LoopToolDefinition } from "./execution.types.js";
/**
 * Zero-port agentic tool-calling loop over the Vercel AI SDK: multi-vendor model
 * in, `{model, systemPrompt, messages, tools}` in, a resolved answer or an
 * ai-sdk-native stream out. No agent directory, provider resolver, conversation
 * memory, usage recorder, or legacy SSE translation — those are `ModelRunner`
 * concerns (the adapter layer above this file). This module is the part of
 * `model/` that's safe to use standalone, with nothing but `ai`/`@ai-sdk/*`.
 */
/**
 * Models that reject the `temperature` sampling parameter — sending it returns a 400.
 * - OpenAI o1/o3/o4 reasoning models.
 * - OpenAI gpt-5 family reasoning models (gpt-5, gpt-5-mini, gpt-5.4-nano, …). The AI SDK
 *   strips `temperature` for these itself, but logs an "AI SDK Warning … temperature is not
 *   supported for reasoning models" on every call when it is sent. `gpt-5-chat*` is the
 *   non-reasoning variant and still accepts it — the same carve-out the AI SDK makes.
 * - Anthropic Claude Opus 4.7 / 4.8 and the Claude 5 family (Sonnet 5) — sampling
 *   params (temperature/top_p/top_k) were removed starting with Opus 4.7 and carried
 *   into Claude 5. Earlier Opus, Sonnet 4.6, and Haiku 4.5 still accept temperature.
 */
export declare const omitsTemperature: (name: string) => boolean;
/**
 * Error thrown when tools fail consecutively exceeding the failure threshold (default 3),
 * halting the turn to prevent runaway failure loops.
 */
export declare class ToolFailureHaltError extends Error {
    constructor(message: string);
}
/**
 * Adapts host-supplied {@link LoopToolDefinition}s into the ai-sdk `tools` map
 * shape, wrapping each `execute` so every call/result is redacted and appended to
 * `toolCalls` (success or failure alike), and optionally reporting each outcome via
 * `onToolExec` (e.g. so a caller can drive its own telemetry counters). A tool that
 * throws is converted into a string error result rather than rethrown, so one
 * failing tool call never aborts the model's step loop. If 3 consecutive tool calls
 * fail, a {@link ToolFailureHaltError} is thrown to halt the loop.
 *
 * @param tools The resolved tool definitions available for this run.
 * @param toolCalls Mutable trace array this call's tool invocations are appended to.
 * @param onToolExec Optional callback fired before/after each tool execution with its name and status.
 * @returns The ai-sdk tools map, or `undefined` when `tools` is empty (ai-sdk treats
 *   an empty map differently than omitting the option in some code paths).
 */
export declare function buildLoopTools(tools: LoopToolDefinition[], toolCalls: LoopToolCallTrace, onToolExec?: (toolName: string, status: "start" | "success" | "error") => void, getCurrentStep?: () => number, onHalt?: (err: ToolFailureHaltError) => void): {
    [k: string]: {
        description: string;
        inputSchema: import("ai").Schema<unknown>;
        execute: LoopToolExecute;
    };
} | undefined;
type LoopToolExecute = (args: Record<string, unknown>, sdkOptions: {
    toolCallId: string;
    abortSignal?: AbortSignal;
}) => Promise<string>;
/** Shared param shape between {@link runAgentLoop} and {@link streamAgentLoop}. */
interface AgentLoopBaseParams {
    model: LanguageModel;
    /** Model name/id, consulted only for the {@link omitsTemperature} quirk table. */
    modelName: string;
    systemPrompt: string;
    messages: ModelMessage[];
    tools?: LoopToolDefinition[];
    maxSteps: number;
    /** Sampling temperature; silently dropped when `modelName` rejects it. */
    temperature?: number;
    maxOutputTokens?: number;
    /**
     * Forces `temperature` to be dropped regardless of {@link omitsTemperature}'s
     * model-name allowlist — set when the caller requested Anthropic-shaped extended
     * thinking, which rejects `temperature` for any Claude model, not just the ones in
     * that static table. See `./provider/create-model.js`'s `omitsTemperatureForReasoning`.
     */
    omitTemperature?: boolean;
    abortSignal?: AbortSignal;
    onToolExec?: (toolName: string, status: "start" | "success" | "error") => void;
    /**
     * Vendor-specific call options (e.g. Anthropic `thinking`, OpenAI `reasoningEffort`)
     * merged verbatim into the `generateText`/`streamText` call. This file never
     * interprets the contents — it's built upstream in `./provider/create-model.js`'s
     * `buildReasoningProviderOptions`, which is the only place that knows what any of
     * these keys mean.
     */
    providerOptions?: Record<string, unknown>;
}
/** Params for {@link runAgentLoop}. */
export interface RunAgentLoopParams extends AgentLoopBaseParams {
    onStepFinish?: (step: {
        usage?: {
            inputTokens?: number;
            outputTokens?: number;
        };
        reasoningText?: string;
    }) => void;
}
/** Result of a completed {@link runAgentLoop} call. */
export interface RunAgentLoopResult {
    /** The raw ai-sdk `generateText` result, for callers that need provider metadata/usage/steps. */
    result: GenerateTextResult<any, any, any>;
    /** Every tool invocation made during the run, success or failure. */
    toolCalls: LoopToolCallTrace;
    /** The last non-empty step's text, falling back to `result.text`. */
    output: string;
}
/**
 * Resolves a multi-step turn's user-facing output: the LAST step that produced
 * non-whitespace text wins. A tool-calling turn commonly narrates before it acts
 * ("Let me check that…" → tool call → "It shipped Tuesday."); only the final answer is
 * the turn's output, so earlier steps' text is dropped rather than concatenated.
 *
 * Shared by both execution paths on purpose — `runAgentLoop` (batch) reads it off the
 * completed `steps` array, `ModelRunner.runStream` feeds it the per-step text collected
 * from `onStepFinish` — so a streamed turn and a generated turn can never resolve the
 * same conversation to different outputs.
 *
 * @param stepTexts Each step's own text, in step order; holes/blank entries are fine.
 * @returns The last non-blank step text, or `undefined` when no step produced any.
 */
export declare function pickLastNonEmptyStepText(stepTexts: Array<string | undefined>): string | undefined;
/**
 * Runs a single synchronous agentic tool-calling loop via `generateText`, with no
 * dependency beyond `ai`/`@ai-sdk/*` — no directory lookup, no memory, no billing,
 * no legacy event translation.
 *
 * @param params The model, prompt, messages, tools, and step/sampling limits for the run.
 * @returns The raw ai-sdk result, the tool-call trace, and the resolved output text.
 */
export declare function runAgentLoop(params: RunAgentLoopParams): Promise<RunAgentLoopResult>;
/** Params for {@link streamAgentLoop}. */
export interface StreamAgentLoopParams extends AgentLoopBaseParams {
    onStepFinish?: (step: unknown) => void;
    onFinish?: (info: {
        usage: {
            inputTokens?: number;
            outputTokens?: number;
        };
    }) => void;
}
/** Live handles returned by {@link streamAgentLoop}; the ai-sdk stream, passed through. */
export interface StreamAgentLoopHandle {
    /** Raw ai-sdk `fullStream` part iterator — translation to any wire protocol is the caller's job. */
    fullStream: StreamTextResult<any, any, any>["fullStream"];
    /** Resolves to the full final text once the stream completes. */
    text: StreamTextResult<any, any, any>["text"];
    /** Resolves to the provider response metadata once available. */
    response: StreamTextResult<any, any, any>["response"];
    /** Every tool invocation made during the run; populated as the stream is consumed. */
    toolCalls: LoopToolCallTrace;
    /** Provider finish reason once the stream completes, when the SDK exposes one. */
    finishReason?: Promise<string>;
}
/**
 * Starts a streaming agentic tool-calling loop via `streamText`, with no
 * dependency beyond `ai`/`@ai-sdk/*`. Returns the ai-sdk stream handles verbatim —
 * the caller decides how (or whether) to translate parts into its own wire protocol.
 *
 * @param params The model, prompt, messages, tools, and step/sampling limits for the run.
 * @returns The live stream handles plus the tool-call trace, mutated as the stream is consumed.
 */
export declare function streamAgentLoop(params: StreamAgentLoopParams): StreamAgentLoopHandle;
export {};
//# sourceMappingURL=agent-loop.d.ts.map