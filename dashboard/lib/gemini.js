// Intake Agent's extraction step — the ONE narrow job Gemini does in this
// system (ARCHITECTURE.md section 3.1). It classifies a free-text WhatsApp
// report into structured fields; it never invents a forecast or a transfer
// quantity — that's the Forecast/Allocation agents' job (real math, not an
// LLM guess).

import { GoogleGenAI, Type } from "@google/genai";
import { FACILITIES, ITEM_POOL } from "./domain/facilities.js";
import { STOCK_SIGNALS } from "./domain/constants.js";
import { withRetry } from "./retry.js";

const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

// Block E.1 (docs/DECISIONS.md section 12.1): 3 attempts (1 try + 2 retries),
// 300ms base delay doubling (300ms, 600ms — under 1s of added latency in the
// worst case) before this specific call gives up. Justified against this
// function's actual budget: it runs inside a Node Vercel function with a 30s
// maxDuration (dashboard/vercel.json), is one step in a chain the reporter is
// waiting on synchronously (a WhatsApp reply), and the realistic failure mode
// this guards against is a transient network blip or a momentary Gemini rate
// limit/5xx — not a sustained outage, which retries can't fix regardless of
// count. 3/300ms mirrors the same reasoning used for the other Node call
// sites in this block (twilioClient.js, intakePipeline.js's
// triggerForecast()) for consistency, since none of them has a
// distinguishing reason to pick a different number.
const EXTRACTION_RETRY_ATTEMPTS = 3;
const EXTRACTION_RETRY_BASE_DELAY_MS = 300;

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    facility_code: {
      type: Type.STRING,
      description:
        "Best-guess facility code from the known list, or empty string if the message doesn't clearly name/imply one.",
    },
    item: {
      type: Type.STRING,
      description: "Best-guess medicine/supply item from the known list, or empty string if none is mentioned.",
    },
    stock_signal: {
      type: Type.STRING,
      enum: STOCK_SIGNALS,
      description: "Qualitative stock level implied by the message.",
    },
    footfall: {
      type: Type.INTEGER,
      description: "Patient footfall count mentioned in the message, or -1 if not mentioned.",
    },
    urgency: {
      type: Type.STRING,
      enum: ["low", "medium", "high"],
    },
    confidence: {
      type: Type.NUMBER,
      description: "Your confidence (0.0-1.0) that facility_code, item and stock_signal are all correctly identified.",
    },
    summary: {
      type: Type.STRING,
      description: "One short plain-language sentence summarizing the report, for an audit log.",
    },
    detected_language: {
      type: Type.STRING,
      enum: ["en", "hi", "te", "mixed", "other"],
      description:
        "Primary language of the sender's message: en=English, hi=Hindi, te=Telugu, mixed=code-mixed " +
        "(e.g. Telugu/Hindi words in Latin script mixed with English), other=none of these confidently.",
    },
    restatement_native: {
      type: Type.STRING,
      description:
        "A short, plain-language sentence restating ONLY what was extracted (facility, item, stock level, " +
        "footfall if mentioned) — written in detected_language (use English if detected_language is 'other'). " +
        "Do not mention confidence or ask a question here; that is added separately.",
    },
    confirm_question_native: {
      type: Type.STRING,
      description:
        "A short phrase in detected_language (English if 'other') asking the sender to reply to confirm this " +
        "is correct, or reply with a correction if not. E.g. English: 'Reply YES to confirm, or send a " +
        "correction.' Keep it under 100 characters — this is appended to an SMS/WhatsApp message.",
    },
  },
  required: [
    "facility_code", "item", "stock_signal", "footfall", "urgency", "confidence", "summary",
    "detected_language", "restatement_native", "confirm_question_native",
  ],
};

