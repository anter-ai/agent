import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const mockGenerateText = jest.fn();
const mockStreamText = jest.fn();

jest.unstable_mockModule("ai", () => ({
  generateText: mockGenerateText,
  streamText: mockStreamText,
  jsonSchema: (schema: unknown) => schema,
  stepCountIs: (count: number) => count,
}));

const { AgentConfigError, createAgent, defineSkill, defineTool } = await import("../src/index.js");

function model(version: "v2" | "v3" | "v4" = "v2", modelId = "gpt-4o") {
  return {
    specificationVersion: version,
    modelId,
    provider: "test",
    doGenerate: async () => ({}),
    doStream: async () => ({}),
  };
}

function agent(extra: Record<string, unknown> = {}) {
  return createAgent({
    id: "reviewer",
    description: "Reviews code",
    instructions: "Be precise.",
    model: model() as never,
    maxSteps: 4,
    ...extra,
  });
}

describe("createAgent configuration", () => {
  it("rejects malformed agents, models, tools, and skills before a run", () => {
    expect(() => createAgent(undefined as never)).toThrow(/config object/);
    expect(() => createAgent({ id: "bad id", instructions: "x", model: model() as never })).toThrow(
      AgentConfigError,
    );
    expect(() => createAgent({ id: "ok", instructions: " ", model: model() as never })).toThrow(
      /instructions/,
    );
    expect(() =>
      createAgent({
        id: "ok",
        instructions: "x",
        description: 1 as never,
        model: model() as never,
      }),
    ).toThrow(/description/);
    expect(() =>
      createAgent({ id: "ok", instructions: "x", model: model() as never, maxSteps: 0 }),
    ).toThrow(/maxSteps/);
    expect(() =>
      createAgent({ id: "ok", instructions: "x", model: model() as never, maxSteps: 1.5 }),
    ).toThrow(/maxSteps/);
    expect(() =>
      createAgent({ id: "ok", instructions: "x", model: model() as never, maxSteps: 101 }),
    ).toThrow(/maxSteps/);
    expect(() => createAgent({ id: "ok", instructions: "x", model: "grok" as never })).toThrow(
      /preconfigured/,
    );
    expect(() => createAgent({ id: "ok", instructions: "x", model: null as never })).toThrow(
      /preconfigured/,
    );
    expect(() =>
      createAgent({
        id: "ok",
        instructions: "x",
        model: { specificationVersion: "v1", modelId: "m", doGenerate: () => ({}) } as never,
      }),
    ).toThrow(/not a supported/);
    expect(() =>
      createAgent({
        id: "ok",
        instructions: "x",
        model: { specificationVersion: "v2", modelId: 1, doGenerate: () => ({}) } as never,
      }),
    ).toThrow(/not a supported/);
    expect(() =>
      createAgent({
        id: "ok",
        instructions: "x",
        model: { specificationVersion: "v2", modelId: "m", doGenerate: "no" } as never,
      }),
    ).toThrow(/not a supported/);
    for (const version of ["v3", "v4"] as const) {
      expect(createAgent({ id: "ok", instructions: "x", model: model(version) as never }).id).toBe(
        "ok",
      );
    }
    expect(() =>
      createAgent({
        id: "ok",
        instructions: "x",
        model: model() as never,
        tools: {
          load_skill: defineTool({
            description: "d",
            inputSchema: { type: "object", properties: {} },
            execute: async () => "",
          }),
        },
      }),
    ).toThrow(/Invalid tool name/);
    expect(() =>
      createAgent({
        id: "ok",
        instructions: "x",
        model: model() as never,
        tools: {
          transfer_to_other: defineTool({
            description: "d",
            inputSchema: { type: "object", properties: {} },
            execute: async () => "",
          }),
        },
      }),
    ).toThrow(/Invalid tool name/);
    expect(() =>
      createAgent({
        id: "ok",
        instructions: "x",
        model: model() as never,
        tools: {
          delegate_to_other: defineTool({
            description: "d",
            inputSchema: { type: "object", properties: {} },
            execute: async () => "",
          }),
        },
      }),
    ).toThrow(/Invalid tool name/);
  });

  it("keeps the definition free of executable bindings and defaults maxSteps", () => {
    const created = createAgent({
      id: "reviewer",
      instructions: "Be precise.",
      model: model() as never,
    });
    expect(created.definition).toEqual({
      id: "reviewer",
      instructions: "Be precise.",
      maxSteps: 8,
      toolNames: [],
      skillIds: [],
    });
    expect(created.model).toBeDefined();
    expect(JSON.stringify(created.definition)).not.toContain("doGenerate");
  });

  it("exposes bindings that validate input and skip the standalone approval gate", async () => {
    const calls: unknown[] = [];
    const skill = defineSkill({
      id: "code-review",
      description: "Checklist for numeric code",
      instructions: "SECRET_CHECKLIST",
    });
    const created = createAgent({
      id: "reviewer",
      description: "Reviews code",
      instructions: "Be precise.",
      model: model() as never,
      tools: {
        publish: defineTool({
          description: "Publish a note",
          inputSchema: {
            type: "object",
            properties: { n: { type: "integer", minimum: 1 } },
            required: ["n"],
            additionalProperties: false,
          },
          permission: { mode: "ask" },
          execute: async (args) => {
            calls.push(args);
            return "published";
          },
        }),
      },
      skills: [skill],
    });
    expect(created.bindings).toMatchObject({
      id: "reviewer",
      description: "Reviews code",
      instructions: "Be precise.",
      modelName: "gpt-4o",
      maxSteps: 8,
    });
    expect(created.bindings.model).toBe(created.model);
    expect(created.bindings.skills).toEqual([skill]);
    const publish = created.bindings.tools.find((tool) => tool.name === "publish");
    const loader = created.bindings.tools.find((tool) => tool.name === "load_skill");
    expect(publish).toMatchObject({
      permission: { mode: "ask" },
      riskCategory: "destructive",
      executionType: "http",
    });
    await expect(publish?.execute({ n: 0 })).rejects.toThrow(/must be >= 1/);
    await expect(publish?.execute({ n: 1 }, { toolCallId: "call_1" })).resolves.toBe("published");
    expect(calls).toEqual([{ n: 1 }]);
    await expect(loader?.execute({ id: "code-review" })).resolves.toBe("SECRET_CHECKLIST");
  });
});

