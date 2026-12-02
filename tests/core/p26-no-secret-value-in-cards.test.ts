// Feature: haunted-chronicle, Property 26: a secret's value appears in no card, message or saved state
// **Validates: Requirements 11.2, 7.13**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { reduceChronicle } from "../../src/core/chronicle";
import {
  citizenCardLines,
  citizenDetails,
  encodeDetails,
  secretGraveCardLines,
  tombstoneCardLines,
} from "../../src/core/details";
import { printStory, storyOf } from "../../src/core/persisted";
import { findSecrets } from "../../src/core/secrets";
import type { Snapshot } from "../../src/core/types";
import { cozyView, cursedView } from "../../src/core/view";
import { deriveWorldState } from "../../src/core/world";
import { worldMessage } from "../../src/server/http";

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const value = fc.array(fc.constantFrom(...ALNUM.split("")), { minLength: 24, maxLength: 40 }).map((a) => a.join(""));
const keyName = fc.constantFrom("apiToken", "client_secret", "dbPassword", "api_key");

describe("Property 26: no secret value in cards, SSE or state.json", () => {
  it("never shows or stores the value the real finder matched", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(value, keyName, fc.integer({ min: 0, max: 5 })), { minLength: 1, maxLength: 4 }), (secrets) => {
        const files = secrets.map((_, i) => `src/leak${i}.ts`);
        const findings = secrets.flatMap(([v, key, pad], i) => {
          const content = `${"// filler\n".repeat(pad)}export const ${key} = "${v}";\n`;
          return findSecrets(files[i]!, content);
        });
        expect(findings.length).toBeGreaterThanOrEqual(secrets.length); // the finder really matched each value
        const snap: Snapshot = {
          projectName: "p",
          files: [...files, "src/ok.ts"].map((path) => ({ path })),
          omittedFileCount: 0,
          importEdges: [{ from: "src/ok.ts", to: files[0]! }],
          tasks: [],
          testFailures: [],
          secretFindings: findings,
        };
        const ctx = { nowMs: 5 };
        const before = deriveWorldState({ ...snap, secretFindings: [] }, null, ctx).world;
        const step = deriveWorldState(snap, before, ctx);
        const world = reduceChronicle(step.world, step.events, ctx);
        expect(step.events.some((e) => e.type === "secret_found")).toBe(true);

        const details = citizenDetails(snap, world);
        const texts: string[] = [
          JSON.stringify(details),
          worldMessage("p", world, false, encodeDetails(details, world)),
          printStory(storyOf(world, "/p", 9, { "src/ok.ts": 1 })),
          JSON.stringify(cozyView(world, "p", details)),
          JSON.stringify(cursedView(world, "p", details)),
        ];
        for (const view of [cozyView(world, "p", details), cursedView(world, "p", details)]) {
          for (const c of view.citizens) {
            texts.push(...citizenCardLines(view.mode, c, view.details[c.path]));
            texts.push(...secretGraveCardLines(c.path, view.details[c.path]?.secretLines ?? []));
          }
        }
        texts.push(...tombstoneCardLines({ path: files[0]!, tile: { q: 0, r: 0 }, diedAtEventSeq: 0, atMs: 1 }, 2, () => "now"));
        const all = texts.join("\n");
        for (const [v] of secrets) expect(all).not.toContain(v);
        // The cards do say where the secret lies.
        const cursed = cursedView(world, "p", details);
        const first = cursed.citizens.find((c) => c.path === files[0])!;
        expect(citizenCardLines("cursed", first, cursed.details[first.path]).join(" ")).toMatch(/Secret buried here, lines? \d/);
      }),
      { numRuns: 100 },
    );
  });
});
