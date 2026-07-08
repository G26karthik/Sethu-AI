// Cloud Run host for Setu's Node API handlers — a parallel deployment to
// Vercel, not a replacement. See services/api-node/README.md.
//
// This process bundles the SAME plain (req, res) handler functions that
// Vercel's file-based routing invokes from dashboard/api/**/*.js, imported
// directly (not copy-pasted) so there is exactly one copy of the business
// logic. Express's `req`/`res` are supersets of what these handlers use:
//   - res.status(n).setHeader(k, v).send(body) — setHeader is the native
//     Node http.ServerResponse method; Express does not override it, so
//     this chain behaves identically to the Vercel runtime.
//   - req.headers, req.method, req.url — all present unchanged on Express's
//     request object (it wraps Node's http.IncomingMessage).
//   - req.body — Vercel auto-parses this; Express needs body-parsing
//     middleware explicitly, which is why both express.json() (JSON
//     endpoints like recommendations/decide) and express.urlencoded()
//     (Twilio's application/x-www-form-urlencoded webhook posts) are wired
//     up below, BEFORE any route.
//
// IMPORTANT — req.url and Twilio signature validation: dashboard/lib/
// twilioClient.js's validateTwilioSignature() rebuilds the exact URL Twilio
// signed from `req.headers["x-forwarded-proto"]` + `req.headers["host"]` +
// `req.url`. Routes below are mounted directly on the top-level `app`
// (never inside an express.Router() sub-mounted at a prefix), because a
// sub-router strips its mount prefix from req.url — that would silently
// break signature validation. Do not refactor this into a Router without
// re-verifying that.
//
// If this service sits behind a Firebase Hosting rewrite (or any other
// reverse proxy) that changes the Host header Twilio originally signed
// against, real Twilio signature validation may fail here even though the
// request is legitimate. If that happens, set
// SKIP_TWILIO_SIGNATURE_VALIDATION=true for this service's environment
// (see dashboard/lib/twilioClient.js) rather than modifying the shared
// validation logic — do not silently disable/bypass it in this file.

import express from "express";

import whatsappHandler from "../../dashboard/api/webhook/whatsapp.js";
import smsHandler from "../../dashboard/api/webhook/sms.js";
import devHealthHandler from "../../dashboard/api/dev/health.js";
import devSimulateHandler from "../../dashboard/api/dev/simulate.js";
import recommendationsDecideHandler from "../../dashboard/api/recommendations/decide.js";
import dispatchesConfirmHandler from "../../dashboard/api/dispatches/confirm.js";
import cronEscalateHandler from "../../dashboard/api/cron/escalate-overdue-dispatches.js";

const app = express();

// Twilio webhooks (webhook/whatsapp, webhook/sms) send
// application/x-www-form-urlencoded bodies; every other handler here that
// reads req.body expects JSON. Both parsers are mounted globally, in front
// of all routes, matching Vercel's auto-parsing which handles either
// content-type transparently.
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Mounted at the exact same paths Vercel's file-based routing implies for
// dashboard/api/**/*.js, so the frontend's existing relative fetch calls
// (e.g. fetch("/api/recommendations/decide")) work unchanged once a
// reverse proxy / Firebase Hosting rewrite forwards /api/** here.
app.post("/api/webhook/whatsapp", (req, res) => whatsappHandler(req, res));
app.post("/api/webhook/sms", (req, res) => smsHandler(req, res));
app.get("/api/dev/health", (req, res) => devHealthHandler(req, res));
app.post("/api/dev/simulate", (req, res) => devSimulateHandler(req, res));
app.post("/api/recommendations/decide", (req, res) => recommendationsDecideHandler(req, res));
app.post("/api/dispatches/confirm", (req, res) => dispatchesConfirmHandler(req, res));
// GET-only: this is a cron target (Vercel's crons array invokes it with
// HTTP GET, not POST — see the handler file's own header comment). On
// Cloud Run this would instead be invoked by Cloud Scheduler, also
// configurable to send GET.
app.get("/api/cron/escalate-overdue-dispatches", (req, res) => cronEscalateHandler(req, res));

// Cloud Run injects PORT and expects the container to listen on it; 8080
// is the documented default or if PORT is somehow unset locally.
const port = process.env.PORT || 8080;
app.listen(port, () => {
  console.log(`setu-api-node listening on port ${port}`);
});
