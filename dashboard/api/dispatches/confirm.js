// Block D.2 — UI channel for delivery confirmation. Only the RECEIVING
// facility's own facility_reporter may confirm one of their own facility's
// in-transit dispatches, and only via an explicit dispatchId in the request
// body — the UI only ever renders a "Confirm received" button next to one
// specific dispatch document (see dashboard/src/components/
// FacilityReporterView.jsx), so there is no ambiguity to resolve here the
// way the WhatsApp channel has to (dashboard/lib/intakePipeline.js's
// tryHandleDeliveryConfirmation()).

import { db } from "../../lib/firebaseAdmin.js";
import { sendJson, methodNotAllowed } from "../../lib/httpUtil.js";
import { requireRole, AuthError } from "../../lib/auth.js";
import { confirmDispatchDeliveryInTransaction, DISPATCH_STATUS_IN_TRANSIT } from "../../lib/dispatches.js";
import { ROLE_FACILITY_REPORTER } from "../../lib/domain/roles.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);

  let identity;
  try {
    identity = await requireRole(req, [ROLE_FACILITY_REPORTER]);
  } catch (err) {
    if (err instanceof AuthError) return sendJson(res, err.status, { error: err.message });
    throw err;
  }

  const { dispatchId } = req.body || {};
  if (!dispatchId) {
    return sendJson(res, 400, { error: "Body must include { dispatchId }" });
  }

  const ref = db().collection("dispatches").doc(dispatchId);

  try {
    const result = await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpError(404, "Dispatch not found");
      const data = snap.data();

      // Structural check, not just a UI convention: a facility_reporter may
      // only confirm a dispatch addressed to THEIR OWN facility, matching
      // the same "resolve unambiguously, never guess" requirement the
      // WhatsApp channel has to solve with keywords — here it's enforced by
      // RBAC identity instead.
      if (data.to_facility !== identity.facilityId) {
        throw new HttpError(403, "You may only confirm deliveries addressed to your own facility.");
      }
      // Block F.4 (docs/DECISIONS.md §13) — same real server-side
      // enforcement as decide.js's district check, added here alongside the
      // existing to_facility check above (same class-hoisting-safe
      // HttpError pattern this file already uses). Only facility_reporter
      // may call this endpoint today (see requireRole() above — no
      // district_approver/auditor branch to exempt), and a facility's own
      // district should always agree with its dispatch's district_id given
      // the to_facility check above already passed — this is defense in
      // depth against a stale/mismatched claim, not expected to ever fire
      // in the current flow, but cheap to have given the Admin SDK bypasses
      // firestore.rules entirely for this endpoint.
      if (data.district_id != null && data.district_id !== identity.districtId) {
        throw new HttpError(403, "You may only confirm deliveries in your own district.");
      }
      if (data.status !== DISPATCH_STATUS_IN_TRANSIT) {
        return { alreadyResolved: true, status: data.status };
      }

      confirmDispatchDeliveryInTransaction(tx, {
        dispatchRef: ref,
        dispatchData: data,
        confirmedBy: { uid: identity.uid, role: identity.role, label: identity.email || identity.uid },
      });
      return { alreadyResolved: false, status: "delivered" };
    });

    return sendJson(res, 200, { ok: true, dispatchId, ...result });
  } catch (err) {
    const status = err.status || 500;
    console.error("dispatch confirm error", err);
    return sendJson(res, status, { error: err.message });
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
