import { describe, expect, it } from "vitest";
import { skipRepeats, worldMessage } from "../../src/server/http";
import type { WorldState } from "../../src/core/types";
const world = (phase: "cozy" | "cursed"): WorldState => ({ phase, jinxSeq: null, finished: false, nextSeq: 1, citizens: [], districts: [], castle: { tasks: [], dark: false }, tombstones: [], chronicle: [], chronicleOpen: [], everSeenPaths: [], omittedFileCount: 0, openTaskIds: [] }) as unknown as WorldState;
describe("SSE writer", () => {
  it("drops a message identical to the one before and sends every change", () => {
    const sent: string[] = [];
    const send = skipRepeats((m) => sent.push(m));
    const a = worldMessage("p", world("cozy"));
    send(a);
    send(worldMessage("p", world("cozy"))); // a new object, the same text
    send(a);
    expect(sent).toEqual([a]);
    const b = worldMessage("p", world("cursed"));
    send(b);
    send(a); // changed back: it is a change
    expect(sent).toEqual([a, b, a]);
  });
});
