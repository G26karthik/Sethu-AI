// Block E.2 — minimal, hand-rolled service worker (Ultimate_Vision.md
// Pillar 6: "offline-first dashboard (service worker + local queue)").
// See docs/DECISIONS.md section 12.4 for the full scope note this
// implements; summarized here since this file has no access to that doc:
//
// Hand-rolled rather than a plugin (e.g. vite-plugin-pwa): no service-
// worker/PWA plugin was already a dependency in dashboard/package.json
// (checked before writing this file), and this project has a documented
// bias against adding a dependency for a problem plain code solves just as
// well (docs/DECISIONS.md section 2's OLS-vs-Prophet framing, and the
// hand-rolled JSON-schema validators in dashboard/lib/auditLog.js) — this
// SW's job is narrow enough not to need one.
//
// Scope, stated plainly: this SW does NOT precache Vite's fingerprinted
// build output (e.g. `index-<hash>.js`) — it cannot know those filenames
// ahead of time without a build-time step, and guessing would be a
// fabricated capability, not a real one. Instead it opportunistically
// caches whatever the browser has already fetched once (a runtime,
// network-first-with-cache-fallback strategy) for same-origin GET requests,
// and NEVER caches anything under /api/ — those responses are dynamic and
// must never be served stale. Practical consequence: a tab already open
// when connectivity drops keeps working regardless of this SW (the action
// queue lives in IndexedDB, independent of it — see
// dashboard/src/lib/offlineQueue.js); a PREVIOUSLY VISITED tab reopened
// while still offline has a reasonable chance of loading from this runtime
// cache; a tab that has never been opened before going offline will not
// load — there is nothing to precache it with. Disclosed, not an oversight.
//
// This SW does NOT intercept POST requests at all (see the early return
// below) — the action queue's network-failure detection
// (dashboard/src/lib/api.js's postJson()) depends on fetch() rejecting
// naturally for a failed POST; a service-worker-level fallback response
// here would mask that signal from the page.

const RUNTIME_CACHE = "setu-runtime-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== RUNTIME_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // don't touch Firestore/Gemini/Twilio/etc.
  if (url.pathname.startsWith("/api/")) return; // never cache dynamic API responses

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match("/")))
  );
});
