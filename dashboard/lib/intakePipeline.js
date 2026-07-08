// Shared Intake Agent logic.
//
// Two entrypoints, both funneling into the same commitReport() write path:
//   - processInboundReport() — immediate-commit, no confirm-back. Used by
//     the dashboard's "Simulate a new report" button (api/dev/simulate.js,
//     fromPhone is always null there — there's no one to reply, so a
//     confirm-back loop can't apply) and reused internally as the base case
//     for the whatsapp/sms path's first extraction.
//   - handleInboundMessage() — Block B confirm-back loop, used by the real
//     Twilio webhooks (api/webhook/whatsapp.js, api/webhook/sms.js). Holds a
//     resolved, confident extraction in `pending_confirmations` and asks the
//     reporter to confirm before it's written to raw_reports at all; a
//     non-confirming reply is treated as a correction and re-extracted.
//     Unresolved-or-low-confidence extractions skip the loop entirely and
//     go straight to needs_review, same as before Block B — see
//     docs/DECISIONS.md, Block B, for why that split is deliberate.

import { db, FieldValue } from "./firebaseAdmin.js";
import { extractReport, buildConfirmationMessage } from "./gemini.js";
import { withRetry } from "./retry.js";
import {
  STOCK_SIGNAL_TO_LEVEL,
  LOW_CONFIDENCE_THRESHOLD,
  MAX_CONFIRMATION_ATTEMPTS,
  PENDING_CONFIRMATION_TTL_MINUTES,
} from "./domain/constants.js";
import { facilityByCode, findFacilityCodeInText } from "./domain/facilities.js";
import { writeAuditLog } from "./auditLog.js";
import { isConfirmationReply } from "./domain/confirmationWords.js";
import { containsDeliveryKeyword } from "./domain/deliveryWords.js";
import {
  getInTransitDispatchesForFacility,
  getAllInTransitDispatches,
  confirmDispatchDeliveryInTransaction,
} from "./dispatches.js";

// Intake has no Firebase identity (it's a phone number, not a logged-in
// user), so the audit actor is the channel itself. We truncate the phone
// number rather than omit it — full traceability for district staff
// (who read the audit log) still needs to know which sender this was,
// but we don't want to spread it any wider than that one string.
function intakeActor(channel, fromPhone) {
  const suffix = fromPhone ? String(fromPhone).slice(-4) : "unknown";
  return { uid: null, role: null, label: `${channel}:***${suffix}` };
}

// `whatsapp:+91XXXXXXXXXX` and plain SMS `+91XXXXXXXXXX` from the same
// sender should share one confirm-back conversation, not two — a health
// worker switching channels mid-conversation is still one person.
function normalizePhone(fromPhone) {
  return String(fromPhone || "").replace(/^whatsapp:/, "").trim();
}

function isPendingExpired(pending) {
  const lastPromptedAt = pending.last_prompted_at;
  if (!lastPromptedAt || typeof lastPromptedAt.toMillis !== "function") return false;
  const ageMinutes = (Date.now() - lastPromptedAt.toMillis()) / 60000;
  return ageMinutes > PENDING_CONFIRMATION_TTL_MINUTES;
}

// Canned closing replies, keyed by Gemini's detected_language. Unlike
// buildConfirmationMessage() (gemini.js), these are NOT AI-generated per
// message — they're fixed strings translated once, by this agent, without
// native-speaker review. Flagging that plainly rather than presenting them
// as verified-correct Hindi/Telugu: if a human Hindi/Telugu speaker reviews
// these and finds them awkward or wrong, that's expected until someone
// checks, not a sign something else broke.
const THANKS_MESSAGES = {
  en: "Thanks — logged.",
  hi: "धन्यवाद — दर्ज कर लिया गया।",
  te: "ధన్యవాదాలు — నమోదు చేయబడింది.",
};
const REVIEW_MESSAGES = {
  en: "Thanks — a district office staff member will review this manually.",
  hi: "धन्यवाद — जिला कार्यालय का एक अधिकारी इसे मैन्युअल रूप से जांचेगा।",
  te: "ధన్యవాదాలు — జిల్లా కార్యాలయ సిబ్బంది దీన్ని మాన్యువల్‌గా సమీక్షిస్తారు.",
};
function thanksMessage(lang) {
  return THANKS_MESSAGES[lang] || THANKS_MESSAGES.en;
}
function reviewMessage(lang) {
  return REVIEW_MESSAGES[lang] || REVIEW_MESSAGES.en;
}

