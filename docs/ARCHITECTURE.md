# Anter Agent architecture

**Runtime availability.** `@anter-ai/agent-runtime` is not publicly published or open source yet. We plan to publish and open source it.

## The problem

An application can start with one specialist, such as an agent that reviews code with a few tools. As the application grows, that specialist may need to receive handoffs or investigate a task on another agent's behalf. If each environment defines the specialist separately, its instructions, model settings, tools, and step limits can drift.

`@anter-ai/agent` makes the specialist a reusable TypeScript object. An application can execute it in its own process or supply its bindings to `@anter-ai/agent-runtime`. The SDK and the runtime use the same model-and-tool loop. Each entry point applies the authorization policy appropriate to its environment. [Agent definition and bindings](../src/agent/agent.types.ts) · [Shared loop](../src/loop.ts)

## How the packages fit together

| Layer                     | Responsibility                                                                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application               | Chooses the provider, configures the model and credentials, supplies tool and skill callbacks, and owns application data and authorization.                                |
| `@anter-ai/agent`         | Defines and runs a single agent. It validates tool arguments, loads skills on demand, limits model steps, handles cancellation, and exposes results and stream events.     |
| `@anter-ai/agent-runtime` | Composes agents into graphs, routes handoffs and delegations, applies runtime permissions and approvals, and integrates with host-provided storage and streaming adapters. |

`@anter-ai/agent` is an ESM library for Node.js with Vercel's AI SDK as a peer dependency. The application passes an already configured AI SDK model object. It can supply a hosted provider, a local provider, or a deterministic fixture through the same API. The standalone agent receives prior messages from the caller on each run and retains no conversation history between calls. [Package manifest](../package.json) · [Turn preparation](../src/agent/prepare-turn.ts)

```mermaid
flowchart LR
    Host["Application supplies model, tools, and skills"] --> Agent["createAgent()"]
    Agent --> Standalone["agent.run() or agent.stream()"]
    Agent --> Bindings["agent.bindings"]
    Bindings --> Graph["Runtime defineGraph()"]
    Graph --> Policy["Graph routing, permissions, and approvals"]
    Standalone --> Loop["Shared model and tool loop"]
    Policy --> Loop
    Loop --> Model["AI SDK model"]
    Loop --> Tools["Host tool callbacks"]
```

## What an agent carries

The `AgentDefinition` describes an agent through data such as its ID, instructions, step limit, and tool and skill names. `AgentBindings` carries the configured model object, executable tool callbacks, and skill loaders in memory. `createAgent` exposes both on the same instance. A graph can reuse those capabilities while choosing its own routes. [Public agent types](../src/agent/agent.types.ts) · [Agent construction](../src/agent/create-agent.ts)

The model initially receives a directory of available skills. It can request the full instructions for a listed skill through `load_skill`. Binding a skill checks that the agent already has any tools the skill requires. Loading its instructions grants no extra tool access. [Skill binding](../src/skills/bind-skills.ts)

## Where policy is enforced

- **Standalone.** Permission and argument checks run before the callback. A tool marked `ask` or `deny` is blocked, and the model receives a tool error. The model can choose its next action. Three consecutive failed tool calls halt the run, and a successful tool call resets the count. An application that supplies its own approval flow can allow the callback to run, then wait for a human decision inside it. The application owns the decision, cancellation, persistence, and resource authorization. [Tool binding](../src/tools/bind-tool.ts) · [HITL example](../examples/hitl.ts)
- **Graph.** The runtime chooses tools and routes for the active node and applies its own permission and approval gate. An executable tool in `agent.bindings` validates input and calls the host. Directly invoking that executable requires the caller to supply the authorization check. [Binding contract](../src/agent/agent.types.ts) · [Security policy](../SECURITY.md)
- **Limits.** The loop counts model steps within a turn. The graph adapter selects the model handle and step cap by node identity, so agents that share a provider model can still have different budgets. A handoff transfers control to another node. A delegation returns its result to the calling node. [Model loop](../src/execution/agent-loop.ts) · [Graph integration proof](../scripts/runtime-boundary-proof.mjs)

## Standalone coordination and approval

The application can run one agent and pass its result to a second, as shown in [manual transfer](../examples/manual-transfer.ts). It can also expose a tool that calls another agent and returns the answer, as shown in [manual delegation](../examples/manual-delegation.ts). The application selects the agents and context in both patterns.

The [HITL example](../examples/hitl.ts) keeps a tool call in flight while a person decides whether to permit a simulated send. It forwards the abort signal to the terminal prompt. A denial returns a normal tool result and performs no action. The example uses a deterministic model and an in-memory wait.

## How it relates to other TypeScript SDKs

A bounded tool loop is common. The distinction here is the package boundary. Anter Agent combines a runnable specialist, an explicit set of in-process bindings, and a loop entry point that a separately installed runtime uses under its own policy.

| Project           | What its architecture offers                                                                                                                                                                                                                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel AI SDK     | `ToolLoopAgent` provides a reusable tool-calling loop with step stopping, generation, and streaming. Anter builds on AI SDK primitives and adds the specialist bindings consumed by its graph runtime. [ToolLoopAgent reference](https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent)                                         |
| OpenAI Agents SDK | Its TypeScript runner provides handoffs, agents as tools, sessions, guardrails, and tracing through the SDK. Anter places graph coordination and durable state in the separate runtime package. [Agents SDK documentation](https://openai.github.io/openai-agents-js/)                                                                  |
| Mastra            | Agents can run directly or inside workflows, with facilities such as configurable memory and shared observability. Anter's standalone integration starts with a configured model object and callbacks supplied by the caller. [Agents](https://mastra.ai/docs/agents/overview) · [Workflows](https://mastra.ai/docs/workflows/overview) |

This boundary is useful when an application already owns provider configuration and tool access, and expects to reuse the same specialist in multiple workflows. The tradeoff is that the application assembles its own integrations. Conversation persistence and durable workflow execution require runtime integration and host adapters.

## How to verify the design

Run the [standalone example](../examples/standalone.ts) to see an agent run without provider credentials. The [packed runtime proof](../scripts/runtime-boundary-proof.mjs) runs the same agent directly, as a handoff target, and as a delegate, and checks approval behavior and stream replay. The [development guide](DEVELOPMENT.md) explains how to run these checks.
