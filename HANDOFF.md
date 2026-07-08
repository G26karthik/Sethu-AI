# Setu — Handoff & Data Ownership

## 1. What this document is, and isn't

This is a **data-ownership and deployment-transfer statement** — who owns
what, and what it concretely takes to move this system off one developer's
personal accounts onto an institutional partner's own infrastructure.

It is **not** a build log or a record of engineering decisions and
deviations from the original architecture — that's `docs/DECISIONS.md`,
which documents every place the real build differs from `ARCHITECTURE.md`
and why, in detail, block by block.

It is also **not** a feature inventory or product description — that's
`README.md` (a short overview) and `PRD.md` (the full problem/users/scope
document). Nothing below repeats what those already state; where this
document needs to reference "what's built," it points at them rather than
re-describing it.

This document exists because `docs/GAP-ANALYSIS.md` (Pillar 7,
"Documented path off a personal deployment account") named its own absence
as a real gap: prior to this file, the original handoff intent was
scattered across `README.md`'s constraints section and inline code
comments, with no single place stating plainly who owns the data and what
transferring ownership actually requires. This file closes that specific
gap — nothing else.

## 2. Data ownership statement

In plain language: **whichever institutional partner operates a real
deployment of Setu owns all of their own operational data** — facility
stock levels, stock reports, forecasts, allocation recommendations,
dispatch/delivery records, and the audit log — inside their own Firestore
project, under their own Google Cloud/Firebase account. Setu (this
codebase) is **infrastructure they run**, not a vendor that holds their
data. This matches `Ultimate_Vision.md` Pillar 7's own framing exactly:
"Clear, stated data ownership: the institutional partner owns their data;
Setu is infrastructure they run, not a vendor that holds their data
hostage." Nothing about Setu's design — no collection, no field, no
external call — routes a partner's operational data through any
third-party system this project's own developer controls, beyond the
third-party services the partner's own deployment directly calls (Gemini,
Twilio, and, once wired in, OpenRouteService — see `docs/DECISIONS.md`
§10.5).

**Stated honestly, not overstated: today, before any transfer, this is not
yet true in practice for the one demo project that exists.** The single
individual developer who built this holds the Firebase Admin SDK service
account key (`.secrets/setu-admin-sdk.json`, git-ignored, never committed)
for the one live project, `setu-health-net`. That key has practical,
unrestricted access to every document in every collection in that project
— it bypasses `firestore.rules` entirely, by design, the same way every
Admin SDK credential does (see `docs/DECISIONS.md` §6 and §8.3's "same
trust model" note about `scripts/create_user.mjs`). There is exactly one
Firestore project, seeded with synthetic demonstration data (see
`docs/DECISIONS.md` §5 on the synthetic lat/lng, and `PRD.md`'s disclosed
use of synthetic data generally) — no real institutional partner's data
exists in this system as of this writing. The ownership statement above is
the target state a real deployment is architected for, not a claim about
what's already guaranteed for the current demo project.

## 3. What moving off a personal account concretely requires

A numbered runbook, in dependency order, for when a real institutional
partner is identified and a production (not demo) deployment is needed:

1. **Create a new Firebase project under the institutional partner's own
   Google Workspace/GCP organization** — not a personal Google account.
   This is the single most important step: it determines who can grant and
   revoke access to everything else from that point forward. Follow
   `docs/SETUP.md` section 0's provisioning steps (Firestore Native mode,
   Spark/free plan or Blaze if the partner has billing set up and wants
   Cloud Functions — see `docs/DECISIONS.md` §1 for why this build avoided
   Blaze under a zero-budget constraint that may not apply to an
   institutional partner) against the new project instead of
   `setu-health-net`.
2. **`firebase deploy` targeting the new project** — deploy
   `firestore.rules`, `firestore.indexes.json`, and the dashboard/API code
   (via Vercel — see step 4) against the new project ID. `.firebaserc`
   needs its project alias updated first.
3. **Seed or migrate data:**
   - For a demo/pilot on the new project, re-run `scripts/seed.mjs`
     against it (idempotent, synthetic data only — see `README.md`'s Quick
     start).
   - For an actual production data migration (moving a partner's real,
     already-in-use facility/report/recommendation history from an
     existing project into the new one) — **no such migration tool exists
     today.** This would need to be built separately, scoped to whatever
     the partner's actual existing data shape is at the time. Do not
     assume `seed.mjs` or any existing script covers this; it doesn't.