function computeNeedsReview(extracted, resolvedFacilityId) {
  return !resolvedFacilityId || !extracted.item || extracted.confidence < LOW_CONFIDENCE_THRESHOLD;
}

// Block E.1 (docs/DECISIONS.md section 12.1) — degradation policy for
// Gemini failing OUTRIGHT (the API call itself erroring/timing out after
// gemini.js's own retries are exhausted), not just scoring low confidence.
// Before this block, any of the three extractReport() call sites below
// throwing meant the whole webhook request failed with a 500 and NOTHING
// was ever written to raw_reports — the health worker's message was
// silently lost, with no trace anywhere in Firestore. That is a materially
// worse outcome than a low-confidence report, which at least gets a
// needs_review record a human can see. This function makes total
// extraction failure behave the same way: the raw text is preserved, a
// report exists, needs_review is true, and the reason is distinguishable
// (needs_review_reason: "extraction_failed") from a low-confidence
// extraction that DID resolve a facility/item, so a district_approver
// reviewing this later isn't just told "review this" with no idea why.
async function commitExtractionFailure({ rawText, channel, fromPhone, error }) {
  const reportRef = db().collection("raw_reports").doc();
  const reportDoc = {
    facility_id: null,
    facility_code_guess: null,
    item: null,
    channel,
    source_text: rawText,
    from_phone: fromPhone,
    extracted: null,
    numeric_level: null,
    confidence: 0,
    needs_review: true,
    // A new, narrow field — only ever set for this one failure mode today,
    // not a retrofit of every existing needs_review cause (that would be a
    // larger, separate change). Disclosed as intentionally narrow in
    // docs/DECISIONS.md section 12.1, not silently partial.
    needs_review_reason: "extraction_failed",
    confirmed: false,
    // Block F.1 — deliberately NOT defaulted to DEFAULT_DISTRICT_ID. Facility
    // resolution never even ran here (extraction itself failed), so which
    // district this report belongs to is a genuine "we don't know yet" state,
    // not a bug or an oversight — a district_approver reviewing needs_review
    // reports will need a facility to be resolved (by a human, on review)
    // before this report can be attributed to any district. See
    // docs/DECISIONS.md §13.1.
    district_id: null,
    timestamp: FieldValue.serverTimestamp(),
  };
  await reportRef.set(reportDoc);
  await writeAuditLog({
    eventType: "report.extraction_failed",
    entityType: "raw_reports",
    entityId: reportRef.id,
    actor: intakeActor(channel, fromPhone),
    after: { needs_review: true, needs_review_reason: "extraction_failed" },
    metadata: { error: error.message, source_text_length: rawText.length },
  });

  return {
    reportId: reportRef.id,
    facilityId: null,
    item: null,
    needsReview: true,
    needsReviewReason: "extraction_failed",
    triggeredPipeline: false,
    // detected_language is unknown (extraction never succeeded) — English
    // is the only honest default here, disclosed rather than guessed.
    reply: reviewMessage("en"),
  };
}

/**
 * The one place a raw_reports document actually gets written. Used both for
 * immediate commits (needs_review path, simulated channel) and for the
 * confirm-back path's final commit once a reporter has confirmed.
 */
