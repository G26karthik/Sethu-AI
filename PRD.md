# Setu — District Health Resource Network
## Product Requirements Document

**Track:** Smart Health — AI-Driven Health Center & Supply Chain Management
**Hackathon:** Build with AI: Code for Communities (Hack2Skill × Google Cloud)
**Submission deadline:** 8 July 2026
**Status:** Draft for build

---

## 1. Problem Statement

India runs roughly 1,60,000 Primary Health Centres. Each one tracks medicine
stock, patient footfall, bed availability, and doctor attendance largely by
hand. These facilities operate as isolated units even when they sit a few
kilometres apart. A stockout at one PHC is invisible to the PHC next door,
which may be sitting on surplus of the exact item that just ran out. The
district office typically learns about a shortage only after a patient has
already been turned away — at which point the fix takes days of manual
escalation instead of a same-day transfer.

This is not a diagnosis problem. It's a coordination problem: nobody is
looking across the network in real time and telling facilities what to do
about what they're each individually blind to.

**Why now, why this hackathon:** every problem statement in this hackathon
was submitted directly by an MP's office describing a failure they've
watched happen repeatedly. Smart Health's brief explicitly names stock-outs,
unmanaged footfall, unavailable beds, and unpredictable doctor attendance as
"currently tracked manually with no real-time visibility" — this product
targets that gap directly, at the network level rather than the
single-facility level.

---

## 2. Competitive Landscape (why this and not something else)

Researched before committing to this direction, specifically to avoid
pitching something that already exists:

| Space | Existing solutions | Verdict |
|---|---|---|
| Citizen grievance platforms | CPGRAMS (AI voice chatbot launched May 2026), World Bank CivicBridge, Telangana Praja Palana | Saturated at national scale — avoided (this was our Track 1 idea, killed after research) |
| Hyperlocal air quality | Google's own Air View+, Ambee, UNDP GeoAI | Saturated, and pitching it to Google judges means pitching their own product back to them — avoided |
| Farmer advisory | Kisan Suvidha, Kisan e-Mitra, Plantix, CropIn, KissanAI, RML AgTech | Most saturated of all four tracks — avoided |
| Diagnostic health AI | Qure.ai, Niramai, e-Sanjeevani | Mature, well-funded — explicitly **not** what this product does |
| Hospital ERP/HMS | Healthray and similar | Built for private hospitals with budgets and IT staff — wrong fit for resource-constrained government PHCs |
| **Cross-facility resource orchestration for PHC networks** | Academic pilots only (single-facility no-show prediction studies, a South African medicine-redistribution correlation study, a COVID-era PHC network simulation paper) — **no deployed India system found** | **This is the gap.** One industry piece states it directly: 1,60,000 PHCs and 200+ healthcare AI companies, "zero AI infrastructure connecting the two." |

---

## 3. Target Users

**Primary: District Health Office staff.** They currently learn about
shortages reactively and coordinate transfers over phone calls and manual
escalation. They need a live view of the district and a recommendation they
can trust enough to act on in minutes, not days.

**Secondary: PHC/CHC frontline staff (ANMs, pharmacists, medical officers).**
They already send informal status updates over phone or WhatsApp to
supervisors. This product formalizes a channel they're already comfortable
with — it does not ask them to learn a new app.

**Tertiary (evaluator, not a daily user): the sponsoring MP's office.**
They need to understand, in under five minutes, why this would reduce a
failure they've personally seen happen in their constituency.

---

## 4. Goals

1. Give the district office real-time visibility into stock, footfall, bed
   availability, and doctor attendance across every facility in the
   network — not per-facility, but the whole network at once.
2. Predict shortages *before* they happen, using facility report history.
3. Recommend specific, actionable transfers between facilities, with a
   plain-language reason, that a human approves before anything moves.
4. Do all of the above using a reporting channel frontline health workers
   already use informally (WhatsApp), not a new system they have to adopt.

## Non-Goals (explicitly out of scope for this build)

- Clinical diagnosis or treatment recommendations of any kind.
- Replacing HMIS/ABDM or any existing government reporting system — this
  sits on top of, and augments, existing infrastructure.
- Autonomous action. The system never moves anything without a human
  approval click.
- Multi-district or state-level rollout. The MVP targets a single simulated
  district of 6–8 facilities.

---

## 5. User Stories

