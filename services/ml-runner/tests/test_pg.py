"""Tests for app.pg.AsyncPgClient.

Two tiers:
  - Mock-based: SQL strings + flow control. Run on every CI run.
  - Integration: against a real Postgres. Gated by ``DATABASE_URL_TEST``.
    To run them locally:

        DATABASE_URL_TEST=postgresql://ml_runner_reader:<pwd>@<host>/postgres \\
          pytest tests/test_pg.py -v -m integration

The integration tests assume migration ``20260610_ml_snapshot_lifecycle``
has been applied and the role has its password set out-of-band.
"""

from __future__ import annotations

import os
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID

import pytest

from app.pg import ArtifactEntry, AsyncPgClient, MetricEntry


# ──────────────────────────────────────────────────────────────────
# Test fixtures
# ──────────────────────────────────────────────────────────────────


def _build_mock_pool() -> tuple[MagicMock, AsyncMock, AsyncMock]:
    """Returns (pool, conn, cur) wired with the right async-context-manager
    plumbing so ``async with pool.connection() as conn:`` and
    ``async with conn.cursor() as cur:`` both Just Work in tests.
    """
    cur = AsyncMock()
    cur.rowcount = 0
    cur.__aenter__ = AsyncMock(return_value=cur)
    cur.__aexit__ = AsyncMock(return_value=None)

    conn = AsyncMock()
    conn.__aenter__ = AsyncMock(return_value=conn)
    conn.__aexit__ = AsyncMock(return_value=None)
    conn.cursor = MagicMock(return_value=cur)

    transaction_ctx = AsyncMock()
    transaction_ctx.__aenter__ = AsyncMock(return_value=transaction_ctx)
    transaction_ctx.__aexit__ = AsyncMock(return_value=None)
    conn.transaction = MagicMock(return_value=transaction_ctx)

    pool = MagicMock()
    pool.connection = MagicMock(return_value=conn)

    return pool, conn, cur


SNAPSHOT_ID = UUID("00000000-0000-0000-0000-000000000001")
DATASET_ID = UUID("00000000-0000-0000-0000-000000000002")
RUN_ID = UUID("00000000-0000-0000-0000-000000000003")


# ──────────────────────────────────────────────────────────────────
# ping()
# ──────────────────────────────────────────────────────────────────


async def test_ping_returns_true_when_select_1_succeeds() -> None:
    pool, _, cur = _build_mock_pool()
    cur.fetchone = AsyncMock(return_value=(1,))
    client = AsyncPgClient(pool)

    assert await client.ping() is True
    cur.execute.assert_called_once_with("SELECT 1")


async def test_ping_returns_false_on_exception() -> None:
    pool, _, cur = _build_mock_pool()
    cur.execute.side_effect = RuntimeError("connection lost")
    client = AsyncPgClient(pool)

    assert await client.ping() is False


# ──────────────────────────────────────────────────────────────────
# claim_snapshot()
# ──────────────────────────────────────────────────────────────────


async def test_claim_snapshot_returns_true_when_one_row_updated() -> None:
    pool, _, cur = _build_mock_pool()
    cur.rowcount = 1
    client = AsyncPgClient(pool)

    assert await client.claim_snapshot(SNAPSHOT_ID) is True

    sql = cur.execute.call_args.args[0]
    params = cur.execute.call_args.args[1]
    assert "UPDATE public.ml_dataset_snapshots" in sql
    assert "status = 'materializing'" in sql
    assert "status = 'pending'" in sql
    assert params == (SNAPSHOT_ID,)


async def test_claim_snapshot_returns_false_when_zero_rows() -> None:
    pool, _, cur = _build_mock_pool()
    cur.rowcount = 0
    client = AsyncPgClient(pool)

    assert await client.claim_snapshot(SNAPSHOT_ID) is False


# ──────────────────────────────────────────────────────────────────
# mark_snapshot_ready()
# ──────────────────────────────────────────────────────────────────


async def test_mark_snapshot_ready_passes_all_columns() -> None:
    pool, _, cur = _build_mock_pool()
    cur.rowcount = 1
    client = AsyncPgClient(pool)

    await client.mark_snapshot_ready(
        SNAPSHOT_ID,
        storage_uri="https://example.com/x.parquet",
        size_bytes=1234,
        partition_count=3,
    )

    sql, params = cur.execute.call_args.args
    assert "storage_uri = %s" in sql
    assert "size_bytes = %s" in sql
    assert "partition_count = %s" in sql
    assert "materialized_at = now()" in sql
    assert "status = 'materializing'" in sql  # WHERE clause guard
    assert params == ("https://example.com/x.parquet", 1234, 3, SNAPSHOT_ID)


