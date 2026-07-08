// Twilio WhatsApp Sandbox glue — inbound signature validation (Intake) and
// outbound confirmations (Notify Agent). See ARCHITECTURE.md sections 3.1
// and 3.5, and docs/SETUP.md for how the Sandbox's one-verified-number
// limitation shapes the demo.

import twilio from "twilio";
import { withRetry } from "./retry.js";

// Block E.1 (docs/DECISIONS.md section 12.2): 3 attempts, 250ms base delay
// doubling (250ms, 500ms). Chosen slightly lower base delay than the other
// Node call sites in this block because an outbound WhatsApp send happens
// synchronously inside decide.js's approve handler, which a district
// approver is watching for a live "approved" response — keeping the
// worst-case added latency small (under 1s) matters more here than for a
// self-call the reporter never sees directly.
const WHATSAPP_SEND_RETRY_ATTEMPTS = 3;
const WHATSAPP_SEND_RETRY_BASE_DELAY_MS = 250;

// Twilio error codes meaning "this recipient hasn't joined the Sandbox" —
// see docs/SETUP.md. These are deterministic, per-recipient failures a
// retry cannot fix (the recipient still won't have joined 250ms later);
// retrying them would only add latency to an approval flow for zero chance
// of success.
const NON_RETRYABLE_TWILIO_CODES = new Set([63015, 63016, 63018]);

// Exported purely for direct verification (this session's Block E.1 check
// exercises this pure function with synthetic error shapes rather than
// needing a live Twilio account, which isn't configured in this
// environment) — not otherwise imported anywhere else.
export function isRetryableTwilioError(err) {
  if (NON_RETRYABLE_TWILIO_CODES.has(err.code)) return false;
  // Twilio's REST errors carry an HTTP-shaped `status`. A 4xx other than 429
  // (rate limit) means the request itself was malformed/unauthorized/
  // rejected — retrying an identical request fails identically. 5xx, 429,
  // and plain network errors (no `status` at all — e.g. a DNS/connection
  // failure, which is exactly the transient-blip case retry exists for) are
  // retried.
  if (typeof err.status === "number" && err.status >= 400 && err.status < 500 && err.status !== 429) {
    return false;
  }
  return true;
}

function getCreds() {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const fromNumber = process.env.TWILIO_WHATSAPP_FROM || "whatsapp:+14155238886"; // Twilio Sandbox default
  return { accountSid, authToken, fromNumber };
}

export function validateTwilioSignature(req) {
  if (process.env.SKIP_TWILIO_SIGNATURE_VALIDATION === "true") return true;
  const { authToken } = getCreds();
  if (!authToken) return false;

  const signature = req.headers["x-twilio-signature"];
  if (!signature) return false;

  const proto = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers["host"];
  const url = `${proto}://${host}${req.url}`;

  return twilio.validateRequest(authToken, signature, url, req.body || {});
}

/**
 * Sends a WhatsApp message via the Twilio Sandbox. Returns a structured
 * result rather than throwing, because a very common, expected failure mode
 * here is "recipient hasn't joined the Sandbox" (Twilio error 63015/63016) —
 * that's a demo-environment limitation, not a bug, and the caller (Notify
 * Agent) needs to log it as such rather than crash the approval flow.
 *
 * Block E.1 degradation policy for THIS call site (docs/DECISIONS.md
 * section 12.2), decided deliberately and different from the other three
 * E.1 call sites: a failed outbound WhatsApp send — even after retries —
 * must NEVER block or roll back the stock transfer it's confirming. That
 * transfer is a decision already made and already committed: verified by
 * reading dashboard/api/recommendations/decide.js's handler, where
 * approveTransaction() runs its own Firestore transaction and returns
 * BEFORE notifyBothFacilities() (this function's caller) is ever invoked —
 * the notification is a side effect of an already-decided action, not a
 * precondition for it, and this function's contract preserves that: it
 * returns a structured failure object, it never throws. What happens
 * instead of a bare console.error: decide.js's logNotification() already
 * writes delivery_status (whatever this function returns as `status`) to
 * the `notifications` collection UNCONDITIONALLY, regardless of outcome —
 * this was already true before Block E.1 (confirmed by reading decide.js;
 * no change was needed there), so a failed send is already visible to the
 * district office as a `notifications` document with delivery_status:
 * "failed", not silently dropped. Block E.1's only actual addition here is
 * the retry itself, guarding against the realistic transient-blip failure
 * mode before falling back to that already-correct "failed" status.
 */
export async function sendWhatsAppMessage({ to, body }) {
  const { accountSid, authToken, fromNumber } = getCreds();
  if (!accountSid || !authToken) {
    return { status: "skipped_no_credentials", error: "Twilio credentials not configured" };
  }
  if (!to) {
    return { status: "skipped_no_number", error: "Facility has no whatsapp_number on file" };
  }

  const client = twilio(accountSid, authToken);
  const toAddr = to.startsWith("whatsapp:") ? to : `whatsapp:${to}`;

  try {
    const message = await withRetry(
      () => client.messages.create({ from: fromNumber, to: toAddr, body }),
      {
        attempts: WHATSAPP_SEND_RETRY_ATTEMPTS,
        baseDelayMs: WHATSAPP_SEND_RETRY_BASE_DELAY_MS,
        isRetryable: isRetryableTwilioError,
        onRetry: (err, attempt) =>
          console.warn(`sendWhatsAppMessage: attempt ${attempt} failed (${err.message}), retrying...`),
      }
    );
    return { status: "sent", sid: message.sid };
  } catch (err) {
    const isSandboxJoinError = err.code === 63015 || err.code === 63016 || err.code === 63018;
    return {
      status: isSandboxJoinError ? "skipped_sandbox_not_joined" : "failed",
      error: err.message,
      twilioErrorCode: err.code,
    };
  }
}
