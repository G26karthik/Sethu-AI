# Setu — Gap Analysis Against ULTIMATE-VISION.md

**Purpose:** state plainly, per pillar, what exists / partially exists / does
not exist in the real codebase today, then propose a dependency-ordered
(not date-ordered) build sequence. This is the first deliverable requested
in the Agent Brief, produced before any code changes.

**Method:** read `PRD.md`, `ARCHITECTURE.md`, `docs/DECISIONS.md`,
`docs/SETUP.md`, `README.md`, and `Ultimate_Vision.md`; then read every file
under `dashboard/api/`, `dashboard/lib/`, `dashboard/src/`, `scripts/`,
`firestore.rules`, `firestore.indexes.json`, and the seed data. No file was
skimmed — every claim below cites the actual file and, where useful, line
numbers, as of this analysis.

**One correction to the brief's reading list:** `HANDOFF.md` does not exist
as a standalone file in this repository. The original handoff intent is
distributed across `README.md` ("Constraints preserved from the handoff"),
`docs/DECISIONS.md`'s per-section "what the handoff notes call out"
framing, and inline comments (e.g. `dashboard/api/agents/allocate.py:1-19`,
`dashboard/lib/intakePipeline.js:1-8`). Nothing was lost by its absence —
but if a literal `HANDOFF.md` was expected to exist and doesn't, that's
worth knowing rather than assuming I misread the tree. Noted in
`docs/DECISIONS.md` as well.

**Correction, added in Block F (docs/DECISIONS.md §13.2):** this is now
stale — `HANDOFF.md` exists at the repo root as of Block F.9, covering data
ownership and the path off a personal deployment account. Left the
paragraph above unedited rather than rewritten, per this file's own
"correct plainly, don't silently rewrite history" standard.

There is also no `.git` repository initialized in this workspace, and no
test framework, CI config, or `*.test.*` files anywhere outside
`node_modules`. Every "hardened" claim in `ULTIMATE-VISION.md` that implies
regression protection (e.g. multilingual extraction accuracy) currently has
zero automated safety net. That gap applies across every pillar below and
isn't repeated seven times.

---

## 1. What's real today, in one paragraph

A single-district, single-tenant system with no authentication layer at
all. Health workers report over Twilio's WhatsApp Sandbox; Gemini Flash
extracts structured fields with a self-reported confidence score;
low-confidence extractions are flagged (`needs_review: true`) but shown
generically on the public dashboard, not routed to any specific role
(because no roles exist). An OLS regression forecasts a stockout date per
facility/item. A per-item PuLP transportation LP (with a greedy fallback)
proposes transfers using haversine straight-line distance. A district staff
member — unauthenticated, identified only by a free-text string the client
sends — clicks Approve, which immediately and synchronously mutates both
facilities' stock levels in one Firestore transaction and fires a WhatsApp
notification. There is no dispatch step, no delivery confirmation, no
audit log, no offline support, no retry/circuit-breaker logic, and no
Health Facility Registry or Drug Registry integration of any kind.

---

## 2. Per-pillar gap status

### Pillar 1 — Interoperable by design, not a silo

| Item | Status | Evidence |
|---|---|---|
| Real HFR ID per facility | **Does not exist** | Facilities are keyed by an internal code (`PHC-01`…`PHC-07`) as both the Firestore doc ID and the only identifier anywhere (`dashboard/lib/domain/facilities.js:41-105`, `scripts/seed.mjs:92`). No `hfr_id` field exists. |
| Drug Registry-aligned item IDs | **Does not exist** | Items are free-text strings from a fixed in-code array (`ITEM_POOL`, `facilities.js:15-22`); Gemini is constrained to pick from this list (`dashboard/lib/gemini.js:57-58`) but nothing resolves against an external registry. |
| FHIR-shaped internal model | **Does not exist** | Five bespoke flat Firestore collections (`ARCHITECTURE.md` §4): `facilities`, `raw_reports`, `forecasts`, `recommendations`, `notifications`. None map to FHIR resources (no `Location`, `Medication`, `SupplyRequest` shapes). |
| Positioned as decision-support-on-the-spine, not a parallel system | **Partially exists** | Stated correctly in prose (`PRD.md` Non-Goals, `ARCHITECTURE.md` §8) but not encoded anywhere structurally — there's no field or doc that would break if ABDM sync were added later, which is actually fine, but it means this is currently a marketing claim, not an architectural property. |

