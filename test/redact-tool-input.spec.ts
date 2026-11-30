import { describe, expect, it } from "@jest/globals";
import { redactToolInput } from "../src/execution/redact-tool-input.js";

describe("redactToolInput", () => {
  it("redacts sensitive keys recursively", () => {
    expect(
      redactToolInput({
        token: "secret",
        nested: { apiKey: "k", normal: "ok" },
      }),
    ).toEqual({
      token: "[REDACTED]",
      nested: { apiKey: "[REDACTED]", normal: "ok" },
    });
  });

  it("handles arrays and primitive values", () => {
    expect(redactToolInput([{ password: "p" }, { query: "safe" }, "x", 1, null])).toEqual([
      { password: "[REDACTED]" },
      { query: "safe" },
      "x",
      1,
      null,
    ]);
    expect(redactToolInput("value")).toBe("value");
  });

  it("preserves a `__proto__` key as an own property instead of silently dropping it", () => {
    // The redacted object is what a human approves; the raw object is what executes. A key
    // that vanishes in translation means approving something other than what runs.
    const args = JSON.parse(String.raw`{"path":"/etc","__proto__":{"isAdmin":true}}`);
    const out = redactToolInput(args) as Record<string, unknown>;

    expect(Object.prototype.hasOwnProperty.call(out, "__proto__")).toBe(true);
    expect(Object.keys(out).sort()).toEqual(["__proto__", "path"]);
    // …and the marker did not become a prototype mutation on the way through.
    expect((Object.getPrototypeOf(out) as Record<string, unknown>)["isAdmin"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["isAdmin"]).toBeUndefined();
  });

  it("redacts secret-shaped names the old bare-`key` pattern missed", () => {
    expect(
      redactToolInput({
        credential: "c",
        passwd: "p",
        cookie: "sess=1",
        refresh_token: "r",
        client_secret: "s",
        private_key: "k",
      }),
    ).toEqual({
      credential: "[REDACTED]",
      passwd: "[REDACTED]",
      cookie: "[REDACTED]",
      refresh_token: "[REDACTED]",
      client_secret: "[REDACTED]",
      private_key: "[REDACTED]",
    });
  });

  it("no longer over-redacts ordinary fields that merely contain the substring `key`", () => {
    expect(redactToolInput({ monkey: "curious", keyword: "sales", keys_pressed: 3 })).toEqual({
      monkey: "curious",
      keyword: "sales",
      keys_pressed: 3,
    });
  });

  it("marks cycles rather than recursing forever", () => {
    const cyclic: Record<string, unknown> = { name: "root" };
    cyclic["self"] = cyclic;

    expect(redactToolInput(cyclic)).toEqual({ name: "root", self: "[CIRCULAR]" });
  });

  it("truncates pathological nesting instead of blowing the stack", () => {
    let deep: Record<string, unknown> = { end: true };
    for (let i = 0; i < 200; i++) deep = { next: deep };

    expect(() => redactToolInput(deep)).not.toThrow();
    expect(JSON.stringify(redactToolInput(deep))).toContain("max depth exceeded");
  });
});
