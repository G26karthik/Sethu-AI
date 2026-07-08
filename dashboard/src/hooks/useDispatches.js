import { useEffect, useState } from "react";
import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { db } from "../firebaseClient.js";

/** District-office view (Block D.4): every dispatch that's either still in
 * transit or has been escalated for missing its confirmation window — the
 * two states a district_approver/auditor actually needs to act on or watch.
 * Delivered dispatches are deliberately excluded here (they need no
 * attention); a full history view is a future addition, not this block's
 * scope.
 *
 * Block F.5 (docs/DECISIONS.md §13) — optional `districtId` param, same
 * contract as the other district-office hooks: adds a
 * `where("district_id", "==", districtId)` clause when provided (truthy),
 * unchanged when omitted/null. */
export function useDispatches(districtId = null) {
  const [dispatches, setDispatches] = useState([]);

  useEffect(() => {
    const q = districtId
      ? query(
          collection(db, "dispatches"),
          where("status", "in", ["in_transit", "escalated"]),
          where("district_id", "==", districtId),
          orderBy("dispatched_at", "desc")
        )
      : query(
          collection(db, "dispatches"),
          where("status", "in", ["in_transit", "escalated"]),
          orderBy("dispatched_at", "desc")
        );
    const unsub = onSnapshot(
      q,
      (snap) => setDispatches(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => console.error("dispatches listener error", err)
    );
    return unsub;
  }, [districtId]);

  return dispatches;
}
