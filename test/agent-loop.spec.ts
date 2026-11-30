import { beforeEach, describe, expect, it, jest } from "@jest/globals";

// With --experimental-vm-modules, jest.mock is not hoisted and does not work for ESM packages.
// Use jest.unstable_mockModule and import the module under test after the mock is set up.
const mockGenerateText = jest.fn();
const mockStreamText = jest.fn();

jest.unstable_mockModule("ai", () => ({
  generateText: mockGenerateText,
  streamText: mockStreamText,
  jsonSchema: (schema: unknown) => schema,
  stepCountIs: (n: number) => n,
}));

const { buildLoopTools, omitsTemperature, runAgentLoop, streamAgentLoop } =
  await import("../src/execution/agent-loop.js");

// These tests exercise agent-loop.ts in complete isolation — no AgentDirectory,
// ProviderResolver, ConversationMemory, or UsageRecorder port is mocked or even
// referenced, proving the loop is usable with nothing beyond the `ai` package.

describe("omitsTemperature", () => {
  it("returns true for OpenAI reasoning models", () => {
    expect(omitsTemperature("o1")).toBe(true);
    expect(omitsTemperature("o3-mini")).toBe(true);
    expect(omitsTemperature("o4-mini")).toBe(true);
  });

  it("returns true for Claude Opus 4.7/4.8 and the Claude 5 family", () => {
    expect(omitsTemperature("claude-opus-4-7")).toBe(true);
    expect(omitsTemperature("claude-opus-4-8")).toBe(true);
    expect(omitsTemperature("claude-sonnet-5")).toBe(true);
  });

  it("returns true for gpt-5 family reasoning models, including point releases", () => {
    expect(omitsTemperature("gpt-5")).toBe(true);
    expect(omitsTemperature("gpt-5-mini")).toBe(true);
    expect(omitsTemperature("gpt-5.4-nano")).toBe(true);
    expect(omitsTemperature("GPT-5.4-mini")).toBe(true);
  });

  it("returns false for gpt-5 chat models, which still accept temperature", () => {
    expect(omitsTemperature("gpt-5-chat-latest")).toBe(false);
  });

  it("returns false for other models", () => {
    expect(omitsTemperature("gpt-4o")).toBe(false);
    expect(omitsTemperature("gpt-4.1-mini")).toBe(false);
    expect(omitsTemperature("claude-sonnet-4-6")).toBe(false);
    expect(omitsTemperature("claude-haiku-4-5-20251001")).toBe(false);
  });
});

