import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "@jest/globals";

it.each([
  ["yes\n", "Message sent: Hello from the agent.", "Tool result: Message sent"],
  ["no\n", "Message was not sent.", "Tool result: Approval denied"],
])("runs the approval example with human input %p", (input, expected, toolResult) => {
  const root = join(import.meta.dirname, "..");
  const output = execFileSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--import",
      join(root, "scripts/register-ts.mjs"),
      join(root, "examples/hitl.ts"),
    ],
    { cwd: root, input, encoding: "utf8" },
  );
  expect(output).toContain(expected);
  expect(output).toContain(toolResult);
  if (input === "no\n") expect(output).not.toContain("Message sent: Hello");
});
