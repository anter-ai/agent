# `@anter/agent`

One agent. You supply a preconfigured [AI SDK](https://ai-sdk.dev) model, tools, and skills. The package runs that agent in your process. It does not install a provider, and it does not talk to the Anter platform.

`@anter/agent-runtime` is the graph: handoffs, delegation, approvals, checkpoints, and durable streams. This package is the agent those nodes can reuse.

## Install

Node 24 or newer. `ai` is a peer dependency. Install the provider you actually call.

```bash
pnpm add @anter/agent ai @ai-sdk/xai
```

This repository is not published to npm yet. Until it is, install from a packed tarball or a git snapshot of this directory.

## Define and run

```ts
import { xai } from "@ai-sdk/xai";
import { createAgent, defineSkill, defineTool } from "@anter/agent";

const readFile = defineTool({
  description: "Read a file in this project",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
    additionalProperties: false,
  },
  execute: async ({ path }, { signal }) => readProjectFile(path, signal),
});

const codeReview = defineSkill({
  id: "code-review",
  description: "Checklist for reviewing JavaScript",
  instructions: "Check edge cases, numeric sorting, and input mutation.",
  requiresTools: ["readFile"],
});

const reviewer = createAgent({
  id: "reviewer",
  model: xai.responses("grok-4.7"),
  instructions: "Review code and explain correctness issues.",
  tools: { readFile },
  skills: [codeReview],
  maxSteps: 6,
});

const { text, finishReason, usage } = await reviewer.run({ prompt: "Review src/median.ts" });
```

`run` accepts `prompt`, prior `{ role, content }` messages, and an `AbortSignal`. It keeps no conversation between calls. `finishReason` is `stop`, `length`, `tool-calls`, `step-limit`, `content-filter`, `error`, or `other`. `step-limit` means the step budget cut the turn off. `usage` is omitted when the provider reports none.

`stream` yields `text-delta`, `tool-call`, `tool-result`, `error`, and a final `finish` event. `result` resolves before that finish event is yielded, so a consumer that stops on finish still receives the completed run. Stopping before finish, or cancelling the signal, rejects `result` with an `AbortError`. Tool-call inputs in those events are redacted (`apiKey`, `token`, `password`, and the same family of names).

Pass the model object your provider package returns. A model id string is rejected. The object stays in memory and is not written into the definition.

## Tools and skills

Tool arguments are checked against a JSON Schema subset before your function runs. The supported keywords are `type`, `properties`, `required`, `additionalProperties`, `items`, `enum`, `const`, `description`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `minLength`, `maxLength`, `pattern`, `minItems`, and `maxItems`. `defineTool` rejects any other keyword. Numeric, length, pattern, and item constraints are enforced, so a value that fails `minimum` never reaches your function. Malformed input, a thrown tool, and a denied tool become a tool error for that call. Three consecutive tool failures stop the turn.

A tool with `permission: "ask"` or `{ mode: "ask" }` fails closed here. Standalone execution has no approval mechanism. `{ mode: "deny" }` never calls your function. Omitted permission means binding the tool authorizes it, subject to whatever your function enforces.

`load_skill`, `transfer_to_*`, and `delegate_to_*` are reserved tool names. Skills attach to one agent. The model sees descriptions only. `load_skill` returns instructions for an id on that agent and rejects every other id. Instructions are capped at 32,000 characters. Skill text does not add tools or change permissions. A skill that lists `requiresTools` must name tools on the same agent. Duplicate skill ids are rejected.

## Runtime graphs

`agent.bindings` carries the id, instructions, model name, model object, step budget, tools, and skills. A binding's `execute` validates arguments and calls your function. It does not apply the standalone approval gate. `@anter/agent-runtime`'s `defineGraph` turns those bindings into the directory, tool resolver, provider resolver, and model client that `createAgentRuntime` already runs.

```ts
import { createAgentRuntime, defineGraph } from "@anter/agent-runtime";

const graph = defineGraph({
  name: "Review",
  entry: reviewer.bindings.id,
  nodes: [reviewer.bindings],
});
const runtime = createAgentRuntime({
  agentDirectory: graph.directory,
  providerResolver: graph.providerResolver,
  llmClient: graph.llmClient,
  toolResolver: graph.toolResolver,
});
```

A handoff transfers control. A delegation returns its result to the caller, which continues with its own tools and skills. Two nodes may both expose `readFile` with different functions. The runtime permission check and approval gateway stay in front of each binding. `graph.llmClient` runs the preconfigured model through the bundled adapter, which calls `@anter/agent/loop`. That is the same loop this package exports.

`@anter/agent-runtime` may import this package only from `src/model/agent-loop.ts`. Every other `@anter/*` import stays forbidden. The runtime dependency is a local `file:` link until this package has a commit to pin. This directory is its own repository. When it is pushed to `https://github.com/anter-ai/agent`, these files are the repository root.

## Examples

The in-repo examples import the TypeScript source and use a deterministic mock model:

```bash
pnpm example:standalone
pnpm example:tools
```

## Development

```bash
pnpm install
pnpm check
```

`pnpm check` formats, lints, typechecks, runs coverage at 100% statements, branches, functions, and lines, builds, packs, and runs the pack from a consumer directory outside this repository.

The graph proof packs this package and runs it against a built `@anter/agent-runtime`:

```bash
node ./scripts/prove-runtime-boundary.mjs /path/to/agent-runtime/dist
```
