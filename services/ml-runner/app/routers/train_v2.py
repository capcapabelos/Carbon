"""POST /train/v2 — SSE-streaming training pipeline (Node Trainer).

The v2 sibling of :mod:`app.routers.train`. Same SSE skeleton (job
registry, concurrency slot, error masking) but consumes
:class:`TrainRequestV2` and drives :func:`train_run_v2` — which
dispatches via :func:`app.node_trainer.get_trainer` instead of the
algorithm-specific ``app.training.algorithms`` legacy.

  1. Bearer token validated by :func:`app.auth.require_token`.
  2. Body parsed/validated into :class:`TrainRequestV2`.
  3. Run registered in :class:`JobRegistry` (HTTP-level idempotency).
     Duplicate active job → 409.
  4. ``StreamingResponse`` opens. Inside:
     a. Acquire concurrency slot (may block if at cap).
     b. Spawn :func:`train_run_v2`; tee progress into an asyncio queue.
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
from ..contracts.train_v2 import (
    TrainRequestV2,
    TrainV2DoneEvent,
    TrainV2ErrorEvent,
    TrainV2ProgressEvent,
)
from ..jobs import JobAlreadyActive, JobRegistry
from ..node_trainer import PurposeNotSupportedError
from ..node_trainer.factory import TrainerNotAvailableError
from ..pg import AsyncPgClient
from ..sse import SSE_HEADERS, format_event
from ..training.errors import TrainingError
from ..training.pipeline_v2 import train_run_v2

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/train/v2", dependencies=[Depends(require_token)])
async def post_train_v2(body: TrainRequestV2, request: Request) -> StreamingResponse:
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
                    tuple[str, TrainV2ProgressEvent | TrainV2DoneEvent | TrainV2ErrorEvent]
                    | None
                ] = asyncio.Queue()

                async def progress_callback(event: TrainV2ProgressEvent) -> None:
                    await queue.put(("progress", event))

                async def run_pipeline() -> None:
                    try:
                        done = await train_run_v2(
                            body,
                            pg,
                            progress=progress_callback,
                            storage_uploader=storage_uploader,
                        )
                        await queue.put(("done", done))
                    except TrainerNotAvailableError as err:
                        # Engine couldn't be loaded (missing dep, version mismatch)
                        await queue.put((
                            "error",
                            TrainV2ErrorEvent(code="ENGINE_UNAVAILABLE", message=str(err)),
                        ))
                    except PurposeNotSupportedError as err:
                        # Engine loaded but doesn't handle the requested purpose
                        await queue.put((
                            "error",
                            TrainV2ErrorEvent(code="PURPOSE_NOT_SUPPORTED", message=str(err)),
                        ))
                    except TrainingError as err:
                        await queue.put((
                            "error",
                            TrainV2ErrorEvent(code=err.code, message=str(err)),
                        ))
                    except Exception as err:  # noqa: BLE001 — defensive catch-all
                        logger.exception(
                            "unexpected train_v2 error",
                            extra={"run_id": str(body.run_id), "purpose": body.purpose},
                        )
                        await queue.put((
                            "error",
                            TrainV2ErrorEvent(code="UNKNOWN", message=str(err)),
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
                    # On client disconnect: stop the pipeline rather than
                    # burn cycles on a dead connection.
                    if not pipeline_task.done():
                        pipeline_task.cancel()
                    try:
                        await pipeline_task
                    except asyncio.CancelledError:
                        pass
                    except Exception:  # noqa: BLE001
                        logger.exception("pipeline_v2 task raised after queue drain")
        except Exception as err:  # noqa: BLE001 — last-resort
            logger.exception("unexpected error inside train_v2 stream")
            yield format_event(
                "error",
                TrainV2ErrorEvent(code="STREAM_FAILURE", message=str(err)),
            )
        finally:
            await registry.remove(body.run_id)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )
