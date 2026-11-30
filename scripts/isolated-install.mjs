import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Installs dependencies into a temporary workspace member.
 * `pnpm add` at a workspace root fails with ERR_PNPM_ADDING_TO_ROOT. The member's
 * package.json lists the dependencies, and `pnpm install` runs at the workspace root.
 */
export function installIsolated(rootDir, { name, dependencies }) {
  writeFileSync(
    join(rootDir, "pnpm-workspace.yaml"),
    [
      "packages:",
      "  - pkg",
      "allowBuilds:",
      '  "@parcel/watcher": false',
      // Runtime (and its proof consumer) pin @anter-ai/agent via an immutable git
      // URL. pnpm ≥10 defaults blockExoticSubdeps=true, which rejects that pin
      // when it appears as a transitive dependency of the packed runtime.
      "blockExoticSubdeps: false",
      "minimumReleaseAge: 0",
      "",
    ].join("\n"),
  );
  const pkgDir = join(rootDir, "pkg");
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(
    join(pkgDir, "package.json"),
    JSON.stringify({ name, private: true, type: "module", dependencies }, null, 2),
  );
  writeFileSync(join(pkgDir, ".npmrc"), "ignore-scripts=true\n");
  execFileSync("pnpm", ["install"], { cwd: rootDir, stdio: "inherit" });
  return pkgDir;
}
