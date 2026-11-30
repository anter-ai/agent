import { AgentConfigError } from "../errors.js";
import { pickLastNonEmptyStepText, runAgentLoop, streamAgentLoop, } from "../execution/agent-loop.js";
import { DEFAULT_MAX_STEPS, DEFAULT_TEMPERATURE } from "../execution/execution.types.js";
import { normalizeFinishReason, normalizeUsage } from "../execution/normalize.js";
import { bindSkills } from "../skills/bind-skills.js";
import { bindTool, callDefinedTool } from "../tools/bind-tool.js";
import { assertToolName } from "../tools/define-tool.js";
import { runtimeToolMetadata } from "../tools/runtime-metadata.js";
import { linkAbort } from "./linked-abort.js";
import { mapStreamPart } from "./map-stream-part.js";
import { prepareTurn } from "./prepare-turn.js";
const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
function assertModel(model) {
    if (!model || typeof model !== "object") {
        throw new AgentConfigError("model must be a preconfigured AI SDK model object. Pass the object returned by your provider package, not a model id string.");
    }
    const candidate = model;
    const version = candidate.specificationVersion;
    if ((version !== "v2" && version !== "v3" && version !== "v4") ||
        typeof candidate.modelId !== "string" ||
        typeof candidate.doGenerate !== "function") {
        throw new AgentConfigError("model is not a supported AI SDK LanguageModel (expected specification v2, v3, or v4).");
    }
    return model;
}
function modelNameOf(model) {
    return model.modelId;
}
function stepCount(result) {
    return Array.isArray(result.steps) ? result.steps.length : 0;
}
export function createAgent(config) {
    if (!config || typeof config !== "object") {
        throw new AgentConfigError("createAgent requires a config object");
    }
    if (typeof config.id !== "string" || !AGENT_ID.test(config.id)) {
        throw new AgentConfigError(`Invalid agent id "${String(config?.id)}"`);
    }
    if (typeof config.instructions !== "string" || config.instructions.trim() === "") {
        throw new AgentConfigError("Agent instructions are required");
    }
    if (config.description !== undefined && typeof config.description !== "string") {
        throw new AgentConfigError("Agent description must be a string");
    }
    const maxSteps = config.maxSteps ?? DEFAULT_MAX_STEPS;
    if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 100) {
        throw new AgentConfigError("maxSteps must be an integer from 1 to 100");
    }
    const model = assertModel(config.model);
    const toolEntries = Object.entries(config.tools ?? {});
    for (const [name] of toolEntries)
        assertToolName(name);
    const skills = bindSkills(config.skills ?? [], new Set(toolEntries.map(([name]) => name)));
    const tools = [
        ...toolEntries.map(([name, tool]) => bindTool(name, tool)),
        ...(skills.loaderTool ? [skills.loaderTool] : []),
    ];
    const graphTools = toolEntries.map(([name, tool]) => {
        const metadata = runtimeToolMetadata(tool);
        return {
            name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            ...metadata,
            execute: (args, options) => callDefinedTool(name, tool, args, options, false),
        };
    });
    if (skills.loaderTool) {
        graphTools.push({
            name: skills.loaderTool.name,
            description: skills.loaderTool.description,
            inputSchema: skills.loaderTool.inputSchema,
            permission: { mode: "allow" },
            riskCategory: "read_only",
            executionType: "builtin",
            execute: skills.loaderTool.execute,
        });
    }
    const systemPrompt = skills.directoryPrompt
        ? `${config.instructions}\n\n${skills.directoryPrompt}`
        : config.instructions;
    const modelName = modelNameOf(model);
    const definition = {
        id: config.id,
        ...(config.description === undefined ? {} : { description: config.description }),
        instructions: config.instructions,
        maxSteps,
        toolNames: toolEntries.map(([name]) => name),
        skillIds: (config.skills ?? []).map((skill) => skill.id),
    };
    const bindings = {
        id: config.id,
        ...(config.description === undefined ? {} : { description: config.description }),
        instructions: config.instructions,
        modelName,
        model,
        maxSteps,
        tools: graphTools,
        skills: config.skills ?? [],
    };
    return {
        id: config.id,
        definition,
        model,
        bindings,
        async run(input) {
            const turn = prepareTurn(input);
            const { result, output } = await runAgentLoop({
                model,
                modelName,
                systemPrompt,
                messages: turn.messages,
                tools,
                maxSteps,
                temperature: DEFAULT_TEMPERATURE,
                abortSignal: turn.signal,
            });
            const steps = stepCount(result);
            const usage = normalizeUsage(result.usage);
            return {
                text: output,
                finishReason: normalizeFinishReason(result.finishReason, steps, maxSteps),
                ...(usage === undefined ? {} : { usage }),
                steps,
            };
        },
        stream(input) {
            const turn = prepareTurn(input);
            if (turn.signal?.aborted) {
                const result = Promise.reject(turn.signal.reason);
                result.catch(() => undefined);
                return {
                    result,
                    [Symbol.asyncIterator]() {
                        return {
                            next: () => result,
                        };
                    },
                };
            }
            const linked = linkAbort(turn.signal);
            const stepTexts = [];
            let steps = 0;
            let finishUsage;
            const handle = streamAgentLoop({
                model,
                modelName,
                systemPrompt,
                messages: turn.messages,
                tools,
                maxSteps,
                temperature: DEFAULT_TEMPERATURE,
                abortSignal: linked.signal,
                onStepFinish: (step) => {
                    steps += 1;
                    const text = step && typeof step === "object" && "text" in step && typeof step.text === "string"
                        ? step.text
                        : undefined;
                    stepTexts.push(text);
                },
                onFinish: (info) => {
                    finishUsage = info.usage;
                },
            });
            let resolveResult;
            let rejectResult;
            let settled = false;
            const result = new Promise((resolve, reject) => {
                resolveResult = resolve;
                rejectResult = reject;
            });
            // Iterating without awaiting `result` must not surface an unhandled rejection.
            result.catch(() => undefined);
            const settleResolve = (value) => {
                settled = true;
                resolveResult(value);
            };
            const settleReject = (error) => {
                settled = true;
                rejectResult(error);
            };
            const produced = {
                result,
                async *[Symbol.asyncIterator]() {
                    try {
                        for await (const part of handle.fullStream) {
                            const event = mapStreamPart(part);
                            if (!event)
                                continue;
                            yield event;
                            if (event.type === "error")
                                throw new Error(event.message);
                        }
                        const providerText = await handle.text;
                        const text = pickLastNonEmptyStepText(stepTexts) ?? providerText ?? "";
                        const rawFinish = handle.finishReason ? await handle.finishReason : undefined;
                        const usage = normalizeUsage(finishUsage);
                        const finalResult = {
                            text,
                            finishReason: normalizeFinishReason(rawFinish, steps, maxSteps),
                            ...(usage === undefined ? {} : { usage }),
                            steps,
                        };
                        // Resolve before the finish event. A consumer that stops on that event
                        // calls `return()` while the generator is still suspended at the yield,
                        // and that early return must not turn a completed run into an abort.
                        settleResolve(finalResult);
                        yield {
                            type: "finish",
                            finishReason: finalResult.finishReason,
                            ...(usage === undefined ? {} : { usage }),
                        };
                    }
                    catch (error) {
                        settleReject(error);
                        throw error;
                    }
                    finally {
                        linked.cleanup();
                    }
                },
            };
            const open = produced[Symbol.asyncIterator].bind(produced);
            return {
                result,
                [Symbol.asyncIterator]() {
                    const inner = open();
                    return {
                        next: () => inner.next(),
                        async return() {
                            if (!settled) {
                                const reason = new DOMException("The agent stream was abandoned before it finished", "AbortError");
                                linked.abort(reason);
                                settleReject(reason);
                            }
                            await inner.return(undefined);
                            return { done: true, value: undefined };
                        },
                    };
                },
            };
        },
    };
}