- As a **health worker**, I can send a WhatsApp message reporting stock and
  patient load in plain language, so I don't need to learn a new tool.
- As a **district office staff member**, I can see every facility's status
  on one live screen, so I don't have to call each PHC individually to find
  out what's happening.
- As a **district office staff member**, I get a specific recommendation
  ("move 40 units of paracetamol from Facility C to Facility A") with a
  reason, rather than a raw data dump I have to interpret myself.
- As a **district office staff member**, I approve or reject every
  recommendation before it becomes an action, so I stay in control of what
  actually moves.
- As a **facility**, I get a WhatsApp confirmation once a transfer is
  approved, so I know what's coming and when.

---

## 6. Functional Requirements (MVP scope for the hackathon build)

| # | Requirement | Priority |
|---|---|---|
| 1 | Accept a free-text WhatsApp report and extract structured fields (facility, item, stock signal, footfall) via Gemini Flash | Must |
| 2 | Store all reports with a timestamp, per facility | Must |
| 3 | Forecast which facilities are trending toward a stockout, per item | Must |
| 4 | Generate a ranked transfer recommendation (from, to, item, quantity, reason) using an optimization model, not an LLM guess | Must |
| 5 | District dashboard showing live facility status and pending recommendations | Must |
| 6 | Approve/Reject control on every recommendation | Must |
| 7 | WhatsApp notification to both facilities on approval | Must |
| 8 | Interactive network visualization of the district (nodes = facilities, edges = recommended/active transfers) | Should |
| 9 | Low-confidence extraction flagged for manual review rather than auto-accepted | Should |
| 10 | Voice-note report support (Gemini audio input) | Could — stretch goal if time allows |

---

## 7. Success Metrics (for the demo, and for a real pilot)

**For the hackathon demo:** the judge can watch the full loop — a report
comes in, a forecast updates, a recommendation appears with a stated reason,
approval triggers a visible transfer animation and a notification — inside
one sitting, with no manual data-faking mid-demo.

**For a real pilot (stated in the pitch, not built for the hackathon):**
reduction in stockout incidents per facility per month; reduction in time
between a shortage occurring and a transfer being initiated (target: days →
hours); percentage of recommendations approved as-is versus modified or
rejected (signal for whether the model is actually earning trust).

---

## 8. Evaluation Rubric Alignment

| Rubric criterion | Weight | How this product addresses it |
|---|---|---|
| AI/Technical Execution | 25% | Gemini does one narrow job (extraction); forecasting and allocation are real, inspectable models — not a chatbot wrapper |
| Deployability & Scalability | 25% | Runs on existing WhatsApp behavior and existing government reporting infra; no new hardware; clear path from Sandbox → Meta Cloud API and Spark → Blaze at scale |
| Problem-Solution Fit | 20% | Targets the exact operational gap named in the Track 3 brief, validated against a research gap (no deployed India competitor found) |
| Inclusivity & Accessibility | 15% | WhatsApp/voice intake, no smartphone app required, works over basic connectivity |
| Impact Potential | 10% | One district network today; the same pattern (predict + recommend + human-approve) generalizes to every PHC network in India |
| Presentation & Clarity | 5% | One-sentence pitch: "this stops medicine shortages by helping health centres share what they already have" |

---

## 9. Five-Day Build Plan

| Day | Focus |
|---|---|
| 1 | Firebase project + Firestore schema + Twilio Sandbox wired to a Cloud Function; synthetic 6–8 facility dataset generated |
| 2 | Intake Agent (Gemini extraction) working end-to-end from a real WhatsApp message to a Firestore document |
| 3 | Forecast Agent + Allocation Agent (open-source models) producing real recommendations from the synthetic data |
| 4 | Dashboard (React + Firestore listeners) with Approve/Reject wired to the Notify Agent; Three.js network visualization integrated |
| 5 | End-to-end rehearsal, architecture diagram, demo video, submission writeup |

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| No real PHC data available | Synthetic dataset built to match patterns from published research (stockout rates, redistribution triggers), disclosed honestly as synthetic in the pitch |
| Judges question WhatsApp Sandbox vs production Cloud API | Stated explicitly in the pitch as the known production path, not hidden |
| Gemini Flash extraction errors on messy real-world phrasing | Confidence threshold + manual-review flag rather than silent failure |
| Scope creep toward a diagnostic feature (crowded space) | Explicitly listed as a non-goal in this document |
