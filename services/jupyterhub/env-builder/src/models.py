"""Pydantic models for the env-builder HTTP API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


# Job state, mirrors notebook_environments.build_status semantics
# from the Hub side. The env-builder writes these values directly
# into the DB column.
#
# Phase 3 added 'building' for the brief atomic-finalize step
# between micromamba's heavy lift and the live env swap.
JobStatus = Literal["queued", "solving", "building", "ready", "failed"]


class CreateJobRequest(BaseModel):
    """POST /jobs body. Hub sends manifest + identifiers; the
    env-builder takes ownership of the lifecycle from here.

    Phase 6 added `mode` and `lock_yaml`:
      · mode='solve' (default) — micromamba resolves manifest_yaml
        into a fresh lock. The lock is what gets installed + saved.
      · mode='install_from_lock' — skip the solver entirely, install
        directly from the provided lock_yaml. Used for rollback
        (replay a historical build with byte-identical reproducibility)
        and import (clone an env from another notebook's exported
        manifest+lock pair). manifest_yaml is still persisted as the
        human-readable form rendered in the editor on rollback.
    """

    notebook_id: str = Field(..., min_length=36, max_length=36)
    workspace_id: str = Field(..., min_length=36, max_length=36)
    manifest_yaml: str = Field(..., min_length=1, max_length=64_000)
    mode: Literal["solve", "install_from_lock"] = "solve"
    lock_yaml: str | None = Field(default=None, max_length=512_000)
    # Optional: who triggered the build. NULL when system-triggered.
    triggered_by: str | None = None


class CreateJobResponse(BaseModel):
    job_id: str
    status: JobStatus
    queue_depth: int


class JobStatusResponse(BaseModel):
    job_id: str
    notebook_id: str
    status: JobStatus
    error: str | None = None
    queue_position: int | None = None
    started_at: str | None = None
    finished_at: str | None = None


class HealthResponse(BaseModel):
    status: Literal["ok"]
    workers_busy: int
    queue_depth: int
