import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@jest/globals";

const root = join(import.meta.dirname, "..");

describe("already aborted provider stream", () => {
  it("settles both public errors in a subprocess using the real AI SDK", () => {
    const dir = mkdtempSync(join(tmpdir(), "anter-aborted-stream-"));
    const probe = join(dir, "probe.mjs");
    const requireFromSdk = createRequire(join(root, "package.json"));
    const aiEntry = requireFromSdk.resolve("ai");
    writeFileSync(
      probe,
      `import { createAgent } from ${JSON.stringify(join(root, "src/index.ts"))};
import { streamAgentLoop } from ${JSON.stringify(join(root, "src/loop.ts"))};
import { streamText } from ${JSON.stringify(aiEntry)};

process.on("unhandledRejection", (reason) => {
  console.error("UNHANDLED", reason);
  process.exit(1);
});

if (typeof streamText !== "function") {
  throw new Error("expected the installed ai package");
}

let providerCalls = 0;
const model = {
  specificationVersion: "v2",
  provider: "probe",
  modelId: "gpt-4o",
  supportedUrls: {},
  async doGenerate() {
    providerCalls += 1;
    return {
      content: [{ type: "text", text: "no" }],
      finishReason: "stop",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      warnings: [],
    };
  },
  async doStream() {
    providerCalls += 1;
    return {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "text-delta", id: "t", delta: "hi" });
          controller.close();
        },
      }),
    };
  },
};

const reason = new DOMException("stopped", "AbortError");
const stream = createAgent({
  id: "reviewer",
  instructions: "Be brief.",
  model,
}).stream({ prompt: "go", signal: AbortSignal.abort(reason) });

let iteratorError;
try {
  for await (const _event of stream) {
    /* drain */
  }
} catch (error) {
  iteratorError = error;
}
let resultError;
try {
  await stream.result;
} catch (error) {
  resultError = error;
}
if (iteratorError !== reason || resultError !== reason) {
  throw new Error("createAgent stream did not surface the abort on both public paths");
}

const handle = streamAgentLoop({
  model,
  modelName: "gpt-4o",
  systemPrompt: "Be brief.",
  messages: [{ role: "user", content: "go" }],
  maxSteps: 1,
  abortSignal: AbortSignal.abort(reason),
});
let loopError;
try {
  for await (const _part of handle.fullStream) {
    /* drain */
  }
} catch (error) {
  loopError = error;
}
let textError;
try {
  await handle.text;
} catch (error) {
  textError = error;
}
let finishError;
try {
  await handle.finishReason;
} catch (error) {
  finishError = error;
}
if (loopError !== reason || textError !== reason || finishError !== reason) {
  throw new Error("streamAgentLoop did not surface the abort without starting the provider");
}

if (providerCalls !== 0) {
  throw new Error(\`expected zero provider dispatch, got \${providerCalls}\`);
}

await new Promise((resolve) => setTimeout(resolve, 50));
console.log("aborted stream settled");
`,
    );
    const output = execFileSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--unhandled-rejections=strict",
        "--import",
        join(root, "scripts/register-ts.mjs"),
        probe,
      ],
      { cwd: root, encoding: "utf8" },
    );
    expect(output).toContain("aborted stream settled");
  }, 20000);
});
