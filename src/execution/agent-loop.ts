import { generateText, jsonSchema, stepCountIs, streamText } from "ai";
import type { GenerateTextResult, LanguageModel, ModelMessage, StreamTextResult } from "ai";
import { redactToolInput } from "./redact-tool-input.js";
import type { LoopToolCallTrace, LoopToolDefinition } from "./execution.types.js";

/**
 * Zero-port agentic tool-calling loop over the Vercel AI SDK: multi-vendor model
 * in, `{model, systemPrompt, messages, tools}` in, a resolved answer or an
 * ai-sdk-native stream out. No agent directory, provider resolver, conversation
 * memory, usage recorder, or legacy SSE translation — those are `ModelRunner`
 * concerns (the adapter layer above this file). This module is the part of
 * `model/` that's safe to use standalone, with nothing but `ai`/`@ai-sdk/*`.
 */

/**
 * Models that reject the `temperature` sampling parameter — sending it returns a 400.
 * - OpenAI o1/o3/o4 reasoning models.
 * - OpenAI gpt-5 family reasoning models (gpt-5, gpt-5-mini, gpt-5.4-nano, …). The AI SDK
 *   strips `temperature` for these itself, but logs an "AI SDK Warning … temperature is not
 *   supported for reasoning models" on every call when it is sent. `gpt-5-chat*` is the
 *   non-reasoning variant and still accepts it — the same carve-out the AI SDK makes.
 * - Anthropic Claude Opus 4.7 / 4.8 and the Claude 5 family (Sonnet 5) — sampling
 *   params (temperature/top_p/top_k) were removed starting with Opus 4.7 and carried
 *   into Claude 5. Earlier Opus, Sonnet 4.6, and Haiku 4.5 still accept temperature.
 */
export const omitsTemperature = (name: string): boolean => {
  const n = name.trim().toLowerCase();
  if (n.startsWith("o1") || n.startsWith("o3") || n.startsWith("o4")) return true;
  if (n.startsWith("gpt-5") && !n.startsWith("gpt-5-chat")) return true;
  if (n.includes("claude-opus-4-7") || n.includes("claude-opus-4-8")) return true;
  if (n.includes("claude-sonnet-5")) return true;
  return false;
};

/**
 * Error thrown when tools fail consecutively exceeding the failure threshold (default 3),
 * halting the turn to prevent runaway failure loops.
 */
export class ToolFailureHaltError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolFailureHaltError";
  }
}

/**
 * Adapts host-supplied {@link LoopToolDefinition}s into the ai-sdk `tools` map
 * shape, wrapping each `execute` so every call/result is redacted and appended to
 * `toolCalls` (success or failure alike), and optionally reporting each outcome via
 * `onToolExec` (e.g. so a caller can drive its own telemetry counters). A tool that
 * throws is converted into a string error result rather than rethrown, so one
 * failing tool call never aborts the model's step loop. If 3 consecutive tool calls
 * fail, a {@link ToolFailureHaltError} is thrown to halt the loop.
 *
 * @param tools The resolved tool definitions available for this run.
 * @param toolCalls Mutable trace array this call's tool invocations are appended to.
 * @param onToolExec Optional callback fired before/after each tool execution with its name and status.
 * @returns The ai-sdk tools map, or `undefined` when `tools` is empty (ai-sdk treats
 *   an empty map differently than omitting the option in some code paths).
 */
