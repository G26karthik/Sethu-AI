// The one endpoint that is allowed to move stock between facilities — and
// only in response to an explicit human click. This is the trust boundary
// described in PRD.md section 4 and ARCHITECTURE.md section 6: nothing in
// this codebase auto-approves a recommendation, ever.

import { Timestamp } from "firebase-admin/firestore";
import { db, FieldValue } from "../../lib/firebaseAdmin.js";
import { sendWhatsAppMessage } from "../../lib/twilioClient.js";
import { sendJson, methodNotAllowed } from "../../lib/httpUtil.js";
import { requireRole, AuthError } from "../../lib/auth.js";
import { auditLogInTransaction, writeAuditLog } from "../../lib/auditLog.js";
import {
  writeRecommendationOutcomeInTransaction,
  OUTCOME_APPROVED_AS_IS,
  OUTCOME_MODIFIED,
  OUTCOME_REJECTED,
} from "../../lib/recommendationOutcomes.js";
import { createDispatchInTransaction, computeEtaHours } from "../../lib/dispatches.js";
import { ROLE_DISTRICT_APPROVER } from "../../lib/domain/roles.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);

  // Block A — RBAC: approving/rejecting a recommendation is exactly the
  // kind of decision this brief calls out by name ("no ... automated
  // action ... without an explicit human approval"). The human doing the
  // approving must be a real, authenticated district_approver — not a
  // free-text string the client sends (see docs/DECISIONS.md, Block A, for
  // why this replaces the old `decidedBy` request-body field).
  let identity;
  try {
    identity = await requireRole(req, [ROLE_DISTRICT_APPROVER]);
  } catch (err) {
    if (err instanceof AuthError) return sendJson(res, err.status, { error: err.message });
    throw err;
  }
  const actor = { uid: identity.uid, role: identity.role, label: identity.email || identity.uid };

  const { recommendationId, decision, modifiedQty } = req.body || {};
  if (!recommendationId || !["approve", "reject"].includes(decision)) {
    return sendJson(res, 400, {
      error: 'Body must include { recommendationId, decision: "approve"|"reject" }',
    });
  }

  // Block C.3 — a district_approver may adjust the transfer qty before
  // approving (ULTIMATE-VISION.md Pillar 3: "approved-as-is, modified, or
  // rejected"). `modifiedQty` is only meaningful for decision === "approve";
  // sending it alongside "reject" is a client error, not silently ignored.
  let requestedQty = null;
  if (modifiedQty !== undefined && modifiedQty !== null) {
    if (decision !== "approve") {
      return sendJson(res, 400, { error: "modifiedQty is only valid with decision: \"approve\"" });
    }
    const parsed = Number(modifiedQty);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return sendJson(res, 400, { error: "modifiedQty must be a positive number" });
    }
    requestedQty = Math.round(parsed);
  }

  const recRef = db().collection("recommendations").doc(recommendationId);

  try {
    if (decision === "reject") {
      const result = await db().runTransaction(async (tx) => {
        const snap = await tx.get(recRef);
        if (!snap.exists) throw new HttpError(404, "Recommendation not found");
        const before = snap.data();
        // Block F.4 (docs/DECISIONS.md §13) — real server-side enforcement,
        // not just a firestore.rules mirror. This endpoint runs entirely
        // through the Admin SDK, which BYPASSES firestore.rules — so
        // F.3's district_approver rules-scoping alone would NOT stop a
        // cross-district approve/reject attempt against a guessed or
        // enumerated recommendationId. Every caller of this endpoint is a
        // district_approver (the only role requireRole() allows above — no
        // auditor branch to exempt here, since auditors cannot call this
        // endpoint at all), so the check applies unconditionally. Mirrors
        // confirm.js's existing to_facility-ownership HttpError(403) pattern
        // exactly.
        if (before.district_id != null && before.district_id !== identity.districtId) {
          throw new HttpError(403, "You may only decide on recommendations in your own district.");
        }
        if (before.status !== "pending") {
          return { alreadyDecided: true, recommendation: before };
        }
        tx.update(recRef, {
          status: "rejected",
          decided_at: FieldValue.serverTimestamp(),
          decided_by: actor.label,
          decided_by_uid: actor.uid,
        });
        auditLogInTransaction(tx, {
          eventType: "recommendation.rejected",
          entityType: "recommendations",
          entityId: recRef.id,
          actor,
          before: { status: before.status },
          after: { status: "rejected" },
          metadata: { from_facility: before.from_facility, to_facility: before.to_facility, item: before.item, qty: before.qty },
        });
        writeRecommendationOutcomeInTransaction(tx, {
          recommendationId: recRef.id,
          outcomeType: OUTCOME_REJECTED,
          originalQty: before.qty,
          finalQty: null,
          context: {
            item: before.item,
            from_facility: before.from_facility,
            to_facility: before.to_facility,
            method: before.method ?? null,
            district_id: before.district_id ?? null,
          },
          decidedBy: { uid: actor.uid, role: actor.role },
        });
        return { alreadyDecided: false };
      });
      return sendJson(res, 200, { ok: true, status: "rejected", ...result });
    }

    // decision === "approve"
    //
    // Block D.1 — the ETA is now generated exactly ONCE per approval (here,
    // before the transaction), persisted on the new `dispatches` doc created
    // inside approveTransaction() below, and reused as-is by
    // notifyBothFacilities()'s message text — pre-Block-D, this same
    // "4 + random(8) hours" number was generated a SECOND, independent time
    // inside notifyBothFacilities() purely for the notification's wording,
    // never persisted, and not necessarily equal to any number attached to a
    // record (there was no record). See docs/DECISIONS.md §11.1.
    const etaHours = computeEtaHours();
    const { recommendation, fromFacility, toFacility, dispatchId } = await approveTransaction(
      recRef,
      actor,
      requestedQty,
      etaHours,
      identity
    );

    const notifications = await notifyBothFacilities({ recommendation, fromFacility, toFacility, etaHours });

    return sendJson(res, 200, { ok: true, status: "approved", recommendation, notifications, dispatchId });
  } catch (err) {
    const status = err.status || 500;
    console.error("decide error", err);
    return sendJson(res, status, { error: err.message });
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function approveTransaction(recRef, actor, requestedQty, etaHours, identity) {
  return db().runTransaction(async (tx) => {
    const recSnap = await tx.get(recRef);
    if (!recSnap.exists) throw new HttpError(404, "Recommendation not found");
    const rec = recSnap.data();
    // Block F.4 (docs/DECISIONS.md §13) — same real server-side enforcement
    // as the reject branch above (see that block's comment for the full
    // rationale: Admin SDK writes bypass firestore.rules entirely, so F.3's
    // rules-level scoping alone would not stop this).
    if (rec.district_id != null && rec.district_id !== identity.districtId) {
      throw new HttpError(403, "You may only decide on recommendations in your own district.");
    }
    if (rec.status !== "pending") {
      throw new HttpError(409, `Recommendation already ${rec.status}`);
    }

    // Block C.3 — a district_approver may approve a different qty than the
    // one the Allocation Agent proposed. `qty` below is the number actually
    // used for every stock-transfer calculation from this point forward;
    // `rec.qty` is preserved as the untouched original ask for the outcome
    // record. A modification is still a human-approved action, never an
    // automatic one — this never runs without an explicit approve click.
    const qty = requestedQty != null && requestedQty !== rec.qty ? requestedQty : rec.qty;
    const outcomeType = requestedQty != null && requestedQty !== rec.qty ? OUTCOME_MODIFIED : OUTCOME_APPROVED_AS_IS;

    const fromRef = db().collection("facilities").doc(rec.from_facility);
    const toRef = db().collection("facilities").doc(rec.to_facility);
    // Contact numbers live in a stricter-access subcollection (Block A —
    // see firestore.rules and docs/GAP-ANALYSIS.md's Pillar 5 flag);
    // reading them here is safe because the Admin SDK bypasses rules, same
    // as every other write in this transaction.
    const fromContactRef = fromRef.collection("private").doc("contact");
    const toContactRef = toRef.collection("private").doc("contact");
    const [fromSnap, toSnap, fromContactSnap, toContactSnap] = await Promise.all([
      tx.get(fromRef),
      tx.get(toRef),
      tx.get(fromContactRef),
      tx.get(toContactRef),
    ]);
    if (!fromSnap.exists || !toSnap.exists) {
      throw new HttpError(404, "Source or destination facility not found");
    }
    const fromData = fromSnap.data();
    const toData = toSnap.data();

    const fromItems = { ...(fromData.items || {}) };
    const toItems = { ...(toData.items || {}) };
    const fromLevel = fromItems[rec.item]?.level ?? 0;
    const toLevel = toItems[rec.item]?.level ?? 0;

    if (fromLevel < qty * 0.15) {
      // Sanity guard: our "level" is a 0-100 index, not literal units, so we
      // don't hard-block on qty directly — but a source that's already
      // critical for this item shouldn't be depleted further.
      throw new HttpError(409, `${rec.from_facility} no longer has enough ${rec.item} to fulfill this transfer`);
    }

    const newFromLevel = Math.max(5, fromLevel - 12);
    const newToLevel = Math.min(100, toLevel + Math.round(qty * 1.3));

    fromItems[rec.item] = { ...(fromItems[rec.item] || {}), level: newFromLevel, updated_at: FieldValue.serverTimestamp() };
    toItems[rec.item] = { ...(toItems[rec.item] || {}), level: newToLevel, updated_at: FieldValue.serverTimestamp() };

    tx.update(fromRef, { items: fromItems, stock_index: recomputeIndex(fromItems), updated_at: FieldValue.serverTimestamp() });
    tx.update(toRef, { items: toItems, stock_index: recomputeIndex(toItems), updated_at: FieldValue.serverTimestamp() });
    tx.update(recRef, {
      status: "approved",
      decided_at: FieldValue.serverTimestamp(),
      decided_by: actor.label,
      decided_by_uid: actor.uid,
      // qty now reflects what was actually approved/transferred, not
      // necessarily the Allocation Agent's original ask — original_qty
      // preserves that ask so the mutated doc doesn't lose it entirely,
      // but recommendation_outcomes (below) is the authoritative,
      // never-mutated-again record of both numbers (Block C.3).
      qty,
      original_qty: rec.qty,
    });
    auditLogInTransaction(tx, {
      eventType: "recommendation.approved",
      entityType: "recommendations",
      entityId: recRef.id,
      actor,
      before: { status: rec.status, from_level: fromLevel, to_level: toLevel },
      after: { status: "approved", from_level: newFromLevel, to_level: newToLevel },
      metadata: { from_facility: rec.from_facility, to_facility: rec.to_facility, item: rec.item, qty, original_qty: rec.qty, rationale: rec.rationale },
    });
    writeRecommendationOutcomeInTransaction(tx, {
      recommendationId: recRef.id,
      outcomeType,
      originalQty: rec.qty,
      finalQty: qty,
      context: {
        item: rec.item,
        from_facility: rec.from_facility,
        to_facility: rec.to_facility,
        method: rec.method ?? null,
        district_id: rec.district_id ?? null,
      },
      decidedBy: { uid: actor.uid, role: actor.role },
    });

    // Block D.1 — a named dispatch/logistics record, created as part of this
    // SAME approval transaction (never a separate, autonomous trigger — the
    // human approval click that runs this transaction is still the only
    // thing that ever creates a dispatch). Stock above has already moved
    // synchronously, exactly as it did before Block D — see docs/DECISIONS.md
    // §11.1 for why that demo-visible behavior was deliberately kept, and
    // why `dispatches` is an ADDITIONAL layer of truth about physical
    // delivery, not a gate on when the stock numbers above take effect.
    const expectedArrivalAt = Timestamp.fromMillis(Date.now() + etaHours * 60 * 60 * 1000);
    const dispatchRef = createDispatchInTransaction(tx, {
      recommendationId: recRef.id,
      fromFacility: rec.from_facility,
      toFacility: rec.to_facility,
      item: rec.item,
      qty,
      expectedArrivalAt,
      etaHours,
      // Block F.1 — sourced from the recommendation being approved (already
      // in scope as `rec`), not re-derived.
      districtId: rec.district_id ?? null,
    });

    return {
      recommendation: { ...rec, id: recRef.id, status: "approved", qty, original_qty: rec.qty },
      fromFacility: { id: rec.from_facility, name: fromData.name, whatsapp_number: fromContactSnap.data()?.whatsapp_number || null },
      toFacility: { id: rec.to_facility, name: toData.name, whatsapp_number: toContactSnap.data()?.whatsapp_number || null },
      dispatchId: dispatchRef.id,
    };
  });
}

function recomputeIndex(items) {
  const levels = Object.values(items).map((i) => i.level).filter((v) => typeof v === "number");
  return levels.length ? Math.round(levels.reduce((a, b) => a + b, 0) / levels.length) : null;
}

async function notifyBothFacilities({ recommendation, fromFacility, toFacility, etaHours }) {
  const results = [];

  const toResult = await sendWhatsAppMessage({
    to: toFacility.whatsapp_number,
    body: `Setu: ${recommendation.qty} units of ${recommendation.item} approved for transfer from ${fromFacility.name}. Expected arrival in ~${etaHours}h.`,
  });
  await logNotification({ recommendation, facility: toFacility, direction: "destination", result: toResult });
  results.push({ facility: toFacility.id, direction: "destination", ...toResult });

  const fromResult = await sendWhatsAppMessage({
    to: fromFacility.whatsapp_number,
    body: `Setu: please prepare ${recommendation.qty} units of ${recommendation.item} for transfer to ${toFacility.name}. District office has approved this transfer.`,
  });
  await logNotification({ recommendation, facility: fromFacility, direction: "source", result: fromResult });
  results.push({ facility: fromFacility.id, direction: "source", ...fromResult });

  return results;
}

async function logNotification({ recommendation, facility, direction, result }) {
  await db().collection("notifications").add({
    recommendation_id: recommendation.id,
    to_facility_id: facility.id,
    direction,
    channel: "whatsapp",
    delivery_status: result.status,
    twilio_sid: result.sid || null,
    error: result.error || null,
    // Block F.1 — sourced from the recommendation that triggered this
    // notification (approveTransaction() returns the full recommendation
    // doc, which carries district_id since Block F.1's allocate.py change).
    district_id: recommendation.district_id ?? null,
    sent_at: FieldValue.serverTimestamp(),
  });
}