describe("buildLoopTools", () => {
  it("returns undefined for an empty tool list", () => {
    expect(buildLoopTools([], [])).toBeUndefined();
  });

  it("traces a successful call, redacts sensitive args, and fires onToolExec", async () => {
    const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
    const onToolExec = jest.fn();
    const tools = buildLoopTools(
      [{ name: "search", description: "d", inputSchema: {}, execute: async () => "result" }],
      toolCalls,
      onToolExec,
    )!;

    const output = await tools.search.execute(
      { query: "x", apiKey: "secret" },
      { toolCallId: "call_1" },
    );

    expect(output).toBe("result");
    expect(toolCalls).toEqual([
      {
        id: "call_1",
        name: "search",
        args: { query: "x", apiKey: "[REDACTED]" },
        output: "result",
        error: null,
      },
    ]);
    expect(onToolExec).toHaveBeenNthCalledWith(1, "search", "start");
    expect(onToolExec).toHaveBeenNthCalledWith(2, "search", "success");
  });

  it("traces a failing call as a string error result instead of throwing", async () => {
    const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
    const onToolExec = jest.fn();
    const tools = buildLoopTools(
      [
        {
          name: "flaky",
          description: "d",
          inputSchema: {},
          execute: async () => {
            throw new Error("boom");
          },
        },
      ],
      toolCalls,
      onToolExec,
    )!;

    const output = await tools.flaky.execute({}, { toolCallId: "call_2" });

    expect(output).toBe('Tool "flaky" failed: boom');
    expect(toolCalls).toEqual([
      { id: "call_2", name: "flaky", args: {}, output: null, error: "boom" },
    ]);
    expect(onToolExec).toHaveBeenNthCalledWith(1, "flaky", "start");
    expect(onToolExec).toHaveBeenNthCalledWith(2, "flaky", "error");
  });

  it("handles non-Error throws from tool execute", async () => {
    const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
    const tools = buildLoopTools(
      [
        {
          name: "string_throw",
          description: "d",
          inputSchema: {},
          execute: async () => {
            throw "non-error throw";
          },
        },
      ],
      toolCalls,
    )!;

    const output = await tools.string_throw.execute({}, { toolCallId: "call_str" });
    expect(output).toBe('Tool "string_throw" failed: Tool execution failed');
    expect(toolCalls[0]?.error).toBe("Tool execution failed");
  });

  it("throws ToolFailureHaltError on 3 consecutive tool failures", async () => {
    const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
    const tools = buildLoopTools(
      [
        {
          name: "failing_tool",
          description: "d",
          inputSchema: {},
          execute: async () => {
            throw new Error("500 internal server error");
          },
        },
      ],
      toolCalls,
    )!;

    // First 2 failures return error strings normally
    const out1 = await tools.failing_tool.execute({}, { toolCallId: "call_1" });
    expect(out1).toBe('Tool "failing_tool" failed: 500 internal server error');

    const out2 = await tools.failing_tool.execute({}, { toolCallId: "call_2" });
    expect(out2).toBe('Tool "failing_tool" failed: 500 internal server error');

    // 3rd consecutive failure throws ToolFailureHaltError
    await expect(tools.failing_tool.execute({}, { toolCallId: "call_3" })).rejects.toThrow(
      'Tool "failing_tool" failed repeatedly: 500 internal server error',
    );
  });

  it("throws ToolFailureHaltError immediately if tool execute throws it directly", async () => {
    const { ToolFailureHaltError } = await import("../src/execution/agent-loop.js");
    const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
    const tools = buildLoopTools(
      [
        {
          name: "direct_halt",
          description: "d",
          inputSchema: {},
          execute: async () => {
            throw new ToolFailureHaltError("direct non-batched halt");
          },
        },
      ],
      toolCalls,
    )!;

    await expect(tools.direct_halt.execute({}, { toolCallId: "call_direct" })).rejects.toThrow(
      "direct non-batched halt",
    );
  });

  it("resets consecutive failure counter on tool success", async () => {
    const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
    let shouldFail = true;
    const tools = buildLoopTools(
      [
        {
          name: "toggle_tool",
          description: "d",
          inputSchema: {},
          execute: async () => {
            if (shouldFail) throw new Error("transient error");
            return "recovered";
          },
        },
      ],
      toolCalls,
    )!;

    // 2 failures
    await tools.toggle_tool.execute({}, { toolCallId: "c1" });
    await tools.toggle_tool.execute({}, { toolCallId: "c2" });

    // 1 success resets counter
    shouldFail = false;
    const ok = await tools.toggle_tool.execute({}, { toolCallId: "c3" });
    expect(ok).toBe("recovered");

    // 2 more failures should not halt yet
    shouldFail = true;
    await tools.toggle_tool.execute({}, { toolCallId: "c4" });
    await tools.toggle_tool.execute({}, { toolCallId: "c5" });

    // 3rd failure since reset halts
    await expect(tools.toggle_tool.execute({}, { toolCallId: "c6" })).rejects.toThrow(
      'Tool "toggle_tool" failed repeatedly: transient error',
    );
  });

  describe("mergeConcurrentCalls", () => {
    // These drive the wrapper directly with `ai` mocked out, so they pin the batching
    // CONTRACT (one execution, one trace entry, every caller resolved) but say nothing
    // about whether real ai-sdk dispatch actually lands calls in one window.
    // `agent-loop-coalescing.integration.spec.ts` pins that against the real SDK on both
    // the generateText and streamText paths — it is the one that catches an SDK upgrade
    // silently disabling coalescing.
    it("merges calls landing in the same dispatch batch into one execution and one trace entry", async () => {
      const execute = jest.fn(async (args: Record<string, unknown>) => `merged:${args.q}`);
      const mergeConcurrentCalls = jest.fn((argsList: Record<string, unknown>[]) => ({
        q: argsList.map((a) => a.q).join("+"),
      }));
      const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
      const tools = buildLoopTools(
        [{ name: "batchable", description: "d", inputSchema: {}, execute, mergeConcurrentCalls }],
        toolCalls,
      )!;

      const [out1, out2] = await Promise.all([
        tools.batchable.execute({ q: "a" }, { toolCallId: "call_1" }),
        tools.batchable.execute({ q: "b" }, { toolCallId: "call_2" }),
      ]);

      expect(mergeConcurrentCalls).toHaveBeenCalledWith([{ q: "a" }, { q: "b" }]);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledWith(
        { q: "a+b" },
        { toolCallId: "call_1", abortSignal: undefined },
      );
      expect(out1).toBe("merged:a+b");
      expect(out2).toBe("merged:a+b");
      expect(toolCalls).toEqual([
        { id: "call_1", name: "batchable", args: { q: "a+b" }, output: "merged:a+b", error: null },
      ]);
    });

    it("does not merge calls outside the same synchronous batch", async () => {
      const execute = jest.fn(async (args: Record<string, unknown>) => `merged:${args.q}`);
      const mergeConcurrentCalls = jest.fn((argsList: Record<string, unknown>[]) => ({
        q: argsList.map((a) => a.q).join("+"),
      }));
      const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
      const tools = buildLoopTools(
        [{ name: "batchable", description: "d", inputSchema: {}, execute, mergeConcurrentCalls }],
        toolCalls,
      )!;

      await tools.batchable.execute({ q: "a" }, { toolCallId: "call_1" });
      await tools.batchable.execute({ q: "b" }, { toolCallId: "call_2" });

      expect(execute).toHaveBeenCalledTimes(2);
      expect(toolCalls).toHaveLength(2);
    });

    it("resolves every caller in the batch with the same error string on failure, as one trace entry", async () => {
      const execute = jest.fn(async () => {
        throw new Error("boom");
      });
      const mergeConcurrentCalls = jest.fn((argsList: Record<string, unknown>[]) => argsList[0]);
      const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
      const onToolExec = jest.fn();
      const tools = buildLoopTools(
        [{ name: "flaky-batch", description: "d", inputSchema: {}, execute, mergeConcurrentCalls }],
        toolCalls,
        onToolExec,
      )!;

      const [out1, out2] = await Promise.all([
        tools["flaky-batch"].execute({}, { toolCallId: "call_1" }),
        tools["flaky-batch"].execute({}, { toolCallId: "call_2" }),
      ]);

      expect(execute).toHaveBeenCalledTimes(1);
      expect(out1).toBe('Tool "flaky-batch" failed: boom');
      expect(out2).toBe('Tool "flaky-batch" failed: boom');
      expect(toolCalls).toHaveLength(1);
      expect(onToolExec).toHaveBeenCalledTimes(2);
      expect(onToolExec).toHaveBeenNthCalledWith(1, "flaky-batch", "start");
      expect(onToolExec).toHaveBeenNthCalledWith(2, "flaky-batch", "error");
    });

    it("pairs onToolExec when a batched tool throws ToolFailureHaltError directly", async () => {
      // `onToolExec` drives ModelRunner's `inFlightTools` counter, and a non-zero counter
      // suppresses the progress watchdog. The halt branch used to reject without its
      // closing call, leaking the counter above zero so `armWatchdog()` could never
      // re-arm for the rest of the run — leaving only the 5x tool-suppression ceiling.
      const { ToolFailureHaltError } = await import("../src/execution/agent-loop.js");
      const execute = jest.fn(async () => {
        throw new ToolFailureHaltError("batched direct halt");
      });
      const mergeConcurrentCalls = jest.fn((argsList: Record<string, unknown>[]) => argsList[0]);
      const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
      const onToolExec = jest.fn();
      const tools = buildLoopTools(
        [{ name: "halt-batch", description: "d", inputSchema: {}, execute, mergeConcurrentCalls }],
        toolCalls,
        onToolExec,
      )!;

      await expect(tools["halt-batch"].execute({}, { toolCallId: "call_1" })).rejects.toThrow(
        "batched direct halt",
      );

      expect(onToolExec).toHaveBeenCalledTimes(2);
      expect(onToolExec).toHaveBeenNthCalledWith(1, "halt-batch", "start");
      expect(onToolExec).toHaveBeenNthCalledWith(2, "halt-batch", "error");
    });

    it("handles non-Error throws from batch execute", async () => {
      const execute = jest.fn(async () => {
        throw "non-error batch throw";
      });
      const mergeConcurrentCalls = jest.fn((argsList: Record<string, unknown>[]) => argsList[0]);
      const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
      const tools = buildLoopTools(
        [{ name: "batch_str", description: "d", inputSchema: {}, execute, mergeConcurrentCalls }],
        toolCalls,
      )!;

      const out = await tools.batch_str.execute({}, { toolCallId: "call_b" });
      expect(out).toBe('Tool "batch_str" failed: Tool execution failed');
      expect(toolCalls[0]?.error).toBe("Tool execution failed");
    });

    it("rejects batch callers with ToolFailureHaltError after 3 consecutive failures", async () => {
      const execute = jest.fn(async () => {
        throw new Error("batch service down");
      });
      const mergeConcurrentCalls = jest.fn((argsList: Record<string, unknown>[]) => argsList[0]);
      const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
      const tools = buildLoopTools(
        [
          {
            name: "failing-batch",
            description: "d",
            inputSchema: {},
            execute,
            mergeConcurrentCalls,
          },
        ],
        toolCalls,
      )!;

      // 2 batch failures return error string
      await tools["failing-batch"].execute({ q: "1" }, { toolCallId: "call_1" });
      await tools["failing-batch"].execute({ q: "2" }, { toolCallId: "call_2" });

      // 3rd batch failure throws ToolFailureHaltError to all callers in the batch
      await expect(
        Promise.all([
          tools["failing-batch"].execute({ q: "3a" }, { toolCallId: "call_3a" }),
          tools["failing-batch"].execute({ q: "3b" }, { toolCallId: "call_3b" }),
        ]),
      ).rejects.toThrow('Tool "failing-batch" failed repeatedly: batch service down');
    });

    it("rejects batch callers immediately if tool execute throws ToolFailureHaltError directly", async () => {
      const execute = jest.fn(async () => {
        const { ToolFailureHaltError } = await import("../src/execution/agent-loop.js");
        throw new ToolFailureHaltError("direct halt error");
      });
      const mergeConcurrentCalls = jest.fn((argsList: Record<string, unknown>[]) => argsList[0]);
      const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
      const tools = buildLoopTools(
        [{ name: "direct-halt", description: "d", inputSchema: {}, execute, mergeConcurrentCalls }],
        toolCalls,
      )!;

      await expect(
        tools["direct-halt"].execute({ q: "1" }, { toolCallId: "call_direct" }),
      ).rejects.toThrow("direct halt error");
    });

    it("resolves every caller instead of hanging when the host's merge function throws", async () => {
      // The microtask owns the ONLY `resolve` for the batch. A throw escaping it would
      // both raise an unhandled rejection and leave every caller awaiting forever —
      // a stalled run, not a failed tool call. Guarded with a real timeout so a
      // regression fails loudly here rather than hanging the suite.
      const execute = jest.fn(async () => "never reached");
      const mergeConcurrentCalls = jest.fn(() => {
        throw new Error("bad merge");
      });
      const toolCalls: Parameters<typeof buildLoopTools>[1] = [];
      const tools = buildLoopTools(
        [{ name: "bad-merge", description: "d", inputSchema: {}, execute, mergeConcurrentCalls }],
        toolCalls,
      )!;

      const settled = await Promise.race([
        Promise.all([
          tools["bad-merge"].execute({ q: "a" }, { toolCallId: "call_1" }),
          tools["bad-merge"].execute({ q: "b" }, { toolCallId: "call_2" }),
        ]),
        new Promise((resolve) => setTimeout(() => resolve("TIMED_OUT"), 100)),
      ]);

      expect(settled).toEqual([
        'Tool "bad-merge" failed: bad merge',
        'Tool "bad-merge" failed: bad merge',
      ]);
      expect(execute).not.toHaveBeenCalled();
      expect(toolCalls).toEqual([
        { id: "call_1", name: "bad-merge", args: {}, output: null, error: "bad merge" },
      ]);
    });
  });
});

