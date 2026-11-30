import type { LanguageModel } from "ai";
import { createAgent, defineTool } from "../src/index.js";
import { scriptedModel } from "./lib/mock-model.js";

const researcher = createAgent({
  id: "researcher",
  instructions: "Identify an edge case.",
  model: scriptedModel([{ text: "An empty array has no median." }]) as unknown as LanguageModel,
});

// This application-owned tool invokes another agent and returns its answer.
// The caller's abort signal is forwarded to the delegated run.
const askResearcher = defineTool({
  description: "Ask a researcher to identify an edge case.",
  inputSchema: {
    type: "object",
    properties: { task: { type: "string" } },
    required: ["task"],
    additionalProperties: false,
  },
  execute: async ({ task }, { signal }) => {
    const result = await researcher.run({ prompt: task, signal });
    console.log("Researcher:", result.text);
    return result.text;
  },
});

const reviewer = createAgent({
  id: "reviewer",
  instructions: "Use the researcher when you need an edge case, then finish the review.",
  model: scriptedModel([
    { toolCalls: [{ name: "askResearcher", input: { task: "Find a median edge case." } }] },
    { text: "Check for an empty array before calculating the median." },
  ]) as unknown as LanguageModel,
  tools: { askResearcher },
});
const result = await reviewer.run({ prompt: "Review the median function." });
console.log("Reviewer:", result.text);