export function buildLoopTools(
  tools: LoopToolDefinition[],
  toolCalls: LoopToolCallTrace,
  onToolExec?: (toolName: string, status: "start" | "success" | "error") => void,
  getCurrentStep?: () => number,
  onHalt?: (err: ToolFailureHaltError) => void,
) {
  if (tools.length === 0) return undefined;

  let consecutiveFailures = 0;
  const MAX_CONSECUTIVE_TOOL_FAILURES = 3;

  const recordSuccess = () => {
    consecutiveFailures = 0;
  };

  const recordFailure = (toolName: string, message: string) => {
    consecutiveFailures++;
    if (consecutiveFailures >= MAX_CONSECUTIVE_TOOL_FAILURES) {
      const haltErr = new ToolFailureHaltError(`Tool "${toolName}" failed repeatedly: ${message}`);
      onHalt?.(haltErr);
      throw haltErr;
    }
  };

  return Object.fromEntries(
    tools.map((tool) => [
      tool.name,
      {
        description: tool.description,
        inputSchema: jsonSchema(tool.inputSchema),
        // ai@5 passes per-call metadata as the 2nd arg (toolCallId, messages,
        // abortSignal). Forward it to the runner tool so the HITL gate can bind
        // to the immutable toolCallId and observe cancellation.
        execute: tool.mergeConcurrentCalls
          ? createConcurrentCallCoalescer(
              tool,
              tool.mergeConcurrentCalls,
              toolCalls,
              onToolExec,
              getCurrentStep,
              recordSuccess,
              recordFailure,
            )
          : createSingleCallExecutor(
              tool,
              toolCalls,
              onToolExec,
              getCurrentStep,
              recordSuccess,
              recordFailure,
            ),
      },
    ]),
  );
}

type LoopToolExecute = (
  args: Record<string, unknown>,
  sdkOptions: { toolCallId: string; abortSignal?: AbortSignal },
) => Promise<string>;

/** Default per-call dispatch — one `tool.execute` and one trace entry per SDK call. */
function createSingleCallExecutor(
  tool: LoopToolDefinition,
  toolCalls: LoopToolCallTrace,
  onToolExec?: (toolName: string, status: "start" | "success" | "error") => void,
  getCurrentStep?: () => number,
  onSuccess?: () => void,
  onFailure?: (toolName: string, message: string) => void,
): LoopToolExecute {
  return async (args, sdkOptions) => {
    onToolExec?.(tool.name, "start");
    try {
      const output = await tool.execute(args, {
        toolCallId: sdkOptions?.toolCallId,
        abortSignal: sdkOptions?.abortSignal,
      });
      toolCalls.push({
        id: sdkOptions?.toolCallId,
        name: tool.name,
        args: redactToolInput(args) as Record<string, unknown>,
        output,
        error: null,
        llmStep: getCurrentStep?.(),
      });
      onToolExec?.(tool.name, "success");
      onSuccess?.();
      return output;
    } catch (error) {
      if (error instanceof ToolFailureHaltError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : "Tool execution failed";
      toolCalls.push({
        id: sdkOptions?.toolCallId,
        name: tool.name,
        args: redactToolInput(args) as Record<string, unknown>,
        output: null,
        error: message,
        llmStep: getCurrentStep?.(),
      });
      onToolExec?.(tool.name, "error");
      onFailure?.(tool.name, message);
      return `Tool "${tool.name}" failed: ${message}`;
    }
  };
}

function createLoopAbort(parentSignal?: AbortSignal) {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }
  const cleanup = () => {
    if (parentSignal) {
      parentSignal.removeEventListener("abort", onParentAbort);
    }
  };
  return { controller, cleanup };
}

/**
 * Wraps a tool declaring {@link LoopToolDefinition.mergeConcurrentCalls} so that
 * multiple calls to it issued in one model step — the model called it more than once in
 * a turn instead of sending one batched call, as its host-defined contract asks for —
 * run as a single execution instead of N redundant round trips, and are recorded as a
 * single trace entry instead of N.
 *
 * The first call opens a batch and schedules the flush; every sibling call arriving
 * before the flush joins it. The flush closes the window (a later, genuinely separate
 * call opens a fresh batch), merges the collected args via the tool's own merge
 * function, and executes exactly once. Every caller still gets its own resolved promise
 * — required, since the model's turn needs one tool_result per tool_call id — but only
 * one entry is pushed to `toolCalls`, so one lookup produces one trace/routing event.
 *
 * **The flush is scheduled as a MACROTASK (`setTimeout(…, 0)`), deliberately, not a
 * microtask.** ai-sdk dispatches the two paths differently, and only a macrotask window
 * spans both (measured against ai-sdk 5.0.218, pinned by
 * `agent-loop-coalescing.integration.spec.ts`):
 *
 * - `generateText` runs `Promise.all(toolCalls.map(execute))`, so every `execute` for
 *   the step is reached before any microtask runs — a microtask window suffices.
 * - `streamText` executes tool calls as they are parsed off the stream, so the
 *   microtask window CLOSES between calls; each would flush alone and coalescing would
 *   silently do nothing. All calls of a step do still land in the same macrotask.
 *
 * Cost is one event-loop tick before the (typically network-bound) tool runs, which is
 * why a single un-batched call can afford to pay it. Two calls can only be merged if
 * they were issued without an intervening model round trip — i.e. genuinely the same
 * step — so a later, sequential call can never be absorbed into an earlier batch.
 */
