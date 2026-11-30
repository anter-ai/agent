import { describe, expect, it } from "@jest/globals";
import {
  AgentConfigError,
  MAX_SKILL_INSTRUCTION_CHARS,
  PACKAGE_NAME,
  createAgent,
  defineSkill,
  defineTool,
} from "../src/index.js";
import {
  DEFAULT_MAX_STEPS,
  LOOP_ENTRY,
  DEFAULT_TEMPERATURE,
  ToolFailureHaltError,
  buildLoopTools,
  normalizeFinishReason,
  normalizeUsage,
  omitsTemperature,
  pickLastNonEmptyStepText,
  readFinishReason,
  redactToolInput,
  runAgentLoop,
  runtimeToolMetadata,
  streamAgentLoop,
  tokenCount,
} from "../src/loop.js";

describe("public barrels", () => {
  it("exports the authoring API and the adapter loop", () => {
    expect(PACKAGE_NAME).toBe("@anter-ai/agent");
    expect(LOOP_ENTRY).toBe("@anter-ai/agent/loop");
    expect(MAX_SKILL_INSTRUCTION_CHARS).toBe(32_000);
    expect(DEFAULT_MAX_STEPS).toBe(8);
    expect(DEFAULT_TEMPERATURE).toBe(0.3);
    expect(new AgentConfigError("x").name).toBe("AgentConfigError");
    expect(new ToolFailureHaltError("x").name).toBe("ToolFailureHaltError");
    expect(typeof createAgent).toBe("function");
    expect(typeof defineSkill).toBe("function");
    expect(typeof defineTool).toBe("function");
    expect(typeof buildLoopTools).toBe("function");
    expect(typeof runAgentLoop).toBe("function");
    expect(typeof streamAgentLoop).toBe("function");
    expect(omitsTemperature("gpt-4o")).toBe(false);
    expect(pickLastNonEmptyStepText(["a"])).toBe("a");
    expect(normalizeFinishReason("stop", 1, 2)).toBe("stop");
    expect(normalizeUsage({ inputTokens: 1 })).toEqual({ inputTokens: 1 });
    expect(readFinishReason("stop")).toBe("stop");
    expect(tokenCount(1)).toBe(1);
    expect(redactToolInput({ apiKey: "k" })).toEqual({ apiKey: "[REDACTED]" });
    expect(
      runtimeToolMetadata(
        defineTool({
          description: "d",
          inputSchema: { type: "object", properties: {} },
          execute: async () => "",
        }),
      ).riskCategory,
    ).toBe("destructive");
  });
});
