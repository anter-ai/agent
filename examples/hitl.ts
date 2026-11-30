import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import type { LanguageModel } from "ai";
import { createAgent, defineTool } from "../src/index.js";
import { scriptedModel } from "./lib/mock-model.js";

// The application owns the approval prompt and the action.
const sendMessage = defineTool({
  description: "Ask for approval, then send a message.",
  inputSchema: {
    type: "object",
    properties: { message: { type: "string" } },
    required: ["message"],
    additionalProperties: false,
  },
  // The callback owns approval. The SDK's permission: "ask" blocks the callback.
  permission: "allow",
  execute: async ({ message }, { signal }) => {
    const terminal = createInterface({ input: stdin, output: stdout });
    let answer: string;
    try {
      answer = await terminal.question(`Send message "${message}"? [yes/no] `, { signal });
    } finally {
      terminal.close();
    }

    signal?.throwIfAborted();
    if (answer.trim().toLowerCase() !== "yes") {
      const result = "Approval denied. Message was not sent.";
      console.log("Tool result:", result);
      return result;
    }

    // Replace this simulated action with the application's actual operation.
    console.log(`Message sent: ${message}`);
    const result = "Message sent successfully.";
    console.log("Tool result:", result);
    return result;
  },
});

const agent = createAgent({
  id: "messenger",
  instructions: "Use the sendMessage tool and report its result.",
  model: scriptedModel([
    { toolCalls: [{ name: "sendMessage", input: { message: "Hello from the agent." } }] },
    { text: "The tool call finished. See the tool result above." },
  ]) as unknown as LanguageModel,
  tools: { sendMessage },
});

const result = await agent.run({ prompt: "Send a greeting." });
console.log("Agent:", result.text);
