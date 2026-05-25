"""Kernel JWT verification (Foundation-models PR2.1).

The Vercel `/api/sdk/v1/*` routes validate kernel JWTs via
``authenticateSdkRequest`` (lib/sdk/auth.ts). For the streaming
endpoint we can't route through Vercel — the function timeout would
kill any reasonable completion — so ml-runner verifies the same JWT
itself with the same shared HS256 secret.

JWT shape (matches the Hub-minted kernel token):
    {
      "sub": "<clerk user id>",
      "ws":  "<workspace uuid>",
      "iat": <unix ts>,
      "exp": <unix ts>,
    }

The route handler treats the verified claims as authoritative — once
the JWT verifies, we trust ``sub`` + ``ws`` for rate-limiting,
billing, and usage attribution. Same trust boundary as Vercel.

Failure modes:
    - Missing/malformed header   → 401 missing_or_malformed_authorization
    - Invalid signature          → 401 invalid_token
    - Expired                    → 401 token_expired
    - Missing required claim     → 401 invalid_claims
    - CLERK_JWT_SECRET unset     → 503 jwt_verification_unavailable
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

import jwt
from fastapi import Header, HTTPException, status

from .config import get_settings

logger = logging.getLogger(__name__)


_BEARER_PREFIX = "Bearer "


@dataclass(frozen=True)
class KernelClaims:
    """The trusted subset of the JWT after verification."""
    user_id: str    # `sub` — Clerk user id
    workspace_id: str  # `ws` — workspace uuid


async def require_kernel_jwt(
    authorization: str | None = Header(default=None),
) -> KernelClaims:
    """FastAPI dependency: verify the kernel JWT and return claims.

    Distinct from ``require_token`` (auth.py) which checks a shared
    service-to-service secret. The two coexist because the streaming
    endpoint is the only one that takes user-scoped JWTs today — the
    rest of ml-runner still trusts the Node bridge's service token.
    """
    settings = get_settings()
    secret = settings.clerk_jwt_secret
    if not secret:
        # Defensive — surface a clear server-config error rather than
        # silently accepting unverified tokens.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="jwt_verification_unavailable",
        )

    if not authorization or not authorization.startswith(_BEARER_PREFIX):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="missing_or_malformed_authorization",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = authorization[len(_BEARER_PREFIX):]

    try:
        # HS256 with the shared Clerk JWT template secret. Mirrors how
        # Supabase Postgres verifies the same token via JWT_SECRET.
        # We don't pin issuer/audience here because the Hub-minted
        # tokens don't carry them today; tighten when they do.
        decoded = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            options={"require": ["sub", "exp"]},
        )
    except jwt.ExpiredSignatureError as err:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="token_expired",
        ) from err
    except jwt.InvalidTokenError as err:
        # Catches signature mismatch, malformed segments, etc.
        logger.info("kernel JWT rejected: %s", err)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="invalid_token",
        ) from err

    user_id = decoded.get("sub")
    workspace_id = decoded.get("ws")
    if not user_id or not workspace_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="invalid_claims",
        )

    return KernelClaims(user_id=str(user_id), workspace_id=str(workspace_id))
