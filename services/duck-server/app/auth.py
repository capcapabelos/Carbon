"""Bearer-token auth (espeja ml-runner/app/auth.py).

Opcional en F1: si `DUCK_SERVER_TOKEN` no está seteado, la dependencia es un
no-op (servicio privado en la red de Railway). Si está, se exige y se compara
con :func:`secrets.compare_digest` (anti timing-oracle).
"""

import secrets

from fastapi import Header, HTTPException, status

from .config import get_settings

_BEARER_PREFIX = "Bearer "


async def require_token(authorization: str | None = Header(default=None)) -> None:
    expected = get_settings().duck_server_token
    if not expected:
        return  # auth deshabilitada (F1)

    if not authorization or not authorization.startswith(_BEARER_PREFIX):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="missing_or_malformed_authorization",
            headers={"WWW-Authenticate": "Bearer"},
        )
    presented = authorization[len(_BEARER_PREFIX):]
    if not secrets.compare_digest(presented, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="invalid_token",
            headers={"WWW-Authenticate": "Bearer"},
        )