async function commitReport({
  rawText,
  channel,
  fromPhone,
  extracted,
  baseUrl,
  confirmed = false,
  forceNeedsReview = false,
  extraMetadata = {},
}) {
  const staticFacility = facilityByCode(extracted.facility_code);
  const resolvedFacilityId = staticFacility ? staticFacility.code : null;
  const numericLevel = STOCK_SIGNAL_TO_LEVEL[extracted.stock_signal];
  const needsReview = forceNeedsReview || computeNeedsReview(extracted, resolvedFacilityId);

  const reportRef = db().collection("raw_reports").doc();
  const reportDoc = {
    facility_id: resolvedFacilityId,
    facility_code_guess: extracted.facility_code || null,
    item: extracted.item || null,
    channel,
    source_text: rawText,
    from_phone: fromPhone,
    extracted,
    numeric_level: numericLevel,
    confidence: extracted.confidence,
    needs_review: needsReview,
    confirmed,
    // Block F.1 — sourced from the already-resolved facility record in
    // scope (staticFacility), never re-derived by a second lookup. When
    // facility resolution failed (resolvedFacilityId is null), district_id
    // is explicitly null too — see commitExtractionFailure()'s comment
    // above for why that's a genuine "unknown" state, not a bug, applied
    // consistently here for the same reason (a report with no resolved
    // facility has no district to attribute it to yet).
    district_id: staticFacility ? staticFacility.district_id ?? null : null,
    timestamp: FieldValue.serverTimestamp(),
  };
  await reportRef.set(reportDoc);
  await writeAuditLog({
    eventType: "report.created",
    entityType: "raw_reports",
    entityId: reportRef.id,
    actor: intakeActor(channel, fromPhone),
    after: {
      facility_id: resolvedFacilityId,
      item: extracted.item || null,
      numeric_level: numericLevel,
      needs_review: needsReview,
    },
    metadata: { confidence: extracted.confidence, source_text_length: rawText.length, ...extraMetadata },
  });

  if (confirmed) {
    // Block B — separate from report.created so "a report exists" and "a
    // human confirmed it's accurate" are two distinguishable facts in the
    // audit trail, not conflated into one event.
    await writeAuditLog({
      eventType: "report.confirmed",
      entityType: "raw_reports",
      entityId: reportRef.id,
      actor: intakeActor(channel, fromPhone),
      after: { facility_id: resolvedFacilityId, item: extracted.item || null },
      metadata: {},
    });
  }

  const result = {
    reportId: reportRef.id,
    facilityId: resolvedFacilityId,
    item: extracted.item || null,
    needsReview,
    extracted,
    triggeredPipeline: false,
  };

  if (needsReview) return result;

  await applyReportToFacility({
    facilityId: resolvedFacilityId,
    item: extracted.item,
    level: numericLevel,
  });

  result.forecast = await triggerForecast({
    facilityId: resolvedFacilityId,
    item: extracted.item,
    baseUrl,
    reportId: reportRef.id,
    // Block F.1 — passed through from the already-resolved facility record
    // in scope (staticFacility) rather than re-derived inside forecast.py
    // via an extra Firestore read. Cheaper, and avoids a subtle bug where a
    // second, independent lookup could resolve a different facility's
    // district if IDs ever diverged from what commitReport() already knows.
    districtId: reportDoc.district_id,
  });
  result.triggeredPipeline = true;
  return result;
}

/**
 * Immediate-commit path, no confirm-back — used by the "Simulate a new
 * report" dev button (fromPhone is always null there) and as the plain
 * extract-and-commit building block. Behavior here is unchanged from before
 * Block B.
 */
export async function processInboundReport({ rawText, channel, fromPhone = null, baseUrl }) {
  let extracted;
  try {
    extracted = await extractReport(rawText);
  } catch (err) {
    console.error("extractReport failed after retries (processInboundReport)", err);
    return commitExtractionFailure({ rawText, channel, fromPhone, error: err });
  }
  return commitReport({ rawText, channel, fromPhone, extracted, baseUrl });
}

/**
 * Block B confirm-back loop entrypoint — real WhatsApp/SMS messages only
 * (needs a fromPhone to hold conversation state against). See module header.
 */
