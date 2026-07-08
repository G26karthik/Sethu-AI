// Provisions a Setu user: creates the Firebase Auth account, sets the RBAC
// custom claim (role/district_id/facility_id), and mirrors it into
// Firestore users/{uid} (dashboard/lib/auth.js reads the mirror as a
// fallback for tokens issued before the claim was set).
//
// **Why a script and not an in-app "add user" screen:** this brief's
// Block A asks for RBAC as three structurally distinct roles; it does not
// ask for a self-service admin UI, and building one now would mean
// inventing a fourth "admin" role nowhere named in ULTIMATE-VISION.md or
// the brief. An in-app onboarding flow for *facility* users is explicitly
// Block F's scope.
//
// **OPEN-1 resolution (Block F, docs/DECISIONS.md §13.3) — scoped credential,
// not dual control:** the privileged action here is exactly two calls —
// `auth.createUser()` and `auth.setCustomUserClaims()` — the ones that
// actually mint an identity with a role. Everything else this script does
// (the `users/{uid}` Firestore mirror, the `user.provisioned` audit entry)
// still runs under the same broad `setu-admin-sdk` credential every other
// script in this repo uses, because Firestore access isn't what's being
// restricted here. The two auth-mutation calls now run under a SECOND,
// narrower credential (`FIREBASE_USER_PROVISIONER_SERVICE_ACCOUNT` /
// `.secrets/setu-user-provisioner-sdk.json`) that has ONLY
// `roles/firebaseauth.admin` — no Firestore role at all — via a second
// named Admin SDK app instance (see `loadProvisionerCredential()` and the
// two `initializeApp(..., "appName")` calls in `main()` below). This is
// deliberately NOT a second-human-approval workflow — a single operator
// holding the new scoped credential can still unilaterally mint a
// `district_approver`, same as before. What changes is WHICH credential can
// do that (no longer the same one that also has full Firestore Admin
// access to every collection) and that it is now independently auditable
// and revocable without touching `setu-admin-sdk` at all. See
// `docs/SETUP.md` for the one-time human `gcloud` steps to provision this
// credential, and `docs/DECISIONS.md` §13.3 for what was/wasn't verified.
//
// Usage:
//   cd scripts
//   node create_user.mjs --email approver@example.org --password "temp-pass-123" --role district_approver
//   node create_user.mjs --email reporter@example.org --password "temp-pass-123" --role facility_reporter --facility PHC-02
//   node create_user.mjs --email auditor@example.org --password "temp-pass-123" --role auditor
//
// Requires BOTH the existing `setu-admin-sdk` credential (Firestore mirror +
// audit log, same as seed.mjs) AND the new, scoped `setu-user-provisioner-sdk`
// credential (the actual Auth-mutating calls). See docs/SETUP.md for how to
// provision the second one — this script refuses to fall back to the broad
// credential for the Auth calls if the scoped one isn't configured.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { hostname, userInfo } from "node:os";
import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { ALL_ROLES, isValidRole, DEFAULT_DISTRICT_ID } from "../dashboard/lib/domain/roles.js";
import { facilityByCode } from "../dashboard/lib/domain/facilities.js";
import { writeAuditLog } from "../dashboard/lib/auditLog.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Loads a service-account JSON credential given an env var name and a
// fallback path under .secrets/, throwing a clear, actionable error if
// neither is present. Shared by both the broad (`setu-admin-sdk`) and the
// scoped (`setu-user-provisioner-sdk`) credential loaders below so the two
// stay byte-for-byte consistent in how they resolve — no divergent
// fallback/error-handling logic between them.
function loadCredentialFrom(envVarName, fallbackFileName, { purpose }) {
  if (process.env[envVarName]) {
    return JSON.parse(process.env[envVarName]);
  }
  const keyPath = join(__dirname, "..", ".secrets", fallbackFileName);
  if (!existsSync(keyPath)) {
    throw new Error(
      `No ${purpose} service account found. Set ${envVarName} or place a key at ${keyPath}.`
    );
  }
  return JSON.parse(readFileSync(keyPath, "utf8"));
}

function loadCredential() {
  return loadCredentialFrom("FIREBASE_SERVICE_ACCOUNT", "setu-admin-sdk.json", {
    purpose: "broad Admin SDK (Firestore + audit log)",
  });
}