### Pillar 2 — Built for the actual worker, not the average smartphone user

| Item | Status | Evidence |
|---|---|---|
| WhatsApp intake | **Exists** | `dashboard/api/webhook/whatsapp.js`, real Twilio Sandbox webhook → `handleInboundMessage()` (Block B; was `processInboundReport()` before the confirm-back loop). |
| SMS fallback | **Exists (Block B)** | `dashboard/api/webhook/sms.js` — same Twilio signature-validation + `handleInboundMessage()` pattern as the WhatsApp webhook, distinguished only by `channel: "sms"` on the resulting `raw_reports` doc. See `docs/DECISIONS.md` §9.4. Not yet live-tested against a real Twilio SMS number (needs its own Twilio SMS-capable number provisioned — see §6 below); the webhook logic itself reuses the already-verified `handleInboundMessage()` path. |
| IVR/voice | **Does not exist** | `PRD.md` §6 lists voice-note as "Could — stretch goal"; never built. |
| Regional-language extraction + IndicTrans2/Bhashini fallback | **Partially exists (Block B)** | `gemini.js`'s schema now includes `detected_language` (en/hi/te/mixed/other), `restatement_native`, and `confirm_question_native` (see `docs/DECISIONS.md` §9.1) — Gemini itself now does the language detection and native-language generation. There is still no independent second-model validation pass and no IndicTrans2/Bhashini fallback if Gemini mis-detects a language; confidence remains Gemini's own single self-report. **Accuracy against real Telugu/Hindi/code-mixed text is written as a runnable test (`scripts/test_extraction_fixtures.mjs`) but has not been executed — `GEMINI_API_KEY` is not set in this environment.** See `docs/DECISIONS.md` §9.5 for exactly what was and wasn't verified. |
| Confirm-back loop (reply in worker's language, require confirmation) | **Exists (Block B)** | `dashboard/lib/intakePipeline.js`'s `handleInboundMessage()` state machine, backed by a new `pending_confirmations` Firestore collection with a TTL and a capped retry count. Live-verified end-to-end against the real `setu-health-net` Firestore for the confirmation branch (seed pending doc → send "yes" → report committed, `report.created`+`report.confirmed` audit entries written, pending doc deleted) and for the correction branch's control flow (correctly attempts re-extraction and fails cleanly without a Gemini key) — see `docs/DECISIONS.md` §9.1 and §9.5. Native-language restatement/confirmation-question *content* quality for Telugu/Hindi is unverified for the same reason. |
| Low-confidence → "needs review," not silently accepted | **Exists and now routed to a role (Block A + B)** | A report is marked `needs_review: true` either via the pre-existing `LOW_CONFIDENCE_THRESHOLD` check or when confirm-back retries are exhausted (`intakePipeline.js`, Block B). `district_approver`s have Firestore read access to `raw_reports` under Block A's RBAC rules, so the routing target now exists — but no dashboard UI yet filters/highlights `needs_review` reports specifically for that role; the field is queryable, the UI treatment is not built. |
| Multilingual test fixtures (Telugu/Hindi/code-mixed) with measured accuracy | **Fixtures and harness exist; accuracy NOT measured** | `scripts/extraction_fixtures.mjs` (9 realistic messages: clean English ×2, native-script Telugu, native-script Hindi, Telugu-English code-mixed, Hindi-English code-mixed, a facility-by-name case, a vague case, an off-topic case) plus `scripts/test_extraction_fixtures.mjs`, a runnable harness against the real `extractReport()`. **Not executed against live Gemini** — no `GEMINI_API_KEY` available in this environment. Verified only that the harness fails loudly and correctly (no fabricated pass) when the key is absent. Whoever has a key should run `node scripts/test_extraction_fixtures.mjs` and treat its printed output as the actual accuracy report — see `docs/DECISIONS.md` §9.5. |

### Pillar 3 — Forecasting and allocation that can survive being questioned

| Item | Status | Evidence |
|---|---|---|
| Ensemble (trend + seasonal-naive + exp smoothing) | **Does not exist** | `dashboard/api/agents/forecast.py` runs exactly one model: OLS trend (`_linear_regression`, lines 64-81). No seasonal-naive, no exponential smoothing, no model comparison. |
| Confidence **band** on forecasts | **Does not exist** | `compute_forecast` (line 119) returns a single scalar `confidence` (R² × sample-size damping), not an interval/band around `predicted_stockout_date`. |
| Explicit "insufficient data" state below a defined threshold | **Exists, threshold is not defended** | `MIN_SAMPLE_FOR_TREND = 2` (`forecast.py:37`) — two data points is not a justified minimum for a trend claim; the vision explicitly asks for a *defined and justified* threshold, which this isn't. |
| Real road-network distance/time (Distance Matrix API) | **Does not exist** | Every distance calculation, in both `facilities.js:139-149` (JS) and `allocate.py:54-61` (Python, duplicated logic), is haversine straight-line. No external distance API is called anywhere. |
| Multi-commodity, capacity-aware allocation | **Does not exist** | `allocate.py:214` loops `for item in sorted(items_to_consider)` and solves an **independent LP per item** — no shared vehicle/transport capacity constraint links items together. Two items needing the same route are solved as if trucks are infinite. |
| Recommendation outcome logged for future model evaluation | **Does not exist** | `recommendations` docs are mutated in place (`decide.js:98`, `tx.update(recRef, {status: "approved", ...})`) — the original recommendation and its outcome share one mutable document, there's no separate eval-ready record, and there is no "modified" outcome at all (the system only supports approve-as-is or reject; a district approver cannot adjust quantity). |

### Pillar 4 — The loop doesn't end at "approved"

| Item | Status | Evidence |
|---|---|---|
| Named logistics/dispatch step (who, transport, ETA window) | **Does not exist** | `decide.js:approveTransaction` moves the stock **instantly and synchronously** inside the approval transaction (lines 90-97) — there is no "in transit" state at all. An `etaHours` value is generated (`decide.js:114`, `4 + random(8)`) purely for the notification's wording — it's never persisted, never a real window, and not attached to any dispatch record. |
| Delivery confirmation from receiving facility | **Does not exist** | Nothing reads a confirmation back; stock is already updated the moment "approve" is clicked. |
| Automatic escalation on missed confirmation window | **Does not exist** | No scheduled/triggered job of any kind exists in the codebase (no cron, no Cloud Scheduler, no polling function). |

### Pillar 5 — Human authority is structural, not a UI button

| Item | Status | Evidence |
|---|---|---|
| Structurally distinct RBAC (facility-reporter / district-approver / auditor) | **Does not exist** | There is no authentication system anywhere. `firestore.rules:17-23` denies all client writes outright (a blunt but real control), but reads are `allow read: if true` for **every collection, unconditionally**. The `decidedBy` value that ends up in the audit-adjacent fields is a client-supplied free-text string, hardcoded today to `"district_office_demo"` (`dashboard/src/lib/api.js:19`) — this is not identity, it's a label. |
| Every recommendation shows a plain-language "why" | **Partially exists** | `allocate.py:_rationale` (lines 181-197) produces a real sentence referencing source stock level and forecast days-remaining, and it's rendered (`RecommendationCard.jsx:33`). But the recommendation card does **not** show the extraction confidence, the forecast confidence, or the forecast model that produced the underlying "at risk" call — only distance and solver method (`RecommendationCard.jsx:34-37`) are shown in fine print. An approver sees "why a transfer," not "why the system trusts the data behind it." |
| Complete, immutable audit log | **Does not exist** | No `audit_log` (or equivalent) collection exists. `raw_reports` is append-only by convention (never updated after creation) but `facilities` and `recommendations` documents ARE mutated in place with no before/after trail. `notifications` (`decide.js:134-145`) is the closest thing to an audit record today, but it only covers the notify step — extraction, forecast computation, recommendation creation, and the approve/reject decision itself leave no independent, tamper-evident record beyond the mutable document's current field values. |
| Permanent "decision-support, not directive" statement in the product itself | **Partially exists** | True in `PRD.md`/`README.md` prose; not present as an on-screen statement in `DashboardSection.jsx` or anywhere else in the live UI. |
| **Not in the vision doc, but found during this review and worth flagging now:** `firestore.rules`' unconditional public read applies to `raw_reports`, which stores each reporting health worker's phone number (`from_phone`, `intakePipeline.js:39`), and to `facilities`, which stores each facility's WhatsApp contact number (`whatsapp_number`, `seed.mjs:103`). `useNeedsReview.js:11-16` queries `raw_reports` directly from the unauthenticated client and would return `from_phone` in the payload today. This is not patient data, but it **is** personal data (a named individual's phone number) exposed with no access control, which the non-negotiables ("no secret... audited explicitly, not assumed") and DPDP-alignment goals both bear on. This needs fixing as part of the RBAC/read-rules work, not treated as acceptable because "it's not a secret." | `firestore.rules:17-23`, `dashboard/lib/intakePipeline.js:39`, `dashboard/src/hooks/useNeedsReview.js:11-16` |

