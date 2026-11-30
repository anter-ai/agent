import type { LanguageModel } from "ai";
import { createAgent } from "../src/index.js";
import { scriptedModel } from "./lib/mock-model.js";

const agent = createAgent({
  id: "conversation",
  instructions: "Continue the conversation.",
  model: scriptedModel([{ text: "Welcome back." }]) as unknown as LanguageModel,
});
const result = await agent.run({
  messages: [
    { role: "user", content: "Hello." },
    { role: "assistant", content: "Hi!" },
  ],
  prompt: "I am back.",
});
console.log(result.text);
