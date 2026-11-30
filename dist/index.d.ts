/** npm name of the authoring entry (`createAgent`, `defineTool`, `defineSkill`). */
export declare const PACKAGE_NAME = "@anter-ai/agent";
export { createAgent } from "./agent/create-agent.js";
export { AgentConfigError } from "./errors.js";
export { MAX_SKILL_INSTRUCTION_CHARS, defineSkill } from "./skills/define-skill.js";
export { defineTool } from "./tools/define-tool.js";
export type { Agent, AgentBindings, AgentDefinition, AgentMessage, AgentRunInput, AgentRunResult, AgentStream, AgentStreamEvent, AgentToolBinding, CreateAgentConfig, } from "./agent/agent.types.js";
export type { FinishReason, NormalizedUsage } from "./execution/execution.types.js";
export type { DefinedSkill } from "./skills/define-skill.js";
export type { DefinedTool, ToolExecutionContext } from "./tools/define-tool.js";
export type { JsonSchema } from "./tools/json-schema.js";
//# sourceMappingURL=index.d.ts.map