export async function handleInboundMessage({ rawText, channel, fromPhone, baseUrl }) {
  if (!fromPhone) {
    return processInboundReport({ rawText, channel, fromPhone, baseUrl });
  }

  // Block D.2 — checked BEFORE the pending_confirmations branch below.
  // Delivery vocabulary ("received", "delivered", "aa gaya"...) essentially
  // never overlaps with the words a reporter would use to correct a stock
  // report, so a delivery-confirmation reply must never be swallowed by an
  // in-flight report confirm-back conversation for the same phone number —
  // see dashboard/lib/domain/deliveryWords.js and docs/DECISIONS.md §11.2
  // for why this is a distinct keyword list, not a reuse of
  // isConfirmationReply(). This branch is unreachable from
  // processInboundReport()/the /api/dev/simulate.js path above (fromPhone is
  // always null there — there's no dispatch to confirm from a synthetic
  // message with no sender), so simulated demo reports are unaffected.
  if (containsDeliveryKeyword(rawText)) {
    return tryHandleDeliveryConfirmation({ rawText, channel, fromPhone });
  }

  const phoneKey = normalizePhone(fromPhone);
  const pendingRef = db().collection("pending_confirmations").doc(phoneKey);
  const pendingSnap = await pendingRef.get();
  const pending = pendingSnap.exists ? pendingSnap.data() : null;

  if (pending && isPendingExpired(pending)) {
    // Abandoned conversation — don't let it silently swallow an unrelated
    // new message as if it were a reply. See constants.js for why there's
    // no proactive cleanup job for this yet.
    await pendingRef.delete();
    return startNewConversation({ pendingRef, rawText, channel, fromPhone, baseUrl });
  }
  if (pending) {
    return handleReplyToPending({ pendingRef, pending, rawText, channel, fromPhone, baseUrl });
  }
  return startNewConversation({ pendingRef, rawText, channel, fromPhone, baseUrl });
}

async function startNewConversation({ pendingRef, rawText, channel, fromPhone, baseUrl }) {
  let extracted;
  try {
    extracted = await extractReport(rawText);
  } catch (err) {
    console.error("extractReport failed after retries (startNewConversation)", err);
    return commitExtractionFailure({ rawText, channel, fromPhone, error: err });
  }
  const staticFacility = facilityByCode(extracted.facility_code);
  const resolvedFacilityId = staticFacility ? staticFacility.code : null;
  const needsReview = computeNeedsReview(extracted, resolvedFacilityId);

  if (needsReview) {
    // Nothing sensible to restate/confirm — same "surface to district
    // approver, don't loop with the reporter" behavior as before Block B.
    const result = await commitReport({ rawText, channel, fromPhone, extracted, baseUrl });
    return { ...result, reply: reviewMessage(extracted.detected_language) };
  }

  await pendingRef.set({
    original_raw_text: rawText,
    channel,
    from_phone: fromPhone,
    extracted,
    attempts: 0,
    created_at: FieldValue.serverTimestamp(),
    last_prompted_at: FieldValue.serverTimestamp(),
  });
  await writeAuditLog({
    eventType: "report.pending_confirmation",
    entityType: "pending_confirmations",
    entityId: pendingRef.id,
    actor: intakeActor(channel, fromPhone),
    after: { facility_id: resolvedFacilityId, item: extracted.item, attempts: 0 },
    metadata: { confidence: extracted.confidence, detected_language: extracted.detected_language },
  });

  return {
    reportId: null,
    facilityId: resolvedFacilityId,
    item: extracted.item || null,
    needsReview: false,
    awaitingConfirmation: true,
    extracted,
    triggeredPipeline: false,
    reply: buildConfirmationMessage(extracted),
  };
}

