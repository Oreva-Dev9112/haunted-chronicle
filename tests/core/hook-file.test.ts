// Kiro hook file detection (task 23.6).
// **Validates: Requirements 7.3, 8.1**
import { describe, expect, it } from "vitest";
import { isHauntedHookInstalled } from "@core/hook-file";

const file = (command: string, trigger = "UserPromptSubmit", type = "command") =>
  JSON.stringify({ version: "v1", hooks: [{ name: "x", trigger, action: { type, command } }] });

describe("isHauntedHookInstalled", () => {
  it("accepts the hook forms written by init and config hook", () => {
    for (const cmd of [
      "node ./dist/cli.js hook",
      "node /abs/path/dist/cli.js hook",
      "node '/a b/dist/cli.js' hook",
      'node "C:\\x y\\dist\\cli.js" hook',
      "npx --yes github:Oreva-Dev9112/haunted-chronicle hook",
    ]) {
      expect(isHauntedHookInstalled(file(cmd)), cmd).toBe(true);
    }
    const mixed = JSON.stringify({ hooks: [{ name: "lint", trigger: "PostFileSave", action: { type: "command", command: "npm run lint" } }, JSON.parse(file("node ./dist/cli.js hook")).hooks[0]] });
    expect(isHauntedHookInstalled(mixed)).toBe(true);
  });

  it("rejects invalid JSON and wrong shapes", () => {
    for (const text of ["", "{nope", "null", "[]", "{}", '{"hooks":{}}', '{"hooks":[null, 1, "x"]}']) {
      expect(isHauntedHookInstalled(text), text).toBe(false);
    }
  });

  it("rejects other hooks", () => {
    expect(isHauntedHookInstalled(file("npm run lint"))).toBe(false);
    expect(isHauntedHookInstalled(file("node ./dist/cli.js mcp"))).toBe(false);
    expect(isHauntedHookInstalled(file("node ./dist/cli.js hook", "PostFileSave"))).toBe(false);
    expect(isHauntedHookInstalled(file("node ./dist/cli.js hook", "UserPromptSubmit", "agent"))).toBe(false);
  });
});
