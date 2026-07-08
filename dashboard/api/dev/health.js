// Quick env/config sanity check — hit /api/dev/health after deploying to
// confirm which required environment variables are actually set, without
// ever printing their values.

import { sendJson } from "../../lib/httpUtil.js";

const REQUIRED = [
  "FIREBASE_SERVICE_ACCOUNT",
  "GEMINI_API_KEY",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
];

export default async function handler(req, res) {
  const status = {};
  for (const key of REQUIRED) {
    status[key] = Boolean(process.env[key]);
  }
  const allSet = Object.values(status).every(Boolean);
  sendJson(res, 200, { ok: true, allRequiredEnvVarsSet: allSet, env: status });
}
