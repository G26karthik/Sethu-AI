// Recommendation outcome logging (Block C.3 — ULTIMATE-VISION.md Pillar 3:
// "Every recommendation's outcome — approved-as-is, modified, or rejected —
// is logged and fed back into model evaluation.").
//
// Why this collection exists, separately from `recommendations` and
// `audit_log`: docs/GAP-ANALYSIS.md's Pillar 3 table calls out that
// `recommendations` docs are mutated in place (decide.js: tx.update(recRef,
// {status: "approved", ...})) — the original recommendation and its outcome
// share one mutable document, and there was no "modified" outcome at all.
// `audit_log` already records the recommendation.approved/rejected events
// (docs/DECISIONS.md section 8.4) but its `after` field is a generic
// before/after diff, not a stable, self-contained, eval-ready record — a
// future model-evaluation pass over `recommendation_outcomes` shouldn't
// need to join back to a `recommendations` doc that may have since been
// mutated again or deleted. `recommendation_outcomes` is one append-only
// doc per decided recommendation, written in the SAME transaction as the
// approve/reject decision (same atomicity guarantee audit_log already
// gets — see auditLogInTransaction in dashboard/lib/auditLog.js).
//
// This file is JS-only, unlike dashboard/lib/auditLog.js's schema, which is
// duplicated into forecast.py/allocate.py because Vercel packages Python
// functions independently (see the note at the top of those files). No
// Python agent writes a recommendation_outcomes entry — only decide.js
// does, and it's a plain Node Vercel function that can import this file
// directly, so there is no packaging constraint forcing duplication here.
// A tiny, dependency-free schema+validator is still worth having (same
// "don't silently write a malformed document" discipline as audit_log),
// but it is NOT wired into scripts/verify_audit_schema_sync.mjs — that
// script's job is specifically to catch drift across three *duplicated*
// copies of the SAME schema, which doesn't apply here since there's only
// one copy. See docs/DECISIONS.md section 10.3 for this judgment call,
// disclosed rather than silently decided.

import { db, FieldValue } from "./firebaseAdmin.js";
import { validateAgainstSchema } from "./auditLog.js";

export const OUTCOME_APPROVED_AS_IS = "approved_as_is";
export const OUTCOME_MODIFIED = "modified";
export const OUTCOME_REJECTED = "rejected";

export const RECOMMENDATION_OUTCOME_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "recommendation_id",
    "outcome_type",
    "original_qty",
    "final_qty",
    "item",
    "from_facility",
    "to_facility",
    "method",
    "decided_by_uid",
    "decided_by_role",
    "district_id",
  ],
  properties: {
    recommendation_id: { type: "string", minLength: 1 },
    outcome_type: { type: "string", minLength: 1 },
    original_qty: { type: "number" },
    final_qty: { type: ["number", "null"] },
    item: { type: "string", minLength: 1 },
    from_facility: { type: "string", minLength: 1 },
    to_facility: { type: "string", minLength: 1 },
    // The forecast/allocation method that produced the ORIGINAL
    // recommendation (e.g. "transportation_lp_v2", "greedy_fallback_v2") —
    // captured here so a future eval pass doesn't need to re-join against
    // the recommendations doc to know how the suggestion was generated.
    method: { type: ["string", "null"] },
    decided_by_uid: { type: ["string", "null"] },
    decided_by_role: { type: ["string", "null"] },
    // Block F.1 — sourced from the recommendation's own district_id, same
    // as every other field on this record (context.*).
    district_id: { type: ["string", "null"] },
  },
};

/**
 * @param {object} args
 * @param {string} args.recommendationId
 * @param {"approved_as_is"|"modified"|"rejected"} args.outcomeType
 * @param {number} args.originalQty - the recommendation's original `qty`.
 * @param {number|null} args.finalQty - the qty actually approved (equal to
 *   originalQty for approved_as_is, different for modified, null for rejected).
 * @param {{item:string, from_facility:string, to_facility:string, method:string|null, district_id?:string|null}} args.context
 * @param {{uid:string|null, role:string|null}} args.decidedBy
 */
export function buildRecommendationOutcomeEntry({
  recommendationId,
  outcomeType,
  originalQty,
  finalQty,
  context,
  decidedBy,
}) {
  if (!recommendationId || !outcomeType || !context) {
    throw new Error(
      "buildRecommendationOutcomeEntry requires recommendationId, outcomeType, and context"
    );
  }
  const shape = {
    recommendation_id: recommendationId,
    outcome_type: outcomeType,
    original_qty: originalQty,
    final_qty: finalQty,
    item: context.item,
    from_facility: context.from_facility,
    to_facility: context.to_facility,
    method: context.method ?? null,
    decided_by_uid: decidedBy?.uid ?? null,
    decided_by_role: decidedBy?.role ?? null,
    // Block F.1 — sourced from the recommendation's own district_id (the
    // caller already has the recommendation doc in scope as `rec`/`before`).
    district_id: context.district_id ?? null,
  };
  const errors = validateAgainstSchema(RECOMMENDATION_OUTCOME_SCHEMA, shape);
  if (errors.length) {
    throw new Error(
      `buildRecommendationOutcomeEntry: entry does not match RECOMMENDATION_OUTCOME_SCHEMA: ${errors.join("; ")}`
    );
  }
  return { ...shape, decided_at: FieldValue.serverTimestamp() };
}

/** Queued onto an existing transaction so the decision and its outcome record commit atomically. */
export function writeRecommendationOutcomeInTransaction(tx, entry) {
  const ref = db().collection("recommendation_outcomes").doc();
  tx.set(ref, buildRecommendationOutcomeEntry(entry));
  return ref.id;
}
