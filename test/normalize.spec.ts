import { describe, expect, it } from "@jest/globals";
import {
  normalizeFinishReason,
  normalizeUsage,
  readFinishReason,
  tokenCount,
} from "../src/execution/normalize.js";

describe("token counts and usage", () => {
  it("accepts finite numbers and total objects", () => {
    expect(tokenCount(3)).toBe(3);
    expect(tokenCount({ total: 4 })).toBe(4);
    expect(tokenCount(Number.NaN)).toBeUndefined();
    expect(tokenCount({ total: Number.POSITIVE_INFINITY })).toBeUndefined();
    expect(tokenCount("3")).toBeUndefined();
    expect(tokenCount(null)).toBeUndefined();
  });

  it("omits usage when nothing numeric is present", () => {
    expect(normalizeUsage(undefined)).toBeUndefined();
    expect(normalizeUsage(null)).toBeUndefined();
    expect(normalizeUsage("nope")).toBeUndefined();
    expect(normalizeUsage({})).toBeUndefined();
    expect(normalizeUsage({ inputTokens: 2 })).toEqual({ inputTokens: 2 });
    expect(normalizeUsage({ outputTokens: { total: 5 } })).toEqual({ outputTokens: 5 });
    expect(normalizeUsage({ inputTokens: 1, outputTokens: 2 })).toEqual({
      inputTokens: 1,
      outputTokens: 2,
    });
  });
});

describe("finish reasons", () => {
  it("reads strings and unified objects", () => {
    expect(readFinishReason("stop")).toBe("stop");
    expect(readFinishReason({ unified: "length" })).toBe("length");
    expect(readFinishReason({ unified: 1 })).toBeUndefined();
    expect(readFinishReason({})).toBeUndefined();
    expect(readFinishReason(null)).toBeUndefined();
    expect(readFinishReason(1)).toBeUndefined();
  });

  it("distinguishes a step limit from a completed tool call", () => {
    expect(normalizeFinishReason("tool-calls", 4, 4)).toBe("step-limit");
    expect(normalizeFinishReason("tool-calls", 1, 4)).toBe("tool-calls");
    expect(normalizeFinishReason("length", 1, 4)).toBe("length");
    expect(normalizeFinishReason("content-filter", 1, 4)).toBe("content-filter");
    expect(normalizeFinishReason("error", 1, 4)).toBe("error");
    expect(normalizeFinishReason("stop", 1, 4)).toBe("stop");
    expect(normalizeFinishReason(undefined, 0, 4)).toBe("stop");
    expect(normalizeFinishReason("unknown", 1, 4)).toBe("other");
  });
});
