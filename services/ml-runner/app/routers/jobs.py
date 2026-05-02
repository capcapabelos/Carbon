"""GET /jobs — debug endpoint for ops + Node bridge status probes.

Returns the in-memory active-jobs registry. Used by:
  - Operators: ``curl /jobs`` to see what's running right now.
  - Node bridge: probe before resubmitting a snapshot, to distinguish
    "lost the SSE connection but the job still runs" from "job died".

Auth: bearer token. The list of active jobs leaks workspace UUIDs, so
keep it behind the same gate as /materialize.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from ..auth import require_token
from ..jobs import JobRegistry

router = APIRouter()


@router.get("/jobs", dependencies=[Depends(require_token)])
async def get_jobs(request: Request) -> dict[str, object]:
    registry: JobRegistry = request.app.state.jobs
    return {
        "active": registry.active_count(),
        "max_concurrent": registry.max_concurrent,
        "jobs": [job.model_dump(mode="json") for job in registry.list()],
    }
