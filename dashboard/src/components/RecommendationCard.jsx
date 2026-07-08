import { useState } from "react";

export default function RecommendationCard({ rec, onApprove, onReject, canDecide = true }) {
  // Block C.3 — a district_approver may adjust qty before approving
  // (ULTIMATE-VISION.md Pillar 3: "approved-as-is, modified, or rejected").
  // Defaults to the recommended qty; only sent to the server when changed.
  const [qtyInput, setQtyInput] = useState(rec.qty);

  if (rec.uiStatus === "gone") {
    return <div className="rec-card gone" />;
  }

  if (rec.uiStatus === "approved") {
    return (
      <div className="rec-card resolved">
        <div className="rec-route">
          <span className="from">{rec.from_facility}</span>
          <span className="arrow">→</span>
          <span className="to">{rec.to_facility}</span>
        </div>
        <div className="rec-item">
          {rec.qty} units · {rec.item}
        </div>
        <div className="rec-status">✓ Approved — WhatsApp confirmation sent</div>
      </div>
    );
  }

  const approving = rec.uiStatus === "approving";
  const modified = canDecide && Number(qtyInput) !== rec.qty;
  return (
    <div className="rec-card">
      <div className="rec-route">
        <span className="from">{rec.from_facility}</span>
        <span className="arrow">→</span>
        <span className="to">{rec.to_facility}</span>
      </div>
      <div className="rec-item">
        {canDecide ? (
          <>
            <input
              type="number"
              className="rec-qty-input"
              min={1}
              value={qtyInput}
              disabled={approving}
              onChange={(e) => setQtyInput(e.target.value)}
              aria-label={`Adjust quantity for ${rec.item} transfer (recommended: ${rec.qty})`}
            />{" "}
            units · {rec.item}
            {modified ? <span className="rec-modified-flag"> (modified from {rec.qty})</span> : null}
          </>
        ) : (
          `${rec.qty} units · ${rec.item}`
        )}
      </div>
      <div className="rec-reason">{rec.rationale}</div>
      <div className="rec-meta">
        {rec.distance_km != null ? `${rec.distance_km} km · ` : ""}
        {rec.method === "greedy_fallback_v1" || rec.method === "greedy_fallback_v2" ? "greedy fallback" : "transportation LP"}
      </div>
      {canDecide ? (
        <div className="rec-actions">
          <button
            className="rec-btn approve"
            disabled={approving}
            onClick={() => onApprove(rec, modified ? Math.round(Number(qtyInput)) : undefined)}
          >
            {approving ? "Approving…" : modified ? "Approve modified" : "Approve"}
          </button>
          <button className="rec-btn reject" disabled={approving} onClick={() => onReject(rec)}>
            Reject
          </button>
        </div>
      ) : (
        <div className="rec-meta">Read-only (auditor role) — sign in as a district approver to decide.</div>
      )}
    </div>
  );
}
