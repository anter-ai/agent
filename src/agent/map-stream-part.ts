import { redactToolInput } from "../execution/redact-tool-input.js";
import type { AgentStreamEvent } from "./agent.types.js";

function textOf(part: Record<string, unknown>): string {
  if (typeof part.text === "string") return part.text;
  if (typeof part.textDelta === "string") return part.textDelta;
  if (typeof part.delta === "string") return part.delta;
  return "";
}

function parseInput(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function outputText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  return JSON.stringify(value) ?? "";
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Stream error";
}

/** Maps one AI SDK stream part into a public event. Unknown parts are skipped. */
export function mapStreamPart(part: unknown): AgentStreamEvent | undefined {
  if (!part || typeof part !== "object" || !("type" in part)) return undefined;
  const record = part as Record<string, unknown>;
  switch (record.type) {
    case "text-delta":
      return { type: "text-delta", text: textOf(record) };
    case "tool-call":
      return {
        type: "tool-call",
        toolCallId: typeof record.toolCallId === "string" ? record.toolCallId : "",
        toolName: typeof record.toolName === "string" ? record.toolName : "",
        input: redactToolInput(parseInput(record.input ?? record.args)),
      };
    case "tool-result":
      return {
        type: "tool-result",
        toolCallId: typeof record.toolCallId === "string" ? record.toolCallId : "",
        toolName: typeof record.toolName === "string" ? record.toolName : "",
        output: outputText(record.output ?? record.result),
      };
    case "tool-error":
    case "error":
      return { type: "error", message: errorMessage(record.error ?? record.message) };
    default:
      return undefined;
  }
}