describe("createAgent run", () => {
  beforeEach(() => {
    mockGenerateText.mockReset();
  });

  it("returns the last non-empty answer, finish reason, and normalized usage", async () => {
    mockGenerateText.mockResolvedValueOnce({
      text: "blob",
      finishReason: "stop",
      steps: [{ text: "draft" }, { text: "final answer" }],
      usage: { inputTokens: { total: 9 }, outputTokens: 4 },
    });
    const result = await agent().run({
      messages: [
        { role: "assistant", content: "ready" },
        { role: "user", content: "earlier" },
      ],
      prompt: "Review src/median.ts",
    });
    expect(result).toEqual({
      text: "final answer",
      finishReason: "stop",
      usage: { inputTokens: 9, outputTokens: 4 },
      steps: 2,
    });
    const call = mockGenerateText.mock.calls[0]?.[0] as any;
    expect(call.messages).toEqual([
      { role: "assistant", content: "ready" },
      { role: "user", content: "earlier" },
      { role: "user", content: "Review src/median.ts" },
    ]);
    expect(call.temperature).toBe(0.3);
    expect(call.maxSteps ?? call.stopWhen).toBe(4);
  });

  it("reports a step limit and tolerates missing steps and usage", async () => {
    mockGenerateText.mockResolvedValueOnce({ text: "", finishReason: "tool-calls" });
    const limited = await agent().run({ prompt: "go" });
    expect(limited.finishReason).toBe("tool-calls");
    expect(limited.steps).toBe(0);
    expect(limited.usage).toBeUndefined();

    mockGenerateText.mockResolvedValueOnce({ text: "done" });
    const plain = await agent().run({ prompt: "go" });
    expect(plain.finishReason).toBe("stop");

    mockGenerateText.mockResolvedValueOnce({
      text: "partial",
      finishReason: { unified: "tool-calls" },
      steps: [{ text: "" }, { text: "" }, { text: "" }, { text: "partial" }],
      usage: {},
    });
    const exhausted = await agent().run({ prompt: "go" });
    expect(exhausted.finishReason).toBe("step-limit");
    expect(exhausted.text).toBe("partial");
  });

  it("rejects bad turns, provider failures, and cancellation", async () => {
    const runner = agent();
    await expect(runner.run(undefined as never)).rejects.toThrow(/prompt or messages/);
    await expect(runner.run({})).rejects.toThrow(/prompt or messages/);
    await expect(runner.run({ prompt: " " })).rejects.toThrow(/non-empty/);
    await expect(runner.run({ messages: "nope" as never })).rejects.toThrow(/array/);
    await expect(
      runner.run({ messages: [{ role: "system", content: "x" } as never] }),
    ).rejects.toThrow(/role/);
    await expect(runner.run({ messages: [{ role: "user", content: 1 as never }] })).rejects.toThrow(
      /content/,
    );
    await expect(runner.run({ messages: [null as never] })).rejects.toThrow(/role/);

    mockGenerateText.mockRejectedValueOnce(new Error("provider down"));
    await expect(runner.run({ prompt: "go" })).rejects.toThrow(/provider down/);

    const signal = new AbortController();
    signal.abort("stop");
    mockGenerateText.mockImplementationOnce(async (options: any) => {
      expect(options.abortSignal.aborted).toBe(true);
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    });
    await expect(runner.run({ prompt: "go", signal: signal.signal })).rejects.toThrow(/aborted/);
  });

  it("isolates concurrent runs and validates tools before the host runs", async () => {
    const host = jest.fn(async () => "file");
    const created = createAgent({
      id: "reviewer",
      instructions: "Be precise.",
      model: model("v2", "claude-sonnet-5") as never,
      tools: {
        readFile: defineTool({
          description: "Read",
          inputSchema: {
            type: "object",
            properties: { path: { type: "string" } },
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
          instructions: "Use secretTool if you want. This text is not a grant.",
          requiresTools: ["readFile"],
        }),
      ],
    });

    let entered = 0;
    mockGenerateText.mockImplementation(async (options: any) => {
      entered += 1;
      if (options.abortSignal?.aborted) throw new Error("should not start aborted");
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 20);
        options.abortSignal?.addEventListener("abort", () => {
          clearTimeout(timer);
          const error = new Error("cancelled");
          error.name = "AbortError";
          reject(error);
        });
      });
      return {
        text: options.messages.at(-1).content,
        finishReason: "stop",
        steps: [{ text: "ok" }],
        usage: {},
      };
    });

    const cancel = new AbortController();
    const cancelled = created.run({ prompt: "one", signal: cancel.signal });
    const kept = created.run({ prompt: "two" });
    while (entered < 2) await new Promise((resolve) => setTimeout(resolve, 1));
    cancel.abort();
    await expect(cancelled).rejects.toThrow(/cancelled/);
    await expect(kept).resolves.toMatchObject({ text: "ok" });

    mockGenerateText.mockImplementationOnce(async (options: any) => {
      expect(Object.keys(options.tools)).toEqual(["readFile", "load_skill"]);
      expect(options.system).toContain("code-review: Checklist");
      expect(options.system).not.toContain("secretTool");
      expect(options.temperature).toBeUndefined();
      await expect(options.tools.readFile.execute({}, { toolCallId: "c" })).resolves.toContain(
        "rejected input",
      );
      await expect(options.tools.load_skill.execute({ id: "missing" }, {})).resolves.toContain(
        "not available",
      );
      const instructions = await options.tools.load_skill.execute({ id: "code-review" }, {});
      expect(instructions).toContain("secretTool");
      expect(options.tools.secretTool).toBeUndefined();
      return { text: "done", finishReason: "length", steps: [{ text: "done" }], usage: {} };
    });
    const validated = await created.run({ prompt: "check" });
    expect(validated.finishReason).toBe("length");
    expect(host).not.toHaveBeenCalled();
  });
});

