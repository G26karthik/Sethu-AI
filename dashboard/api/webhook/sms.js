// Intake Agent entrypoint — Twilio SMS webhook (Block B fallback channel).
// Configure this URL (https://<your-deployment>/api/webhook/sms) as a
// Twilio SMS-capable number's "A MESSAGE COMES IN" webhook in the Twilio
// console. See docs/SETUP.md.
//
// Deliberately near-identical to api/webhook/whatsapp.js rather than a
// shared "generic messaging webhook" abstraction: Twilio's inbound payload
// shape (Body/From) and TwiML reply format are already identical between
// SMS and WhatsApp, so the only real difference is the channel label
// threaded through to intakePipeline.js (it affects `channel` stored on the
// report and `actor_label` in the audit log, nothing else) — a shared
// abstraction over two five-line handlers would cost more to read than it
// saves.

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
  const fromPhone = body.From || null; // plain E.164, no "whatsapp:" prefix for SMS

  if (!rawText.trim()) {
    return sendJson(res, 400, { error: "Empty message body" });
  }

  try {
    const result = await handleInboundMessage({
      rawText,
      channel: "sms",
      fromPhone,
      baseUrl: baseUrlFromReq(req),
    });

    res.setHeader("content-type", "text/xml");
    res.status(200).send(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(result.reply)}</Message></Response>`
    );
  } catch (err) {
    console.error("sms webhook error", err);
    sendJson(res, 500, { error: err.message });
  }
}

function escapeXml(s) {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]));
}
