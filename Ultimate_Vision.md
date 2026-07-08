# Setu — Ultimate Vision
## The best version of this, full stop — no phasing, no "good enough for now"

This document describes the ceiling: what Setu becomes when it stops being a
hackathon build that happens to work, and becomes real public health
infrastructure. Every decision below is checked against one question —
*would a state health department or a serious NGO health network actually
trust this with real facilities* — not *is this technically impressive*.

Grounded in three real precedents, not invented from scratch:
- **DHIS2** (the health information system used in 80+ countries): its own
  documented lesson after two decades is that a system which stands alone,
  outside the national data ecosystem, eventually gets abandoned for Excel.
  Interoperability isn't a nice-to-have feature — it's the difference between
  infrastructure and a side project.
- **ABDM** (India's national digital health stack): already has a Health
  Facility Registry, a Healthcare Professionals Registry, and — as of 2026 —
  a national Drug Registry for standardised medicine identification, all on
  FHIR/HL7 standards. Building outside this, when it already exists, is
  reinventing a wheel the government is actively rolling out.
- **DPDP Act, 2023**: governs how any Indian system handling personal data —
  including facility-linked health-adjacent data — must be built. Not
  optional, not a later concern.

---

## Pillar 1 — Interoperable by design, not a silo

- Every facility in Setu has a real Health Facility Registry ID, not an
  internal-only code. Onboarding a facility means resolving it against HFR,
  not typing its name into a form.
- Every tracked item (Paracetamol, ORS, etc.) resolves against ABDM's Drug
  Registry identifiers, not a free-text string. This is what lets Setu's
  data eventually flow into or out of any other ABDM-compliant system
  without a translation layer someone has to maintain by hand.
- Internal data model is FHIR-shaped from day one (even before formal M1/M2/M3
  certification is pursued) — specifically because retrofitting FHIR
  compliance onto a system built with its own bespoke schema is materially
  harder than building on FHIR-shaped resources from the start.
- Setu is explicitly positioned as *decision-support infrastructure that
  sits on the ABDM spine*, not a parallel, competing health system. This is
  also the safer institutional pitch — "we extend what the government is
  already building" lands very differently from "we built something new."

## Pillar 2 — Built for the actual worker, not the average smartphone user

- **Multi-channel intake, in this order of priority:** WhatsApp (primary),
  SMS (fallback for zero-data moments), IVR/voice call (for workers who
  aren't comfortable typing at all). A system that only works over WhatsApp
  data connectivity fails exactly the facilities most likely to have a real
  stockout — the ones in poor-connectivity areas.
- **Regional language as the default, not a stretch goal.** Gemini handles
  extraction, but with a dedicated fallback/validation pass through an
  India-specific model (IndicTrans2 or the government's own Bhashini
  infrastructure) for code-mixed and regional-language messages, since a
  single model's confidence on Telugu-English code-mixed text shouldn't be
  taken on faith.
- **Confirm-back loop.** After extracting structured data from a report, the
  system replies in the worker's own language: "Got it — Ramnagar,
  Paracetamol, running low, ~40 patients today. Correct?" This one feature
  is what actually builds trust with frontline staff — DHIS2's own adoption
  research consistently finds that perceived reliability, not feature count,
  is what determines whether a health worker keeps using a system or reverts
  to the old way.

## Pillar 3 — Forecasting and allocation that can survive being questioned

- **Ensemble forecasting, not a single OLS line.** A regression trend model,
  a seasonal-naive baseline, and a simple exponential smoothing model run in
  parallel; the system reports a confidence band, not a point estimate, and
  explicitly states "insufficient data" below a defined sample threshold
  rather than extrapolating from three data points.
- **Real geography.** Allocation recommendations use actual road-network
  distance and estimated travel time (OpenRouteService's Matrix API — see
  docs/DECISIONS.md for why this replaces the originally-named Google Maps
  Distance Matrix API), not straight-line distance — a recommendation to
  move medicine "12km away" that's actually a 90-minute mountain road is a
  recommendation nobody acts on twice.
- **Multi-commodity, capacity-aware optimization.** The transportation LP
  solves for all tracked items simultaneously, respecting vehicle/transport
  capacity constraints, not one item in isolation.
- **A feedback loop that actually learns.** Every recommendation's outcome —
  approved-as-is, modified, or rejected — is logged and fed back into model
  evaluation. If district staff consistently override a certain type of
  recommendation, that's signal the model should incorporate, not noise to
  ignore.

## Pillar 4 — The loop doesn't end at "approved"

A recommendation that's approved but never physically executed is worse than
no recommendation — it creates false confidence. The real loop includes:
- A named logistics step: who is moving this, by what transport, expected
  arrival window.
- Delivery confirmation from the receiving facility, not just "sent."
- If a delivery doesn't confirm within its expected window, an automatic
  escalation to the district office — this is where the system actually
  earns its keep, catching failures the old manual process would only
  discover days later.

## Pillar 5 — Human authority is structural, not a UI button

- Full role-based access control: facility-level reporters, district-level
  approvers, and read-only auditors are structurally different roles with
  different capabilities — not the same login with different intentions.
- Every recommendation carries a visible, plain-language "why" — which
  reports, which forecast, which distance calculation produced it — so an
  approver is never asked to trust a black box.
- A complete, immutable audit log: every report, extraction, forecast,
  recommendation, approval/rejection, and delivery confirmation, timestamped
  and attributable. This is both a trust requirement and, practically, the
  evidence base for demonstrating impact to a real institutional partner
  later.
- An explicit, permanent UI statement that the system produces
  decision-support recommendations, not directives — stated in the product
  itself, not buried in a docs folder.

## Pillar 6 — Resilience and security as first-class, not afterthought

- Offline-first dashboard (service worker + local queue) — actions taken
  without connectivity sync once it returns, rather than simply failing.
- Circuit breakers and retry logic around every external dependency (Gemini,
  Twilio/Meta, Maps) — a third-party outage degrades gracefully instead of
  taking the whole pipeline down silently.
- All secrets in a real secrets manager, never in a client-shipped bundle —
  audited explicitly, not assumed.
- Structured logging and alerting (OpenTelemetry-based) so a broken pipeline
  is caught by an alert within minutes, not discovered when a health worker
  calls asking why nothing happened.
- Data minimisation and encryption at rest as DPDP-aligned defaults: no
  patient-identifying data is ever collected, and facility-level operational
  data is encrypted and access-controlled by role.

## Pillar 7 — Built to be handed to someone else

The single most common failure mode for a project like this isn't a bug —
it's that it only ever runs on one person's laptop and one person's
free-tier accounts. The ultimate version is architected for institutional
handoff from day one:
- Multi-tenant by design: one district's configuration and data are cleanly
  isolated from the next, so this scales to many districts without a
  rewrite.
- An in-app onboarding/training flow for new facility staff — not a PDF
  manual nobody reads.
- Clear, stated data ownership: the institutional partner owns their data;
  Setu is infrastructure they run, not a vendor that holds their data
  hostage.
- A deployment target that isn't a personal free-tier account tied to one
  individual — the real end state is a cloud project owned by the
  institutional partner or a registered non-profit entity, not a developer's
  personal Vercel/Firebase login.

---

## What "ultimate" deliberately does not mean

It does not mean maximal feature count. It does not mean every integration
happens on day one — ABDM M1/M2/M3 certification alone takes 12-20 weeks of
government review, and that's fine; the point of this document is the
target the architecture is built toward, not a demand that all of it exists
before anyone can use the system. It means every decision from here forward
is made so that reaching this ceiling later never requires ripping out what
came before it.