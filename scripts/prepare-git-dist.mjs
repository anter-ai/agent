#!/usr/bin/env node
// Stages a consumer-ready snapshot of @anter-ai/agent for the `dist` git branch.
// The snapshot is the built package only: dist/, LICENSE, README, and a manifest
// with devDependencies removed. Consumers pin the resulting commit.

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = process.argv[2] ?? join(packageRoot, ".git-dist");

if (
  !existsSync(join(packageRoot, "dist", "index.js")) ||
  !existsSync(join(packageRoot, "dist", "loop.js"))
) {
  console.error('dist/ is missing or incomplete. Run "pnpm build" first.');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
for (const [dep, spec] of Object.entries({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
  if (typeof spec === "string" && /^(file|link):/.test(spec)) {
    console.error(`Refusing to publish ${dep} as "${spec}".`);
    process.exit(1);
  }
}

const distPackage = {
  name: pkg.name,
  version: pkg.version,
  description: pkg.description,
  keywords: pkg.keywords,
  homepage: pkg.homepage,
  bugs: pkg.bugs,
  license: pkg.license,
  author: pkg.author,
  repository: pkg.repository,
  engines: pkg.engines,
  type: pkg.type,
  main: pkg.main,
  types: pkg.types,
  exports: pkg.exports,
  files: pkg.files,
  peerDependencies: pkg.peerDependencies,
};

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
cpSync(join(packageRoot, "dist"), join(outDir, "dist"), { recursive: true });
cpSync(join(packageRoot, "LICENSE"), join(outDir, "LICENSE"));
cpSync(join(packageRoot, "README.md"), join(outDir, "README.md"));
writeFileSync(join(outDir, "package.json"), JSON.stringify(distPackage, null, 2) + "\n");
console.log(`Staged git-dist snapshot at ${outDir}`);