async function handleReplyToPending({ pendingRef, pending, rawText, channel, fromPhone, baseUrl }) {
  if (isConfirmationReply(rawText)) {
    const result = await commitReport({
      rawText: pending.original_raw_text,
      channel: pending.channel,
      fromPhone: pending.from_phone,
      extracted: pending.extracted,
      baseUrl,
      confirmed: true,
    });
    await pendingRef.delete();
    return { ...result, reply: thanksMessage(pending.extracted.detected_language) };
  }

  // Not a bare confirmation — treat the whole reply as corrected report text
  // and re-extract from it, per the brief: "a correction reply re-extracts."
  let newExtracted;
  try {
    newExtracted = await extractReport(rawText);
  } catch (err) {
    console.error("extractReport failed after retries (handleReplyToPending correction)", err);
    // Give up on the confirm-back conversation for this phone number — same
    // "delete pending, commit with needs_review" shape as the
    // attempts-exhausted branch below, since there's nothing left to retry
    // this reply against.
    await pendingRef.delete();
    return commitExtractionFailure({ rawText, channel, fromPhone, error: err });
  }
  const staticFacility = facilityByCode(newExtracted.facility_code);
  const resolvedFacilityId = staticFacility ? staticFacility.code : null;
  const naturalNeedsReview = computeNeedsReview(newExtracted, resolvedFacilityId);
  const attempts = (pending.attempts || 0) + 1;
  const attemptsExhausted = attempts > MAX_CONFIRMATION_ATTEMPTS;

  if (naturalNeedsReview || attemptsExhausted) {
    const result = await commitReport({
      rawText,
      channel,
      fromPhone,
      extracted: newExtracted,
      baseUrl,
      forceNeedsReview: attemptsExhausted,
      extraMetadata: { correction_attempts: attempts, attempts_exhausted: attemptsExhausted },
    });
    await pendingRef.delete();
    return { ...result, reply: reviewMessage(newExtracted.detected_language) };
  }

  await pendingRef.set({
    original_raw_text: rawText,
    channel,
    from_phone: fromPhone,
    extracted: newExtracted,
    attempts,
    created_at: pending.created_at,
    last_prompted_at: FieldValue.serverTimestamp(),
  });
  await writeAuditLog({
    eventType: "report.pending_confirmation",
    entityType: "pending_confirmations",
    entityId: pendingRef.id,
    actor: intakeActor(channel, fromPhone),
    after: { facility_id: resolvedFacilityId, item: newExtracted.item, attempts },
    metadata: { confidence: newExtracted.confidence, detected_language: newExtracted.detected_language },
  });

  return {
    reportId: null,
    facilityId: resolvedFacilityId,
    item: newExtracted.item || null,
    needsReview: false,
    awaitingConfirmation: true,
    extracted: newExtracted,
    triggeredPipeline: false,
    reply: buildConfirmationMessage(newExtracted),
  };
}

/**
 * Block D.2 — WhatsApp/SMS channel for confirming a dispatch's physical
 * delivery. Must resolve to exactly one `dispatches` doc before writing
 * anything — a facility can have more than one in-transit dispatch, and a
 * bare "received" is not enough to disambiguate which one, so this never
 * guesses.
 *
 * Disclosed limitation (see dashboard/lib/dispatches.js's module comment,
 * and docs/DECISIONS.md §11.2 in full): this demo's Twilio Sandbox setup
 * means every real inbound message arrives from the one verified tester
 * phone number (docs/SETUP.md), so `fromPhone` cannot be reverse-mapped to
 * "which facility sent this" the way a production per-facility WhatsApp
 * number could. Resolution therefore prefers an explicit facility code
 * mentioned in the message text (dashboard/lib/domain/facilities.js's
 * findFacilityCodeInText()) and only falls back to "every in-transit
 * dispatch in the district" when no code is present — if that still isn't
 * exactly one, the reporter is asked to name the facility rather than
 * having this pick one for them.
 *
 * Block F.4 (docs/DECISIONS.md §13) — this pre-existing docstring says "in
 * the district," but getAllInTransitDispatches() (dashboard/lib/
 * dispatches.js) is NOT district-scoped — it queries every in-transit
 * dispatch across the ENTIRE system. This was already slightly inaccurate
 * before Block F (there was only one district, so "the district" and "the
 * system" were the same set); now that a second district is seeded (Block
 * F.2), this fallback is measurably worse than before: a bare "received"
 * with no facility code is now ambiguous across BOTH districts' in-transit
 * dispatches, not just across one district's facilities. Deliberately NOT
 * fixed to be district-aware in this pass — there is no phone-number-to-
 * district mapping available in this project's WhatsApp Sandbox setup
 * (single verified tester number, same root constraint the paragraph above
 * already discloses for phone-to-facility mapping), so there is no way to
 * even narrow this query to "one district" without already knowing which
 * facility sent the message, which is the exact thing this fallback branch
 * runs precisely because it's NOT known. This is a disclosed, accepted
 * limitation, not a silent gap — see docs/DECISIONS.md §13 for the full
 * write-up.
 */
