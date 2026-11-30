import type { DefinedTool } from "./define-tool.js";
import { permissionMode } from "./define-tool.js";

export interface RuntimeToolMetadata {
  /** `null` inherits the active node's permission mode. */
  permission: { mode: "allow" | "ask" | "deny" } | null;
  /**
   * Omitted risk is `destructive`. In the full runtime that fails closed into
   * approval except in autonomous mode.
   */
  riskCategory: "read_only" | "destructive" | "open_world";
  /** Omitted execution type is `http`, which does not bypass the approval gate. */
  executionType: "http" | "mcp" | "composed" | "builtin";
}

/** Conservative metadata for a graph `ToolResolver`. Skill text cannot change this. */
export function runtimeToolMetadata(tool: DefinedTool<any>): RuntimeToolMetadata {
  const mode = permissionMode(tool.permission);
  return {
    permission: mode === undefined ? null : { mode },
    riskCategory: tool.riskCategory ?? "destructive",
    executionType: tool.executionType ?? "http",
  };
}
