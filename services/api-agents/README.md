# services/api-agents

Cloud Run deployment of Setu's two agent functions (forecast + allocation),
running **alongside** the existing Vercel deployment -- this is a parallel
target, not a replacement. `dashboard/api/agents/forecast.py`,
`dashboard/api/agents/allocate.py`, `dashboard/vercel.json`, and
`dashboard/requirements.txt` are untouched and continue to serve Vercel
exactly as before.

## What this is

A small Flask app (`app.py`) that imports the `run(...)` function from each
of `dashboard/api/agents/forecast.py` and `dashboard/api/agents/allocate.py`
directly (unmodified) and exposes them as two HTTP routes:

- `POST /forecast` -- body: `{ "facility_id": ..., "item": ..., "district_id": ... }`
- `POST /allocate` -- body: `{ "trigger_facility_id": ..., "trigger_item": ..., "forecast_snapshot": ..., "district_id": ... }`

Both routes also accept `GET` (returns a small usage/status JSON message),
matching the original Vercel handlers' `do_GET`.

The two agent modules' business logic (`run()`) was already cleanly
separated from Vercel's `BaseHTTPRequestHandler` shell (`do_POST`/`do_GET`),
so no changes to those files were needed to reuse them here.

## Firebase Admin SDK: Application Default Credentials, not FIREBASE_SERVICE_ACCOUNT

The Vercel deployment authenticates via a `FIREBASE_SERVICE_ACCOUNT` env var
(a JSON service-account blob) passed to `credentials.Certificate(...)`. That
pattern is Vercel-specific and should **not** be reused on Cloud Run.

Cloud Run instead runs as an attached IAM service account, so the idiomatic
approach is Application Default Credentials (ADC) -- `firebase_admin.initialize_app()`
with no arguments. `app.py` does exactly this at import time, before
importing `forecast`/`allocate`. Both of those modules already guard their
own initialization with `if firebase_admin._apps: return firebase_admin.get_app()`,
so once `app.py` has initialized the default app, the two modules' own
`_get_app()` helpers take that early-return branch and never read
`FIREBASE_SERVICE_ACCOUNT` or call `credentials.Certificate(...)` at all.

**Leave `FIREBASE_SERVICE_ACCOUNT` UNSET on Cloud Run.** Setting it is
unnecessary (it will never be read) and, more importantly, would mean a
service-account JSON blob sitting in Cloud Run env config for no benefit.
Instead, grant the Cloud Run service's runtime service account the IAM
roles it needs against the target Firebase project (typically
`roles/datastore.user` for Firestore read/write; add others if the agents'
Firestore usage grows).

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `OPENROUTESERVICE_API_KEY` | Optional | Used by `allocate.py` for real road-network distances via OpenRouteService's Matrix API. If unset, `allocate.py` degrades per-pair to a haversine (straight-line) distance fallback -- see `_resolve_distances_km` in `allocate.py`. Not a hard failure either way. |
| `FIREBASE_SERVICE_ACCOUNT` | **Leave unset** | Vercel-only pattern. See above. |
| `PUBLIC_BASE_URL` | Optional | `forecast.py` uses this (via `_base_url`) to know where to POST to trigger the allocation agent when a forecast is at risk. On Cloud Run, set this to this service's own base URL (e.g. `https://<service>-<hash>-<region>.a.run.app`) so the forecast-to-allocate self-call resolves correctly instead of falling back to request headers. |
| `PORT` | Set by Cloud Run automatically | Do not set manually; gunicorn binds to it. Defaults to `8080` locally. |

## Build and run locally

Build context **must be the repo root** (the Dockerfile reaches into
`dashboard/api/agents/`):

```bash
# From the repo root (C:\Users\saita\Downloads\Project AI for Community):
docker build -f services/api-agents/Dockerfile -t setu-api-agents .

docker run --rm -p 8080:8080 \
  -e OPENROUTESERVICE_API_KEY=your-key-if-you-have-one \
  setu-api-agents
```

This container relies on ADC for Firebase Admin. Locally, that means either:

- Running with `GOOGLE_APPLICATION_CREDENTIALS` pointed at a local
  service-account key file (mount it into the container and set the env
  var to its in-container path), or
- Running `gcloud auth application-default login` on the host and mounting
  `~/.config/gcloud` into the container.

Without one of those, any request that touches Firestore will fail at
`firebase_admin.initialize_app()` / the first Firestore call -- expected in
a sandboxed environment with no credentials available at all.

Sanity-check once running:

```bash
curl http://localhost:8080/
curl http://localhost:8080/forecast   # GET -> usage message
curl -X POST http://localhost:8080/forecast \
  -H "Content-Type: application/json" \
  -d '{"facility_id": "some-id", "item": "some-item"}'
```

## Recommended `gcloud run deploy` flags (not run by this task)

```bash
gcloud run deploy setu-api-agents \
  --source . \
  --region asia-south1 \
  --timeout 120 \
  --memory 512Mi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 3 \
  --no-allow-unauthenticated \
  --set-env-vars OPENROUTESERVICE_API_KEY=...,PUBLIC_BASE_URL=https://<this-service-url>
```

- `--timeout 120`: Vercel's existing `maxDuration` for these functions is 60s
  (`dashboard/vercel.json`). Cloud Run supports up to 3600s, but leaving it
  fully unbounded isn't warranted by any evidence of these functions needing
  more than a few seconds in practice (no runtime profiling exists for
  either agent). 120s gives a bit more headroom than Vercel had -- covers a
  slow PuLP/CBC solve or a slow OpenRouteService round trip plus retries --
  without leaving the door open to a runaway request holding a Cloud Run
  instance (and its cost) indefinitely.
- `--memory 512Mi` / `--cpu 1`: modest defaults; PuLP/CBC and firebase-admin
  are not memory-hungry for this workload's scale (a handful of facilities
  and items per district). Increase only if profiling in the actual Cloud
  Run environment shows a need.
- `--no-allow-unauthenticated`: these are internal agent endpoints
  (forecast triggers allocate directly via HTTP), not public-facing pages;
  prefer requiring IAM/IAP auth or a shared secret over open public access.
  Adjust based on how the rest of the Cloud Run deployment plan (calling
  services, schedulers, etc.) is set up.
