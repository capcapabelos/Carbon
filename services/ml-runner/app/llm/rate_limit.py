"""Redis token-bucket — Python mirror of lib/ml/llm/rate-limit.ts.

Shared Redis keyspace with the Vercel side, so a reservation made
here composes with one made there (a user can't bypass the cap by
flipping between blocking and streaming endpoints). The Lua script
is byte-identical to the TS version — both run on Redis, language
of caller is irrelevant.

Key schema:
    node:ml:llm:user:<userId>:<YYYYMMDD>      → tokens reserved today
    node:ml:llm:workspace:<wsId>:<YYYYMMDD>   → tokens reserved today

TTL: set to seconds-until-UTC-midnight on the first INCRBY. Both keys
expire together so the "today" view is always coherent.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
from dataclasses import dataclass
from typing import Literal

import redis.asyncio as redis_async

logger = logging.getLogger(__name__)


# Lua script — atomic check-and-reserve. Same source as the TS version.
# Returning a Lua table; redis-py marshals to a list.
_RESERVE_SCRIPT = """
local user_used = tonumber(redis.call('GET', KEYS[1]) or '0')
local ws_used   = tonumber(redis.call('GET', KEYS[2]) or '0')
local estimate  = tonumber(ARGV[1])
local user_cap  = tonumber(ARGV[2])
local ws_cap    = tonumber(ARGV[3])
local ttl       = tonumber(ARGV[4])
if user_used + estimate > user_cap then
  local ttl_left = redis.call('TTL', KEYS[1])
  if ttl_left < 0 then ttl_left = ttl end
  return {0, 'USER', ttl_left}
end
if ws_used + estimate > ws_cap then
  local ttl_left = redis.call('TTL', KEYS[2])
  if ttl_left < 0 then ttl_left = ttl end
  return {0, 'WS', ttl_left}
end
redis.call('INCRBY', KEYS[1], estimate)
redis.call('INCRBY', KEYS[2], estimate)
redis.call('EXPIRE', KEYS[1], ttl)
redis.call('EXPIRE', KEYS[2], ttl)
return {1, estimate}
"""


@dataclass(frozen=True)
class RateLimitInput:
    user_id: str
    workspace_id: str
    max_output_tokens: int
    prompt_char_count: int


@dataclass(frozen=True)
class RateLimitAllowed:
    estimate_tokens: int
    reservation_key: str  # JSON-encoded so commit() can patch later


@dataclass(frozen=True)
class RateLimitDenied:
    reason: Literal["USER_LIMIT", "WORKSPACE_LIMIT"]
    retry_after_sec: int


def _estimate_upfront(max_output_tokens: int, prompt_char_count: int) -> int:
    """Conservative upfront debit: prompt chars / 4 tokens + full output cap.
    Mirrors the TS heuristic so both endpoints reserve the same amount."""
    prompt_est = (prompt_char_count + 3) // 4  # ceil
    return prompt_est + max_output_tokens


def _current_day_key() -> str:
    now = dt.datetime.now(dt.timezone.utc)
    return now.strftime("%Y%m%d")


def _seconds_until_end_of_day() -> int:
    now = dt.datetime.now(dt.timezone.utc)
    tomorrow_utc = dt.datetime(
        now.year, now.month, now.day, tzinfo=dt.timezone.utc,
    ) + dt.timedelta(days=1)
    return max(1, int((tomorrow_utc - now).total_seconds()))


async def reserve(
    redis: redis_async.Redis,
    input: RateLimitInput,
    *,
    per_user_daily: int,
    per_workspace_daily: int,
) -> RateLimitAllowed | RateLimitDenied:
    """Reserve budget for an in-flight completion. Atomic via Lua."""
    today = _current_day_key()
    user_key = f"node:ml:llm:user:{input.user_id}:{today}"
    ws_key   = f"node:ml:llm:workspace:{input.workspace_id}:{today}"
    estimate = _estimate_upfront(input.max_output_tokens, input.prompt_char_count)
    ttl = _seconds_until_end_of_day()

    result = await redis.eval(  # type: ignore[no-any-return]
        _RESERVE_SCRIPT,
        2,
        user_key, ws_key,
        str(estimate),
        str(per_user_daily),
        str(per_workspace_daily),
        str(ttl),
    )

    # redis-py returns bytes for string elements when decode_responses=False.
    # We don't assume — coerce manually.
    if isinstance(result, list) and len(result) >= 1 and int(result[0]) == 1:
        return RateLimitAllowed(
            estimate_tokens=int(result[1]),
            reservation_key=json.dumps({
                "userKey": user_key,
                "workspaceKey": ws_key,
                "estimate": estimate,
            }),
        )
    # Denied — element 1 is 'USER' or 'WS', element 2 is ttl.
    reason_raw = result[1] if isinstance(result, list) else b"USER"
    reason_str = reason_raw.decode() if isinstance(reason_raw, bytes) else str(reason_raw)
    return RateLimitDenied(
        reason="USER_LIMIT" if reason_str == "USER" else "WORKSPACE_LIMIT",
        retry_after_sec=int(result[2]) if isinstance(result, list) else 0,
    )


async def commit(
    redis: redis_async.Redis,
    reservation_key: str,
    actual_tokens: int,
) -> None:
    """Patch the bucket with real usage. Same JSON envelope as the TS
    side — INCRBY accepts negatives so refunds and overruns share code."""
    try:
        parsed = json.loads(reservation_key)
    except (json.JSONDecodeError, ValueError):
        return
    estimate = int(parsed.get("estimate", 0))
    delta = actual_tokens - estimate
    if delta == 0:
        return
    try:
        await redis.incrby(parsed["userKey"], delta)
        await redis.incrby(parsed["workspaceKey"], delta)
    except Exception:  # noqa: BLE001 — Redis blip is non-fatal for the request
        logger.warning("[llm:rate_limit] commit failed; bucket may over-count today")
