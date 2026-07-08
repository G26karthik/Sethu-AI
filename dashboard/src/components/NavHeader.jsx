// needsReviewCount: only passed for district_approver/auditor sessions (see
// App.jsx) — flags low-confidence/unresolved reports (raw_reports.needs_review
// === true) right at the top of the screen, not just inside the dashboard
// grid's NeedsReviewPanel, so a district approver notices without scrolling.
// Clicking it jumps to that panel (#needs-review, see NeedsReviewPanel.jsx).
//
// escalatedCount: same lesson applied to Block D's dispatches (docs/DECISIONS.md
// §9.8/§11.4) — a dispatch that missed its delivery-confirmation window and
// got escalated is exactly the kind of thing that must surface at the top of
// the screen, not just inside DispatchesPanel.jsx below the fold. Reuses the
// same .needs-review-badge rust/amber styling rather than inventing a new
// visual language for "this needs attention now."
// queuedCount: Block E.2 (docs/DECISIONS.md section 12.4/12.5) — actions
// queued locally while offline (an approve/reject/delivery-confirmation
// that couldn't reach the server). A toast already announces each one at
// queue time and again at replay time (useOfflineQueue.js), but a toast
// fades — this badge stays visible for as long as anything is actually
// still queued, same "don't bury a thing that needs attention" reasoning
// already applied to needsReviewCount/escalatedCount above. Reuses the same
// badge styling rather than inventing a fourth visual language.
export default function NavHeader({ session, onLogout, needsReviewCount = 0, escalatedCount = 0, queuedCount = 0 }) {
  return (
    <header className="nav">
      <div className="wrap nav-row">
        <div className="wordmark">
          Setu<span className="dot">.</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div className="track-chip">
            <span className="pulse"></span> Track 3 · Smart Health · Live system
          </div>
          {needsReviewCount > 0 && (
            <a href="#needs-review" className="needs-review-badge" title="Reports flagged for manual review">
              {needsReviewCount} need{needsReviewCount === 1 ? "s" : ""} review
            </a>
          )}
          {escalatedCount > 0 && (
            <a href="#dispatches" className="needs-review-badge" title="Dispatches that missed their delivery window">
              {escalatedCount} escalated
            </a>
          )}
          {queuedCount > 0 && (
            <span className="needs-review-badge" title="Actions queued locally while offline — will sync automatically">
              {queuedCount} queued offline
            </span>
          )}
          {session?.user && (
            <div className="session-chip">
              <span>{session.user.email}</span>
              <span className="role-badge">{(session.role || "no role").replaceAll("_", " ")}</span>
              {/* Block F.5 (docs/DECISIONS.md §13) — a small district-ID
                  display, shown only for district_approver sessions (not
                  auditor — whose whole point is cross-district oversight,
                  so a single district label would be misleading; not
                  facility_reporter — who never reaches NavHeader with this
                  session shape, see App.jsx's FacilityReporterView branch).
                  Reuses the existing .role-badge class rather than inventing
                  new styling, per this file's own established pattern. */}
              {session.role === "district_approver" && session.districtId && (
                <span className="role-badge" title="Your assigned district">
                  {session.districtId}
                </span>
              )}
              <button onClick={onLogout}>Sign out</button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
