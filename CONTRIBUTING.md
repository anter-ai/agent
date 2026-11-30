# Contributing to Anter Agent

Use the [issue tracker](https://github.com/anter-ai/agent/issues) for bugs and feature proposals. Discuss changes to the public API, tool authorization, or the shared execution loop before opening a large pull request. Send security reports privately using [SECURITY.md](SECURITY.md).

## Set up

Install Node.js 24 or newer and pnpm 9.15.4, then run:

```bash
git clone https://github.com/anter-ai/agent.git
cd agent
pnpm install --frozen-lockfile
pnpm check
```

The examples and tests use deterministic models. They require no provider credentials.

## Open a pull request

1. Fork the repository and create a focused branch from `main`.
2. Add a regression test for a bug fix or tests for new behavior. Keep the existing coverage thresholds at 100% for statements, branches, functions, and lines.
3. Run `pnpm check`. For changes to the shared loop, run the [runtime integration proof](docs/DEVELOPMENT.md#runtime-integration) with the corresponding runtime artifact.
4. Use a descriptive commit message such as `fix: preserve an abort signal's reason`. In your pull request, describe the user-visible change, link the issue if there is one, and list the verification you ran.

Keep provider setup and tool implementations in the calling application. Preserve the root API and `@anter-ai/agent/loop` contracts unless the change explicitly addresses compatibility. Follow the [Code of Conduct](CODE_OF_CONDUCT.md) in project spaces.
