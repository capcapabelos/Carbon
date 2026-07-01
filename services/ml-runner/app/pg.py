"""Postgres data access for ml-runner.

Wraps a psycopg3 :class:`AsyncConnectionPool` with the helpers the
service needs:

  * :meth:`AsyncPgClient.ping` — liveness probe used by ``/health``.
  * :meth:`AsyncPgClient.open_dataset_cursor` — server-side cursor that
    streams ``dataset_rows`` for a given ``dataset_id`` without holding
    the result set in memory. Memory is O(``itersize``).
  * :meth:`AsyncPgClient.claim_snapshot` — atomic transition
    ``pending → materializing``. Two concurrent claims race; exactly one
    returns True.
  * :meth:`AsyncPgClient.mark_snapshot_ready` /
    :meth:`AsyncPgClient.mark_snapshot_failed` — terminal lifecycle
    transitions written by the materialize pipeline.
  * :meth:`AsyncPgClient.claim_run` /
    :meth:`AsyncPgClient.mark_run_succeeded` /
    :meth:`AsyncPgClient.mark_run_failed` — training-run lifecycle.
  * :meth:`AsyncPgClient.bulk_log_metrics` /
    :meth:`AsyncPgClient.bulk_log_artifacts` — append-only tracking
    inserts for ``ml_run_metrics`` and ``ml_run_artifacts``.

Connections are scoped to the surgical ``ml_runner_reader`` role.
Migration ``20260610_ml_snapshot_lifecycle.sql`` creates it with
SELECT + snapshot UPDATE; ``20260613_ml_runner_run_writes.sql`` adds
column-level UPDATE on ``ml_training_runs`` plus INSERT on the three
tracking tables. The client cannot mutate anything else.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import AsyncIterator
from uuid import UUID

from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

logger = logging.getLogger(__name__)

# Defensive cap on errors persisted into ml_dataset_snapshots.error.
# A 5 KB stack trace is plenty for postmortem; longer strings get bloat
# the DB unnecessarily.
_ERROR_MAX_LEN = 2000


class AsyncPgClient:
    """Thin async client wrapping a psycopg3 connection pool."""

    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    @property
    def pool(self) -> AsyncConnectionPool:
        return self._pool

    # ── Liveness ──────────────────────────────────────────────────

    async def ping(self) -> bool:
        try:
            async with self._pool.connection() as conn:
                async with conn.cursor() as cur:
                    await cur.execute("SELECT 1")
                    await cur.fetchone()
            return True
        except Exception as err:  # noqa: BLE001 — ping is intentionally swallowing
            logger.warning("pg ping failed", extra={"err": str(err)})
            return False

    # ── Streaming reads ───────────────────────────────────────────

    async def open_dataset_cursor(
        self,
        dataset_id: UUID,
        batch_size: int = 10_000,
    ) -> AsyncIterator[dict]:
        """Server-side cursor over ``dataset_rows`` for one dataset.

        Yields rows shaped as ``{"id": UUID, "row_index": int, "created_at":
        datetime, "data": dict}`` in ``row_index`` order — id/row_index/created_at
        are the row identity + metadata the mirror carries into the Iceberg
        ``__row_id`` / ``__row_index`` / ``__created_at`` columns. The connection
        and transaction stay open for the duration of iteration — callers must
        consume promptly.

        Memory footprint: ``itersize`` rows held in client buffer; the
        rest stay on the server.
        """
        async with self._pool.connection() as conn:
            async with conn.transaction():
                # Server-side cursor — name must be a valid PG identifier.
                # `dataset_id.hex` is 32 hex chars; with the prefix we stay
                # well under the 63-char identifier limit.
                async with conn.cursor(
                    name=f"ds_{dataset_id.hex}",
                    row_factory=dict_row,
                ) as cur:
                    cur.itersize = batch_size
                    await cur.execute(
                        "SELECT id, row_index, created_at, data FROM public.dataset_rows "
                        "WHERE dataset_id = %s ORDER BY row_index",
                        (dataset_id,),
                    )
                    async for row in cur:
                        yield row

    # ── Snapshot lifecycle transitions ────────────────────────────

    async def claim_snapshot(self, snapshot_id: UUID) -> bool:
        """Atomically transition ``pending → materializing``.

        Returns True if this caller now owns the snapshot. Returns False
        if another worker already claimed it (or the snapshot is in any
        non-pending state). Idempotent: safe to retry.
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE public.ml_dataset_snapshots "
                    "SET status = 'materializing' "
                    "WHERE id = %s AND status = 'pending'",
                    (snapshot_id,),
                )
                return cur.rowcount == 1

    async def mark_snapshot_ready(
        self,
        snapshot_id: UUID,
        storage_uri: str,
        size_bytes: int,
        partition_count: int = 1,
    ) -> None:
        """Terminal transition ``materializing → ready`` plus manifest fields.

        Raises :class:`RuntimeError` if zero rows are updated, which
        means another worker terminated the snapshot first or the row
        was deleted underneath us. The materialize pipeline catches and
        surfaces this as ``error_code='SNAPSHOT_RACE'``.
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE public.ml_dataset_snapshots "
                    "SET status = 'ready', storage_uri = %s, "
                    "    size_bytes = %s, partition_count = %s, "
                    "    materialized_at = now() "
                    "WHERE id = %s AND status = 'materializing'",
                    (storage_uri, size_bytes, partition_count, snapshot_id),
                )
                if cur.rowcount != 1:
                    raise RuntimeError(
                        f"mark_snapshot_ready: expected 1 row updated, got {cur.rowcount}",
                    )

    async def mark_snapshot_failed(self, snapshot_id: UUID, error: str) -> None:
        """Terminal transition to ``failed`` from any non-terminal state.

        Truncates ``error`` to a sane length to keep the row small.
        Idempotent: re-marking a failed snapshot just refreshes the
        message, no rowcount assertion.
        """
        truncated = (
            error[: _ERROR_MAX_LEN - 1] + "…" if len(error) > _ERROR_MAX_LEN else error
        )
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE public.ml_dataset_snapshots "
                    "SET status = 'failed', error = %s "
                    "WHERE id = %s",
                    (truncated, snapshot_id),
                )

    # ── Training-run lifecycle ────────────────────────────────────

    async def claim_run(self, run_id: UUID) -> bool:
        """Atomically transition ``pending → running`` and stamp ``started_at``.

        Returns True if this caller now owns the run. Returns False if
        another worker already claimed it (or the run is in any
        non-pending state). Idempotent: safe to retry.
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE public.ml_training_runs "
                    "SET status = 'running', started_at = now() "
                    "WHERE id = %s AND status = 'pending'",
                    (run_id,),
                )
                return cur.rowcount == 1

    async def mark_run_succeeded(
        self,
        run_id: UUID,
        *,
        duration_ms: int,
    ) -> None:
        """Terminal transition ``running → succeeded`` with timing fields.

        Raises :class:`RuntimeError` if zero rows are updated, which
        means the run was cancelled or failed by another path while we
        were finalizing. The /train pipeline catches and surfaces this
        as ``error_code='RUN_PERSIST_FAILED'``.
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE public.ml_training_runs "
                    "SET status = 'succeeded', "
                    "    finished_at = now(), "
                    "    duration_ms = %s "
                    "WHERE id = %s AND status = 'running'",
                    (duration_ms, run_id),
                )
                if cur.rowcount != 1:
                    raise RuntimeError(
                        f"mark_run_succeeded: expected 1 row updated, got {cur.rowcount}",
                    )

    async def mark_run_failed(
        self,
        run_id: UUID,
        *,
        error_code: str,
        error_message: str,
        duration_ms: int | None = None,
    ) -> None:
        """Terminal transition to ``failed`` from any non-terminal state.

        Truncates ``error_message`` to keep the row small. Idempotent:
        re-marking a failed run refreshes the message + code; no
        rowcount assertion. ``duration_ms`` is optional — only set when
        the caller has elapsed timing (``claim_run`` succeeded).
        """
        truncated = (
            error_message[: _ERROR_MAX_LEN - 1] + "…"
            if len(error_message) > _ERROR_MAX_LEN
            else error_message
        )
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE public.ml_training_runs "
                    "SET status = 'failed', "
                    "    error = %s, "
                    "    error_code = %s, "
                    "    finished_at = COALESCE(finished_at, now()), "
                    "    duration_ms = COALESCE(%s, duration_ms) "
                    "WHERE id = %s",
                    (truncated, error_code, duration_ms, run_id),
                )

    # ── Tracking bulk inserts ─────────────────────────────────────

    async def bulk_log_metrics(
        self,
        run_id: UUID,
        metrics: list["MetricEntry"],
    ) -> None:
        """Append metrics to ``ml_run_metrics``. No-op on empty list.

        Composite PK is ``(run_id, key, step)`` — caller is responsible
        for ensuring uniqueness within the batch (mixing val + test
        metrics typically uses keyed prefixes like ``val.f1`` /
        ``test.f1``).
        """
        if not metrics:
            return
        rows = [
            (run_id, m.key, m.step, m.value, m.timestamp_ms)
            for m in metrics
        ]
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.executemany(
                    "INSERT INTO public.ml_run_metrics "
                    "(run_id, key, step, value, timestamp_ms) "
                    "VALUES (%s, %s, %s, %s, %s)",
                    rows,
                )

    async def bulk_log_params(
        self,
        run_id: UUID,
        params: list["ParamEntry"],
    ) -> None:
        """Append run-level identity params to ``ml_run_params``.

        Used by pipeline_v2 at run end to persist best_model, engine,
        engine_version, sample counts, etc. MLflow-style: every value
        is stored as TEXT so the frontend's :func:`deriveBestModel` +
        :func:`deriveEngineIdentity` (Phase 4.3) can read them without
        per-key type negotiation.

        Composite PK is ``(run_id, key)`` — ON CONFLICT DO NOTHING so
        a retry on the same run doesn't break, the first write wins.

        Requires GRANT INSERT (Phase 4.5 migration 20261102).
        """
        if not params:
            return
        rows = [(run_id, p.key, p.value) for p in params]
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.executemany(
                    "INSERT INTO public.ml_run_params (run_id, key, value) "
                    "VALUES (%s, %s, %s) "
                    "ON CONFLICT (run_id, key) DO NOTHING",
                    rows,
                )

    async def bulk_log_artifacts(
        self,
        run_id: UUID,
        artifacts: list["ArtifactEntry"],
    ) -> None:
        """Append artifact pointers to ``ml_run_artifacts``. No-op on empty list.

        ``artifact_kind`` must be one of the values allowed by the
        table's CHECK constraint: ``'log','plot','metric','report','eval','other'``.
        Model-binary artifacts live in ``ml_model_versions`` (PR5), not here.
        """
        if not artifacts:
            return
        rows = [
            (
                run_id,
                a.name,
                a.uri,
                a.hash,
                a.size_bytes,
                a.content_type,
                a.artifact_kind,
            )
            for a in artifacts
        ]
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.executemany(
                    "INSERT INTO public.ml_run_artifacts "
                    "(run_id, name, uri, hash, size_bytes, content_type, artifact_kind) "
                    "VALUES (%s, %s, %s, %s, %s, %s, %s)",
                    rows,
                )


# ── Tracking row dataclasses ──────────────────────────────────────


@dataclass(frozen=True)
class MetricEntry:
    """One row to insert into ``ml_run_metrics``."""

    key: str
    value: float
    timestamp_ms: int
    step: int = 0


@dataclass(frozen=True)
class ParamEntry:
    """One row to insert into ``ml_run_params``.

    Both fields are TEXT in the DB; numeric values must be stringified
    by the caller (matches MLflow Tracking semantics).
    """

    key: str
    value: str


@dataclass(frozen=True)
class ArtifactEntry:
    """One row to insert into ``ml_run_artifacts``.

    Fields mirror the table schema; nullable columns default to None.
    ``artifact_kind`` is constrained by the table CHECK to one of:
    ``'log','plot','metric','report','eval','other'``.
    """

    name: str
    uri: str
    artifact_kind: str
    hash: str | None = None
    size_bytes: int | None = None
    content_type: str | None = None


# ── Pool factory ──────────────────────────────────────────────────


async def create_pg_pool(
    dsn: str,
    *,
    min_size: int = 1,
    max_size: int = 10,
) -> AsyncConnectionPool:
    """Build and open an :class:`AsyncConnectionPool`.

    psycopg3 3.2+ requires ``open=False`` + explicit ``open()`` — the
    implicit-open path is deprecated. Doing it here keeps the boot
    sequence in ``main.lifespan`` linear and easy to reason about.
    """
    pool = AsyncConnectionPool(
        conninfo=dsn,
        min_size=min_size,
        max_size=max_size,
        open=False,
    )
    await pool.open()
    return pool
