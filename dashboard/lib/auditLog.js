// Immutable audit log (Block A — ULTIMATE-VISION.md Pillar 5).
//
// Every write that represents a decision or outcome — a report being
// committed, a forecast being computed, a recommendation being created,
// an approval/rejection — also gets one entry here. Documents in
// `audit_log` are never updated or deleted by any code path in this
// repository (there is deliberately no updateAuditLog()/deleteAuditLog()
// export) — that's what "immutable" means operationally for a Firestore
// collection that has no native append-only enforcement of its own.
// firestore.rules additionally denies client-side writes and updates/
// deletes to this collection from every role, including auditor.
//
// Kept deliberately dependency-free (just Admin SDK) so it can be called
// from inside an existing Firestore transaction (tx.set on an audit_log
// ref) wherever a write path already runs one, keeping the state change
// and its audit record atomic.

import { db, FieldValue } from "./firebaseAdmin.js";

// Shared schema (Block A follow-up — see docs/DECISIONS.md, "shared audit
// schema"). This object is an exact copy of
// schemas/audit-log-entry.schema.json at the repo root. It's duplicated
// here — not imported from that file — for the same reason
// dashboard/api/agents/forecast.py and allocate.py duplicate their own copy
// instead of importing it: Vercel packages Node functions and Python
// functions differently, and neither runtime can safely assume it can read
// an arbitrary sibling file outside its own deployment root at runtime
// without dedicated (untested, since there's no live deployment yet)
// bundler configuration. Because it's duplicated, it CAN silently drift —
// that's exactly why scripts/verify_audit_schema_sync.mjs exists: it
// diffs this object, the Python copies, and the canonical JSON file, and
// fails loudly if any of the three disagree. Run it after editing any of
// them.
export const AUDIT_LOG_ENTRY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "event_type",
    "entity_type",
    "entity_id",
    "actor_uid",
    "actor_role",
    "actor_label",
    "before",
    "after",
    "metadata",
  ],
  properties: {
    event_type: { type: "string", minLength: 1 },
    entity_type: { type: "string", minLength: 1 },
    entity_id: { type: "string", minLength: 1 },
    actor_uid: { type: ["string", "null"] },
    actor_role: { type: ["string", "null"] },
    actor_label: { type: "string", minLength: 1 },
    before: { type: ["object", "null"] },
    after: { type: ["object", "null"] },
    metadata: { type: "object" },
  },
};

function typeNameOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function matchesType(value, type) {
  const types = Array.isArray(type) ? type : [type];
  return types.some((t) => {
    if (t === "null") return value === null;
    if (t === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
    if (t === "array") return Array.isArray(value);
    return typeof value === t;
  });
}

/**
 * Minimal, dependency-free JSON Schema subset validator (type,
 * required, additionalProperties:false, minLength) — deliberately not
 * pulling in ajv or a similar library for a handful of flat-object checks,
 * consistent with this codebase's existing bias against heavy dependencies
 * for simple problems (see docs/DECISIONS.md section 2 on Prophet/statsmodels).
 * Returns an array of human-readable error strings; empty means valid.
 */
export function validateAgainstSchema(schema, value) {
  const errors = [];
  const props = schema.properties || {};
  for (const key of schema.required || []) {
    if (!(key in value)) errors.push(`missing required property "${key}"`);
  }
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(value)) {
      if (!(key in props)) errors.push(`unexpected property "${key}" is not in the schema`);
    }
  }
  for (const [key, propSchema] of Object.entries(props)) {
    if (!(key in value)) continue;
    const v = value[key];
    if (propSchema.type && !matchesType(v, propSchema.type)) {
      errors.push(`property "${key}" should be type ${JSON.stringify(propSchema.type)}, got ${typeNameOf(v)}`);
    }
    if (propSchema.minLength !== undefined && typeof v === "string" && v.length < propSchema.minLength) {
      errors.push(`property "${key}" must have length >= ${propSchema.minLength}`);
    }
  }
  return errors;
}

/**
 * @param {object} args
 * @param {string} args.eventType - e.g. "report.created", "report.confirmed",
 *   "forecast.computed", "recommendation.created", "recommendation.approved",
 *   "recommendation.rejected", "dispatch.created", "delivery.confirmed".
 * @param {string} args.entityType - the Firestore collection the event is about, e.g. "raw_reports".
 * @param {string} args.entityId - the affected document's ID.
 * @param {{uid:string|null, role:string|null, label:string}} args.actor - who/what caused this.
 *   For channels with no Firebase identity (WhatsApp/SMS intake), uid/role
 *   are null and label describes the channel (e.g. "whatsapp:+91XXXXXXXXXX"
 *   truncated, or "system:forecast_agent") — never leave actor undefined.
 * @param {object} [args.before] - relevant prior state, or null for a creation event.
 * @param {object} [args.after] - relevant new state.
 * @param {object} [args.metadata] - anything else worth recording (confidence, model, rationale).
 * @param {import("firebase-admin/firestore").Transaction} [tx] - optional; if given, the audit
 *   entry is written as part of the caller's existing transaction.
 */
export function buildAuditEntry({ eventType, entityType, entityId, actor, before = null, after = null, metadata = {} }) {
  if (!eventType || !entityType || !entityId) {
    throw new Error("buildAuditEntry requires eventType, entityType, and entityId");
  }
  if (!actor || (actor.uid === undefined) || (actor.role === undefined) || !actor.label) {
    throw new Error("buildAuditEntry requires an explicit actor {uid, role, label} — never omit it");
  }
  const shape = {
    event_type: eventType,
    entity_type: entityType,
    entity_id: entityId,
    actor_uid: actor.uid,
    actor_role: actor.role,
    actor_label: actor.label,
    before,
    after,
    metadata,
  };
  // Validated BEFORE recorded_at is added — recorded_at is a server-timestamp
  // sentinel object, not part of the caller-supplied shape the schema
  // describes (see schemas/audit-log-entry.schema.json's description).
  const errors = validateAgainstSchema(AUDIT_LOG_ENTRY_SCHEMA, shape);
  if (errors.length) {
    throw new Error(`buildAuditEntry: entry does not match AUDIT_LOG_ENTRY_SCHEMA: ${errors.join("; ")}`);
  }
  return { ...shape, recorded_at: FieldValue.serverTimestamp() };
}

/** Fire-and-forget-safe standalone write (use when the caller has no open transaction). */
export async function writeAuditLog(entry) {
  const ref = db().collection("audit_log").doc();
  await ref.set(buildAuditEntry(entry));
  return ref.id;
}

/** Same shape, but queued onto an existing transaction so the state change and its audit record commit together. */
export function auditLogInTransaction(tx, entry) {
  const ref = db().collection("audit_log").doc();
  tx.set(ref, buildAuditEntry(entry));
  return ref.id;
}
