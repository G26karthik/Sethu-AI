"""Allocation Agent (ARCHITECTURE.md section 3.3).

This is the piece the handoff notes specifically call out: replaces
setu-design.html's "nearest healthy neighbor" shortcut with a real
transportation-problem optimization. Given every facility's current stock
per item, it classifies demand (shortage) and supply (surplus) nodes,
restricts candidate routes to the same adjacency graph the 3D scene renders
(facilities.connections, seeded from dashboard/lib/domain/facilities.js),
and solves — per item — a transportation LP with PuLP/CBC that maximizes
covered shortage while minimizing total distance-weighted movement.

Primary solver: PuLP (open-source LP, not an LLM guess, matches
ARCHITECTURE.md section 5 exactly). Fallback: if the CBC binary can't run in
a given serverless environment (a known real risk for bundled-binary solvers
in some sandboxes — see docs/DECISIONS.md), falls back to a deterministic
greedy nearest-connected-surplus heuristic so the demo never hard-fails.
Every recommendation records which method actually produced it.

Self-contained by design — see the note at the top of forecast.py.
"""

import json
import math
import os
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import firebase_admin
from firebase_admin import credentials, firestore

CRITICAL_MAX = 30
LOW_MAX = 60
SURPLUS_MIN = 70
MIN_RECOMMENDATION_QTY = 5
BIG_M = 1000.0  # dominates the distance term so the LP maximizes covered demand first

# Block C.2 (docs/DECISIONS.md section 10.2): illustrative, disclosed
# stand-in for real vehicle/fleet capacity. No `vehicles` or
# `transport_capacity` collection/field exists anywhere in this codebase
# (confirmed against facilities.js, seed.mjs, firestore.rules) -- there is
# no real fleet data to constrain against. This constant represents "one
# vehicle's combined capacity across all items, per arc, per allocation
# cycle." Sized relative to this codebase's own qty math
# (_classify_demand_supply): a single item's recommended transfer maxes out
# around 50-60 units (level swings are 0-100), and up to 6 items
# (ITEM_POOL) could in principle compete for the same arc. 150 sits
# comfortably above one item's typical ask (so a single-item transfer is
# rarely capacity-starved) but well below the worst-case sum across all
# tracked items (so the shared constraint actually binds sometimes and does
# real work in the LP, rather than being slack decoration). Real
# integration would replace this with a `vehicles` collection keyed by
# facility/route carrying actual per-vehicle capacity and count.
ARC_CAPACITY_UNITS_PER_TRIP = 150

# Post-Block-F verification pass (docs/DECISIONS.md §13/§10.5): real
# road-network distance via OpenRouteService's Matrix API, now that a real
# key exists and was verified live. §10.5 disclosed this integration as
# deferred, naming _candidate_arcs()'s single haversine call site as the
# exact place it would plug in -- this is that follow-through, not a new
# design. Free-tier quota is real (see §10.5); ORS_TIMEOUT_S is kept short
# because this function runs inside the same allocation request budget as
# the LP solve itself.
ORS_MATRIX_URL = "https://api.openrouteservice.org/v2/matrix/driving-car"
ORS_TIMEOUT_S = 8
ORS_ATTEMPTS = 2


def _get_app():
    if firebase_admin._apps:
        return firebase_admin.get_app()
    raw = os.environ.get("FIREBASE_SERVICE_ACCOUNT")
    if not raw:
        raise RuntimeError("FIREBASE_SERVICE_ACCOUNT env var is not set. See docs/SETUP.md.")
    cred = credentials.Certificate(json.loads(raw))
    return firebase_admin.initialize_app(cred)


def _db():
    _get_app()
    return firestore.client()


