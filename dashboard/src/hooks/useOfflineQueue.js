import { useCallback, useEffect, useRef, useState } from "react";
import { getQueuedActions, removeQueuedAction, onQueueChange } from "../lib/offlineQueue.js";
import { replayQueuedRequest, HttpStatusError } from "../lib/api.js";

/**
 * Block E.2 — replays the local offline action queue once connectivity
 * returns, and once on mount (in case the tab was already back online
 * before it was reopened) — per Ultimate_Vision.md Pillar 6 and the brief's
 * explicit instruction to cover both triggers with
 * `window.addEventListener("online", ...)` plus an on-load check.
 *
 * Reports every replay outcome via `push` (this dashboard's existing toast
 * system, dashboard/src/hooks/useToasts.js) — a queued action is never
 * silently swallowed on the way back in, same as it wasn't silently
 * swallowed on the way in. See docs/DECISIONS.md section 12.5 for exactly
 * how each outcome (success, "already decided by someone else", a real
 * rejection, still-offline) is distinguished and worded.
 *
 * @param {(message: string, positive?: boolean) => void} push
 */
export function useOfflineQueue(push) {
  const [queuedCount, setQueuedCount] = useState(0);
  const replayingRef = useRef(false);

  const refreshCount = useCallback(async () => {
    try {
      const items = await getQueuedActions();
      setQueuedCount(items.length);
    } catch {
      // IndexedDB unavailable in this browser/context (e.g. some private-
      // browsing modes) — the queue simply can't persist here. postJson()
      // will surface the original network error normally in that case
      // instead of a "queued" message; disclosed in docs/DECISIONS.md
      // section 12.4 rather than silently assumed to always work.
    }
  }, []);

  const replay = useCallback(async () => {
    if (replayingRef.current) return;
    replayingRef.current = true;
    try {
      let items;
      try {
        items = await getQueuedActions();
      } catch {
        return;
      }
      for (const item of items) {
        const label = item.queueMeta?.description || "A queued action";
        try {
          // eslint-disable-next-line no-await-in-loop -- queued actions are
          // replayed in the order they were queued, deliberately not in
          // parallel, so an approve-then-reject pair (or similar) for the
          // same recommendation resolves in the order the user actually
          // clicked them, not an arbitrary network-timing order.
          const result = await replayQueuedRequest(item.url, item.body);
          // decide.js's reject branch returns a clean 200 { alreadyDecided:
          // true } no-op, and dashboard/api/dispatches/confirm.js returns a
          // clean 200 { alreadyResolved: true } no-op, when the underlying
          // recommendation/dispatch was already decided/confirmed by
          // someone/something else in the meantime — see docs/DECISIONS.md
          // section 12.5 for why both are handled separately from the
          // HttpStatusError branch below (decide.js's approve path throws a
          // 409 instead of returning 200 for the same situation — a
          // deliberate, disclosed inconsistency in the existing endpoints,
          // not something this queue invented). Checking for only one of
          // these two field names was an earlier bug in this file, caught
          // during Block E.1/E.2 verification: a replayed, already-resolved
          // delivery confirmation was reporting a plain "completed" success
          // toast instead of the honest "already resolved" one. Fixed here.
          if (result && (result.alreadyDecided || result.alreadyResolved)) {
            push(`${label} — already decided by the time you reconnected.`, false);
          } else {
            push(`${label} — completed now that you're back online.`, true);
          }
          // eslint-disable-next-line no-await-in-loop
          await removeQueuedAction(item.id);
        } catch (err) {
          if (err instanceof HttpStatusError) {
            // The server was reached and gave a real answer — most commonly
            // a 409 ("Recommendation already approved/rejected") for a
            // queued approve replaying after someone else already decided
            // it. This is the server's existing pre-decision status check
            // in decide.js (verified by reading it — approveTransaction()
            // reads the recommendation's current status inside its own
            // transaction before acting), not new idempotency logic added
            // for this queue — the queue just has to surface it honestly
            // instead of retrying forever or failing silently.
            push(`${label} — could not be completed (${err.message}).`, false);
            // eslint-disable-next-line no-await-in-loop
            await removeQueuedAction(item.id);
            continue;
          }
          // Anything else is a plain network-layer failure — still offline,
          // or a fresh blip. Left queued deliberately (try again on the next
          // "online" event or the next time the app loads), and — fixed
          // during verification, this file's original version had no
          // `break` here — every remaining item in this same pass is left
          // queued too rather than each independently firing its own
          // guaranteed-to-fail request: if the network layer just failed for
          // item N, item N+1 is not meaningfully more likely to succeed a
          // few milliseconds later in the same replay pass. This does mean a
          // non-network, non-HttpStatusError failure (e.g. "You must be
          // signed in" if the session was lost while offline) is also left
          // queued and silently retried rather than surfaced with its own
          // message — a disclosed, narrow gap, see docs/DECISIONS.md
          // section 12.5.
          break;
        }
      }
    } finally {
      replayingRef.current = false;
      refreshCount();
    }
  }, [push, refreshCount]);

  useEffect(() => {
    refreshCount();
    const unsubscribe = onQueueChange(refreshCount);
    return unsubscribe;
  }, [refreshCount]);

  useEffect(() => {
    // On-load check: the brief explicitly calls this out separately from
    // the "online" event listener, since a tab can be reopened after
    // connectivity already returned while it was closed.
    if (typeof navigator !== "undefined" && navigator.onLine) {
      replay();
    }
    window.addEventListener("online", replay);
    return () => window.removeEventListener("online", replay);
  }, [replay]);

  return { queuedCount };
}
