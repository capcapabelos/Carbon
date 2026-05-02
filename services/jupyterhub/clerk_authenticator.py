"""Custom JupyterHub Authenticator that bridges to Clerk + Supabase.

PR-J3.1 — token-based auth so the parent app (storelyAI) can embed the
Hub via iframe with single-sign-on.

Auth flow (described in detail in the architecture doc — short version):
  1. The parent app holds a Clerk session for the user
  2. When the JupyterTab mounts, it calls `session.getToken()` and writes
     the JWT to a cookie scoped to the Jupyter URL (or appends `?token=`
     to the iframe src on first load)
  3. The user's browser hits Hub → cookie/query param flows in
  4. ``ClerkAuthenticator.authenticate`` extracts the JWT, validates it
     against Clerk's JWKS (offline, cached), then resolves the user's
     workspace + role via Supabase REST
  5. Rejects if role ∉ ALLOWED_ROLES (default: owner/admin/editor — the
     write-tier matches the existing RBAC matrix from PR5)
  6. Returns ``{name, auth_state}``; the auth_state carries workspace_id,
     role and the original token forwarded into each spawned kernel via
     environment variables (so the storely-sdk can call platform APIs
     scoped to the same identity)

Caching:
  - JWKS:    fetched once, refreshed every JWKS_CACHE_TTL_SECONDS (default 1h)
  - Workspace lookup: cached per (user, org) pair for WS_LOOKUP_CACHE_TTL_SECONDS
                      (default 60s) so role flips show up quickly without
                      hammering Supabase on every page nav

Required env vars:
  CLERK_FRONTEND_API           e.g. clerk.nodeworkspace.com
  SUPABASE_URL                 e.g. https://x.supabase.co
  SUPABASE_SERVICE_ROLE_KEY    server-side Supabase key

Optional env vars:
  JWKS_CACHE_TTL_SECONDS       (default 3600)
  WS_LOOKUP_CACHE_TTL_SECONDS  (default 60)
  ALLOWED_ROLES                (default 'owner,admin,editor')
"""

from __future__ import annotations

import logging
import os
import re
import time
from typing import Any, Optional

import httpx
import jwt
from jwt.algorithms import RSAAlgorithm
from jupyterhub.auth import LocalAuthenticator

logger = logging.getLogger(__name__)


# ──────────────────────────────────────────────────────────────────
# Config — env-driven so the same image works dev/staging/prod
# ──────────────────────────────────────────────────────────────────


CLERK_FRONTEND_API = os.environ.get("CLERK_FRONTEND_API", "").rstrip("/")
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")

JWKS_CACHE_TTL = int(os.environ.get("JWKS_CACHE_TTL_SECONDS", "3600"))
WS_LOOKUP_CACHE_TTL = int(os.environ.get("WS_LOOKUP_CACHE_TTL_SECONDS", "60"))

ALLOWED_ROLES = {
    r.strip()
    for r in os.environ.get("ALLOWED_ROLES", "owner,admin,editor").split(",")
    if r.strip()
}


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


_USERNAME_RE = re.compile(r"[^a-z0-9_-]")


def clerk_id_to_username(clerk_id: str) -> str:
    """Sanitize a Clerk user_id ('user_2abcXYZ') into a Unix-safe username
    ('user_2abcxyz'). Lowercase + only [a-z0-9_-]. Linux usernames must
    start with a letter; Clerk IDs always start with 'user', so we're fine."""
    return _USERNAME_RE.sub("", clerk_id.lower())


# ──────────────────────────────────────────────────────────────────
# JWKS cache — fetched once, refreshed lazily
# ──────────────────────────────────────────────────────────────────


_jwks_cache: dict[str, Any] = {"keys": None, "fetched_at": 0.0}


async def get_clerk_jwks() -> dict[str, Any]:
    """Fetch + cache Clerk's JWKS for offline JWT validation.

    Network call only on first request and every JWKS_CACHE_TTL seconds
    afterwards. JWKS rotates rarely; offline validation gives sub-ms
    auth latency on warm cache.
    """
    now = time.time()
    cached = _jwks_cache["keys"]
    if cached is not None and now - _jwks_cache["fetched_at"] < JWKS_CACHE_TTL:
        return cached
    if not CLERK_FRONTEND_API:
        raise RuntimeError("CLERK_FRONTEND_API is not set")
    url = f"https://{CLERK_FRONTEND_API}/.well-known/jwks.json"
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(url)
        resp.raise_for_status()
        keys = resp.json()
    _jwks_cache["keys"] = keys
    _jwks_cache["fetched_at"] = now
    logger.info("clerk JWKS refreshed (%d keys)", len(keys.get("keys", [])))
    return keys


# ──────────────────────────────────────────────────────────────────
# Workspace + role lookup — Supabase REST with short cache
# ──────────────────────────────────────────────────────────────────


_ws_cache: dict[str, tuple[float, dict[str, Any]]] = {}


