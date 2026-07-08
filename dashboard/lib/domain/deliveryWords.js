// Block D.2 — delivery-confirmation reply classifier.
//
// Deliberately a SEPARATE keyword list/function from
// dashboard/lib/domain/confirmationWords.js's isConfirmationReply(), not a
// reuse of it. That function answers a different question — "does this
// reply mean 'yes, the extracted STOCK REPORT is correct'?" (Block B's
// confirm-back loop). This function answers "does this reply mean 'the
// physical DELIVERY arrived'?" (Block D's dispatch loop). Reusing
// isConfirmationReply() here would be wrong in both directions: a bare
// "yes"/"ok" (which IS a confirmation-word match) says nothing about a
// delivery having arrived, and "received"/"delivered"/"aa gaya" (which
// should mean a delivery is confirmed) aren't in AFFIRMATIVE_WORDS at all.
// See docs/DECISIONS.md §11.2 for this judgment call, disclosed rather than
// silently assumed.
//
// Also deliberately NOT restricted to short (<=3 word) replies the way
// isConfirmationReply() is: a reporter confirming a delivery might naturally
// write a longer sentence that also names the facility, e.g. "PHC-04
// received the paracetamol delivery just now" — that should still match.
//
// Known, disclosed limitation: "received"/"delivered" are generic English
// words that could in principle appear inside an unrelated stock report
// ("we received extra insulin from a donor today"). This is a plain keyword
// heuristic, not an AI classifier, and this false-positive risk is real —
// see docs/DECISIONS.md §11.2 for why this tradeoff was accepted rather than
// building a second Gemini classification pass for a hackathon-scope block.
const DELIVERY_KEYWORDS = [
  // English
  "received",
  "delivered",
  "delivery arrived",
  "arrived",
  "got it",
  "reached",
  // Hindi (Devanagari + common Latin transliteration)
  "मिल गया",
  "पहुंच गया",
  "आ गया",
  "aa gaya",
  "aagaya",
  "mil gaya",
  "pahunch gaya",
  "pahuch gaya",
  // Telugu (native script + common Latin transliteration)
  "వచ్చింది",
  "వచ్చాయి",
  "vachindi",
  "vacchindi",
];

function normalize(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+$/g, "")
    .trim();
}

/**
 * @param {string} text - an inbound WhatsApp/SMS message.
 * @returns {boolean} true if the message contains a delivery-confirmation
 *   keyword/phrase anywhere in it.
 */
export function containsDeliveryKeyword(text) {
  const normalized = normalize(text);
  if (!normalized) return false;
  return DELIVERY_KEYWORDS.some((phrase) => normalized.includes(phrase));
}
