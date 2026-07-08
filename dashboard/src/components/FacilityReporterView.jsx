import { useState } from "react";
import { useMyFacility } from "../hooks/useMyFacility.js";
import { useMyDispatches } from "../hooks/useMyDispatches.js";
import { useToasts } from "../hooks/useToasts.js";
import { useOfflineQueue } from "../hooks/useOfflineQueue.js";
import { confirmDispatchDelivery } from "../lib/api.js";
import { QueuedOfflineError } from "../lib/offlineQueue.js";
import { colorCssOf, statusOf } from "../lib/colors.js";
import ToastStack from "./ToastStack.jsx";
import OnboardingChecklist from "./OnboardingChecklist.jsx";

// Block A — RBAC's facility_reporter surface. Deliberately minimal: a
// reporter's real workflow is WhatsApp/SMS (dashboard/lib/intakePipeline.js),
// not this screen — this view exists so the role is structurally real (can
// sign in and see only their own facility), not so it replicates the full
// district-office dashboard. Recommendations/notifications for "my
// facility" are explicitly deferred — see docs/DECISIONS.md, Block A.
//
// Block D.2 — this is also the UI channel for delivery confirmation: a
// facility_reporter sees their own facility's inbound in-transit dispatches
// (useMyDispatches.js) and can confirm one is physically received.
//
// Block E.2 (docs/DECISIONS.md section 12.4/12.5) — this screen previously
// had no toast infrastructure at all (Block D.2's plain inline error text
// only). A small, deliberate addition beyond that original scope note: the
// offline queue needs to tell a facility reporter their confirm click was
// queued rather than lost, and a transient toast communicates that better
// than a permanent-looking inline error banner would — reusing the exact
// same ToastStack/useToasts the district dashboard already has, not a new
// visual language. The plain inline `confirmError` text is kept for a REAL
// (non-offline) failure, unchanged from Block D.2.
export default function FacilityReporterView({ facilityId }) {
  const { facility, reports } = useMyFacility(facilityId);
  const dispatches = useMyDispatches(facilityId);
  const [confirmingId, setConfirmingId] = useState(null);
  const [confirmError, setConfirmError] = useState(null);
  const { toasts, push } = useToasts();
  useOfflineQueue(push);

  async function handleConfirm(dispatch) {
    setConfirmingId(dispatch.id);
    setConfirmError(null);
    try {
      const result = await confirmDispatchDelivery(
        dispatch.id,
        `Confirm delivery of ${dispatch.qty} ${dispatch.item} from ${dispatch.from_facility}`
      );
      // Found during Block E.2 verification: this previously showed a plain
      // success toast even when confirm.js's { alreadyResolved: true } no-op
      // fired (e.g. the same dispatch was already confirmed via the
      // WhatsApp channel a moment earlier) — technically not wrong (nothing
      // failed), but not honest about what actually happened either.
      if (result?.alreadyResolved) {
        push(`That delivery was already marked ${result.status} before this click reached the server.`, false);
      } else {
        push(`Confirmed delivery of ${dispatch.qty} ${dispatch.item} from ${dispatch.from_facility}.`, true);
      }
    } catch (err) {
      if (err instanceof QueuedOfflineError) {
        push(
          `Offline — confirmation for ${dispatch.qty} ${dispatch.item} from ${dispatch.from_facility} has been queued and will complete once you're back online.`,
          false
        );
      } else {
        setConfirmError(err.message);
      }
    } finally {
      setConfirmingId(null);
    }
  }

  if (!facility) {
    return (
      <div className="wrap" style={{ padding: "80px 32px" }}>
        Loading {facilityId}…
      </div>
    );
  }

  const status = statusOf(facility.stock_index);

  return (
    <div className="wrap" style={{ padding: "60px 32px 100px" }}>
      <ToastStack toasts={toasts} />
      <span className="eyebrow-tag">Facility reporter view</span>
      <h2 style={{ marginBottom: 24 }}>{facility.name}</h2>
      <OnboardingChecklist
        role="facility_reporter"
        facilityId={facilityId}
        facility={facility}
        reports={reports}
      />
      <div className="panel facility-panel" style={{ maxWidth: 480 }}>
        <div className="panel-title">Your facility</div>
        <div className="fp-row">
          <span>
            <span className="fp-status-dot" style={{ background: colorCssOf(status) }}></span>
            Stock index
          </span>
          <span>{facility.stock_index ?? "—"} / 100</span>
        </div>
        <div className="fp-row">
          <span>Status</span>
          <span style={{ color: colorCssOf(status), textTransform: "capitalize" }}>{status}</span>
        </div>
        <div className="fp-row">
          <span>HFR status</span>
          <span style={{ color: "var(--text-faint)" }}>{facility.hfr_status || "unknown"}</span>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 20, maxWidth: 480 }}>
        <div className="panel-title">
          Incoming deliveries <span className="count">{dispatches.length}</span>
        </div>
        {confirmError && <div className="login-error" style={{ marginBottom: 12 }}>{confirmError}</div>}
        {dispatches.length === 0 ? (
          <div className="empty-state">No deliveries in transit to your facility right now.</div>
        ) : (
          dispatches.map((d) => (
            <div className="review-row" key={d.id}>
              <span className="rr-text">
                {d.qty} {d.item} from {d.from_facility} (~{d.eta_hours}h eta)
              </span>
              <button
                className="btn btn-ghost"
                disabled={confirmingId === d.id}
                onClick={() => handleConfirm(d)}
              >
                {confirmingId === d.id ? "Confirming…" : "Confirm received"}
              </button>
            </div>
          ))
        )}
      </div>

      <div className="panel" style={{ marginTop: 20, maxWidth: 480 }}>
        <div className="panel-title">
          Your recent reports <span className="count">{reports.length}</span>
        </div>
        {reports.length === 0 ? (
          <div className="empty-state">No reports yet — send a WhatsApp message to report stock.</div>
        ) : (
          reports.map((r) => (
            <div className="review-row" key={r.id}>
              <span className="rr-text">
                {r.item || "(unresolved item)"} · {r.needs_review ? "needs review" : "logged"}
              </span>
              <span className="rr-conf">{Math.round((r.confidence || 0) * 100)}% conf.</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
