/** Deterministic in-process model. No network and no provider SDK. */

export interface ScriptedTurn {
  text?: string;
  toolCalls?: Array<{ id?: string; name: string; input: Record<string, unknown> }>;
  usage?: { inputTokens?: number; outputTokens?: number };
}

export function scriptedModel(turns: ScriptedTurn[], modelId = "bench-model") {
  let index = 0;
  const next = () => turns[Math.min(index++, turns.length - 1)] ?? { text: "" };

  const generateResult = () => {
    const turn = next();
    const toolCalls = turn.toolCalls ?? [];
    return {
      content: [
        ...(turn.text ? [{ type: "text" as const, text: turn.text }] : []),
        ...toolCalls.map((call, offset) => ({
          type: "tool-call" as const,
          toolCallId: call.id ?? `call_${index}_${offset}`,
          toolName: call.name,
          input: JSON.stringify(call.input),
        })),
      ],
      finishReason: toolCalls.length > 0 ? ("tool-calls" as const) : ("stop" as const),
      usage: {
        inputTokens: turn.usage?.inputTokens ?? 3,
        outputTokens: turn.usage?.outputTokens ?? 1,
      },
      warnings: [],
    };
  };

  const streamResult = () => {
    const turn = next();
    const toolCalls = turn.toolCalls ?? [];
    const parts = [
      { type: "stream-start" as const, warnings: [] as const },
      ...(turn.text
        ? [
            { type: "text-start" as const, id: "text" },
            { type: "text-delta" as const, id: "text", delta: turn.text },
            { type: "text-end" as const, id: "text" },
          ]
        : []),
      ...toolCalls.map((call, offset) => ({
        type: "tool-call" as const,
        toolCallId: call.id ?? `call_${index}_${offset}`,
        toolName: call.name,
        input: JSON.stringify(call.input),
      })),
      {
        type: "finish" as const,
        finishReason: toolCalls.length > 0 ? ("tool-calls" as const) : ("stop" as const),
        usage: {
          inputTokens: turn.usage?.inputTokens ?? 3,
          outputTokens: turn.usage?.outputTokens ?? 1,
        },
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
  };

  return {
    specificationVersion: "v2" as const,
    provider: "test",
    modelId,
    supportedUrls: {},
    async doGenerate() {
      return generateResult();
    },
    async doStream() {
      return streamResult();
    },
  };
}