function createConcurrentCallCoalescer(
  tool: LoopToolDefinition,
  mergeConcurrentCalls: (argsList: Record<string, unknown>[]) => Record<string, unknown>,
  toolCalls: LoopToolCallTrace,
  onToolExec?: (toolName: string, status: "start" | "success" | "error") => void,
  getCurrentStep?: () => number,
  onSuccess?: () => void,
  onFailure?: (toolName: string, message: string) => void,
): LoopToolExecute {
  let batch: {
    argsList: Record<string, unknown>[];
    toolCallIds: (string | undefined)[];
    result: Promise<string>;
  } | null = null;

  return async (args, sdkOptions) => {
    if (!batch) {
      const argsList: Record<string, unknown>[] = [];
      const toolCallIds: (string | undefined)[] = [];
      // Captured from the call that OPENED the batch. ai-sdk passes one signal per
      // step, so every sibling call in a batch carries the same one; binding the
      // first is equivalent and avoids implying the others can differ.
      const abortSignal = sdkOptions?.abortSignal;
      const result = new Promise<string>((resolve, reject) => {
        // Macrotask, not microtask — see the doc comment above; a microtask window does
        // not span `streamText`'s per-call dispatch and would disable coalescing there.
        setTimeout(async () => {
          batch = null;
          // Attributed to the first call in the batch — same as the args merge already
          // treats the whole batch as one logical call.
          const traceId = toolCallIds[0];
          // `mergeConcurrentCalls` is host-supplied and `redactToolInput` walks
          // arbitrary arg shapes; both are INSIDE the try because this callback owns
          // the only `resolve` for every caller in the batch. Letting either throw
          // past it would reject the microtask (an unhandled rejection) AND leave
          // `result` forever pending, hanging every awaiting caller — turning a bad
          // merge function into a stalled run rather than a failed tool call.
          let redactedArgs: Record<string, unknown> = {};
          try {
            onToolExec?.(tool.name, "start");
            const mergedArgs = mergeConcurrentCalls(argsList);
            redactedArgs = redactToolInput(mergedArgs) as Record<string, unknown>;
            const output = await tool.execute(mergedArgs, { toolCallId: traceId, abortSignal });
            toolCalls.push({
              id: traceId,
              name: tool.name,
              args: redactedArgs,
              output,
              error: null,
              llmStep: getCurrentStep?.(),
            });
            onToolExec?.(tool.name, "success");
            onSuccess?.();
            resolve(output);
          } catch (error) {
            if (error instanceof ToolFailureHaltError) {
              // Pair the "start" emitted above BEFORE unwinding. `onToolExec` drives
              // `ModelRunner`'s `inFlightTools` counter, and a non-zero counter SUPPRESSES
              // the progress watchdog (`armWatchdog` returns early). Returning without the
              // closing call leaks the counter above zero for the rest of the run, so the
              // 120s progress deadline can never re-arm and only the 5x tool-suppression
              // ceiling is left to fire. Every other exit from this callback pairs it --
              // the `onFailure` halt below re-throws only AFTER its own "error" call.
              onToolExec?.(tool.name, "error");
              reject(error);
              return;
            }
            const message = error instanceof Error ? error.message : "Tool execution failed";
            toolCalls.push({
              id: traceId,
              name: tool.name,
              args: redactedArgs,
              output: null,
              error: message,
              llmStep: getCurrentStep?.(),
            });
            onToolExec?.(tool.name, "error");
            try {
              onFailure?.(tool.name, message);
            } catch (haltErr) {
              reject(haltErr);
              return;
            }
            resolve(`Tool "${tool.name}" failed: ${message}`);
          }
        }, 0);
      });
      batch = { argsList, toolCallIds, result };
    }
    batch.argsList.push(args);
    batch.toolCallIds.push(sdkOptions?.toolCallId);
    return batch.result;
  };
}