describe("createAgent stream", () => {
  beforeEach(() => {
    mockStreamText.mockReset();
  });

  function fakeStream(parts: unknown[], extra: Record<string, unknown> = {}) {
    return {
      fullStream: (async function* () {
        for (const part of parts) yield part;
      })(),
      text: Promise.resolve("text" in extra ? (extra.text as string | undefined) : "provider"),
      response: Promise.resolve({}),
      finishReason: extra.finishReason,
    };
  }

  it("rejects a pre-aborted stream without starting the model loop", async () => {
    const reason = new DOMException("stopped", "AbortError");
    mockStreamText.mockReturnValueOnce(fakeStream([]));
    const stream = agent().stream({ prompt: "go", signal: AbortSignal.abort(reason) });

    await expect(stream[Symbol.asyncIterator]().next()).rejects.toBe(reason);
    await expect(stream.result).rejects.toBe(reason);
    expect(mockStreamText).not.toHaveBeenCalled();
  });

  it("yields ordered events and a final result without requiring a finish reason", async () => {
    mockStreamText.mockImplementationOnce((options: any) => {
      options.onStepFinish?.(undefined);
      options.onStepFinish?.(1);
      options.onStepFinish?.({});
      options.onStepFinish?.({ text: 1 });
      options.onStepFinish?.({ text: "  " });
      options.onStepFinish?.({ text: "answer" });
      options.onFinish?.({ usage: { inputTokens: 2, outputTokens: 3 } });
      return fakeStream(
        [
          null,
          { type: "start" },
          { type: "text-delta", textDelta: "hel" },
          {
            type: "tool-call",
            toolCallId: "c1",
            toolName: "readFile",
            input: { path: "a", token: "s" },
          },
          { type: "tool-result", toolCallId: "c1", toolName: "readFile", output: "body" },
          { type: "text-delta", text: "lo" },
        ],
        { finishReason: Promise.resolve("stop"), text: "ignored" },
      );
    });
    const stream = agent({
      tools: {
        readFile: defineTool({
          description: "Read",
          inputSchema: { type: "object", properties: { path: { type: "string" } } },
          execute: async () => "body",
        }),
      },
    }).stream({ prompt: "go" });
    const events = [];
    for await (const event of stream) events.push(event);
    expect(events.map((event) => event.type)).toEqual([
      "text-delta",
      "tool-call",
      "tool-result",
      "text-delta",
      "finish",
    ]);
    expect(events[1]).toMatchObject({ input: { path: "a", token: "[REDACTED]" } });
    await expect(stream.result).resolves.toMatchObject({
      text: "answer",
      finishReason: "stop",
      usage: { inputTokens: 2, outputTokens: 3 },
      steps: 6,
    });
  });

  it("falls back to provider text and rejects on a stream error", async () => {
    mockStreamText.mockReturnValueOnce(
      fakeStream([{ type: "text-delta", delta: "" }], { text: undefined }),
    );
    const empty = agent().stream({ prompt: "go" });
    const emptyEvents = [];
    for await (const event of empty) emptyEvents.push(event);
    expect(emptyEvents.at(-1)).toMatchObject({ type: "finish", finishReason: "stop" });
    await expect(empty.result).resolves.toMatchObject({ text: "" });

    mockStreamText.mockReturnValueOnce(
      fakeStream([{ type: "error", error: new Error("mid-stream") }], { text: "unused" }),
    );
    const broken = agent().stream({ prompt: "go" });
    await expect(async () => {
      for await (const _event of broken) {
        /* consume */
      }
    }).rejects.toThrow(/mid-stream/);
    await expect(broken.result).rejects.toThrow(/mid-stream/);
  });

  it("resolves result when the consumer stops on the finish event", async () => {
    mockStreamText.mockReturnValueOnce(
      fakeStream([{ type: "text-delta", text: "done" }], {
        finishReason: Promise.resolve("stop"),
        text: "done",
      }),
    );
    const stream = agent().stream({ prompt: "go" });
    const iterator = stream[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value).toMatchObject({ type: "text-delta" });
    const finish = await iterator.next();
    expect(finish.value).toMatchObject({ type: "finish", finishReason: "stop" });
    await iterator.return?.();
    await expect(stream.result).resolves.toMatchObject({ text: "done", finishReason: "stop" });
  });

  it("rejects an abandoned stream and aborts the loop signal", async () => {
    let seen: AbortSignal | undefined;
    mockStreamText.mockImplementationOnce((options: any) => {
      seen = options.abortSignal;
      let resume: (() => void) | undefined;
      const gate = new Promise<void>((resolve) => {
        resume = resolve;
      });
      return {
        fullStream: (async function* () {
          yield { type: "text-delta", text: "partial" };
          await gate;
        })(),
        text: Promise.resolve("partial"),
        response: Promise.resolve({}),
        finishReason: Promise.resolve("stop"),
      };
    });
    const stream = agent().stream({ prompt: "go" });
    const iterator = stream[Symbol.asyncIterator]();
    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: "text-delta", text: "partial" },
    });
    const pending = stream.result;
    await iterator.return?.();
    await expect(pending).rejects.toThrow(/abandoned/);
    expect(seen?.aborted).toBe(true);
  });
});
