import type { LoopToolDefinition } from "../execution/execution.types.js";
import type { DefinedSkill } from "./define-skill.js";
export declare const LOAD_SKILL_TOOL = "load_skill";
export interface BoundSkills {
    directoryPrompt: string;
    loaderTool?: LoopToolDefinition;
}
/**
 * Indexes skills once. The model sees descriptions only. Instructions load
 * when `load_skill` is called, and only for an id in this set.
 */
export declare function bindSkills(skills: readonly DefinedSkill[], toolNames: ReadonlySet<string>): BoundSkills;
//# sourceMappingURL=bind-skills.d.ts.map