/** Shared param shape between {@link runAgentLoop} and {@link streamAgentLoop}. */
interface AgentLoopBaseParams {
  model: LanguageModel;
  /** Model name/id, consulted only for the {@link omitsTemperature} quirk table. */
  modelName: string;
  systemPrompt: string;
  messages: ModelMessage[];
  tools?: LoopToolDefinition[];
  maxSteps: number;
  /** Sampling temperature; silently dropped when `modelName` rejects it. */
  temperature?: number;
  maxOutputTokens?: number;
  /**
   * Forces `temperature` to be dropped regardless of {@link omitsTemperature}'s
   * model-name allowlist — set when the caller requested Anthropic-shaped extended
   * thinking, which rejects `temperature` for any Claude model, not just the ones in
   * that static table. See `./provider/create-model.js`'s `omitsTemperatureForReasoning`.
   */
  omitTemperature?: boolean;
  abortSignal?: AbortSignal;
  onToolExec?: (toolName: string, status: "start" | "success" | "error") => void;
  /**
   * Vendor-specific call options (e.g. Anthropic `thinking`, OpenAI `reasoningEffort`)
   * merged verbatim into the `generateText`/`streamText` call. This file never
   * interprets the contents — it's built upstream in `./provider/create-model.js`'s
   * `buildReasoningProviderOptions`, which is the only place that knows what any of
   * these keys mean.
   */
  providerOptions?: Record<string, unknown>;
}

/** Params for {@link runAgentLoop}. */
export interface RunAgentLoopParams extends AgentLoopBaseParams {
  onStepFinish?: (step: {
    usage?: { inputTokens?: number; outputTokens?: number };
    reasoningText?: string;
  }) => void;
}

/** Result of a completed {@link runAgentLoop} call. */
export interface RunAgentLoopResult {
  /** The raw ai-sdk `generateText` result, for callers that need provider metadata/usage/steps. */
  result: GenerateTextResult<any, any, any>;
  /** Every tool invocation made during the run, success or failure. */
  toolCalls: LoopToolCallTrace;
  /** The last non-empty step's text, falling back to `result.text`. */
  output: string;
}

const buildCommonCallOptions = (params: AgentLoopBaseParams) => {
  // Filter out system messages — ai 7 rejects { role: "system" } in messages array.
  // The system prompt goes through the `system` option, and session history already
  // keeps only user and assistant turns, but checkpoint resume or seedMessages may
  // contain system turns that would throw InvalidPromptError.
  const filteredMessages = params.messages.filter(
    (msg) => !("role" in msg && msg.role === "system"),
  );

  return {
    model: params.model,
    system: params.systemPrompt,
    messages: filteredMessages,
    abortSignal: params.abortSignal,
    ...(omitsTemperature(params.modelName) || params.omitTemperature
      ? {}
      : { temperature: params.temperature ?? 0.3 }),
    maxOutputTokens: params.maxOutputTokens ?? undefined,
    stopWhen: stepCountIs(params.maxSteps),
    // Cast: `params.providerOptions` is deliberately typed as a plain, JSON-serializable
    // `Record<string, unknown>` at this file's boundary (see `AgentLoopBaseParams` doc) so
    // this "portable core" file never needs to import ai-sdk's own (non-exported)
    // provider-options type. The values are always JSON-compatible in practice — built
    // exclusively by `buildReasoningProviderOptions` in `./provider/create-model.js`.
    ...(params.providerOptions ? { providerOptions: params.providerOptions as any } : {}),
  };
};

/**
 * Resolves a multi-step turn's user-facing output: the LAST step that produced
 * non-whitespace text wins. A tool-calling turn commonly narrates before it acts
 * ("Let me check that…" → tool call → "It shipped Tuesday."); only the final answer is
 * the turn's output, so earlier steps' text is dropped rather than concatenated.
 *
 * Shared by both execution paths on purpose — `runAgentLoop` (batch) reads it off the
 * completed `steps` array, `ModelRunner.runStream` feeds it the per-step text collected
 * from `onStepFinish` — so a streamed turn and a generated turn can never resolve the
 * same conversation to different outputs.
 *
 * @param stepTexts Each step's own text, in step order; holes/blank entries are fine.
 * @returns The last non-blank step text, or `undefined` when no step produced any.
 */