### Pillar 6 — Resilience and security as first-class, not afterthought

| Item | Status | Evidence |
|---|---|---|
| Offline-first dashboard (service worker + local queue) | **Does not exist** | Standard Vite React SPA (`dashboard/vite.config.js`, `dashboard/index.html`); no service worker, no PWA manifest, no offline queue. |
| Circuit breakers / retry on external calls | **Does not exist** | `gemini.js:84-99` (Gemini), `twilioClient.js:37-64` (Twilio), `intakePipeline.js:101-120` (self-call to `/api/agents/forecast`), and `forecast.py:_trigger_allocation` (self-call to `/api/agents/allocate`) each make exactly one attempt with no retry, no backoff, and no explicit circuit-open state. Failures are caught and turned into an error object/log line, which is graceful in the sense of "doesn't crash the process," but is not a defined degradation policy per dependency. |
| No secret ever reaches the client bundle | **True today, but asserted, not verified by tooling** | `dashboard/src/firebaseClient.js:1-3` explicitly documents that its values are non-secret; all real secrets (`FIREBASE_SERVICE_ACCOUNT`, `GEMINI_API_KEY`, `TWILIO_*`) are read only inside `dashboard/api/**` and `dashboard/lib/**`, which `dashboard/src/**` never imports. I have not yet built the production bundle and grepped it for these variable names/values — the brief requires this be audited explicitly after every change touching env vars or the build, so this becomes a standing, repeatable check, not a one-time assumption. |
| Structured logging + alerting webhook | **Does not exist** | Only ad hoc `console.error(...)` calls (`decide.js:48`, `whatsapp.js:44`, `simulate.js:38`, plus Python equivalents). No log schema, no alerting integration of any kind. |
| Data minimization (no patient-identifying data) | **True by construction** | The extraction schema (`gemini.js:13-48`) and the five-collection model never request or store a patient name/ID — only facility, item, qualitative stock signal, and an aggregate footfall count. This is a real, structural property today, not just a policy statement, and must be preserved through every subsequent block. |
| Encryption at rest / role-scoped access | **Partially exists** | Firestore encrypts at rest by default (GCP-managed) — that part is free and already true. "Access-controlled by role" is not true, since there are no roles (see Pillar 5). |

