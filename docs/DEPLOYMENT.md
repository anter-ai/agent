# GitHub distribution

Consumers install the prebuilt package from Git and can pin its commit. The `dist` branch contains the built JavaScript, declarations, manifest, and consumer documentation. Its commit history preserves previously published pins.

## Stage a candidate

From a verified source checkout with access to `origin`, run:

```bash
git fetch origin
pnpm check
pnpm prepare:git-dist
pnpm deploy:git-dist
```

The deploy helper writes the new snapshot to `refs/dist-candidate`. Inspect the tree, test it in a clean consumer, and confirm that it descends from the published `origin/dist`. An authorized maintainer can then run `git push origin refs/dist-candidate:refs/heads/dist`. A normal Git push protects existing distribution history if another release landed while you were testing.

Use the exact published SHA when updating a downstream lockfile. Verify installation from GitHub without a local repository rewrite.

## First public release

Before changing repository visibility, review every published ref, commit author
metadata, historical documentation, and Actions logs for material intended for
private use. Confirm that the maintainers monitor the contacts in
[SECURITY.md](../SECURITY.md) and [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md).

After the visibility change, require the CI check and pull requests on `main`,
protect `dist` from force pushes and deletion, and enable GitHub private
vulnerability reporting. Verify that an unauthenticated clone and a clean install
of the published Git commit work.