export function pickLastNonEmptyStepText(stepTexts: Array<string | undefined>): string | undefined {
  for (let i = stepTexts.length - 1; i >= 0; i--) {
    const stepText = stepTexts[i];
    if (stepText && stepText.trim() !== "") return stepText;
  }
  return undefined;
}

/**
 * Runs a single synchronous agentic tool-calling loop via `generateText`, with no
 * dependency beyond `ai`/`@ai-sdk/*` — no directory lookup, no memory, no billing,
 * no legacy event translation.
 *
 * @param params The model, prompt, messages, tools, and step/sampling limits for the run.
 * @returns The raw ai-sdk result, the tool-call trace, and the resolved output text.
 */
export async function runAgentLoop(params: RunAgentLoopParams): Promise<RunAgentLoopResult> {
  const toolCalls: LoopToolCallTrace = [];
  // Tool calls made during step N are pushed (and read this counter) before
  // onStepFinish(N) fires, so post-incrementing here tags them with the correct step.
  let currentStep = 0;
  const { controller: loopController, cleanup } = createLoopAbort(params.abortSignal);

  let haltError: ToolFailureHaltError | undefined;
  const onHalt = (err: ToolFailureHaltError) => {
    haltError = err;
    loopController.abort(err);
  };

  try {
    const result = await generateText({
      ...buildCommonCallOptions({ ...params, abortSignal: loopController.signal }),
      tools: buildLoopTools(
        params.tools ?? [],
        toolCalls,
        params.onToolExec,
        () => currentStep,
        onHalt,
      ),
      onStepFinish: (step) => {
        params.onStepFinish?.(step);
        currentStep++;
      },
    });

    if (haltError) throw haltError;

    const output =
      pickLastNonEmptyStepText((result.steps ?? []).map((step) => step?.text)) ?? result.text;

    return { result, toolCalls, output };
  } catch (err) {
    if (haltError) throw haltError;
    throw err;
  } finally {
    cleanup();
  }
}

/** Params for {@link streamAgentLoop}. */
export interface StreamAgentLoopParams extends AgentLoopBaseParams {
  onStepFinish?: (step: unknown) => void;
  onFinish?: (info: { usage: { inputTokens?: number; outputTokens?: number } }) => void;
}

/** Live handles returned by {@link streamAgentLoop}; the ai-sdk stream, passed through. */
export interface StreamAgentLoopHandle {
  /** Raw ai-sdk `fullStream` part iterator — translation to any wire protocol is the caller's job. */
  fullStream: StreamTextResult<any, any, any>["fullStream"];
  /** Resolves to the full final text once the stream completes. */
  text: StreamTextResult<any, any, any>["text"];
  /** Resolves to the provider response metadata once available. */
  response: StreamTextResult<any, any, any>["response"];
  /** Every tool invocation made during the run; populated as the stream is consumed. */
  toolCalls: LoopToolCallTrace;
  /** Provider finish reason once the stream completes, when the SDK exposes one. */
  finishReason?: Promise<string>;
}

/**
 * Starts a streaming agentic tool-calling loop via `streamText`, with no
 * dependency beyond `ai`/`@ai-sdk/*`. Returns the ai-sdk stream handles verbatim —
 * the caller decides how (or whether) to translate parts into its own wire protocol.
 *
 * @param params The model, prompt, messages, tools, and step/sampling limits for the run.
 * @returns The live stream handles plus the tool-call trace, mutated as the stream is consumed.
 */
