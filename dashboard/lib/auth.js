// Server-side identity verification for Vercel functions (Block A — RBAC).
//
// The dashboard authenticates with Firebase Auth (email/password, free on
// the Spark plan — see docs/DECISIONS.md Block A section for the pricing
// check). Every API route that represents a decision (today: only
// api/recommendations/decide.js) must call requireRole() instead of
// trusting a client-supplied "decidedBy" string the way it did before —
// see docs/DECISIONS.md for why this replaces the old free-text field.
//
// Role is read from the Firebase Auth custom claim first (fast, already on
// the verified token, no extra read) and falls back to the mirrored
// users/{uid} Firestore doc if the claim is missing — this covers the
// window between a user being created by scripts/create_user.mjs and the
// claim actually being present on a token the client already cached
// (custom claims only take effect on a token *issued after* the claim was
// set; a client holding a stale token would otherwise be silently denied
// with no explanation).

import { getAuth } from "firebase-admin/auth";
import { db, getApp } from "./firebaseAdmin.js";

class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export { AuthError };

function bearerToken(req) {
  const header = req.headers["authorization"] || req.headers["Authorization"];
  if (!header || !header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim();
}

/**
 * Verifies the request's Firebase ID token and resolves its role.
 * Throws AuthError(401) if missing/invalid, never silently treats an
 * unauthenticated request as any role.
 */
export async function verifyRequest(req) {
  const token = bearerToken(req);
  if (!token) {
    throw new AuthError(401, "Missing Authorization: Bearer <Firebase ID token> header");
  }

  let decoded;
  try {
    // Block A had a real bug here, only surfaced by this project's first
    // genuine cold-start call to decide.js against a real deployment
    // (docs/DECISIONS.md §14): getAuth() with no app argument resolves the
    // SDK's own default app, which is only ever initialized inside
    // firebaseAdmin.js's db() -- and verifyRequest() calls getAuth() BEFORE
    // it ever calls db() (db() only runs conditionally, below, if the role
    // claim is missing). On a cold invocation where auth verification is
    // the first Firebase-touching code to run, no app existed yet. Passing
    // the shared getApp() explicitly removes the ordering dependency.
    decoded = await getAuth(getApp()).verifyIdToken(token);
  } catch (err) {
    throw new AuthError(401, `Invalid or expired ID token: ${err.message}`);
  }

  let role = decoded.role || null;
  let districtId = decoded.district_id || null;
  let facilityId = decoded.facility_id || null;

  if (!role) {
    // Custom claim not present on this token yet — fall back to the
    // mirrored Firestore doc (see module comment). This makes the system
    // correct even when it's briefly not the fastest path.
    const snap = await db().collection("users").doc(decoded.uid).get();
    if (snap.exists) {
      const data = snap.data();
      role = data.role || null;
      districtId = data.district_id || districtId;
      facilityId = data.facility_id || facilityId;
    }
  }

  if (!role) {
    throw new AuthError(403, "Authenticated user has no role assigned — contact a district administrator.");
  }

  return {
    uid: decoded.uid,
    email: decoded.email || null,
    role,
    districtId,
    facilityId,
  };
}

/** Verifies the request and throws AuthError(403) unless the resolved role is in `allowed`. */
export async function requireRole(req, allowed) {
  const identity = await verifyRequest(req);
  if (!allowed.includes(identity.role)) {
    throw new AuthError(403, `Role "${identity.role}" is not permitted to perform this action (requires one of: ${allowed.join(", ")}).`);
  }
  return identity;
}
