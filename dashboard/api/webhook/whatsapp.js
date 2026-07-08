// Intake Agent entrypoint — Twilio WhatsApp Sandbox webhook.
// Configure this URL (https://<your-deployment>/api/webhook/whatsapp) as the
// Sandbox's "WHEN A MESSAGE COMES IN" webhook in the Twilio console.
// See docs/SETUP.md.

import { handleInboundMessage } from "../../lib/intakePipeline.js";
import { validateTwilioSignature } from "../../lib/twilioClient.js";
import { baseUrlFromReq, sendJson, methodNotAllowed } from "../../lib/httpUtil.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);

  if (!validateTwilioSignature(req)) {
    return sendJson(res, 403, { error: "Invalid Twilio signature" });
  }

  const body = req.body || {};
  const rawText = body.Body || "";
  const fromPhone = body.From || null;

  if (!rawText.trim()) {
    return sendJson(res, 400, { error: "Empty message body" });
  }

  try {
    // Block B — handleInboundMessage() runs the confirm-back loop for real
    // senders (fromPhone present here, unlike the /api/dev/simulate.js
    // path). The reply text it returns already accounts for every state:
    // first ask, re-ask after a correction, final "logged"/"flagged for
    // review" message — see dashboard/lib/intakePipeline.js.
    const result = await handleInboundMessage({
      rawText,
      channel: "whatsapp",
      fromPhone,
      baseUrl: baseUrlFromReq(req),
    });

    // Respond with TwiML so the Sandbox sends an auto-acknowledgement back
    // to the health worker.
    res.setHeader("content-type", "text/xml");
    res.status(200).send(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(result.reply)}</Message></Response>`
    );
  } catch (err) {
    console.error("whatsapp webhook error", err);
    sendJson(res, 500, { error: err.message });
  }
}

function escapeXml(s) {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]));
}
