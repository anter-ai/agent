import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@jest/globals";

it("stages the next SDK snapshot on top of the published dist history", () => {
  const repo = mkdtempSync(join(tmpdir(), "anter-dist-history-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.com");
    git("commit", "-q", "--allow-empty", "-m", "Source");
    git("branch", "dist");
    git("commit", "-q", "--allow-empty", "-m", "Published snapshot");
    const published = git("rev-parse", "HEAD");
    git("update-ref", "refs/remotes/origin/dist", published);
    const oldLocal = git("rev-parse", "dist");

    mkdirSync(join(repo, ".git-dist"));
    mkdirSync(join(repo, "scripts"));
    writeFileSync(join(repo, ".git-dist", "README.md"), "Updated documentation");
    const deploy = join(repo, "scripts/deploy-git-dist.mjs");
    copyFileSync(join(import.meta.dirname, "../scripts/deploy-git-dist.mjs"), deploy);
    const candidate = execFileSync(process.execPath, [deploy], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

    expect(git("rev-parse", `${candidate}^`)).toBe(published);
    expect(git("show", `${candidate}:README.md`)).toBe("Updated documentation");
    expect(git("rev-parse", "dist")).toBe(oldLocal);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
