import { useEffect, useMemo, useRef, useState } from "react";
import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { db } from "../firebaseClient.js";
import { decideRecommendation } from "../lib/api.js";

/**
 * Live-syncs pending recommendations from Firestore, and layers a local
 * "resolved" overlay on top so Approve/Reject get the same immediate,
 * animated feedback setu-design.html had — without fighting the async
 * timing of a Firestore query-based listener naturally dropping a doc once
 * its status changes server-side.
 */
/**
 * Block F.5 (docs/DECISIONS.md §13) — optional `districtId` param, same
 * contract as useFacilities()'s: adds a
 * `where("district_id", "==", districtId)` clause when provided (truthy),
 * leaves the query unchanged when omitted/null (preserves auditor's global
 * visibility).
 */
export function useRecommendations(districtId = null) {
  const [pending, setPending] = useState([]);
  const [overlay, setOverlay] = useState({});
  const timersRef = useRef({});

  useEffect(() => {
    const q = districtId
      ? query(
          collection(db, "recommendations"),
          where("status", "==", "pending"),
          where("district_id", "==", districtId),
          orderBy("created_at", "desc")
        )
      : query(
          collection(db, "recommendations"),
          where("status", "==", "pending"),
          orderBy("created_at", "desc")
        );
    const unsub = onSnapshot(
      q,
      (snap) => setPending(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => console.error("recommendations listener error", err)
    );
    return unsub;
  }, [districtId]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => Object.values(timers).forEach(clearTimeout);
  }, []);

  const list = useMemo(() => {
    const overlaidIds = new Set(Object.keys(overlay));
    const merged = pending
      .filter((r) => !overlaidIds.has(r.id))
      .map((r) => ({ ...r, uiStatus: "pending" }));
    merged.push(...Object.values(overlay));
    merged.sort((a, b) => toMillis(b.created_at) - toMillis(a.created_at));
    return merged;
  }, [pending, overlay]);

  function clearOverlayAfter(id, ms) {
    timersRef.current[id] = setTimeout(() => {
      setOverlay((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, ms);
  }

  async function approve(rec, modifiedQty) {
    setOverlay((prev) => ({ ...prev, [rec.id]: { ...rec, uiStatus: "approving" } }));
    const description = `Approve ${modifiedQty ?? rec.qty} units ${rec.item} (${rec.from_facility} → ${rec.to_facility})`;
    try {
      const result = await decideRecommendation(rec.id, "approve", modifiedQty, description);
      const approvedQty = modifiedQty ?? rec.qty;
      setOverlay((prev) => ({ ...prev, [rec.id]: { ...rec, qty: approvedQty, uiStatus: "approved" } }));
      clearOverlayAfter(rec.id, 2600);
      return result;
    } catch (err) {
      // Block E.2 — this also covers QueuedOfflineError: the action wasn't
      // actually decided (only queued), so the optimistic "approving"
      // overlay is reverted and the card goes back to a normal, clickable
      // "pending" state — App.jsx's handleApprove() shows the "queued"
      // toast. See docs/DECISIONS.md section 12.5 for the disclosed,
      // accepted edge case this implies (a second click on the same card
      // before reconnecting could queue a second, contradictory action;
      // decide.js's own pre-decision status check still guarantees only one
      // of them actually takes effect server-side, never a double-fire).
      setOverlay((prev) => {
        const next = { ...prev };
        delete next[rec.id];
        return next;
      });
      throw err;
    }
  }

  async function reject(rec) {
    setOverlay((prev) => ({ ...prev, [rec.id]: { ...rec, uiStatus: "gone" } }));
    const description = `Reject ${rec.qty} units ${rec.item} (${rec.from_facility} → ${rec.to_facility})`;
    try {
      await decideRecommendation(rec.id, "reject", undefined, description);
      clearOverlayAfter(rec.id, 420);
    } catch (err) {
      // Block E.2 fix, found while wiring the offline queue: this
      // previously swallowed EVERY error (network, server, anything) via a
      // bare console.error and never told the caller — which would also
      // have hidden a queued-offline outcome from the user entirely,
      // undermining the "shows the user their action was queued, not
      // silently swallowed" requirement. Now it reverts the optimistic
      // "gone" overlay (same revert-on-failure shape approve() already
      // had) and rethrows, so App.jsx's handleReject() can distinguish a
      // real failure from a queued one and show the right toast. See
      // docs/DECISIONS.md section 12.5.
      setOverlay((prev) => {
        const next = { ...prev };
        delete next[rec.id];
        return next;
      });
      throw err;
    }
  }

  return { recommendations: list, approve, reject };
}

function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts instanceof Date) return ts.getTime();
  return 0;
}
