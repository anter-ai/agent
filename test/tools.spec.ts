import { describe, expect, it, jest } from "@jest/globals";
import { AgentConfigError } from "../src/errors.js";
import { bindTool, callDefinedTool, stringifyToolOutput } from "../src/tools/bind-tool.js";
import { defineTool } from "../src/tools/define-tool.js";
import { assertSupportedSchema, validateToolInput } from "../src/tools/json-schema.js";
import { runtimeToolMetadata } from "../src/tools/runtime-metadata.js";

const schema = {
  type: "object",
  properties: {
    path: { type: "string" },
    limit: { type: "integer" },
    flag: { type: "boolean" },
    nested: { type: "object", properties: { n: { type: "number" } } },
    tags: { type: "array", items: { type: "string" } },
    mode: { type: "string", enum: ["a", "b"] },
    empty: { type: "null" },
    anything: {},
  },
  required: ["path"],
  additionalProperties: false,
} as const;

describe("validateToolInput", () => {
  it("accepts a matching object and rejects malformed branches", () => {
    expect(
      validateToolInput(schema, {
        path: "a",
        limit: 1,
        flag: true,
        nested: { n: 1.5 },
        tags: ["x"],
        mode: "a",
        empty: null,
        anything: { kept: true },
      }),
    ).toMatchObject({ ok: true });

    expect(validateToolInput(schema, null).ok).toBe(false);
    expect(validateToolInput(schema, []).ok).toBe(false);
    expect(validateToolInput(schema, {}).ok).toBe(false);
    expect(validateToolInput(schema, { path: "a", extra: 1 }).ok).toBe(false);
    expect(validateToolInput(schema, { path: 1 }).ok).toBe(false);
    expect(validateToolInput(schema, { path: "a", limit: 1.5 }).ok).toBe(false);
    expect(validateToolInput(schema, { path: "a", flag: "yes" }).ok).toBe(false);
    expect(validateToolInput(schema, { path: "a", nested: { n: "x" } }).ok).toBe(false);
    expect(validateToolInput(schema, { path: "a", tags: "x" }).ok).toBe(false);
    expect(validateToolInput(schema, { path: "a", tags: ["x", 1] }).ok).toBe(false);
    expect(validateToolInput(schema, { path: "a", mode: "c" }).ok).toBe(false);
    expect(validateToolInput(schema, { path: "a", empty: 0 }).ok).toBe(false);
    expect(validateToolInput({ type: "number" }, Number.NaN).ok).toBe(false);
    expect(validateToolInput({ type: "array" }, [1, 2])).toEqual({ ok: true, value: [1, 2] });
    expect(validateToolInput({ type: "object" }, { extra: 1 })).toMatchObject({ ok: true });
    expect(
      validateToolInput({ type: "object", properties: { extra: { type: "nope" } } }, { extra: 1 })
        .ok,
    ).toBe(false);
    expect(validateToolInput({}, 1)).toEqual({ ok: true, value: 1 });
    expect(validateToolInput({ enum: ["a", "b"] }, "b")).toEqual({ ok: true, value: "b" });
    expect(validateToolInput({ enum: ["a"] }, "z").ok).toBe(false);
    expect(validateToolInput({ const: 1 }, 1)).toEqual({ ok: true, value: 1 });
    expect(validateToolInput({ const: 1 }, 0).ok).toBe(false);
    expect(validateToolInput({ type: "integer", minimum: 1, maximum: 3 }, 0).ok).toBe(false);
    expect(validateToolInput({ type: "integer", minimum: 1, maximum: 3 }, 2)).toEqual({
      ok: true,
      value: 2,
    });
    expect(
      validateToolInput({ type: "number", exclusiveMinimum: 1, exclusiveMaximum: 3 }, 1).ok,
    ).toBe(false);
    expect(validateToolInput({ type: "number", exclusiveMaximum: 3 }, 3).ok).toBe(false);
    expect(validateToolInput({ type: "number", maximum: 1 }, 2).ok).toBe(false);
    expect(validateToolInput({ type: "number", exclusiveMinimum: 1, maximum: 5 }, 2)).toEqual({
      ok: true,
      value: 2,
    });
    expect(validateToolInput({ type: "number", minimum: 1 }, 1)).toEqual({ ok: true, value: 1 });
    expect(
      validateToolInput({ type: "string", minLength: 2, maxLength: 4, pattern: "^a+$" }, "a").ok,
    ).toBe(false);
    expect(validateToolInput({ type: "string", maxLength: 2 }, "abcd").ok).toBe(false);
    expect(validateToolInput({ type: "string", pattern: "^a+$" }, "b").ok).toBe(false);
    expect(validateToolInput({ type: "string", minLength: 1, pattern: "^a+$" }, "aa")).toEqual({
      ok: true,
      value: "aa",
    });
    expect(validateToolInput({ type: "array", minItems: 1, maxItems: 2 }, []).ok).toBe(false);
    expect(validateToolInput({ type: "array", maxItems: 1 }, [1, 2]).ok).toBe(false);
    expect(validateToolInput({ type: "array", minItems: 1 }, [1])).toEqual({
      ok: true,
      value: [1],
    });
    expect(validateToolInput({ format: "email" } as never, "a").ok).toBe(false);
  });
});

