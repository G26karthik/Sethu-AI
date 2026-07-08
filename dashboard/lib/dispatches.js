// Block D.1/D.2/D.3 — the dispatch/logistics record (ULTIMATE-VISION.md
// Pillar 4: "the loop doesn't end at 'approved'").
//
// Why this collection exists: docs/GAP-ANALYSIS.md's Pillar 4 table found
// that decide.js's approveTransaction() moved stock instantly and
// synchronously the moment "approve" was clicked, with no "in transit"
// state anywhere in the data model, and an etaHours value that existed only
// for the WhatsApp notification's wording — never persisted, never a real
// window, not attached to any record. `dispatches` is a real, queryable
// record of that window: one document per approved recommendation, created
// in the SAME transaction as the approval (dashboard/api/recommendations/
// decide.js), tracking three states — in_transit / delivered / escalated.
//
// See docs/DECISIONS.md §11.1 for the disclosed judgment call this file's
// design depends on: stock still moves at approval time (unchanged
// demo-visible behavior), and this collection is an ADDITIONAL layer of
// truth about physical delivery, not a gate on when stock numbers update.
// "confirmed" here means "the receiving facility acknowledged physical
// arrival," not "stock became available" — those two events already became
// the same moment at approval time, and this file does not change that.
//
// JS-only, same reasoning dashboard/lib/recommendationOutcomes.js already
// documents for itself: only decide.js (Node), dashboard/api/dispatches/
// confirm.js (Node), dashboard/api/cron/escalate-overdue-dispatches.js
// (Node), and dashboard/lib/intakePipeline.js (Node) ever touch this
// collection — no Python agent does — so there is no Vercel
// cross-language packaging constraint forcing a second, duplicated schema
// copy the way audit_log's is. See schemas/dispatch-entry.schema.json for a
// documentation-only canonical copy, not wired into
// scripts/verify_audit_schema_sync.mjs for the same reason
// recommendation_outcomes' schema isn't (docs/DECISIONS.md §10.3).

import { db, FieldValue } from "./firebaseAdmin.js";
import { validateAgainstSchema, auditLogInTransaction } from "./auditLog.js";

export const DISPATCH_STATUS_IN_TRANSIT = "in_transit";
export const DISPATCH_STATUS_DELIVERED = "delivered";
export const DISPATCH_STATUS_ESCALATED = "escalated";

// Disclosed, not real fleet/logistics data — same category of stand-in as
// allocate.py's ARC_CAPACITY_UNITS_PER_TRIP (docs/DECISIONS.md §10.2). This
// is the same "4 + random(8) hours" window decide.js already generated
// purely for notification wording pre-Block-D; Block D's change is that the
// number is now generated ONCE per approval, persisted on the dispatch
// record, and reused for the notification text instead of being
// regenerated a second time inconsistently.
export function computeEtaHours() {
  return 4 + Math.floor(Math.random() * 8);
}

export const DISPATCH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "recommendation_id",
    "from_facility",
    "to_facility",
    "item",
    "qty",
    "status",
    "expected_arrival_at",
    "eta_hours",
    "confirmed_at",
    "confirmed_by_uid",
    "confirmed_by_role",
    "confirmed_by_label",
    "district_id",
  ],
  properties: {
    recommendation_id: { type: "string", minLength: 1 },
    from_facility: { type: "string", minLength: 1 },
    to_facility: { type: "string", minLength: 1 },
    item: { type: "string", minLength: 1 },
    qty: { type: "number" },
    status: { type: "string", minLength: 1 },
    // expected_arrival_at is a real Firestore Timestamp instance at
    // validation time (typeof "object"); dispatched_at/escalated_at are
    // server-timestamp sentinels added AFTER validation, same convention as
    // audit_log's recorded_at (dashboard/lib/auditLog.js) and
    // recommendation_outcomes' decided_at — deliberately excluded from this
    // required list because they're not part of the caller-supplied shape.
    expected_arrival_at: { type: "object" },
    eta_hours: { type: "number" },
    confirmed_at: { type: ["object", "null"] },
    confirmed_by_uid: { type: ["string", "null"] },
    confirmed_by_role: { type: ["string", "null"] },
    confirmed_by_label: { type: ["string", "null"] },
    // Block F.1 — sourced from the recommendation being approved (the
    // caller, decide.js, already has the recommendation doc in scope and
    // its district_id after Block F.1's allocate.py change stamps one on
    // every new recommendation).
    district_id: { type: ["string", "null"] },
  },
};

/**
 * @param {object} args
 * @param {string} args.recommendationId
 * @param {string} args.fromFacility
 * @param {string} args.toFacility
 * @param {string} args.item
 * @param {number} args.qty - the qty actually approved (see decide.js §C.3 modifiedQty).
 * @param {import("firebase-admin/firestore").Timestamp} args.expectedArrivalAt
 * @param {number} args.etaHours - the disclosed ETA estimate that produced expectedArrivalAt.
 * @param {string|null} [args.districtId] - sourced from the recommendation being approved.
 */
