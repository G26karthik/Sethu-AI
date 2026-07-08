// ABDM National Drug Registry resolution — ULTIMATE-VISION.md Pillar 1.
//
// Honest state of this integration, checked at build time (see
// docs/DECISIONS.md Block A section for sources): the National Drug
// Registry was launched under ABDM and uses SNOMED CT-aligned identifiers,
// but — unlike the Health Facility Registry (see hfrRegistry.js), which
// has a documented public sandbox endpoint — no public developer sandbox
// endpoint for Drug Registry search/lookup was found as of this build.
// Building a fake endpoint here would be worse than admitting the gap: it
// would look integrated on a stack trace while silently never resolving
// anything. So this module is fallback-only today, with the same shape
// (`status`, `code`) hfrRegistry.js uses, so swapping in a real call is a
// drop-in change to resolveDrugRegistryCode() alone once NHA documentation
// or an equivalent verified endpoint exists — nothing else in the codebase
// needs to change.
//
// DRUG_REGISTRY_ENDPOINT is left as a config knob (unset today) so this
// can be wired up without a code change once a real endpoint is confirmed.

function hasCredentials() {
  return Boolean(process.env.DRUG_REGISTRY_ENDPOINT && process.env.DRUG_REGISTRY_API_KEY);
}

/**
 * @param {string} itemName - one of ITEM_POOL in facilities.js.
 * @returns {Promise<{status:"resolved"|"no_match"|"not_available", code:string|null}>}
 */
export async function resolveDrugRegistryCode(itemName) {
  if (!hasCredentials()) {
    return {
      status: "not_available",
      code: null,
      reason:
        "No public ABDM Drug Registry sandbox endpoint was available to integrate against at build time " +
        "(verified via web search, see docs/DECISIONS.md). DRUG_REGISTRY_ENDPOINT/DRUG_REGISTRY_API_KEY are " +
        "config knobs for whenever one is published — unset today, so every item uses the internal fallback ID.",
    };
  }
  try {
    const res = await fetch(`${process.env.DRUG_REGISTRY_ENDPOINT}?name=${encodeURIComponent(itemName)}`, {
      headers: { authorization: `Bearer ${process.env.DRUG_REGISTRY_API_KEY}` },
    });
    if (!res.ok) return { status: "no_match", code: null };
    const data = await res.json();
    return data.code ? { status: "resolved", code: data.code } : { status: "no_match", code: null };
  } catch (err) {
    return { status: "no_match", code: null, error: err.message };
  }
}

/** Clearly-flagged internal fallback — a slug, never confusable with a real SNOMED CT-aligned Drug Registry code. */
export function internalFallbackDrugCode(itemName) {
  return `INTERNAL-PENDING-DRUGREG:${itemName.toLowerCase().replace(/\s+/g, "-")}`;
}
