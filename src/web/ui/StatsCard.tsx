import type { VillageViewModel } from "@core/view";

/** Stats from the active view model only: cozy shows name, files, districts; cursed adds Freed. */
export function StatsCard({ view }: { view: VillageViewModel }) {
  const s = view.stats;
  return (
    <aside
      aria-label="Village stats"
      style={{
        position: "fixed",
        top: 12,
        left: 12,
        background: "rgba(255,255,255,0.85)",
        color: "#2a1a12",
        padding: "8px 12px",
        borderRadius: 8,
        font: "13px system-ui, sans-serif",
      }}
    >
      <div style={{ fontWeight: 700 }}>{s.projectName ?? "Project"}</div>
      <div>Files: {s.fileCount}</div>
      <div>Districts: {s.districtCount}</div>
      {s.freedCount !== undefined && <div>Freed: {s.freedCount}</div>}
    </aside>
  );
}
