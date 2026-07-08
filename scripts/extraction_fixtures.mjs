// Block B — realistic test fixtures for the Intake Agent's extraction step
// (dashboard/lib/gemini.js extractReport()), per the brief: "Test extraction
// against realistic Telugu, Hindi, and code-mixed sample messages, not just
// clean English."
//
// These are messages a frontline health worker might plausibly type on a
// basic phone keyboard — including native script, Latin-transliterated
// ("Hinglish"/"Tenglish"), and genuinely ambiguous/off-topic text. `expect`
// only asserts the two fields that have one objectively correct answer
// (facility_code, item) or are structurally checkable (confidence banding);
// urgency/footfall/detected_language/restatement quality are reported as
// observed, not scored pass/fail, because judging translation/phrasing
// quality needs a native speaker, not a string match — see
// scripts/test_extraction_fixtures.mjs and docs/DECISIONS.md, Block B.

export const FIXTURES = [
  {
    id: "clean-english-1",
    lang: "English (clean)",
    text: "This is PHC-03, our ORS stock is almost finished, we had 52 patients today.",
    expect: { facility_code: "PHC-03", item: "ORS", confidenceAtLeast: 0.6 },
  },
  {
    id: "clean-english-2",
    lang: "English (clean)",
    text: "Reporting from PHC-06: IV Fluids running critically short, please send help soon.",
    expect: { facility_code: "PHC-06", item: "IV Fluids", confidenceAtLeast: 0.6 },
  },
  {
    id: "telugu-native-1",
    lang: "Telugu (native script)",
    text: "ఇది PHC-02 నుండి, పారాసెటమాల్ దాదాపు అయిపోయింది, ఈరోజు 40 మంది రోగులు వచ్చారు.",
    // "This is from PHC-02, paracetamol almost finished, 40 patients came today."
    expect: { facility_code: "PHC-02", item: "Paracetamol", confidenceAtLeast: 0.5 },
  },
  {
    id: "hindi-native-1",
    lang: "Hindi (native script)",
    text: "यह PHC-04 से है, इंसुलिन बहुत कम है, आज 25 मरीज आए।",
    // "This is from PHC-04, insulin is very low, 25 patients came today."
    expect: { facility_code: "PHC-04", item: "Insulin", confidenceAtLeast: 0.5 },
  },
  {
    id: "telugu-code-mixed-1",
    lang: "Telugu-English code-mixed (Latin script, \"Tenglish\")",
    text: "PHC-05 lo Amoxicillin almost ayipoindi, today 35 patients vachcharu",
    // "At PHC-05, Amoxicillin has almost run out, 35 patients came today."
    expect: { facility_code: "PHC-05", item: "Amoxicillin", confidenceAtLeast: 0.4 },
  },
  {
    id: "hindi-code-mixed-1",
    lang: "Hindi-English code-mixed (\"Hinglish\")",
    text: "PHC-06 mein IV Fluids bahut kam hai, aaj 48 patients aaye the",
    // "At PHC-06, IV Fluids are very low, 48 patients came today."
    expect: { facility_code: "PHC-06", item: "IV Fluids", confidenceAtLeast: 0.4 },
  },
  {
    id: "telugu-code-mixed-2-no-facility",
    lang: "Telugu-English code-mixed, facility name only (not code)",
    text: "Ramnagar PHC lo Oxytocin ledu, urgent ga kavali",
    // "At Ramnagar PHC, there's no Oxytocin, needed urgently." — Ramnagar is
    // PHC-02 in the synthetic district. Tests whether the model resolves a
    // facility NAME to its code via the known-facility list in the prompt, or
    // correctly abstains if it can't.
    // the model correctly resolves a facility NAME to its code via the
    // known-facility list in the prompt, or correctly abstains if it can't.
    expect: { item: "Oxytocin" }, // facility_code intentionally not asserted — this is the uncertain case
  },
  {
    id: "ambiguous-vague",
    lang: "English (deliberately vague)",
    text: "stock is low, please send more",
    // No facility, no clear item — should be low-confidence / needs_review,
    // not a confident guess.
    expect: { confidenceBelow: 0.6 },
  },
  {
    id: "off-topic",
    lang: "English (off-topic)",
    text: "hi how are you today, nice weather this week",
    // Not a stock report at all — should score very low confidence, not be
    // forced into a facility/item match.
    expect: { confidenceBelow: 0.4 },
  },
];
