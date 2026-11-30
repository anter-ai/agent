import { type InferJsonSchema, type JsonSchema } from "./json-schema.js";
export interface ToolExecutionContext {
    signal?: AbortSignal;
    toolCallId?: string;
}
export interface DefinedTool<TArgs> {
    readonly description: string;
    readonly inputSchema: JsonSchema;
    readonly permission?: unknown;
    readonly riskCategory?: "read_only" | "destructive" | "open_world";
    readonly executionType?: "http" | "mcp" | "composed" | "builtin";
    readonly requiresApproval: boolean;
    readonly denied: boolean;
    execute: (args: TArgs, context: ToolExecutionContext) => Promise<unknown>;
}
export declare function isReservedToolName(name: string): boolean;
export declare function assertToolName(name: string): void;
export declare function permissionMode(permission: unknown): "allow" | "ask" | "deny" | undefined;
export declare function defineTool<const S extends JsonSchema>(definition: {
    description: string;
    inputSchema: S;
    execute: (args: InferJsonSchema<S>, context: ToolExecutionContext) => Promise<unknown>;
    permission?: unknown;
    riskCategory?: "read_only" | "destructive" | "open_world";
    executionType?: "http" | "mcp" | "composed" | "builtin";
}): DefinedTool<InferJsonSchema<S>>;
//# sourceMappingURL=define-tool.d.ts.map