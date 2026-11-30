import { AgentConfigError } from "../errors.js";

/** Returned skill text longer than this is rejected instead of truncated. */
export const MAX_SKILL_INSTRUCTION_CHARS = 32_000;

const SKILL_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TOOL_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

export interface DefinedSkill {
  readonly id: string;
  readonly description: string;
  readonly requiresTools: readonly string[];
  loadInstructions(): Promise<string>;
}

async function boundedInstructions(id: string, text: unknown): Promise<string> {
  if (typeof text !== "string" || text.trim() === "") {
    throw new Error(`Skill "${id}" returned empty instructions`);
  }
  if (text.length > MAX_SKILL_INSTRUCTION_CHARS) {
    throw new Error(`Skill "${id}" instructions exceed ${MAX_SKILL_INSTRUCTION_CHARS} characters`);
  }
  return text;
}

export function defineSkill(definition: {
  id: string;
  description: string;
  instructions?: string;
  load?: () => Promise<string>;
  requiresTools?: readonly string[];
}): DefinedSkill {
  if (!SKILL_ID.test(definition.id)) {
    throw new AgentConfigError(
      `Invalid skill id "${definition.id}". Use a lowercase id such as "code-review".`,
    );
  }
  if (typeof definition.description !== "string" || definition.description.trim() === "") {
    throw new AgentConfigError(`Skill "${definition.id}" requires a description`);
  }
  const hasText = typeof definition.instructions === "string";
  const hasLoad = typeof definition.load === "function";
  if (hasText === hasLoad) {
    throw new AgentConfigError(
      `Skill "${definition.id}" requires exactly one of instructions or load`,
    );
  }
  const requiresTools = definition.requiresTools ?? [];
  for (const name of requiresTools) {
    if (!TOOL_NAME.test(name)) {
      throw new AgentConfigError(`Skill "${definition.id}" requires invalid tool name "${name}"`);
    }
  }
  const instructions = definition.instructions;
  const load = definition.load;
  return {
    id: definition.id,
    description: definition.description,
    requiresTools,
    loadInstructions: () =>
      hasText
        ? boundedInstructions(definition.id, instructions)
        : Promise.resolve()
            .then(() => load!())
            .then((text) => boundedInstructions(definition.id, text)),
  };
}
