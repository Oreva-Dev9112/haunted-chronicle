import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findSecrets } from "@core/secrets";
import { scanSecrets } from "../../src/server/scanner/secrets";

const aws = "AKIA" + "ABCDEFGHIJKLMNOP";
const pem = "-----BEGIN RSA " + "PRIVATE KEY-----";
const tok = 'const apiToken = "' + "abcd1234efgh5678ijkl" + '";';

describe("secret detection", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "hc-secrets-"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("finds the three pattern kinds with 1-based lines and no value", () => {
    const f = findSecrets("a.ts", `x\nconst k = "${aws}";\n${pem}\n${tok}\n`);
    expect(f).toEqual([
      { path: "a.ts", line: 2, pattern: "api-key" },
      { path: "a.ts", line: 3, pattern: "private-key-header" },
      { path: "a.ts", line: 4, pattern: "token-assignment" },
    ]);
    expect(JSON.stringify(f)).not.toContain("ABCDEFGH");
  });

  it("ignores clean text", () => {
    expect(findSecrets("a.ts", "const token = getToken();\nconst x = 1;")).toEqual([]);
  });

  it("skips binary files and files over 1 MB", async () => {
    await writeFile(join(root, "ok.ts"), tok);
    await writeFile(join(root, "bin.dat"), Buffer.concat([Buffer.from([0]), Buffer.from(tok)]));
    await writeFile(join(root, "big.txt"), tok + "\n" + "a".repeat(1024 * 1024));
    const f = await scanSecrets(root, ["ok.ts", "bin.dat", "big.txt", "missing.ts"]);
    expect(f).toEqual([{ path: "ok.ts", line: 1, pattern: "token-assignment" }]);
  });
});
