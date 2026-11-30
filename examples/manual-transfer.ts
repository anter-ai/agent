import type { LanguageModel } from "ai";
import { createAgent } from "../src/index.js";
import { scriptedModel } from "./lib/mock-model.js";

// The application chooses the next agent and the context it receives.
const triage = createAgent({
  id: "triage",
  instructions: "Summarize the request for a code reviewer.",
  model: scriptedModel([
    { text: "Review the median function for edge cases." },
  ]) as unknown as LanguageModel,
});
const reviewer = createAgent({
  id: "reviewer",
  instructions: "Review the supplied request.",
  model: scriptedModel([
    { text: "Handle an empty input before calculating the median." },
  ]) as unknown as LanguageModel,
});

const request = "Review my median function.";
const triageResult = await triage.run({ prompt: request });
const review = await reviewer.run({
  prompt: `Original request: ${request}\nTriage summary: ${triageResult.text}`,
});
console.log("Triage:", triageResult.text);
console.log("Reviewer:", review.text);
