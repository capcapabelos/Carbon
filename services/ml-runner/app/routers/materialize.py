"""POST /materialize — SSE-streaming snapshot materialization.

Lifecycle of a single request:

  1. Bearer token validated by :func:`app.auth.require_token`.
  2. Body parsed/validated into :class:`MaterializeRequest` (Pydantic).
  3. Snapshot registered in :class:`JobRegistry` (HTTP-level idempotency).
     Duplicate active job → 409 immediately.
  4. ``StreamingResponse`` opens. Inside:
     a. Acquire concurrency slot (may block if at cap).
     b. Spawn the materialize task; tee its progress into an asyncio queue.
     c. Drain queue, format each item as SSE event, yield.
     d. Emit ``done`` or ``error`` as the terminal event.
  5. Cleanup on exit: registry remove + slot release. Idempotent on
     client disconnect.

Errors never escape the generator unmasked: anything unexpected becomes
an ``error`` SSE event with code ``STREAM_FAILURE``. The HTTP response
status is always 200 once the stream opened — SSE clients infer success
from the ``done`` event, failure from ``error``.
"""

from __future__ import annotations

import asyncio
import logging
from typing import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse

from ..auth import require_token
from ..jobs import JobAlreadyActive, JobRegistry
from ..materialize import (
    MaterializeError,
    materialize_snapshot,
)
from ..pg import AsyncPgClient
from ..schemas import (
    MaterializeDoneEvent,
    MaterializeErrorEvent,
    MaterializeProgressEvent,
    MaterializeRequest,
)
from ..sse import SSE_HEADERS, format_event
from ..storage import StorageUploadError

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/materialize", dependencies=[Depends(require_token)])
async def post_materialize(body: MaterializeRequest, request: Request) -> StreamingResponse:
    pg: AsyncPgClient | None = request.app.state.pg
    if pg is None:
        # Runtime degradation: PG missing at boot. Don't pretend to work.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="postgres_unavailable",
        )

    registry: JobRegistry = request.app.state.jobs
    storage_uploader = request.app.state.storage_uploader

    # ── Phase 1: HTTP-level idempotency. Reject 409 before opening
    # the stream so callers get a real HTTP error, not an SSE one.
    try:
        await registry.add(body.snapshot_id, kind="materialize")
    except JobAlreadyActive as err:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="materialization_already_active",
        ) from err

    async def event_stream() -> AsyncIterator[bytes]:
        try:
            # ── Phase 2: concurrency slot. Blocks if at cap.
            async with registry.slot():
                queue: asyncio.Queue[
                    tuple[str, MaterializeProgressEvent | MaterializeDoneEvent | MaterializeErrorEvent]
                    | None
                ] = asyncio.Queue()

                async def progress_callback(event: MaterializeProgressEvent) -> None:
                    await queue.put(("progress", event))

                async def run_pipeline() -> None:
                    try:
                        done = await materialize_snapshot(
                            body,
                            pg,
                            progress=progress_callback,
                            storage_uploader=storage_uploader,
                        )
                        await queue.put(("done", done))
                    except MaterializeError as err:
                        await queue.put(("error", MaterializeErrorEvent(code=err.code, message=str(err))))
                    except StorageUploadError as err:
                        await queue.put((
                            "error",
                            MaterializeErrorEvent(
                                code=err.__class__.__name__.upper(),
                                message=str(err),
                            ),
                        ))
                    except Exception as err:  # noqa: BLE001 — defensive catch-all
                        logger.exception(
                            "unexpected materialize error",
                            extra={"snapshot_id": str(body.snapshot_id)},
                        )
                        await queue.put(("error", MaterializeErrorEvent(code="UNKNOWN", message=str(err))))
                    finally:
                        # Sentinel — signals the consumer to stop draining.
                        await queue.put(None)

                pipeline_task = asyncio.create_task(run_pipeline())
                try:
                    while True:
                        item = await queue.get()
                        if item is None:
                            break
                        name, payload = item
                        yield format_event(name, payload)
                finally:
                    # Pipeline must be awaited so any unhandled exception
                    # surfaces in the logger (run_pipeline catches the
                    # known cases; this is belt + suspenders).
                    try:
                        await pipeline_task
                    except Exception:  # noqa: BLE001
                        logger.exception("pipeline task raised after queue drain")
        except Exception as err:  # noqa: BLE001 — last-resort: never raise out of the stream
            logger.exception("unexpected error inside materialize stream")
            yield format_event(
                "error",
                MaterializeErrorEvent(code="STREAM_FAILURE", message=str(err)),
            )
        finally:
            await registry.remove(body.snapshot_id)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )
