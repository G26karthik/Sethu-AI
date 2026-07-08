// "Simulate a new report" — the dashboard button that used to fake
// everything client-side in setu-design.html now hits this endpoint, which
// synthesizes a realistic free-text WhatsApp message and feeds it through
// the exact same Intake -> Gemini -> Firestore -> Forecast -> Allocation
// pipeline a real message would go through. Nothing about the pipeline
// itself is mocked — only the origin of the message text is synthetic,
// exactly as disclosed in the handoff notes.

import { processInboundReport } from "../../lib/intakePipeline.js";
import { baseUrlFromReq, sendJson, methodNotAllowed } from "../../lib/httpUtil.js";
import { FACILITIES, ITEM_POOL } from "../../lib/domain/facilities.js";

const PHRASES = [
  (f, item) => `This is ${f.name} PHC. Our ${item} stock is very low, we saw a lot of patients today.`,
  (f, item) => `Reporting from ${f.code}. Running critically short on ${item}, need help soon.`,
  (f, item) => `${f.name}: ${item} almost finished. About ${20 + Math.floor(Math.random() * 60)} patients came in today.`,
  (f, item) => `Update from ${f.code} - ${item} supply is getting low, please advise.`,
  (f, item) => `${f.name} here, we are nearly out of ${item}. Busy day, ${15 + Math.floor(Math.random() * 50)} footfall.`,
];

export default async function handler(req, res) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);

  const facility = FACILITIES[Math.floor(Math.random() * FACILITIES.length)];
  const item = ITEM_POOL[Math.floor(Math.random() * ITEM_POOL.length)];
  const phrase = PHRASES[Math.floor(Math.random() * PHRASES.length)];
  const rawText = phrase(facility, item);

  try {
    const result = await processInboundReport({
      rawText,
      channel: "simulated",
      fromPhone: null,
      baseUrl: baseUrlFromReq(req),
    });
    sendJson(res, 200, { ok: true, rawText, ...result });
  } catch (err) {
    console.error("simulate error", err);
    sendJson(res, 500, { ok: false, error: err.message });
  }
}
