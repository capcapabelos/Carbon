"""Unit tests for AliasResolver.

Uses pytest-asyncio for the async test runner.  All DB calls are
intercepted via monkeypatch — no live Postgres connection required.

Scenarios covered:
  1. Cache miss → DB query → result cached correctly.
  2. Cache hit → no DB query on second call.
  3. DB returns None → resolver returns None.
  4. Single-flight: N concurrent misses for the same key → exactly 1 DB call.
  5. invalidate() evicts the correct entry.
  6. invalidate_version() evicts entries pointing to the given version.
  7. LRU eviction when max_entries is exceeded.
  8. Stats tracking (hits / misses / evictions / invalidations).
"""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
import pytest_asyncio

from app.serving.alias_resolver import (
    AliasCacheKey,
    AliasResolver,
    ResolvedAlias,
)


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────

def _make_resolved(**kwargs) -> ResolvedAlias:
    defaults = dict(
        model_id="model-abc",
        version_id="ver-001",
        version_number=1,
        algorithm="xgboost_classifier",
        task="binary_classification",
        artifact_uri="workspaces/ws1/models/m1/v1/model.joblib",
        artifact_hash="abc123",
        signature_inputs=[{"name": "age", "type": "integer"}, {"name": "income", "type": "number"}],
    )
    defaults.update(kwargs)
    return ResolvedAlias(**defaults)


def _make_pool(query_result=None) -> MagicMock:
    """Return a minimal AsyncConnectionPool mock.

    *query_result* is the tuple returned by ``cursor.fetchone()``.
    If None, simulates 'alias not found'.
    """
    pool = MagicMock()

    # The connection context manager returned by pool.connection()
    conn = MagicMock()
    cur = AsyncMock()
    cur.execute = AsyncMock()
    cur.fetchone = AsyncMock(return_value=query_result)

    # cursor() is a regular context manager (not async in psycopg3)
    cur_ctx = MagicMock()
    cur_ctx.__aenter__ = AsyncMock(return_value=cur)
    cur_ctx.__aexit__ = AsyncMock(return_value=None)
    conn.cursor = MagicMock(return_value=cur_ctx)

    conn_ctx = MagicMock()
    conn_ctx.__aenter__ = AsyncMock(return_value=conn)
    conn_ctx.__aexit__ = AsyncMock(return_value=None)
    pool.connection = MagicMock(return_value=conn_ctx)

    return pool, cur


def _db_row(resolved: ResolvedAlias) -> tuple:
    """Build the raw DB tuple the SQL query would return for *resolved*.
    Matches the 11-column ``_RESOLVE_SQL`` output (external_mode +
    external_projection were added between adapter_class_name and
    model_id)."""
    return (
        resolved.version_id,
        resolved.version_number,
        resolved.artifact_uri,
        resolved.artifact_hash,
        resolved.signature_inputs,
        resolved.algorithm,
        resolved.adapter_source_path,
        resolved.adapter_class_name,
        resolved.external_mode,
        resolved.external_projection,
        resolved.model_id,
    )


def _db_row_legacy(resolved: ResolvedAlias) -> tuple:
    """Build the raw DB tuple for ``_RESOLVE_LEGACY_SQL`` (9 columns)."""
    return (
        "ws1",                           # workspace_id
        "model1",                         # model_name
        resolved.version_id,
        resolved.version_number,
        resolved.artifact_uri,
        resolved.artifact_hash,
        resolved.signature_inputs,
        resolved.algorithm,
        resolved.model_id,
    )


# ──────────────────────────────────────────────────────────────────
# Tests
# ──────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_cache_miss_hits_db_and_caches_result():
    """First call should hit DB; second call should return from cache."""
    expected = _make_resolved()
    pool, cur = _make_pool(query_result=_db_row(expected))

    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    result1 = await resolver.resolve("ws1", "model1", "production")
    result2 = await resolver.resolve("ws1", "model1", "production")

    assert result1 == expected
    assert result2 == expected
    # DB cursor.execute should have been called exactly once.
    assert cur.execute.call_count == 1
    assert resolver.stats().hits == 1
    assert resolver.stats().misses == 1


