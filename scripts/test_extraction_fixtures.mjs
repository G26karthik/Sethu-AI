// Block B — runs the Intake Agent's real extractReport() (Gemini Flash)
// against the multilingual fixtures in scripts/extraction_fixtures.mjs and
// reports OBSERVED accuracy. This makes a real network call per fixture —
// it is not a mock/unit test, and does not seed or touch Firestore.
//
// Usage (from repo root):
//   $env:GEMINI_API_KEY = "..."     # PowerShell. bash: export GEMINI_API_KEY=...
//   node scripts/test_extraction_fixtures.mjs
//
// Why this exists as a standalone script rather than assumed-passing prose:
// docs/DECISIONS.md and the Block B brief both require reporting *observed*
// extraction accuracy against realistic Telugu/Hindi/code-mixed messages,
// not an assumption. As of this writing this script has NOT been executed
// in this environment because GEMINI_API_KEY was not available — see the
// "Block B — extraction fixtures" entry in docs/DECISIONS.md for the exact
// state this leaves things in, and run this script yourself (or give the
// key to the agent) to get real numbers before treating multilingual
// extraction as verified.

import { extractReport } from "../dashboard/lib/gemini.js";
import { FIXTURES } from "./extraction_fixtures.mjs";

function checkExpectation(fixture, actual) {
  const problems = [];
  const { expect } = fixture;

  if ("facility_code" in expect && actual.facility_code !== expect.facility_code) {
    problems.push(`facility_code: expected "${expect.facility_code}", got "${actual.facility_code}"`);
  }
  if ("item" in expect && actual.item !== expect.item) {
    problems.push(`item: expected "${expect.item}", got "${actual.item}"`);
  }
  if ("confidenceAtLeast" in expect && !(actual.confidence >= expect.confidenceAtLeast)) {
    problems.push(`confidence: expected >= ${expect.confidenceAtLeast}, got ${actual.confidence}`);
  }
  if ("confidenceBelow" in expect && !(actual.confidence < expect.confidenceBelow)) {
    problems.push(`confidence: expected < ${expect.confidenceBelow}, got ${actual.confidence}`);
  }
  return problems;
}

async function main() {
  if (!process.env.GEMINI_API_KEY) {
    console.error(
      "GEMINI_API_KEY is not set — cannot run live extraction fixtures.\n" +
        "This script makes real Gemini API calls; there is no mocked/fabricated path,\n" +
        "because the brief asks for observed accuracy, not an assumption.\n" +
        "Set GEMINI_API_KEY and re-run. See docs/SETUP.md."
    );
    process.exit(1);
  }

  console.log(`Running ${FIXTURES.length} extraction fixtures against live Gemini...\n`);

  let passed = 0;
  const results = [];

  for (const fixture of FIXTURES) {
    process.stdout.write(`  [${fixture.id}] (${fixture.lang}) ... `);
    try {
      const actual = await extractReport(fixture.text);
      const problems = checkExpectation(fixture, actual);
      const ok = problems.length === 0;
      if (ok) passed += 1;
      console.log(ok ? "PASS" : "FAIL");
      results.push({ fixture, actual, problems, ok });
    } catch (err) {
      console.log("ERROR");
      results.push({ fixture, actual: null, problems: [String(err.message || err)], ok: false });
    }
  }

  console.log("\n--- Detail ---\n");
  for (const { fixture, actual, problems, ok } of results) {
    console.log(`${ok ? "PASS" : "FAIL"}  ${fixture.id}  (${fixture.lang})`);
    console.log(`  input: ${fixture.text}`);
    if (actual) {
      console.log(
        `  extracted: facility_code=${JSON.stringify(actual.facility_code)} item=${JSON.stringify(
          actual.item
        )} stock_signal=${actual.stock_signal} confidence=${actual.confidence} detected_language=${
          actual.detected_language
        }`
      );
      console.log(`  restatement_native: ${actual.restatement_native}`);
      console.log(`  confirm_question_native: ${actual.confirm_question_native}`);
    }
    for (const p of problems) console.log(`  ! ${p}`);
    console.log("");
  }

  console.log(`--- Summary: ${passed}/${FIXTURES.length} fixtures passed their stated expectations ---`);
  console.log(
    "Note: 'passed' only checks the objectively-checkable fields (facility_code/item exact match,\n" +
      "confidence banding). detected_language/restatement_native/confirm_question_native quality\n" +
      "for Telugu/Hindi is reported above for human review, not auto-scored — judging translation\n" +
      "quality needs a native speaker, not a string match."
  );

  if (passed < FIXTURES.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
