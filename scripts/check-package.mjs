import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { installIsolated } from "./isolated-install.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const packDir = mkdtempSync(join(tmpdir(), "anter-agent-pack-"));
execFileSync("pnpm", ["pack", "--pack-destination", packDir], { cwd: root, stdio: "inherit" });
const tarball = readdirSync(packDir).find((name) => name.endsWith(".tgz"));
if (!tarball) throw new Error("pnpm pack produced no tarball");
const tarballPath = join(packDir, tarball);
const packedBytes = statSync(tarballPath).size;

const listed = execFileSync("tar", ["-tzf", tarballPath], { encoding: "utf8" });
for (const required of [
  "package/package.json",
  "package/dist/index.js",
  "package/dist/index.d.ts",
  "package/dist/loop.js",
  "package/dist/loop.d.ts",
  "package/README.md",
  "package/LICENSE",
]) {
  if (!listed.includes(required)) throw new Error(`packed tarball is missing ${required}`);
}
for (const forbidden of ["node_modules/", "test/", "examples/", ".github/"]) {
  if (listed.includes(forbidden)) throw new Error(`packed tarball includes ${forbidden}`);
}

const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const dependencyNames = Object.keys(manifest.dependencies ?? {});
const forbiddenDeps = [
  "@anter-ai/agent-runtime",
  "@ai-sdk/anthropic",
  "@ai-sdk/google",
  "@ai-sdk/openai",
  "@ai-sdk/openai-compatible",
  "croner",
  "@opentelemetry/api",
];
for (const name of dependencyNames) {
  if (forbiddenDeps.includes(name) || name.startsWith("@anter/")) {
    throw new Error(`standalone package must not depend on ${name}`);
  }
}
if (manifest.peerDependencies?.ai !== "^7.0.0") {
  throw new Error("ai must stay a peer dependency");
}

const workspace = mkdtempSync(join(tmpdir(), "anter-agent-consumer-"));
if (workspace.startsWith(root) || workspace.includes(`${root}..`)) {
  throw new Error(`consumer directory must be outside the SDK repo: ${workspace}`);
}
const productionRoot = mkdtempSync(join(tmpdir(), "anter-agent-prod-"));
const production = installIsolated(productionRoot, {
  name: "anter-agent-production",
  dependencies: {
    "@anter-ai/agent": `file:${tarballPath}`,
    ai: "7.0.184",
  },
});
writeFileSync(
  join(production, "bench.mjs"),
  `import { createAgent } from "@anter-ai/agent";
const model = {
  specificationVersion: "v2",
  provider: "bench",
  modelId: "bench-model",
  supportedUrls: {},
  async doGenerate() {
    return {
      content: [{ type: "text", text: "ok" }],
      finishReason: "stop",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      warnings: [],
    };
  },
};
const agent = createAgent({ id: "reviewer", model, instructions: "Be brief." });
const samples = [];
for (let i = 0; i < 21; i++) {
  const started = performance.now();
  const result = await agent.run({ prompt: "Review it" });
  if (result.text !== "ok") throw new Error("bench run failed");
  samples.push(performance.now() - started);
}
samples.shift();
samples.sort((a, b) => a - b);
console.log(samples[Math.floor(samples.length / 2)]);
`,
);
const runLatencyMs = Number(
  execFileSync(process.execPath, ["bench.mjs"], { cwd: production, encoding: "utf8" }).trim(),
);
const productionInstallBytes = directoryBytes(join(productionRoot, "node_modules"));
const productionPackageCount = countPackages(join(productionRoot, "node_modules"));
const consumer = installIsolated(workspace, {
  name: "anter-agent-consumer",
  dependencies: {
    "@anter-ai/agent": `file:${tarballPath}`,
    ai: "7.0.184",
    typescript: "5.8.3",
  },
});
writeFileSync(
  join(consumer, "consumer.ts"),
  `import { createAgent, defineSkill, defineTool } from "@anter-ai/agent";
import { runAgentLoop } from "@anter-ai/agent/loop";

const readFile = defineTool({
  description: "Read a file",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
    additionalProperties: false,
  },
  execute: async ({ path }) => path,
});
const skill = defineSkill({
  id: "code-review",
  description: "Checklist",
  instructions: "Check edges.",
  requiresTools: ["readFile"],
});
const model = {
  specificationVersion: "v2" as const,
  provider: "consumer",
  modelId: "consumer-model",
  supportedUrls: {},
  async doGenerate() {
    return {
      content: [{ type: "text" as const, text: "from the packed sdk" }],
      finishReason: "stop" as const,
      usage: { inputTokens: 2, outputTokens: 2, totalTokens: 4 },
      warnings: [],
    };
  },
  async doStream() {
    return {
      stream: new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
    };
  },
};
const agent = createAgent({
  id: "reviewer",
  model,
  instructions: "Be brief.",
  tools: { readFile },
  skills: [skill],
});
const result = await agent.run({ prompt: "Review it" });
if (result.text !== "from the packed sdk" || result.finishReason !== "stop") {
  throw new Error("packed consumer run failed: " + JSON.stringify(result));
}
if (typeof runAgentLoop !== "function") throw new Error("loop export missing");
console.log("packed consumer ok");
`,
);
writeFileSync(
  join(consumer, "tsconfig.json"),
  JSON.stringify({
    compilerOptions: {
      module: "NodeNext",
      moduleResolution: "NodeNext",
      target: "ES2022",
      strict: true,
      noEmit: true,
      skipLibCheck: true,
    },
    include: ["consumer.ts"],
  }),
);
execFileSync("pnpm", ["exec", "tsc", "-p", "tsconfig.json"], { cwd: consumer, stdio: "inherit" });
execFileSync(process.execPath, ["--experimental-strip-types", "consumer.ts"], {
  cwd: consumer,
  stdio: "inherit",
});

const typecheckInstallBytes = directoryBytes(join(workspace, "node_modules"));
const typecheckPackageCount = countPackages(join(workspace, "node_modules"));
console.log(
  JSON.stringify({
    node: process.version,
    tarball: tarballPath,
    packedBytes,
    productionInstallBytes,
    productionPackageCount,
    runLatencyMs,
    typecheckInstallBytes,
    typecheckPackageCount,
    consumer,
  }),
);

function directoryBytes(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += directoryBytes(path);
    else if (entry.isFile()) total += statSync(path).size;
  }
  return total;
}

function countPackages(dir) {
  const store = join(dir, ".pnpm");
  return readdirSync(store).filter((name) => {
    if (name.startsWith(".")) return false;
    return statSync(join(store, name)).isDirectory();
  }).length;
}

rmSync(packDir, { recursive: true, force: true });