### Pillar 7 — Built to be handed to someone else

| Item | Status | Evidence |
|---|---|---|
| Multi-tenant isolation (district/tenant boundary) | **Does not exist** | No `district_id`/`tenant_id` field anywhere in any collection; facility codes (`PHC-01`...) are global identifiers with no namespace. Onboarding a second district today would either collide with or require renaming the first district's facility codes. |
| In-app onboarding/training flow for new facility staff | **Does not exist** | Onboarding today is `docs/SETUP.md`, a runbook aimed at the developer standing the system up, not a guided first-report flow for a facility user. There is no equivalent in-product flow at all. |
| Explicit data-ownership statement | **Exists in prose only** | `README.md` states the constraint set but there's no structural mechanism (e.g., exportability, a stated data-processor relationship) backing it yet. |
| Documented path off a personal deployment account | **Does not exist** | `docs/SETUP.md` walks through `vercel login` / a personal Firebase project (`setu-health-net`) with no companion document describing what moving this to an institutional GCP/Vercel org would require. |

---

## 3. Non-negotiables — current compliance snapshot

| Non-negotiable (from the brief) | Status today |
|---|---|
| No transfer/notification/automated action without explicit human approval | **Holds.** `decide.js` is the only code path that mutates facility stock, and it requires an explicit `POST` with `decision: "approve"` triggered only by a UI button click (`RecommendationCard.jsx:39`). No scheduled job or auto-approval exists anywhere in the codebase. This must be preserved through every block below — in particular, Block D's dispatch/delivery-confirmation and escalation logic must never auto-approve or auto-execute anything; escalation should notify a human, not act. |
| No secret ever in a client-shipped bundle | **Holds, per source-code review** — needs a built-bundle grep to move from "holds per review" to "verified," which I'll do as a repeatable check starting in Block A/E. |
| No patient-identifying data collected or stored | **Holds.** Schema only carries facility-level operational data. Flag raised above: health-worker/facility **phone numbers** are personal data (not patient data) and are currently exposed via unauthenticated public reads — this is a read-access gap to close, not a schema violation. |
| Every AI output carries a visible confidence indicator and a "why" | **Partially holds.** Extraction confidence and forecast confidence are computed and stored, but only extraction confidence reaches the UI (on flagged reports); forecast confidence and model identity never reach the dashboard, and recommendation cards show a rationale sentence but not the confidence numbers behind it. |
| Every decision/outcome write is also written to an immutable audit log | **Does not hold.** This is the single largest structural gap and the one most other pillars depend on — see build order below. |

