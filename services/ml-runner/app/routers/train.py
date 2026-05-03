"""POST /train — SSE-streaming training pipeline.

Mirrors :mod:`app.routers.materialize`:

  1. Bearer token validated by :func:`app.auth.require_token`.
  2. Body parsed/validated into :class:`TrainRequest` (Pydantic).
  3. Run registered in :class:`JobRegistry` (HTTP-level idempotency).
     Duplicate active job → 409.
  4. ``StreamingResponse`` opens. Inside:
     a. Acquire concurrency slot (may block if at cap).
     b. Spawn :func:`train_run`; tee progress into an asyncio queue.
     c. Drain queue, format each item as SSE event, yield.
     d. Emit ``done`` or ``error`` as the terminal event.
  5. Cleanup on exit: registry remove + slot release. Idempotent on
     client disconnect.

Errors never escape the generator unmasked: anything unexpected
becomes an ``error`` SSE event with code ``STREAM_FAILURE``. The HTTP
status is always 200 once the stream opened — SSE clients infer
success from ``done``, failure from ``error``.
"""

from __future__ import annotations

import asyncio
import logging
from typing import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse

from ..auth import require_token
from ..jobs import JobAlreadyActive, JobRegistry
from ..pg import AsyncPgClient
from ..schemas import (
    TrainDoneEvent,
    TrainErrorEvent,
    TrainProgressEvent,
    TrainRequest,
)
from ..sse import SSE_HEADERS, format_event
from ..training.errors import TrainingError
from ..training.pipeline import train_run

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/train", dependencies=[Depends(require_token)])
async def post_train(body: TrainRequest, request: Request) -> StreamingResponse:
    pg: AsyncPgClient | None = request.app.state.pg
    if pg is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="postgres_unavailable",
        )

    registry: JobRegistry = request.app.state.jobs
    storage_uploader = request.app.state.storage_uploader

    # ── Phase 1: HTTP-level idempotency. Reject 409 before opening
    # the stream so callers get a real HTTP error, not an SSE one.
    try:
        await registry.add(body.run_id, kind="train")
    except JobAlreadyActive as err:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="training_already_active",
        ) from err

    async def event_stream() -> AsyncIterator[bytes]:
        try:
            # ── Phase 2: concurrency slot. Blocks if at cap.
            async with registry.slot():
                queue: asyncio.Queue[
                    tuple[str, TrainProgressEvent | TrainDoneEvent | TrainErrorEvent]
                    | None
                ] = asyncio.Queue()

                async def progress_callback(event: TrainProgressEvent) -> None:
                    await queue.put(("progress", event))

                async def run_pipeline() -> None:
                    try:
                        done = await train_run(
                            body,
                            pg,
                            progress=progress_callback,
                            storage_uploader=storage_uploader,
                        )
                        await queue.put(("done", done))
                    except TrainingError as err:
                        await queue.put((
                            "error",
                            TrainErrorEvent(code=err.code, message=str(err)),
                        ))
                    except Exception as err:  # noqa: BLE001 — defensive catch-all
                        logger.exception(
                            "unexpected train error",
                            extra={"run_id": str(body.run_id)},
                        )
                        await queue.put((
                            "error",
                            TrainErrorEvent(code="UNKNOWN", message=str(err)),
                        ))
                    finally:
                        # Sentinel signals the consumer to stop draining.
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
                    # On client disconnect we want to stop the pipeline
                    # rather than burn cycles on a dead connection.
                    if not pipeline_task.done():
                        pipeline_task.cancel()
                    try:
                        await pipeline_task
                    except asyncio.CancelledError:
                        pass
                    except Exception:  # noqa: BLE001
                        logger.exception("pipeline task raised after queue drain")
        except Exception as err:  # noqa: BLE001 — last-resort: never raise out of the stream
            logger.exception("unexpected error inside train stream")
            yield format_event(
                "error",
                TrainErrorEvent(code="STREAM_FAILURE", message=str(err)),
            )
        finally:
            await registry.remove(body.run_id)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )
