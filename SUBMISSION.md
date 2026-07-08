# Setu: District Health Resource Network

**Track 3: Smart Health**
**Build with AI: Code for Communities, Hack2Skill x Google Cloud**

One line: Setu turns the WhatsApp stock updates health workers already send into a live district-wide view, forecasting shortages before they happen and recommending exactly which health centre should send what to whom, with a human approving every single move.

---

## The Problem

India runs roughly 1.6 lakh (160,000) Primary Health Centres. Each one tracks medicine stock, patient footfall, bed availability and doctor attendance largely by hand. These centres sit close together on a map, but they operate as isolated islands. A stockout at one facility is completely invisible to the facility next door, even when that neighbour is sitting on surplus of the exact item that just ran out. Today, the district office usually only learns about a shortage after a patient has already been turned away, and the fix then takes days of manual escalation instead of a same day transfer.

This is not a diagnosis problem. It is a coordination problem. Nobody is looking across the whole network in real time and telling facilities what they could do for each other.

Every problem statement in this hackathon track was submitted directly by an MP's office describing a failure they have watched happen again and again. The Smart Health brief names stockouts, unmanaged footfall, unavailable beds and unpredictable doctor attendance as things "currently tracked manually with no real time visibility." Setu targets that gap at the network level, not the single facility level.

## Why This Idea, and Not Something Else

Before committing, the team researched the space carefully to avoid pitching something that already exists. Diagnostic health AI (symptom checkers, TB and retinopathy screening) is a mature, well funded space, and Setu deliberately stays out of it. Hospital ERP systems are built for private hospitals with budgets and IT staff, the wrong fit for resource constrained government PHCs.

What the research found instead: cross facility resource orchestration for PHC networks is essentially an open gap in India. Academic pilots exist, but no deployed India system was found doing this. One industry analysis states it plainly: 160,000 PHCs and over 200 healthcare AI companies, with zero AI infrastructure actually connecting the two. Setu is built for that exact gap.

## The Solution, in Human Terms

A health worker at a Primary Health Centre sends a plain WhatsApp message, the same way they already informally message a supervisor: "stock is low, forty patients came today." No new app, no training session, no smartphone requirement beyond what they already carry.

From there, Setu does the work quietly in the background:

1. **Report.** The health worker's WhatsApp message arrives through a real webhook.
2. **Extract.** Google Gemini reads the plain language message and turns it into structured data: which facility, which item, how urgent, how many patients.
3. **Forecast.** A real forecasting model looks at each facility's reporting history and predicts which one is trending toward a stockout, and roughly when.
4. **Recommend.** An optimisation engine (a genuine linear programming solver, not a guess from a language model) works out the most efficient transfer to prevent that stockout, using real road network distances rather than straight line assumptions.
5. **Approve.** The district office sees the recommendation on a live dashboard, with a plain language reason attached, and a human decides: approve, adjust the quantity, or reject. Nothing ever moves on its own.
6. **Notify.** Once approved, both the sending and receiving facility get a WhatsApp confirmation with the quantity and expected timing.

Every step is visible. Every decision has a stated reason. Every action has a named human owner.

## What Makes This a Genuine AI Solution, Not a Chatbot Wrapper

Gemini is given exactly one narrow job: turning a messy, real world WhatsApp message (including Telugu, Hindi and mixed language phrasing) into clean structured data. It is never asked to guess a forecast or invent a transfer recommendation.

The forecasting and allocation work is done by real, inspectable models: a genuine time series forecasting approach for predicting shortages, and an actual transportation optimisation solver for deciding transfers. This means every recommendation Setu makes can be explained and defended in plain language, not treated as an unexplainable black box. That distinction matters enormously in a government operations context, where trust has to be earned before automation is welcomed.

## Real Results, Not Just a Plan

This was tested for real, end to end, not just described:

- A real WhatsApp message was sent by a live test user, processed by Gemini, forecast, turned into a transfer recommendation, approved by a real signed in district approver account, and produced a real delivery dispatch, all inside one live Firestore backed system.
- The Gemini extraction step was tested against real messages in English, native script Telugu, native script Hindi, Telugu-English code mixed phrasing and Hindi-English code mixed phrasing, with strong, verified accuracy across every language variant.
- The system supports multiple districts at once, with each district office seeing only its own facilities and recommendations, and a separate auditor role able to see across the whole network for oversight. This was verified directly against the live database, not assumed.
- The dashboard is a real, deployed, working product today, not a mockup: a live React and Three.js district network visualisation, wired to live Firestore data, with working sign in, live recommendation cards, and a working approve and notify flow, all reachable through a real deployed URL.

## Built to Be Trusted, Not Just Built to Work

- **Human approval on every single transfer.** No code path anywhere in the system moves medicine without an explicit approval click from a real district office user.
- **Low confidence extractions are flagged, never silently guessed.** If Gemini is not confident about what a message means, a human reviews it.
- **Role based access, structurally enforced.** Facility level reporters, district level approvers, and read only auditors are genuinely different roles with different access, enforced at the database security rules layer itself, not just hidden in the interface.
- **A full audit trail.** Every report, every forecast, every recommendation, and every approval or rejection is logged with a timestamp, so there is always a clear record of what the system suggested and what a human actually chose.
- **Zero budget, fully accessible design.** Every component runs on a free tier, with no credit card required anywhere, which matters directly for equitable access and for any organisation with a limited budget wanting to adopt this.
- **No smartphone app required.** Health workers use WhatsApp, a channel already familiar to almost everyone, which means Setu meets frontline staff exactly where they already are.

## Impact for the Community

For a district health office, this means real time visibility across an entire network of facilities instead of a series of disconnected phone calls. For a frontline health worker, it means a channel they already trust becomes the way they get heard and get resupplied faster. Most importantly, for a patient, it means a much better chance that the medicine they need is already on its way, because somewhere close by, another facility had exactly what was needed and Setu made sure someone found out in time.

The same pattern behind Setu, predict a shortage, recommend a fix, keep a human in charge, generalises far beyond one demo district. It maps directly onto the same coordination gap across every Primary Health Centre network in the country.

## Vision Beyond the Hackathon

Setu is designed from day one to grow into real public health infrastructure rather than stay a one off demo:

- Interoperable with India's national digital health stack (ABDM), resolving facilities and medicines against official registries rather than inventing private codes.
- Multi channel intake, adding SMS and voice call support alongside WhatsApp, so connectivity is never the barrier to being heard.
- Regional language support as a first class default, with a confirm back message in the worker's own language so they can always verify what the system understood.
- A complete delivery loop that tracks a transfer all the way to confirmed delivery, with automatic escalation if a delivery does not confirm in time.
- Clean multi tenant design so many districts can run on the same system, each with its own fully isolated data, without a rewrite.
- A clear, honest data ownership model: the institutional partner who runs a real deployment owns their own data outright, and Setu is infrastructure they run, never a vendor holding their data hostage.

## Technical Snapshot

- **Intake:** Twilio WhatsApp webhook receiving real health worker messages.
- **Extraction:** Google Gemini 2.5 Flash, tuned for structured, constrained extraction.
- **Forecasting:** A real regression based time series model over each facility's report history.
- **Allocation:** A genuine linear programming transportation solver (PuLP), respecting real road network distance via OpenRouteService.
- **Database:** Google Firebase, Cloud Firestore, with role based security rules enforced at the data layer.
- **Authentication:** Firebase Authentication with three structurally distinct roles: facility reporter, district approver, auditor.
- **Dashboard:** React with a live Three.js network visualisation of the district, updating in real time from Firestore.
- **Hosting and compute:** Vercel serverless functions, in both Node.js and Python.
- **Cloud platform:** Google Cloud, with migration to a full institutional Google Cloud deployment underway.

## Closing

Setu is not a pitch about what AI could someday do for public health. It is a working system today: a real WhatsApp message goes in, real Google AI reads it, a real forecasting and optimisation pipeline reasons about it, a real human approves it, and a real notification goes out, all inside one live, deployed product. It is built for the workers already carrying this system on their shoulders every day, in the language and the channel they already use, and it keeps a human in charge of every decision that matters. That is the whole idea: help facilities that are twelve kilometres apart finally see each other, so care never has to wait on a shortage someone nearby could already have solved.