---

## 4. Proposed build order — reasoning, not a calendar

I'm keeping the brief's Block A–F letters since they're a reasonable
grouping of related work, but the ordering below is justified by
dependency, and I've noted where sub-pieces of a block can run in parallel
with another block rather than strictly waiting.

### Why Block A (identity, RBAC, audit) has to come first

Every other non-negotiable in this brief routes through two things that
don't exist yet: **a real identity for "who did this"**, and **an
append-only place to record "what happened."**

- Block B's confirm-back loop needs a "district-approver" role to route
  low-confidence reports *to* — right now "needs review" just means
  "visible on the public dashboard," which isn't a role, it's an
  accident of the dashboard being unauthenticated.
- Block C's outcome logging ("approved-as-is / modified / rejected") is
  explicitly called out in the brief as blocked on Block A's audit trail —
  I agree with that dependency and it's the clearest one in this whole
  brief: you cannot log *who* modified a recommendation and trust that log
  if "who" is a free-text string the client made up.
- Block D's escalation ("notify the district office") needs a real
  district-office role to notify, not a hardcoded string.
- Block E's "audit this after every change" instruction is only
  actionable if there's a defined audit log to check against.
- Block F's multi-tenancy needs roles to be scoped *per tenant*
  (a district-approver for District A must not approve District B's
  recommendations) — building RBAC before multi-tenancy and retrofitting
  tenant-scoping onto it once is cheaper than building RBAC twice.

The HFR ID / Drug Registry ID sub-piece of Block A is **not** actually a
dependency of anything else in this list — it's grouped into "Block A:
Foundations" by theme (identity), not by technical necessity. I'll do it
alongside the RBAC/audit work because it touches the same facility/item
records, but if priorities shift, it could be deferred independently
without blocking Blocks B–D.

### Why Block B (intake hardening) comes before Block C's harder pieces

The confirm-back loop and low-confidence routing change *what a report
looks like* before it's considered final (a report can now be
provisional, corrected, or confirmed). Block C's forecasting reads
`raw_reports.numeric_level` as ground truth for trend-fitting
(`forecast.py:run`, lines 179-195) — feeding a forecast model
provisional/unconfirmed numbers and *then* changing the intake pipeline
to add a confirmation gate later would mean re-validating every forecast
assumption twice. Doing intake correctness first means Block C's forecast
agent only ever sees committed, confirmed reports from the start.

The multilingual test fixtures (also Block B) have no dependency on
anything else and could technically run in parallel with Block A — I'm
sequencing them with the rest of Block B only because they exercise the
same `gemini.js`/`intakePipeline.js` code path as the confirm-back loop,
and it's more efficient to build fixtures once against the final
extraction contract than twice.

### Why Block C (forecasting/allocation) precedes Block D