describe("runAgentLoop", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("calls generateText with system/messages/stopWhen and the default temperature", async () => {
    mockGenerateText.mockResolvedValueOnce({
      text: "hi",
      steps: [{ text: "hi" }],
      usage: {},
    } as any);

    await runAgentLoop({
      model: "mock-model" as any,
      modelName: "gpt-4o",
      systemPrompt: "sys",
      messages: [{ role: "user", content: "hello" }],
      maxSteps: 5,
    });

    const call = mockGenerateText.mock.calls[0]?.[0] as any;
    expect(call.system).toBe("sys");
    expect(call.messages).toEqual([{ role: "user", content: "hello" }]);
    expect(call.temperature).toBe(0.3);
    expect(call.stopWhen).toBe(5);
  });

  it("omits temperature for models that reject the sampling param", async () => {
    mockGenerateText.mockResolvedValueOnce({
      text: "hi",
      steps: [{ text: "hi" }],
      usage: {},
    } as any);

    await runAgentLoop({
      model: "mock-model" as any,
      modelName: "claude-sonnet-5",
      systemPrompt: "sys",
      messages: [],
      maxSteps: 5,
      temperature: 0.9,
    });

    const call = mockGenerateText.mock.calls[0]?.[0] as any;
    expect(call.temperature).toBeUndefined();
  });

  it("filters system messages from the messages array while preserving system prompt", async () => {
    mockGenerateText.mockResolvedValueOnce({
      text: "response",
      steps: [{ text: "response" }],
      usage: {},
    } as any);

    await runAgentLoop({
      model: "mock-model" as any,
      modelName: "gpt-4o",
      systemPrompt: "actual system prompt",
      messages: [
        { role: "system", content: "old system turn" },
        { role: "user", content: "hello" },
        { role: "assistant", content: "hi" },
        { role: "system", content: "another system turn" },
      ],
      maxSteps: 5,
    });

    const call = mockGenerateText.mock.calls[0]?.[0] as any;
    // System prompt still goes through the system option
    expect(call.system).toBe("actual system prompt");
    // System messages are filtered out, leaving only user and assistant turns
    expect(call.messages).toEqual([
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ]);
  });

  it("returns the last non-empty step's text over result.text", async () => {
    mockGenerateText.mockResolvedValueOnce({
      text: "final blob",
      steps: [{ text: "" }, { text: "real answer" }, { text: "" }],
      usage: {},
    } as any);

    const { output } = await runAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
    });

    expect(output).toBe("real answer");
  });

  it("falls back to result.text when no step has non-empty text", async () => {
    mockGenerateText.mockResolvedValueOnce({
      text: "fallback",
      steps: [{ text: "" }],
      usage: {},
    } as any);

    const { output } = await runAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
    });

    expect(output).toBe("fallback");
  });

  it("builds tools from BaseRunnerToolDefinition[] and returns the trace", async () => {
    const execute = jest.fn(async () => "tool-output");
    mockGenerateText.mockImplementationOnce(async (opts: any) => {
      await opts.tools.my_tool.execute({ a: 1 }, { toolCallId: "call_1" });
      return { text: "done", steps: [{ text: "done" }], usage: {} };
    });

    const { toolCalls } = await runAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      tools: [{ name: "my_tool", description: "d", inputSchema: {}, execute }],
    });

    expect(execute).toHaveBeenCalledWith(
      { a: 1 },
      expect.objectContaining({ toolCallId: "call_1" }),
    );
    expect(toolCalls).toEqual([
      {
        id: "call_1",
        name: "my_tool",
        args: { a: 1 },
        output: "tool-output",
        error: null,
        llmStep: 0,
      },
    ]);
  });

  it("forwards onStepFinish and onToolExec to the underlying call", async () => {
    const onStepFinish = jest.fn();
    const onToolExec = jest.fn();
    mockGenerateText.mockImplementationOnce(async (opts: any) => {
      opts.onStepFinish?.({ usage: { inputTokens: 10, outputTokens: 5 } });
      await opts.tools.my_tool.execute({}, { toolCallId: "c" });
      return { text: "done", steps: [{ text: "done" }], usage: {} };
    });

    await runAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      tools: [{ name: "my_tool", description: "d", inputSchema: {}, execute: async () => "ok" }],
      onStepFinish,
      onToolExec,
    });

    expect(onStepFinish).toHaveBeenCalledWith({ usage: { inputTokens: 10, outputTokens: 5 } });
    expect(onToolExec).toHaveBeenCalledWith("my_tool", "success");
  });

  it("aborts the loop controller and rethrows ToolFailureHaltError on 3 consecutive tool failures", async () => {
    mockGenerateText.mockImplementationOnce(async (opts: any) => {
      await opts.tools.failing_tool.execute({}, { toolCallId: "c1" });
      await opts.tools.failing_tool.execute({}, { toolCallId: "c2" });
      try {
        await opts.tools.failing_tool.execute({}, { toolCallId: "c3" });
      } catch {
        /* ignore */
      }
      throw new Error("aborted");
    });

    await expect(
      runAgentLoop({
        model: "m" as any,
        modelName: "gpt-4o",
        systemPrompt: "s",
        messages: [],
        maxSteps: 1,
        tools: [
          {
            name: "failing_tool",
            description: "d",
            inputSchema: {},
            execute: async () => {
              throw new Error("tool crashed");
            },
          },
        ],
      }),
    ).rejects.toThrow('Tool "failing_tool" failed repeatedly: tool crashed');
  });

  it("throws ToolFailureHaltError when generateText resolves successfully after onHalt", async () => {
    mockGenerateText.mockImplementationOnce(async (opts: any) => {
      await opts.tools.failing_tool.execute({}, { toolCallId: "c1" });
      await opts.tools.failing_tool.execute({}, { toolCallId: "c2" });
      try {
        await opts.tools.failing_tool.execute({}, { toolCallId: "c3" });
      } catch {
        /* ignore */
      }
      // Resolves without throwing
      return { text: "done", steps: [{ text: "done" }], usage: {} };
    });

    await expect(
      runAgentLoop({
        model: "m" as any,
        modelName: "gpt-4o",
        systemPrompt: "s",
        messages: [],
        maxSteps: 1,
        tools: [
          {
            name: "failing_tool",
            description: "d",
            inputSchema: {},
            execute: async () => {
              throw new Error("tool crashed");
            },
          },
        ],
      }),
    ).rejects.toThrow('Tool "failing_tool" failed repeatedly: tool crashed');
  });

  it("attaches and cleans up parent abortSignal listener", async () => {
    const parentController = new AbortController();
    mockGenerateText.mockResolvedValueOnce({
      text: "done",
      steps: [{ text: "done" }],
      usage: {},
    } as any);

    await runAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      abortSignal: parentController.signal,
    });

    parentController.abort("post_run_abort");
  });

  it("rethrows normal generateText errors when no haltError occurred", async () => {
    mockGenerateText.mockRejectedValueOnce(new Error("provider 503 unavailable"));

    await expect(
      runAgentLoop({
        model: "m" as any,
        modelName: "gpt-4o",
        systemPrompt: "s",
        messages: [],
        maxSteps: 1,
      }),
    ).rejects.toThrow("provider 503 unavailable");
  });

  it("falls back to result.text when result.steps is missing or empty", async () => {
    mockGenerateText.mockResolvedValueOnce({
      text: "direct fallback text",
      steps: undefined,
      usage: {},
    } as any);

    const { output } = await runAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
    });

    expect(output).toBe("direct fallback text");
  });

  it("forwards providerOptions when provided", async () => {
    mockGenerateText.mockResolvedValueOnce({
      text: "ok",
      steps: [{ text: "ok" }],
      usage: {},
    } as any);

    await runAgentLoop({
      model: "m" as any,
      modelName: "claude-sonnet-4-6",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      providerOptions: { anthropic: { thinking: { type: "enabled" } } },
    });

    expect(mockGenerateText).toHaveBeenCalledWith(
      expect.objectContaining({
        providerOptions: { anthropic: { thinking: { type: "enabled" } } },
      }),
    );
  });
});

