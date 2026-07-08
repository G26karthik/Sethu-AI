import { useEffect, useState } from "react";
import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { db } from "../firebaseClient.js";

/** facility_reporter's inbound deliveries (Block D.2/D.4) — every
 * still-in-transit dispatch addressed TO their own facility, so they can
 * click "Confirm received." Every query filters by an explicit to_facility
 * match for the same firestore.rules-provability reason documented in
 * useMyFacility.js — a facility_reporter's queries can't be generic. */
export function useMyDispatches(facilityId) {
  const [dispatches, setDispatches] = useState([]);

  useEffect(() => {
    if (!facilityId) return;
    const q = query(
      collection(db, "dispatches"),
      where("to_facility", "==", facilityId),
      where("status", "==", "in_transit"),
      orderBy("dispatched_at", "desc")
    );
    const unsub = onSnapshot(
      q,
      (snap) => setDispatches(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => console.error("useMyDispatches listener error", err)
    );
    return unsub;
  }, [facilityId]);

  return dispatches;
}
