import type { LanguageModel, ModelMessage } from "ai";
import type { FinishReason, LoopToolExecuteOptions, NormalizedUsage } from "../execution/execution.types.js";
import type { DefinedSkill } from "../skills/define-skill.js";
import type { DefinedTool } from "../tools/define-tool.js";
import type { RuntimeToolMetadata } from "../tools/runtime-metadata.js";
export interface AgentMessage {
    role: "user" | "assistant";
    content: string;
}
export declare function isAgentRole(role: unknown): role is AgentMessage["role"];
export interface AgentRunInput {
    /** A new user turn. Appended after `messages` when both are set. */
    prompt?: string;
    /** Prior user and assistant turns. The agent does not store these between runs. */
    messages?: readonly AgentMessage[];
    signal?: AbortSignal;
}
export interface AgentRunResult {
    text: string;
    finishReason: FinishReason;
    usage?: NormalizedUsage;
    steps: number;
}
export type AgentStreamEvent = {
    type: "text-delta";
    text: string;
} | {
    type: "tool-call";
    toolCallId: string;
    toolName: string;
    input: unknown;
} | {
    type: "tool-result";
    toolCallId: string;
    toolName: string;
    output: string;
} | {
    type: "error";
    message: string;
} | {
    type: "finish";
    finishReason: FinishReason;
    usage?: NormalizedUsage;
};
export interface AgentStream extends AsyncIterable<AgentStreamEvent> {
    /**
     * Resolves when the iterator finishes. Cancellation, an abandoned iterator,
     * and provider or tool-loop failures reject this promise. Partial events
     * already yielded stay yielded.
     */
    result: Promise<AgentRunResult>;
}
export interface AgentDefinition {
    readonly id: string;
    readonly description?: string;
    readonly instructions: string;
    readonly maxSteps: number;
    readonly toolNames: readonly string[];
    readonly skillIds: readonly string[];
}
/**
 * One executable tool a graph adapter can bind without rebuilding the definition.
 * `execute` validates arguments and calls the host. It does not apply standalone
 * approval policy — graph execution uses the runtime approval gate.
 */
export interface AgentToolBinding extends RuntimeToolMetadata {
    readonly name: string;
    readonly description: string;
    readonly inputSchema: Record<string, unknown>;
    execute(args: Record<string, unknown>, options?: LoopToolExecuteOptions): Promise<string>;
}
/** In-memory capabilities for one agent. Model handles and callbacks stay here. */
export interface AgentBindings {
    readonly id: string;
    readonly description?: string;
    readonly instructions: string;
    readonly modelName: string;
    readonly model: LanguageModel;
    readonly maxSteps: number;
    readonly tools: readonly AgentToolBinding[];
    readonly skills: readonly DefinedSkill[];
}
export interface Agent {
    readonly id: string;
    readonly definition: AgentDefinition;
    /** Preconfigured model. Stays in host memory and is never serialized. */
    readonly model: LanguageModel;
    /** Tools, skills, and the model handle a graph adapter binds for this agent. */
    readonly bindings: AgentBindings;
    run(input: AgentRunInput): Promise<AgentRunResult>;
    stream(input: AgentRunInput): AgentStream;
}
export interface CreateAgentConfig {
    id: string;
    description?: string;
    model: LanguageModel;
    instructions: string;
    tools?: Record<string, DefinedTool<any>>;
    skills?: readonly DefinedSkill[];
    maxSteps?: number;
}
export type PreparedTurn = {
    messages: ModelMessage[];
    signal?: AbortSignal;
};
//# sourceMappingURL=agent.types.d.ts.map