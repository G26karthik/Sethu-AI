"""Dev utility: exercises the Forecast and Allocation agents' core logic
directly against the live Firestore database, without going through Vercel.
Useful for verifying the math/LP after seeding, before ever deploying.

Usage:
    cd scripts
    python test_agents_locally.py

Requires the same service account key as seed.mjs
(../.secrets/setu-admin-sdk.json) or a FIREBASE_SERVICE_ACCOUNT env var.
"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "dashboard" / "api" / "agents"))

KEY_PATH = Path(__file__).resolve().parent.parent / ".secrets" / "setu-admin-sdk.json"
if "FIREBASE_SERVICE_ACCOUNT" not in os.environ:
    if not KEY_PATH.exists():
        raise SystemExit(f"No service account found at {KEY_PATH} and FIREBASE_SERVICE_ACCOUNT not set.")
    os.environ["FIREBASE_SERVICE_ACCOUNT"] = KEY_PATH.read_text()

import forecast  # noqa: E402
import allocate  # noqa: E402

db = forecast._db()

print("=== Forecast Agent: computing forecasts for every seeded facility/item ===")
facilities = {doc.id: doc.to_dict() for doc in db.collection("facilities").stream()}
at_risk_pairs = []

for fid, f in facilities.items():
    for item in (f.get("items") or {}).keys():
        reports = []
        q = (
            db.collection("raw_reports")
            .where("facility_id", "==", fid)
            .where("item", "==", item)
            .order_by("timestamp")
            .stream()
        )
        for doc in q:
            d = doc.to_dict()
            if d.get("timestamp") is not None and d.get("numeric_level") is not None:
                reports.append((d["timestamp"], d["numeric_level"]))
        if not reports:
            continue
        result = forecast.compute_forecast(fid, item, reports)
        flag = ""
        if forecast._is_at_risk(result):
            flag = "  <-- AT RISK"
            at_risk_pairs.append((fid, item))
        print(
            f"{fid:8s} {item:14s} n={result['sample_size']:2d} level={str(result['current_level']):>4s} "
            f"slope={str(result['trend_slope']):>8s} days_left={str(result['days_remaining']):>6s} "
            f"conf={result['confidence']:.2f} model={result['model']}{flag}"
        )

print(f"\n{len(at_risk_pairs)} facility/item pairs currently at risk.")

print("\n=== Allocation Agent: running one full transportation-problem solve per district ===")
# Block F.4 (docs/DECISIONS.md §13) — allocate.run() now REQUIRES a
# district_id (raises if missing), since an unscoped call would defeat the
# whole point of Block F's multi-tenancy work: this repo now seeds two
# districts (Nalgonda + Warangal, see dashboard/lib/domain/facilities.js),
# so a single global run() call is no longer even meaningful — different
# districts have entirely disjoint facility/adjacency sets. This script is a
# dev utility, not touched by Block F.4's spec (which only names allocate.py
# itself), but it's a real call site that would otherwise start raising
# ValueError the moment this script is next run, so it's fixed here rather
# than left broken.
district_ids = sorted({f.get("district_id") for f in facilities.values() if f.get("district_id")})
for district_id in district_ids:
    print(f"\n--- district_id={district_id} ---")
    result = allocate.run(None, None, None, district_id=district_id)
    print(json.dumps(result, indent=2, default=str))