export function buildDispatchEntry({
  recommendationId,
  fromFacility,
  toFacility,
  item,
  qty,
  expectedArrivalAt,
  etaHours,
  districtId = null,
}) {
  if (!recommendationId || !fromFacility || !toFacility || !item || !qty || !expectedArrivalAt) {
    throw new Error(
      "buildDispatchEntry requires recommendationId, fromFacility, toFacility, item, qty, and expectedArrivalAt"
    );
  }
  const shape = {
    recommendation_id: recommendationId,
    from_facility: fromFacility,
    to_facility: toFacility,
    item,
    qty,
    status: DISPATCH_STATUS_IN_TRANSIT,
    expected_arrival_at: expectedArrivalAt,
    eta_hours: etaHours,
    confirmed_at: null,
    confirmed_by_uid: null,
    confirmed_by_role: null,
    confirmed_by_label: null,
    district_id: districtId,
  };
  const errors = validateAgainstSchema(DISPATCH_SCHEMA, shape);
  if (errors.length) {
    throw new Error(`buildDispatchEntry: entry does not match DISPATCH_SCHEMA: ${errors.join("; ")}`);
  }
  return { ...shape, dispatched_at: FieldValue.serverTimestamp() };
}

/** Queued onto the same transaction as the approval decision (decide.js). */
export function createDispatchInTransaction(tx, entry) {
  const ref = db().collection("dispatches").doc();
  tx.set(ref, buildDispatchEntry(entry));
  return ref;
}

/**
 * Marks a dispatch delivered inside an existing transaction. Caller must
 * have already read `dispatchData` fresh inside the SAME transaction and
 * confirmed `dispatchData.status === DISPATCH_STATUS_IN_TRANSIT` — this
 * function does not re-check, so both call sites (dashboard/api/dispatches/
 * confirm.js and dashboard/lib/intakePipeline.js's WhatsApp path) do that
 * check themselves before calling, so each can produce its own
 * appropriately-worded "already resolved" response instead of a generic
 * thrown error.
 */
export function confirmDispatchDeliveryInTransaction(tx, { dispatchRef, dispatchData, confirmedBy }) {
  tx.update(dispatchRef, {
    status: DISPATCH_STATUS_DELIVERED,
    confirmed_at: FieldValue.serverTimestamp(),
    confirmed_by_uid: confirmedBy?.uid ?? null,
    confirmed_by_role: confirmedBy?.role ?? null,
    confirmed_by_label: confirmedBy?.label ?? null,
  });
  auditLogInTransaction(tx, {
    eventType: "dispatch.delivered",
    entityType: "dispatches",
    entityId: dispatchRef.id,
    actor: {
      uid: confirmedBy?.uid ?? null,
      role: confirmedBy?.role ?? null,
      label: confirmedBy?.label || "unknown",
    },
    before: { status: DISPATCH_STATUS_IN_TRANSIT },
    after: { status: DISPATCH_STATUS_DELIVERED },
    metadata: {
      recommendation_id: dispatchData.recommendation_id,
      from_facility: dispatchData.from_facility,
      to_facility: dispatchData.to_facility,
      item: dispatchData.item,
      qty: dispatchData.qty,
    },
  });
}

/**
 * Block D.2 (WhatsApp channel) — every in_transit dispatch addressed to one
 * facility. Deliberately no orderBy (equality-only filters need no composite
 * Firestore index) — callers only need the count/list to detect ambiguity,
 * not a specific order.
 */
export async function getInTransitDispatchesForFacility(facilityCode) {
  const snap = await db()
    .collection("dispatches")
    .where("to_facility", "==", facilityCode)
    .where("status", "==", DISPATCH_STATUS_IN_TRANSIT)
    .get();
  return snap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() }));
}

/**
 * Block D.2 (WhatsApp channel) — every in_transit dispatch in the system,
 * used only when the reply text doesn't name a facility. Disclosed
 * limitation: because this demo's Twilio Sandbox setup has every real
 * inbound message arrive from the one verified tester number (see
 * docs/SETUP.md), a reply's `from_phone` cannot be reverse-mapped to "which
 * facility is this" the way a production per-facility WhatsApp number could
 * — so an un-facility-coded reply is resolved against every in-transit
 * dispatch in the ENTIRE SYSTEM (not just one district's — this function is
 * deliberately NOT district-scoped, see docs/DECISIONS.md §13/Block F.4:
 * there is no way to know which district an un-coded reply belongs to
 * without already knowing the facility, which is exactly what's unknown
 * here). If more than one exists, the reply is treated as ambiguous and the
 * reporter is asked to name the facility explicitly (see intakePipeline.js's
 * tryHandleDeliveryConfirmation()) rather than guessed. With Block F.2's
 * second district now seeded, this ambiguity set is measurably larger than
 * it was pre-Block-F — a disclosed, accepted consequence, not a silent one.
 */
export async function getAllInTransitDispatches(limitCount = 10) {
  const snap = await db()
    .collection("dispatches")
    .where("status", "==", DISPATCH_STATUS_IN_TRANSIT)
    .limit(limitCount)
    .get();
  return snap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() }));
}
