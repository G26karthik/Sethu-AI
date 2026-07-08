// Shared Firebase Admin SDK singleton for all Node Vercel functions.
//
// Credentials come from the FIREBASE_SERVICE_ACCOUNT env var, which must
// hold the *entire* service account JSON as a single-line string (see
// docs/SETUP.md for how to set this on Vercel). Admin SDK writes bypass
// firestore.rules entirely — this is the only code path allowed to write.

import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

function loadCredential() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT env var is not set. See docs/SETUP.md."
    );
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT is not valid JSON. Paste the full service " +
        "account key file contents as-is (as one env var value)."
    );
  }
}

export function getApp() {
  const existing = getApps();
  if (existing.length) return existing[0];
  return initializeApp({ credential: cert(loadCredential()) });
}

export function db() {
  return getFirestore(getApp());
}

export { FieldValue };
