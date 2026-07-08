// Block B — confirm-back loop. Classifies an inbound reply to a pending
// confirmation as either "yes, commit it" or "treat this as a correction and
// re-extract." This is a plain keyword heuristic, NOT an AI classification —
// deliberately so: it doesn't need a confidence indicator or a "why" (the
// brief's non-negotiable on visible confidence applies to AI-generated
// outputs; this is a fixed, inspectable rule, the same category of thing as
// STOCK_SIGNAL_TO_LEVEL in constants.js).
//
// Known limitation, disclosed rather than hidden: this only recognizes a
// SHORT reply that IS essentially just an affirmative word. A reply like
// "yes but also send paracetamol" will NOT match (correctly treated as a
// correction/new info, not a bare confirmation) — but a highly unusual short
// phrasing not in this list (e.g. a regional word not covered here) would be
// misclassified as a correction and just trigger one extra re-extraction
// round rather than silently committing the wrong thing, which is the safer
// failure direction for a system with a "no silent auto-accept" non-negotiable.
//
// Fixed false-positive (see docs/DECISIONS.md §9.3): a short reply like
// "ok not PHC-04" used to match on the word "ok" alone and get committed as
// a plain confirmation of the *original* extraction — exactly the silent
// wrong-commit this confirm-back loop exists to prevent. A reply is now
// disqualified from matching as a bare confirmation if it contains a
// negation word (English/Hindi/Telugu) or any digit (facility codes and
// quantities are always digit-bearing), even if it also contains an
// affirmative word — that combination means the reporter is correcting
// something, not confirming it.

const AFFIRMATIVE_WORDS = new Set([
  // English
  "yes", "yeah", "yep", "yup", "y", "ok", "okay", "k", "correct", "right",
  "confirm", "confirmed", "sure", "fine", "good", "true",
  // Hindi (Devanagari + common Latin transliteration)
  "हाँ", "हां", "जी", "ठीक", "ठीक है", "सही", "सही है", "haan", "han", "theek",
  "theek hai", "sahi", "sahi hai", "ji",
  // Telugu (Telugu script + common Latin transliteration)
  "అవును", "సరే", "సరైనది", "avunu", "avunu sir", "sare", "sarainadi",
  // common emoji affirmatives
  "👍", "✅",
]);

// Negation words that, if present anywhere in a short reply, mean the reply
// is a correction even though it also contains an affirmative word (e.g.
// "ok not PHC-04", "haan lekin galat hai").
const NEGATION_WORDS = new Set([
  // English
  "not", "no", "nope", "never", "wrong", "incorrect", "don't", "dont",
  // Hindi (Devanagari + Latin transliteration)
  "नहीं", "ना", "mat", "nahi", "nahin", "galat",
  // Telugu (Telugu script + Latin transliteration)
  "కాదు", "లేదు", "kaadu", "kadu", "ledu",
]);

function normalize(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+$/g, "")
    .trim();
}

/**
 * @param {string} text - the reporter's reply to a pending confirmation question.
 * @returns {boolean} true if this reply should be treated as "yes, commit as-is."
 */
export function isConfirmationReply(text) {
  const normalized = normalize(text);
  if (!normalized) return false;
  if (AFFIRMATIVE_WORDS.has(normalized)) return true;
  // Allow a short affirmative plus trailing filler ("yes sir", "ok thanks")
  // without accidentally matching a genuinely new/corrected report, which is
  // realistically much longer than a couple of words.
  const words = normalized.split(/\s+/);
  if (words.length > 3) return false;
  // A digit (facility code, quantity) or a negation word anywhere in a short
  // reply means this is a correction riding along with a filler affirmative
  // word, not a bare "yes" — see §9.3 fix note above.
  if (/\d/.test(normalized)) return false;
  if (words.some((w) => NEGATION_WORDS.has(w))) return false;
  return words.some((w) => AFFIRMATIVE_WORDS.has(w));
}
