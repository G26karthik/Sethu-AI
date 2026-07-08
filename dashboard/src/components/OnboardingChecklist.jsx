// Block F.8 — in-app onboarding checklist for facility_reporter, computed
// entirely from data FacilityReporterView.jsx already has in scope. Zero new
// Firestore reads, zero new backend state, zero new schema/rules/audit-log
// entries — a deliberate scope cut vs. a multi-step wizard with persisted
// server-side progress, per docs/DECISIONS.md §13.1.
//
// Content is English-only for this pass. Same caveat this repo's canned
// WhatsApp replies already carry (dashboard/lib/intakePipeline.js's
// THANKS_MESSAGES/REVIEW_MESSAGES comment, and gemini.js's
// restatement_native/confirm_question_native prompt): Telugu/Hindi copy
// needs native-speaker review before being added, not just a mechanical
// translation. See docs/DECISIONS.md §13.1.
import { useEffect, useState } from "react";

function dismissKey(facilityId) {
  return `setu-onboarding-dismissed-${facilityId}`;
}

// Deliberately NOT included: a "delivery confirmed" item. There is no
// existing signal for this on data FacilityReporterView.jsx already fetches
// (dispatches[].status covers deliveries a facility RECEIVES, not ones it
// SENT and might want a first-onboarding "you dispatched something" moment
// for) — adding one would mean a new query, which is out of scope. See
// docs/DECISIONS.md §13.1 for this cut, disclosed rather than silently
// omitted.
function buildItems(facility, reports) {
  const hasConfirmedReport = reports.some((r) => r.confirmed === true);
  return [
    {
      key: "facility_loaded",
      label: "Your facility is set up",
      done: Boolean(facility),
    },
    {
      key: "first_report",
      label: "Send your first stock report via WhatsApp",
      done: reports.length > 0,
    },
    {
      key: "confirm_report",
      label: "Confirm a report when asked",
      done: hasConfirmedReport,
    },
  ];
}

export default function OnboardingChecklist({ role, facilityId, facility, reports }) {
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    if (!facilityId) return;
    setHidden(window.localStorage.getItem(dismissKey(facilityId)) === "true");
  }, [facilityId]);

  // Out of scope: onboarding content for district_approver/auditor —
  // Ultimate_Vision.md Pillar 7 names "new facility staff" specifically.
  if (role !== "facility_reporter") return null;
  if (hidden) return null;

  const items = buildItems(facility, reports);
  const doneCount = items.filter((i) => i.done).length;

  function handleDismiss() {
    window.localStorage.setItem(dismissKey(facilityId), "true");
    setHidden(true);
  }

  return (
    <div className="panel" style={{ marginBottom: 20, maxWidth: 480 }}>
      <div className="panel-title">
        Getting started
        <span className="count">
          {doneCount}/{items.length}
        </span>
      </div>
      {items.map((item) => (
        <div className="review-row" key={item.key}>
          <span className="rr-text">
            {item.done ? "✓" : "○"} {item.label}
          </span>
        </div>
      ))}
      <button className="btn btn-ghost" style={{ marginTop: 14 }} onClick={handleDismiss}>
        Dismiss
      </button>
    </div>
  );
}
