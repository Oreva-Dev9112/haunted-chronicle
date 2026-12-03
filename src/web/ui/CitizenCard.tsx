import { citizenCardLines, type CardCitizen, type CitizenDetail } from "@core/details";
import type { ViewMode } from "@core/view";
import { Caption } from "./GraveCards";
import { HANDWRITTEN_FONT, SCROLL_RULE, SCROLL_SICK_INK, parchmentCard } from "./theme";

/**
 * Hover card of a citizen: a parchment card with the citizen's name as its heading, then the file path, the state and
 * the import counts. The text comes from `citizenCardLines`; the Cozy_View always reads "Healthy". Mounted by the
 * scene only while a citizen is hovered or selected, so it adds no per-frame work.
 */
export function CitizenCard({ mode, citizen, details, caption = null }: { mode: ViewMode; citizen: CardCitizen; details: CitizenDetail | undefined; caption?: string | null }) {
  const [heading, path, ...rest] = citizenCardLines(mode, citizen, details);
  return (
    <div
      role="tooltip"
      style={{ ...parchmentCard, padding: "6px 12px", maxWidth: 280, font: `17px/1.25 ${HANDWRITTEN_FONT}`, textAlign: "left", pointerEvents: "none", width: "max-content", transform: "translateY(-50%)" }}
    >
      <h3 style={{ margin: 0, fontSize: 21, fontWeight: 700, borderBottom: `1px solid ${SCROLL_RULE}`, wordBreak: "break-word" }}>{heading}</h3>
      <div style={{ fontSize: 14, opacity: 0.8, wordBreak: "break-all" }}>{path}</div>
      {rest.map((line, i) => (
        <div key={i} style={line.startsWith("Sick") ? { color: SCROLL_SICK_INK, fontWeight: 700 } : undefined}>
          {line}
        </div>
      ))}
      {caption !== null && <Caption words={caption} />}
    </div>
  );
}