export function streamAgentLoop(params: StreamAgentLoopParams): StreamAgentLoopHandle {
  // An already-aborted signal must not start `streamText`. The AI SDK still
  // allocates the provider stream and a later Web Streams write rejects with
  // `undefined` after `text` and `finishReason` have been caught, which exits
  // Node under `--unhandled-rejections=throw`.
  if (params.abortSignal?.aborted) {
    return createAbortedStreamHandle(params.abortSignal.reason);
  }

  const toolCalls: LoopToolCallTrace = [];
  // Tool calls made during step N are pushed (and read this counter) before
  // onStepFinish(N) fires, so post-incrementing here tags them with the correct step.
  let currentStep = 0;
  const { controller: loopController, cleanup } = createLoopAbort(params.abortSignal);

  let haltError: ToolFailureHaltError | undefined;
  const onHalt = (err: ToolFailureHaltError) => {
    haltError = err;
    loopController.abort(err);
  };

  const stream = streamText({
    ...buildCommonCallOptions({ ...params, abortSignal: loopController.signal }),
    tools: buildLoopTools(
      params.tools ?? [],
      toolCalls,
      params.onToolExec,
      () => currentStep,
      onHalt,
    ),
    onStepFinish: (step) => {
      params.onStepFinish?.(step);
      currentStep++;
    },
    onFinish: (info) => {
      params.onFinish?.(info);
    },
  });

  const rawIterator = (stream.fullStream as any)[Symbol.asyncIterator]();
  const fullStream: StreamTextResult<any, any, any>["fullStream"] = {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          if (haltError) {
            cleanup();
            throw haltError;
          }
          try {
            const res = await rawIterator.next();
            if (haltError) {
              cleanup();
              throw haltError;
            }
            if (res.done) {
              cleanup();
              return res;
            }
            return res;
          } catch (err) {
            cleanup();
            if (haltError) throw haltError;
            throw err;
          }
        },
        async return(value?: any) {
          cleanup();
          if (typeof rawIterator.return === "function") {
            return rawIterator.return(value);
          }
          return { done: true, value };
        },
        async throw(err?: any) {
          cleanup();
          if (typeof rawIterator.throw === "function") {
            return rawIterator.throw(err);
          }
          throw err;
        },
      };
    },
  } as any;

  // `text` and `response` reject whenever the call is aborted or fails. Reading them here
  // materializes those promises, and a host that cancels mid-stream stops at `fullStream`
  // without ever awaiting them — so under Node's default `--unhandled-rejections=throw` a
  // user pressing Stop crashed the entire host process, taking every other in-flight run
  // with it. Marking them handled changes nothing for a caller that does await them: the
  // same promise is returned, and it still rejects for that caller.
  const text = stream.text;
  const response = stream.response;
  const finishReason = stream.finishReason as Promise<string> | undefined;
  // `finishReason` rejects on the same abort/failure as `text`. A caller that catches
  // the iterator and `result` still leaves this promise unread.
  markRejectionHandled(text);
  markRejectionHandled(response);
  markRejectionHandled(finishReason);

  return {
    fullStream,
    text,
    response,
    toolCalls,
    finishReason,
  };
}

const markRejectionHandled = (value: unknown): void => {
  if (value && typeof (value as PromiseLike<unknown>).then === "function") {
    Promise.resolve(value).catch(() => {});
  }
};

/**
 * Builds a {@link StreamAgentLoopHandle} that never calls `streamText`, yet still
 * satisfies the ai-sdk `AsyncIterableStream` contract (`ReadableStream` +
 * `AsyncIterable`). Iteration and the result promises all reject with `reason`.
 * Each promise is marked handled so leaving `text` / `response` / `finishReason`
 * unread cannot crash the process under `--unhandled-rejections=strict`.
 */
function createAbortedStreamHandle(reason: unknown): StreamAgentLoopHandle {
  const rejected = <T>(): Promise<T> => {
    // `Promise.reject` is `Promise<never>`; the generic only names the caller's
    // expected fulfilled type so each handle field stays narrowly typed.
    const promise: Promise<T> = Promise.reject(reason);
    markRejectionHandled(promise);
    return promise;
  };

  const fullStream: StreamAgentLoopHandle["fullStream"] = Object.assign(
    new ReadableStream({
      start(controller) {
        controller.error(reason);
      },
    }),
    {
      [Symbol.asyncIterator](): AsyncIterator<never> {
        return {
          next: () => rejected(),
        };
      },
    },
  );

  return {
    fullStream,
    text: rejected(),
    response: rejected(),
    toolCalls: [],
    finishReason: rejected(),
  };
}