Block D's dispatch/delivery/escalation loop attaches to **approved
recommendations** — it doesn't matter yet whether the recommendation came
from a single-item LP or a multi-commodity one, or from haversine or a
real distance API. So Block D doesn't strictly *require* Block C's
model upgrades. But two things do force this order:

1. The brief's own dependency note — outcome logging (Block C) must exist
   before there's anything meaningful to build a feedback loop on top of
   later, and Block D's delivery outcomes (confirmed / escalated) are
   exactly the same *kind* of outcome data as Block C's
   approved/modified/rejected data. Building one outcome-logging structure
   that captures both is cheaper than building two.
2. Practically, once Block D adds a real "in transit" state, the
   `qty` a recommendation asked for and the qty actually dispatched can
   diverge (partial fulfillment, substitution) — I'd rather have the
   multi-commodity, capacity-aware allocation model in place *before*
   dispatch tracking exists, so dispatch records reference a stable
   recommendation shape instead of being built against a shape I know is
   about to change underneath them.

### Why Block E (resilience/security) sits after B/C/D rather than first

This is the one place I'm deliberately not front-loading "security first"
advice, and here's the specific reasoning: circuit breakers and defined
fallback behavior only mean something in relation to a *specific* call
site with a *specific* failure mode. Block E asks me to "define what
graceful degradation means for each specific call, don't leave it
generic" — I can write that definition honestly for Gemini and Twilio
today, but the distance-matrix API (Block C) and any SMS provider (Block
B) don't exist as call sites yet. Wrapping calls that don't exist yet in
speculative circuit breakers risks guessing at failure modes instead of
observing them.

That said, two pieces of Block E have **no such dependency** and I'm
pulling them forward to start immediately, in parallel with Block A:

- **The secrets audit** — cheap, high-value, and the brief asks for it
  "after every change that touches env vars or the dashboard build," so
  the first one should happen now, against the current baseline, before
  any new env vars are introduced by later blocks.
- **A structured logging skeleton** (even before there's an alerting
  webhook target configured) — every block from here on benefits from
  structured logs existing already while its own code is being written
  and debugged, rather than retrofitting logging onto five blocks' worth
  of code at the end.

The offline-capable dashboard specifically is sequenced *after* Block A
and Block D because the local action queue needs to know what "an action"
even is once role-scoped UI (Block A) and dispatch/delivery confirmations
(Block D) exist — an offline queue built against today's UI would need
rework once approve/reject stops being the only two actions in the
system.

### Why Block F (multi-tenancy, onboarding, handoff docs) is last

Multi-tenant data isolation means adding a tenant/district scope to
every collection and every query. Every block before this one (A through
E) adds new fields and in some cases new collections
(`audit_log`, a dispatch/logistics record, etc.). Refactoring the data
model for tenancy *before* that shape has stabilized means doing the
migration twice — once now, once again after Blocks A–E land their own
schema changes. Doing it once, last, against a settled shape, is the
cheaper path, and it's also the one that avoids touching working code
more than necessary, per the brief's own instruction not to restructure
working code without justification.

The in-app onboarding flow depends on Block A's `facility-reporter` role
existing (there's no "new facility user" to onboard as a distinct
identity without it). The handoff-ownership document has no technical
dependency on anything and could be written at any point — I'm leaving it
last only because it's most useful once the rest of the system's real
shape (including multi-tenancy) is what's actually being handed off.

### Named open items carried into Block F

These are not "nice to haves" folded quietly into Block F's general scope
— they are specific, unresolved gaps from earlier blocks that Block F must
explicitly close, not just inherit. Listing them here so silence can't
later be read as "already handled."

