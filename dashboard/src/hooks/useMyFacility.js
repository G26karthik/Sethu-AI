import { useEffect, useState } from "react";
import { collection, doc, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { db } from "../firebaseClient.js";

/**
 * facility_reporter's scoped view (Block A — RBAC). Every query here
 * includes an explicit facility_id filter matching the signed-in user's
 * own facility_id claim — required for firestore.rules' list rule to
 * provably allow it (see firestore.rules' module comment on why a
 * facility_reporter's queries can't be generic like the district-office
 * dashboard's).
 */
export function useMyFacility(facilityId) {
  const [facility, setFacility] = useState(null);
  const [reports, setReports] = useState([]);

  useEffect(() => {
    if (!facilityId) return;
    const unsub = onSnapshot(doc(db, "facilities", facilityId), (snap) => {
      setFacility(snap.exists() ? { id: snap.id, ...snap.data() } : null);
    });
    return unsub;
  }, [facilityId]);

  useEffect(() => {
    if (!facilityId) return;
    const q = query(
      collection(db, "raw_reports"),
      where("facility_id", "==", facilityId),
      orderBy("timestamp", "desc"),
      limit(10)
    );
    const unsub = onSnapshot(
      q,
      (snap) => setReports(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => console.error("useMyFacility reports listener error", err)
    );
    return unsub;
  }, [facilityId]);

  return { facility, reports };
}