@pytest.mark.asyncio
async def test_alias_not_in_db_returns_none():
    pool, _ = _make_pool(query_result=None)
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    result = await resolver.resolve("ws1", "no_model", "ghost")
    assert result is None


@pytest.mark.asyncio
async def test_external_runner_resolves_with_projection():
    expected = _make_resolved(
        external_mode="runner",
        external_projection={"url": "https://h/score", "method": "POST", "auth_type": "bearer"},
        adapter_source_path="ws1/m1/v1/adapter.py",
        adapter_class_name="MyExt",
    )
    pool, _ = _make_pool(query_result=_db_row(expected))
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    result = await resolver.resolve("ws1", "model1", "production")
    assert result is not None
    assert result.is_external_runner is True
    assert result.external_projection["url"] == "https://h/score"
    # has_user_adapter is also True here; the dispatch checks
    # is_external_runner FIRST so the version takes the egress path.
    assert result.has_user_adapter is True


@pytest.mark.asyncio
async def test_upload_version_is_not_external_runner():
    result_alias = _make_resolved()  # defaults: external_mode None
    pool, _ = _make_pool(query_result=_db_row(result_alias))
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    result = await resolver.resolve("ws1", "model1", "production")
    assert result is not None and result.is_external_runner is False


@pytest.mark.asyncio
async def test_single_flight_concurrent_misses():
    """Concurrent resolves for the same key must generate exactly 1 DB call."""
    call_count = 0
    expected = _make_resolved()

    async def fake_query(workspace_id, model_name, alias):
        nonlocal call_count
        await asyncio.sleep(0.01)  # simulate DB latency
        call_count += 1
        return expected

    pool = MagicMock()
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    with patch.object(resolver, "_query_db", side_effect=fake_query):
        results = await asyncio.gather(*[
            resolver.resolve("ws1", "model1", "production")
            for _ in range(10)
        ])

    assert all(r == expected for r in results)
    assert call_count == 1, f"Expected 1 DB call, got {call_count}"


@pytest.mark.asyncio
async def test_invalidate_evicts_matching_entry():
    expected = _make_resolved(model_id="model-abc")
    pool, _ = _make_pool(query_result=_db_row(expected))
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    # Populate cache.
    await resolver.resolve("ws1", "model1", "production")
    assert resolver.size() == 1

    # Evict.
    resolver.invalidate("model-abc", "production")
    assert resolver.size() == 0
    assert resolver.stats().invalidations == 1


@pytest.mark.asyncio
async def test_invalidate_does_not_evict_different_alias():
    expected = _make_resolved(model_id="model-abc")
    pool, _ = _make_pool(query_result=_db_row(expected))
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    await resolver.resolve("ws1", "model1", "production")

    # invalidate a different alias — should be a no-op.
    resolver.invalidate("model-abc", "staging")
    assert resolver.size() == 1  # 'production' entry still present


@pytest.mark.asyncio
async def test_invalidate_version_evicts_entries_pointing_to_version():
    ver1 = _make_resolved(version_id="ver-001", model_id="model-abc")
    ver2 = _make_resolved(version_id="ver-002", model_id="model-abc")

    # Build a pool that returns ver1 for 'production' and ver2 for 'staging'.
    pool = MagicMock()
    call_state = {"alias": None}

    async def fake_query(workspace_id, model_name, alias):
        call_state["alias"] = alias
        return ver1 if alias == "production" else ver2

    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    with patch.object(resolver, "_query_db", side_effect=fake_query):
        await resolver.resolve("ws1", "model1", "production")
        await resolver.resolve("ws1", "model1", "staging")

    assert resolver.size() == 2

    resolver.invalidate_version("ver-001")
    assert resolver.size() == 1  # only 'staging' (ver-002) remains
    key_remaining = AliasCacheKey("ws1", "model1", "staging")
    assert key_remaining in resolver._cache


