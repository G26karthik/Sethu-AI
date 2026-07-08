import RecommendationCard from "./RecommendationCard.jsx";
import FacilityDetailPanel from "./FacilityDetailPanel.jsx";
import NeedsReviewPanel from "./NeedsReviewPanel.jsx";
import DispatchesPanel from "./DispatchesPanel.jsx";

export default function DashboardSection({
  recommendations,
  onApprove,
  onReject,
  canDecide = true,
  selectedFacility,
  connectionCount,
  needsReview,
  dispatches,
  onSimulate,
  simulating,
}) {
  const pendingCount = recommendations.filter((r) => r.uiStatus === "pending" || r.uiStatus === "approving").length;

  return (
    <section id="dashboard">
      <div className="wrap">
        <div className="section-head">
          <span className="eyebrow-tag">District office view</span>
          <h2>Click a node above, or act on a recommendation below.</h2>
          <p>
            This is the real Firestore-backed dashboard described in ARCHITECTURE.md — every card here came from a
            live Gemini extraction, a regression forecast, and a PuLP transportation solve.
          </p>
        </div>
        <div className="dash-grid">
          <div className="panel">
            <div className="panel-title">
              Pending recommendations <span className="count">{pendingCount}</span>
            </div>
            <div>
              {recommendations.length === 0 ? (
                <div className="empty-state">
                  No open recommendations. The network is balanced.
                  <br />
                  <button className="btn btn-primary" onClick={onSimulate} disabled={simulating}>
                    {simulating ? "Sending report\u2026" : "Simulate a new report"}
                  </button>
                </div>
              ) : (
                recommendations.map((rec) => (
                  <RecommendationCard key={rec.id} rec={rec} onApprove={onApprove} onReject={onReject} canDecide={canDecide} />
                ))
              )}
            </div>
          </div>
          <div>
            <div className="panel facility-panel">
              <div className="panel-title">Facility detail</div>
              <FacilityDetailPanel facility={selectedFacility} connectionCount={connectionCount} />
              <div className="legend">
                <div className="legend-item">
                  <span className="legend-dot" style={{ background: "var(--sage)" }}></span>Healthy
                </div>
                <div className="legend-item">
                  <span className="legend-dot" style={{ background: "var(--amber)" }}></span>Low
                </div>
                <div className="legend-item">
                  <span className="legend-dot" style={{ background: "var(--rust)" }}></span>Critical
                </div>
              </div>
            </div>
            <NeedsReviewPanel reports={needsReview} />
            <DispatchesPanel dispatches={dispatches || []} />
          </div>
        </div>
      </div>
    </section>
  );
}
