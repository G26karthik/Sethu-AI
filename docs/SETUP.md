# Setu — Setup & Deploy Runbook

Read `docs/DECISIONS.md` first if you haven't — it explains why this differs
from ARCHITECTURE.md in a few specific, deliberate ways (Vercel instead of
Cloud Functions, regression instead of Prophet, etc).

## 0. What's already done for you

The following was already provisioned and verified working before this
runbook was written — you don't need to repeat it:

- Firebase project **`setu-health-net`** created (Spark/free plan — no
  billing account, no card).
- Firestore database created (Native mode, `asia-south1`).
- Firestore security rules + composite indexes deployed
  (`firestore.rules`, `firestore.indexes.json`).
- A dedicated Admin SDK service account
  (`setu-admin-sdk@setu-health-net.iam.gserviceaccount.com`) created with
  `roles/datastore.user`, and its key saved locally at
  `.secrets/setu-admin-sdk.json` (git-ignored — **never commit this file**).
- A Firebase Web App registered for the dashboard's client-side config
  (already baked into `dashboard/src/firebaseClient.js` — these are public
  identifiers, not secrets; see DECISIONS.md section 6 for why client writes
  are safe to leave locked down to the Admin SDK only).
- **Block A (RBAC):** Firebase Auth custom claims for three structurally
  distinct roles, an immutable `audit_log` collection, and HFR/Drug Registry
  identity fields on facilities/items — see `docs/GAP-ANALYSIS.md` and
  `docs/DECISIONS.md`. The updated `firestore.rules`/`firestore.indexes.json`
  are already deployed to `setu-health-net`, `scripts/seed.mjs` has already
  been re-run against live Firestore with the new HFR/Drug Registry/
  private-contact fields, and `setu-admin-sdk` already has the
  `roles/firebaseauth.admin` IAM role it needs to run `create_user.mjs` (see
  `docs/DECISIONS.md`, Block A section 8.3 — this was missing and would have
  silently broken that script for whoever ran it first). You still need to
  do step 4a below (click **Get started** in the console's Authentication
  tab) — that one specific click cannot be done from the CLI without either
  console access or enabling a paid Identity Platform upgrade, which we
  deliberately did not do (see DECISIONS.md for what we verified about that
  before backing off).
- Firestore seeded with 7 synthetic facilities, ~9 days of historical stock
  reports per tracked item, and 2 starter recommendations
  (`scripts/seed.mjs` — already run once; re-run any time to reset demo
  state, see section 5).
- The Forecast Agent and Allocation Agent's core logic verified end-to-end
  against the live database (`scripts/test_agents_locally.py`).

**What's left, and why it needs you specifically:** the remaining steps all
require an account signup with phone/browser verification (Twilio, Gemini
API key, Vercel) that only a human can complete — there's no CLI/API path
for an agent to do this on your behalf.

## 1. Get a Gemini API key (free, no card)

1. Go to [Google AI Studio](https://aistudio.google.com/apikey).
2. Sign in, click **Create API key**. Free tier: no payment method required.
3. Copy the key — you'll paste it into Vercel in step 4.

If you later see a `429` error mentioning `limit: 0` when a message comes
in, Google has occasionally required linking a billing account even for the
nominally-free tier on some accounts — see the troubleshooting section
below.

## 2. Set up Twilio WhatsApp Sandbox (free, no card required for Sandbox use)

1. Create a free account at [twilio.com/try-twilio](https://www.twilio.com/try-twilio).
2. In the Console, go to **Messaging → Try it out → Send a WhatsApp message**
   (or search "WhatsApp Sandbox").
3. From your own phone, send the `join <your-sandbox-code>` message shown on
   that page to the Twilio Sandbox number. This is the **one real
   limitation** of the Sandbox: only phone numbers that send that join
   message can send/receive Sandbox messages. For the demo, this will
   realistically be your own test phone, not all 7 synthetic facilities.
4. Note down: **Account SID**, **Auth Token** (Console dashboard home page),
   and the Sandbox's WhatsApp number (default
   `whatsapp:+14155238886` — confirm yours matches).

## 3. Deploy to Vercel (free Hobby plan, no card)

```bash
npm install -g vercel
cd dashboard
vercel login          # opens a browser / emails a confirmation link
vercel link           # creates/links a Vercel project for this folder
vercel --prod         # first deploy
```

Note the deployment URL Vercel gives you, e.g.
`https://setu-dashboard.vercel.app` — you'll need it for step 4 (Twilio
webhook) if you don't rely on auto-detection.