// The scoped credential for the actual privileged action (minting an
// identity with a role). Deliberately does NOT fall back to the broad
// `setu-admin-sdk` credential on failure — that would defeat the entire
// point of OPEN-1's fix (see docs/DECISIONS.md §13.3). If this throws, the
// script must fail here, loudly, rather than silently reusing
// loadCredential()'s result for the Auth calls below.
function loadProvisionerCredential() {
  try {
    return loadCredentialFrom(
      "FIREBASE_USER_PROVISIONER_SERVICE_ACCOUNT",
      "setu-user-provisioner-sdk.json",
      { purpose: "scoped user-provisioner (roles/firebaseauth.admin only)" }
    );
  } catch (err) {
    throw new Error(
      "create_user.mjs requires a SEPARATE, narrower credential for minting " +
        "Firebase Auth users/roles — the broad setu-admin-sdk credential is " +
        "no longer used for this step (see docs/DECISIONS.md §13.3, OPEN-1 " +
        "resolution). Provision it once with the gcloud commands in " +
        "docs/SETUP.md (\"Scoped user-provisioner service account\"), then " +
        "set FIREBASE_USER_PROVISIONER_SERVICE_ACCOUNT or place the key at " +
        ".secrets/setu-user-provisioner-sdk.json. This is NOT the same file " +
        "as .secrets/setu-admin-sdk.json, and the script will not silently " +
        `fall back to it. Original error: ${err.message}`
    );
  }
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      const value = argv[i + 1];
      out[key] = value;
      i += 1;
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { email, password, role, facility, district = DEFAULT_DISTRICT_ID, name } = args;

  if (!email || !password || !role) {
    console.error("Usage: node create_user.mjs --email <email> --password <password> --role <role> [--facility <code>] [--district <id>] [--name <display name>]");
    console.error(`Valid roles: ${ALL_ROLES.join(", ")}`);
    process.exit(1);
  }
  if (!isValidRole(role)) {
    console.error(`Invalid role "${role}". Valid roles: ${ALL_ROLES.join(", ")}`);
    process.exit(1);
  }
  if (role === "facility_reporter" && !facility) {
    console.error('--facility <code> is required for role "facility_reporter" (e.g. PHC-02).');
    process.exit(1);
  }
  if (facility && !facilityByCode(facility)) {
    console.error(`Unknown facility code "${facility}". See dashboard/lib/domain/facilities.js for valid codes.`);
    process.exit(1);
  }

  // Two separate named Admin SDK app instances in this one process (the
  // Node Admin SDK supports this — `initializeApp(config, appName)`,
  // verified against firebase-admin@13.0.2 per dashboard/package.json, the
  // version actually pinned in this repo, not assumed from memory):
  //   - `firestoreApp`, the existing broad `setu-admin-sdk` credential,
  //     used ONLY for `getFirestore()` calls (the users/{uid} mirror and
  //     the audit log write, via writeAuditLog()'s own db()/firebaseAdmin.js
  //     singleton, which independently reads FIREBASE_SERVICE_ACCOUNT).
  //   - `authApp`, the NEW scoped `setu-user-provisioner-sdk` credential,
  //     used ONLY for `getAuth()` calls (createUser/setCustomUserClaims —
  //     the actual privileged action this fix narrows). Loaded and
  //     initialized before any Auth call is made, so a missing/misconfigured
  //     scoped credential fails loudly here rather than after a user has
  //     already been partially provisioned.
  // Order matters here, not just for readability: `writeAuditLog()` below
  // goes through dashboard/lib/auditLog.js -> dashboard/lib/firebaseAdmin.js,
  // whose own getApp() grabs `getApps()[0]` (the first-initialized app, an
  // existing pattern this script does not change) rather than looking up an
  // app by name. Initializing `firestoreApp` (the broad, Firestore-capable
  // credential) FIRST guarantees writeAuditLog()'s internal db() call
  // resolves to the broad credential, not the scoped Auth-only one, without
  // needing to touch firebaseAdmin.js itself.
  const provisionerCredential = loadProvisionerCredential();
  const firestoreApp = initializeApp({ credential: cert(loadCredential()) }, "setu-admin-sdk");
  const authApp = initializeApp({ credential: cert(provisionerCredential) }, "setu-user-provisioner-sdk");
  const auth = getAuth(authApp);
  const db = getFirestore(firestoreApp);

  let userRecord;
  try {
    userRecord = await auth.createUser({ email, password, displayName: name || email });
  } catch (err) {
    if (err.code === "auth/email-already-exists") {
      userRecord = await auth.getUserByEmail(email);
      console.log(`User ${email} already exists (uid=${userRecord.uid}) — updating role/claims instead of creating.`);
    } else {
      throw err;
    }
  }

  const claims = { role, district_id: district, facility_id: facility || null };
  await auth.setCustomUserClaims(userRecord.uid, claims);

  await db.collection("users").doc(userRecord.uid).set({
    email,
    display_name: name || email,
    role,
    district_id: district,
    facility_id: facility || null,
    created_at: Timestamp.now(),
  });

  // OPEN-1 resolution (docs/DECISIONS.md §13.3): actor/label now names the
  // scoped credential explicitly, not the script file, so an audit-log
  // reader can tell — from the log alone, with no other source — whether a
  // given user.provisioned entry was minted via this narrower path or (if
  // someone bypassed it, e.g. by hand-editing this file to call
  // loadCredential() for both apps) the old broad one. metadata now also
  // carries the scoped credential's own client_email, read directly from
  // the loaded credential JSON, as the strongest available evidence of
  // which identity actually performed the Auth mutation — stronger than
  // `local_user`/`host` below, which remain forensic breadcrumbs only
  // (trivially spoofable by anyone editing this script), not a security
  // control. This is detection/attribution, not prevention: per the
  // explicit, user-confirmed scope for this fix, there is still no second
  // human approval gate, and a single operator holding the scoped
  // credential can still unilaterally mint a district_approver.
  await writeAuditLog({
    eventType: "user.provisioned",
    entityType: "users",
    entityId: userRecord.uid,
    actor: { uid: null, role: null, label: "scoped-admin:user-provisioner" },
    after: { email, role, district_id: district, facility_id: facility || null },
    metadata: {
      local_user: userInfo().username,
      host: hostname(),
      provisioner_service_account: provisionerCredential.client_email,
    },
  });

  console.log(`Provisioned uid=${userRecord.uid} email=${email} role=${role} district=${district} facility=${facility || "n/a"}`);
  console.log(
    "NOTE: custom claims only take effect on a NEW ID token — if this user is already signed in on a client, " +
      "they must sign out/in (or call getIdToken(true)) before the role takes effect."
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
