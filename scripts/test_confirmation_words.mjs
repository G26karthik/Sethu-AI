// Block B — unit tests for isConfirmationReply (no network, no Gemini).
// Run: node scripts/test_confirmation_words.mjs

import { isConfirmationReply } from "../dashboard/lib/domain/confirmationWords.js";

const CASES = [
  { text: "yes", expect: true },
  { text: "YES", expect: true },
  { text: "ok thanks", expect: true },
  { text: "haan", expect: true },
  { text: "हाँ", expect: true },
  { text: "avunu", expect: true },
  { text: "అవును", expect: true },
  { text: "👍", expect: true },
  { text: "PHC-05 lo Amoxicillin almost ayipoindi", expect: false },
  { text: "ok not PHC-04", expect: false, note: "regression fixture — see DECISIONS.md §9.3 (was a false-positive commit)" },
  { text: "haan lekin galat hai", expect: false, note: "affirmative + negation, same class of bug as above" },
  { text: "", expect: false },
  { text: "no that's wrong", expect: false },
];

let failed = 0;
for (const { text, expect, note } of CASES) {
  const actual = isConfirmationReply(text);
  const ok = actual === expect;
  if (!ok) {
    failed += 1;
    console.error(`FAIL  ${JSON.stringify(text)} → ${actual}, expected ${expect}${note ? ` (${note})` : ""}`);
  } else {
    console.log(`PASS  ${JSON.stringify(text)} → ${actual}${note ? ` (${note})` : ""}`);
  }
}

if (failed) {
  console.error(`\n${failed} case(s) failed`);
  process.exit(1);
}
console.log(`\nAll ${CASES.length} cases passed.`);
