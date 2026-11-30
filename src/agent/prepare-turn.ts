import type { ModelMessage } from "ai";
import { AgentConfigError } from "../errors.js";
import { isAgentRole, type AgentRunInput, type PreparedTurn } from "./agent.types.js";

export function prepareTurn(input: AgentRunInput): PreparedTurn {
  if (!input || typeof input !== "object") {
    throw new AgentConfigError("run requires a prompt or messages");
  }
  const messages: ModelMessage[] = [];
  if (input.messages !== undefined) {
    if (!Array.isArray(input.messages)) {
      throw new AgentConfigError("messages must be an array");
    }
    for (const message of input.messages) {
      if (!message || !isAgentRole(message.role)) {
        throw new AgentConfigError('Each message needs role "user" or "assistant"');
      }
      if (typeof message.content !== "string") {
        throw new AgentConfigError("Message content must be a string");
      }
      messages.push({ role: message.role, content: message.content });
    }
  }
  if (input.prompt !== undefined) {
    if (typeof input.prompt !== "string" || input.prompt.trim() === "") {
      throw new AgentConfigError("prompt must be a non-empty string");
    }
    messages.push({ role: "user", content: input.prompt });
  }
  if (messages.length === 0) {
    throw new AgentConfigError("run requires a prompt or messages");
  }
  return input.signal === undefined ? { messages } : { messages, signal: input.signal };
}
