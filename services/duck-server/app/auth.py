"""Auth de duck-server — identidad de workspace por JWT firmado.

Decisión 2026-07-09: el tier Node (el PDP/PEP autenticado) firma un JWT de
workspace por request; duck-server lo valida y expone el `workspace_id` (audit
+ scoping defensivo). El editor pre-cualifica los FROM a la coordenada física,
así que la aplicación real de tenencia ocurre en Node; aquí es defensa en
profundidad + identidad del caller.

Enforcement (el primero seteado gana): DUCK_JWT_SECRET (JWT HS256, prod) →
DUCK_SERVER_TOKEN (Bearer estático, dev) → abierto (red privada / local).
"""

from __future__ import annotations

import secrets
from dataclasses import dataclass

import jwt
from fastapi import Header, HTTPException, status

from .config import get_settings

_BEARER_PREFIX = "Bearer "


@dataclass
class Principal:
    workspace_id: str | None = None
    subject: str | None = None
    auth: str = "open"  # 'jwt' | 'token' | 'open'


def _bearer(authorization: str | None) -> str:
    if not authorization or not authorization.startswith(_BEARER_PREFIX):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="missing_or_malformed_authorization",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return authorization[len(_BEARER_PREFIX):]


async def require_principal(authorization: str | None = Header(default=None)) -> Principal:
    s = get_settings()

    # 1) JWT de workspace firmado (prod).
    if s.duck_jwt_secret:
        token = _bearer(authorization)
        try:
            # leeway=60s: tolera clock-skew entre el tier Node (firma iat=now) y
            # este server (Railway) — sin él, un iat "futuro" da 401 not-yet-valid.
            claims = jwt.decode(
                token, s.duck_jwt_secret, algorithms=[s.duck_jwt_algorithm], leeway=60
            )
        except jwt.PyJWTError as err:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"invalid_jwt: {err}",
                headers={"WWW-Authenticate": "Bearer"},
            )
        ws = claims.get("workspace_id") or claims.get("ws")
        if not ws:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="jwt_missing_workspace_id")
        return Principal(workspace_id=str(ws), subject=str(claims.get("sub") or ""), auth="jwt")

    # 2) Bearer estático (dev/interim).
    if s.duck_server_token:
        token = _bearer(authorization)
        if not secrets.compare_digest(token, s.duck_server_token):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="invalid_token",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return Principal(auth="token")

    # 3) Abierto (solo red privada / local dev).
    return Principal(auth="open")