async function tryHandleDeliveryConfirmation({ rawText, channel, fromPhone }) {
  const facilityCode = findFacilityCodeInText(rawText);
  const candidates = facilityCode
    ? await getInTransitDispatchesForFacility(facilityCode)
    : await getAllInTransitDispatches();

  const baseResult = {
    reportId: null,
    facilityId: facilityCode,
    item: null,
    needsReview: false,
    triggeredPipeline: false,
  };

  if (candidates.length === 0) {
    return {
      ...baseResult,
      deliveryConfirmation: { matched: false, reason: "none_pending" },
      reply: facilityCode
        ? `Setu: no in-transit delivery found for ${facilityCode} to confirm.`
        : "Setu: no in-transit deliveries found to confirm right now.",
    };
  }

  if (candidates.length > 1) {
    const list = candidates
      .slice(0, 5)
      .map((d) => `${d.item} → ${d.to_facility}`)
      .join("; ");
    return {
      ...baseResult,
      deliveryConfirmation: { matched: false, reason: "ambiguous", count: candidates.length },
      reply: `Setu: more than one delivery is in transit — reply with the facility code to confirm, e.g. "received PHC-04". Pending: ${list}`,
    };
  }

  const dispatch = candidates[0];
  let alreadyResolved = false;
  await db().runTransaction(async (tx) => {
    const ref = db().collection("dispatches").doc(dispatch.id);
    const fresh = await tx.get(ref);
    if (!fresh.exists || fresh.data().status !== "in_transit") {
      alreadyResolved = true;
      return;
    }
    confirmDispatchDeliveryInTransaction(tx, {
      dispatchRef: ref,
      dispatchData: fresh.data(),
      confirmedBy: intakeActor(channel, fromPhone),
    });
  });

  return {
    ...baseResult,
    facilityId: dispatch.to_facility,
    item: dispatch.item,
    deliveryConfirmation: { matched: !alreadyResolved, dispatchId: dispatch.id, alreadyResolved },
    reply: alreadyResolved
      ? `Setu: that delivery has already been recorded as ${dispatch.status}.`
      : `Setu: thanks — marked ${dispatch.qty} ${dispatch.item} delivery to ${dispatch.to_facility} as received.`,
  };
}

async function applyReportToFacility({ facilityId, item, level }) {
  const ref = db().collection("facilities").doc(facilityId);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      throw new Error(`Facility "${facilityId}" not found in Firestore — was the seed script run?`);
    }
    const data = snap.data();
    const items = { ...(data.items || {}) };
    items[item] = { level, updated_at: FieldValue.serverTimestamp() };

    const levels = Object.values(items)
      .map((i) => i.level)
      .filter((v) => typeof v === "number");
    const stockIndex = levels.length
      ? Math.round(levels.reduce((a, b) => a + b, 0) / levels.length)
      : data.stock_index ?? null;

    tx.update(ref, {
      items,
      stock_index: stockIndex,
      watched_item: level < 60 ? item : data.watched_item || null,
      updated_at: FieldValue.serverTimestamp(),
    });
  });
}

// Block E.1 (docs/DECISIONS.md section 12.1): 3 attempts, 300ms base delay
// doubling — same numbers/reasoning as gemini.js's extraction retry (a
// same-region Vercel-to-Vercel self-call is exactly the kind of call a short
// transient blip is plausible for, and the added worst-case latency (~900ms)
// is trivial next to this Node function's 30s maxDuration).
const FORECAST_TRIGGER_RETRY_ATTEMPTS = 3;
const FORECAST_TRIGGER_RETRY_BASE_DELAY_MS = 300;

