# Setu — District Health Resource Network
## Architecture Document

**Track:** Smart Health — AI-Driven Health Center & Supply Chain Management
**Hackathon:** Build with AI: Code for Communities (Hack2Skill × Google Cloud)
**Status:** Proposed
**Date:** 2026-07-03

---

## 1. Context

Primary Health Centres (PHCs) in a district operate as isolated units. Each one
tracks medicine stock, patient footfall, bed availability, and doctor
attendance manually or in disconnected spreadsheets. When Facility A runs out
of paracetamol, nobody checks whether Facility C — twelve kilometres away —
has surplus. The district office finds out about a stockout only after a
patient is turned away, by which point the fix takes days instead of hours.

This is a systems-integration gap, not a diagnosis gap. India already has
200+ healthcare AI companies building diagnostic tools (TB screening,
retinopathy detection, symptom chatbots). None of them look *across* a
network of facilities and coordinate resources between them. That is the
specific, narrow problem this architecture is built to solve.

**Constraints that shape every decision below:**
- Zero budget. Every component must run on a free tier with no credit card.
- Must genuinely use Google Cloud technologies (hackathon requirement).
- Must be demoable end-to-end in a 5-day build window, without access to
  real PHC operational data.
- Must not depend on approval processes that could block the build (e.g.
  Meta's WhatsApp Business verification, which can take days to weeks).
- Any AI-generated recommendation must pass through human approval before
  it becomes an action — this is a government operations context, not a
  consumer app, and unreviewed automation is the fastest way to lose trust.

---

## 2. System Overview

```mermaid
flowchart TD
    A[Health worker: WhatsApp report] -->|"stock low, 40 patients today"| B[Twilio WhatsApp Sandbox]
    B -->|webhook| C[Cloud Function: Intake Agent]
    C -->|structured extraction| D[Gemini 2.5/3.5 Flash — free tier]
    D --> E[(Firestore: raw_reports)]
    E --> F[Cloud Function: Forecast Agent]
    F -->|open-source time-series model| G[(Firestore: forecasts)]
    G --> H[Cloud Function: Allocation Agent]
    H -->|open-source LP solver| I[(Firestore: recommendations)]
    I --> J[District Dashboard — React + Firebase Hosting]
    J -->|human approves or rejects| K[Cloud Function: Notify Agent]
    K -->|WhatsApp confirmation| B
    J -.->|reads live| E
    J -.->|reads live| G
```

**Plain-language version of the same flow:** a health worker sends a WhatsApp
message. An AI step turns that message into structured data. A forecasting
step predicts which facilities are about to run short. An optimization step
works out the cheapest way to move surplus stock to cover the shortfall. A
human at the district office sees the recommendation, approves or rejects it,
and only then does a notification go out.

---

## 3. Components

### 3.1 Intake Agent (Cloud Function, triggered by Twilio webhook)
Receives raw WhatsApp text (and optionally voice, transcribed via Gemini's
audio input). Calls Gemini Flash with a constrained extraction prompt to
produce structured JSON: `{facility_id, reported_item, stock_signal,
footfall, urgency, raw_text}`. Low-confidence extractions are flagged rather
than silently accepted — a wrong stock number moving real medicine is a real
cost, not a UX inconvenience.

### 3.2 Forecast Agent (Cloud Function, scheduled + event-triggered)
Takes the accumulated `raw_reports` per facility and produces a shortage
forecast. Uses an open-source time-series approach (see Section 5) rather
than asking an LLM to "guess" a number — this is the detail that separates
the project from a Gemini-wrapper demo.

### 3.3 Allocation Agent (Cloud Function)
Given a set of predicted shortages (demand) and predicted surpluses (supply)
across the district's facilities, solves a transportation/assignment problem:
minimize total distance-weighted movement while covering every predicted
shortage. This is a solvable, inspectable optimization — not a black box.
Output: a ranked list of recommended transfers with a plain-language
rationale ("Facility C has 3x average paracetamol stock and is 4km from
Facility A, which forecasts a stockout in 3 days").

### 3.4 District Dashboard (React, Firebase Hosting)
Real-time view (Firestore listeners) of facility status, forecasts, and
pending recommendations. Every recommendation has an **Approve** / **Reject**
control — nothing moves without this step. This is also where the Three.js
network visualization lives, showing the district as a live map of nodes and
flows rather than a table (see the accompanying design file).

### 3.5 Notify Agent (Cloud Function)
On approval, sends a WhatsApp confirmation to both the sending and receiving
facility with the specific item, quantity, and expected timing.

---

## 4. Data Model (Firestore)

| Collection | Key fields | Notes |
|---|---|---|
| `facilities` | id, name, lat/lng, capacity_baseline | Seeded once; static reference data |
| `raw_reports` | facility_id, timestamp, extracted_fields, source_text, confidence | Append-only log |
| `forecasts` | facility_id, item, predicted_stockout_date, confidence | Recomputed on new reports |
| `recommendations` | id, from_facility, to_facility, item, qty, rationale, status | status: pending / approved / rejected |
| `notifications` | recommendation_id, sent_at, channel, delivery_status | Audit trail |

Keeping five flat collections (rather than a deeply nested schema) is a
deliberate choice for a 5-day build — it keeps every read a single query and
avoids Firestore's per-document read-cost multiplying under nesting.

---

## 5. Technology Choices and Why

| Layer | Choice | Why (not the alternative) |
|---|---|---|
| Message intake | Twilio WhatsApp Sandbox | Meta's Cloud API free tier is the production path, but requires business verification that can take days — too slow for a 5-day build. Sandbox is free, instant, and honestly disclosed as the demo substitute in the pitch. |
| Structured extraction | Gemini 2.5/3.5 Flash (AI Studio free tier) | Free, no card, 1,500 requests/day — comfortably covers a demo. Gemini Pro was moved behind paid Vertex AI billing in April 2026, so the design deliberately avoids depending on it. |
| Forecasting | Open-source (Prophet or statsmodels, run inside a Cloud Function) | An LLM should not be asked to predict a number from a time series — that's a job for an actual statistical model, and judges scoring "AI doing real work" will notice the difference. |
| Allocation | Open-source LP solver (PuLP) | A transportation problem has a well-defined optimal solution. Using a solver instead of an LLM heuristic makes the recommendation defensible and explainable on stage. |
| Backend/hosting | Firebase (Spark/free plan) | No billing account required at all, satisfies the "must use Google Cloud technologies" rubric requirement, and the whole team already has agent-orchestration experience that transfers directly. |
| Dashboard | React + Firebase Hosting | Free static hosting, real-time Firestore listeners with no extra backend needed. |
| Visualization | Three.js (CDN) | See the accompanying design file — the district network is the product's core mental model, and a static table doesn't communicate "facilities helping each other" the way an animated network does. |

---

## 6. Security and Trust

- **Human-in-the-loop by design:** no automated action moves medicine or
  reassigns staff without an explicit approval click from district office
  staff. The system recommends; it does not decide.
- **Low-confidence flagging:** extraction results below a confidence
  threshold are shown to the district office as "needs review" rather than
  silently trusted.
- **Audit trail:** every recommendation and its approval/rejection is logged
  with a timestamp, so the district office has a record of what the system
  suggested and what a human actually chose to do.
- **Data minimisation:** facility reports carry no patient-identifying
  information — only aggregate counts (footfall numbers, stock levels), which
  keeps this out of clinical-data / DPDP Act complexity for the hackathon
  scope.

---

## 7. Scalability Path (post-hackathon)

This is explicitly out of scope for the 5-day build, but stated here because
"deployability & scalability" is 25% of the judging rubric and reviewers will
ask "then what":

1. Swap Twilio Sandbox → Meta WhatsApp Cloud API free tier (1,000 free
   conversations/month) once business-verified.
2. Swap Firebase Spark → Blaze plan (still free at low volume, pay-as-you-go
   beyond that) if shortlisted and given GCP credits.
3. Move the Forecast/Allocation agents from single Cloud Functions to a
   Cloud Run service if per-district compute grows past function-timeout
   limits.
4. Integrate real Health Facility Registry data via ABDM's open APIs to
   replace the synthetic demo dataset.
5. Add BigQuery for cross-district trend analysis once there's more than one
   district's worth of data to aggregate.

---

## 8. What This Architecture Deliberately Does Not Do

- It does not diagnose patients. That space is saturated (Qure.ai, Niramai,
  and others already do this well) and is a different problem from the one
  this project targets.
- It does not replace existing government reporting infrastructure (HMIS,
  ABDM). It sits on top of it as a faster, predictive layer — the pitch is
  augmentation, not replacement, which is also the safer and more credible
  story for a government audience.
- It does not act autonomously. Every consequential decision has a named
  human owner.
