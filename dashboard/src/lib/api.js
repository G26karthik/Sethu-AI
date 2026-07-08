import { getIdToken } from "../hooks/useAuth.js";
import { enqueueAction, QueuedOfflineError } from "./offlineQueue.js";

export { QueuedOfflineError };

/** A real response FROM our own API (the server was reached and said no) —
 * distinct from a network-layer failure, so callers/replay logic never
 * confuse "the server rejected this" with "we couldn't reach the server."
 * See docs/DECISIONS.md section 12.4. */
export class HttpStatusError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "HttpStatusError";
    this.status = status;
  }
}

/**
 * @param {string} url
 * @param {object} body
 * @param {object} [options]
 * @param {boolean} [options.auth] - attach a Firebase ID token.
 * @param {boolean} [options.queueable] - Block E.2: if fetch() itself fails
 *   (a network-layer error, never a real HTTP status from our API — see
 *   below), queue this request locally instead of throwing it away, and
 *   throw QueuedOfflineError so the caller can show a "queued" message
 *   instead of a generic failure.
 * @param {{type:string, description:string}} [options.queueMeta] - human-
 *   readable context stored alongside the queued action, used to build
 *   toast text at replay time (dashboard/src/hooks/useOfflineQueue.js),
 *   since the live `rec`/`dispatch` object that produced this call may not
 *   still be in scope by the time it replays (e.g. after a page reload).
 */
async function postJson(url, body, { auth = false, queueable = false, queueMeta = null } = {}) {
  const headers = { "content-type": "application/json" };
  if (auth) {
    const token = await getIdToken();
    if (!token) throw new Error("You must be signed in to do this.");
    headers.authorization = `Bearer ${token}`;
  }

  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body || {}),
    });
  } catch (networkErr) {
    // fetch() rejects ONLY on a real network-layer failure (DNS, connection
    // refused, offline, timeout, CORS) — it never rejects on an HTTP error
    // status, which is handled separately below via res.ok. This is why
    // queueing is keyed off the fetch() rejection itself rather than
    // navigator.onLine — the latter is a known-unreliable signal (e.g. it
    // reports "online" behind a captive portal with no real connectivity).
    // See docs/DECISIONS.md section 12.4.
    if (queueable) {
      const entry = await enqueueAction({ url, body, queueMeta });
      throw new QueuedOfflineError(entry);
    }
    throw networkErr;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A real response from our own API saying no (403/404/409/500/...) —
    // never queued/retried. Retrying an identical request against a
    // decision the server has already made would either be pointless (a
    // deterministic rejection) or, worse, risk acting on stale assumptions.
    throw new HttpStatusError(data.error || `Request to ${url} failed (${res.status})`, res.status);
  }
  return data;
}

/**
 * Re-runs a previously queued request (dashboard/src/hooks/useOfflineQueue.js)
 * with a FRESH auth token fetched at replay time, not one captured when the
 * action was queued — bearer tokens are deliberately never written to
 * IndexedDB. `queueable` is false here on purpose: if THIS attempt also
 * fails at the network layer, the caller (useOfflineQueue) decides whether
 * to leave the item queued for the next attempt — re-queueing a queued
 * replay here would double the bookkeeping for no benefit.
 */
export function replayQueuedRequest(url, body) {
  return postJson(url, body, { auth: true, queueable: false });
}

export function simulateNewReport() {
  // Block E.2 (docs/DECISIONS.md section 12.4) — deliberately NOT queueable.
  // This is the dashboard's dev/demo convenience button, not a real
  // operational action with a consequence worth preserving across a
  // connectivity gap: it only synthesizes a fake WhatsApp message for the
  // demo, and if it fails offline, the presenter can just click it again
  // once back online with zero real-world cost. Queueing it would also be
  // actively confusing during a live demo (a "queued" simulate firing later,
  // unprompted, after reconnecting).
  return postJson("/api/dev/simulate", {});
}

// Block A — RBAC: the server verifies the caller's identity/role from the
// bearer token itself (dashboard/lib/auth.js) — it no longer trusts a
// client-supplied "decidedBy" string. See docs/DECISIONS.md, Block A.
//
// Block C.3 — `modifiedQty` is optional and only meaningful for
// decision === "approve" (a district_approver adjusting qty before
// approving); omit it (or pass the unchanged rec.qty) for approved-as-is.
//
// Block E.2 — queueable: true. `description` is optional human-readable
// context (built by the caller, which still has the live `rec` object in
// scope) used for toast text if this ends up queued and replayed later.
export function decideRecommendation(recommendationId, decision, modifiedQty, description) {
  const body = { recommendationId, decision };
  if (modifiedQty !== undefined && modifiedQty !== null) {
    body.modifiedQty = modifiedQty;
  }
  return postJson("/api/recommendations/decide", body, {
    auth: true,
    queueable: true,
    queueMeta: {
      type: "decideRecommendation",
      description: description || `${decision === "approve" ? "Approve" : "Reject"} recommendation ${recommendationId}`,
    },
  });
}

// Block D.2 — UI channel for delivery confirmation. Only a facility_reporter
// may call this, and only for a dispatch addressed to their own facility
// (enforced server-side in dashboard/api/dispatches/confirm.js, not just in
// the UI).
//
// Block E.2 — queueable: true, same reasoning as decideRecommendation above.
export function confirmDispatchDelivery(dispatchId, description) {
  return postJson("/api/dispatches/confirm", { dispatchId }, {
    auth: true,
    queueable: true,
    queueMeta: {
      type: "confirmDispatchDelivery",
      description: description || `Confirm delivery for dispatch ${dispatchId}`,
    },
  });
}
