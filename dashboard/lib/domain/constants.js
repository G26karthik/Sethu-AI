// Thresholds shared by the Intake, Forecast and Allocation agents.
// Kept as one small, readable file rather than scattering magic numbers —
// these are the numbers a judge or reviewer would reasonably ask to see.

// Deterministic mapping from Gemini's *qualitative* classification to a
// numeric stock index (0-100). The LLM's job stays narrow — classify text
// into one of four buckets — the numeric value itself is decided here, by
// code, not invented by the model. See ARCHITECTURE.md section 3.1.
export const STOCK_SIGNAL_TO_LEVEL = {
  critical: 12,
  low: 35,
  adequate: 65,
  surplus: 88,
};

export const STOCK_SIGNALS = Object.keys(STOCK_SIGNAL_TO_LEVEL);

// Facility/item status bands used for the dashboard's traffic-light colors
// (matches setu-design.html's statusOf()).
export const CRITICAL_MAX = 30;
export const LOW_MAX = 60;

// A facility/item is "surplus" (eligible to be a supply node in the
// Allocation Agent's transportation problem) above this level.
export const SURPLUS_MIN = 70;

// Gemini extractions below this self-reported confidence are flagged for
// manual review instead of silently accepted (ARCHITECTURE.md section 6).
export const LOW_CONFIDENCE_THRESHOLD = 0.6;

// A forecast within this many days of predicted stockout is considered
// "at risk" and is eligible to become a demand node for the Allocation
// Agent, even if its current numeric level hasn't crossed CRITICAL_MAX yet.
export const ALERT_WINDOW_DAYS = 3;

// Minimum quantity (units) worth recommending — filters out LP noise
// (e.g. a solved flow of 0.4 units).
export const MIN_RECOMMENDATION_QTY = 5;

// Block B — confirm-back loop (ULTIMATE-VISION.md Pillar 1 / brief non-negotiable
// on visible AI confidence). After each extraction that resolves a facility+item
// with confidence >= LOW_CONFIDENCE_THRESHOLD, the reporter is asked to confirm
// before the report commits. A non-confirming reply is treated as corrected
// text and re-extracted, up to this many times, so a garbled back-and-forth
// can't loop forever — after this many correction rounds we stop asking and
// commit with needs_review=true instead, same as an unresolved extraction.
export const MAX_CONFIRMATION_ATTEMPTS = 2;

// If a reporter never replies to a pending confirmation, we don't want a
// stale conversation to silently swallow their NEXT, unrelated message as if
// it were a reply to the old one. After this many minutes with no reply, a
// new inbound message from the same phone number is treated as a brand-new
// report instead of a correction to the abandoned one. There's no background
// job to proactively clean up the stale doc itself (see docs/DECISIONS.md,
// Block B) — it's just no longer treated as "awaiting a reply" once expired.
export const PENDING_CONFIRMATION_TTL_MINUTES = 30;

export function statusOf(level) {
  if (level == null) return "unknown";
  if (level < CRITICAL_MAX) return "critical";
  if (level < LOW_MAX) return "low";
  return "healthy";
}
