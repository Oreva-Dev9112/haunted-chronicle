import { secretGraveCardLines, tombstoneCardLines } from "@core/details";
import type { Tombstone } from "@core/types";
import { HANDWRITTEN_FONT, SCROLL_RULE, parchmentCard } from "./theme";

/** Local, short time of a death: "today at 14:32", "yesterday at 09:05", or "on 4 Mar at 14:32". */
export function formatDeathTime(atMs: number, nowMs: number): string {
  const at = new Date(atMs);
  const now = new Date(nowMs);
  if (Number.isNaN(at.getTime())) return "at an unknown time";
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const day = (d: Date): number => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
  const ago = day(now) - day(at);
  if (ago === 0) return `today at ${time}`;
  if (ago === 1) return `yesterday at ${time}`;
  return `on ${at.toLocaleDateString([], { day: "numeric", month: "short" })} at ${time}`;
}

/** The Chronicler's words while a voice line plays, shown on the pinned card. */
export function Caption({ words }: { words: string }) {
  return <div style={{ fontStyle: "italic", marginTop: 4 }}>{`The Chronicler: "${words}"`}</div>;
}

function Card({ lines, last, caption = null }: { lines: readonly string[]; last?: boolean; caption?: string | null }) {
  const [heading, ...rest] = lines;
  return (
    <div
      role="tooltip"
      style={{ ...parchmentCard, padding: "6px 12px", maxWidth: 280, font: `17px/1.25 ${HANDWRITTEN_FONT}`, textAlign: "left", pointerEvents: "none", width: "max-content", transform: "translateY(-50%)" }}
    >
      <h3 style={{ margin: 0, fontSize: 21, fontWeight: 700, borderBottom: `1px solid ${SCROLL_RULE}`, wordBreak: "break-word" }}>{heading}</h3>
      {rest.map((line, i) => (
        <div key={i} style={last && i === rest.length - 1 ? { fontStyle: "italic", marginTop: 2 } : i === 0 && !last ? { fontSize: 14, opacity: 0.8, wordBreak: "break-all" } : undefined}>
          {line}
        </div>
      ))}
      {caption !== null && <Caption words={caption} />}
    </div>
  );
}

/**
 * Hover card of a dead file's stone: "Here lies <name>", when it died, how long it lived, its size and how many files
 * imported it (lines whose data is missing are left out), ending "Dead, but not forgotten." Mounted by the scene only
 * while the stone is hovered or selected.
 */
export function TombstoneCard({ tombstone, nowMs, formatTime = formatDeathTime, caption = null }: { tombstone: Tombstone; nowMs: number; formatTime?: (atMs: number, nowMs: number) => string; caption?: string | null }) {
  return <Card lines={tombstoneCardLines(tombstone, nowMs, formatTime)} last caption={caption} />;
}

/** Hover card of a secret grave: the place only (the file and the lines), never the secret or its pattern. */
export function SecretGraveCard({ path, lines, caption = null }: { path: string; lines: readonly number[]; caption?: string | null }) {
  return <Card lines={secretGraveCardLines(path, lines)} caption={caption} />;
}
