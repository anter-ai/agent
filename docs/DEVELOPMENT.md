# Development

**Runtime availability.** `@anter-ai/agent-runtime` is not publicly published or open source yet. We plan to publish and open source it.

See [CONTRIBUTING.md](../CONTRIBUTING.md) for setup and the review process. The examples use deterministic models and require no provider credentials. Run `pnpm example:standalone`, `pnpm example:tools`, `pnpm example:streaming`, or `pnpm example:conversation` to explore the SDK.

Run `pnpm example:manual-transfer` or `pnpm example:manual-delegation` for application-owned coordination. Run `pnpm example:hitl` and enter `yes` or `no` to exercise the terminal approval callback. The model responses in these examples are scripted.

The approval callback uses `permission: "allow"` and checks the human decision itself. Standalone `permission: "ask"` blocks the callback. The SDK forwards an abort signal to tool callbacks; applications must connect it to their approval and action code. The example does not persist pending approvals.

`pnpm check` runs formatting, lint, type checking, 100% source coverage, and a build followed by a packed-consumer check. To run one test during development, use `pnpm test --runInBand test/public-api.spec.ts`.

## Runtime integration

The runtime proof takes a packed `@anter-ai/agent-runtime` package that pins a reachable SDK distribution commit:

```bash
pnpm prove:runtime /path/to/anter-agent-runtime-0.1.0.tgz
```

It installs both packages in an external consumer and exercises the shared loop, same-instance handoff and delegation, stream replay, and pre-abort process safety.