## 4. Set environment variables on Vercel

In the Vercel dashboard for this project → **Settings → Environment
Variables**, add (Production and Preview):

| Key | Value |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | The **entire contents** of `.secrets/setu-admin-sdk.json` pasted as one value (it's valid JSON, Vercel stores it as a string) |
| `GEMINI_API_KEY` | From step 1 |
| `TWILIO_ACCOUNT_SID` | From step 2 |
| `TWILIO_AUTH_TOKEN` | From step 2 |
| `TWILIO_WHATSAPP_FROM` | `whatsapp:+14155238886` (or your Sandbox's number) |

Optional:

| Key | Value | When to use |
|---|---|---|
| `GEMINI_MODEL` | e.g. `gemini-2.5-flash` | Only if you want to override the default |
| `SKIP_TWILIO_SIGNATURE_VALIDATION` | `true` | Local testing only — **never set this in Production** |
| `PUBLIC_BASE_URL` | Your stable production domain | Only if the automatic Host-header detection ever misbehaves |
| `SLACK_ESCALATION_WEBHOOK_URL` | Your Slack incoming webhook URL | Only if you want overdue-dispatch escalations posted to Slack — see 4d below. Unset means dashboard-only visibility, not a broken feature |

You can sanity-check which variables are actually set (without exposing
their values) at:

```
https://<your-deployment>/api/dev/health
```

After adding env vars, redeploy: `vercel --prod`.

## 4a. Enable Firebase Auth and create RBAC users (Block A)

As of Block A, the dashboard requires sign-in — Firestore no longer allows
public reads (see `firestore.rules`, `docs/GAP-ANALYSIS.md` Pillar 5 flag).
Nobody can see anything until you do this step. The rules/indexes deploy
and the service account's IAM permissions are already done (see section 0
above) — the one thing left is Console-only:

1. In the Firebase console → **Build → Authentication → Get started**, enable
   the **Email/Password** sign-in provider (free on Spark, no card), **on
   the `setu-health-net` project specifically** — double-check the project
   switcher in the top-left of the console before clicking anything if your
   Google account has more than one Firebase project (this account also
   has at least `PinPoint` and `Vibe2Code`; the toggle has been confirmed
   missing more than once during Block A verification, and landing it on
   the wrong project is the most likely reason for that). This is a
   one-time project initialization step that has no CLI/API equivalent on
   the free tier — we verified this directly (see `docs/DECISIONS.md`,
   Block A section 8.3) rather than assuming it, and specifically ruled out
   the one API that *could* do it because it silently requires upgrading to
   the paid Identity Platform tier. After clicking it, you can confirm it
   actually took effect from the server's side (not just the console UI)
   by running `node create_user.mjs --email test@example.org --password Test123! --role auditor`
   from `scripts/` — `auth/configuration-not-found` means it still hasn't
   landed on this project.
2. Create at least one user per role using the admin script (requires
   `FIREBASE_SERVICE_ACCOUNT` / `.secrets/setu-admin-sdk.json` locally — same
   credential as the seed script):
   ```bash
   cd scripts
   node create_user.mjs --email approver@example.org --password <choose one> --role district_approver
   node create_user.mjs --email auditor@example.org   --password <choose one> --role auditor
   node create_user.mjs --email phc02@example.org      --password <choose one> --role facility_reporter --facility PHC-02
   ```
3. Sign in at the dashboard URL with one of these accounts. There is
   deliberately no self-service signup or in-app admin UI yet — see
   `docs/GAP-ANALYSIS.md` Block A and Block F for why that's out of scope
   for this block.

## 4b. Scoped user-provisioner service account (Block F, OPEN-1 resolution)

**One-time human setup step, same category as 4a's console click above —
an agent cannot do this for you.** It requires `gcloud` authenticated
against the correct Google account with IAM admin rights on
`setu-health-net`, and issues a real, downloadable service-account key.

**Why this exists:** per `docs/GAP-ANALYSIS.md`'s OPEN-1 and
`docs/DECISIONS.md` §13.3, `scripts/create_user.mjs` no longer uses the
broad `setu-admin-sdk` credential (the same one Firestore-writing scripts
like `seed.mjs` use) to mint Firebase Auth users/roles. It now requires a
SECOND, narrower credential that can do nothing except create/manage
Firebase Auth users — it has no Firestore role at all, so holding it alone
is not equivalent to holding full Admin SDK access to the rest of the
database. This makes the specific privileged action ("mint a
`district_approver`, or any role") independently auditable and revocable
without touching the credential every other script depends on.

Run these once, from a shell where `gcloud auth login` has already been
done against the Google account that owns `setu-health-net` (double-check
the project selector — this account has at least two other Firebase
projects, `PinPoint`/`Vibe2Code`, that section 8.3/9.9 of
`docs/DECISIONS.md` already flag as an easy place to land a change by
mistake):

```bash
gcloud iam service-accounts create setu-user-provisioner \
  --display-name="Setu User Provisioner (scoped)" \
  --project=setu-health-net

gcloud projects add-iam-policy-binding setu-health-net \
  --member="serviceAccount:setu-user-provisioner@setu-health-net.iam.gserviceaccount.com" \
  --role="roles/firebaseauth.admin"

gcloud iam service-accounts keys create .secrets/setu-user-provisioner-sdk.json \
  --iam-account=setu-user-provisioner@setu-health-net.iam.gserviceaccount.com
```

`roles/firebaseauth.admin` is the same exact role name
`docs/DECISIONS.md` §8.3 already identified as "the minimum role for Admin
SDK createUser/setCustomUserClaims/deleteUser calls" when it was granted to
the original `setu-admin-sdk` account — reused here for consistency, and
because it is still the minimum role that grants nothing beyond Auth
management (no `roles/datastore.user`, no other Firestore/Storage/etc.
grant of any kind on this new account).

Then set the resulting key as an env var (mirroring how
`FIREBASE_SERVICE_ACCOUNT` is set in section 4 above) — either:

- Locally: the key file at `.secrets/setu-user-provisioner-sdk.json` is
  picked up automatically (git-ignored, same as `.secrets/setu-admin-sdk.json`
  — never commit either file), or
- On Vercel, if `create_user.mjs` is ever run from a deploy environment
  instead of a human's machine: add `FIREBASE_USER_PROVISIONER_SERVICE_ACCOUNT`
  under **Settings → Environment Variables**, same pattern as
  `FIREBASE_SERVICE_ACCOUNT`.

**What this deliberately does NOT do:** it does not add a
second-human-approval step before a role grant takes effect. Whoever holds
this new scoped credential can still unilaterally mint a
`district_approver` in one command, exactly like before — the fix narrows
WHICH credential can do that (and makes it independently revocable and
distinctly audited, see `dashboard/lib/auditLog.js`'s
`user.provisioned` entries, now labeled `actor.label:
"scoped-admin:user-provisioner"` with the credential's own `client_email`
recorded in `metadata.provisioner_service_account`), not whether a single
operator can still do it alone. See `docs/DECISIONS.md` §13.3 for the full
rationale and what was/wasn't verified — this specific credential does not
exist yet in any environment this codebase has been developed in, so the
split code path in `create_user.mjs` is code-complete and reviewed, not
live-verified against a real second service account.

**If you run `create_user.mjs` without completing this step:** it now
fails fast with a clear error naming exactly which env var/file is missing
and pointing back to this section — it does **not** silently fall back to
using the broad `setu-admin-sdk` credential for the Auth-mutating calls,
because that would defeat the entire point of this split.

## 4c. Second demo district (Block F.2)

`scripts/seed.mjs` now seeds **two** synthetic districts, not one — see
`docs/DECISIONS.md` §13 for the full write-up:

- **`district-nalgonda-demo`** (unchanged) — 7 facilities, codes `PHC-01`
  through `PHC-07`.
- **`district-warangal-demo`** (new) — 4 facilities, codes `WGL-01` through
  `WGL-04` (Hanamkonda Central, Kazipet, Parkal Rural, Narsampet). Same
  "illustrative, not real coordinates" disclosure as the original 7 — see
  `dashboard/lib/domain/facilities.js`.

Provisioning a `district_approver`/`facility_reporter` for the second
district works exactly like section 4a above — `create_user.mjs` already
accepts a `--district` flag (defaults to `district-nalgonda-demo` if
omitted) — just pass the new district ID and, for a facility_reporter, a
`WGL-0X` code instead of a `PHC-0X` one:

```bash
node create_user.mjs --email wgl-approver@example.org --password <choose one> \
  --role district_approver --district district-warangal-demo
node create_user.mjs --email wgl01@example.org --password <choose one> \
  --role facility_reporter --facility WGL-01 --district district-warangal-demo
```

No code change was needed in `create_user.mjs` for this — the `--district`
flag and the `district_id` custom claim/Firestore field already existed
from Block A (see `docs/DECISIONS.md` §8.3); Block F.2 only added a second
real value for that flag to point at.

## 4d. Slack alerting for escalations (post-submission upgrade, Phase 1.1)

The daily escalation cron (`dashboard/api/cron/escalate-overdue-dispatches.js`)
can post to Slack when a dispatch is escalated, on top of the dashboard-only
visibility it already had. This is optional — leave the env var unset and
nothing breaks, escalations just stay dashboard-only as before.

1. In your Slack workspace, go to **https://api.slack.com/apps** → **Create
   New App** → **From scratch**. Name it something like "Setu Alerts", pick
   your workspace.
2. In the app's settings, open **Incoming Webhooks** → toggle **Activate
   Incoming Webhooks** on → **Add New Webhook to Workspace** → pick the
   channel you want escalations posted to (e.g. `#setu-alerts`) → **Allow**.
3. Copy the webhook URL it gives you (looks like
   `https://hooks.slack.com/services/T000/B000/XXXXXXXX`).
4. Set it as `SLACK_ESCALATION_WEBHOOK_URL` in Vercel's environment
   variables (see section 4 above), then redeploy (`vercel --prod`).

No code change needed beyond what's already shipped — the webhook URL is the
only missing piece.

## 5. Point the Twilio Sandbox at your deployment

In the Twilio Console, on the same WhatsApp Sandbox page from step 2, find
**"WHEN A MESSAGE COMES IN"** and set it to:

```
https://<your-deployment>/api/webhook/whatsapp
```

Method: `HTTP POST`. Save.

Test it: from the phone that joined the Sandbox, send a message like:

> This is PHC-02, Paracetamol almost finished, saw 45 patients today

You should get an auto-reply confirming what was logged, and — if it's
significant enough — a new recommendation should appear on the dashboard
within a few seconds.

## 6. (Optional) Wire up real WhatsApp notifications for one facility

The Notify Agent (`api/recommendations/decide.js`) sends a WhatsApp
confirmation to both facilities in an approved transfer — but Sandbox-mode
Twilio can only deliver to numbers that joined the Sandbox (step 2). To see
a real message arrive on your own phone during a demo:

1. Open the Firebase console → Firestore → `facilities` → pick one facility
   (e.g. `PHC-02`) → its `private` subcollection → the `contact` document.
   (Block A moved `whatsapp_number` out of the top-level facility doc into
   this subcollection so it isn't world-readable — see `firestore.rules`
   and `docs/DECISIONS.md`, Block A.)
2. Set its `whatsapp_number` field to your own joined number, e.g.
   `whatsapp:+91XXXXXXXXXX`.
3. Approve a recommendation involving that facility on the dashboard — you
   should get a real WhatsApp message.

Facilities without a `whatsapp_number` set will show
`skipped_no_number` in the notification log — this is expected, not a bug.

## 7. Running everything locally

```bash
# terminal 1 — API functions (needs `vercel link` done once, see step 3)
cd dashboard
vercel dev

# terminal 2 — frontend with hot reload, proxies /api to vercel dev on :3000
cd dashboard
npm run dev
```

Open `http://localhost:5173`. Set `SKIP_TWILIO_SIGNATURE_VALIDATION=true`
in `dashboard/.env` (create it, git-ignored) if you want to hit
`/api/webhook/whatsapp` directly with `curl` instead of through real Twilio.

## 8. Resetting demo data before a run-through

```bash
cd scripts
npm install   # first time only
npm run seed
```

This wipes `raw_reports`, `forecasts`, `recommendations`, `notifications`
and rebuilds them from the synthetic dataset — safe to run as many times as
you like, e.g. right before a judged demo.

To sanity-check the Forecast/Allocation math directly against Firestore
without touching Vercel at all:

```bash
cd scripts
python test_agents_locally.py
```

If you ever edit the audit-log entry shape (`schemas/audit-log-entry.schema.json`,
`dashboard/lib/auditLog.js`, or the `AUDIT_LOG_ENTRY_SCHEMA` dict in
`dashboard/api/agents/forecast.py`/`allocate.py`), run this afterward — it
fails loudly if the three copies disagree (see `docs/DECISIONS.md` section
8.7 for why there are three copies instead of one):

```bash
node scripts/verify_audit_schema_sync.mjs
```

## Troubleshooting

- **Gemini `429` / `limit: 0` error** — some Google Cloud projects require a
  billing account linked even to unlock the *free* Gemini quota (a known
  inconsistency, not something specific to this project). If this happens,
  linking a billing account with no spend does not violate "no card
  required to run the app" in spirit (you are not charged), but if you want
  to stay strictly card-free, create a fresh Google account / AI Studio
  project and try again — most accounts do get the free quota without this.
- **Twilio error 63015/63016/63018** — recipient hasn't joined the Sandbox.
  Expected for any facility other than your own test number; logged as
  `skipped_sandbox_not_joined` in `notifications`, not a failure.
- **A recommendation shows `method: "greedy_fallback_v1"`** — PuLP's bundled
  CBC solver binary didn't run in that environment. The recommendation is
  still real and deterministic, just not from the LP solver — see
  DECISIONS.md section 3. Worth checking Vercel's function logs for the
  underlying exception if you want to debug the CBC binary itself.
- **`FIREBASE_SERVICE_ACCOUNT env var is not set`** — you pasted the key
  into the wrong Vercel environment (e.g. only "Development" instead of
  "Production"), or forgot to redeploy after adding it.
- **Dashboard shows a login screen and nothing else / `permission-denied`
  reading Firestore** — expected since Block A: there is no public read
  anymore. Complete step 4a (enable Auth, run `create_user.mjs`) and sign
  in with one of the accounts you created.
- **"No role assigned to this account"** after logging in — the user exists
  in Firebase Auth but has no `role` custom claim, most likely created by
  hand in the console instead of via `scripts/create_user.mjs`. Re-run the
  script for that email, or delete and recreate the user.
- **`create_user.mjs` fails with `auth/configuration-not-found`** — step
  4a.1 (enabling Email/Password in the console) hasn't been done yet, or
  was done on the wrong Firebase project (see the note in step 4a.1 above);
  the Admin SDK can't create Auth users at all until Authentication has
  been initialized for the project once. This is different from (and comes
  before) `auth/insufficient-permission`, which would mean the service
  account's IAM role is missing instead — already fixed, see
  `docs/DECISIONS.md` Block A section 8.3. As of the Block A follow-up
  verification in `docs/DECISIONS.md` section 8.4, this error was still
  reproducing directly against the Identity Toolkit admin config API
  (`GET .../admin/v2/projects/setu-health-net/config` → `404
  CONFIGURATION_NOT_FOUND`) even after this step was reported done once —
  if you hit this after completing step 4a.1, please double-check the
  project selector rather than assuming it's a propagation delay.
