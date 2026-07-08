// RBAC role constants (Block A — ULTIMATE-VISION.md Pillar 5).
//
// Three structurally distinct roles, per the brief: a role is a fact about
// a Firebase Auth user (custom claim + mirrored users/{uid} doc field), not
// a flag or a naming convention on one login type. Every server-side write
// path that represents a decision checks one of these, explicitly — see
// dashboard/lib/auth.js.

export const ROLE_FACILITY_REPORTER = "facility_reporter";
export const ROLE_DISTRICT_APPROVER = "district_approver";
export const ROLE_AUDITOR = "auditor";

export const ALL_ROLES = [ROLE_FACILITY_REPORTER, ROLE_DISTRICT_APPROVER, ROLE_AUDITOR];

export function isValidRole(role) {
  return ALL_ROLES.includes(role);
}

// Single-district today (see docs/GAP-ANALYSIS.md — multi-tenancy is Block
// F, deliberately sequenced after RBAC so tenant scoping is retrofitted
// once onto a settled shape instead of built twice). Every user/claim
// carries a district_id now, defaulted to this constant, so Block F adds
// *enforcement* rather than adding the field itself.
export const DEFAULT_DISTRICT_ID = "district-nalgonda-demo";
