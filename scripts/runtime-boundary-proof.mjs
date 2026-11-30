import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createAgent, defineSkill, defineTool } from "@anter-ai/agent";
import { runAgentLoop, streamAgentLoop } from "@anter-ai/agent/loop";
import {
  createAgentRuntime,
  collectRunResult,
  defineGraph,
  toLegacyReplayFrames,
} from "@anter-ai/agent-runtime";
import {
  createInMemoryApprovalGateway,
  createInMemoryStreamSink,
} from "@anter-ai/agent-runtime/ports/testing";

globalThis.AI_SDK_LOG_WARNINGS = false;

const resolveFromRuntime = createRequire(import.meta.resolve("@anter-ai/agent-runtime")).resolve;
assert.equal(
  resolveFromRuntime("@anter-ai/agent/loop"),
  fileURLToPath(import.meta.resolve("@anter-ai/agent/loop")),
);

function textChunks(text) {
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "text" },
    { type: "text-delta", id: "text", delta: text },
    { type: "text-end", id: "text" },
  ];
}

function generateTurn(turn) {
  if (turn.tool) {
    return {
      content: [
        {
          type: "tool-call",
          toolCallId: `call_${turn.tool}`,
          toolName: turn.tool,
          input: JSON.stringify(turn.input),
        },
      ],
      finishReason: "tool-calls",
      usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
      warnings: [],
    };
  }
  return {
    content: [{ type: "text", text: turn.text }],
    finishReason: "stop",
    usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
    warnings: [],
  };
}