// Degradation policy for THIS call site, decided deliberately (see
// docs/DECISIONS.md section 12.1) — different from the other three E.1
// call sites because the fact on the ground here is different: by the time
// this function is ever called, the raw_reports document for this report
// has ALREADY been committed successfully (commitReport() writes it, then
// calls applyReportToFacility(), then this — confirmed by reading the call
// order above). So a failed forecast trigger must NEVER fail the inbound
// webhook's response to the reporter, who has already received their
// WhatsApp confirmation; the report itself is never at risk of being lost.
// What IS at risk of being silently lost is the fact that this specific
// report never got a forecast recomputed from it. Rather than inventing a
// new collection/UI to track that, this reuses the audit_log collection
// that already exists and that district_approver/auditor can already read
// (dashboard/lib/auditLog.js) — a district approver (or a later automated
// sweep) can query audit_log for event_type == "report.forecast_trigger_failed"
// to find exactly which reports need a forecast re-triggered. No dashboard
// panel surfaces this query yet (same "field/event exists and is queryable,
// UI is a separate follow-up" pattern docs/DECISIONS.md section 9.2 already
// established for needs_review before its own badge existed).
// Exported (in addition to being called internally from commitReport())
// specifically so this session's Block E.1 verification can exercise the
// retry+audit-on-exhaustion behavior directly against a deliberately
// unreachable baseUrl, without needing a working GEMINI_API_KEY to first
// get a real report committed — see docs/DECISIONS.md section 12.1's
// verification note. This is a visibility change only, not a behavior
// change: commitReport() still calls it exactly the same way.
// Post-submission upgrade, Phase 2 (docs/DECISIONS.md §15) — Cloud Run
// service-to-service auth for the forecast self-call. Vercel's functions
// share one deployment with no auth boundary between them, so this call was
// always a plain unauthenticated fetch there. Cloud Run splits Node/Python
// into two separate --no-allow-unauthenticated services, so the same call
// now needs a real Google-signed identity token or Cloud Run's own IAM
// front end rejects it with 403 before the request ever reaches Flask.
// `K_SERVICE` is a Cloud Run-provided env var, absent on Vercel — this
// function returns null immediately there, so triggerForecast()'s existing
// unauthenticated call is byte-for-byte unchanged on Vercel.
async function getCloudRunIdToken(audience) {
  if (!process.env.K_SERVICE) return null;
  try {
    const res = await fetch(
      `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}`,
      { headers: { "Metadata-Flavor": "Google" } }
    );
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export async function triggerForecast({ facilityId, item, baseUrl, reportId, districtId = null }) {
  try {
    const idToken = await getCloudRunIdToken(baseUrl);
    const parsed = await withRetry(
      async () => {
        const headers = { "content-type": "application/json" };
        if (idToken) headers["authorization"] = `Bearer ${idToken}`;
        const res = await fetch(`${baseUrl}/api/agents/forecast`, {
          method: "POST",
          headers,
          // Block F.1 — district_id is passed through here (from the
          // already-resolved facility this report concerns), not
          // re-resolved inside forecast.py, per docs/DECISIONS.md §13.1.
          body: JSON.stringify({ facility_id: facilityId, item, district_id: districtId }),
        });
        const text = await res.text();
        let body;
        try {
          body = JSON.parse(text);
        } catch {
          body = { raw: text };
        }
        if (!res.ok) {
          const httpErr = new Error(`forecast trigger returned HTTP ${res.status}`);
          httpErr.status = res.status;
          httpErr.body = body;
          throw httpErr;
        }
        return body;
      },
      {
        attempts: FORECAST_TRIGGER_RETRY_ATTEMPTS,
        baseDelayMs: FORECAST_TRIGGER_RETRY_BASE_DELAY_MS,
        onRetry: (err, attempt) =>
          console.warn(`triggerForecast: attempt ${attempt} failed (${err.message}), retrying...`),
      }
    );
    return { ok: true, ...parsed };
  } catch (err) {
    console.error("triggerForecast failed after retries", err);
    try {
      await writeAuditLog({
        eventType: "report.forecast_trigger_failed",
        entityType: "raw_reports",
        entityId: reportId,
        actor: { uid: null, role: null, label: "system:intake_pipeline" },
        after: { facility_id: facilityId, item },
        metadata: { error: err.message },
      });
    } catch (auditErr) {
      // Writing the failure-visibility record itself failed (e.g. Firestore
      // is the thing that's actually down) — log it, but this must still
      // never throw back into commitReport()/the webhook response.
      console.error("failed to write report.forecast_trigger_failed audit entry", auditErr);
    }
    return { ok: false, error: err.message };
  }
}
