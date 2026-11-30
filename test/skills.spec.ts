import { readFile } from "node:fs/promises";
import { describe, expect, it } from "@jest/globals";
import { AgentConfigError } from "../src/errors.js";
import { bindSkills } from "../src/skills/bind-skills.js";
import { MAX_SKILL_INSTRUCTION_CHARS, defineSkill } from "../src/skills/define-skill.js";

describe("defineSkill and bindSkills", () => {
  it("loads inline text and a host loader, and rejects unknown ids", async () => {
    const inline = defineSkill({
      id: "code-review",
      description: "Checklist for reviewing JavaScript",
      instructions: "Check edge cases.",
      requiresTools: ["readFile"],
    });
    const loaded = defineSkill({
      id: "from-file",
      description: "Loaded from disk",
      load: () => readFile(new URL("./fixtures/review-checklist.md", import.meta.url), "utf8"),
    });
    const bound = bindSkills([inline, loaded], new Set(["readFile"]));
    expect(bound.directoryPrompt).toContain("code-review: Checklist");
    expect(bound.directoryPrompt).not.toContain("Check edge cases.");
    expect(bound.directoryPrompt).toContain("never grant tools");
    await expect(bound.loaderTool!.execute({ id: "code-review" }, {})).resolves.toBe(
      "Check edge cases.",
    );
    await expect(bound.loaderTool!.execute({ id: "from-file" }, {})).resolves.toContain(
      "numeric sorting",
    );
    await expect(bound.loaderTool!.execute({ id: "other" }, {})).rejects.toThrow(/not available/);
    await expect(bound.loaderTool!.execute({}, {})).rejects.toThrow(/rejected input/);
    await expect(bound.loaderTool!.execute({ id: 1 }, {})).rejects.toThrow(/rejected input/);
  });

  it("returns no loader when the agent has no skills", () => {
    expect(bindSkills([], new Set())).toEqual({ directoryPrompt: "" });
  });

  it("rejects duplicate ids, missing tools, and bad definitions", async () => {
    const skill = defineSkill({ id: "code-review", description: "d", instructions: "text" });
    expect(() => bindSkills([skill, skill], new Set())).toThrow(/Duplicate skill id/);
    expect(() =>
      bindSkills(
        [
          defineSkill({
            id: "needs-tool",
            description: "d",
            instructions: "t",
            requiresTools: ["readFile"],
          }),
        ],
        new Set(),
      ),
    ).toThrow(/not attached/);
    expect(() => defineSkill({ id: "Bad", description: "d", instructions: "t" })).toThrow(
      AgentConfigError,
    );
    expect(() => defineSkill({ id: "ok", description: " ", instructions: "t" })).toThrow(
      /description/,
    );
    expect(() => defineSkill({ id: "ok", description: "d" })).toThrow(/exactly one/);
    expect(() =>
      defineSkill({ id: "ok", description: "d", instructions: "t", load: async () => "x" }),
    ).toThrow(/exactly one/);
    expect(() =>
      defineSkill({ id: "ok", description: "d", instructions: "t", requiresTools: ["bad name"] }),
    ).toThrow(/invalid tool name/);
    const empty = defineSkill({ id: "empty", description: "d", load: async () => "  " });
    await expect(empty.loadInstructions()).rejects.toThrow(/empty instructions/);
    const huge = defineSkill({
      id: "huge",
      description: "d",
      instructions: "x".repeat(MAX_SKILL_INSTRUCTION_CHARS + 1),
    });
    await expect(huge.loadInstructions()).rejects.toThrow(/exceed/);
    const blank = defineSkill({ id: "blank", description: "d", instructions: "" });
    await expect(blank.loadInstructions()).rejects.toThrow(/empty/);
  });
});