async def test_mark_snapshot_ready_raises_when_no_row_updated() -> None:
    pool, _, cur = _build_mock_pool()
    cur.rowcount = 0
    client = AsyncPgClient(pool)

    with pytest.raises(RuntimeError, match="expected 1 row"):
        await client.mark_snapshot_ready(SNAPSHOT_ID, "uri", 100)


# ──────────────────────────────────────────────────────────────────
# mark_snapshot_failed()
# ──────────────────────────────────────────────────────────────────


async def test_mark_snapshot_failed_writes_error_and_status() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    await client.mark_snapshot_failed(SNAPSHOT_ID, "boom")

    sql, params = cur.execute.call_args.args
    assert "status = 'failed'" in sql
    assert "error = %s" in sql
    assert params == ("boom", SNAPSHOT_ID)


async def test_mark_snapshot_failed_truncates_long_errors() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    await client.mark_snapshot_failed(SNAPSHOT_ID, "x" * 5000)

    truncated = cur.execute.call_args.args[1][0]
    assert len(truncated) <= 2001
    assert truncated.endswith("…")


# ──────────────────────────────────────────────────────────────────
# claim_run()
# ──────────────────────────────────────────────────────────────────


async def test_claim_run_returns_true_when_one_row_updated() -> None:
    pool, _, cur = _build_mock_pool()
    cur.rowcount = 1
    client = AsyncPgClient(pool)

    assert await client.claim_run(RUN_ID) is True

    sql, params = cur.execute.call_args.args
    assert "UPDATE public.ml_training_runs" in sql
    assert "status = 'running'" in sql
    assert "started_at = now()" in sql
    assert "status = 'pending'" in sql  # WHERE clause guard
    assert params == (RUN_ID,)


async def test_claim_run_returns_false_when_zero_rows() -> None:
    pool, _, cur = _build_mock_pool()
    cur.rowcount = 0
    client = AsyncPgClient(pool)

    assert await client.claim_run(RUN_ID) is False


# ──────────────────────────────────────────────────────────────────
# mark_run_succeeded()
# ──────────────────────────────────────────────────────────────────


async def test_mark_run_succeeded_passes_duration_and_guards_running() -> None:
    pool, _, cur = _build_mock_pool()
    cur.rowcount = 1
    client = AsyncPgClient(pool)

    await client.mark_run_succeeded(RUN_ID, duration_ms=5432)

    sql, params = cur.execute.call_args.args
    assert "status = 'succeeded'" in sql
    assert "finished_at = now()" in sql
    assert "duration_ms = %s" in sql
    assert "status = 'running'" in sql  # WHERE clause guard
    assert params == (5432, RUN_ID)


async def test_mark_run_succeeded_raises_when_no_row_updated() -> None:
    pool, _, cur = _build_mock_pool()
    cur.rowcount = 0
    client = AsyncPgClient(pool)

    with pytest.raises(RuntimeError, match="expected 1 row"):
        await client.mark_run_succeeded(RUN_ID, duration_ms=100)


# ──────────────────────────────────────────────────────────────────
# mark_run_failed()
# ──────────────────────────────────────────────────────────────────


async def test_mark_run_failed_writes_status_code_and_message() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    await client.mark_run_failed(
        RUN_ID,
        error_code="FIT_FAILED",
        error_message="xgb crashed",
        duration_ms=1234,
    )

    sql, params = cur.execute.call_args.args
    assert "status = 'failed'" in sql
    assert "error = %s" in sql
    assert "error_code = %s" in sql
    assert "finished_at = COALESCE(finished_at, now())" in sql
    assert "duration_ms = COALESCE(%s, duration_ms)" in sql
    assert params == ("xgb crashed", "FIT_FAILED", 1234, RUN_ID)


async def test_mark_run_failed_truncates_long_messages() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    await client.mark_run_failed(
        RUN_ID,
        error_code="FIT_FAILED",
        error_message="x" * 5000,
    )

    truncated = cur.execute.call_args.args[1][0]
    assert len(truncated) <= 2001
    assert truncated.endswith("…")


async def test_mark_run_failed_accepts_none_duration() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    await client.mark_run_failed(
        RUN_ID,
        error_code="RUN_NOT_PENDING",
        error_message="claim failed",
    )

    params = cur.execute.call_args.args[1]
    # (error, error_code, duration_ms, run_id) — duration_ms is None.
    assert params[2] is None