describe("streamAgentLoop", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("calls streamText with system/messages/stopWhen/temperature and wraps stream handles", () => {
    const fakeStream = {
      fullStream: (async function* () {
        yield { type: "text-delta", text: "hi" };
      })(),
      text: Promise.resolve("t"),
      response: Promise.resolve({}),
    };
    mockStreamText.mockReturnValueOnce(fakeStream as any);

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "sys",
      messages: [],
      maxSteps: 3,
      temperature: 0.5,
    });

    const call = mockStreamText.mock.calls[0]?.[0] as any;
    expect(call.system).toBe("sys");
    expect(call.temperature).toBe(0.5);
    expect(call.stopWhen).toBe(3);
    expect(handle.fullStream).toBeDefined();
    expect(handle.text).toBe(fakeStream.text);
    expect(handle.response).toBe(fakeStream.response);
    expect(handle.toolCalls).toEqual([]);
  });

  it("does not attach a rejection handler to non-promise stream handles", () => {
    mockStreamText.mockReturnValueOnce({
      fullStream: (async function* () {
        /* empty */
      })(),
      text: undefined,
      response: "settled",
    } as any);

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "sys",
      messages: [],
      maxSteps: 1,
    });

    expect(handle.text).toBeUndefined();
    expect(handle.response).toBe("settled");
  });

  it("passes onStepFinish/onFinish through and accumulates the tool trace as tools execute", async () => {
    const onStepFinish = jest.fn();
    const onFinish = jest.fn();
    mockStreamText.mockImplementationOnce((opts: any) => {
      // Simulate a tool call happening mid-stream, fire-and-forget like the real
      // ai-sdk tool-execution loop would while `fullStream` is being consumed.
      void opts.tools.my_tool.execute({}, { toolCallId: "c1" });
      return {
        fullStream: (async function* () {
          yield { type: "text-delta", text: "done" };
        })(),
        text: Promise.resolve("t"),
        response: Promise.resolve({}),
      } as any;
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      tools: [{ name: "my_tool", description: "d", inputSchema: {}, execute: async () => "ok" }],
      onStepFinish,
      onFinish,
    });

    const call = mockStreamText.mock.calls[0]?.[0] as any;
    call.onFinish?.({ usage: { inputTokens: 1, outputTokens: 1 } });
    expect(onFinish).toHaveBeenCalledWith({ usage: { inputTokens: 1, outputTokens: 1 } });

    for await (const _ of handle.fullStream) {
      /* drain stream */
    }

    expect(handle.toolCalls).toEqual([
      { id: "c1", name: "my_tool", args: {}, output: "ok", error: null, llmStep: 0 },
    ]);

    call.onStepFinish?.({ usage: {} });
    expect(onStepFinish).toHaveBeenCalledWith({ usage: {} });
  });

  it("aborts the loop controller and yields ToolFailureHaltError when 3 consecutive tool failures occur during streaming", async () => {
    let internalSignal: AbortSignal | undefined;
    mockStreamText.mockImplementationOnce((opts: any) => {
      internalSignal = opts.abortSignal;
      return {
        fullStream: (async function* () {
          yield { type: "text-delta", text: "start" };
          // Execute 3 consecutive tool failures
          await opts.tools.failing_tool.execute({}, { toolCallId: "c1" });
          await opts.tools.failing_tool.execute({}, { toolCallId: "c2" });
          try {
            await opts.tools.failing_tool.execute({}, { toolCallId: "c3" });
          } catch {
            /* ignore */
          }
          // AI SDK enqueues { type: "abort" } and closes without throw
          yield { type: "abort" };
        })(),
        text: Promise.resolve(""),
        response: Promise.resolve({}),
      } as any;
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      tools: [
        {
          name: "failing_tool",
          description: "d",
          inputSchema: {},
          execute: async () => {
            throw new Error("tool crashed");
          },
        },
      ],
    });

    const consume = async () => {
      for await (const _ of handle.fullStream) {
        /* drain */
      }
    };

    await expect(consume()).rejects.toThrow('Tool "failing_tool" failed repeatedly: tool crashed');
    expect(internalSignal?.aborted).toBe(true);
    expect((internalSignal?.reason as any)?.name).toBe("ToolFailureHaltError");
  });

  it("throws ToolFailureHaltError when stream throws AbortError after onHalt", async () => {
    mockStreamText.mockImplementationOnce((opts: any) => {
      return {
        fullStream: (async function* () {
          yield { type: "text-delta", text: "start" };
          await opts.tools.failing_tool.execute({}, { toolCallId: "c1" });
          await opts.tools.failing_tool.execute({}, { toolCallId: "c2" });
          try {
            await opts.tools.failing_tool.execute({}, { toolCallId: "c3" });
          } catch {
            /* ignore */
          }
          throw new DOMException("The operation was aborted", "AbortError");
        })(),
        text: Promise.resolve(""),
        response: Promise.resolve({}),
      } as any;
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      tools: [
        {
          name: "failing_tool",
          description: "d",
          inputSchema: {},
          execute: async () => {
            throw new Error("tool crashed");
          },
        },
      ],
    });

    const consume = async () => {
      for await (const _ of handle.fullStream) {
        /* drain */
      }
    };

    await expect(consume()).rejects.toThrow('Tool "failing_tool" failed repeatedly: tool crashed');
  });

  it("throws ToolFailureHaltError when stream closes after onHalt without yielding abort part", async () => {
    mockStreamText.mockImplementationOnce((opts: any) => {
      return {
        fullStream: (async function* () {
          yield { type: "text-delta", text: "start" };
          await opts.tools.failing_tool.execute({}, { toolCallId: "c1" });
          await opts.tools.failing_tool.execute({}, { toolCallId: "c2" });
          try {
            await opts.tools.failing_tool.execute({}, { toolCallId: "c3" });
          } catch {
            /* ignore */
          }
          // Closes immediately without abort part or throw
        })(),
        text: Promise.resolve(""),
        response: Promise.resolve({}),
      } as any;
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      tools: [
        {
          name: "failing_tool",
          description: "d",
          inputSchema: {},
          execute: async () => {
            throw new Error("tool crashed");
          },
        },
      ],
    });

    const consume = async () => {
      for await (const _ of handle.fullStream) {
        /* drain */
      }
    };

    await expect(consume()).rejects.toThrow('Tool "failing_tool" failed repeatedly: tool crashed');
  });

  it("forwards non-halt stream errors from streamText", async () => {
    mockStreamText.mockImplementationOnce(() => {
      return {
        fullStream: (async function* () {
          yield { type: "text-delta", text: "part" };
          throw new Error("network disconnect");
        })(),
        text: Promise.resolve(""),
        response: Promise.resolve({}),
      } as any;
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
    });

    const consume = async () => {
      for await (const _ of handle.fullStream) {
        /* drain */
      }
    };

    await expect(consume()).rejects.toThrow("network disconnect");
  });

  it("does not leave text/response as unhandled rejections when the caller never awaits them", async () => {
    // streamText's `text`/`response` reject when the call is aborted or errors. A host that
    // cancels mid-stream stops at `fullStream` and never awaits them — which, under Node's
    // default `--unhandled-rejections=throw`, crashes the whole host process.
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      mockStreamText.mockImplementationOnce(() => {
        return {
          fullStream: (async function* () {})(),
          text: Promise.reject(new DOMException("This operation was aborted", "AbortError")),
          response: Promise.reject(new DOMException("This operation was aborted", "AbortError")),
          finishReason: Promise.reject(
            new DOMException("This operation was aborted", "AbortError"),
          ),
        } as any;
      });

      streamAgentLoop({
        model: "m" as any,
        modelName: "gpt-4o",
        systemPrompt: "s",
        messages: [],
        maxSteps: 1,
      });

      // A full macrotask turn, so Node has reported any rejection left unhandled.
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("still delivers the rejection to a caller that does await text/response", async () => {
    const aborted = new DOMException("This operation was aborted", "AbortError");
    mockStreamText.mockImplementationOnce(() => {
      return {
        fullStream: (async function* () {})(),
        text: Promise.reject(aborted),
        response: Promise.reject(aborted),
        finishReason: Promise.reject(aborted),
      } as any;
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
    });

    await expect(handle.text).rejects.toBe(aborted);
    await expect(handle.response).rejects.toBe(aborted);
    await expect(handle.finishReason).rejects.toBe(aborted);
  });

  it("forwards caller abortSignal to internal loop controller", async () => {
    const parentController = new AbortController();
    let internalSignal: AbortSignal | undefined;
    mockStreamText.mockImplementationOnce((opts: any) => {
      internalSignal = opts.abortSignal;
      return {
        fullStream: (async function* () {})(),
        text: Promise.resolve(""),
        response: Promise.resolve({}),
      } as any;
    });

    streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      abortSignal: parentController.signal,
    });

    expect(internalSignal?.aborted).toBe(false);
    parentController.abort("user_stop");
    expect(internalSignal?.aborted).toBe(true);
    expect(internalSignal?.reason).toBe("user_stop");
  });

  it("does not start the provider stream when the signal is already aborted", async () => {
    const parentController = new AbortController();
    parentController.abort("pre_aborted");
    mockStreamText.mockImplementation(() => {
      throw new Error("streamText should not be called");
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      abortSignal: parentController.signal,
    });

    await expect(handle.fullStream[Symbol.asyncIterator]().next()).rejects.toBe("pre_aborted");
    await expect(handle.text).rejects.toBe("pre_aborted");
    await expect(handle.response).rejects.toBe("pre_aborted");
    await expect(handle.finishReason).rejects.toBe("pre_aborted");
    expect(mockStreamText).not.toHaveBeenCalled();
  });

  it("delegates iterator.return() and iterator.throw() to underlying iterator if present", async () => {
    const rawReturn = jest.fn().mockResolvedValue({ done: true, value: "ret_val" });
    const rawThrow = jest.fn().mockResolvedValue({ done: true, value: "throw_val" });

    mockStreamText.mockImplementationOnce(() => {
      const stream = {
        [Symbol.asyncIterator]() {
          return {
            next: jest.fn().mockResolvedValue({ done: false, value: "part" }),
            return: rawReturn,
            throw: rawThrow,
          };
        },
      };
      return {
        fullStream: stream,
        text: Promise.resolve(""),
        response: Promise.resolve({}),
      } as any;
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
    });

    const iterator = (handle.fullStream as any)[Symbol.asyncIterator]();
    const retRes = await iterator.return("custom_val");
    expect(rawReturn).toHaveBeenCalledWith("custom_val");
    expect(retRes).toEqual({ done: true, value: "ret_val" });

    const throwRes = await iterator.throw(new Error("err"));
    expect(rawThrow).toHaveBeenCalledWith(expect.any(Error));
    expect(throwRes).toEqual({ done: true, value: "throw_val" });
  });

  it("falls back gracefully when raw iterator lacks return() or throw()", async () => {
    mockStreamText.mockImplementationOnce(() => {
      const stream = {
        [Symbol.asyncIterator]() {
          return {
            next: jest.fn().mockResolvedValue({ done: false, value: "part" }),
          };
        },
      };
      return {
        fullStream: stream,
        text: Promise.resolve(""),
        response: Promise.resolve({}),
      } as any;
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
    });

    const iterator = (handle.fullStream as any)[Symbol.asyncIterator]();
    const retRes = await iterator.return("fallback_val");
    expect(retRes).toEqual({ done: true, value: "fallback_val" });

    await expect(iterator.throw(new Error("fallback_throw"))).rejects.toThrow("fallback_throw");
  });

  it("throws haltError immediately on next() if halt occurred before next() call", async () => {
    mockStreamText.mockImplementationOnce((opts: any) => {
      // Execute 3 failures before consuming iterator
      void (async () => {
        try {
          await opts.tools.failing_tool.execute({}, { toolCallId: "c1" });
          await opts.tools.failing_tool.execute({}, { toolCallId: "c2" });
          await opts.tools.failing_tool.execute({}, { toolCallId: "c3" });
        } catch {
          /* ignore */
        }
      })();
      return {
        fullStream: (async function* () {
          yield "first";
        })(),
        text: Promise.resolve(""),
        response: Promise.resolve({}),
      } as any;
    });

    const handle = streamAgentLoop({
      model: "m" as any,
      modelName: "gpt-4o",
      systemPrompt: "s",
      messages: [],
      maxSteps: 1,
      tools: [
        {
          name: "failing_tool",
          description: "d",
          inputSchema: {},
          execute: async () => {
            throw new Error("tool crashed");
          },
        },
      ],
    });

    // Wait for the tool executions to trigger onHalt
    await new Promise((r) => setTimeout(r, 20));

    const iterator = (handle.fullStream as any)[Symbol.asyncIterator]();
    await expect(iterator.next()).rejects.toThrow(
      'Tool "failing_tool" failed repeatedly: tool crashed',
    );
  });
});
