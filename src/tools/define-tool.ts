import { AgentConfigError } from "../errors.js";
import { assertSupportedSchema, type InferJsonSchema, type JsonSchema } from "./json-schema.js";

const TOOL_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const RISKS = new Set(["read_only", "destructive", "open_world"]);
const EXECUTION_TYPES = new Set(["http", "mcp", "composed", "builtin"]);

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

export function isReservedToolName(name: string): boolean {
  return (
    name === "load_skill" || name.startsWith("transfer_to_") || name.startsWith("delegate_to_")
  );
}

export function assertToolName(name: string): void {
  if (!TOOL_NAME.test(name) || isReservedToolName(name)) {
    throw new AgentConfigError(
      `Invalid tool name "${name}". Tool names must match ${TOOL_NAME} and must not be load_skill or a transfer_to_/delegate_to_ route.`,
    );
  }
}

export function permissionMode(permission: unknown): "allow" | "ask" | "deny" | undefined {
  const raw =
    typeof permission === "string"
      ? permission
      : permission && typeof permission === "object" && "mode" in permission
        ? (permission as { mode?: unknown }).mode
        : undefined;
  if (raw === undefined) return undefined;
  if (raw === "allow" || raw === "ask" || raw === "deny") return raw;
  throw new AgentConfigError(`Unsupported tool permission mode "${String(raw)}"`);
}

export function defineTool<const S extends JsonSchema>(definition: {
  description: string;
  inputSchema: S;
  execute: (args: InferJsonSchema<S>, context: ToolExecutionContext) => Promise<unknown>;
  permission?: unknown;
  riskCategory?: "read_only" | "destructive" | "open_world";
  executionType?: "http" | "mcp" | "composed" | "builtin";
}): DefinedTool<InferJsonSchema<S>> {
  if (typeof definition.description !== "string" || definition.description.trim() === "") {
    throw new AgentConfigError("Tool description is required");
  }
  if (
    !definition.inputSchema ||
    typeof definition.inputSchema !== "object" ||
    definition.inputSchema.type !== "object"
  ) {
    throw new AgentConfigError("Tool inputSchema must be a JSON Schema object");
  }
  assertSupportedSchema(definition.inputSchema);
  if (typeof definition.execute !== "function") {
    throw new AgentConfigError("Tool execute function is required");
  }
  if (definition.riskCategory !== undefined && !RISKS.has(definition.riskCategory)) {
    throw new AgentConfigError(
      `Unsupported tool riskCategory "${String(definition.riskCategory)}"`,
    );
  }
  if (definition.executionType !== undefined && !EXECUTION_TYPES.has(definition.executionType)) {
    throw new AgentConfigError(
      `Unsupported tool executionType "${String(definition.executionType)}"`,
    );
  }
  const mode = permissionMode(definition.permission);
  return {
    description: definition.description,
    inputSchema: definition.inputSchema,
    ...(definition.permission !== undefined ? { permission: definition.permission } : {}),
    ...(definition.riskCategory !== undefined ? { riskCategory: definition.riskCategory } : {}),
    ...(definition.executionType !== undefined ? { executionType: definition.executionType } : {}),
    requiresApproval: mode === "ask",
    denied: mode === "deny",
    execute: definition.execute,
  };
}
