/** npm subpath of the shared execution loop. */
export declare const LOOP_ENTRY = "@anter-ai/agent/loop";
export { ToolFailureHaltError, buildLoopTools, omitsTemperature, pickLastNonEmptyStepText, runAgentLoop, streamAgentLoop, } from "./execution/agent-loop.js";
export { DEFAULT_MAX_STEPS, DEFAULT_TEMPERATURE } from "./execution/execution.types.js";
export { normalizeFinishReason, normalizeUsage, readFinishReason, tokenCount, } from "./execution/normalize.js";
export { redactToolInput } from "./execution/redact-tool-input.js";
export { runtimeToolMetadata } from "./tools/runtime-metadata.js";
export type { FinishReason, LoopToolCallEntry, LoopToolCallTrace, LoopToolDefinition, NormalizedUsage, } from "./execution/execution.types.js";
export type { RunAgentLoopParams, RunAgentLoopResult, StreamAgentLoopHandle, StreamAgentLoopParams, } from "./execution/agent-loop.js";
export type { RuntimeToolMetadata } from "./tools/runtime-metadata.js";
//# sourceMappingURL=loop.d.ts.map