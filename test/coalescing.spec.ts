import { describe, expect, it, jest } from "@jest/globals";
import { generateText, streamText } from "ai";
import { buildLoopTools } from "../src/execution/agent-loop.js";

/**
 * Deliberately does NOT `jest.mock("ai")` — unlike `agent-loop.spec.ts`, which mocks the
 * SDK and therefore proves nothing about how it dispatches.
 *
 * `createConcurrentCallCoalescer` batches every call of one model step into a single
 * execution, which is a claim about ai-sdk's *internal* scheduling, not about our own
 * code. That claim is not uniform across the SDK's two paths, and getting it wrong fails
 * silently — duplicate calls simply cost N round trips again with nothing erroring:
 *
 * - `generateText` reaches every `execute` before any microtask runs.
 * - `streamText` executes each tool call as it is parsed off the stream, so a *microtask*
 *   window closes between calls. An earlier revision batched on `queueMicrotask` and, as
 *   this suite caught, coalesced on `generateText` while silently doing nothing on
 *   `streamText`. Both paths are in production (multi-agent orchestrated runs use
 *   `generate`; single-agent runs use `runStream`), hence the macrotask window.
 *
 * Both are pinned here so an SDK upgrade that changes either is caught loudly.
 */

const TOOL_NAME = "batchable";

function mockModelEmitting(toolCallCount: number) {
  return {
    specificationVersion: "v2" as const,
    provider: "test",
    modelId: "test-model",
    supportedUrls: {},
    doGenerate: async () => ({
      content: Array.from({ length: toolCallCount }, (_, i) => ({
        type: "tool-call" as const,
        toolCallId: `call_${i + 1}`,
        toolName: TOOL_NAME,
        input: JSON.stringify({ q: `phrasing_${i + 1}` }),
      })),
      finishReason: "tool-calls" as const,
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      warnings: [],
    }),
    doStream: async () => {
      const parts = [
        { type: "stream-start" as const, warnings: [] },
        ...Array.from({ length: toolCallCount }, (_, i) => ({
          type: "tool-call" as const,
          toolCallId: `call_${i + 1}`,
          toolName: TOOL_NAME,
          input: JSON.stringify({ q: `phrasing_${i + 1}` }),
        })),
        {
          type: "finish" as const,
          finishReason: "tool-calls" as const,
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        },
      ];
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      };
    },
  };
}

function buildCoalescingTool() {
  const execute = jest.fn(async (args: Record<string, unknown>) => `ran:${String(args["q"])}`);
  const mergeConcurrentCalls = jest.fn((argsList: Record<string, unknown>[]) => ({
    q: argsList.map((a) => a["q"]).join("+"),
  }));
  const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
  const tools = buildLoopTools(
    [
      {
        name: TOOL_NAME,
        description: "d",
        inputSchema: { type: "object", properties: { q: { type: "string" } } },
        execute,
        mergeConcurrentCalls,
      },
    ],
    toolCalls,
  )!;
  return { execute, mergeConcurrentCalls, toolCalls, tools };
}

describe("mergeConcurrentCalls against the real ai-sdk", () => {
  it("coalesces two same-step tool calls into ONE execution via generateText", async () => {
    const { execute, mergeConcurrentCalls, toolCalls, tools } = buildCoalescingTool();

    await generateText({
      model: mockModelEmitting(2) as never,
      tools: tools as never,
      messages: [{ role: "user", content: "go" }],
    });

    // The whole point: two tool_use blocks in one step → one backend round trip.
    expect(execute).toHaveBeenCalledTimes(1);
    expect(mergeConcurrentCalls).toHaveBeenCalledWith([{ q: "phrasing_1" }, { q: "phrasing_2" }]);
    expect(execute).toHaveBeenCalledWith(
      { q: "phrasing_1+phrasing_2" },
      expect.objectContaining({ toolCallId: "call_1" }),
    );
    // ...and one routing event, not two.
    expect(toolCalls).toHaveLength(1);
  });

  it("coalesces three same-step tool calls into ONE execution via generateText", async () => {
    const { execute, mergeConcurrentCalls, toolCalls, tools } = buildCoalescingTool();

    await generateText({
      model: mockModelEmitting(3) as never,
      tools: tools as never,
      messages: [{ role: "user", content: "go" }],
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(mergeConcurrentCalls.mock.calls[0]?.[0]).toHaveLength(3);
    expect(toolCalls).toHaveLength(1);
  });

  it("still returns one tool result per tool_call id, so the model's turn stays well-formed", async () => {
    // Every caller must get its own resolved value even though only one execution ran —
    // a provider rejects an assistant turn whose tool_use blocks lack matching results.
    const { tools } = buildCoalescingTool();

    const result = await generateText({
      model: mockModelEmitting(2) as never,
      tools: tools as never,
      messages: [{ role: "user", content: "go" }],
    });

    const results = result.steps[0]!.content.filter((p) => p.type === "tool-result");
    expect(results).toHaveLength(2);
    expect(results.map((r) => (r as { toolCallId: string }).toolCallId).sort()).toEqual([
      "call_1",
      "call_2",
    ]);
    for (const r of results) {
      expect((r as { output: unknown }).output).toBe("ran:phrasing_1+phrasing_2");
    }
  });

  it("coalesces same-step tool calls on the streaming path too", async () => {
    const { execute, toolCalls, tools } = buildCoalescingTool();

    const stream = streamText({
      model: mockModelEmitting(2) as never,
      tools: tools as never,
      messages: [{ role: "user", content: "go" }],
    });
    // Drain — tool execution is driven by stream consumption.
    for await (const _ of stream.fullStream) void _;

    expect(execute).toHaveBeenCalledTimes(1);
    expect(toolCalls).toHaveLength(1);
  });
});
