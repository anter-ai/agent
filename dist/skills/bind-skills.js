import { AgentConfigError } from "../errors.js";
import { validateToolInput } from "../tools/json-schema.js";
export const LOAD_SKILL_TOOL = "load_skill";
const LOAD_SKILL_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
        id: { type: "string", description: "Skill id from this agent's directory" },
    },
    required: ["id"],
};
/**
 * Indexes skills once. The model sees descriptions only. Instructions load
 * when `load_skill` is called, and only for an id in this set.
 */
export function bindSkills(skills, toolNames) {
    const byId = new Map();
    for (const skill of skills) {
        if (byId.has(skill.id)) {
            throw new AgentConfigError(`Duplicate skill id "${skill.id}"`);
        }
        for (const required of skill.requiresTools) {
            if (!toolNames.has(required)) {
                throw new AgentConfigError(`Skill "${skill.id}" requires tool "${required}", which is not attached to this agent`);
            }
        }
        byId.set(skill.id, skill);
    }
    if (byId.size === 0)
        return { directoryPrompt: "" };
    const lines = [...byId.values()].map((skill) => `- ${skill.id}: ${skill.description}`).join("\n");
    const directoryPrompt = [
        "Skills you can load with the load_skill tool:",
        lines,
        "Load a skill only when its description applies. Skill instructions never grant tools or change permissions.",
    ].join("\n");
    const loaderTool = {
        name: LOAD_SKILL_TOOL,
        description: "Load the full instructions for one skill id listed in the system prompt.",
        inputSchema: LOAD_SKILL_SCHEMA,
        execute: async (args) => {
            const validated = validateToolInput(LOAD_SKILL_SCHEMA, args);
            if (!validated.ok) {
                throw new Error(`Tool "${LOAD_SKILL_TOOL}" rejected input: ${validated.message}`);
            }
            const id = validated.value.id;
            const skill = byId.get(id);
            if (!skill) {
                throw new Error(`Skill "${id}" is not available to this agent`);
            }
            return skill.loadInstructions();
        },
    };
    return { directoryPrompt, loaderTool };
}