**OPEN-1 — No secondary approval gate on minting `district_approver`
accounts.** `scripts/create_user.mjs` (Block A) lets whoever holds the
`setu-admin-sdk` service account key create a Firebase Auth user with
*any* role, including `district_approver`, in one command, with no second
human's approval, no request/review workflow, and no notification to
anyone else. This is the same single credential that already has full
Firestore Admin SDK access, so it is not a *new* hole relative to what
that key could already do — but "no worse than before" is a description
of the current state, not a justification for leaving it there
permanently, and I was explicitly told not to let it become one. Every
`create_user.mjs` run now writes a `user.provisioned` entry to
`audit_log` (actor is the script itself, not a person — see
`dashboard/lib/auditLog.js`) specifically so a real gate can be added
later without redoing the instrumentation, but an audit trail is
detection, not prevention: it tells you a bad grant happened, after the
fact, not before. **What "resolved" looks like:** something in the family
of (a) a second `district_approver`/`auditor` must approve a pending role
grant before it takes effect (dual control), (b) role-granting moves off
the raw service-account credential entirely onto a scoped, revocable
admin identity with its own audit trail distinct from the seed/agent
credential, or (c) both. Block F is where multi-tenancy forces role
management to be rebuilt anyway (a `district_approver` needs to be scoped
to *their* district, not all districts) — that's the dependency that
makes Block F the right place to fix this, not an excuse to defer it
further.

### Net order

```
Immediate, parallel to everything: secrets audit + structured logging skeleton
Block A  → Block B  → Block C  → Block D  → Block E (remaining pieces) → Block F
(identity,  (intake     (forecast/   (dispatch/   (offline dashboard,     (multi-tenancy,
 RBAC,       hardening)  allocation   delivery/    remaining circuit       onboarding,
 audit)                  hardening)   escalation)  breakers)               handoff docs)
```

---

## 5. Rewrite-vs-extend assessment

**Conclusion: extend everywhere. No component justifies a rewrite.**

The existing intake → forecast → allocate → notify pipeline, the
Firestore five-collection model, the PuLP solver with its documented
greedy fallback, and the React/Firestore-listener dashboard are all sound
foundations that were built with the same "disclose deviations honestly"
discipline this brief asks for (see `docs/DECISIONS.md`). Every gap above
is an *addition* (new fields, new collections, new roles, new external
calls, new UI states) rather than a structural flaw that blocks adding
those things. The one item worth flagging as a genuine migration (not a
rewrite) rather than a pure addition is **Block F's multi-tenancy**,
because it changes the meaning of an existing identifier (facility code)
from globally-unique to scoped-within-a-district. That's still additive
in code terms (add a `district_id` field, scope queries by it) but it's
the one place a real data migration script will be needed for the
existing seeded data. I'll document that migration explicitly in
`docs/DECISIONS.md` when Block F starts, per the brief's instruction to
flag any deviation before doing it — I don't believe it rises to "rewrite
is cheaper than extension," but I'm flagging it now so that judgment is
visible rather than assumed.

---

## 6. External dependencies this brief introduces (account/API setup needed)

Following the same pattern as `docs/SETUP.md` (which already flags "this
step needs a human, an agent can't sign up for you"):

| Block | New external dependency | Notes |
|---|---|---|
| A | Sandbox HFR API, Drug Registry API | ABDM sandbox credentials require registration; until available, I'll use a clearly-flagged internal ID as the fallback and document this in `docs/DECISIONS.md`, per the brief's own instruction. |
| A | Firebase Auth (or equivalent) | Needed for RBAC; Firebase Auth has a free tier compatible with the existing Spark plan — no new billing dependency expected, will confirm and document. |
| B | SMS provider (Twilio SMS, or another aggregator) | Twilio's SMS API is separate from the WhatsApp Sandbox already in use; likely reuses the existing Twilio account, needs its own free-tier verification. |
| C | OpenRouteService Matrix API (**not** Google Maps Distance Matrix — see `docs/DECISIONS.md`: Google's product requires a linked Cloud Billing account/card even inside its free quota, violating the zero-card constraint; OpenRouteService is free with a plain API key, no card, ever) | Still a new quota dependency (OpenRouteService's free tier has its own request-rate limits); will document quota math and a fallback-to-haversine behavior explicitly in `docs/DECISIONS.md` before wiring it in. |
| E | Alerting webhook target (Slack/email) | Needs a destination the user actually monitors — I'll ask which one rather than assume. |

---

## 7. What this document deliberately does not do

It does not assign dates. It does not claim any block is small — several
(Block C's multi-commodity LP, Block F's multi-tenancy migration) are
substantial engineering efforts in their own right, and I'd rather say
that plainly than imply otherwise by omission. It does not start writing
Block A code — that begins after this document, as the brief specifies,
and the first report back will cover exactly what got built, what got
deferred, and what should be flagged to a human reviewer before it's
trusted, in the format the brief asks for.
