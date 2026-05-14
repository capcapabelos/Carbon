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
    signed_url_ttl_seconds: int = 600

    # ── M4 Serving — Alias resolver LRU ─────────────────────────
    # Maximum number of (workspace, model_name, alias) → version
    # mappings held in memory.  512 is well above typical deployment
    # cardinality while staying under 1MB resident.
    alias_cache_max_entries: int = 512


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Memoized settings accessor. Tests can override via env vars
    set in conftest.py before the first call."""
    return Settings()
