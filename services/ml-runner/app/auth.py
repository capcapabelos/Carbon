"""Bearer-token auth for protected endpoints.

Use as a FastAPI dependency on every route except `/health`:

    @router.post("/protected", dependencies=[Depends(require_token)])
    async def handler() -> dict: ...

Tokens are compared with :func:`secrets.compare_digest` to defeat
timing oracles. Mismatched / missing / malformed headers return 401
with a stable error code so the Node bridge can branch reliably.
"""

import secrets

from fastapi import Header, HTTPException, status

from .config import get_settings


_BEARER_PREFIX = "Bearer "


async def require_token(authorization: str | None = Header(default=None)) -> None:
    if not authorization or not authorization.startswith(_BEARER_PREFIX):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="missing_or_malformed_authorization",
            headers={"WWW-Authenticate": "Bearer"},
        )

    presented = authorization[len(_BEARER_PREFIX):]
    expected = get_settings().ml_runner_token

    if not secrets.compare_digest(presented, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="invalid_token",
            headers={"WWW-Authenticate": "Bearer"},
        )