# Shared schema (Block A follow-up — see docs/DECISIONS.md, "shared audit
# schema"). Exact copy of schemas/audit-log-entry.schema.json,
# AUDIT_LOG_ENTRY_SCHEMA in dashboard/lib/auditLog.js, and forecast.py's
# copy. scripts/verify_audit_schema_sync.mjs diffs all copies and fails
# loudly if any of them drift — run it after editing any of them.
AUDIT_LOG_ENTRY_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": [
        "event_type", "entity_type", "entity_id", "actor_uid", "actor_role",
        "actor_label", "before", "after", "metadata",
    ],
    "properties": {
        "event_type": {"type": "string", "minLength": 1},
        "entity_type": {"type": "string", "minLength": 1},
        "entity_id": {"type": "string", "minLength": 1},
        "actor_uid": {"type": ["string", "null"]},
        "actor_role": {"type": ["string", "null"]},
        "actor_label": {"type": "string", "minLength": 1},
        "before": {"type": ["object", "null"]},
        "after": {"type": ["object", "null"]},
        "metadata": {"type": "object"},
    },
}


def _matches_type(value, type_spec):
    types = type_spec if isinstance(type_spec, list) else [type_spec]
    for t in types:
        if t == "null" and value is None:
            return True
        if t == "object" and isinstance(value, dict):
            return True
        if t == "array" and isinstance(value, list):
            return True
        if t == "string" and isinstance(value, str):
            return True
        if t == "number" and isinstance(value, (int, float)) and not isinstance(value, bool):
            return True
        if t == "boolean" and isinstance(value, bool):
            return True
    return False


def _validate_against_schema(schema, value):
    """Minimal, dependency-free JSON Schema subset validator — mirrors
    forecast.py's copy (and validateAgainstSchema() in
    dashboard/lib/auditLog.js) exactly. Returns a list of human-readable
    error strings; empty means valid."""
    errors = []
    props = schema.get("properties", {})
    for key in schema.get("required", []):
        if key not in value:
            errors.append(f'missing required property "{key}"')
    if schema.get("additionalProperties") is False:
        for key in value.keys():
            if key not in props:
                errors.append(f'unexpected property "{key}" is not in the schema')
    for key, prop_schema in props.items():
        if key not in value:
            continue
        v = value[key]
        if "type" in prop_schema and not _matches_type(v, prop_schema["type"]):
            errors.append(f'property "{key}" should be type {prop_schema["type"]!r}, got {type(v).__name__}')
        min_length = prop_schema.get("minLength")
        if min_length is not None and isinstance(v, str) and len(v) < min_length:
            errors.append(f'property "{key}" must have length >= {min_length}')
    return errors


def _write_audit(db, event_type, entity_type, entity_id, after, metadata=None):
    """Block A — immutable audit log. Duplicated from forecast.py on
    purpose — see the self-contained-file note at the top of this file."""
    entry = {
        "event_type": event_type,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "actor_uid": None,
        "actor_role": None,
        "actor_label": "system:allocation_agent",
        "before": None,
        "after": after,
        "metadata": metadata or {},
    }
    errors = _validate_against_schema(AUDIT_LOG_ENTRY_SCHEMA, entry)
    if errors:
        raise ValueError(f"_write_audit: entry does not match AUDIT_LOG_ENTRY_SCHEMA: {'; '.join(errors)}")
    db.collection("audit_log").add({**entry, "recorded_at": firestore.SERVER_TIMESTAMP})


