// Block D.4 — minimal district-office surface for dispatches/escalations.
// Follows the exact pattern of NeedsReviewPanel.jsx (docs/DECISIONS.md §9.8:
// "a flag nobody sees is functionally not there"). Escalated dispatches get
// a visually distinct chip (see .dispatch-escalated-chip in styles.css,
// reusing the same rust color as .needs-review-badge) so they read as
// urgent, not just "also in this list."
export default function DispatchesPanel({ dispatches }) {
  if (!dispatches.length) return null;
  return (
    <div className="panel" id="dispatches" style={{ marginTop: 20 }}>
      <div className="panel-title">
        Dispatches in transit / escalated <span className="count">{dispatches.length}</span>
      </div>
      {dispatches.map((d) => (
        <div className="review-row" key={d.id}>
          <span className="rr-text">
            {d.qty} {d.item}: {d.from_facility} → {d.to_facility}
            {d.status === "escalated" && <span className="dispatch-escalated-chip">Escalated</span>}
          </span>
          <span className="rr-conf">{d.status === "escalated" ? "overdue" : `~${d.eta_hours}h eta`}</span>
        </div>
      ))}
    </div>
  );
}
