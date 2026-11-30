import { describe, expect, it, jest } from "@jest/globals";
import { createAgent, defineSkill, defineTool } from "../src/index.js";
import { scriptedModel } from "./fixtures/mock-model.js";

describe("scripted model integration", () => {
  it("runs a prompt and a bounded tool loop through the real AI SDK", async () => {
    const promptAgent = createAgent({
      id: "reviewer",
      model: scriptedModel([{ text: "pong", usage: { inputTokens: 4, outputTokens: 1 } }]) as never,
      instructions: "Reply briefly.",
    });
    const prompted = await promptAgent.run({ prompt: "ping" });
    expect(prompted.text).toBe("pong");
    expect(prompted.finishReason).toBe("stop");
    expect(prompted.usage).toEqual({ inputTokens: 4, outputTokens: 1 });

    const host = jest.fn(async ({ path }: { path: string }) => `contents:${path}`);
    const toolAgent = createAgent({
      id: "reviewer",
      model: scriptedModel([
        { toolCalls: [{ name: "readFile", input: { path: "src/median.ts", apiKey: "secret" } }] },
        { text: "The median sorts a copy." },
      ]) as never,
      instructions: "Review code.",
      maxSteps: 4,
      tools: {
        readFile: defineTool({
          description: "Read a file",
          inputSchema: {
            type: "object",
            properties: { path: { type: "string" }, apiKey: { type: "string" } },
            required: ["path"],
            additionalProperties: false,
          },
          execute: host,
        }),
      },
      skills: [
        defineSkill({
          id: "code-review",
          description: "Checklist",
          instructions: "Check numeric sorting.",
          requiresTools: ["readFile"],
        }),
      ],
    });

    const streamed = [];
    const stream = toolAgent.stream({ prompt: "Review src/median.ts" });
    for await (const event of stream) streamed.push(event);
    const result = await stream.result;
    expect(host).toHaveBeenCalledWith(
      { path: "src/median.ts", apiKey: "secret" },
      expect.any(Object),
    );
    expect(result.text).toBe("The median sorts a copy.");
    expect(result.finishReason).toBe("stop");
    const toolCall = streamed.find((event) => event.type === "tool-call");
    expect(toolCall).toMatchObject({
      toolName: "readFile",
      input: { path: "src/median.ts", apiKey: "[REDACTED]" },
    });
    expect(streamed.at(-1)).toMatchObject({ type: "finish", finishReason: "stop" });
  });

  it("stops at the step limit when the model keeps calling tools", async () => {
    const host = jest.fn(async () => "ok");
    const limited = createAgent({
      id: "reviewer",
      maxSteps: 2,
      model: scriptedModel([
        { toolCalls: [{ name: "readFile", input: { path: "a" } }] },
        { toolCalls: [{ name: "readFile", input: { path: "b" } }] },
        { text: "should not be reached" },
      ]) as never,
      instructions: "Keep going.",
      tools: {
        readFile: defineTool({
          description: "Read",
          inputSchema: {
            type: "object",
            properties: { path: { type: "string" } },
            required: ["path"],
          },
          execute: host,
        }),
      },
    });
    const result = await limited.run({ prompt: "go" });
    expect(result.finishReason).toBe("step-limit");
    expect(host.mock.calls.length).toBeGreaterThan(0);
    expect(host.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("rejects when the provider fails", async () => {
    const failing = {
      ...scriptedModel([{ text: "nope" }]),
      async doGenerate() {
        throw new Error("provider exploded");
      },
    };
    const created = createAgent({
      id: "reviewer",
      model: failing as never,
      instructions: "Be precise.",
    });
    await expect(created.run({ prompt: "go" })).rejects.toThrow(/provider exploded/);
  });
});
