import type { LanguageModel } from "ai";
import { createAgent } from "../src/index.js";

const model = {
  specificationVersion: "v2" as const,
  provider: "example",
  modelId: "example-model",
  supportedUrls: {},
  async doGenerate() {
    return {
      content: [{ type: "text" as const, text: "Ship the smaller loop." }],
      finishReason: "stop" as const,
      usage: { inputTokens: 8, outputTokens: 5 },
      warnings: [],
    };
  },
  async doStream() {
    return {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "text" });
          controller.enqueue({ type: "text-delta", id: "text", delta: "Ship the smaller loop." });
          controller.enqueue({ type: "text-end", id: "text" });
          controller.enqueue({
            type: "finish",
            finishReason: "stop",
            usage: { inputTokens: 8, outputTokens: 5 },
          });
          controller.close();
        },
      }),
    };
  },
};

const reviewer = createAgent({
  id: "reviewer",
  description: "Explains one correctness issue.",
  model: model as unknown as LanguageModel,
  instructions: "Answer in one sentence.",
  maxSteps: 2,
});

const { text, finishReason } = await reviewer.run({ prompt: "What should this review say?" });
console.log(`${finishReason}: ${text}`);
