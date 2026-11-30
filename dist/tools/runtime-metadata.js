import { permissionMode } from "./define-tool.js";
/** Conservative metadata for a graph `ToolResolver`. Skill text cannot change this. */
export function runtimeToolMetadata(tool) {
    const mode = permissionMode(tool.permission);
    return {
        permission: mode === undefined ? null : { mode },
        riskCategory: tool.riskCategory ?? "destructive",
        executionType: tool.executionType ?? "http",
    };
}
