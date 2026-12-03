import type { VillageViewModel } from "@core/view";
import { HANDWRITTEN_FONT, SCROLL_RULE, parchmentCard } from "./theme";
/** Stats from the active view model only: cozy shows name, files, districts; cursed adds Freed and Graves. */
export function StatsCard({ view }: { view: VillageViewModel }) {
  const s = view.stats;
  return (
    <aside
      aria-label="Village stats"
      style={{
        ...parchmentCard,
        position: "fixed",
        top: 12,
        left: 12,
        padding: "8px 14px",
        font: `18px/1.25 ${HANDWRITTEN_FONT}`,
      }}
    >
      <div style={{ fontWeight: 700, fontSize: 22, borderBottom: `1px solid ${SCROLL_RULE}`, marginBottom: 2 }}>{s.projectName ?? "Project"}</div>
      <div>Files: {s.fileCount}</div>
      <div>Districts: {s.districtCount}</div>
      {s.freedCount !== undefined && <div>Freed: {s.freedCount}</div>}
      {s.graveCount !== undefined && <div>Graves: {s.graveCount}</div>}
    </aside>
  );
}
