import type { LanguageModel } from "ai";
import { createAgent, defineSkill, defineTool } from "../src/index.js";

const readFile = defineTool({
  description: "Read a file in this project",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
    additionalProperties: false,
  },
  execute: async ({ path }) => `mocked contents of ${path}`,
});

const codeReview = defineSkill({
  id: "code-review",
  description: "Checklist for reviewing JavaScript",
  instructions: "Check edge cases, numeric sorting, and input mutation.",
  requiresTools: ["readFile"],
});

let step = 0;
const model = {
  specificationVersion: "v2" as const,
  provider: "example",
  modelId: "example-model",
  supportedUrls: {},
  async doGenerate() {
    step += 1;
    if (step === 1) {
      return {
        content: [
          {
            type: "tool-call" as const,
            toolCallId: "call_skill",
            toolName: "load_skill",
            input: JSON.stringify({ id: "code-review" }),
          },
        ],
        finishReason: "tool-calls" as const,
        usage: { inputTokens: 4, outputTokens: 2 },
        warnings: [],
      };
    }
    if (step === 2) {
      return {
        content: [
          {
            type: "tool-call" as const,
            toolCallId: "call_read",
            toolName: "readFile",
            input: JSON.stringify({ path: "src/median.ts" }),
          },
        ],
        finishReason: "tool-calls" as const,
        usage: { inputTokens: 6, outputTokens: 2 },
        warnings: [],
      };
    }
    return {
      content: [{ type: "text" as const, text: "Sort a copy. Do not mutate the input array." }],
      finishReason: "stop" as const,
      usage: { inputTokens: 8, outputTokens: 6 },
      warnings: [],
    };
  },
};

const reviewer = createAgent({
  id: "reviewer",
  model: model as unknown as LanguageModel,
  instructions: "Review code and explain correctness issues.",
  tools: { readFile },
  skills: [codeReview],
  maxSteps: 6,
});

const { text, finishReason } = await reviewer.run({ prompt: "Review src/median.ts" });
console.log(`${finishReason}: ${text}`);
