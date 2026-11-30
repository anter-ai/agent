import type { LoopToolDefinition } from "../execution/execution.types.js";
import type { DefinedTool } from "./define-tool.js";
export declare function stringifyToolOutput(output: unknown): string;
/**
 * Binds one authored tool for standalone execution.
 * Approval-required tools fail closed: this package has no approval mechanism.
 * Denied tools never call the host. Invalid arguments never call the host.
 */
export declare function callDefinedTool(name: string, tool: DefinedTool<any>, args: unknown, options: {
    toolCallId?: string;
    abortSignal?: AbortSignal;
} | undefined, enforceStandalonePermission: boolean): Promise<string>;
export declare function bindTool(name: string, tool: DefinedTool<any>): LoopToolDefinition;
//# sourceMappingURL=bind-tool.d.ts.map