function streamTurn(turn) {
  const parts = turn.tool
    ? [
        { type: "stream-start", warnings: [] },
        {
          type: "tool-call",
          toolCallId: `call_${turn.tool}`,
          toolName: turn.tool,
          input: JSON.stringify(turn.input),
        },
        {
          type: "finish",
          finishReason: "tool-calls",
          usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
        },
      ]
    : [
        ...textChunks(turn.text),
        {
          type: "finish",
          finishReason: "stop",
          usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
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
}

function toolNames(options) {
  const tools = options?.tools;
  if (!tools) return [];
  if (Array.isArray(tools)) return tools.map((tool) => tool.name).filter(Boolean);
  return Object.keys(tools);
}

function scriptedModel(modelId, decide) {
  let step = 0;
  return {
    specificationVersion: "v2",
    provider: "proof",
    modelId,
    supportedUrls: {},
    async doGenerate(options) {
      step += 1;
      return generateTurn(decide(step, toolNames(options), options));
    },
    async doStream(options) {
      step += 1;
      return streamTurn(decide(step, toolNames(options), options));
    },
  };
}

function graphNode(agent) {
  const bindings = agent.bindings;
  if (!bindings) throw new Error(`Agent "${agent.id}" exposes no bindings`);
  return {
    id: bindings.id,
    description: bindings.description,
    instructions: bindings.instructions,
    modelName: bindings.modelName,
    model: bindings.model,
    maxSteps: bindings.maxSteps,
    tools: bindings.tools,
    skills: bindings.skills,
  };
}

function watchClient(client, handles) {
  const observations = [];
  function observe(params) {
    const handle = params.model?.model ?? params.model;
    return {
      modelName: params.modelName,
      modelId: handle?.modelId,
      sameHandle: handle === handles.get(params.modelName),
      systemPrompt: params.systemPrompt,
      tools: (params.tools ?? []).map((tool) => ({
        name: tool.name,
        permission: tool.permission ?? null,
        riskCategory: tool.riskCategory ?? null,
        executionType: tool.executionType ?? null,
      })),
    };
  }
  return {
    observations,
    client: {
      resolveModel(options) {
        return client.resolveModel(options);
      },
      resolveEndpoint(options) {
        return client.resolveEndpoint(options);
      },
      generate(params) {
        observations.push(observe(params));
        return client.generate(params);
      },
      stream(params) {
        observations.push(observe(params));
        return client.stream(params);
      },
      describeError(error) {
        return client.describeError(error);
      },
    },
  };
}

const readSchema = {
  type: "object",
  properties: { path: { type: "string" } },
  required: ["path"],
  additionalProperties: false,
};

const specialistReads = [];
const researcherReads = [];
const specialistRead = defineTool({
  description: "Read a file as the specialist",
  inputSchema: readSchema,
  permission: { mode: "allow" },
  riskCategory: "read_only",
  executionType: "builtin",
  execute: async ({ path }) => {
    specialistReads.push(path);
    return `specialist:${path}`;
  },
});
const researcherRead = defineTool({
  description: "Read a file as the researcher",
  inputSchema: readSchema,
  permission: { mode: "allow" },
  riskCategory: "read_only",
  executionType: "builtin",
  execute: async ({ path }) => {
    researcherReads.push(path);
    return `researcher:${path}`;
  },
});
const codeReview = defineSkill({
  id: "code-review",
  description: "Checklist for numeric code",
  instructions: "SECRET_CHECKLIST",
  requiresTools: ["readFile"],
});

function specialistTurns() {
  const phase = { loaded: false, read: false };
  return (_step, names) => {
    if (!phase.loaded && names.includes("load_skill")) {
      phase.loaded = true;
      return { tool: "load_skill", input: { id: "code-review" } };
    }
    if (!phase.read && names.includes("readFile")) {
      phase.read = true;
      return { tool: "readFile", input: { path: "src/median.ts" } };
    }
    return { text: "Specialist final answer." };
  };
}

let decideSpecialist = specialistTurns();
const graphModels = {
  "triage-model": scriptedModel(
    "triage-model",
    (() => {
      let sent = false;
      return (_step, names) => {
        if (!sent && names.includes("transfer_to_specialist")) {
          sent = true;
          return { tool: "transfer_to_specialist", input: { message: "review the median" } };
        }
        return { text: "Handing this to the specialist." };
      };
    })(),
  ),
  "specialist-model": scriptedModel("specialist-model", (_step, names, options) =>
    decideSpecialist(_step, names, options),
  ),
  "researcher-model": scriptedModel(
    "researcher-model",
    (() => {
      let read = false;
      return (_step, names) => {
        if (!read && names.includes("readFile")) {
          read = true;
          return { tool: "readFile", input: { path: "src/schema.ts" } };
        }
        return { text: "Researcher lookup: customers(id, name)." };
      };
    })(),
  ),
};

const echoCalls = [];
const echo = defineTool({
  description: "Echo",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
    additionalProperties: false,
  },
  permission: { mode: "allow" },
  riskCategory: "read_only",
  executionType: "builtin",
  execute: async ({ text }) => {
    echoCalls.push(text);
    return text;
  },
});

const batchAgent = createAgent({
  id: "echoer",
  instructions: "Echo.",
  model: scriptedModel("batch-model", (step, names) => {
    if (step === 1 && names.includes("echo")) return { tool: "echo", input: { text: "ping" } };
    return { text: "batch-ok" };
  }),
  tools: { echo },
});
const streamAgent = createAgent({
  id: "echoer",
  instructions: "Echo.",
  model: scriptedModel("stream-model", (step, names) => {
    if (step === 1 && names.includes("echo")) return { tool: "echo", input: { text: "ping" } };
    return { text: "batch-ok" };
  }),
  tools: { echo },
});
assert.equal(batchAgent.bindings.model, batchAgent.model);
assert.equal(batchAgent.bindings.modelName, "batch-model");
assert.deepEqual(
  {
    name: batchAgent.bindings.tools[0].name,
    permission: batchAgent.bindings.tools[0].permission,
    riskCategory: batchAgent.bindings.tools[0].riskCategory,
    executionType: batchAgent.bindings.tools[0].executionType,
  },
  {
    name: "echo",
    permission: { mode: "allow" },
    riskCategory: "read_only",
    executionType: "builtin",
  },
);
const generated = await runAgentLoop({
  model: batchAgent.model,
  modelName: batchAgent.bindings.modelName,
  systemPrompt: "batch",
  messages: [{ role: "user", content: "ping" }],
  tools: batchAgent.bindings.tools,
  maxSteps: batchAgent.bindings.maxSteps,
});
const streamedHandle = streamAgentLoop({
  model: streamAgent.model,
  modelName: streamAgent.bindings.modelName,
  systemPrompt: "batch",
  messages: [{ role: "user", content: "ping" }],
  tools: streamAgent.bindings.tools,
  maxSteps: streamAgent.bindings.maxSteps,
});
const streamParts = [];
for await (const part of streamedHandle.fullStream) streamParts.push(part);
assert.equal(generated.output, "batch-ok");
assert.equal(await streamedHandle.text, "batch-ok");
assert.deepEqual(echoCalls, ["ping", "ping"]);
assert.equal(
  streamParts.some((part) => part?.type === "tool-call"),
  true,
);

const triage = createAgent({
  id: "triage",
  description: "Routes reviews",
  instructions: "Route the request.",
  model: graphModels["triage-model"],
});
const specialist = createAgent({
  id: "specialist",
  description: "Reviews code",
  instructions: "You are the specialist.",
  maxSteps: 8,
  model: graphModels["specialist-model"],
  tools: { readFile: specialistRead },
  skills: [codeReview],
});
const researcher = createAgent({
  id: "researcher",
  description: "Looks up schemas",
  instructions: "You are the researcher.",
  maxSteps: 4,
  model: graphModels["researcher-model"],
  tools: { readFile: researcherRead },
});
const specialistReadBinding = specialist.bindings.tools.find((tool) => tool.name === "readFile");
const researcherReadBinding = researcher.bindings.tools.find((tool) => tool.name === "readFile");
assert.ok(specialistReadBinding && researcherReadBinding);
assert.notEqual(specialistReadBinding.execute, researcherReadBinding.execute);

const directResult = await specialist.run({ prompt: "Review src/median.ts" });
assert.equal(directResult.text, "Specialist final answer.");
assert.equal(directResult.finishReason, "stop");
assert.deepEqual(specialistReads, ["src/median.ts"]);
assert.deepEqual(researcherReads, []);

specialistReads.length = 0;
decideSpecialist = specialistTurns();
const directStream = specialist.stream({ prompt: "Review src/median.ts again" });
const directEvents = [];
for await (const event of directStream) directEvents.push(event);
assert.equal((await directStream.result).text, directResult.text);
assert.equal(directEvents.at(-1)?.type, "finish");
assert.ok(
  directEvents.some((event) => event.type === "tool-call" && event.toolName === "readFile"),
);
assert.deepEqual(specialistReads, ["src/median.ts"]);

const preAbort = new globalThis.DOMException("stopped", "AbortError");
const cancelled = specialist.stream({
  prompt: "Already cancelled",
  signal: globalThis.AbortSignal.abort(preAbort),
});
await assert.rejects(cancelled.result, (error) => error === preAbort);
await assert.rejects(cancelled[Symbol.asyncIterator]().next(), (error) => error === preAbort);

specialistReads.length = 0;
let delegated = false;
const decideHandoff = specialistTurns();
decideSpecialist = (step, names) => {
  if (!delegated && names.includes("delegate_to_researcher")) {
    delegated = true;
    return { tool: "delegate_to_researcher", input: { message: "look up the schema" } };
  }
  return decideHandoff(step, names);
};
const defined = defineGraph({
  name: "Review graph",
  id: "agent_graph",
  projectId: "proj_proof",
  permissionMode: "always_ask",
  entry: triage.bindings.id,
  nodes: [graphNode(triage), graphNode(specialist), graphNode(researcher)],
  handoffs: [{ from: "triage", to: "specialist" }],
  delegations: [{ from: "specialist", to: "researcher" }],
});
const graph = watchClient(
  defined.llmClient,
  new Map([
    [triage.bindings.modelName, triage.model],
    [specialist.bindings.modelName, specialist.model],
    [researcher.bindings.modelName, researcher.model],
  ]),
);
const { orchestrator } = createAgentRuntime({
  agentDirectory: defined.directory,
  providerResolver: defined.providerResolver,
  llmClient: graph.client,
  toolResolver: defined.toolResolver,
});

const graphResult = await collectRunResult(
  orchestrator.run({
    agentId: defined.agent.id,
    message: "Review src/median.ts",
    ctx: { organizationId: "org_proof", userId: "user_proof" },
  }),
);

assert.equal(graphResult.terminationReason, "completed");
assert.equal(graphResult.output, "Specialist final answer.");
assert.equal(graphResult.transferCount, 1);
assert.equal(graphResult.delegationCount, 1);
assert.deepEqual(specialistReads, ["src/median.ts"]);
assert.deepEqual(researcherReads, ["src/schema.ts"]);

const byNode = new Map();
for (const observation of graph.observations) {
  const list = byNode.get(observation.modelName) ?? [];
  list.push(observation);
  byNode.set(observation.modelName, list);
}
const triageTools = byNode
  .get("triage-model")
  .flatMap((item) => item.tools.map((tool) => tool.name));
const specialistTools = byNode
  .get("specialist-model")
  .flatMap((item) => item.tools.map((tool) => tool.name));
const researcherTools = byNode
  .get("researcher-model")
  .flatMap((item) => item.tools.map((tool) => tool.name));
assert.ok(triageTools.includes("transfer_to_specialist"));
assert.equal(triageTools.includes("readFile"), false);
assert.equal(triageTools.includes("load_skill"), false);
assert.ok(specialistTools.includes("readFile"));
assert.ok(specialistTools.includes("load_skill"));
assert.ok(specialistTools.includes("delegate_to_researcher"));
assert.equal(specialistTools.includes("transfer_to_specialist"), false);
assert.deepEqual(
  [
    ...new Set(
      researcherTools.filter(
        (name) => !name.startsWith("transfer_to_") && !name.startsWith("delegate_to_"),
      ),
    ),
  ],
  ["readFile"],
);
assert.equal(researcherTools.includes("load_skill"), false);
const specialistPrompt = byNode.get("specialist-model")[0].systemPrompt;
assert.match(specialistPrompt, /Checklist for numeric code/);
assert.equal(specialistPrompt.includes("SECRET_CHECKLIST"), false);
assert.equal(byNode.get("triage-model")[0].systemPrompt.includes("code-review"), false);
assert.equal(byNode.get("researcher-model")[0].systemPrompt.includes("SECRET_CHECKLIST"), false);
for (const observation of graph.observations) {
  assert.equal(observation.sameHandle, true);
  assert.equal(observation.modelId, observation.modelName);
}

// The same specialist is also a delegate in a second graph. The router uses
// the returned specialist answer before transferring to the final owner.
specialistReads.length = 0;
decideSpecialist = specialistTurns();
let sawDelegateAnswer = false;
const router = createAgent({
  id: "router",
  instructions: "Delegate the review, then transfer.",
  model: scriptedModel("router-model", (step, _names, options) => {
    if (step === 1) return { tool: "delegate_to_specialist", input: { message: "review median" } };
    if (JSON.stringify(options.prompt).includes(directResult.text)) {
      sawDelegateAnswer = true;
      return { tool: "transfer_to_final", input: { message: "finish review" } };
    }
    return { text: "Waiting for the delegated review." };
  }),
});
const final = createAgent({
  id: "final",
  instructions: "Complete the review.",
  model: scriptedModel("final-model", () => ({ text: "Final owner answered." })),
});
const alternate = defineGraph({
  name: "Delegate the same specialist",
  entry: router.id,
  nodes: [router.bindings, specialist.bindings, final.bindings],
  delegations: [{ from: router.id, to: specialist.id }],
  handoffs: [{ from: router.id, to: final.id }],
});
const alternateRuntime = createAgentRuntime({
  agentDirectory: alternate.directory,
  providerResolver: alternate.providerResolver,
  toolResolver: alternate.toolResolver,
  llmClient: alternate.llmClient,
});
const events = [];
const ctx = { organizationId: "org_proof", userId: "user_proof" };
const alternateRun = alternateRuntime.orchestrator.run({
  agentId: alternate.agent.id,
  message: "Review median",
  ctx,
});
let next = await alternateRun.next();
while (!next.done) {
  events.push(next.value);
  next = await alternateRun.next();
}
const alternateResult = next.value;
assert.equal(alternateResult.output, "Final owner answered.");
assert.equal(alternateResult.delegationCount, 1);
assert.equal(alternateResult.transferCount, 1);
assert.ok(sawDelegateAnswer);
assert.deepEqual(specialistReads, ["src/median.ts"]);
assert.ok(
  events.some(
    ({ eventName, data }) =>
      eventName === "delegation_return" &&
      data.fromSubAgentId === specialist.id &&
      data.toSubAgentId === router.id,
  ),
);

// Use the runtime's host callback to persist raw stream parts, then read
// a reconnect window from the port and compare its translated content.
decideSpecialist = () => ({ text: directResult.text });
const replayGraph = defineGraph({
  name: "Replay",
  entry: specialist.id,
  nodes: [specialist.bindings],
});
const { modelRunner } = createAgentRuntime({
  agentDirectory: replayGraph.directory,
  providerResolver: replayGraph.providerResolver,
  llmClient: replayGraph.llmClient,
});
const sink = createInMemoryStreamSink();
const executionId = "replay-proof";
const live = [];
for await (const event of modelRunner.runStream(replayGraph.agent.id, "Review median", ctx, {
  onAiSdkPart: async (part) => {
    await sink.append(executionId, JSON.stringify(part), { isFinal: part.type === "finish" });
  },
}))
  live.push(event);
const chunks = await sink.getChunksFrom(executionId, 0);
const frames = chunks.flatMap((chunk) => toLegacyReplayFrames(chunk.data).map(JSON.parse));
const content = (events) =>
  events
    .filter((event) => event.type === "content")
    .map((event) => event.payload.text)
    .join("");
assert.equal(frames.length, chunks.length);
assert.ok(chunks.length > 2);
assert.equal(await sink.hasFinalChunk(executionId), true);
assert.equal(content(frames), content(live));
assert.equal(content(frames), directResult.text);
assert.equal(frames.at(-1).payload.state, "completed");
assert.deepEqual(await sink.getChunksFrom(executionId, chunks[1].idx), chunks.slice(1));

const abortedEvents = [];
for await (const event of modelRunner.runStream(replayGraph.agent.id, "Cancelled replay", ctx, {
  abortSignal: globalThis.AbortSignal.abort(preAbort),
})) {
  abortedEvents.push(event);
}
assert.equal(abortedEvents.at(-1)?.type, "error");

const publishCalls = [];
const publish = defineTool({
  description: "Publish a note",
  inputSchema: {
    type: "object",
    properties: { note: { type: "string" } },
    required: ["note"],
    additionalProperties: false,
  },
  permission: { mode: "ask" },
  execute: async () => {
    publishCalls.push("publish");
    return "published";
  },
});
const wipe = defineTool({
  description: "Wipe data",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  permission: { mode: "deny" },
  execute: async () => {
    publishCalls.push("wipe");
    return "wiped";
  },
});

async function runApproval(approvalGateway) {
  const clerk = createAgent({
    id: "clerk",
    description: "Publishes notes",
    instructions: "You are the clerk.",
    model: scriptedModel("clerk-model", (step, names) => {
      if (step === 1 && names.includes("publish"))
        return { tool: "publish", input: { note: "hi" } };
      return { text: "clerk done" };
    }),
    tools: { publish, wipe },
  });
  const clerkGraph = defineGraph({
    name: "Clerk",
    id: "agent_clerk",
    projectId: "proj_proof",
    permissionMode: "always_ask",
    entry: clerk.bindings.id,
    nodes: [graphNode(clerk)],
  });
  const clerkClient = watchClient(
    clerkGraph.llmClient,
    new Map([[clerk.bindings.modelName, clerk.model]]),
  );
  const runtimeHandle = createAgentRuntime({
    agentDirectory: clerkGraph.directory,
    providerResolver: clerkGraph.providerResolver,
    llmClient: clerkClient.client,
    toolResolver: clerkGraph.toolResolver,
    approvalGateway,
  });
  const result = await collectRunResult(
    runtimeHandle.orchestrator.run({
      agentId: clerkGraph.agent.id,
      message: "publish the note",
      ctx: { organizationId: "org_proof", userId: "user_proof" },
    }),
  );
  return {
    result,
    names: clerkClient.observations.flatMap((item) => item.tools.map((tool) => tool.name)),
  };
}

publishCalls.length = 0;
const denied = await runApproval(undefined);
assert.equal(denied.result.output, "clerk done");
assert.equal(denied.names.includes("publish"), true);
assert.equal(denied.names.includes("wipe"), false);
assert.deepEqual(publishCalls, []);

const allowed = await runApproval(createInMemoryApprovalGateway());
assert.equal(allowed.result.output, "clerk done");
assert.equal(allowed.names.includes("wipe"), false);
assert.deepEqual(publishCalls, ["publish"]);

console.log(
  JSON.stringify({
    direct: directResult.text,
    graph: {
      output: graphResult.output,
      transferCount: graphResult.transferCount,
      delegationCount: graphResult.delegationCount,
    },
    sameInstanceDelegation: alternateResult.output,
    replayFrames: frames.length,
    approval: { deniedHostCalls: 0, allowedHostCalls: publishCalls.length },
  }),
);
