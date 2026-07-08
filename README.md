# Setu — District Health Resource Network

**Track 3: Smart Health** · Build with AI: Code for Communities (Hack2Skill × Google Cloud)

Setu turns the WhatsApp stock updates health workers already send into a
live district-wide view — forecasting shortages before they happen, and
recommending exactly which facility should send what to whom. Every
transfer requires an explicit human approval; nothing moves automatically.

## Read this first

1. **`PRD.md`** — problem, users, scope, competitive research, rubric mapping.
2. **`ARCHITECTURE.md`** — system design, data model, tech choices and why.
3. **`setu-design.html`** — the original standalone interactive prototype.
   Open it directly in a browser; no build step. This is the UI/UX and
   interaction model the real dashboard (`dashboard/`) ports faithfully.
4. **`docs/DECISIONS.md`** — every place the real build deviates from
   ARCHITECTURE.md, and exactly why (mostly: Firebase Cloud Functions turned
   out to require a card-linked Blaze plan, which the project's zero-budget
   constraint rules out — see this file for the full substitution).
5. **`docs/SETUP.md`** — step-by-step runbook for the manual account setup
   (Gemini API key, Twilio WhatsApp Sandbox, Vercel deploy) needed to bring
   the live system online, plus local dev and troubleshooting.

## What's real right now

- A live Firebase project (**`setu-health-net`**, Firestore, free Spark
  plan, no billing account) seeded with a synthetic 7-facility district,
  historical stock reports, and starter recommendations.
- A real Intake Agent: Twilio WhatsApp webhook → Gemini Flash structured
  extraction → Firestore, with low-confidence extractions flagged for
  manual review instead of auto-accepted.
- A real Forecast Agent: fits a regression trend to each facility/item's
  reported stock history and predicts a stockout date with a confidence
  score — see `docs/DECISIONS.md` for why this replaces Prophet as named in
  ARCHITECTURE.md, and `scripts/test_agents_locally.py` for it running
  against live data.
- A real Allocation Agent: solves a per-item transportation problem with
  PuLP (open-source LP, not an LLM guess) across the same adjacency graph
  the 3D network renders, with a deterministic fallback if the bundled
  solver ever can't run in a given environment.
- A real Notify Agent + Approve/Reject endpoint: the only code path allowed
  to move stock between facilities, and only after a human clicks approve.
- A React + Three.js dashboard (`dashboard/`) that ports `setu-design.html`'s
  exact visual language and interaction model, now wired to live Firestore
  listeners instead of mocked client-side state.

## Repository layout

```
PRD.md, ARCHITECTURE.md, setu-design.html   — original design docs (read-only reference)
docs/
  DECISIONS.md          — build deviations & why
  SETUP.md              — manual setup runbook (start here to go live)
firestore.rules, firestore.indexes.json, firebase.json, .firebaserc
dashboard/                                  — the real product (deploy this to Vercel)
  api/
    webhook/whatsapp.js                     — Intake Agent (Twilio → Gemini → Firestore)
    agents/forecast.py                      — Forecast Agent (regression)
    agents/allocate.py                      — Allocation Agent (PuLP transportation LP)
    recommendations/decide.js               — Approve/Reject + Notify Agent
    dev/simulate.js                         — drives the real pipeline for demos
  lib/                                      — shared Node logic + the canonical facility dataset
  src/                                      — React dashboard (ported from setu-design.html)
scripts/
  seed.mjs                                  — (re)seed Firestore with synthetic demo data
  test_agents_locally.py                    — sanity-check Forecast/Allocation against live data
.secrets/                                   — service account key (git-ignored, never commit)
```

## Quick start

```bash
# 1. Seed / reset the database (idempotent, safe to re-run)
cd scripts && npm install && npm run seed

# 2. Run the dashboard locally against live Firestore (read-only, no keys needed yet)
cd ../dashboard && npm install && npm run dev
```

The dashboard will render the live seeded network immediately (Firestore
reads are public per `firestore.rules`). To exercise the full loop —
WhatsApp intake, forecasting, allocation, approve/notify — follow
`docs/SETUP.md` to add the three required API keys and deploy to Vercel.

## Constraints preserved from the handoff

- **Human approval required for every transfer.** No code path moves stock
  without an explicit Approve click — see `docs/DECISIONS.md` section 6.
- **Zero budget, no card, anywhere.** Verified for every service actually
  used (Firebase Spark, Vercel Hobby, Twilio Sandbox, Gemini free tier) —
  see `docs/DECISIONS.md` section 1 for the one place this required
  swapping a component out.
- **Low-confidence Gemini extractions are flagged, not auto-accepted.**
- **No diagnosis/triage scope creep.** Nothing in this codebase makes a
  clinical judgment; it only classifies and moves reported stock data.
