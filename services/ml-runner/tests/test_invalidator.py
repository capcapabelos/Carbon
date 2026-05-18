"""Unit tests for CacheInvalidator.

Tests the dispatch logic, payload parsing, and reconnect behaviour
without a live Postgres connection.  The LISTEN loop is replaced by
an in-process queue that feeds fake Notify objects.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.serving.alias_resolver import AliasResolver, ResolvedAlias
from app.serving.invalidator import CacheInvalidator


# ──────────────────────────────────────────────────────────────────
# Fake Notify object (psycopg3 shape)
# ──────────────────────────────────────────────────────────────────

def _notify(channel: str, payload: str) -> SimpleNamespace:
    return SimpleNamespace(channel=channel, payload=payload)


# ──────────────────────────────────────────────────────────────────
# Minimal fakes
# ──────────────────────────────────────────────────────────────────

def _make_alias_resolver() -> MagicMock:
    r = MagicMock(spec=AliasResolver)
    r.invalidate = MagicMock()
    r.invalidate_version = MagicMock()
    return r


def _make_model_cache() -> MagicMock:
    mc = MagicMock()
    mc.evict_by_version_id = MagicMock()
    return mc


# ──────────────────────────────────────────────────────────────────
# Direct dispatch tests (no asyncio loop needed)
# ──────────────────────────────────────────────────────────────────

class TestDispatch:
    def setup_method(self):
        self.resolver = _make_alias_resolver()
        self.model_cache = _make_model_cache()
        self.inv = CacheInvalidator(
            dsn="postgresql://fake/db",
            alias_resolver=self.resolver,
            model_cache=self.model_cache,
        )

    def test_alias_changed_valid_payload(self):
        self.inv._dispatch("ml_alias_changed", "ws-001:model-abc-123:production")
        self.resolver.invalidate.assert_called_once_with("model-abc-123", "production")

    def test_alias_changed_alias_with_colon(self):
        """Alias name that contains ':' should still parse correctly —
        split uses maxsplit=2 so the alias keeps its inner colons."""
        self.inv._dispatch("ml_alias_changed", "ws-001:model-xyz:ns:staging")
        self.resolver.invalidate.assert_called_once_with("model-xyz", "ns:staging")

    def test_alias_changed_malformed_payload_no_crash(self):
        """A payload missing the workspace/alias separators must not raise."""
        self.inv._dispatch("ml_alias_changed", "no-colon-here")
        self.resolver.invalidate.assert_not_called()

    def test_alias_changed_two_part_payload_is_malformed(self):
        """Pre-tenancy 'model:alias' payload is rejected post-migration."""
        self.inv._dispatch("ml_alias_changed", "model-abc:production")
        self.resolver.invalidate.assert_not_called()

    def test_alias_changed_empty_payload(self):
        self.inv._dispatch("ml_alias_changed", "::")
        self.resolver.invalidate.assert_not_called()

    @pytest.mark.asyncio
    async def test_version_archived_valid_payload(self):
        self.inv._dispatch("ml_version_archived", "ws-001:ver-uuid-001")
        self.resolver.invalidate_version.assert_called_once_with("ver-uuid-001")
        await asyncio.sleep(0.01)  # allow create_task to execute
        self.model_cache.evict_by_version_id.assert_called_once_with("ver-uuid-001")

    def test_version_archived_malformed_payload_no_crash(self):
        """Pre-tenancy single-UUID payload is rejected post-migration."""
        self.inv._dispatch("ml_version_archived", "ver-uuid-001")
        self.resolver.invalidate_version.assert_not_called()

    def test_version_archived_empty_payload(self):
        self.inv._dispatch("ml_version_archived", "   ")
        self.resolver.invalidate_version.assert_not_called()

    def test_unknown_channel_is_ignored(self):
        self.inv._dispatch("some_other_channel", "payload")
        self.resolver.invalidate.assert_not_called()
        self.resolver.invalidate_version.assert_not_called()

    def test_model_cache_without_evict_method_no_crash(self):
        """ModelCache instances that don't yet have evict_by_version_id
        (e.g. from an older test fixture) must not crash the invalidator."""
        cache_no_evict = MagicMock(spec=[])  # No attributes
        inv = CacheInvalidator(
            dsn="postgresql://fake/db",
            alias_resolver=self.resolver,
            model_cache=cache_no_evict,
        )
        # Should not raise.
        inv._dispatch("ml_version_archived", "ws-001:ver-001")
        self.resolver.invalidate_version.assert_called_once()


# ──────────────────────────────────────────────────────────────────
# Stop / wait_stopped lifecycle
# ──────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_stop_before_run_completes_immediately():
    """Calling stop() before run() should cause run() to exit immediately."""
    inv = CacheInvalidator(
        dsn="postgresql://fake/db",
        alias_resolver=_make_alias_resolver(),
        model_cache=_make_model_cache(),
    )

    async def fake_listen_loop():
        # Simulates a listen loop that never blocks.
        raise Exception("connection refused")

    with patch.object(inv, "_listen_loop", side_effect=fake_listen_loop):
        inv.stop()
        # run() should exit (after backoff) within the timeout.
        await asyncio.wait_for(inv.run(), timeout=5.0)

    assert not inv.connected


@pytest.mark.asyncio
async def test_stop_signals_running_task():
    """stop() on a running task should cause run() to exit cleanly."""
    inv = CacheInvalidator(
        dsn="postgresql://fake/db",
        alias_resolver=_make_alias_resolver(),
        model_cache=_make_model_cache(),
    )
    started = asyncio.Event()

    async def fake_listen_loop():
        started.set()
        # Block until the stop flag is raised.
        await inv._stop.wait()

    with patch.object(inv, "_listen_loop", side_effect=fake_listen_loop):
        task = asyncio.create_task(inv.run())
        await started.wait()
        inv.stop()
        await asyncio.wait_for(task, timeout=2.0)

    # wait_stopped() should resolve immediately after task exits.
    await asyncio.wait_for(inv.wait_stopped(), timeout=1.0)


@pytest.mark.asyncio
async def test_connected_flag_reflects_connection_state():
    inv = CacheInvalidator(
        dsn="postgresql://fake/db",
        alias_resolver=_make_alias_resolver(),
        model_cache=_make_model_cache(),
    )

    assert not inv.connected

    connected_event = asyncio.Event()

    async def fake_listen_loop():
        inv._connected = True
        connected_event.set()
        await inv._stop.wait()
        inv._connected = False

    with patch.object(inv, "_listen_loop", side_effect=fake_listen_loop):
        task = asyncio.create_task(inv.run())
        await connected_event.wait()
        assert inv.connected
        inv.stop()
        await asyncio.wait_for(task, timeout=2.0)

    assert not inv.connected