@pytest.mark.asyncio
async def test_lru_eviction_when_max_entries_exceeded():
    pool = MagicMock()
    resolver = AliasResolver(pg_pool=pool, max_entries=2)

    calls = iter(range(10))

    async def fake_query(workspace_id, model_name, alias):
        return _make_resolved(version_id=f"ver-{next(calls)}")

    with patch.object(resolver, "_query_db", side_effect=fake_query):
        await resolver.resolve("ws1", "m", "a1")  # LRU head
        await resolver.resolve("ws1", "m", "a2")  # LRU tail; a1 at head
        # This insert should evict 'a1' (LRU):
        await resolver.resolve("ws1", "m", "a3")

    assert resolver.size() == 2
    assert AliasCacheKey("ws1", "m", "a1") not in resolver._cache
    assert resolver.stats().evictions == 1


@pytest.mark.asyncio
async def test_stats_tracking():
    expected = _make_resolved()
    pool, _ = _make_pool(query_result=_db_row(expected))
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    # 1 miss, 2 hits.
    await resolver.resolve("ws1", "m", "a")
    await resolver.resolve("ws1", "m", "a")
    await resolver.resolve("ws1", "m", "a")

    stats = resolver.stats()
    assert stats.misses == 1
    assert stats.hits == 2
    assert stats.hit_rate() == pytest.approx(2 / 3)


@pytest.mark.asyncio
async def test_prewarm_reserved_populates_cache():
    """Prewarming should populate cache entries for production and staging."""
    expected = _make_resolved()
    pool, cur = _make_pool(query_result=_db_row(expected))
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    attempted, succeeded = await resolver.prewarm_reserved(
        workspace_id="ws1",
        model_names=["model1"],
    )

    # 2 aliases (production, staging) for 1 model = 2 attempts
    assert attempted == 2
    assert succeeded == 2
    assert resolver.size() == 2
    # Both keys should be in cache
    key_prod = AliasCacheKey("ws1", "model1", "production")
    key_stag = AliasCacheKey("ws1", "model1", "staging")
    assert key_prod in resolver._cache
    assert key_stag in resolver._cache


@pytest.mark.asyncio
async def test_prewarm_reserved_handles_missing_aliases_gracefully():
    """Aliases not in the DB should not prevent other prewarm calls."""
    pool, cur = _make_pool(query_result=None)  # No rows → both return None
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    attempted, succeeded = await resolver.prewarm_reserved(
        workspace_id="ws1",
        model_names=["ghost_model"],
    )

    assert attempted == 2
    assert succeeded == 0  # both returned None
    assert resolver.size() == 0  # nothing cached


@pytest.mark.asyncio
async def test_prewarm_reserved_handles_db_error_gracefully():
    """A DB error on prewarm should not raise — just return (attempted, 0)."""
    pool = MagicMock()
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    async def _fail(*args, **kwargs):
        raise ValueError("simulated DB error")

    with patch.object(resolver, "_query_db", side_effect=_fail):
        attempted, succeeded = await resolver.prewarm_reserved(
            workspace_id="ws1",
            model_names=["m1"],
        )

    assert attempted == 2
    assert succeeded == 0


@pytest.mark.asyncio
async def test_resolve_legacy_success():
    """_resolve_legacy should resolve via model_id + version."""
    expected = _make_resolved()
    pool, cur = _make_pool(query_result=_db_row_legacy(expected))
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    result = await resolver._resolve_legacy(
        workspace_id="ws1",
        model_id="model-abc",
        version=1,
    )

    assert result == expected
    assert result.version_number == 1
    assert result.model_id == "model-abc"


@pytest.mark.asyncio
async def test_resolve_legacy_not_found_returns_none():
    """_resolve_legacy should return None when no row matches."""
    pool, _ = _make_pool(query_result=None)
    resolver = AliasResolver(pg_pool=pool, max_entries=10)

    result = await resolver._resolve_legacy(
        workspace_id="ws1",
        model_id="nonexistent",
        version=99,
    )
    assert result is None