# ──────────────────────────────────────────────────────────────────
# bulk_log_metrics()
# ──────────────────────────────────────────────────────────────────


async def test_bulk_log_metrics_executemany_with_all_rows() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    metrics = [
        MetricEntry(key="val.accuracy", value=0.91, timestamp_ms=1000),
        MetricEntry(key="val.f1", value=0.85, timestamp_ms=1001),
        MetricEntry(key="test.accuracy", value=0.89, timestamp_ms=1002, step=0),
    ]
    await client.bulk_log_metrics(RUN_ID, metrics)

    sql = cur.executemany.call_args.args[0]
    rows = list(cur.executemany.call_args.args[1])
    assert "INSERT INTO public.ml_run_metrics" in sql
    assert "(run_id, key, step, value, timestamp_ms)" in sql
    assert len(rows) == 3
    assert rows[0] == (RUN_ID, "val.accuracy", 0, 0.91, 1000)
    assert rows[2] == (RUN_ID, "test.accuracy", 0, 0.89, 1002)


async def test_bulk_log_metrics_is_noop_on_empty_list() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    await client.bulk_log_metrics(RUN_ID, [])

    cur.executemany.assert_not_called()
    cur.execute.assert_not_called()


async def test_bulk_log_metrics_supports_explicit_step() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    metrics = [
        MetricEntry(key="train.loss", value=0.5, timestamp_ms=100, step=1),
        MetricEntry(key="train.loss", value=0.4, timestamp_ms=200, step=2),
    ]
    await client.bulk_log_metrics(RUN_ID, metrics)

    rows = list(cur.executemany.call_args.args[1])
    assert rows[0] == (RUN_ID, "train.loss", 1, 0.5, 100)
    assert rows[1] == (RUN_ID, "train.loss", 2, 0.4, 200)


# ──────────────────────────────────────────────────────────────────
# bulk_log_artifacts()
# ──────────────────────────────────────────────────────────────────


async def test_bulk_log_artifacts_executemany_with_all_columns() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    artifacts = [
        ArtifactEntry(
            name="model.joblib",
            uri="https://example.com/model.joblib",
            artifact_kind="other",
            hash="a" * 64,
            size_bytes=12345,
            content_type="application/octet-stream",
        ),
        ArtifactEntry(
            name="metrics.json",
            uri="https://example.com/metrics.json",
            artifact_kind="metric",
            hash="b" * 64,
            size_bytes=512,
            content_type="application/json",
        ),
    ]
    await client.bulk_log_artifacts(RUN_ID, artifacts)

    sql = cur.executemany.call_args.args[0]
    rows = list(cur.executemany.call_args.args[1])
    assert "INSERT INTO public.ml_run_artifacts" in sql
    assert "(run_id, name, uri, hash, size_bytes, content_type, artifact_kind)" in sql
    assert len(rows) == 2
    assert rows[0] == (
        RUN_ID, "model.joblib", "https://example.com/model.joblib",
        "a" * 64, 12345, "application/octet-stream", "other",
    )


async def test_bulk_log_artifacts_is_noop_on_empty_list() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    await client.bulk_log_artifacts(RUN_ID, [])

    cur.executemany.assert_not_called()


async def test_bulk_log_artifacts_accepts_minimal_entry() -> None:
    pool, _, cur = _build_mock_pool()
    client = AsyncPgClient(pool)

    artifacts = [
        ArtifactEntry(name="x.log", uri="s://x", artifact_kind="log"),
    ]
    await client.bulk_log_artifacts(RUN_ID, artifacts)

    rows = list(cur.executemany.call_args.args[1])
    # hash, size_bytes, content_type all None.
    assert rows[0] == (RUN_ID, "x.log", "s://x", None, None, None, "log")


# ──────────────────────────────────────────────────────────────────
# Integration tests (real PG)
# ──────────────────────────────────────────────────────────────────

INTEGRATION_DSN = os.environ.get("DATABASE_URL_TEST")
integration = pytest.mark.skipif(
    not INTEGRATION_DSN,
    reason="DATABASE_URL_TEST not set; skipping real-PG tests",
)


@integration
async def test_real_pool_pings() -> None:
    from app.pg import create_pg_pool

    assert INTEGRATION_DSN  # narrowed by marker
    pool = await create_pg_pool(INTEGRATION_DSN)
    try:
        client = AsyncPgClient(pool)
        assert await client.ping() is True
    finally:
        await pool.close()
