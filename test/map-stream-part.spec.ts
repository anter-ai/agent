import { describe, expect, it } from "@jest/globals";
import { mapStreamPart } from "../src/agent/map-stream-part.js";

describe("mapStreamPart", () => {
  it("skips values that are not stream parts", () => {
    expect(mapStreamPart(null)).toBeUndefined();
    expect(mapStreamPart("text")).toBeUndefined();
    expect(mapStreamPart({ text: "hi" })).toBeUndefined();
    expect(mapStreamPart({ type: "start" })).toBeUndefined();
    expect(mapStreamPart({ type: "reasoning", text: "think" })).toBeUndefined();
  });

  it("reads text from text, textDelta, or delta", () => {
    expect(mapStreamPart({ type: "text-delta", text: "a" })).toEqual({
      type: "text-delta",
      text: "a",
    });
    expect(mapStreamPart({ type: "text-delta", textDelta: "b" })).toEqual({
      type: "text-delta",
      text: "b",
    });
    expect(mapStreamPart({ type: "text-delta", delta: "c" })).toEqual({
      type: "text-delta",
      text: "c",
    });
    expect(mapStreamPart({ type: "text-delta" })).toEqual({ type: "text-delta", text: "" });
  });

  it("redacts tool-call input and stringifies tool results", () => {
    expect(
      mapStreamPart({
        type: "tool-call",
        toolCallId: "c1",
        toolName: "readFile",
        input: JSON.stringify({ path: "a", apiKey: "secret" }),
      }),
    ).toEqual({
      type: "tool-call",
      toolCallId: "c1",
      toolName: "readFile",
      input: { path: "a", apiKey: "[REDACTED]" },
    });
    expect(mapStreamPart({ type: "tool-call", args: { path: "b" } })).toEqual({
      type: "tool-call",
      toolCallId: "",
      toolName: "",
      input: { path: "b" },
    });
    expect(mapStreamPart({ type: "tool-call", input: "not-json" })).toMatchObject({
      input: "not-json",
    });
    expect(mapStreamPart({ type: "tool-result", output: { ok: true } })).toEqual({
      type: "tool-result",
      toolCallId: "",
      toolName: "",
      output: '{"ok":true}',
    });
    expect(mapStreamPart({ type: "tool-result", result: "plain" })).toMatchObject({
      output: "plain",
    });
    expect(mapStreamPart({ type: "tool-result" })).toMatchObject({ output: "" });
    expect(mapStreamPart({ type: "tool-result", output: () => "skip" })).toMatchObject({
      output: "",
    });
    expect(
      mapStreamPart({ type: "tool-result", output: undefined, result: () => "x" }),
    ).toMatchObject({
      output: "",
    });
  });

  it("surfaces tool and stream errors", () => {
    expect(mapStreamPart({ type: "error", error: new Error("boom") })).toEqual({
      type: "error",
      message: "boom",
    });
    expect(mapStreamPart({ type: "tool-error", error: "bad" })).toEqual({
      type: "error",
      message: "bad",
    });
    expect(mapStreamPart({ type: "error", message: "from-message" })).toEqual({
      type: "error",
      message: "from-message",
    });
    expect(mapStreamPart({ type: "error", error: 5 })).toEqual({
      type: "error",
      message: "Stream error",
    });
  });
});