def _haversine_km(a, b):
    r = 6371.0
    d_lat = math.radians(b["lat"] - a["lat"])
    d_lng = math.radians(b["lng"] - a["lng"])
    lat1 = math.radians(a["lat"])
    lat2 = math.radians(b["lat"])
    h = math.sin(d_lat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(d_lng / 2) ** 2
    return r * 2 * math.asin(math.sqrt(h))


def _load_facilities(db, district_id):
    # Block F.4 (docs/DECISIONS.md §13) — THE highest-severity gap this
    # multi-tenancy chain exists to close. Pre-F.4, this function streamed
    # EVERY facility in the entire `facilities` collection, unfiltered — if
    # a second district's facilities existed (which, as of Block F.2, they
    # now do), the allocation LP below could silently pair a Nalgonda
    # shortage with a Warangal surplus (or vice versa) as a "recommended
    # transfer," even though dashboard/lib/domain/facilities.js's EDGES
    # adjacency already keeps the two districts topologically disconnected
    # (see Block F.2) — a belt-and-suspenders gap: adjacency alone was never
    # a substitute for the query itself being scoped. Now filtered by a
    # required `district_id` — see run()'s own comment for why this
    # parameter is not optional.
    out = {}
    for doc in db.collection("facilities").where("district_id", "==", district_id).stream():
        data = doc.to_dict()
        data["id"] = doc.id
        out[doc.id] = data
    return out


def _load_pending_pairs(db, district_id):
    # Block F.4 — same reasoning as _load_facilities() above: an unfiltered
    # `recommendations` query here (pre-F.4: only `.where("status", "==",
    # "pending")`) could dedupe against — or be silently influenced by the
    # existence of — another district's pending recommendations. Scoped by
    # district_id for the same isolation reason.
    pending = set()
    query = (
        db.collection("recommendations")
        .where("status", "==", "pending")
        .where("district_id", "==", district_id)
    )
    for doc in query.stream():
        d = doc.to_dict()
        pending.add((d.get("from_facility"), d.get("to_facility"), d.get("item")))
    return pending


def _classify_demand_supply(facilities, item, forecast_snapshot=None):
    demand = {}
    supply = {}
    for fid, f in facilities.items():
        level = (f.get("items") or {}).get(item, {}).get("level")
        if level is None:
            continue
        if level < LOW_MAX:
            target = LOW_MAX
            qty = max(MIN_RECOMMENDATION_QTY, round((target - level) * 0.9))
            demand[fid] = qty
        elif level >= SURPLUS_MIN:
            qty = max(0, round((level - SURPLUS_MIN) * 0.9))
            if qty > 0:
                supply[fid] = qty
    return demand, supply


def _candidate_pairs(facilities, demand, supply):
    """Adjacency-restricted (from_id, to_id) candidates -- no distance
    attached here. Distance resolution is a separate, batched step (see
    _resolve_distances_km) so one OpenRouteService Matrix call can cover
    every item's candidate arcs for this run() invocation in a single HTTP
    round-trip, instead of one call per item."""
    pairs = []
    for s_id in supply:
        connections = set(facilities[s_id].get("connections") or [])
        for d_id in demand:
            if d_id == s_id:
                continue
            if d_id in connections:
                pairs.append((s_id, d_id))
    return pairs


def _with_retry(fn, attempts=2, base_delay_s=0.5, factor=2.0, is_retryable=None):
    """Same primitive as forecast.py's _with_retry (docs/DECISIONS.md
    section 12.3) -- duplicated rather than imported for the same
    self-contained-file reason documented there (Vercel packages each
    api/*.py file independently)."""
    last_err = None
    for attempt in range(1, attempts + 1):
        try:
            return fn()
        except Exception as err:  # noqa: BLE001 - any failure from fn() is a retry candidate
            last_err = err
            is_last_attempt = attempt == attempts
            if is_last_attempt or (is_retryable is not None and not is_retryable(err)):
                raise
            time.sleep(base_delay_s * (factor ** (attempt - 1)))
    if last_err is not None:
        raise last_err
    raise RuntimeError(f"_with_retry called with attempts={attempts} (must be >= 1)")  # pragma: no cover


def _load_route_distances_km(facilities, pairs):
    """Post-Block-F verification pass (docs/DECISIONS.md §13/§10.5): real
    road-network distance via OpenRouteService's Matrix API -- the
    integration §10.5 disclosed as deferred until a real key existed. One
    batched call covers every candidate pair in this run(), regardless of
    how many items are involved, since OpenRouteService's free tier has a
    real per-day/per-minute request quota (see §10.5) that per-item calls
    would burn through much faster for no benefit.

    Returns {(from_id, to_id): distance_km, ...} for whichever pairs a real
    routed distance could be resolved for. Degrades PER PAIR, not
    all-or-nothing: any pair missing from the returned dict signals the
    caller to fall back to haversine for that one pair, so one bad
    coordinate or a partial ORS response doesn't take down the whole run.
    """
    if not pairs:
        return {}
    api_key = os.environ.get("OPENROUTESERVICE_API_KEY")
    if not api_key:
        return {}

    ids = sorted({fid for pair in pairs for fid in pair})
    index_of = {fid: i for i, fid in enumerate(ids)}
    try:
        locations = [[facilities[fid]["lng"], facilities[fid]["lat"]] for fid in ids]
    except KeyError:
        return {}
    payload = json.dumps({"locations": locations, "metrics": ["distance"]}).encode("utf-8")

    def _attempt():
        req = Request(
            ORS_MATRIX_URL,
            data=payload,
            headers={"Content-Type": "application/json", "Authorization": api_key},
            method="POST",
        )
        with urlopen(req, timeout=ORS_TIMEOUT_S) as resp:
            return json.loads(resp.read().decode("utf-8"))

    try:
        body = _with_retry(
            _attempt,
            attempts=ORS_ATTEMPTS,
            is_retryable=lambda e: not isinstance(e, HTTPError) or e.code >= 500,
        )
    except Exception:
        return {}

    distances = body.get("distances")
    if not distances:
        return {}

    out = {}
    for (s_id, d_id) in pairs:
        si, di = index_of.get(s_id), index_of.get(d_id)
        if si is None or di is None:
            continue
        try:
            meters = distances[si][di]
        except (IndexError, TypeError):
            continue
        if meters is None:
            continue
        out[(s_id, d_id)] = meters / 1000.0
    return out


def _resolve_distances_km(facilities, pairs):
    """Real distance where OpenRouteService could resolve it, haversine
    fallback per-pair otherwise. Returns (distance_km_by_pair,
    distance_source_by_pair) -- the source is recorded on the recommendation
    doc itself (see run()) so "was this a real routed distance or a
    straight-line estimate" is disclosed in the data, not just in a code
    comment."""
    pairs = sorted(set(pairs))
    ors_km = _load_route_distances_km(facilities, pairs)
    distance_km = {}
    distance_source = {}
    for pair in pairs:
        km = ors_km.get(pair)
        if km is not None:
            distance_km[pair] = km
            distance_source[pair] = "openrouteservice"
        else:
            s_id, d_id = pair
            distance_km[pair] = _haversine_km(facilities[s_id], facilities[d_id])
            distance_source[pair] = "haversine_fallback"
    return distance_km, distance_source


def _solve_transportation_lp(item_arcs, item_supply, item_demand):
    """Block C.2 (docs/DECISIONS.md section 10.2): ONE combined LP across
    every tracked item, not one LP per item. Decision variables are
    x[(s, d, item)] for every candidate arc/item combination.

    item_arcs: {item: [(s, d, dist), ...]}
    item_supply: {item: {facility_id: qty}}
    item_demand: {item: {facility_id: qty}}

    Returns {(from_id, to_id, item): qty} or None if PuLP/CBC is
    unavailable or fails to reach an optimal/feasible solution.
    """
    try:
        import pulp
    except ImportError:
        return None

    all_keys = []
    dist_of = {}
    for item, arcs in item_arcs.items():
        for (s, d, dist) in arcs:
            key = (s, d, item)
            all_keys.append(key)
            dist_of[key] = dist

    if not all_keys:
        return {}

    prob = pulp.LpProblem("setu_transportation_multi", pulp.LpMinimize)
    x = {k: pulp.LpVariable(f"x_{k[0]}_{k[1]}_{k[2]}", lowBound=0, cat="Continuous") for k in all_keys}

    # Same two-tier objective trick as the single-item version (maximize
    # coverage first via BIG_M, then minimize distance), summed across every
    # item's arcs in one objective.
    prob += pulp.lpSum((dist_of[k] - BIG_M) * x[k] for k in x)

    for item, supply in item_supply.items():
        for s_id in supply:
            arcs_from_s = [k for k in x if k[0] == s_id and k[2] == item]
            if arcs_from_s:
                prob += pulp.lpSum(x[k] for k in arcs_from_s) <= supply[s_id]

    for item, demand in item_demand.items():
        for d_id in demand:
            arcs_to_d = [k for k in x if k[1] == d_id and k[2] == item]
            if arcs_to_d:
                prob += pulp.lpSum(x[k] for k in arcs_to_d) <= demand[d_id]

    # Shared arc capacity, summed ACROSS items -- this is the constraint
    # that did not exist before Block C.2: two items competing for the same
    # (from, to) route now compete for the same finite ARC_CAPACITY_UNITS_PER_TRIP,
    # instead of being solved as if trucks were infinite.
    arc_pairs = sorted(set((k[0], k[1]) for k in x))
    for (s_id, d_id) in arc_pairs:
        keys_on_arc = [k for k in x if k[0] == s_id and k[1] == d_id]
        prob += pulp.lpSum(x[k] for k in keys_on_arc) <= ARC_CAPACITY_UNITS_PER_TRIP

    try:
        prob.solve(pulp.PULP_CBC_CMD(msg=False))
    except Exception:
        return None

    if pulp.LpStatus[prob.status] not in ("Optimal",):
        return None

    return {k: v.value() or 0 for k, v in x.items()}


def _solve_greedy_fallback(item_arcs, item_supply, item_demand):
    """Greedy fallback extended for Block C.2 to approximate shared arc
    capacity across items (docs/DECISIONS.md section 10.2). This is
    explicitly an approximation, not jointly optimal like the LP: items are
    processed in a deterministic (alphabetical) order and each one claims
    arc capacity before the next item gets a turn, so an earlier item in
    sort order can starve a later one on a shared route even when a jointly
    optimal solution would have split capacity differently. Disclosed here
    the same way the LP-vs-greedy tradeoff already is in section 3.

    Returns {(from_id, to_id, item): qty}.
    """
    remaining_arc_capacity = {}
    for arcs in item_arcs.values():
        for (s, d, _dist) in arcs:
            remaining_arc_capacity.setdefault((s, d), ARC_CAPACITY_UNITS_PER_TRIP)

    flows = {}
    for item in sorted(item_arcs.keys()):
        arcs = item_arcs[item]
        remaining_supply = dict(item_supply.get(item, {}))
        remaining_demand = dict(item_demand.get(item, {}))
        by_demand = {}
        for s, d, dist in arcs:
            by_demand.setdefault(d, []).append((dist, s))
        for d in by_demand:
            by_demand[d].sort()

        for d_id in sorted(remaining_demand, key=lambda k: remaining_demand[k], reverse=True):
            for dist, s_id in by_demand.get(d_id, []):
                if remaining_demand[d_id] <= 0:
                    break
                if remaining_supply.get(s_id, 0) <= 0:
                    continue
                arc_cap = remaining_arc_capacity.get((s_id, d_id), ARC_CAPACITY_UNITS_PER_TRIP)
                if arc_cap <= 0:
                    continue
                qty = min(remaining_demand[d_id], remaining_supply[s_id], arc_cap)
                if qty > 0:
                    key = (s_id, d_id, item)
                    flows[key] = flows.get(key, 0) + qty
                    remaining_supply[s_id] -= qty
                    remaining_demand[d_id] -= qty
                    remaining_arc_capacity[(s_id, d_id)] = arc_cap - qty
    return flows


def _rationale(facilities, from_id, to_id, item, qty, dist_km, forecast_snapshot):
    from_name = facilities[from_id]["name"]
    to_name = facilities[to_id]["name"]
    from_level = (facilities[from_id].get("items") or {}).get(item, {}).get("level")
    if forecast_snapshot and forecast_snapshot.get("facility_id") == to_id and forecast_snapshot.get("item") == item:
        days = forecast_snapshot.get("days_remaining")
        conf = forecast_snapshot.get("confidence")
        if days is not None:
            trend_clause = f"forecast shows a possible stockout in {days} day(s) (confidence {round((conf or 0) * 100)}%)"
        else:
            trend_clause = "is already in the critical stock band"
    else:
        trend_clause = "is in the low/critical stock band"
    return (
        f"{from_name} holds surplus {item} stock (index {from_level}); {to_name} {trend_clause}. "
        f"Recommended distance-optimized transfer: {qty} units over {dist_km:.1f} km."
    )


def run(trigger_facility_id, trigger_item, forecast_snapshot, district_id=None):
    # Block F.1 (docs/DECISIONS.md §13.1): district_id is a caller-supplied
    # parameter (passed through from forecast.py's trigger payload, itself
    # passed through from intakePipeline.js's already-resolved facility),
    # not re-derived here.
    #
    # Block F.4 (docs/DECISIONS.md §13) — THE highest-severity fix in this
    # multi-tenancy chain: district_id is now REQUIRED (raises, does not
    # silently proceed) before _load_facilities()/_load_pending_pairs() run.
    # Pre-F.4, both of those functions queried their entire collections
    # unfiltered — with a second district now seeded (Block F.2), a report
    # from a facility whose district_id somehow failed to resolve (see
    # intakePipeline.js's commitExtractionFailure()/commitReport() comments
    # on the genuine facility_id: null / district_id: null state) could
    # otherwise trigger an allocation run with NO district filter applied at
    # all, which would silently re-introduce the exact cross-district-pairing
    # risk this whole block exists to close. Failing loudly here — instead of
    # treating a missing district_id as "load everything" — is the
    # deliberate, disclosed choice: a run() call with no known district
    # should refuse to allocate, not silently fall back to global scope.
    if not district_id:
        raise ValueError(
            "allocate.run() requires a non-empty district_id — refusing to run an "
            "unscoped (cross-district) allocation. See docs/DECISIONS.md §13 (Block F.4)."
        )
    db = _db()
    facilities = _load_facilities(db, district_id)
    pending_pairs = _load_pending_pairs(db, district_id)

    items_to_consider = set()
    for f in facilities.values():
        items_to_consider.update((f.get("items") or {}).keys())
    if trigger_item:
        items_to_consider.add(trigger_item)

    created = []
    summary_by_item = {}

    # Block C.2 (docs/DECISIONS.md section 10.2): build demand/supply/arcs
    # per item first, exactly as before, but solve ONE combined LP across
    # every item together instead of looping a separate LP per item. This
    # is what lets a shared arc-capacity constraint actually mean something
    # -- two items competing for the same route now genuinely compete.
    item_demand = {}
    item_supply = {}
    item_pairs = {}
    all_pairs = set()
    for item in sorted(items_to_consider):
        demand, supply = _classify_demand_supply(facilities, item, forecast_snapshot)
        if not demand or not supply:
            continue
        pairs = _candidate_pairs(facilities, demand, supply)
        if not pairs:
            continue
        item_demand[item] = demand
        item_supply[item] = supply
        item_pairs[item] = pairs
        all_pairs.update(pairs)

    if not item_pairs:
        return {"ok": True, "recommendationsCreated": created, "itemsConsidered": summary_by_item}

    # One batched distance resolution (real OpenRouteService road distance
    # where available, haversine per-pair fallback otherwise) covering every
    # item's candidate pairs, instead of resolving distance per item.
    distance_km_by_pair, distance_source_by_pair = _resolve_distances_km(facilities, all_pairs)
    item_arcs = {
        item: [(s_id, d_id, distance_km_by_pair[(s_id, d_id)]) for (s_id, d_id) in pairs]
        for item, pairs in item_pairs.items()
    }

    # Versioned _v2 because the LP formulation materially changed (joint
    # multi-item variables + a shared arc-capacity constraint that did not
    # exist in _v1) -- see docs/DECISIONS.md section 10.2 for why this is a
    # version bump rather than a silent behavior change under the same name.
    method = "transportation_lp_v2"
    flows = _solve_transportation_lp(item_arcs, item_supply, item_demand)
    if flows is None:
        method = "greedy_fallback_v2"
        flows = _solve_greedy_fallback(item_arcs, item_supply, item_demand)

    for item in item_arcs:
        summary_by_item[item] = {"demand": item_demand[item], "supply": item_supply[item], "method": method}

    dist_lookup = {}
    for item, arcs in item_arcs.items():
        for (s, d, dist) in arcs:
            dist_lookup[(s, d, item)] = dist

    # Sorted for deterministic output ordering (same reasoning the old
    # per-item loop already relied on via sorted(items_to_consider)).
    for (from_id, to_id, item), qty in sorted(flows.items()):
        qty = round(qty)
        if qty < MIN_RECOMMENDATION_QTY:
            continue
        if (from_id, to_id, item) in pending_pairs:
            continue

        dist_km = dist_lookup.get((from_id, to_id, item), 0)
        # Block F.1 (docs/DECISIONS.md §13.1) — sourced from the destination
        # facility's OWN district_id (already loaded in `facilities`, one
        # Firestore read this function already made), not from the
        # caller-supplied `district_id` parameter. A single run() call can
        # create several recommendations across different trigger contexts
        # in principle, so trusting the facility's own record — not a single
        # scalar passed in for the whole run — is what actually guarantees a
        # recommendation is stamped with the district its own destination
        # facility belongs to.
        rec_district_id = facilities.get(to_id, {}).get("district_id")
        rec = {
            "from_facility": from_id,
            "to_facility": to_id,
            "item": item,
            "qty": qty,
            "distance_km": round(dist_km, 2),
            "distance_source": distance_source_by_pair.get((from_id, to_id), "haversine_fallback"),
            "rationale": _rationale(facilities, from_id, to_id, item, qty, dist_km, forecast_snapshot),
            "status": "pending",
            "method": method,
            "trigger_facility_id": trigger_facility_id,
            "trigger_item": trigger_item,
            "district_id": rec_district_id,
            "created_at": firestore.SERVER_TIMESTAMP,
        }
        ref = db.collection("recommendations").document()
        ref.set(rec)
        audit_after = {k: v for k, v in rec.items() if k != "created_at"}
        audit_after["id"] = ref.id
        _write_audit(
            db,
            "recommendation.created",
            "recommendations",
            ref.id,
            after=audit_after,
            metadata={
                "method": method,
                "trigger_facility_id": trigger_facility_id,
                "trigger_item": trigger_item,
                "arc_capacity_units_per_trip": ARC_CAPACITY_UNITS_PER_TRIP,
            },
        )
        created.append({**rec, "id": ref.id, "created_at": _now_iso()})
        pending_pairs.add((from_id, to_id, item))

    return {"ok": True, "recommendationsCreated": created, "itemsConsidered": summary_by_item}


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length) or b"{}")
            result = run(
                body.get("trigger_facility_id"),
                body.get("trigger_item"),
                body.get("forecast_snapshot"),
                district_id=body.get("district_id"),
            )
            self._send(200, result)
        except Exception as exc:  # noqa: BLE001
            self._send(500, {"ok": False, "error": str(exc)})

    def do_GET(self):
        self._send(200, {"ok": True, "agent": "allocate", "usage": "POST { trigger_facility_id?, trigger_item?, forecast_snapshot?, district_id? }"})

    def _send(self, status, obj):
        payload = json.dumps(obj, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
