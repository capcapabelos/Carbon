"""Prometheus metrics for the serving layer (M4.3).

Every metric uses the ``ml_`` prefix for easy discovery in dashboards
and alert rules.  Labels follow the existing convention from the
training pipeline (``task``, ``code``, etc.) where applicable.

Exported metrics
----------------

**Counters**

``ml_predict_requests_total``
    One per predict request.  Labels: ``path`` (``alias`` | ``legacy``),
    ``task`` (binary_classification | regression | …), ``code``
    (``ok`` | error code e.g. ``ALIAS_NOT_FOUND``).

``ml_cache_hit_total``
    Incremented once per predict after the cache lookup.  Label:
    ``hit`` (``true`` | ``false``).

``ml_artifact_download_bytes``
    Cumulative bytes downloaded from Storage.  Used to track bandwidth
    cost and diagnose oversized models.

``ml_alias_invalidations_total``
    Incremented by CacheInvalidator on each eviction.  Label:
    ``reason`` (``alias_changed`` | ``version_archived``).

``ml_legacy_registry_hits_total``
    Incremented when a predict request hits the legacy code path
    (dual-read fallback in M4.2).  When this stays at zero for a full
    deploy cycle, the legacy path can be retired.

**Histograms**

``ml_predict_latency_seconds``
    Wall-clock duration of the full predict handler (alias + legacy).
    Buckets from 1 ms to 60 s.  Labels: ``path`` (``alias`` | ``legacy``).

``ml_artifact_download_duration_seconds``
    Wall-clock time spent downloading the model artifact from Storage.
    Labels: none.

Usage
-----

Metrics are lazily registered when first accessed.  The FastAPI
``/metrics`` endpoint in ``app/middleware/metrics.py`` (or a direct
route in the main app) exposes them for Prometheus scraping::

    from app.serving.metrics import predict_requests

    @app.get("/metrics")
    async def metrics():
        from prometheus_client import generate_latest
        return Response(
            content=generate_latest(),
            media_type="text/plain; version=0.0.4",
        )

Thread-safety
-------------
``prometheus_client`` metrics are thread-safe by default.  All metrics
below are module-level singletons — no global registry instance needed.
"""

from __future__ import annotations

from prometheus_client import Counter, Histogram


# ──────────────────────────────────────────────────────────────────
# Counters
# ──────────────────────────────────────────────────────────────────

predict_requests = Counter(
    "ml_predict_requests_total",
    "Total predict requests, partitioned by path, task, and result code.",
    labelnames=("path", "task", "code"),
)

cache_hit = Counter(
    "ml_cache_hit_total",
    "Cache hit/miss per predict request.",
    labelnames=("hit",),
)

artifact_download_bytes = Counter(
    "ml_artifact_download_bytes",
    "Cumulative bytes downloaded from Storage for cache misses.",
)

alias_invalidations = Counter(
    "ml_alias_invalidations_total",
    "Total alias cache invalidations by reason.",
    labelnames=("reason",),
)

legacy_registry_hits = Counter(
    "ml_legacy_registry_hits_total",
    "Predict requests that fell back to the legacy code path (M4.2).",
)


# ──────────────────────────────────────────────────────────────────
# Histograms
# ──────────────────────────────────────────────────────────────────

predict_latency = Histogram(
    "ml_predict_latency_seconds",
    "End-to-end predict handler latency.",
    labelnames=("path",),
    buckets=(
        0.001, 0.002, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25,
        0.5, 1.0, 2.5, 5.0, 10.0, 30.0, 60.0,
    ),
)

artifact_download_duration = Histogram(
    "ml_artifact_download_duration_seconds",
    "Wall-clock time spent downloading model artifacts from Storage.",
    buckets=(
        0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0, 60.0,
    ),
)

artifact_load_duration = Histogram(
    "ml_artifact_load_duration_ms",
    "Wall-clock time spent deserializing model artifacts.",
    labelnames=("adapter_class",),
    buckets=(
        1, 5, 10, 50, 100, 250, 500, 1000, 5000, 10000,
    ),
)

from prometheus_client import Gauge

cache_hit_rate = Gauge(
    "ml_cache_hit_rate",
    "Cache hit rate.",
    labelnames=("cache",),
)

__all__ = [
    "predict_requests",
    "cache_hit",
    "artifact_download_bytes",
    "alias_invalidations",
    "legacy_registry_hits",
    "predict_latency",
    "artifact_download_duration",
    "artifact_load_duration",
    "cache_hit_rate",
]
