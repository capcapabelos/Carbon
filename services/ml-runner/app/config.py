"""Settings — validated at process boot via pydantic-settings.

Importing :func:`get_settings` from any handler is fail-fast: a missing
or malformed required env var raises at the first call, which the
FastAPI lifespan triggers on startup. Production deploys never serve a
single request with an inconsistent config.
"""

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ── Required ────────────────────────────────────────────────
    # Bearer token shared with the Node workers. 16+ chars.
    ml_runner_token: str = Field(..., min_length=16)

    # ── Required from PR4.2.2 onwards (PG layer) ────────────────
    # psycopg DSN for the surgical `ml_runner_reader` role. Optional
    # in PR4.2.1 so the skeleton boots without a database.
    database_url_reader: str | None = None

    # ── Operational tunables ────────────────────────────────────
    port: int = 8000
    max_concurrent_jobs: int = 4
    materialize_batch_size: int = 10_000

    # ── Lakehouse ingest admission control (Fase 4 · G2) ────────
    # Bounds CONCURRENT /lakehouse/ingest requests, and is the max_workers of
    # the dedicated ingest ThreadPoolExecutor. Each in-flight ingest holds
    # (LAKEHOUSE_INGEST_INFLIGHT_FLUSHES + 1) chunk buffers in RAM (default 1
    # chunk of LAKEHOUSE_INGEST_CHUNK_ROWS rows), so peak ingest RAM
    # ≈ max_concurrent_ingest × (inflight_flushes + 1) × chunk. The worker fan-in
    # can burst to ~135 concurrent posts, so THIS is the real backpressure — keep
    # it ≈ vCPUs. NOTE: this bound is PER PROCESS; with UVICORN_WORKERS=N (or N
    # Railway replicas) multiply by N for the box-level peak.
    max_concurrent_ingest: int = 8
    # How long a /lakehouse/ingest request waits for a slot before returning 503
    # (the Node worker / BullMQ then retries with backoff).
    ingest_acquire_timeout_s: float = 30.0
    log_level: str = "INFO"
    sentry_dsn: str | None = None
    temp_dir: str = "/tmp"

    # ── Feasibility caps (PR4.5.5) ──────────────────────────────
    # Soft cap on the loaded DataFrame footprint. 4 GB matches the
    # Railway container we deploy to with a generous safety margin
    # for the booster + working set; tighten on smaller instances.
    max_dataframe_bytes: int = 4 * 1024 * 1024 * 1024
    # Warn (don't reject) when a string column has cardinality above
    # this — one-hot encoders or label encoders blow up past this.
    max_categorical_cardinality: int = 1000

    # ── Subprocess fit (PR4.5.6) ────────────────────────────────
    # Hard cap on the training subprocess's address space. Enforced
    # via RLIMIT_AS on Linux; logged-and-ignored on Windows. Set to
    # ~1.5x max_dataframe_bytes by default to leave room for the
    # booster + intermediate working memory.
    max_train_memory_bytes: int = 6 * 1024 * 1024 * 1024
    # Grace period between SIGTERM and SIGKILL when cancelling the
    # training subprocess (e.g. on client disconnect). Tight default
    # because cancellation is best-effort — long-running fits don't
    # have a checkpoint to flush.
    subprocess_terminate_grace_seconds: float = 5.0
    # Wall-clock cap for the entire fit + eval + importance call.
    # Defaults to the materialize budget; tune if a single fit can
    # exceed it.
    train_subprocess_timeout_seconds: int = 30 * 60

    # ── Serving cache (PR6.3) ───────────────────────────────────
    # LRU cap. With ~500MB models that's ~4GB resident at fill — the
    # other ~2GB on a Railway 8GB instance handles request bursts +
    # working memory. Tune up if hot model count exceeds this.
    model_cache_max_entries: int = 8
    # Where downloaded model.joblib files land. Same disk as temp_dir
    # by default; the cache namespaces files inside.
    model_cache_dir: str = "/tmp/ml-runner-models"
    # H1 — Pin capacity. Deployed (alias-bound) versions are pinned in
    # cache so LRU pressure from one-shot /predict calls cannot evict
    # them. ``max_pinned`` caps how many distinct aliased versions a
    # single runner may hold; default matches ``max_entries`` so every
    # cache slot may be pinned in dev. In prod, set lower than
    # ``max_entries`` to reserve headroom for non-deployed callers.
    model_cache_max_pinned: int = 8
    # H3 — Background health loop interval. Every N seconds the loop
    # runs synth-row predict against every pinned model. 0 disables the
    # loop entirely (the in-memory health map stays empty but the rest
    # of serving works). Default 300s = 5 min — balances "drift detected
    # within minutes" against the CPU cost of one predict per pin per
    # interval. Don't set lower than 30s without a reason.
    health_loop_interval_seconds: float = 300.0

    # ── Executable-external egress (mode A′) ────────────────────
    # Base URL of the Node app the runner relays guarded egress calls to
    # (POST {base}/api/ml/egress). Empty disables the executable-external
    # serving path (it returns 503).
    node_egress_base_url: str = ""
    # Per-predict caps bounding a fan-out adapter's blast radius.
    egress_max_calls_per_predict: int = 64
    egress_max_total_bytes_per_predict: int = 64 * 1024 * 1024

    # ── M4 Serving — Supabase Storage (signed URL minting) ──────
    # The runner now resolves aliases from the registry directly and
    # must mint its own short-lived download URLs on cache misses.
    # Both fields are optional so the service still boots in M1–M3
    # environments that don't set them; the /predict/alias route will
    # raise a 503 if they are absent.
    supabase_url: str | None = None
    supabase_service_role_key: str | None = None
    # Storage bucket where model artifacts are persisted.
    ml_models_bucket: str = "ml-models"
    # Lifetime of minted signed download URLs in seconds.
    signed_url_ttl_seconds: int = 300

    # ── M4 Serving — Alias resolver LRU ─────────────────────────
    # Maximum number of (workspace, model_name, alias) → version
    # mappings held in memory.  512 is well above typical deployment
    # cardinality while staying under 1MB resident.
    alias_cache_max_entries: int = 512

    # ── Foundation-models PR2.1 — LLM streaming over SSE ────────
    # The kernel calls ml-runner directly for streaming (skipping
    # Vercel to avoid the function timeout). Railway validates the
    # same Clerk-minted kernel JWT Vercel sees — same HS256 secret
    # the Supabase template uses (per CLAUDE memory project_clerk_supabase_auth).
    clerk_jwt_secret: str | None = None
    # The token-bucket lives in the shared Redis instance — the same
    # one BullMQ + Vercel already use. ml-runner becomes a third
    # client; the bucket schema is shared so reservations from any
    # side compose. Optional so the runner still boots when LLM
    # serving is disabled.
    redis_url: str | None = None
    # Anthropic key for Node-managed Phase 0. Same env var the Vercel
    # blocking endpoint uses — Railway sees a separate Settings instance
    # but both point at the same secret in deploy config.
    anthropic_api_key: str | None = None
    # Per-user + per-workspace daily token caps. Defaults match the
    # TS module in lib/ml/llm/rate-limit.ts so a reservation here
    # composes with one from Vercel (shared Redis keys).
    ml_llm_per_user_daily_tokens: int = 500_000
    ml_llm_per_workspace_daily_tokens: int = 2_000_000


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Memoized settings accessor. Tests can override via env vars
    set in conftest.py before the first call."""
    return Settings()