describe("defineTool and bindTool", () => {
  it("infers arguments, validates before the host, and stringifies output", async () => {
    const seen: unknown[] = [];
    const tool = defineTool({
      description: "Read a file",
      inputSchema: schema,
      permission: "allow",
      riskCategory: "read_only",
      executionType: "builtin",
      execute: async ({ path, limit }) => {
        const _path: string = path;
        const _limit: number | undefined = limit;
        seen.push(_path);
        return { path: _path, limit: _limit ?? null };
      },
    });
    const bound = bindTool("readFile", tool);
    await expect(
      bound.execute({ path: "src" }, { toolCallId: "c", abortSignal: undefined }),
    ).resolves.toBe('{"path":"src","limit":null}');
    expect(seen).toEqual(["src"]);
    expect(runtimeToolMetadata(tool)).toEqual({
      permission: { mode: "allow" },
      riskCategory: "read_only",
      executionType: "builtin",
    });
  });

  it("fails closed for approval and deny, and does not call the host for bad input", async () => {
    const host = jest.fn(async () => "nope");
    const ask = bindTool(
      "askTool",
      defineTool({
        description: "Needs a person",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        permission: { mode: "ask" },
        execute: host,
      }),
    );
    const deny = bindTool(
      "denyTool",
      defineTool({
        description: "Blocked",
        inputSchema: {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
        },
        permission: { mode: "deny" },
        execute: host,
      }),
    );
    const loose = bindTool(
      "loose",
      defineTool({
        description: "Loose",
        inputSchema: {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
        },
        execute: host,
      }),
    );
    await expect(ask.execute({}, {})).rejects.toThrow(/no approval mechanism/);
    await expect(deny.execute({ path: "a" }, {})).rejects.toThrow(/denied/);
    await expect(loose.execute({}, {})).rejects.toThrow(/rejected input/);
    expect(host).not.toHaveBeenCalled();
    const counted = defineTool({
      description: "Count",
      inputSchema: {
        type: "object",
        properties: { n: { type: "integer", minimum: 1 } },
        required: ["n"],
        additionalProperties: false,
      },
      execute: host,
    });
    await expect(callDefinedTool("counted", counted, { n: 0 }, {}, false)).rejects.toThrow(/>= 1/);
    await expect(callDefinedTool("counted", counted, { n: 1 }, {}, false)).resolves.toBe("nope");
    expect(host).toHaveBeenCalledTimes(1);
    const askTool = defineTool({
      description: "Needs a person",
      inputSchema: { type: "object", properties: {} },
      permission: { mode: "ask" },
      execute: host,
    });
    expect(runtimeToolMetadata(askTool).permission).toEqual({ mode: "ask" });
    expect(
      runtimeToolMetadata(
        defineTool({
          description: "Inherit",
          inputSchema: { type: "object", properties: {} },
          permission: { note: "ignored" },
          execute: async () => "",
        }),
      ),
    ).toEqual({ permission: null, riskCategory: "destructive", executionType: "http" });
  });

  it("rejects invalid tool configuration", () => {
    const execute = async () => "ok";
    const inputSchema = { type: "object", properties: {} } as const;
    expect(() => defineTool({ description: " ", inputSchema, execute })).toThrow(AgentConfigError);
    expect(() =>
      defineTool({ description: "ok", inputSchema: { type: "string" }, execute }),
    ).toThrow(/object/);
    expect(() =>
      defineTool({ description: "ok", inputSchema, execute: undefined as never }),
    ).toThrow(/execute/);
    expect(() =>
      defineTool({ description: "ok", inputSchema, execute, riskCategory: "spicy" as "read_only" }),
    ).toThrow(/riskCategory/);
    expect(() =>
      defineTool({ description: "ok", inputSchema, execute, executionType: "shell" as "http" }),
    ).toThrow(/executionType/);
    expect(() =>
      defineTool({ description: "ok", inputSchema, execute, permission: { mode: "yolo" } }),
    ).toThrow(/permission/);
    const badSchema = (schema: object, pattern: RegExp) =>
      expect(() =>
        defineTool({
          description: "ok",
          inputSchema: { type: "object", properties: { value: schema } } as never,
          execute,
        }),
      ).toThrow(pattern);
    badSchema({ format: "email" }, /unsupported JSON Schema keyword/);
    badSchema({ type: "date" }, /unsupported schema type/);
    badSchema({ description: 1 }, /description/);
    badSchema({ enum: "a" }, /enum/);
    badSchema({ required: [1] }, /required/);
    badSchema({ additionalProperties: { type: "string" } }, /additionalProperties/);
    badSchema({ type: "string", minimum: 1 }, /minimum applies only/);
    badSchema({ type: "number", minimum: Number.NaN }, /finite number/);
    badSchema({ type: "number", minLength: 1 }, /minLength applies only/);
    badSchema({ type: "string", minLength: -1 }, /non-negative/);
    badSchema({ type: "number", pattern: "a" }, /pattern applies only/);
    badSchema({ type: "string", pattern: 1 }, /pattern must be a string/);
    badSchema({ type: "string", pattern: "(" }, /regular expression/);
    badSchema({ type: "string", minItems: 1 }, /minItems applies only/);
    badSchema({ type: "array", minItems: 1.5 }, /non-negative/);
    badSchema({ properties: [] }, /properties must be an object/);
    badSchema({ properties: { child: 1 } }, /must be a schema/);
    badSchema({ type: "string", items: { type: "string" } }, /items applies only/);
    badSchema({ type: "array", items: 1 }, /items must be a schema/);
    expect(() =>
      defineTool({
        description: "ok",
        inputSchema: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: "Name",
              pattern: "^a+$",
              minLength: 1,
              maxLength: 4,
            },
            tags: { type: "array", minItems: 0, maxItems: 2, items: { type: "string" } },
          },
        },
        execute,
      }),
    ).not.toThrow();
    expect(stringifyToolOutput("a")).toBe("a");
    expect(stringifyToolOutput(undefined)).toBe("");
    expect(stringifyToolOutput({ a: 1 })).toBe('{"a":1}');
    expect(stringifyToolOutput(() => 1)).toBe("");
  });
});
