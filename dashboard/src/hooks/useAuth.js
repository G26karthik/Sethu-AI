import { useEffect, useState } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../firebaseClient.js";

/**
 * Resolves the signed-in user's RBAC role (Block A). Custom claims are the
 * fast path (already on the ID token result); if a token was issued before
 * a role claim was set (see scripts/create_user.mjs's note on this), this
 * falls back to reading the mirrored users/{uid} Firestore doc — matching
 * the same fallback dashboard/lib/auth.js uses server-side, so client and
 * server never disagree about a user's role because of caching alone.
 */
export function useAuth() {
  const [state, setState] = useState({ loading: true, user: null, role: null, districtId: null, facilityId: null, error: null });

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setState({ loading: false, user: null, role: null, districtId: null, facilityId: null, error: null });
        return;
      }
      try {
        const tokenResult = await user.getIdTokenResult();
        let role = tokenResult.claims.role || null;
        let districtId = tokenResult.claims.district_id || null;
        let facilityId = tokenResult.claims.facility_id || null;
        if (!role) {
          const snap = await getDoc(doc(db, "users", user.uid));
          if (snap.exists()) {
            const data = snap.data();
            role = data.role || null;
            districtId = data.district_id || districtId;
            facilityId = data.facility_id || facilityId;
          }
        }
        setState({ loading: false, user, role, districtId, facilityId, error: role ? null : "signed-in-no-role" });
      } catch (err) {
        setState({ loading: false, user, role: null, districtId: null, facilityId: null, error: err.message });
      }
    });
    return unsub;
  }, []);

  async function login(email, password) {
    await signInWithEmailAndPassword(auth, email, password);
  }

  async function logout() {
    await signOut(auth);
  }

  return { ...state, login, logout };
}

/** Firebase ID token for Authorization: Bearer headers on API calls (see dashboard/src/lib/api.js). */
export async function getIdToken() {
  if (!auth.currentUser) return null;
  return auth.currentUser.getIdToken();
}
