// ABDM Health Facility Registry (HFR) resolution — ULTIMATE-VISION.md Pillar 1.
//
// Real sandbox endpoint (verified against public ABDM sandbox documentation
// at the time of writing): POST https://facilitysbx.abdm.gov.in/FacilityManagement/v1.5/facility/search
// with a bearer session token obtained by registering an application on
// the ABDM sandbox portal (https://sandbox.abdm.gov.in) to get a
// Client ID/Client Secret, then exchanging those for a session token via
// ABDM's gateway session API. Registration requires a human to sign up
// through a web form — there is no unauthenticated or API-only path to
// get sandbox credentials, exactly the same shape of constraint
// docs/SETUP.md already documents for Twilio and Gemini.
//
// **What we actually have right now:** no ABDM sandbox Client ID/Secret.
// This module is the real integration point (not a stub that pretends to
// call an API) — if HFR_SANDBOX_CLIENT_ID / HFR_SANDBOX_CLIENT_SECRET are
// ever set, resolveHfrId() will attempt the session exchange and search
// call for real. Until then, every facility gets an explicit, visibly
// flagged stand-in status instead of a fabricated ID — see
// docs/DECISIONS.md, Block A, for the full disclosure.

const SESSION_URL = "https://dev.abdm.gov.in/gateway/v1/sessions";
const SEARCH_URL = "https://facilitysbx.abdm.gov.in/FacilityManagement/v1.5/facility/search";

let cachedToken = null;
let cachedTokenExpiresAt = 0;

function hasCredentials() {
  return Boolean(process.env.HFR_SANDBOX_CLIENT_ID && process.env.HFR_SANDBOX_CLIENT_SECRET);
}

async function getSessionToken() {
  if (cachedToken && Date.now() < cachedTokenExpiresAt) return cachedToken;
  const res = await fetch(SESSION_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      clientId: process.env.HFR_SANDBOX_CLIENT_ID,
      clientSecret: process.env.HFR_SANDBOX_CLIENT_SECRET,
      grantType: "client_credentials",
    }),
  });
  if (!res.ok) {
    throw new Error(`ABDM sandbox session exchange failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  cachedToken = data.accessToken;
  // ABDM session tokens are short-lived; refresh a little early rather than exactly on expiry.
  cachedTokenExpiresAt = Date.now() + (Number(data.expiresIn || 300) - 30) * 1000;
  return cachedToken;
}

/**
 * @param {{name:string, stateLGDCode?:string, districtLGDCode?:string, pincode?:string}} facility
 * @returns {Promise<{status:"resolved"|"no_match"|"sandbox_unavailable"|"not_configured", hfr_id:string|null, raw?:object, error?:string}>}
 */
export async function resolveHfrId(facility) {
  if (!hasCredentials()) {
    return {
      status: "not_configured",
      hfr_id: null,
      reason:
        "HFR_SANDBOX_CLIENT_ID/HFR_SANDBOX_CLIENT_SECRET are not set. Registering for ABDM sandbox access " +
        "requires a human to sign up at https://sandbox.abdm.gov.in — see docs/SETUP.md.",
    };
  }
  try {
    const token = await getSessionToken();
    const res = await fetch(SEARCH_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        facilityName: facility.name,
        stateLGDCode: facility.stateLGDCode || "",
        districtLGDCode: facility.districtLGDCode || "",
        pincode: facility.pincode || "",
        page: 1,
        resultsPerPage: 5,
      }),
    });
    if (!res.ok) {
      return { status: "sandbox_unavailable", hfr_id: null, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const match = Array.isArray(data.facilities) ? data.facilities[0] : null;
    if (!match) return { status: "no_match", hfr_id: null, raw: data };
    return { status: "resolved", hfr_id: match.facilityId || match.facility_id || null, raw: match };
  } catch (err) {
    return { status: "sandbox_unavailable", hfr_id: null, error: err.message };
  }
}

/**
 * Deterministic, clearly-flagged internal fallback ID — used for every
 * facility until resolveHfrId() returns "resolved". Never confused with a
 * real HFR ID: real ones are opaque 12-character ABDM-issued strings, this
 * one is prefixed and human-readable on purpose.
 */
export function internalFallbackHfrId(facilityCode) {
  return `INTERNAL-PENDING-HFR:${facilityCode}`;
}
