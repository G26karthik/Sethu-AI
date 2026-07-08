# Setu Pitch Deck Script (12 Slides)

Corrected version of the generated deck. Same visual system (teal and orange
accents, dark navy headings, the grid background texture) can stay exactly
as is. Content changes only, marked where they fix a real issue in the
current PDF.

---

## Slide 1: Title

**SETU**
Track 3: Smart Health

Bridging India's Isolated Primary Health Infrastructure via AI-Driven Resource Orchestration.

Build with AI: Code for Communities, Google Cloud x Hack2Skill

*(unchanged from current deck)*

---

## Slide 2: The Problem

**160,000 Isolated Islands**

India runs over 1.6 lakh Primary Health Centres. While mapped physically close, they operate as isolated islands with no shared visibility.

Stockouts of crucial medicine are catalogued manually. A clinic runs out of a life saving drug while its neighbour just 12km away holds an unused surplus. The district level is blind to this live gap.

*(unchanged, this slide is strong as is; consider swapping the current stock photo for a real image of the actual dashboard's district network view, which you already have and is far more convincing than a generic stock photo)*

---

## Slide 3: Who It Serves *(new slide, fixes a real gap)*

**Built for the People Already Doing This Work**

**Primary: District Health Office staff.** Today they learn about shortages reactively, over phone calls and manual escalation. Setu gives them one live view of the whole district and a recommendation they can trust enough to act on in minutes.

**Frontline: PHC and CHC health workers** (ANMs, pharmacists, medical officers). They already send informal status updates over WhatsApp to supervisors. Setu formalises a channel they already use, not a new app they have to learn.

**Every recipient of the system's decisions**, ultimately, is a patient who no longer waits on a shortage the network could already see coming.

---

## Slide 4: Why This, Why Now

**An Uncharted Opportunity**

Diagnostic AI Satiation: symptom checkers, TB screenings and retinal scans are a crowded, well funded space with dozens of active pilots. Diagnostic models operate strictly inside clinical silos, completely ignoring logistics and supply flow.

Setu's Targeted Niche, Network Orchestration: 160,000 PHCs sit across 200+ healthcare AI startups without any structural operational link between them. Setu targets that exact connection gap, with zero friction deployability instead of bloated, desktop centric ERP systems built for commercial corporate clinics.

*(unchanged, this slide's research backing is genuinely strong)*

---

## Slide 5: The Solution, in Human Terms

**Zero Training Frontline Input**

A health worker sends a plain language WhatsApp update: "low stock, 40 cases today." No complex dashboard to master, no new app, no smartphone requirement beyond what they already carry.

By using a channel already woven into daily workflows, Setu removes deployment friction while a background intelligence layer does the forecasting and coordination work quietly.

*(unchanged; if swapping the photo, use a real WhatsApp screenshot of an actual test message, which is more credible than a stock photo)*

---

## Slide 6: How It Works *(fixes a factual error)*

**From WhatsApp to Dispatch**

1. **Report.** Frontline worker sends an update natively on WhatsApp.
2. **Extract.** Gemini 2.5 Flash structures unstructured, multilingual text to JSON.
3. **Forecast.** Time series regression models forecast imminent stockouts.
4. **Optimise.** A linear programming solver computes the exact transfer and route.
5. **Approve and Notify.** A district approver reviews and clicks approve. Both the sending and receiving facility get a WhatsApp confirmation with quantity and timing. Nothing moves without this human click.

**Fix applied:** the current deck's step 5 says "instant SMS dispatch alerts fire." The real notification channel is WhatsApp, confirmed in the actual codebase and product docs. SMS is only ever the intake fallback for low connectivity moments, never the confirmation channel. This line must be corrected before submission, a judge who reads your own README will notice the mismatch immediately.

---

## Slide 7: Deterministic Integrity

**No Hallucinating Decisions**

Unlike prototypes that let a language model guess quantities, Setu separates concerns strictly. Gemini is assigned only to linguistic extraction, turning a message into structured data.

All allocation and routing decisions are handled by an inspectable linear transportation optimiser that runs on real road network distance, not straight line assumptions.

Minimize Z = sum of c(i,j) times x(i,j), where x(i,j) is the supply shipment and c(i,j) is the actual road network distance.

**Suggested addition:** one concrete line under the formula, for example "in a real run of the deployed system, this solver correctly proposed moving 5 units of IV Fluids between two facilities 23.6km apart by real road distance." A real number next to the abstract formula makes the "not a black box" claim land harder for non-technical judges.

---

## Slide 8: Built to Be Trusted

**Human Agency.** Every transfer request requires a manual click approval inside a secure dashboard. AI never dispatches assets on its own.

**Structural RBAC.** Reporter, Approver and Auditor roles are structurally locked at the database security rules layer itself, not just hidden in the interface.

**Tamper Resistant Audit Trail.** Every message, model forecast and admin action is logged with a persistent timestamp.

*(unchanged, this is one of the strongest slides in the deck as is)*

---

## Slide 9: Tested, Verified, Scalable *(reframes the headline stat for credibility)*

**Real End to End Execution**

Setu is a fully realised, deployed platform, not a mockup. The extraction model was tested against real English, native script Telugu, native script Hindi, Telugu-English code mixed and Hindi-English code mixed messages, correctly extracting facility, item and confidence in every case.

A live end to end pass was run through the deployed system: a real WhatsApp message triggered extraction, forecasting, a transfer recommendation, a real signed in district approver's approval, and a real dispatch record, all inside one live database.

**Fix applied:** the current deck's bare "100% EXTRACTION ACCURACY" headline stat reads as an oversold marketing number to a technical judge. Reframing it as "100% pass rate across English, Telugu, Hindi and code-mixed test messages" states the same true result with the context that makes it credible instead of suspicious.

---

## Slide 10: Strategic Deployability *(removes an internal file reference)*

**No Training Overhead.** Operational directly through WhatsApp, meeting frontline workers exactly where they already are.

**Google Cloud Integration.** Runs on scalable serverless functions, with migration to a full Google Cloud deployment underway, ensuring zero budget overhead today and a clear production path.

**ABDM Compliance Ready.** Facilities and medicine listings are structured to map directly onto India's official national registries.

**Fix applied:** the current deck's supporting box says "As detailed in our SUBMISSION.md," an internal filename with no meaning to a judge reading or hearing the deck. Replaced here with plain language: *"Setu's data model is built to map directly onto India's existing national health registries, so a district office can adopt it with zero software rewrite."*

---

## Slide 11: Scale to a National Grid

Single District, to Multi-District Pilot, to State Level Deployment, to National Integration, to Full ABDM Stack.

Setu's multi tenant architecture lets separate districts operate within their own isolated data from day one, paving an incremental, secure path to a fully integrated national health grid.

*(unchanged, this slide directly answers "how would it scale beyond a pilot" and is strong as is)*

---

## Slide 12: Closing

**Care Should Never Wait on a Shortage Someone Nearby Already Solved.**

Setu is not a pitch about what AI could someday do for public health. It is a working system today, built for the health workers already carrying this network on their shoulders, in the channel they already trust, with a human in charge of every decision that matters.

*(replaces the current "Image Sources" slide as the final slide; if the stock photos are dropped in favour of real dashboard screenshots, no attribution slide is needed at all, which also frees a slide to keep the total at 12 comfortably within the 10-12 limit)*

---

## Summary of Changes From the Generated Deck

1. Added a dedicated "Who It Serves" slide (slide 3), the one topic from the required list that was missing entirely.
2. Fixed a factual error: the final loop step is a WhatsApp confirmation, not an SMS alert.
3. Reframed the "100% EXTRACTION ACCURACY" headline with its real testing context, so it reads as evidence rather than a marketing claim.
4. Removed an internal filename reference ("SUBMISSION.md") that means nothing outside this repository.
5. Suggested a concrete real number alongside the abstract optimisation formula for a stronger "explainable, not a black box" story.
6. Flagged the two stock photos as off-theme (one from a Canadian health authority showing unrelated crafts, one borrowed directly from another NGO's own marketing banner) and suggested swapping them for real screenshots of the deployed dashboard, which are both more accurate and more convincing.
