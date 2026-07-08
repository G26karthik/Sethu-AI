# setu-api-node

An Express host for Setu's existing Node API handlers, packaged for Google Cloud Run. This is a **parallel deployment alongside Vercel, not a replacement** — `dashboard/api/**/*.js` remains the source of truth for the handler logic and keeps deploying to Vercel unchanged; this service imports those same handler functions directly and exposes them behind one Express app at the identical `/api/...` paths, so it can sit behind a Firebase Hosting (or any) rewrite of `/api/**` without any frontend changes.

## Build and run locally

Build context must be the **repo root** (not this directory), because the image needs both `services/api-node/` and `dashboard/` on the same relative paths:

```bash
docker build -f services/api-node/Dockerfile -t setu-api-node .
docker run -p 8080:8080 --env-file .env.cloudrun setu-api-node
```

Then, e.g.: `curl http://localhost:8080/api/dev/health`

## Environment variables / secrets

Set these in the Cloud Run service configuration (or a local `.env.cloudrun` file for `docker run --env-file`, never committed):

- `GEMINI_API_KEY` — Gemini extraction step (`dashboard/lib/gemini.js`).
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` (optional, defaults to the Sandbox number) — inbound signature validation and outbound WhatsApp sends (`dashboard/lib/twilioClient.js`).
- `SKIP_TWILIO_SIGNATURE_VALIDATION` — set to `true` only if a reverse proxy in front of this service (e.g. a Firebase Hosting rewrite) changes the Host header enough that Twilio's signature can no longer be reconstructed correctly. Leave unset in any environment where it can be avoided.
- `SLACK_ESCALATION_WEBHOOK_URL` (optional) — escalation cron alert (`dashboard/lib/slackAlert.js`); if unset, escalation still runs, just without the Slack notification.
- `CRON_SECRET` (optional) — if set, `/api/cron/escalate-overdue-dispatches` requires `Authorization: Bearer <CRON_SECRET>`. Configure Cloud Scheduler to send this header if used.
- `PUBLIC_BASE_URL` (optional) — overrides the self-referential base URL Intake uses to call sibling agent endpoints (`dashboard/lib/httpUtil.js`); otherwise derived from the request's Host header.
- `GEMINI_MODEL` (optional) — overrides the default Gemini model id.

**`FIREBASE_SERVICE_ACCOUNT` should be LEFT UNSET on Cloud Run.** Vercel uses this env var (a full service-account JSON blob) to initialize Firebase Admin. On Cloud Run, `dashboard/lib/firebaseAdmin.js` instead falls back to Application Default Credentials (`initializeApp()` with no arguments) whenever `FIREBASE_SERVICE_ACCOUNT` is absent, picking up the identity of whatever IAM service account this Cloud Run service runs as. Grant that service account the Firestore roles it needs (e.g. `roles/datastore.user`) instead of minting and storing a service-account key.

## Recommended `gcloud run deploy` flags (not run by this task)

```bash
gcloud run deploy setu-api-node \
  --source . \
  --region asia-south1 \
  --timeout 30 \
  --memory 256Mi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 3 \
  --no-allow-unauthenticated \
  --set-env-vars GEMINI_API_KEY=...,TWILIO_ACCOUNT_SID=...,TWILIO_AUTH_TOKEN=...,TWILIO_WHATSAPP_FROM=...,SLACK_ESCALATION_WEBHOOK_URL=...,CRON_SECRET=...
```

- `--region asia-south1`: matches this project's actual Firestore location (`setu-health-net`, verified via `gcloud firestore databases describe`) — keeping compute and data in the same region avoids cross-region latency/egress.
- `--min-instances 0` / `--max-instances 3`: the real cost guard, not the GCP budget alert (which is only reactive). Scale-to-zero means no idle cost when nothing is calling this service; the cap bounds worst-case cost from a retry loop or a hammered public endpoint.
- `--no-allow-unauthenticated`: safe default while this is a parallel mirror with no live Twilio traffic pointed at it (Twilio's webhook stays on Vercel — see the root plan doc). Firebase Hosting's Cloud Run integration automatically grants its own service agent invoker permission, so the frontend calling `/api/**` through a Hosting rewrite still works with this flag. **If Twilio is ever pointed directly at this service's own URL** (a later, separate cutover decision), it must be switched to `--allow-unauthenticated`, since Twilio can't present a GCP identity token — its own request-signature validation (`dashboard/lib/twilioClient.js`) is the real security boundary for that path, matching how it already works on Vercel today.

## Routes

All seven handlers from `dashboard/api/` are mounted at the same paths Vercel's file-based routing implies:

- `POST /api/webhook/whatsapp`
- `POST /api/webhook/sms`
- `GET /api/dev/health`
- `POST /api/dev/simulate`
- `POST /api/recommendations/decide`
- `POST /api/dispatches/confirm`
- `GET /api/cron/escalate-overdue-dispatches` (invoke via Cloud Scheduler instead of Vercel's `crons` config)