4. **Transfer or re-create the Vercel project under the institutional
   partner's own Vercel team account.** Vercel supports transferring an
   existing project to a different team/account, or the dashboard/API code
   can simply be redeployed fresh from the same repository under a new
   Vercel project owned by the partner's team — either path avoids leaving
   the live deployment on a personal Vercel account indefinitely.
5. **Re-provision every environment secret under the new project**, none
   reused from the old one:
   - `GEMINI_API_KEY` (new key, from the partner's own Google AI Studio
     access or GCP project).
   - Twilio credentials (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and a
     production WhatsApp/SMS sender — not the shared Sandbox number this
     demo uses, per `docs/SETUP.md`'s Sandbox-vs-production note).
   - `FIREBASE_SERVICE_ACCOUNT` — a fresh Admin SDK key generated against
     the *new* project, not the old key repointed. The old key should be
     treated as compromised for the new project's purposes (it never had
     access to it in the first place, but this is the moment to also
     confirm it never gets reused).
   - Whatever credential `scripts/create_user.mjs` runs under (the
     `setu-admin-sdk` service account today) — this is the same credential
     `docs/GAP-ANALYSIS.md`'s **OPEN-1** and `docs/DECISIONS.md` §8.8 flag
     as having no secondary approval gate on minting a `district_approver`.
     If a scoped, narrower user-provisioning credential exists in the
     codebase by the time this transfer happens (`docs/DECISIONS.md`'s
     later sections would document it, if built), provision and use that
     instead of handing the full Admin SDK key to whoever runs user
     provisioning for the new deployment — narrower is strictly better
     here, and this is the natural point to make that swap if it hasn't
     happened yet.
6. **Revoke the original developer's access once transfer is confirmed
   working.** Concretely: delete or disable the original `setu-admin-sdk`
   service account key, remove the original developer's IAM roles on the
   new GCP project (they should never have been granted any — this step is
   really "confirm they weren't"), and remove them from the new Vercel
   team if they were added as a collaborator during transfer. Don't treat
   the transfer as complete until this step is actually done, not just
   planned — an old key that still works is not a transferred system, it's
   a system with two owners.

## 4. Current deployment reality, stated honestly

As of this writing, Setu runs entirely on **one individual developer's
personal, free-tier accounts**: Firebase project `setu-health-net` under a
personal Google account, deployed via a personal Vercel Hobby-plan account
(see `docs/DECISIONS.md` §1 for why Vercel Hobby specifically was chosen
over Firebase Cloud Functions/Hosting — the Blaze-plan billing-card
requirement, not a preference). No institutional partner has been
identified or onboarded yet. `Ultimate_Vision.md` Pillar 7 names exactly
this situation as "the single most common failure mode for a project like
this — it isn't a bug — it's that it only ever runs on one person's laptop
and one person's free-tier accounts." That is a precise description of
where this project stands today, not a hypothetical risk to guard against
later — it is the current state, and section 3 above is what closes it
once there's a real partner to hand it to.

## 5. Who to contact / where governance decisions live

**Placeholder — not yet filled in.** No institutional partner has been
identified as of this writing, so there is no real named point of contact,
organization, or governance body to list here. This section exists so that
once a partner is identified, whoever owns that relationship updates this
section with:

- A named point of contact (person and/or role) at the institutional
  partner responsible for this deployment.
- Where day-to-day operational decisions get made (e.g. who approves new
  `district_approver` accounts once `docs/GAP-ANALYSIS.md`'s **OPEN-1** is
  resolved — see `docs/DECISIONS.md` §8.8).
- Where longer-term governance decisions (data retention policy, who can
  authorize a new district being onboarded, incident response ownership)
  get made.

Nothing in this repository today names a specific person, organization, or
contact detail for this role — inventing one here would misrepresent the
project's actual current state, so this section is left explicitly
unfilled rather than populated with a placeholder that could be mistaken
for real.

## 6. Pointers, not duplication

- **`docs/DECISIONS.md`** — full build history, every deviation from
  `ARCHITECTURE.md`, and why, block by block.
- **`docs/GAP-ANALYSIS.md`** — what's actually built vs. not, pillar by
  pillar, against `Ultimate_Vision.md`.
- **`docs/SETUP.md`** — the technical runbook for provisioning accounts,
  environment variables, and deploying (start here for the mechanics
  behind section 3's numbered steps above).
- **`README.md`** — product overview, what's real today, repository
  layout, and quick start.
