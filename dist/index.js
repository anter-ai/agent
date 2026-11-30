/** npm name of the authoring entry (`createAgent`, `defineTool`, `defineSkill`). */
export const PACKAGE_NAME = "@anter-ai/agent";
export { createAgent } from "./agent/create-agent.js";
export { AgentConfigError } from "./errors.js";
export { MAX_SKILL_INSTRUCTION_CHARS, defineSkill } from "./skills/define-skill.js";
export { defineTool } from "./tools/define-tool.js";
