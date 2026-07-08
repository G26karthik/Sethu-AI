// Block E.2 — local action queue (Ultimate_Vision.md Pillar 6: "actions
// taken without connectivity sync once it returns, rather than simply
// failing"). See docs/DECISIONS.md section 12.4 for the full scope note.
//
// IndexedDB, not localStorage: localStorage is synchronous-only (blocks the
// main thread) and has a small, string-only size limit — a poor fit for a
// queue that may hold several pending action payloads at once. IndexedDB is
// async, structured-clone-friendly, and has a much larger practical quota.
//
// This module is hand-rolled (no dependency added) — this is a handful of
// object-store operations, not a case that needs a wrapper library, and
// this codebase already has a documented bias against adding dependencies
// for problems plain code solves just as well (docs/DECISIONS.md section 2).

const DB_NAME = "setu-offline-queue";
const DB_VERSION = 1;
const STORE_NAME = "actions";

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this browser."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function requestToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let idCounter = 0;
function makeId() {
  idCounter += 1;
  return `queued-${Date.now()}-${idCounter}`;
}

/**
 * @param {{url:string, body:object, queueMeta:{type:string, description:string}}} action
 * @returns {Promise<{id:string, url:string, body:object, queueMeta:object, queuedAt:number}>}
 */
export async function enqueueAction(action) {
  const db = await openDb();
  const entry = {
    id: makeId(),
    url: action.url,
    body: action.body,
    queueMeta: action.queueMeta || {},
    queuedAt: Date.now(),
  };
  const tx = db.transaction(STORE_NAME, "readwrite");
  await requestToPromise(tx.objectStore(STORE_NAME).add(entry));
  notifyListeners();
  return entry;
}

export async function getQueuedActions() {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readonly");
  const all = await requestToPromise(tx.objectStore(STORE_NAME).getAll());
  return all.sort((a, b) => a.queuedAt - b.queuedAt);
}

export async function removeQueuedAction(id) {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  await requestToPromise(tx.objectStore(STORE_NAME).delete(id));
  notifyListeners();
}

// Plain listener set, not a full event-emitter dependency, so any
// hook/component that renders a "N queued" indicator (see
// dashboard/src/hooks/useOfflineQueue.js) can react to enqueue/dequeue
// without polling.
const listeners = new Set();
export function onQueueChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function notifyListeners() {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // A listener's own bug must never break the queue itself.
    }
  });
}

/**
 * Thrown by dashboard/src/lib/api.js's postJson() when a queueable action's
 * fetch() call fails at the network layer (not a real 4xx/5xx from our own
 * API — see api.js for exactly how that distinction is made) and the action
 * has been written to the local queue instead of being lost. Callers should
 * catch this specifically to show a "queued, not failed" message rather
 * than a generic error — see docs/DECISIONS.md section 12.5.
 */
export class QueuedOfflineError extends Error {
  constructor(entry) {
    super("You appear to be offline — this action has been queued and will run once you're back online.");
    this.name = "QueuedOfflineError";
    this.entry = entry;
  }
}
