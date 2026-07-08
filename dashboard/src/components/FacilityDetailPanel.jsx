import { colorCssOf, statusOf } from "../lib/colors.js";

export default function FacilityDetailPanel({ facility, connectionCount }) {
  if (!facility) {
    return <div className="fp-empty">Click any node in the network above to inspect its live stock status, or hover to preview.</div>;
  }

  const status = statusOf(facility.stock_index);
  const watched = facility.watched_item;

  return (
    <>
      <div className="fp-name">{facility.name}</div>
      <span className="fp-tag">{facility.id} · district network</span>
      <div className="fp-row">
        <span>
          <span className="fp-status-dot" style={{ background: colorCssOf(status) }}></span>
          Stock index
        </span>
        <span>{facility.stock_index ?? "—"} / 100</span>
      </div>
      <div className="fp-row">
        <span>Watch item</span>
        <span style={watched ? undefined : { color: "var(--text-faint)" }}>{watched || "None flagged"}</span>
      </div>
      <div className="fp-row">
        <span>Status</span>
        <span style={{ color: colorCssOf(status), textTransform: "capitalize" }}>{status}</span>
      </div>
      <div className="fp-row">
        <span>Connected routes</span>
        <span>{connectionCount}</span>
      </div>
    </>
  );
}
