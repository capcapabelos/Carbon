"""Async insert into ``ml_llm_usage`` from the streaming endpoint.

The Vercel blocking endpoint does the same via supabaseAdmin; here we
use the shared psycopg pool already established for the predict path.
Both paths target the same row schema (migration 20260920) so
dashboards see a unified ledger regardless of which endpoint served
the request.

Failure semantics: fire-and-forget. The route handler doesn't await
this — usage tracking failures shouldn't fail the user's completion.
A separate alerting path (Sentry) flags persistent insert failures.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

from ..pg import AsyncPgClient

logger = logging.getLogger(__name__)


@dataclass
class UsageRow:
    workspace_id: str
    user_id: str | None
    model_id: str
    provider: str
    prompt_tokens: int
    completion_tokens: int
    cache_read_tokens: int
    cache_write_tokens: int
    cost_usd: float
    latency_ms: int
    finish_reason: str | None
    error_code: str | None


# Server-side INSERT — no RETURNING because we don't need the id.
# Parameterised positions match the columns 1:1 for clarity.
_INSERT_SQL = """
INSERT INTO public.ml_llm_usage (
  workspace_id, user_id, model_id, provider,
  prompt_tokens, completion_tokens,
  cache_read_tokens, cache_write_tokens,
  cost_usd, latency_ms, finish_reason, error_code
) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
"""


async def insert_usage(pg: AsyncPgClient, row: UsageRow) -> None:
    """Best-effort INSERT. Logs a warning on failure but never raises —
    callers void-await."""
    try:
        async with pg.pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    _INSERT_SQL,
                    (
                        row.workspace_id,
                        row.user_id,
                        row.model_id,
                        row.provider,
                        row.prompt_tokens,
                        row.completion_tokens,
                        row.cache_read_tokens,
                        row.cache_write_tokens,
                        row.cost_usd,
                        row.latency_ms,
                        row.finish_reason,
                        row.error_code,
                    ),
                )
    except Exception:  # noqa: BLE001 — fire-and-forget
        logger.exception(
            "ml_llm_usage insert failed",
            extra={
                "workspace_id": row.workspace_id,
                "model_id": row.model_id,
                "tokens": row.prompt_tokens + row.completion_tokens,
            },
        )
