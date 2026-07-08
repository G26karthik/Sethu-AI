import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../firebaseClient.js";

/**
 * Block F.5 (docs/DECISIONS.md §13) — optional `districtId` param. When
 * provided (truthy — a district_approver session), adds a
 * `where("district_id", "==", districtId)` clause so a district_approver
 * only ever sees their own district's facilities, matching the
 * firestore.rules-level scoping added in Block F.3 (a district_approver's
 * query MUST self-filter by district_id or Firestore rejects it outright —
 * see that file's comment). When omitted/null (an auditor session, whose
 * rules-level access is intentionally unconditional), the query is
 * unchanged from pre-F.5 — this preserves auditor's global visibility.
 */
export function useFacilities(districtId = null) {
  const [facilities, setFacilities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const q = districtId
      ? query(collection(db, "facilities"), where("district_id", "==", districtId))
      : query(collection(db, "facilities"));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.id > b.id ? 1 : -1));
        setFacilities(list);
        setLoading(false);
      },
      (err) => {
        console.error("facilities listener error", err);
        setError(err);
        setLoading(false);
      }
    );
    return unsub;
  }, [districtId]);

  return { facilities, loading, error };
}

/** Derives a deduped edge list [[idA, idB], ...] from each facility's `connections` field. */
export function edgesFromFacilities(facilities) {
  const seen = new Set();
  const edges = [];
  for (const f of facilities) {
    for (const otherId of f.connections || []) {
      const key = [f.id, otherId].sort().join("::");
      if (!seen.has(key)) {
        seen.add(key);
        edges.push([f.id, otherId]);
      }
    }
  }
  return edges;
}
