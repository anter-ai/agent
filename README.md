# `@anter-ai/agent`

**Runtime availability.** `@anter-ai/agent-runtime` is not publicly published or open source yet. We plan to publish and open source it.

One agent. You supply a preconfigured [AI SDK](https://ai-sdk.dev) model, tools, and skills. The package runs that agent in your process. It does not install a provider, and it does not talk to the Anter platform.

`@anter-ai/agent-runtime` is the graph: handoffs, delegation, approvals, checkpoints, and durable streams. This package is the agent those nodes can reuse. See the [architecture guide](https://github.com/anter-ai/agent/blob/main/docs/ARCHITECTURE.md) for the design and how it compares with other SDKs.

[![CI](https://github.com/anter-ai/agent/actions/workflows/ci.yml/badge.svg)](https://github.com/anter-ai/agent/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## Installation

Use Node.js 24 or newer. Install the package with AI SDK, its peer dependency, after the first npm release.

```bash
pnpm add @anter-ai/agent ai
```

Install one AI SDK provider package if you plan to call a hosted model. The [offline examples](#examples) use a deterministic model.

## Quick start with Gemini

This example uses a Gemini API key and `gemini-3.8-flash`. It sends a request to Google's API and may use your project's quota or incur charges. The SDK uses Node.js 24 or newer.

After the first npm release, install the SDK, its AI SDK peer, and the Google provider in your project:

```bash
pnpm add @anter-ai/agent ai @ai-sdk/google
```

Create `.env.local` in your project directory and add your key:

```dotenv
GEMINI_API_KEY=your_gemini_api_key
```

Keep `.env.local` out of version control. Save this as `quickstart.mjs`:

```js
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createAgent } from "@anter-ai/agent";

const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
const agent = createAgent({
  id: "assistant",
  model: google("gemini-3.8-flash"),
  instructions: "Answer clearly and concisely.",
});

const result = await agent.run({ prompt: "Explain what a mutex does in one sentence." });
console.log(result.text);
```

Run it from the same directory:

```bash
node --env-file=.env.local quickstart.mjs
```

The application passes `GEMINI_API_KEY` to the Google provider explicitly. For a deterministic example without an API key, see [Examples](#examples).

## Usage

The following example uses a model supplied by the application. See the runnable [standalone example](https://github.com/anter-ai/agent/blob/main/examples/standalone.ts) for a complete model fixture.

```ts
import { createAgent, defineSkill, defineTool } from "@anter-ai/agent";

const snippets = { "src/median.ts": "export const median = (a, b) => (a + b) / 2;" };

const readFile = defineTool({
  description: "Read one of the supplied code snippets",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string", enum: ["src/median.ts"] } },
    required: ["path"],
    additionalProperties: false,
  },
  execute: async ({ path }) => snippets[path as keyof typeof snippets],
});

const codeReview = defineSkill({
  id: "code-review",
  description: "Checklist for reviewing JavaScript",
  instructions: "Check edge cases, numeric sorting, and input mutation.",
  requiresTools: ["readFile"],
});

const reviewer = createAgent({
  id: "reviewer",
  model, // A configured AI SDK LanguageModel supplied by your application.
  instructions: "Review code and explain correctness issues.",
  tools: { readFile },
  skills: [codeReview],
  maxSteps: 6,
});

const { text, finishReason, usage } = await reviewer.run({ prompt: "Review src/median.ts" });
```

`run` accepts `prompt`, prior `{ role, content }` messages, and an `AbortSignal`. It keeps no conversation between calls. `finishReason` is `stop`, `length`, `tool-calls`, `step-limit`, `content-filter`, `error`, or `other`. `step-limit` means the step budget cut the turn off. `usage` is omitted when the provider reports none.

`stream` yields `text-delta`, `tool-call`, `tool-result`, `error`, and a final `finish` event. `result` resolves before that finish event is yielded, so a consumer that stops on finish still receives the completed run. Stopping before finish rejects `result` with an `AbortError`. An already-aborted signal rejects with the caller’s abort reason. Tool-call inputs in those events are redacted (`apiKey`, `token`, `password`, and the same family of names).

Pass the model object your provider package returns. A model id string is rejected. The object stays in memory and is not written into the definition.

## Tools and skills

Tool arguments are checked against a JSON Schema subset before your function runs. The supported keywords are `type`, `properties`, `required`, `additionalProperties`, `items`, `enum`, `const`, `description`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `minLength`, `maxLength`, `pattern`, `minItems`, and `maxItems`. `defineTool` rejects any other keyword. Numeric, length, pattern, and item constraints are enforced, so a value that fails `minimum` never reaches your function. Malformed input, a thrown tool, and a denied tool become a tool error for that call. Three consecutive tool failures stop the turn.

### Approvals in a standalone application

A tool with `permission: "ask"` or `{ mode: "ask" }` is blocked before its callback runs. The SDK returns an error as a tool result to the model explaining that standalone execution has no approval mechanism. The model can answer or request another tool call. After three consecutive failed tool calls, the run halts with `ToolFailureHaltError`. A successful tool call resets that count.

To ask a person for approval within a standalone run, put the approval request inside a tool callback and use `permission: "allow"`, or omit the permission. The callback must wait for the decision and perform the action only after approval. It can return a denial result for the model to use. The application owns the prompt, the decision, cancellation, and any persistence. An in-memory wait ends when the process stops.

Run `pnpm example:hitl` to try a terminal prompt with a simulated send. Enter `yes` to approve or `no` to deny. The example forwards the abort signal to the prompt and checks it before the action. Its model is scripted, so its final response is predetermined.

A tool with `permission: "deny"` or `{ mode: "deny" }` is also blocked before its callback runs.

`load_skill`, `transfer_to_*`, and `delegate_to_*` are reserved tool names. Skills attach to one agent. The model sees descriptions only. `load_skill` returns instructions for an id on that agent and rejects every other id. Instructions are capped at 32,000 characters. Skill text does not add tools or change permissions. A skill that lists `requiresTools` must name tools on the same agent. Duplicate skill ids are rejected.

## Runtime graphs

`agent.bindings` carries the id, instructions, model name, model object, step budget, tools, and skills. A binding's `execute` validates arguments and calls your function. It does not apply the standalone approval gate. `@anter-ai/agent-runtime`'s `defineGraph` turns those bindings into the directory, tool resolver, provider resolver, and model client that `createAgentRuntime` already runs.

```ts
import { createAgentRuntime, defineGraph } from "@anter-ai/agent-runtime";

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

A handoff transfers control. A delegation returns its result to the caller, which continues with its own tools and skills. Two nodes may both expose `readFile` with different functions. The runtime permission check and approval gateway stay in front of each binding. `graph.llmClient` runs the preconfigured model through the bundled adapter, which calls `@anter-ai/agent/loop`. That is the same loop this package exports.

## Examples

The in-repo examples import the TypeScript source and use a deterministic mock model:

```bash
pnpm example:standalone
pnpm example:tools
pnpm example:streaming
pnpm example:conversation
pnpm example:manual-transfer
pnpm example:manual-delegation
pnpm example:hitl
```

The manual transfer example has the application run triage and pass its summary to a reviewer. The manual delegation example gives the reviewer a tool that calls a researcher and returns its answer. Both use scripted models to keep the examples offline, so their responses are predetermined.

The [HITL example](https://github.com/anter-ai/agent/blob/main/examples/hitl.ts) demonstrates the standalone approval callback described above.

These examples use application-owned coordination. Runtime graph routing, handoff events, approval policy, and durable execution belong to `@anter-ai/agent-runtime`, which is planned for public release and open source.

## FAQ

### Why use Anter Agent with AI SDK?

AI SDK provides the model integration and tool-calling primitives. Anter Agent builds on them to give you a reusable agent with instructions, a configured model, tools, skills, and a step limit in one definition. It adds on-demand skill loading, tool-input validation, permission metadata, and a consistent `run` and `stream` interface. You can use the agent directly in your application.

### Can I use the same agent in a multi-agent workflow?

Yes. Your application can coordinate agents with the standalone SDK today, as shown in the [manual transfer and delegation examples](#examples). Each agent also exposes bindings intended for `@anter-ai/agent-runtime`, which uses the shared execution loop and adds graph routing, approvals, and durability. The runtime is planned for public release and open source.

### Can an agent ask a person for approval?

Yes. A standalone application can request approval inside an allowed tool callback, as shown in the [HITL example](https://github.com/anter-ai/agent/blob/main/examples/hitl.ts). The application handles the prompt, decision, cancellation, and persistence. A tool configured with `permission: "ask"` is blocked by the standalone SDK because it has no built-in approval gateway. See [approvals in a standalone application](#approvals-in-a-standalone-application).

## Contributing

Read [CONTRIBUTING.md](https://github.com/anter-ai/agent/blob/main/CONTRIBUTING.md) for setup and tests and [SECURITY.md](https://github.com/anter-ai/agent/blob/main/SECURITY.md) for private vulnerability reporting. See the [changelog](https://github.com/anter-ai/agent/blob/main/docs/CHANGELOG.md) for release notes.

## License

[MIT](LICENSE) © Anter AI.
