// Block D.3 — automatic escalation on a missed delivery-confirmation window
// (ULTIMATE-VISION.md Pillar 4: "If a delivery doesn't confirm within its
// expected window, an automatic escalation to the district office").
//
// Block F.4 (docs/DECISIONS.md §13): read in full and confirmed this sweeps
// by status/time ONLY (`status == "in_transit"` AND
// `expected_arrival_at < now`, see run() below) — no facility_id or
// district_id filter anywhere in this file. Deliberately LEFT AS-IS, not
// scoped per district: a daily sweep across the whole system has no
// correctness reason to be split per district (it only ever transitions a
// dispatch's own status + writes an audit_log entry keyed to that same
// dispatch — it never joins across dispatches or compares one district's
// data against another's), so splitting it would add complexity with no
// isolation benefit. Confirmed by reading this file's full query/update
// logic before deciding not to change it, not assumed.
//
// Wired into dashboard/vercel.json's `crons` array. Vercel invokes cron jobs
// with an HTTP GET (not POST, unlike every other endpoint in dashboard/api —
// this is a deliberate deviation forced by Vercel's cron contract, not a
// style inconsistency: see https://vercel.com/docs/cron-jobs, "Vercel makes
// an HTTP GET request to your project's production deployment URL").
//
// **Verified before building, not assumed (docs/DECISIONS.md's own
// discipline, per §10.5's OpenRouteService check):** fetched Vercel's
// current cron docs (https://vercel.com/docs/cron-jobs/usage-and-pricing,
// checked live in this session). Hobby-plan cron jobs are limited to
// running ONCE PER DAY, with only per-hour (±59 minute) scheduling
// precision — "Hobby accounts are limited to cron jobs that run once per
// day. Cron expressions that would run more frequently will fail during
// deployment." This project is confirmed on Vercel's free Hobby plan
// (docs/DECISIONS.md §1), so a genuinely responsive "escalate 2 hours after
// the window" schedule is NOT available here — see docs/DECISIONS.md §11.3
// for this disclosed mismatch. What IS built: a once-daily sweep
// (vercel.json schedules this at "0 3 * * *", ~3am UTC, ±59 min per the
// Hobby precision caveat above) that escalates every dispatch whose
// expected_arrival_at has already passed, however long ago. This is
// materially coarser than the ideal, and that's stated here plainly rather
// than silently building something that can't run as designed.
//
// **Non-negotiable, unchanged by this file (ARCHITECTURE.md §6,
// Ultimate_Vision.md Pillar 4):** escalation notifies a human; it never
// re-approves, never creates a replacement recommendation, and never moves
// stock. This function's only actions are a Firestore status update and an
// audit_log entry.
//
// **"Notify the district office" — was originally left dashboard-only,
// because no per-district contact channel existed to notify** (grepped
// facilities.js, roles.js, and seed.mjs for anything resembling a
// district-office phone number, email list, or broadcast destination — none
// existed). Post-submission upgrade, Phase 1.1 (docs/DECISIONS.md): added a
// real out-of-band channel — a Slack incoming webhook, not tied to any
// per-facility contact record — via lib/slackAlert.js. Best-effort: a Slack
// failure never blocks or rolls back the escalation write below, and if
// SLACK_ESCALATION_WEBHOOK_URL isn't set, this degrades to exactly the
// dashboard-only behavior described above, not a silent failure.

import { Timestamp } from "firebase-admin/firestore";
import { db, FieldValue } from "../../lib/firebaseAdmin.js";
import { sendJson, methodNotAllowed } from "../../lib/httpUtil.js";
import { auditLogInTransaction } from "../../lib/auditLog.js";
import { DISPATCH_STATUS_IN_TRANSIT, DISPATCH_STATUS_ESCALATED } from "../../lib/dispatches.js";
import { postSlackEscalationAlert } from "../../lib/slackAlert.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);

  // Optional shared-secret check (Vercel sends `Authorization: Bearer
  // $CRON_SECRET` automatically when the CRON_SECRET env var is set — see
  // Vercel's "Securing cron jobs" docs). If CRON_SECRET isn't configured in
  // this environment, the check is skipped rather than failing closed —
  // disclosed here as an accepted, un-hardened gap for a hackathon-scope
  // deployment, not a silently assumed protection. This has NOT been
  // exercised against a live Vercel cron invocation in this session (no
  // live deployment to test against — same category of "written and
  // reviewed, not live-verified" gap as other unexecuted paths in this repo,
  // see docs/DECISIONS.md §9.5/§9.9).
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers["authorization"];
    if (auth !== `Bearer ${cronSecret}`) {
      return sendJson(res, 401, { error: "Unauthorized" });
    }
  }

  try {
    const now = Timestamp.now();
    const overdueSnap = await db()
      .collection("dispatches")
      .where("status", "==", DISPATCH_STATUS_IN_TRANSIT)
      .where("expected_arrival_at", "<", now)
      .get();

    const escalatedIds = [];
    for (const doc of overdueSnap.docs) {
      const escalated = await db().runTransaction(async (tx) => {
        const ref = doc.ref;
        const fresh = await tx.get(ref);
        if (!fresh.exists || fresh.data().status !== DISPATCH_STATUS_IN_TRANSIT) {
          // Already resolved (delivered or escalated) between the query
          // above and this transaction — don't double-escalate or clobber
          // a delivery that landed in the meantime.
          return false;
        }
        const data = fresh.data();
        tx.update(ref, { status: DISPATCH_STATUS_ESCALATED, escalated_at: FieldValue.serverTimestamp() });
        auditLogInTransaction(tx, {
          eventType: "dispatch.escalated",
          entityType: "dispatches",
          entityId: ref.id,
          actor: { uid: null, role: null, label: "system:escalation_cron" },
          before: { status: DISPATCH_STATUS_IN_TRANSIT },
          after: { status: DISPATCH_STATUS_ESCALATED },
          metadata: {
            recommendation_id: data.recommendation_id,
            from_facility: data.from_facility,
            to_facility: data.to_facility,
            item: data.item,
            qty: data.qty,
            eta_hours: data.eta_hours,
          },
        });
        return true;
      });
      if (escalated) {
        escalatedIds.push(doc.id);
        const data = doc.data();
        const slackResult = await postSlackEscalationAlert({
          id: doc.id,
          item: data.item,
          qty: data.qty,
          from_facility: data.from_facility,
          to_facility: data.to_facility,
          eta_hours: data.eta_hours,
        });
        if (slackResult.status === "failed") {
          console.error("Slack escalation alert failed", doc.id, slackResult.error);
        }
      }
    }

    return sendJson(res, 200, {
      ok: true,
      checkedCount: overdueSnap.size,
      escalatedCount: escalatedIds.length,
      escalatedIds,
    });
  } catch (err) {
    console.error("escalate-overdue-dispatches error", err);
    return sendJson(res, 500, { error: err.message });
  }
}
