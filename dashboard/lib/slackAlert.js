// Post-submission upgrade, Phase 1.1 (docs/DECISIONS.md) — Slack alerting for
// the escalation cron. Channel choice (Slack over email) was delegated to
// the assistant by the user; kept simple: a single incoming webhook URL,
// zero new billing surface, zero new dependency (plain fetch).
//
// Best-effort, fire-and-forget: a Slack failure must never fail the
// escalation write itself. The Firestore status transition + audit_log
// entry (dashboard/api/cron/escalate-overdue-dispatches.js) are the actual
// source of truth; this is a notification on top of that, not a gate.
//
// Same "not configured" pattern as lib/domain/hfrRegistry.js — no webhook
// URL set means every call is a cheap, explicit no-op, not a fabricated
// success.

/**
 * @param {{id:string, item:string, qty:number, from_facility:string, to_facility:string, eta_hours?:number}} dispatch
 * @returns {Promise<{status:"sent"|"failed"|"not_configured", error?:string}>}
 */
export async function postSlackEscalationAlert(dispatch) {
  const webhookUrl = process.env.SLACK_ESCALATION_WEBHOOK_URL;
  if (!webhookUrl) return { status: "not_configured" };

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text:
          `:rotating_light: *Dispatch escalated* — ${dispatch.item} (qty ${dispatch.qty}) ` +
          `from \`${dispatch.from_facility}\` to \`${dispatch.to_facility}\` missed its ` +
          `${dispatch.eta_hours ?? "?"}h delivery window.\nDispatch ID: \`${dispatch.id}\``,
      }),
    });
    if (!res.ok) return { status: "failed", error: `HTTP ${res.status}` };
    return { status: "sent" };
  } catch (err) {
    return { status: "failed", error: err.message };
  }
}
