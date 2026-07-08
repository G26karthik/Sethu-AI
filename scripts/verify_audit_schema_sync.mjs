#!/usr/bin/env node
/**
 * Block A follow-up: "the two implementations can't silently drift in
 * shape as fields get added."
 *
 * There are three copies of the audit-log-entry shape in this repo, by
 * necessity rather than choice — see the comments next to each for why
 * none of them can simply import one of the others:
 *   1. schemas/audit-log-entry.schema.json   (canonical, human-readable)
 *   2. dashboard/lib/auditLog.js             (AUDIT_LOG_ENTRY_SCHEMA)
 *   3. dashboard/api/agents/forecast.py      (AUDIT_LOG_ENTRY_SCHEMA)
 *   4. dashboard/api/agents/allocate.py      (AUDIT_LOG_ENTRY_SCHEMA)
 *
 * This script loads all four, strips them down to the structural facts
 * that matter (type / required / additionalProperties / per-property
 * type+minLength — NOT free-text "description" fields, which are allowed
 * to differ), and fails loudly with a diff if any of them disagree.
 *
 * Run this after editing the schema in any one of those four places.
 * There is no CI yet (see docs/GAP-ANALYSIS.md) so this is currently a
 * manual step, not an automated gate — that gap is itself worth closing
 * in a later block, but is out of scope for this follow-up.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");

function normalize(schema) {
  const props = schema.properties || {};
  const normProps = {};
  for (const key of Object.keys(props).sort()) {
    const p = props[key];
    normProps[key] = {
      type: p.type,
      ...(p.minLength !== undefined ? { minLength: p.minLength } : {}),
    };
  }
  return {
    type: schema.type,
    additionalProperties: schema.additionalProperties,
    required: [...(schema.required || [])].sort(),
    properties: normProps,
  };
}

function diff(name, expected, actual) {
  const e = JSON.stringify(expected, null, 2);
  const a = JSON.stringify(actual, null, 2);
  if (e !== a) {
    return `${name} does not match canonical schema:\n--- canonical\n${e}\n--- ${name}\n${a}`;
  }
  return null;
}

const canonical = JSON.parse(
  readFileSync(join(repoRoot, "schemas", "audit-log-entry.schema.json"), "utf8")
);
const canonicalNorm = normalize(canonical);

const { AUDIT_LOG_ENTRY_SCHEMA: jsSchema } = await import(
  pathToFileURL(join(repoRoot, "dashboard", "lib", "auditLog.js")).href
);
const jsNorm = normalize(jsSchema);

function pythonSchemaAsJson(pyFile) {
  const dir = dirname(pyFile);
  const modName = "mod_under_test";
  const code = [
    "import sys, json, importlib.util",
    `spec = importlib.util.spec_from_file_location(${JSON.stringify(modName)}, ${JSON.stringify(pyFile)})`,
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "print(json.dumps(mod.AUDIT_LOG_ENTRY_SCHEMA))",
  ].join("\n");
  const out = execFileSync("python", ["-c", code], { cwd: dir, encoding: "utf8" });
  return JSON.parse(out);
}

const forecastPath = join(repoRoot, "dashboard", "api", "agents", "forecast.py");
const allocatePath = join(repoRoot, "dashboard", "api", "agents", "allocate.py");

const forecastNorm = normalize(pythonSchemaAsJson(forecastPath));
const allocateNorm = normalize(pythonSchemaAsJson(allocatePath));

const problems = [
  diff("dashboard/lib/auditLog.js", canonicalNorm, jsNorm),
  diff("dashboard/api/agents/forecast.py", canonicalNorm, forecastNorm),
  diff("dashboard/api/agents/allocate.py", canonicalNorm, allocateNorm),
].filter(Boolean);

if (problems.length) {
  console.error("AUDIT SCHEMA DRIFT DETECTED:\n");
  console.error(problems.join("\n\n"));
  process.exit(1);
}

console.log("OK: schemas/audit-log-entry.schema.json, dashboard/lib/auditLog.js,");
console.log("    dashboard/api/agents/forecast.py, and allocate.py all agree.");
