"""Forecast Agent (ARCHITECTURE.md section 3.2).

Takes accumulated raw_reports for one facility+item and fits a simple linear
trend to the historical numeric stock levels, then extrapolates when that
item will cross the critical threshold. This is real, inspectable
statistics — ordinary least squares — not an LLM guessing a number.

Implementation note on scope (see docs/DECISIONS.md): the architecture doc
names Prophet/statsmodels as the reference implementation. Both pull in
heavy compiled dependencies (Stan toolchains, BLAS/LAPACK-backed SciPy) that
are a poor fit for a size- and cold-start-constrained serverless function
that also needs to feel instant during a live judged demo. Ordinary least
squares trend extrapolation is the same *category* of technique — a real
statistical model fit to historical data, fully explainable in one sentence
— implemented with zero heavy dependencies so it deploys reliably. Swapping
in Prophet is a drop-in replacement of this one file if a always-on host
becomes available post-hackathon.

This file is intentionally self-contained (no imports from sibling files)
because Vercel's Python builder packages each api/*.py file independently.
"""

import json
import os
import statistics
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

import firebase_admin
from firebase_admin import credentials, firestore

CRITICAL_MAX = 30
LOW_MAX = 60
ALERT_WINDOW_DAYS = 3

# Block C.1 (docs/DECISIONS.md section 10.1): minimum sample size before any
# trend-based model is trusted at all. Two points define a line trivially
# (0 residual degrees of freedom -- R^2 is meaningless, it's always exactly
# 1 regardless of whether a real trend exists). Three points leave exactly 1
# residual degree of freedom -- enough for a single noisy report to swing
# R^2 from 0 to 1, i.e. still not a real test of fit. Four points is the
# smallest sample where fitting a 2-parameter line (slope, intercept) still
# leaves 2 residual degrees of freedom, the minimum for R^2 to reflect an
# actual pattern in the data rather than being dictated by one point. This
# also directly matches Ultimate_Vision.md Pillar 3's own phrasing --
# "rather than extrapolating from three data points" -- so 4 is the number,
# not a rounder-sounding 3 or 5.
MIN_SAMPLE_FOR_ENSEMBLE = 4

