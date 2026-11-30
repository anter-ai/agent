import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { installIsolated } from "./isolated-install.mjs";

const runtimeArg = process.argv[2];
if (!runtimeArg) throw new Error("Usage: pnpm prove:runtime <runtime-tarball>");

const tarball = resolve(runtimeArg);
const runtimeManifest = JSON.parse(
  execFileSync("tar", ["-xOf", tarball, "package/package.json"], { encoding: "utf8" }),
);
const sdk = runtimeManifest.dependencies["@anter-ai/agent"];
if (!/^git\+.+#[a-f0-9]{40}$/.test(sdk)) {
  throw new Error("Expected the runtime tarball to pin an immutable SDK Git commit");
}
const workspace = mkdtempSync(join(tmpdir(), "anter-agent-proof-"));
const consumer = installIsolated(workspace, {
  name: "anter-agent-proof",
  dependencies: {
    "@anter-ai/agent": sdk,
    "@anter-ai/agent-runtime": `file:${tarball}`,
    ai: "7.0.184",
  },
});
cpSync(
  fileURLToPath(new URL("./runtime-boundary-proof.mjs", import.meta.url)),
  join(consumer, "runtime-boundary-proof.mjs"),
);
execFileSync(process.execPath, ["--unhandled-rejections=strict", "runtime-boundary-proof.mjs"], {
  cwd: consumer,
  stdio: "inherit",
});
console.log(`proof consumer left at ${consumer}`);
