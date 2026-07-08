"""Cloud Run Flask wrapper around the two Vercel Python agent functions
(dashboard/api/agents/forecast.py, dashboard/api/agents/allocate.py).

This is a PARALLEL deployment target, not a replacement for Vercel. The
Vercel functions (dashboard/api/agents/*.py, dashboard/vercel.json,
dashboard/requirements.txt) are untouched by this service and continue to
run exactly as before.

Why this file can import the originals unmodified: both forecast.py and
allocate.py already separate their business logic into a plain `run(...)`
function, called from the Vercel-specific `class handler(BaseHTTPRequestHandler)`
shell only in `do_POST`/`do_GET`. The `run()` functions take plain Python
arguments and return plain dicts -- nothing there depends on
BaseHTTPRequestHandler, self.rfile, self.headers, etc. So this Flask app
imports `run` directly from each module and never touches the `handler`
class at all. No edits to the originals were needed.

Import mechanics: dashboard/api/agents/*.py have no package __init__.py
(Vercel's Python builder treats each api/*.py file as an independent,
self-contained unit -- see the docstring at the top of both files) so they
can't be imported via a normal Python package-relative import. Instead we
add dashboard/api/agents/ to sys.path at module load time and import the
two modules by filename. This mirrors exactly how Vercel itself runs these
files (as standalone modules, not as part of a package).

ADC vs FIREBASE_SERVICE_ACCOUNT: both forecast.py and allocate.py's
`_get_app()` helper does:

    if firebase_admin._apps:
        return firebase_admin.get_app()
    raw = os.environ.get("FIREBASE_SERVICE_ACCOUNT")
    if not raw:
        raise RuntimeError(...)
    cred = credentials.Certificate(json.loads(raw))
    return firebase_admin.initialize_app(cred)

That `if firebase_admin._apps:` check is exactly the "already initialized"
guard Firebase Admin SDKs provide -- calling `firebase_admin.initialize_app()`
a second time raises, so every Admin SDK entry point is expected to check
`_apps` (or catch the ValueError) before initializing. Because that guard
is already there, this module initializes the default app itself, at import
time, using Application Default Credentials (no arguments -- Cloud Run's
attached service account is auto-detected by the Admin SDK). By the time
either agent module's `_get_app()` runs, `firebase_admin._apps` is already
populated, so it takes the `return firebase_admin.get_app()` branch and
never touches `FIREBASE_SERVICE_ACCOUNT` or `credentials.Certificate` at
all. FIREBASE_SERVICE_ACCOUNT must be left UNSET on Cloud Run for this to
be unambiguous (see README.md).
"""

import os
import sys

import firebase_admin
from flask import Flask, jsonify, request

# --- Make dashboard/api/agents/*.py importable without modifying them ---
# This file lives at services/api-agents/app.py; the agents live at
# dashboard/api/agents/*.py, two directories up and back down. Computed
# relative to this file's own location (not the process cwd) so it works
# the same whether gunicorn is launched from the repo root or elsewhere.
_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
_REPO_ROOT = os.path.dirname(os.path.dirname(_THIS_DIR))
_AGENTS_DIR = os.path.join(_REPO_ROOT, "dashboard", "api", "agents")
if _AGENTS_DIR not in sys.path:
    sys.path.insert(0, _AGENTS_DIR)

# --- Initialize Firebase Admin SDK via Application Default Credentials ---
# Must happen BEFORE importing forecast/allocate, so that by the time their
# module-level code (if any) or their _get_app() helper runs at request
# time, firebase_admin._apps is already populated and their
# FIREBASE_SERVICE_ACCOUNT-based branch is never reached. See module
# docstring above for the full guard-check reasoning.
if not firebase_admin._apps:
    firebase_admin.initialize_app()

import allocate  # noqa: E402 - must follow sys.path setup above
import forecast  # noqa: E402 - must follow sys.path setup above

app = Flask(__name__)


@app.route("/", methods=["GET"])
def index():
    return jsonify({
        "ok": True,
        "service": "setu-api-agents",
        "routes": [
            "/forecast (POST)", "/allocate (POST)",
            "/api/agents/forecast (POST)", "/api/agents/allocate (POST)",
        ],
    })


@app.route("/forecast", methods=["POST", "GET"])
@app.route("/api/agents/forecast", methods=["POST", "GET"])
# Second path alias matches dashboard/api/agents/forecast.py's own
# self-call convention in _trigger_allocation()/httpUtil.js's
# triggerForecast() (both hardcode "/api/agents/forecast" and
# "/api/agents/allocate" as sibling-function paths, which was Vercel's
# file-based routing convention). Cloud Run splits Node and Python into two
# separate services with their own path namespaces, so both the short path
# (/forecast, used by this service's own docs/local curl examples) and the
# Vercel-shaped path (used by the actual shared caller code, unmodified)
# need to resolve to the same handler.
def forecast_route():
    # Mirrors forecast.py's class handler(BaseHTTPRequestHandler):
    #   do_GET  -> usage message, 200
    #   do_POST -> reads facility_id/item/district_id from the JSON body,
    #              400 if facility_id or item missing, else run(...).
    if request.method == "GET":
        return jsonify({"ok": True, "agent": "forecast", "usage": "POST { facility_id, item }"}), 200

    body = request.get_json(silent=True) or {}
    facility_id = body.get("facility_id")
    item = body.get("item")
    district_id = body.get("district_id")
    if not facility_id or not item:
        return jsonify({"error": "Body must include facility_id and item"}), 400

    try:
        # forecast.run() takes a `headers` object and calls headers.get(...)
        # (see forecast.py's _base_url()) -- request.headers (a Flask/
        # Werkzeug EnvironHeaders) supports the same .get(...) interface,
        # so it can be passed through directly with no adapter needed.
        result = forecast.run(facility_id, item, request.headers, district_id=district_id)
        return jsonify(result), 200
    except Exception as exc:  # noqa: BLE001 - surface all errors to the caller, same as the Vercel handler
        return jsonify({"ok": False, "error": str(exc)}), 500


@app.route("/allocate", methods=["POST", "GET"])
@app.route("/api/agents/allocate", methods=["POST", "GET"])
def allocate_route():
    # Mirrors allocate.py's class handler(BaseHTTPRequestHandler):
    #   do_GET  -> usage message, 200
    #   do_POST -> reads trigger_facility_id/trigger_item/forecast_snapshot/
    #              district_id from the JSON body, then run(...).
    if request.method == "GET":
        return jsonify({
            "ok": True,
            "agent": "allocate",
            "usage": "POST { trigger_facility_id?, trigger_item?, forecast_snapshot?, district_id? }",
        }), 200

    body = request.get_json(silent=True) or {}
    try:
        result = allocate.run(
            body.get("trigger_facility_id"),
            body.get("trigger_item"),
            body.get("forecast_snapshot"),
            district_id=body.get("district_id"),
        )
        return jsonify(result), 200
    except Exception as exc:  # noqa: BLE001 - surface all errors to the caller, same as the Vercel handler
        return jsonify({"ok": False, "error": str(exc)}), 500


if __name__ == "__main__":
    # Local dev only -- Cloud Run uses gunicorn (see Dockerfile CMD), not
    # this dev server.
    port = int(os.environ.get("PORT", 8080))
    app.run(host="0.0.0.0", port=port, debug=True)