# Simple exponential smoothing's single parameter. 0.3 is the standard
# "moderate" default used absent a domain-specific reason to tune it --
# reacts to a genuine recent shift within a few reports without letting one
# noisy report swing the smoothed level. Not fit/optimized against the data
# (that would need more history than this demo's report volume supports to
# do honestly) -- disclosed as a fixed, reasonable default, not a tuned
# hyperparameter. See docs/DECISIONS.md section 10.1.
SES_ALPHA = 0.3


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
# schema"). Exact copy of schemas/audit-log-entry.schema.json at the repo
# root, and of AUDIT_LOG_ENTRY_SCHEMA in dashboard/lib/auditLog.js.
# Duplicated (not imported) for the same self-contained-file reason as
# _write_audit() itself — scripts/verify_audit_schema_sync.mjs diffs all
# three copies and fails loudly if any of them drift; run it after editing
# this dict or the JS/canonical copies.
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
    validateAgainstSchema() in dashboard/lib/auditLog.js exactly (same
    subset: type, required, additionalProperties:false, minLength).
    Deliberately not adding the `jsonschema` PyPI package to
    requirements.txt for a handful of flat-object checks — same
    heavy-dependency bias documented in docs/DECISIONS.md section 2.
    Returns a list of human-readable error strings; empty means valid.
    """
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
    """Block A — immutable audit log (ULTIMATE-VISION.md Pillar 5).

    Duplicated (not imported) in allocate.py on purpose — see the note at
    the top of this file on why these api/*.py files are self-contained.
    Every write here has actor_uid/actor_role = None because this is a
    system-triggered computation, not a human decision; actor_label still
    identifies exactly which automated process wrote it, so "who/what did
    this" is never ambiguous even for non-human actors.
    """
    entry = {
        "event_type": event_type,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "actor_uid": None,
        "actor_role": None,
        "actor_label": "system:forecast_agent",
        "before": None,
        "after": after,
        "metadata": metadata or {},
    }
    errors = _validate_against_schema(AUDIT_LOG_ENTRY_SCHEMA, entry)
    if errors:
        raise ValueError(f"_write_audit: entry does not match AUDIT_LOG_ENTRY_SCHEMA: {'; '.join(errors)}")
    db.collection("audit_log").add({**entry, "recorded_at": firestore.SERVER_TIMESTAMP})


def _with_retry(fn, attempts=2, base_delay_s=0.5, factor=2.0, is_retryable=None):
    """Block E.1 (docs/DECISIONS.md section 12.3) — small, reusable
    retry-with-backoff PRIMITIVE, mirroring dashboard/lib/retry.js's Node
    equivalent exactly (same "mechanics are shared, degradation policy is
    call-site-specific" split). Duplicated here rather than imported for the
    same self-contained-file reason as _write_audit() above — Vercel
    packages each api/*.py file independently, so this file can't safely
    assume it can import a sibling module at runtime.
    """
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
    # Unreachable when attempts >= 1 (the loop above always returns or
    # raises) -- the one call site passes a fixed attempts=2. Guarded
    # anyway: attempts<=0 would otherwise `raise None`, which is itself a
    # TypeError, instead of a legible error.
    if last_err is not None:
        raise last_err
    raise RuntimeError(f"_with_retry called with attempts={attempts} (must be >= 1)")  # pragma: no cover


def _base_url(headers):
    override = os.environ.get("PUBLIC_BASE_URL")
    if override:
        return override.rstrip("/")
    proto = headers.get("x-forwarded-proto", "https")
    host = headers.get("host")
    return f"{proto}://{host}"


def _linear_regression(xs, ys):
    """Ordinary least squares. Returns (slope, intercept, r_squared)."""
    n = len(xs)
    mean_x = statistics.fmean(xs)
    mean_y = statistics.fmean(ys)
    ss_xx = sum((x - mean_x) ** 2 for x in xs)
    ss_xy = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys))
    if ss_xx == 0:
        return 0.0, mean_y, 0.0
    slope = ss_xy / ss_xx
    intercept = mean_y - slope * mean_x
    ss_tot = sum((y - mean_y) ** 2 for y in ys)
    if ss_tot == 0:
        r_squared = 1.0 if slope == 0 else 0.0
    else:
        ss_res = sum((y - (slope * x + intercept)) ** 2 for x, y in zip(xs, ys))
        r_squared = max(0.0, 1 - ss_res / ss_tot)
    return slope, intercept, r_squared


def _persistence_naive(ys):
    """Naive baseline: assume the most recently reported level holds flat.

    Named "persistence"/"naive-last-value," not "seasonal-naive" -- see
    docs/DECISIONS.md section 10.1. A seasonal-naive baseline (e.g. "same
    as last week") requires a fixed reporting calendar; this data arrives
    at irregular intervals whenever a health worker happens to message in,
    so there is no season to reference. Calling this technique "seasonal"
    when nothing seasonal is modeled would be a fabricated label, exactly
    the kind of thing this repo's discipline exists to avoid.

    Returns (flat_level_estimate, confidence). Confidence reflects how
    stable the last few readings have been -- a jumpy recent history makes
    "assume it stays the same" a weaker bet, not a fixed constant.
    """
    last = ys[-1]
    window = ys[-3:] if len(ys) >= 3 else ys
    if len(window) >= 2:
        mean_w = statistics.fmean(window)
        if mean_w != 0:
            rel_spread = statistics.pstdev(window) / abs(mean_w)
            confidence = round(max(0.0, min(1.0, 1 - rel_spread)), 3)
        else:
            confidence = 0.5
    else:
        # Only one usable "recent" point -- can't measure stability, so use
        # a moderate, disclosed default rather than fabricate a precise one.
        confidence = 0.5
    return last, confidence


def _simple_exponential_smoothing(ys, alpha=SES_ALPHA):
    """Single exponential smoothing: s_t = alpha*y_t + (1-alpha)*s_{t-1},
    s_0 = y_0. No trend or seasonal term -- see docs/DECISIONS.md section
    10.1 for why plain SES (not Holt's double exponential smoothing) was
    chosen: this demo's per-facility/item report volume (a handful of
    points) is too thin to responsibly fit a second (trend) smoothing
    parameter without it just chasing noise, and a one-sentence
    justification ("noise-reduced current level, no claimed trend") is the
    bar this repo already holds itself to (see section 2 on OLS vs.
    Prophet). Forecast is flat from the last smoothed value, same as the
    naive baseline, for the same reason: SES here removes noise, it doesn't
    claim to know a future direction.

    Returns (last_smoothed_value, confidence), where confidence is a
    pseudo-R^2 computed from one-step-ahead forecast errors (s_{t-1}
    predicting y_t) -- the same fit-quality idea _linear_regression uses,
    applied to this model instead.
    """
    s = ys[0]
    one_step_forecasts = []
    for y in ys[1:]:
        one_step_forecasts.append(s)
        s = alpha * y + (1 - alpha) * s

    if len(ys) < 2:
        return s, 0.4

    mean_y = statistics.fmean(ys)
    ss_tot = sum((y - mean_y) ** 2 for y in ys)
    ss_res = sum((y - f) ** 2 for y, f in zip(ys[1:], one_step_forecasts))
    if ss_tot == 0:
        pseudo_r2 = 1.0 if ss_res == 0 else 0.0
    else:
        pseudo_r2 = max(0.0, 1 - ss_res / ss_tot)
    confidence = round(min(1.0, pseudo_r2) * min(1.0, len(ys) / 5.0), 3)
    return s, confidence


def _flat_model_projection(flat_level, current_level):
    """Shared logic for the two flat-extrapolation models (naive, SES):
    a model that assumes the level holds steady only "predicts" a stockout
    if that steady level is already at/below the critical threshold right
    now -- it never claims to see a future decline, because it isn't
    modeling one. Returns (days_remaining, predicted_stockout_date_iso)."""
    if flat_level < CRITICAL_MAX or current_level < CRITICAL_MAX:
        return 0, _iso(datetime.now(timezone.utc))
    return None, None


def _empty_band():
    return {"earliest": None, "median": None, "latest": None}


def compute_forecast(facility_id, item, reports):
    """reports: list of (datetime, numeric_level) ordered by time ascending.

    Block C.1 (docs/DECISIONS.md section 10.1): runs three models in
    parallel -- an OLS trend line, a naive-persistence baseline, and simple
    exponential smoothing -- and reports a confidence BAND (min/median/max
    across whichever models actually produce a stockout estimate), not a
    single point estimate from one model. `predicted_stockout_date` /
    `days_remaining` / `confidence` are kept as scalar fields for backward
    compatibility with existing readers (allocate.py's `_rationale`,
    scripts/test_agents_locally.py) -- they are now the band's median,
    not one model's raw output. The full per-model breakdown is always
    available under `models` for anything that wants the "why" behind the
    summary (ULTIMATE-VISION.md Pillar 5).
    """
    if not reports:
        return {
            "facility_id": facility_id,
            "item": item,
            "model": "insufficient_data",
            "sample_size": 0,
            "current_level": None,
            "trend_slope": None,
            "predicted_stockout_date": None,
            "days_remaining": None,
            "confidence": 0.0,
            "stockout_date_band": _empty_band(),
            "days_remaining_band": _empty_band(),
            "models": {},
        }

    t0 = reports[0][0]
    xs = [(t - t0).total_seconds() / 86400.0 for t, _ in reports]
    ys = [level for _, level in reports]
    current_level = ys[-1]

    if len(reports) < MIN_SAMPLE_FOR_ENSEMBLE:
        # Below the justified minimum (see MIN_SAMPLE_FOR_ENSEMBLE comment):
        # none of the three models are trustworthy enough to run as fitted
        # models. This is NOT a trend claim -- it's a bare "is the most
        # recently reported level already critical/low" check, explicitly
        # labeled insufficient_data rather than dressed up as a forecast.
        at_risk = current_level < LOW_MAX
        return {
            "facility_id": facility_id,
            "item": item,
            "model": "insufficient_data",
            "sample_size": len(reports),
            "current_level": current_level,
            "trend_slope": None,
            "predicted_stockout_date": _iso(datetime.now(timezone.utc)) if current_level < CRITICAL_MAX else None,
            "days_remaining": 0 if current_level < CRITICAL_MAX else (ALERT_WINDOW_DAYS if at_risk else None),
            "confidence": 0.25 if at_risk else 0.4,
            "stockout_date_band": _empty_band(),
            "days_remaining_band": _empty_band(),
            "models": {},
        }

    now = datetime.now(timezone.utc)
    models = {}

    # --- Model 1: OLS trend line (unchanged from the pre-ensemble version) ---
    slope, intercept, r_squared = _linear_regression(xs, ys)
    ols_confidence = round(min(1.0, r_squared) * min(1.0, len(reports) / 5.0), 3)
    ols_days = None
    ols_date = None
    if slope < -0.01:
        days_to_critical = (current_level - CRITICAL_MAX) / (-slope)
        ols_days = max(0, round(days_to_critical, 1))
        ols_date = _iso(now + timedelta(days=ols_days))
    elif current_level < CRITICAL_MAX:
        ols_days = 0
        ols_date = _iso(now)
    models["trend_ols"] = {
        "model": "linear_regression_v1",
        "trend_slope": round(slope, 4),
        "predicted_stockout_date": ols_date,
        "days_remaining": ols_days,
        "confidence": ols_confidence,
    }

    # --- Model 2: naive persistence baseline ---
    naive_level, naive_confidence = _persistence_naive(ys)
    naive_days, naive_date = _flat_model_projection(naive_level, current_level)
    models["naive_last_value"] = {
        "model": "naive_last_value_v1",
        "flat_level_estimate": round(naive_level, 2),
        "predicted_stockout_date": naive_date,
        "days_remaining": naive_days,
        "confidence": naive_confidence,
    }

    # --- Model 3: simple exponential smoothing ---
    ses_level, ses_confidence = _simple_exponential_smoothing(ys)
    ses_days, ses_date = _flat_model_projection(ses_level, current_level)
    models["simple_exp_smoothing"] = {
        "model": "simple_exponential_smoothing_v1",
        "flat_level_estimate": round(ses_level, 2),
        "predicted_stockout_date": ses_date,
        "days_remaining": ses_days,
        "confidence": ses_confidence,
    }

    # --- Combine into a band (docs/DECISIONS.md section 10.1b) ---
    contributing_days = [m["days_remaining"] for m in models.values() if m["days_remaining"] is not None]
    contributing_confidences = [m["confidence"] for m in models.values()]

    if contributing_days:
        days_min = min(contributing_days)
        days_max = max(contributing_days)
        days_median = statistics.median(contributing_days)
        stockout_date_band = {
            "earliest": _iso(now + timedelta(days=days_min)),
            "median": _iso(now + timedelta(days=days_median)),
            "latest": _iso(now + timedelta(days=days_max)),
        }
        days_remaining_band = {"earliest": days_min, "median": round(days_median, 1), "latest": days_max}
        days_remaining = round(days_median, 1)
        predicted_stockout_date = stockout_date_band["median"]
        mean_confidence = statistics.fmean(contributing_confidences)
        if len(contributing_days) >= 2:
            # Agreement factor: how tight is the spread relative to the
            # median estimate? Wide disagreement between models about WHEN
            # a stockout happens should pull overall confidence down even if
            # each model is individually confident in its own number.
            spread = days_max - days_min
            agreement = 1 - min(1.0, spread / max(1.0, days_median))
        else:
            # Only one model produced a concrete date -- there is nothing to
            # cross-check it against, so confidence is discounted by a fixed,
            # disclosed factor rather than left at that one model's own
            # (unverified-by-consensus) number.
            agreement = 0.8
        confidence = round(max(0.0, min(1.0, mean_confidence * agreement)), 3)
    else:
        # No model foresees a future stockout under its own assumptions --
        # this is itself a real result (the flat-extrapolation baselines
        # agree the level isn't already critical, and/or the trend isn't
        # declining), not a lack of one.
        stockout_date_band = _empty_band()
        days_remaining_band = _empty_band()
        days_remaining = None
        predicted_stockout_date = None
        confidence = round(statistics.fmean(contributing_confidences), 3)

    return {
        "facility_id": facility_id,
        "item": item,
        "model": "ensemble_v1",
        "sample_size": len(reports),
        "current_level": current_level,
        "trend_slope": round(slope, 4),
        "predicted_stockout_date": predicted_stockout_date,
        "days_remaining": days_remaining,
        "confidence": confidence,
        "stockout_date_band": stockout_date_band,
        "days_remaining_band": days_remaining_band,
        "models": models,
    }


def _iso(dt):
    return dt.astimezone(timezone.utc).isoformat()


def _is_at_risk(forecast):
    if forecast["current_level"] is not None and forecast["current_level"] < CRITICAL_MAX:
        return True
    if forecast["days_remaining"] is not None and forecast["days_remaining"] <= ALERT_WINDOW_DAYS:
        return True
    return False


# Block E.1 (docs/DECISIONS.md section 12.3): 2 attempts (1 try + 1 retry),
# 10s per-attempt timeout (REDUCED from the pre-Block-E value of 25s),
# 0.5s fixed delay between attempts. Justified specifically against this
# function's shared time budget, which is tighter than the Node call sites'
# in this block: this whole request runs inside ONE Python Vercel function
# with a 60s maxDuration (dashboard/vercel.json) shared with the Firestore
# reads/writes and forecast computation that happen BEFORE this call — 2
# attempts at the old 25s timeout alone could total 50s and leave almost no
# room for anything else, risking the platform killing the function mid-retry
# (which would be a WORSE outcome than a clean, handled failure: it could
# also cut off the already-successful forecast write below from ever
# returning a response). A healthy same-region Vercel-to-Vercel self-call to
# /api/agents/allocate should return in well under a second; 10s is generous
# headroom for a slow cold start while still leaving comfortable room for a
# second attempt plus the rest of run()'s work. Fewer attempts (2, not 3)
# than the Node sites for the same shared-budget reason.
ALLOCATION_TRIGGER_ATTEMPTS = 2
ALLOCATION_TRIGGER_TIMEOUT_S = 10
ALLOCATION_TRIGGER_RETRY_DELAY_S = 0.5


def _cloud_run_id_token(audience):
    # Post-submission upgrade, Phase 2 (docs/DECISIONS.md §15) — mirrors the
    # same-purpose helper added to dashboard/lib/intakePipeline.js's
    # triggerForecast(). K_SERVICE is a Cloud Run-provided env var, absent
    # on Vercel, so this returns None there and this self-call stays exactly
    # the plain unauthenticated request it always was on Vercel.
    if not os.environ.get("K_SERVICE"):
        return None
    try:
        req = Request(
            "http://metadata.google.internal/computeMetadata/v1/instance/"
            f"service-accounts/default/identity?audience={audience}",
            headers={"Metadata-Flavor": "Google"},
        )
        with urlopen(req, timeout=2) as resp:
            return resp.read().decode("utf-8")
    except Exception:
        return None


def _trigger_allocation(base_url, forecast, district_id):
    # Block F.1 (docs/DECISIONS.md §13.1) — district_id is passed through
    # from what THIS function already received (run()'s own parameter,
    # itself passed through from intakePipeline.js's already-resolved
    # facility record), not re-derived here via an extra Firestore lookup.
    payload = json.dumps({
        "trigger_facility_id": forecast["facility_id"],
        "trigger_item": forecast["item"],
        "forecast_snapshot": forecast,
        "district_id": district_id,
    }).encode("utf-8")

    def _attempt():
        headers = {"content-type": "application/json"}
        id_token = _cloud_run_id_token(base_url)
        if id_token:
            headers["authorization"] = f"Bearer {id_token}"
        req = Request(
            f"{base_url}/api/agents/allocate",
            data=payload,
            headers=headers,
            method="POST",
        )
        with urlopen(req, timeout=ALLOCATION_TRIGGER_TIMEOUT_S) as resp:
            return json.loads(resp.read().decode("utf-8"))

    try:
        return _with_retry(
            _attempt,
            attempts=ALLOCATION_TRIGGER_ATTEMPTS,
            base_delay_s=ALLOCATION_TRIGGER_RETRY_DELAY_S,
        )
    except HTTPError as e:
        return {"ok": False, "status": e.code, "error": e.read().decode("utf-8", "ignore")}
    except URLError as e:
        return {"ok": False, "error": str(e)}


def run(facility_id, item, headers, district_id=None):
    # Block F.1 (docs/DECISIONS.md §13.1) — district_id is a caller-supplied
    # parameter (from the trigger payload intakePipeline.js sends), not
    # re-derived here via an extra facility lookup. `None` is a legitimate
    # value (a report whose facility resolution failed genuinely has no
    # known district yet — see intakePipeline.js's commitExtractionFailure()
    # comment) and is stamped as-is rather than silently defaulted.
    db = _db()
    query = (
        db.collection("raw_reports")
        .where("facility_id", "==", facility_id)
        .where("item", "==", item)
        .order_by("timestamp")
        .stream()
    )
    reports = []
    for doc in query:
        data = doc.to_dict()
        ts = data.get("timestamp")
        level = data.get("numeric_level")
        if ts is not None and level is not None:
            reports.append((ts, level))

    forecast = compute_forecast(facility_id, item, reports)
    forecast["district_id"] = district_id

    forecast_ref = db.collection("forecasts").document()
    forecast_ref.set({
        **forecast,
        "computed_at": firestore.SERVER_TIMESTAMP,
    })
    _write_audit(
        db,
        "forecast.computed",
        "forecasts",
        forecast_ref.id,
        after=forecast,
        metadata={"sample_size": forecast.get("sample_size"), "model": forecast.get("model")},
    )

    at_risk = _is_at_risk(forecast)
    allocation_result = None
    if at_risk:
        allocation_result = _trigger_allocation(_base_url(headers), forecast, district_id)
        if not allocation_result.get("ok", False):
            # Block E.1 (docs/DECISIONS.md section 12.3) — degradation
            # policy for THIS call site, decided deliberately: by this point
            # the forecast above is ALREADY written to `forecasts` and
            # ALREADY audited (forecast_ref.set()/_write_audit() both ran
            # before this call, confirmed by reading the order above) — so a
            # failed allocation trigger, even after retries, means a REAL
            # at-risk forecast now exists with no recommendation generated
            # from it. Silently losing that would be exactly the kind of gap
            # needs_review exists to prevent for low-confidence reports, just
            # on the forecast->allocation side of the pipeline instead of the
            # intake side. Rather than inventing a new collection/UI for
            # this, it reuses the same audit_log collection
            # district_approver/auditor can already read — queryable via
            # event_type == "forecast.allocation_trigger_failed" — same
            # "reuse an existing pattern before building something new"
            # reasoning as intakePipeline.js's report.forecast_trigger_failed
            # (docs/DECISIONS.md section 12.1).
            _write_audit(
                db,
                "forecast.allocation_trigger_failed",
                "forecasts",
                forecast_ref.id,
                after={
                    "facility_id": forecast.get("facility_id"),
                    "item": forecast.get("item"),
                    "days_remaining": forecast.get("days_remaining"),
                },
                metadata={"error": allocation_result.get("error")},
            )

    return {"ok": True, "forecast": forecast, "atRisk": at_risk, "allocation": allocation_result}


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length) or b"{}")
            facility_id = body.get("facility_id")
            item = body.get("item")
            district_id = body.get("district_id")
            if not facility_id or not item:
                self._send(400, {"error": "Body must include facility_id and item"})
                return
            result = run(facility_id, item, self.headers, district_id=district_id)
            self._send(200, result)
        except Exception as exc:  # noqa: BLE001 - surface all errors to the caller for demo visibility
            self._send(500, {"ok": False, "error": str(exc)})

    def do_GET(self):
        self._send(200, {"ok": True, "agent": "forecast", "usage": "POST { facility_id, item }"})

    def _send(self, status, obj):
        payload = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
