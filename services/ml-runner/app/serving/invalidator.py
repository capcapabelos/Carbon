"""PostgreSQL LISTEN/NOTIFY-based cache invalidator.

Runs as a persistent background :class:`asyncio.Task` that holds one
dedicated ``psycopg3`` connection subscribed to two channels:

``ml_alias_changed``
    Emitted by the trigger ``ml_alias_notify_trg`` on
    ``ml_model_aliases`` after INSERT or UPDATE.
    Payload: ``"<workspace_id>:<model_id>:<alias>"``
    Action:  evict matching entry from :class:`AliasResolver`.

``ml_version_archived``
    Emitted by ``ml_version_archived_notify_trg`` on
    ``ml_model_versions`` when ``stage`` transitions to ``'archived'``.
    Payload: ``"<workspace_id>:<version_id>"``
    Action:  evict alias entries pointing to that version AND evict the
             loaded model from :class:`ModelCache`.

The ``workspace_id`` prefix is parsed and surfaced in log/metric
labels for per-tenant observability. Cache invalidation itself is
already correctly scoped via globally-unique model/version UUIDs,
so the prefix is informational — but it makes the channel safe to
fan out to per-tenant consumers in the future.

Design notes
------------
* One **dedicated connection** — LISTEN holds the connection open, so
  it must not be borrowed from the pool used by request handlers.
* **Auto-reconnect** with truncated exponential backoff:
  2s → 4s → 8s → 16s → 30s (cap).  This tolerates transient PG
  restarts or network blips without flooding logs.
* **Stop flag** via :class:`asyncio.Event` — calling :meth:`stop` sets
  the flag and cancels the task; :meth:`wait_stopped` lets callers
  await graceful shutdown.
* Malformed payloads are logged and discarded — a bad notification
  should never crash the listening loop.
"""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING

import psycopg  # psycopg3

from app.serving.metrics import alias_invalidations

if TYPE_CHECKING:
    from app.serving.alias_resolver import AliasResolver
    from app.serving.model_cache import ModelCache

logger = logging.getLogger(__name__)


# ──────────────────────────────────────────────────────────────────
# Backoff helper
# ──────────────────────────────────────────────────────────────────

_BACKOFF_INITIAL_S: float = 2.0
_BACKOFF_CAP_S:     float = 30.0
_BACKOFF_FACTOR:    float = 2.0


def _next_backoff(current: float) -> float:
    return min(current * _BACKOFF_FACTOR, _BACKOFF_CAP_S)


# ──────────────────────────────────────────────────────────────────
# CacheInvalidator
# ──────────────────────────────────────────────────────────────────

