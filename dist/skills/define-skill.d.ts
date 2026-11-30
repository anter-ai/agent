/** Returned skill text longer than this is rejected instead of truncated. */
export declare const MAX_SKILL_INSTRUCTION_CHARS = 32000;
export interface DefinedSkill {
    readonly id: string;
    readonly description: string;
    readonly requiresTools: readonly string[];
    loadInstructions(): Promise<string>;
}
export declare function defineSkill(definition: {
    id: string;
    description: string;
    instructions?: string;
    load?: () => Promise<string>;
    requiresTools?: readonly string[];
}): DefinedSkill;
//# sourceMappingURL=define-skill.d.ts.map