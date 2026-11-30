import type { LoopToolDefinition } from "../execution/execution.types.js";
import { validateToolInput } from "./json-schema.js";
import type { DefinedTool } from "./define-tool.js";

export function stringifyToolOutput(output: unknown): string {
  if (typeof output === "string") return output;
  if (output === undefined) return "";
  return JSON.stringify(output) ?? "";
}

/**
 * Binds one authored tool for standalone execution.
 * Approval-required tools fail closed: this package has no approval mechanism.
 * Denied tools never call the host. Invalid arguments never call the host.
 */
export async function callDefinedTool(
  name: string,
  tool: DefinedTool<any>,
  args: unknown,
  options: { toolCallId?: string; abortSignal?: AbortSignal } | undefined,
  enforceStandalonePermission: boolean,
): Promise<string> {
  if (enforceStandalonePermission && tool.denied) {
    throw new Error(`Tool "${name}" is denied`);
  }
  if (enforceStandalonePermission && tool.requiresApproval) {
    throw new Error(
      `Tool "${name}" requires approval and standalone execution has no approval mechanism`,
    );
  }
  const validated = validateToolInput(tool.inputSchema, args);
  if (!validated.ok) {
    throw new Error(`Tool "${name}" rejected input: ${validated.message}`);
  }
  const output = await tool.execute(validated.value, {
    signal: options?.abortSignal,
    toolCallId: options?.toolCallId,
  });
  return stringifyToolOutput(output);
}

export function bindTool(name: string, tool: DefinedTool<any>): LoopToolDefinition {
  return {
    name,
    description: tool.description,
    inputSchema: tool.inputSchema as Record<string, unknown>,
    execute: (args, options) => callDefinedTool(name, tool, args, options, true),
  };
}