class CacheInvalidator:
    """Background asyncio task: subscribe to PG notifications and invalidate caches.

    Parameters
    ----------
    dsn:
        ``psycopg3``-compatible connection string for the *reader* role.
        Must point to the same database that emits the notifications.
        A dedicated connection (not pool) is opened on :meth:`run`.
    alias_resolver:
        The :class:`AliasResolver` to invalidate on ``ml_alias_changed``.
    model_cache:
        The :class:`ModelCache` to evict on ``ml_version_archived``.
    """

    def __init__(
        self,
        dsn: str,
        alias_resolver: "AliasResolver",
        model_cache: "ModelCache",
    ) -> None:
        self._dsn = dsn
        self._alias_resolver = alias_resolver
        self._model_cache = model_cache
        self._stop = asyncio.Event()
        self._stopped = asyncio.Event()
        self._connected = False

    # ── Public API ────────────────────────────────────────────────

    async def run(self) -> None:
        """Entry point — run this as ``asyncio.create_task(invalidator.run())``.

        Loops forever until :meth:`stop` is called, reconnecting after
        errors with truncated exponential backoff.
        """
        backoff = _BACKOFF_INITIAL_S
        try:
            while not self._stop.is_set():
                try:
                    await self._listen_loop()
                except asyncio.CancelledError:
                    break
                except Exception as exc:  # noqa: BLE001
                    logger.warning(
                        "cache invalidator connection lost — reconnecting",
                        extra={"error": str(exc), "backoff_s": backoff},
                    )
                finally:
                    self._connected = False

                if self._stop.is_set():
                    break
                    
                # We either caught an exception or _listen_loop exited cleanly
                # (e.g. PG orderly shutdown). Either way, we must backoff.
                try:
                    await asyncio.wait_for(
                        self._stop.wait(), timeout=backoff
                    )
                    break  # Stop was requested during the backoff
                except asyncio.TimeoutError:
                    pass
                    
                backoff = _next_backoff(backoff)
        finally:
            self._connected = False
            self._stopped.set()
            logger.info("cache invalidator stopped")

    def stop(self) -> None:
        """Signal the invalidator to stop on the next iteration."""
        self._stop.set()

    async def wait_stopped(self) -> None:
        """Await until the background task has exited cleanly."""
        await self._stopped.wait()

    @property
    def connected(self) -> bool:
        """True when the LISTEN connection is active."""
        return self._connected

    # ── Internals ─────────────────────────────────────────────────

    async def _listen_loop(self) -> None:
        """Open one LISTEN connection and process notifications until stopped."""
        logger.info("cache invalidator connecting to Postgres …")

        async with await psycopg.AsyncConnection.connect(
            self._dsn, autocommit=True
        ) as conn:
            await conn.execute("LISTEN ml_alias_changed")
            await conn.execute("LISTEN ml_version_archived")
            self._connected = True
            logger.info("cache invalidator listening on ml_alias_changed, ml_version_archived")

            # conn.notifies() is an async generator — yields Notify objects.
            async for notify in conn.notifies():
                if self._stop.is_set():
                    break
                self._dispatch(notify.channel, notify.payload)

    def _dispatch(self, channel: str, payload: str) -> None:
        """Route a notification to the appropriate invalidation handler."""
        try:
            if channel == "ml_alias_changed":
                self._on_alias_changed(payload)
            elif channel == "ml_version_archived":
                self._on_version_archived(payload)
            else:
                logger.debug("unknown notify channel", extra={"channel": channel})
        except Exception as exc:  # noqa: BLE001
            # Never let a bad payload crash the loop.
            logger.error(
                "cache invalidator dispatch error",
                extra={"channel": channel, "payload": payload, "error": str(exc)},
            )

    def _on_alias_changed(self, payload: str) -> None:
        """Handle ``ml_alias_changed`` — payload is ``"<workspace_id>:<model_id>:<alias>"``.

        Split with maxsplit=2 so an alias containing ':' (namespaced
        aliases like ``team:prod``) survives the parse unmangled.
        """
        parts = payload.split(":", 2)
        if len(parts) != 3:
            logger.warning(
                "malformed ml_alias_changed payload",
                extra={"payload": payload},
            )
            return

        workspace_id = parts[0].strip()
        model_id     = parts[1].strip()
        alias        = parts[2].strip()
        if not workspace_id or not model_id or not alias:
            logger.warning(
                "empty fields in ml_alias_changed payload",
                extra={"payload": payload},
            )
            return

        self._alias_resolver.invalidate(model_id, alias)
        alias_invalidations.labels(reason="alias_changed").inc()
        logger.debug(
            "alias invalidated via notify",
            extra={
                "workspace_id": workspace_id,
                "model_id":     model_id,
                "alias":        alias,
            },
        )

    def _on_version_archived(self, payload: str) -> None:
        """Handle ``ml_version_archived`` — payload is ``"<workspace_id>:<version_id>"``."""
        parts = payload.split(":", 1)
        if len(parts) != 2:
            logger.warning(
                "malformed ml_version_archived payload",
                extra={"payload": payload},
            )
            return

        workspace_id = parts[0].strip()
        version_id   = parts[1].strip()
        if not workspace_id or not version_id:
            logger.warning(
                "empty fields in ml_version_archived payload",
                extra={"payload": payload},
            )
            return

        # 1. Evict alias cache entries pointing to this version.
        self._alias_resolver.invalidate_version(version_id)
        alias_invalidations.labels(reason="version_archived").inc()

        # 2. Evict the loaded model object from ModelCache.
        #    ModelCache.evict_by_version_id is async; schedule it on the
        #    running event loop so we don't block this sync dispatch callback.
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(
                self._model_cache.evict_by_version_id(version_id),
                name=f"evict-version-{version_id[:8]}",
            )
        except RuntimeError:
            # No running loop (e.g. during testing outside asyncio context).
            # Fall back to checking if the cache supports a sync evict path.
            if hasattr(self._model_cache, "evict_by_version_id_sync"):
                self._model_cache.evict_by_version_id_sync(version_id)  # type: ignore[attr-defined]

        logger.info(
            "version archived — caches evicted",
            extra={"workspace_id": workspace_id, "version_id": version_id},
        )


__all__ = ["CacheInvalidator"]
