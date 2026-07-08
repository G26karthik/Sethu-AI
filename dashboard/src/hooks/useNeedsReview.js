import { useEffect, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { db } from "../firebaseClient.js";

/** Low-confidence extractions flagged for manual review (never silently
 * auto-accepted — ARCHITECTURE.md section 6).
 *
 * Block F.5 (docs/DECISIONS.md §13) — optional `districtId` param, same
 * contract as the other district-office hooks: adds a
 * `where("district_id", "==", districtId)` clause when provided (truthy),
 * unchanged when omitted/null. Note: some `raw_reports` docs can have
 * `district_id: null` (Block F.1 — a report whose facility resolution
 * failed genuinely has no known district yet, see intakePipeline.js's
 * commitExtractionFailure()); those reports are correctly excluded from a
 * district_approver's scoped view (there is nothing to scope them TO yet)
 * but remain visible to an auditor's unscoped view — a real, disclosed
 * consequence of that null being a genuine "unknown," not an oversight. */
export function useNeedsReview(districtId = null) {
  const [reports, setReports] = useState([]);

  useEffect(() => {
    const q = districtId
      ? query(
          collection(db, "raw_reports"),
          where("needs_review", "==", true),
          where("district_id", "==", districtId),
          orderBy("timestamp", "desc"),
          limit(5)
        )
      : query(
          collection(db, "raw_reports"),
          where("needs_review", "==", true),
          orderBy("timestamp", "desc"),
          limit(5)
        );
    const unsub = onSnapshot(
      q,
      (snap) => setReports(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => console.error("needs-review listener error", err)
    );
    return unsub;
  }, [districtId]);

  return reports;
}