function buildPrompt(rawText) {
  const facilityList = FACILITIES.map((f) => `${f.code} (${f.name})`).join(", ");
  const itemList = ITEM_POOL.join(", ");
  return `You are the intake extraction step for Setu, a district health resource network. A frontline health worker sent this WhatsApp message about their facility's medicine stock and patient load:

"""${rawText}"""

Known facility codes: ${facilityList}
Known tracked items: ${itemList}

Extract structured fields per the response schema. Rules:
- Only pick a facility_code or item from the known lists above. If the message doesn't clearly name or strongly imply one, leave that field as an empty string — do not guess.
- stock_signal must reflect what the message says about supply level, not patient volume.
- footfall is a patient count only if a number of patients/visits is explicitly mentioned; otherwise -1.
- confidence must honestly reflect extraction certainty. Ambiguous, vague, or off-topic messages should score low (below 0.5).
- Do not fabricate specifics the message does not contain.
- detected_language, restatement_native, and confirm_question_native are for a confirm-back reply sent to this same sender — write them in the sender's own language (see field descriptions), not necessarily English.`;
}

let client = null;
function getClient() {
  if (!client) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY env var is not set. See docs/SETUP.md.");
    }
    client = new GoogleGenAI({ apiKey });
  }
  return client;
}

/**
 * @param {string} rawText - the raw WhatsApp message body.
 * @returns {Promise<{facility_code:string,item:string,stock_signal:string,footfall:number,urgency:string,confidence:number,summary:string}>}
 */
export async function extractReport(rawText) {
  // getClient() throws immediately (before any retry loop) if
  // GEMINI_API_KEY isn't set. Deliberately NOT wrapped in withRetry — a
  // missing/invalid API key is a configuration error, not a transient
  // failure, and will fail identically on every attempt. Retrying it would
  // just burn 900ms of added latency for a guaranteed-identical failure.
  const ai = getClient();

  const parsed = await withRetry(
    async () => {
      const response = await ai.models.generateContent({
        model: MODEL,
        contents: buildPrompt(rawText),
        config: {
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA,
          temperature: 0.1,
        },
      });

      const text = response.text;
      if (!text) {
        throw new Error("Gemini returned an empty extraction response.");
      }

      try {
        return JSON.parse(text);
      } catch (err) {
        throw new Error(`Gemini response was not valid JSON: ${text.slice(0, 200)}`);
      }
    },
    {
      attempts: EXTRACTION_RETRY_ATTEMPTS,
      baseDelayMs: EXTRACTION_RETRY_BASE_DELAY_MS,
      onRetry: (err, attempt) =>
        console.warn(`extractReport: attempt ${attempt} failed (${err.message}), retrying...`),
    }
  );

  const detectedLanguage = ["en", "hi", "te", "mixed", "other"].includes(parsed.detected_language)
    ? parsed.detected_language
    : "other";

  return {
    facility_code: (parsed.facility_code || "").trim(),
    item: (parsed.item || "").trim(),
    stock_signal: STOCK_SIGNALS.includes(parsed.stock_signal) ? parsed.stock_signal : "low",
    footfall: Number.isFinite(parsed.footfall) && parsed.footfall >= 0 ? parsed.footfall : null,
    urgency: ["low", "medium", "high"].includes(parsed.urgency) ? parsed.urgency : "medium",
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0)),
    summary: (parsed.summary || "").trim(),
    detected_language: detectedLanguage,
    restatement_native: (parsed.restatement_native || "").trim(),
    confirm_question_native:
      (parsed.confirm_question_native || "").trim() || "Reply YES to confirm, or send a correction.",
  };
}

/**
 * Builds the actual text sent back to the reporter for the confirm-back loop
 * (Block B). The confidence percentage is computed here, in code, from the
 * already-validated `extracted.confidence` — NOT left to the LLM to state in
 * restatement_native — so the one number this message can't afford to get
 * wrong is never something the model could hallucinate. This is what
 * satisfies the brief's "visible confidence indicator" non-negotiable for
 * this specific AI output.
 * @param {ReturnType<typeof extractReport> extends Promise<infer T> ? T : never} extracted
 */
export function buildConfirmationMessage(extracted) {
  const pct = Math.round((extracted.confidence || 0) * 100);
  const restatement = extracted.restatement_native || extracted.summary || "We received your report.";
  return `${restatement} (${pct}% confidence). ${extracted.confirm_question_native}`;
}
