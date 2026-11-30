import type { LanguageModel } from "ai";
import { createAgent } from "../src/index.js";
import { scriptedModel } from "./lib/mock-model.js";

const agent = createAgent({
  id: "streaming",
  instructions: "Answer briefly.",
  model: scriptedModel([{ text: "Streaming works." }]) as unknown as LanguageModel,
});
const stream = agent.stream({ prompt: "Say hello." });
for await (const event of stream) {
  if (event.type === "text-delta") process.stdout.write(event.text);
}
console.log("\nResult:", await stream.result);