async def lookup_workspace_role(
    clerk_user_id: str, clerk_org_id: str,
) -> Optional[dict[str, Any]]:
    """Resolve (workspace_id, role) from Clerk identifiers.

    Steps:
      1. workspaces.id where clerk_org_id = $org_id
      2. workspace_members(workspace_id, user_id=$clerk_user_id) → role

    Returns ``{'workspace_id': str, 'role': str}`` on success, ``None``
    when the user isn't a member of the org's workspace (reject auth).
    """
    cache_key = f"{clerk_user_id}:{clerk_org_id}"
    cached = _ws_cache.get(cache_key)
    if cached and time.time() - cached[0] < WS_LOOKUP_CACHE_TTL:
        return cached[1]

    if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
        raise RuntimeError(
            "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required",
        )

    headers = {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
        "Accept": "application/json",
    }

    async with httpx.AsyncClient(timeout=10) as client:
        # Step 1: clerk_org_id → workspace_id
        ws_resp = await client.get(
            f"{SUPABASE_URL}/rest/v1/workspaces",
            headers=headers,
            params={
                "select": "id",
                "clerk_org_id": f"eq.{clerk_org_id}",
                "limit": "1",
            },
        )
        if ws_resp.status_code != 200:
            logger.warning(
                "workspace lookup HTTP %s: %s",
                ws_resp.status_code,
                ws_resp.text[:200],
            )
            return None
        ws_rows = ws_resp.json()
        if not ws_rows:
            logger.info("no workspace for clerk_org_id=%s", clerk_org_id)
            return None
        workspace_id = ws_rows[0]["id"]

        # Step 2: workspace_id + clerk_user_id → role
        member_resp = await client.get(
            f"{SUPABASE_URL}/rest/v1/workspace_members",
            headers=headers,
            params={
                "select": "role",
                "workspace_id": f"eq.{workspace_id}",
                "user_id": f"eq.{clerk_user_id}",
                "limit": "1",
            },
        )
        if member_resp.status_code != 200:
            logger.warning(
                "workspace_members lookup HTTP %s",
                member_resp.status_code,
            )
            return None
        member_rows = member_resp.json()
        if not member_rows:
            logger.info(
                "user %s is not a member of workspace %s",
                clerk_user_id,
                workspace_id,
            )
            return None
        role = member_rows[0]["role"]

    result = {"workspace_id": workspace_id, "role": role}
    _ws_cache[cache_key] = (time.time(), result)
    return result


# ──────────────────────────────────────────────────────────────────
# JWT verification
# ──────────────────────────────────────────────────────────────────


async def verify_clerk_jwt(token: str) -> Optional[dict[str, Any]]:
    """Validate a Clerk-signed JWT against the JWKS. Returns claims dict
    on success, None on any failure (caller reads as 'reject auth').

    We don't enforce ``aud`` because Clerk's session JWTs don't carry a
    fixed audience the way OIDC tokens do — the kid + signature give us
    enough provenance.
    """
    try:
        unverified = jwt.get_unverified_header(token)
        kid = unverified.get("kid")
        if not kid:
            return None
        jwks = await get_clerk_jwks()
        key_data = next(
            (k for k in jwks.get("keys", []) if k.get("kid") == kid),
            None,
        )
        if not key_data:
            logger.warning("kid %s not found in JWKS — token rejected", kid)
            return None
        public_key = RSAAlgorithm.from_jwk(key_data)
        claims = jwt.decode(
            token,
            public_key,
            algorithms=["RS256"],
            options={"verify_aud": False},
        )
        return claims
    except jwt.ExpiredSignatureError:
        logger.info("clerk JWT expired")
        return None
    except jwt.PyJWTError as err:
        logger.warning("clerk JWT verification failed: %s", err)
        return None


# ──────────────────────────────────────────────────────────────────
# Authenticator
# ──────────────────────────────────────────────────────────────────


class ClerkAuthenticator(LocalAuthenticator):
    """Token-based JupyterHub Authenticator.

    Extends :class:`LocalAuthenticator` so ``create_system_users=True``
    can auto-provision Linux users for ``LocalProcessSpawner``. The
    token validation + role gating is custom; the user-provisioning
    path is the standard JupyterHub one.
    """

    auto_login = True
    enable_auth_state = True
    refresh_pre_spawn = True
    create_system_users = True

    async def authenticate(self, handler, data):  # type: ignore[override]
        token = self._extract_token(handler.request)
        if not token:
            logger.info("no token in request — anonymous, deferring to parent app")
            return None

        claims = await verify_clerk_jwt(token)
        if not claims:
            return None

        clerk_user_id = claims.get("sub")
        clerk_org_id = (
            claims.get("org_id")
            or (claims.get("o") or {}).get("id")
            or claims.get("organization_id")
        )

        if not clerk_user_id:
            logger.warning("JWT missing sub")
            return None
        if not clerk_org_id:
            logger.warning(
                "JWT missing org_id (claim keys: %s)",
                list(claims.keys()),
            )
            return None

        ws = await lookup_workspace_role(clerk_user_id, clerk_org_id)
        if not ws:
            return None

        role = ws["role"]
        if role not in ALLOWED_ROLES:
            logger.info(
                "user %s has role %r — denied (allowed: %s)",
                clerk_user_id,
                role,
                sorted(ALLOWED_ROLES),
            )
            return None

        username = clerk_id_to_username(clerk_user_id)
        return {
            "name": username,
            "auth_state": {
                "clerk_user_id": clerk_user_id,
                "clerk_org_id": clerk_org_id,
                "workspace_id": ws["workspace_id"],
                "role": role,
                "token": token,
            },
        }

    @staticmethod
    def _extract_token(request) -> Optional[str]:
        """Read the Clerk JWT from one of three places, in order:
        Authorization Bearer header → ?token= query param → cookie."""
        auth = request.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            return auth[len("Bearer "):].strip()

        token_args = request.arguments.get("token")
        if token_args:
            raw = token_args[0]
            return raw.decode() if isinstance(raw, bytes) else raw

        cookie = request.cookies.get("clerk_jupyter_token")
        if cookie:
            return cookie.value
        return None
