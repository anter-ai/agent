#!/usr/bin/env node
// Builds the next Git distribution commit from .git-dist on top of published history.
// Stores it at refs/dist-candidate for review and leaves dist untouched.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const distDir = join(packageRoot, ".git-dist");
const branch = "dist";

if (!existsSync(distDir)) {
  console.error(`Missing ${distDir}. Run "pnpm prepare:git-dist" first.`);
  process.exit(1);
}

const runGit = (args, cwd = packageRoot) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

// Source `main` may be unborn (no commits yet). Prefer HEAD; fall back to a
// content stamp so the orphan dist commit message stays useful locally.
let sourceLabel = "unborn";
try {
  sourceLabel = execFileSync("git", ["rev-parse", "-q", "--verify", "--short", "HEAD"], {
    cwd: packageRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
} catch {
  try {
    sourceLabel = runGit(["hash-object", join(packageRoot, "package.json")]).slice(0, 8);
  } catch {
    // Keep the literal fallback above.
  }
}
let userName = "";
let userEmail = "";
try {
  userName = runGit(["config", "user.name"]);
} catch {
  // The temp repo can commit without a local identity override.
}
try {
  userEmail = runGit(["config", "user.email"]);
} catch {
  // Same as above.
}

function resolveCommit(ref) {
  try {
    return execFileSync("git", ["rev-parse", "--quiet", "--verify", ref], {
      cwd: packageRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

const previousDist = resolveCommit("refs/heads/dist");
const base = resolveCommit("refs/remotes/origin/dist") ?? previousDist;

const distTmp = mkdtempSync(join(tmpdir(), "anter-agent-dist-"));
try {
  cpSync(distDir, distTmp, { recursive: true });
  runGit(["init", "-b", branch, "-q"], distTmp);
  if (base) {
    runGit(["fetch", "--no-tags", packageRoot, base], distTmp);
    // Set the parent without populating the index. The staged files are the complete tree.
    runGit(["update-ref", `refs/heads/${branch}`, base], distTmp);
  }
  if (userName) runGit(["config", "user.name", userName], distTmp);
  if (userEmail) runGit(["config", "user.email", userEmail], distTmp);
  runGit(["add", "-A"], distTmp);
  runGit(
    ["commit", "--allow-empty", "-m", `dist: @anter-ai/agent @ ${sourceLabel}`, "-q"],
    distTmp,
  );
  // Stage the candidate on a side ref first so `dist` stays at the prior tip
  // until verification promotes it.
  const candidateRef = "refs/dist-candidate";
  runGit(["fetch", distTmp, `+${branch}:${candidateRef}`]);
  const candidateSha = runGit(["rev-parse", candidateRef]);
  console.log(candidateSha);
  if (previousDist) {
    console.error(`Preserved ${branch} at ${previousDist}; candidate at ${candidateRef}`);
  }
} finally {
  rmSync(distTmp, { recursive: true, force: true });
}
