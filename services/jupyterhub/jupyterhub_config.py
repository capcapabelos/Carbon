"""JupyterHub config for Node — PR-J3.1.

Architecture:
  - LocalProcessSpawner: each user gets a subprocess inside this container.
    Multi-user, but no real container isolation (LocalSpawner trade-off).
    Migrate to KubeSpawner when concurrency or compliance demands it; the
    rest of this config doesn't change at that point.
  - ClerkAuthenticator (clerk_authenticator.py): validates parent-app JWTs,
    looks up workspace_members.role in Supabase, rejects viewer/guest tier.
  - Per-workspace shared notebook directories at /workspace/<workspace_id>/.
    All users in the same workspace see the same files (asynchronous
    collaboration model — co-edit on the SAME notebook is a Phase 2 add).
  - Resource caps per spawned kernel so one user can't starve the rest.
  - Idle culler shuts down kernels after 30 min of inactivity (saves $$$).

Required env vars (deployment):
  CLERK_FRONTEND_API           Clerk Frontend API host
  SUPABASE_URL                 Supabase REST base URL
  SUPABASE_SERVICE_ROLE_KEY    Supabase service-role key
  JUPYTERHUB_CRYPT_KEY         32-byte hex (openssl rand -hex 32) — encrypts auth_state

Optional:
  PORT                         Public port (default 8000; Railway sets this)
  JUPYTERHUB_PUBLIC_URL        Public URL for redirects (e.g. https://jupyter-xxx.up.railway.app)
  NEXT_PUBLIC_APP_URL          Parent app URL(s) — comma-separated; allowed iframe ancestors
  HUB_DB_URL                   Postgres URL for Hub state (defaults to SQLite on volume)
  JUPYTER_MEM_LIMIT            Per-user RAM cap (default '2G')
  JUPYTER_CPU_LIMIT            Per-user CPU cap (default '1.0')
  JUPYTER_IDLE_TIMEOUT_SECONDS Default 1800 (30 min)
"""
from __future__ import annotations

import os
import re
import shutil
import sys
from pathlib import Path

# Make our custom Authenticator importable
sys.path.insert(0, "/srv/jupyterhub")

from clerk_authenticator import ClerkAuthenticator  # noqa: E402
from jupyterhub.spawner import LocalProcessSpawner  # noqa: E402

# JupyterHub injects ``c`` and ``get_config`` at runtime.
c = get_config()  # type: ignore[name-defined]  # noqa: F821


# ──────────────────────────────────────────────────────────────────
# node-sdk publish to shared volume (Phase 4)
# ──────────────────────────────────────────────────────────────────
# The env-builder service runs micromamba with the per-notebook
# manifest, which references `node-sdk @ file:///workspace/.node-sdk-source`
# (see lib/notebooks/environments/defaults.ts REQUIRED_PIP_PACKAGES).
# The SDK source is baked into THIS image at /srv/node-sdk during
# its Docker build — env-builder doesn't have a copy in its image,
# only this volume bridge.
#
# We sync /srv/node-sdk → /workspace/.node-sdk-source on every Hub
# startup so an updated SDK ships with the Hub deploy and is
# immediately available to the next env build. Best-effort: if the
# source dir doesn't exist (dev image, partial build) we log + skip
# rather than crashing the Hub.

_NODE_SDK_SRC = Path("/srv/node-sdk")
_NODE_SDK_VOLUME_DEST = Path("/workspace/.node-sdk-source")
try:
    if _NODE_SDK_SRC.exists() and _NODE_SDK_SRC.is_dir():
        _NODE_SDK_VOLUME_DEST.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
        if _NODE_SDK_VOLUME_DEST.exists():
            shutil.rmtree(_NODE_SDK_VOLUME_DEST)
        shutil.copytree(_NODE_SDK_SRC, _NODE_SDK_VOLUME_DEST)
        print(
            f"[node-sdk] published {_NODE_SDK_SRC} → {_NODE_SDK_VOLUME_DEST}",
            flush=True,
        )
    else:
        print(
            f"[node-sdk] source not found at {_NODE_SDK_SRC}; per-notebook envs "
            "that depend on node-sdk will fail to install until this is fixed.",
            flush=True,
        )
except Exception as _err:  # noqa: BLE001 — never let bootstrap kill the Hub
    print(
        f"[node-sdk] publish to {_NODE_SDK_VOLUME_DEST} failed: {_err}",
        flush=True,
    )


# ──────────────────────────────────────────────────────────────────
# Baseline libraries → Supabase
# ──────────────────────────────────────────────────────────────────
# Enumerates installed Python packages from /srv/venv at Hub boot
# and upserts into the singleton row of `node_baseline_libraries`.
# The LibrariesPanel reads from this row when a notebook has no
# per-notebook lock yet.
#
# Implementation notes:
#   · Uses `importlib.metadata` instead of `subprocess.run(['pip',...])`
#     because `pip` may not be on PATH at module-load time depending
#     on how Tornado/JupyterHub bootstraps its env. importlib is
#     stdlib and pulls package metadata directly from /srv/venv's
#     site-packages — same data, zero PATH dependency, zero subprocess
#     overhead.
#   · Verbose prints at every step so missing data is diagnosable
#     from a single Railway log read.
#   · Outer try/except wraps the whole thing — even an unexpected
#     bug must NEVER block the Hub boot.

def _publish_baseline_libraries() -> None:
    print("[baseline-libs] start", flush=True)

    try:
        import importlib.metadata as _md
    except ImportError as err:
        print(f"[baseline-libs] importlib.metadata import failed: {err}", flush=True)
        return

    try:
        import httpx as _httpx
    except ImportError as err:
        print(f"[baseline-libs] httpx import failed: {err}", flush=True)
        return

    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    supabase_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url:
        print("[baseline-libs] SUPABASE_URL not set", flush=True)
        return
    if not supabase_key:
        print("[baseline-libs] SUPABASE_SERVICE_ROLE_KEY not set", flush=True)
        return
    print(f"[baseline-libs] supabase_url={supabase_url}", flush=True)

    libraries: list[dict[str, str]] = []
    for dist in _md.distributions():
        try:
            metadata = dist.metadata
            name = metadata["Name"] if metadata else None
            version = dist.version
        except Exception:  # noqa: BLE001 — bad packages exist; skip silently
            continue
        if isinstance(name, str) and name and isinstance(version, str) and version:
            libraries.append({"name": name, "version": version})

    print(f"[baseline-libs] enumerated {len(libraries)} packages", flush=True)
    if not libraries:
        print("[baseline-libs] no packages found, aborting", flush=True)
        return

    payload = {
        "id": 1,
        "libraries": libraries,
        "hub_image": (
            os.environ.get("RAILWAY_DEPLOYMENT_ID")
            or os.environ.get("HOSTNAME")
            or None
        ),
    }

    url = f"{supabase_url}/rest/v1/node_baseline_libraries"
    try:
        with _httpx.Client(timeout=15.0) as client:
            resp = client.post(
                url,
                params={"on_conflict": "id"},
                json=payload,
                headers={
                    "apikey": supabase_key,
                    "Authorization": f"Bearer {supabase_key}",
                    "Content-Type": "application/json",
                    "Prefer": "resolution=merge-duplicates,return=minimal",
                },
            )
    except Exception as err:  # noqa: BLE001
        print(f"[baseline-libs] POST exception: {err!r}", flush=True)
        return

    print(f"[baseline-libs] POST status={resp.status_code}", flush=True)
    if resp.status_code >= 400:
        print(f"[baseline-libs] body: {resp.text[:500]}", flush=True)
        return

    print(
        f"[baseline-libs] published {len(libraries)} packages to Supabase OK",
        flush=True,
    )


# Outer guard: this MUST NEVER crash the Hub. Any unexpected
# exception here would otherwise abort the JupyterHub config load
# and prevent the Hub from starting at all.
try:
    _publish_baseline_libraries()
except Exception as _err:  # noqa: BLE001
    print(f"[baseline-libs] unhandled error: {_err!r}", flush=True)


# ──────────────────────────────────────────────────────────────────
# Network / bind
# ──────────────────────────────────────────────────────────────────


_port = int(os.environ.get("PORT", "8000"))
c.JupyterHub.bind_url = f"http://0.0.0.0:{_port}"
c.JupyterHub.hub_ip = "0.0.0.0"

# Force the configurable-http-proxy + healthcheck to connect to the Hub
# via IPv4 loopback. Inside Linux containers, `localhost` resolves to
# `::1` (IPv6) by default, but the Hub binds to 0.0.0.0 which is IPv4
# only — without this, every internal request hits ECONNREFUSED even
# though the Hub is healthy. Common JupyterHub-in-Docker gotcha.
c.JupyterHub.hub_connect_ip = "127.0.0.1"

# Public URL the user's browser hits — Railway sets this once the
# service has a public domain. Used for OAuth-style redirects + the
# JUPYTERHUB_API_URL env var inside spawned kernels.
_public_url = os.environ.get("JUPYTERHUB_PUBLIC_URL")
if _public_url:
    c.JupyterHub.public_url = _public_url


# ──────────────────────────────────────────────────────────────────
# Authenticator
# ──────────────────────────────────────────────────────────────────


c.JupyterHub.authenticator_class = ClerkAuthenticator

# ClerkAuthenticator.authenticate() does the role gating itself. The
# Hub-level allow_all simply means "if the Authenticator approves,
# don't add another whitelist on top".
c.Authenticator.allow_all = True


# ──────────────────────────────────────────────────────────────────
# Spawner — LocalProcessSpawner with caps
# ──────────────────────────────────────────────────────────────────


c.JupyterHub.spawner_class = LocalProcessSpawner

# Named servers — one running jupyter-server per notebook artifact
# (Foundry-style "Code Workspace" model). Each artifact = one named
# server with its own filesystem (/workspace/<ws>/<server-name>/),
# its own kernel pool, its own JupyterLab UI state. The name carried
# in the URL (/user/<u>/<server-name>/lab/) is the notebook's UUID.
#
# Cap per user is env-tunable; default 30 — enough headroom for a
# power user while keeping the host honest. The idle culler
# (configured below) terminates inactive named servers exactly the
# same way it does the default server, so RAM stays bounded.
c.JupyterHub.allow_named_servers = True
c.JupyterHub.named_server_limit_per_user = int(
    os.environ.get("JUPYTERHUB_NAMED_SERVER_LIMIT_PER_USER", "30"),
)

# Per-kernel resource caps. With Hobby plan's 8 GB shared, 2 GB per
# user lets ~3 concurrent heavy users co-exist; tune via env when
# Railway tier changes. Note: the cap applies PER named server, so
# 30 active artifacts × 2G would oversubscribe — in practice the
# idle culler keeps the running set small.
c.Spawner.mem_limit = os.environ.get("JUPYTER_MEM_LIMIT", "2G")
c.Spawner.cpu_limit = float(os.environ.get("JUPYTER_CPU_LIMIT", "1.0"))

# Default landing in JupyterLab (vs the legacy classic notebook).
c.Spawner.default_url = "/lab"

# Env propagated into every spawned kernel. NODE_WORKSPACE_ID /
# NODE_USER_ROLE / NODE_USER_TOKEN are injected separately in
# pre_spawn_hook (per-request, from auth_state) — not via env_keep.
# Phase 6: legacy STORELY_* aliases are emitted alongside the canonical
# NODE_* names for one deploy cycle so user notebooks that still
# reference the old names keep working. Drop the aliases in a
# follow-up.
c.Spawner.env_keep = [
    "PATH",
    "PYTHONPATH",
    "NEXT_PUBLIC_APP_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
]


# Named-server names are the Node notebook UUIDs (validated at
# the Next/API layer). We re-validate here as defense in depth: any
# name that does not match the canonical UUID-v4 shape is rejected
# before it can be path-joined into a filesystem location, blocking
# any '..'/'/'-style injection that might slip through the API.
_NAMED_SERVER_UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)


async def _build_synthetic_lock_from_baseline(
    spawner,
    supabase_url: str,
    supabase_key: str,
) -> str | None:
    """Format the singleton row of `node_baseline_libraries` as a
    YAML lock-style file, used as the fallback content of
    <notebook_dir>/lock.yaml when a notebook has no per-notebook
    Build yet.

    The output is intentionally NOT in micromamba's @EXPLICIT
    format — that would imply the file is reinstallable byte-for-
    byte, which it isn't (we only have name+version pairs from
    `pip list`, no URLs or hashes). A clear human-readable YAML
    with a `baseline_snapshot: true` marker tells the user exactly
    what they're looking at.

    Returns the YAML text, or None if the table is empty / fetch
    failed (caller falls back to the legacy "remove stale lock"
    path).
    """
    import httpx

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{supabase_url}/rest/v1/node_baseline_libraries",
                params={"id": "eq.1", "select": "libraries,updated_at"},
                headers={
                    "apikey": supabase_key,
                    "Authorization": f"Bearer {supabase_key}",
                    "Accept": "application/json",
                },
            )
    except Exception as err:  # noqa: BLE001
        spawner.log.warning("synthetic lock: baseline fetch failed: %s", err)
        return None

    if resp.status_code >= 400:
        spawner.log.warning(
            "synthetic lock: baseline fetch returned %s", resp.status_code,
        )
        return None

    rows = resp.json() if resp.content else []
    if not isinstance(rows, list) or not rows:
        return None

    row = rows[0]
    if not isinstance(row, dict):
        return None
    libraries = row.get("libraries")
    if not isinstance(libraries, list) or not libraries:
        return None

    captured_at = row.get("updated_at")

    # Sort alphabetically + dedup by lowercase name (baseline can have
    # multiple .dist-info paths for the same package — same dedup the
    # frontend hook does).
    seen: set[str] = set()
    pkgs: list[tuple[str, str]] = []
    for lib in libraries:
        if not isinstance(lib, dict):
            continue
        name = lib.get("name")
        version = lib.get("version")
        if not isinstance(name, str) or not isinstance(version, str):
            continue
        key = name.lower()
        if key in seen:
            continue
        seen.add(key)
        pkgs.append((name, version))
    pkgs.sort(key=lambda p: p[0].lower())

    if not pkgs:
        return None

    lines = [
        "# Hub baseline image snapshot — READ ONLY",
        "#",
        "# These are the packages pre-installed in /srv/venv that any kernel",
        "# can `import` right now, before any per-notebook Build runs.",
        "#",
        "# To customize this notebook's environment:",
        "#   1. Edit manifest.yaml (next to this file)",
        "#   2. Click Build in the Libraries panel",
        "#   3. After a successful build, this file is replaced by a",
        "#      reproducible lock.yaml emitted by micromamba.",
        "",
        "baseline_snapshot: true",
        f"captured_at: {captured_at or 'unknown'}",
        f"package_count: {len(pkgs)}",
        "",
        "packages:",
    ]
    for name, version in pkgs:
        lines.append(f"  - {name}=={version}")

    return "\n".join(lines) + "\n"


async def _materialize_env_files(
    spawner,
    workspace_id: str,
    server_name: str,
    notebook_dir: Path,
) -> None:
    """Read manifest_yaml + lock_yaml from Supabase for this notebook
    and seed the corresponding files in the user's notebook_dir.

    Best-effort throughout:
      · No SUPABASE_* env → log + return (kernel still works).
      · HTTP error / timeout → log + return.
      · No row found → log + return (notebook hasn't been seeded yet;
        the API will lazy-seed it on the next environment GET).

    Write semantics:
      · manifest.yaml: written only if the file is absent. Once on
        disk, user edits win until the next Apply path PUTs them
        back to DB. Subsequent respawns do not clobber.
      · lock.yaml: idempotent overwrite. If DB has a lock, we write
        it. If DB has lock_yaml=NULL (no build yet), we remove any
        stale file on disk so the LibrariesPanel's `disabled when
        no lockYaml` check stays in sync with what the user sees.
    """
    import httpx  # local import — only spawn time, keeps boot fast

    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    supabase_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not supabase_key:
        spawner.log.info(
            "manifest sync skipped: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing",
        )
        return

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{supabase_url}/rest/v1/notebook_environments",
                params={
                    "notebook_id": f"eq.{server_name}",
                    "workspace_id": f"eq.{workspace_id}",
                    "select": "manifest_yaml,lock_yaml",
                },
                headers={
                    "apikey": supabase_key,
                    "Authorization": f"Bearer {supabase_key}",
                    "Accept": "application/json",
                },
            )
    except Exception as err:  # noqa: BLE001
        spawner.log.warning("manifest sync: Supabase fetch failed: %s", err)
        return

    if resp.status_code >= 400:
        spawner.log.warning(
            "manifest sync: Supabase returned %s: %s",
            resp.status_code, resp.text[:300],
        )
        return

    rows = resp.json() if resp.content else []
    if not isinstance(rows, list) or not rows:
        spawner.log.info(
            "manifest sync: no notebook_environments row for %s/%s yet",
            workspace_id, server_name,
        )
        return

    row = rows[0]
    manifest_yaml = row.get("manifest_yaml") if isinstance(row, dict) else None
    lock_yaml = row.get("lock_yaml") if isinstance(row, dict) else None

    manifest_path = notebook_dir / "manifest.yaml"
    # Lockfile lives at `environment.lock` (NOT `lock.yaml`): the
    # post-Build content is micromamba's @EXPLICIT format — comments +
    # a directive + URLs — which isn't valid YAML. `.lock` is the
    # convention across the conda/mamba/Poetry/Pipenv ecosystem.
    lock_path = notebook_dir / "environment.lock"

    # ── One-shot cleanup of legacy lock.yaml ──
    # Pre-rename code wrote to <notebook_dir>/lock.yaml. After the
    # rename to environment.lock, any leftover `lock.yaml` is
    # confusing (two files, one stale). Remove it on every spawn —
    # idempotent, cheap, self-deactivating once all notebooks have
    # been respawned at least once post-deploy.
    legacy_lock_path = notebook_dir / "lock.yaml"
    if legacy_lock_path.exists():
        try:
            legacy_lock_path.unlink()
            spawner.log.info(
                "manifest sync: removed legacy %s", legacy_lock_path,
            )
        except OSError as err:
            spawner.log.warning(
                "manifest sync: failed to remove legacy %s: %s",
                legacy_lock_path, err,
            )

    # ── manifest.yaml — write only if missing ──
    if isinstance(manifest_yaml, str) and manifest_yaml and not manifest_path.exists():
        try:
            tmp = manifest_path.with_suffix(manifest_path.suffix + ".tmp")
            tmp.write_text(manifest_yaml, encoding="utf-8")
            os.chmod(tmp, 0o644)
            os.replace(tmp, manifest_path)
            try:
                shutil.chown(manifest_path, user=spawner.user.name)
            except (LookupError, PermissionError):
                pass
            spawner.log.info("manifest sync: seeded %s", manifest_path)
        except OSError as err:
            spawner.log.warning(
                "manifest sync: failed to write %s: %s", manifest_path, err,
            )

    # ── lock.yaml ──
    # Two write paths share the same destination on disk:
    #   · Real lock from DB (post-Build) → write as-is. micromamba
    #     @EXPLICIT format with URLs and hashes; reproducible.
    #   · No real lock yet → synthesize from `node_baseline_libraries`
    #     so the Lockfile button has SOMETHING to open. The synthetic
    #     content is clearly marked `baseline_snapshot: true` so the
    #     user knows it's a snapshot of the Hub image's /srv/venv
    #     (read-only, NOT reinstallable byte-for-byte).
    # Either way the file always exists post-spawn — the panel can
    # leave the button enabled instead of gating on `lockYaml`.
    lock_content: str | None = None
    lock_kind: str = "absent"
    if isinstance(lock_yaml, str) and lock_yaml:
        lock_content = lock_yaml
        lock_kind = "real"
    else:
        synthetic = await _build_synthetic_lock_from_baseline(
            spawner, supabase_url, supabase_key,
        )
        if synthetic:
            lock_content = synthetic
            lock_kind = "synthetic"

    if lock_content:
        try:
            tmp = lock_path.with_suffix(lock_path.suffix + ".tmp")
            tmp.write_text(lock_content, encoding="utf-8")
            os.chmod(tmp, 0o644)
            os.replace(tmp, lock_path)
            try:
                shutil.chown(lock_path, user=spawner.user.name)
            except (LookupError, PermissionError):
                pass
            spawner.log.info(
                "manifest sync: refreshed %s (kind=%s)", lock_path, lock_kind,
            )
        except OSError as err:
            spawner.log.warning(
                "manifest sync: failed to write %s: %s", lock_path, err,
            )
    else:
        # Neither a real lock nor a baseline snapshot is available
        # (Hub baseline table empty + no Build yet). Remove any stale
        # file from a previous spawn so the user doesn't see misleading
        # data.
        if lock_path.exists():
            try:
                lock_path.unlink()
                spawner.log.info("manifest sync: removed stale %s", lock_path)
            except OSError as err:
                spawner.log.warning(
                    "manifest sync: failed to remove stale %s: %s", lock_path, err,
                )


async def pre_spawn_hook(spawner) -> None:
    """Mount the per-artifact notebook directory + propagate identity.

    Runs every time a user spawns a kernel — both for the default
    server and for named servers (one per notebook artifact). We
    resolve workspace_id and role from the auth_state the
    Authenticator stashed during login, and the artifact id from
    `spawner.name` (empty string for the default server).
    """
    auth_state = await spawner.user.get_auth_state()
    if not auth_state:
        raise RuntimeError(
            "auth_state missing — ClerkAuthenticator misconfigured?"
        )

    workspace_id = auth_state.get("workspace_id")
    role = auth_state.get("role")
    token = auth_state.get("token")
    if not workspace_id:
        raise RuntimeError("auth_state.workspace_id is missing")

    # `spawner.name` is '' for the default server and the named-server
    # name otherwise. In our model the named-server name IS the
    # notebook UUID — reject anything else so a malformed name can
    # never escape into a filesystem path.
    server_name = spawner.name or ""
    if server_name and not _NAMED_SERVER_UUID_RE.match(server_name):
        raise RuntimeError(
            f"named server name {server_name!r} is not a valid notebook "
            "UUID — refusing to spawn (path-injection guard)."
        )

    # Per-artifact dir for named servers, per-workspace dir for the
    # default server. The default-server branch keeps backwards
    # compatibility with anything that hits /user/<u>/lab/ directly
    # (and only writes when the workspace itself is fresh).
    if server_name:
        notebook_dir = Path("/workspace") / workspace_id / server_name
    else:
        notebook_dir = Path("/workspace") / workspace_id

    notebook_dir.mkdir(parents=True, exist_ok=True, mode=0o755)
    try:
        shutil.chown(notebook_dir, user=spawner.user.name)
    except (LookupError, PermissionError) as err:
        # Non-fatal — the user might not exist on the system yet, or
        # we're running without privileges to chown. Log and continue;
        # LocalAuthenticator's create_system_users will sort it on
        # subsequent spawns.
        spawner.log.warning(
            "could not chown %s to %s: %s",
            notebook_dir, spawner.user.name, err,
        )

    spawner.notebook_dir = str(notebook_dir)

    # Identity flowing into the kernel — read by node-sdk to scope
    # all platform calls. The token has the same scope as the parent
    # app session so RLS policies apply naturally. NODE_NOTEBOOK_ID
    # is set only for named servers — kernel-side code can use it to
    # tie outputs back to the originating artifact.
    #
    # Phase 6 dual-emit: every var is emitted as both NODE_* (canonical)
    # and STORELY_* (legacy alias) so user notebooks that still
    # reference the old names keep working through one deploy cycle.
    # Drop the STORELY_* lines in a follow-up after telemetry confirms
    # no in-flight code references them.
    for canonical, legacy, value in (
        ("NODE_WORKSPACE_ID", "STORELY_WORKSPACE_ID", workspace_id),
        ("NODE_USER_ROLE",    "STORELY_USER_ROLE",    role or ""),
        ("NODE_USER_TOKEN",   "STORELY_USER_TOKEN",   token or ""),
    ):
        spawner.environment[canonical] = value
        spawner.environment[legacy] = value
    if server_name:
        spawner.environment["NODE_NOTEBOOK_ID"] = server_name
        spawner.environment["STORELY_NOTEBOOK_ID"] = server_name

    # ── Materialize manifest.yaml + lock.yaml in the notebook_dir ──
    # Phase 5 rebuild: the LibrariesPanel's Manifest / Lockfile
    # buttons send a `file.open` postMessage to JupyterLab with the
    # relative path. For Lab to actually open something, the file
    # has to exist on disk first. We seed it here from the canonical
    # source (the notebook_environments row in Supabase) so the user
    # never lands on a 404.
    #
    # Why pre_spawn_hook (and not on-demand at click time):
    #   · Single source of truth, no race conditions, no Tornado
    #     handler bouncing the file in mid-air.
    #   · Best-effort: a Supabase blip logs a warning but doesn't
    #     block the spawn — the user just gets the buttons disabled
    #     until the next respawn.
    #
    # Manifest write rule: only if the file doesn't exist. Once on
    # disk, the user owns the working copy — subsequent respawns do
    # NOT clobber unsaved edits. The DB only re-seeds the file on
    # the very first spawn (when the user has nothing to lose).
    #
    # Lock write rule: always overwrite. Lock is the authoritative
    # generated artifact; if the user edits it locally we want the
    # next respawn to restore the truth from DB. NULL lock_yaml
    # (notebook never built) → file is removed from disk if present.
    if server_name:
        await _materialize_env_files(spawner, workspace_id, server_name, notebook_dir)

    # Phase 4: per-notebook env spawner override.
    # Gated by NODE_PER_NOTEBOOK_ENV + workspace allowlist. When
    # enabled AND the per-notebook .env/ exists with a singleuser
    # binary, points spawner.cmd at that env's jupyterhub-singleuser.
    # Falls back silently to the baseline image when any precondition
    # is missing (build hasn't run, manifest missing jupyterhub, etc).
    if server_name:
        _maybe_use_per_notebook_env(
            spawner, workspace_id, server_name, notebook_dir,
        )

    # Mint a per-named-server JWT for the node-sdk. The SDK reads
    # NODE_API_BASE + NODE_API_TOKEN at runtime and signs every call
    # to /api/sdk/v1/* with it. Token TTL is 24h, refreshed by
    # pause + resume of the named server. See docs/sdk-v1-contract.md.
    #
    # Best-effort: a mint failure is logged but does not block the
    # spawn — the kernel still comes up; only `from node.transforms`
    # calls are affected. This avoids a Vercel hiccup blocking the
    # whole notebook UX.
    if server_name:
        clerk_user_id = auth_state.get("clerk_user_id") or spawner.user.name
        await _mint_node_sdk_token(spawner, workspace_id, server_name, clerk_user_id)


# ──────────────────────────────────────────────────────────────────
# Phase 4: per-notebook env feature flag + spawner override
# ──────────────────────────────────────────────────────────────────
# The flag + allowlist live in env vars (read on every spawn so a
# flip propagates without a Hub restart). Defense-in-depth: even if
# the flag is on, the override only activates when the per-notebook
# .env/ actually exists on disk + contains the singleuser binary.
# The fallback path (baseline image) keeps the kernel usable while
# the user resolves whatever is missing.


def _per_notebook_env_enabled_for(workspace_id: str) -> bool:
    """True iff `NODE_PER_NOTEBOOK_ENV` is on AND `workspace_id`
    is in the rollout allowlist `NODE_PER_NOTEBOOK_ENV_WORKSPACES`
    (CSV of UUIDs, or `*` for everyone). Defensive default: flag on
    without an explicit allowlist matches NOBODY — the operator
    must opt workspaces in deliberately.
    """
    flag = os.environ.get("NODE_PER_NOTEBOOK_ENV", "").strip().lower()
    if flag not in ("1", "true", "yes", "on"):
        return False
    allowlist_raw = os.environ.get(
        "NODE_PER_NOTEBOOK_ENV_WORKSPACES", "",
    ).strip()
    if not allowlist_raw:
        return False
    if allowlist_raw == "*":
        return True
    allowed = {ws.strip() for ws in allowlist_raw.split(",") if ws.strip()}
    return workspace_id in allowed


def _maybe_use_per_notebook_env(
    spawner,
    workspace_id: str,
    notebook_id: str,
    notebook_dir: Path,
) -> None:
    """If per-notebook envs are enabled for this workspace AND the
    notebook's `.env/bin/jupyterhub-singleuser` exists, override
    `spawner.cmd` to launch from that binary. Otherwise no-op
    (the kernel falls back to the baseline image's Python).

    Failure modes that fall back to baseline (no exception raised):
      · NODE_PER_NOTEBOOK_ENV flag off
      · workspace_id not in allowlist
      · .env/ missing (build hasn't run, or build failed)
      · .env/bin/jupyterhub-singleuser missing (manifest didn't
        include the jupyterhub conda package — graceful for envs
        built before Phase 4 added it to the auto-inject list)

    The override also prepends the env's bin dir to PATH so any
    subprocess call from inside the kernel resolves to the per-
    notebook binaries first.
    """
    if not _per_notebook_env_enabled_for(workspace_id):
        return

    env_dir = notebook_dir / ".env"
    singleuser = env_dir / "bin" / "jupyterhub-singleuser"
    if not singleuser.exists():
        spawner.log.info(
            "per-notebook-env: %s/%s — no .env/bin/jupyterhub-singleuser, "
            "spawning with baseline image instead",
            workspace_id, notebook_id,
        )
        return

    spawner.cmd = [str(singleuser)]
    bin_dir = env_dir / "bin"
    existing_path = spawner.environment.get(
        "PATH", os.environ.get("PATH", ""),
    )
    spawner.environment["PATH"] = f"{bin_dir}{os.pathsep}{existing_path}"
    spawner.log.info(
        "per-notebook-env: %s/%s spawning with %s",
        workspace_id, notebook_id, singleuser,
    )


async def _mint_node_sdk_token(
    spawner,
    workspace_id: str,
    notebook_id: str,
    clerk_user_id: str,
) -> None:
    """Best-effort POST to Vercel's mint-kernel-token endpoint.

    Phase 7 (branch-aware plumbing):
      Before minting, we query Supabase for the notebook's
      ``current_branch_id`` — the branch the user last checked out
      in the UI.  This value is:
        · included in the mint payload as ``branchId`` so the JWT
          carries a ``br`` claim;
        · injected into ``spawner.environment`` as NODE_BRANCH_ID
          (+ STORELY_BRANCH_ID legacy alias) so the Python SDK can
          read it without parsing the JWT.

      Why NOT auth_state?  auth_state is populated at *login* time.
      If the user logs in, then checks out a new branch in the UI,
      then restarts the kernel, auth_state still has the old branch.
      A fresh Supabase query guarantees we read the current value.

      Best-effort throughout: a Supabase blip skips the branch
      enrichment but does NOT block the mint — the kernel falls back
      to branchless (default-branch) mode.
    """
    api_base = os.environ.get("NODE_API_BASE", "").strip().rstrip("/")
    platform_token = os.environ.get("JUPYTERHUB_PLATFORM_TOKEN", "").strip()
    if not api_base or not platform_token:
        spawner.log.info(
            "node-sdk: mint skipped — NODE_API_BASE or "
            "JUPYTERHUB_PLATFORM_TOKEN not set on Hub deployment.",
        )
        return

    try:
        import httpx  # already in requirements.txt
    except ImportError as err:
        spawner.log.warning("node-sdk: httpx unavailable for mint call: %s", err)
        return

    # ── Phase 7: resolve current_branch_id from Supabase ─────────
    # Uses the same O(1) HTTP pattern as _materialize_env_files
    # (Supabase REST → notebooks row → single column). Best-effort:
    # failure logs a warning and proceeds with branch_id = None
    # (the minted token will be branchless / legacy).
    branch_id: str | None = None
    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    supabase_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if supabase_url and supabase_key:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                branch_resp = await client.get(
                    f"{supabase_url}/rest/v1/notebooks",
                    params={
                        "id": f"eq.{notebook_id}",
                        "workspace_id": f"eq.{workspace_id}",
                        "select": "current_branch_id",
                    },
                    headers={
                        "apikey": supabase_key,
                        "Authorization": f"Bearer {supabase_key}",
                        "Accept": "application/json",
                    },
                )
            if branch_resp.status_code < 400:
                rows = branch_resp.json() if branch_resp.content else []
                if isinstance(rows, list) and rows:
                    raw = rows[0].get("current_branch_id") if isinstance(rows[0], dict) else None
                    if isinstance(raw, str) and raw:
                        branch_id = raw
                        spawner.log.info(
                            "node-sdk: resolved branch_id=%s for %s/%s",
                            branch_id, workspace_id, notebook_id,
                        )
                    else:
                        spawner.log.info(
                            "node-sdk: notebook %s/%s has no current_branch_id "
                            "(new notebook or branch never checked out)",
                            workspace_id, notebook_id,
                        )
            else:
                spawner.log.warning(
                    "node-sdk: branch lookup returned %s for %s/%s",
                    branch_resp.status_code, workspace_id, notebook_id,
                )
        except Exception as err:  # noqa: BLE001
            spawner.log.warning(
                "node-sdk: branch lookup failed for %s/%s — %s",
                workspace_id, notebook_id, err,
            )
    else:
        spawner.log.info(
            "node-sdk: branch lookup skipped — SUPABASE_URL or "
            "SUPABASE_SERVICE_ROLE_KEY not set",
        )

    # ── Mint the kernel JWT ──────────────────────────────────────
    url = f"{api_base}/api/sdk/internal/mint-kernel-token"
    payload: dict = {
        "workspaceId": workspace_id,
        "notebookId": notebook_id,
        "userId": clerk_user_id,
        "ttlSec": 86_400,
    }
    if branch_id:
        payload["branchId"] = branch_id
    headers = {
        "Authorization": f"token {platform_token}",
        "Content-Type": "application/json",
    }

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(url, json=payload, headers=headers)
    except Exception as err:
        spawner.log.warning(
            "node-sdk: mint POST failed for %s/%s — %s",
            spawner.user.name, notebook_id, err,
        )
        return

    if resp.status_code != 200:
        spawner.log.warning(
            "node-sdk: mint returned %s for %s/%s — body: %s",
            resp.status_code, spawner.user.name, notebook_id,
            resp.text[:300],
        )
        return

    try:
        data = resp.json()
    except ValueError:
        spawner.log.warning("node-sdk: mint response is not valid JSON")
        return

    token = data.get("token")
    expires_at = data.get("expiresAt")
    if not token:
        spawner.log.warning("node-sdk: mint response missing 'token' field")
        return

    spawner.environment["NODE_API_BASE"] = api_base
    spawner.environment["NODE_API_TOKEN"] = token
    if expires_at:
        spawner.environment["NODE_TOKEN_EXPIRES_AT"] = expires_at

    # Phase 7: inject branch context into spawned kernel env.
    # Dual-emit (NODE_* + STORELY_*) for one deploy cycle so any
    # user code or SDK version that reads the old name keeps working.
    if branch_id:
        spawner.environment["NODE_BRANCH_ID"] = branch_id
        spawner.environment["STORELY_BRANCH_ID"] = branch_id

    spawner.log.info(
        "node-sdk: minted kernel token for %s/%s (expires %s, branch=%s)",
        spawner.user.name, notebook_id, expires_at or "(unknown)",
        branch_id or "(default)",
    )


c.Spawner.pre_spawn_hook = pre_spawn_hook


# ──────────────────────────────────────────────────────────────────
# Idle culler — kill kernels after N seconds of inactivity
# ──────────────────────────────────────────────────────────────────


_idle_timeout = int(os.environ.get("JUPYTER_IDLE_TIMEOUT_SECONDS", "1800"))

c.JupyterHub.services = [
    {
        "name": "idle-culler",
        "command": [
            sys.executable,
            "-m", "jupyterhub_idle_culler",
            f"--timeout={_idle_timeout}",
            "--cull-every=300",
        ],
    },
]

c.JupyterHub.load_roles = [
    {
        "name": "idle-culler-role",
        "services": ["idle-culler"],
        "scopes": [
            "list:users",
            "read:users:activity",
            "read:servers",
            "delete:servers",
        ],
    },
]


# ──────────────────────────────────────────────────────────────────
# Platform service — Next backend integration
# ──────────────────────────────────────────────────────────────────
#
# When the JupyterTab creates a new notebook, the Next backend needs
# to materialize the .ipynb file inside the user's workspace dir so
# the iframe doesn't land on "Could not find path". The cleanest path
# is a JupyterHub service token with scoped permissions:
#
#   admin:users     → POST /hub/api/users/<name>/server (cold-spawn)
#   read:users      → GET  /hub/api/users/<name>        (server status)
#   access:servers  → call /user/<name>/api/contents/*  (PUT/DELETE files)
#   read:servers    → GET  /hub/api/users/<name>/server (poll spawn)
#
# JUPYTERHUB_PLATFORM_TOKEN is generated on the Next side
# (`openssl rand -hex 32`) and synced into both Railway services'
# env so the Hub recognises tokens minted by Next.
#
# If the env var is missing the service is simply not registered —
# the Hub keeps running and the Next /api/notebooks materialization
# step will fail loudly the first time it's invoked, instead of
# failing silently with a confusing 401.
_platform_token = os.environ.get("JUPYTERHUB_PLATFORM_TOKEN")
_node_fs_port = int(
    os.environ.get("NODE_FS_PORT")
    or os.environ.get("STORELY_FS_PORT")  # legacy alias; drop after one deploy cycle
    or "9080"
)
if _platform_token:
    # Phase 3.5: node-platform is now a *managed* service, not a
    # bare api_token. The Hub spawns the node_fs_service.py
    # subprocess (same container, same /workspace volume mount) and
    # proxies /services/node-platform/* to it. That's how the Next
    # backend reaches a privileged FS handler that can rm -rf an
    # artifact's per-named-server directory after stop+remove. The
    # service still uses the same api_token for outbound /hub/api
    # calls (none today, but the door is open).
    c.JupyterHub.services.append({
        "name": "node-platform",
        "api_token": _platform_token,
        "command": [
            sys.executable,
            "/srv/jupyterhub/node_fs_service.py",
        ],
        "url": f"http://127.0.0.1:{_node_fs_port}",
        "environment": {
            # Phase 6 dual-emit: pass both names so a node_fs_service
            # binary that's lagging behind the Hub still finds the port.
            "NODE_FS_PORT": str(_node_fs_port),
            "STORELY_FS_PORT": str(_node_fs_port),
            "JUPYTERHUB_PLATFORM_TOKEN": _platform_token,
        },
    })
    # Scope rationale (JupyterHub 5 RBAC):
    #   admin:users                            → ensure Hub user record exists.
    #   read:users                             → poll user / server state.
    #   servers                                → POST /servers/<name> (spawn).
    #   read:servers                           → poll spawn status.
    #   access:servers                         → proxy /user/<u>/<name>/* (Lab).
    #   access:services!service=node-platform → let the platform call
    #         /services/node-platform/* (i.e. our own FS service)
    #         using the same api_token. Without this scope the Hub
    #         403s the proxy on Phase-3.5 hard-deletes.
    c.JupyterHub.load_roles.append({
        "name": "node-platform-role",
        "services": ["node-platform"],
        "scopes": [
            "admin:users",
            "read:users",
            "servers",
            "read:servers",
            "access:servers",
            "access:services!service=node-platform",
        ],
    })


# ──────────────────────────────────────────────────────────────────
# env-builder sidecar (Phase 7)
# ──────────────────────────────────────────────────────────────────
#
# Same container, separate process. JupyterHub launches uvicorn as
# a managed subprocess (restarts on crash, stops on Hub shutdown,
# inherits this process's env vars by default). The env-builder's
# FastAPI app listens on ENV_BUILDER_INTERNAL_PORT (default 8081).
#
# Reachability:
#   · From the Next.js Hub (Node service) — Railway private
#     networking: http://node.railway.internal:8081/jobs.
#   · NOT exposed publicly. The HMAC signature on /jobs is the only
#     auth — keep the port off the internet.
#
# We DO NOT register a `url` in the service entry: that would make
# JupyterHub proxy /services/env-builder/* through itself with
# Hub-token auth, which the Node service doesn't have. Direct
# Railway-internal HTTP is simpler and matches the dispatcher's
# HMAC-only contract.
#
# Required env vars (must be set on the Node Railway service):
#   · ENV_BUILDER_SHARED_SECRET   — same value as on Node side
#   · SUPABASE_URL                — already required by Hub itself
#   · SUPABASE_SERVICE_ROLE_KEY   — already required by Hub itself
# Optional knobs (Phase 2/7.2/7.3) all read from os.environ by
# env-builder's config.py — we don't need to enumerate them here;
# the subprocess inherits the parent process env.
#
# If ENV_BUILDER_SHARED_SECRET is missing the env-builder won't
# boot (its config.py raises on missing required vars). Rather than
# crash the whole Hub, we skip registration and log — same defensive
# pattern as node-platform's _platform_token check.

_env_builder_secret = os.environ.get("ENV_BUILDER_SHARED_SECRET")
# Default 8082 — JupyterHub's Hub API is on 8081 by default
# (c.JupyterHub.hub_port), so anything else binding 8081 hits
# `[Errno 98] address already in use` immediately. 8082 is the next
# free port in the standard JupyterHub layout (8000=public,
# 8001=configproxy API, 8080=alt-public, 8081=hub API).
_env_builder_internal_port = int(
    os.environ.get("ENV_BUILDER_INTERNAL_PORT", "8082"),
)
if _env_builder_secret:
    # JupyterHub's managed-services subprocess env is built from
    # JupyterHub's own defaults (JUPYTERHUB_API_TOKEN etc) + whatever
    # this dict contains — it does NOT auto-inherit os.environ.
    # Without an explicit allowlist pass-through, the env-builder
    # subprocess boots WITHOUT SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
    # / ENV_BUILDER_* knobs and crashes at config load time
    # (RuntimeError: required env var 'SUPABASE_URL' is missing).
    _env_builder_env: dict[str, str] = {
        # Pin volume root in case a local docker run injects something
        # weird as the default.
        "ENV_BUILDER_WORKSPACE_VOLUME_ROOT":
            os.environ.get("ENV_BUILDER_WORKSPACE_VOLUME_ROOT", "/workspace"),
    }
    for _k, _v in os.environ.items():
        if (
            _k.startswith("ENV_BUILDER_")
            or _k.startswith("SUPABASE_")
            or _k in ("PATH", "HOME", "LANG", "LC_ALL", "LC_CTYPE", "TZ")
        ):
            _env_builder_env[_k] = _v

    c.JupyterHub.services.append({
        "name": "env-builder",
        "command": [
            sys.executable,
            "-m", "uvicorn",
            "src.main:app",
            "--host", "0.0.0.0",
            "--port", str(_env_builder_internal_port),
            "--app-dir", "/srv/env-builder",
        ],
        "environment": _env_builder_env,
    })
else:
    print(
        "[jupyterhub_config] env-builder NOT registered: "
        "ENV_BUILDER_SHARED_SECRET is missing. Notebook environment "
        "builds will sit at status='queued' until configured.",
        file=sys.stderr,
    )


# ──────────────────────────────────────────────────────────────────
# Auth state encryption — required when enable_auth_state=True
# ──────────────────────────────────────────────────────────────────


_crypt_key_hex = os.environ.get("JUPYTERHUB_CRYPT_KEY")
if not _crypt_key_hex:
    raise RuntimeError(
        "JUPYTERHUB_CRYPT_KEY is required (32-byte hex). "
        "Generate with: openssl rand -hex 32",
    )
# CryptKeeper.keys expects bytes, not str. `openssl rand -hex 32`
# produces a 64-char hex string representing 32 bytes — decode it.
try:
    _crypt_key_bytes = bytes.fromhex(_crypt_key_hex)
except ValueError as err:
    raise RuntimeError(
        f"JUPYTERHUB_CRYPT_KEY is not valid hex: {err}. "
        "Regenerate with: openssl rand -hex 32",
    ) from err
if len(_crypt_key_bytes) != 32:
    raise RuntimeError(
        f"JUPYTERHUB_CRYPT_KEY must decode to exactly 32 bytes, got {len(_crypt_key_bytes)}. "
        "Regenerate with: openssl rand -hex 32",
    )
c.CryptKeeper.keys = [_crypt_key_bytes]


# ──────────────────────────────────────────────────────────────────
# Hub state DB
# ──────────────────────────────────────────────────────────────────


# SQLite on the persistent volume by default; Postgres via env for HA.
_db_url = os.environ.get("HUB_DB_URL")
if _db_url:
    c.JupyterHub.db_url = _db_url
else:
    c.JupyterHub.db_url = "sqlite:////srv/jupyterhub/state/jupyterhub.sqlite"

# Persist the cookie_secret across redeploys. Default is
# `/srv/jupyterhub/jupyterhub_cookie_secret` which is NOT on the volume,
# so every new container regenerates it → all existing sessions become
# "Invalid or expired cookie token" → users have to re-login on every
# deploy. Pinning it to the volume keeps sessions alive.
c.JupyterHub.cookie_secret_file = "/srv/jupyterhub/state/jupyterhub_cookie_secret"


# ──────────────────────────────────────────────────────────────────
# Iframe — allow embedding from the parent app
# ──────────────────────────────────────────────────────────────────


# CSP frame-ancestors is the modern way (X-Frame-Options is deprecated).
# We allow the parent app(s) to embed the Hub UI; everything else is
# blocked.
#
# The list of allowed origins is read from NEXT_PUBLIC_APP_URL — the
# canonical env var used everywhere in the Node service. It accepts
# a single origin OR a comma-separated list so the same Hub deployment
# works for prod + staging + local dev simultaneously:
#
#     NEXT_PUBLIC_APP_URL=https://www.nodeworkspace.com,http://localhost:3000
#
# Each origin is trimmed + trailing slashes stripped + only kept if it
# carries a protocol. Empty / malformed entries are silently dropped so
# a typo never tightens the policy by accident.
_allowed_origins_raw = os.environ.get("NEXT_PUBLIC_APP_URL", "")
_allowed_ancestors = [
    origin.strip().rstrip("/")
    for origin in _allowed_origins_raw.split(",")
    if origin.strip()
]
_allowed_ancestors = [
    origin
    for origin in _allowed_ancestors
    if origin.startswith("http://") or origin.startswith("https://")
]

# Initialise tornado_settings as a single dict that holds BOTH the
# CSP header (above) and the XSRF cookie kwargs (below). Reassigning
# later would clobber whichever was set first.
_tornado_settings: dict = {}

if _allowed_ancestors:
    _tornado_settings["headers"] = {
        "Content-Security-Policy":
            "frame-ancestors 'self' " + " ".join(_allowed_ancestors),
    }


# ──────────────────────────────────────────────────────────────────
# Cookies — cross-site iframe support
# ──────────────────────────────────────────────────────────────────
#
# When the Hub is embedded as an iframe inside another origin (the
# Node app), modern browsers (Chrome, Safari) treat its cookies
# as third-party. The defaults (`SameSite=Lax`) are NOT sent in
# cross-site iframe requests → the user logs in successfully but the
# very next request (e.g. to /hub/spawn) goes without the session
# cookie → Hub sees an unauthenticated user → redirect loop → 403.
#
# Setting `SameSite=None; Secure` tells the browser the cookie is
# intentionally cross-site and safe to forward in iframe contexts.
# `Secure` is mandatory with `SameSite=None` (browsers reject the
# combination over plain HTTP) — Railway terminates HTTPS in front of
# us so the public-facing iframe URL is always HTTPS.
#
# JupyterHub 5.x exposes NO top-level `cookie_options` traitlet — using
# `c.JupyterHub.cookie_options` makes the Hub log "Config option
# cookie_options not recognized" at startup and silently fall back to
# the defaults (no SameSite). The supported channel is `tornado_settings`:
# `init_tornado_settings` does `settings.update(self.tornado_settings)`
# AFTER seeding defaults (no cookie_options among them), and BaseHandler's
# `_set_cookie` reads `self.settings.get('cookie_options', {})`.

_tornado_settings["cookie_options"] = {
    "samesite": "None",
    "secure": True,
}

# Same treatment for the XSRF protection cookie, otherwise CSRF
# checks fail on the second request inside the iframe.
_tornado_settings["xsrf_cookie_kwargs"] = {
    "samesite": "None",
    "secure": True,
}

# Single assignment at the end — guarantees `headers`, `cookie_options`
# and `xsrf_cookie_kwargs` all end up applied together.
c.JupyterHub.tornado_settings = _tornado_settings


# ──────────────────────────────────────────────────────────────────
# Single-user server (jupyterhub-singleuser / JupyterLab)
# ──────────────────────────────────────────────────────────────────
#
# The CSP + cookie config above ONLY covers /hub/* — once the user lands
# on /user/<name>/lab, that's served by an independent jupyterhub-singleuser
# process with its own tornado settings. Two defaults break the iframe:
#
#   - jupyterhub-singleuser hard-codes `Content-Security-Policy:
#     frame-ancestors 'none'` (assumes top-level access only). Chrome
#     refuses to render the iframe.
#   - The single-user `_xsrf` cookie is set without SameSite, so Chrome
#     defaults it to Lax and drops it on cross-site fetches → all
#     subsequent JupyterLab API/WS calls go without auth.
#
# We override both by writing a `jupyter_server_config.py` to the volume
# and passing `--config=<path>` to the single-user CLI. Done as a file
# (not as `--ServerApp.tornado_settings={...}` argv) because traitlets'
# CLI Dict loader uses `ast.literal_eval` which rejects JSON's bare
# `true`/`false`; getting the escaping right by hand is fragile and any
# slip silently crashes the spawn ("Server didn't respond in 30 seconds").
# The file is regenerated on every Hub start so a config edit is
# picked up without manual intervention.
if _allowed_ancestors:
    _singleuser_csp = "frame-ancestors 'self' " + " ".join(_allowed_ancestors)
    _singleuser_config_path = Path("/srv/jupyterhub/state/jupyter_server_config.py")
    _singleuser_config_path.parent.mkdir(parents=True, exist_ok=True)
    # The single-user config below also activates the node theme
    # bridge: `expose_app_in_browser=True` is required so the inline
    # script can reach `window.jupyterapp`, and the env var carries
    # the same origin allowlist that the bridge JS uses to validate
    # incoming postMessage events. The extension itself is auto-loaded
    # via the `jupyter_server_config.d/*.json` shipped in its wheel.
    _singleuser_config_path.write_text(
        "# Auto-generated by jupyterhub_config.py — do not edit by hand.\n"
        "import os\n"
        "c = get_config()  # noqa: F821\n"
        "c.ServerApp.tornado_settings = {\n"
        f"    'headers': {{'Content-Security-Policy': {_singleuser_csp!r}}},\n"
        "    'cookie_options': {'samesite': 'None', 'secure': True},\n"
        "    'xsrf_cookie_kwargs': {'samesite': 'None', 'secure': True},\n"
        "}\n"
        "c.LabApp.expose_app_in_browser = True\n"
        # Phase 5 — expose dot-prefixed dirs (.env-meta/) via the\n"
        # contents API. Default Jupyter behavior treats them as hidden\n"
        # and returns 404 when JupyterLab tries to docmanager:open\n"
        # `.env-meta/manifest.yaml`. allow_hidden is the global toggle;\n"
        # FileContentsManager.allow_hidden propagates it for the actual\n"
        # contents handler. Both needed across Jupyter Server versions.\n"
        "c.ServerApp.allow_hidden = True\n"
        "c.ContentsManager.allow_hidden = True\n"
        "c.FileContentsManager.allow_hidden = True\n"
        # Phase 6 dual-emit: bridge extensions read NODE_* primarily but
        # accept STORELY_* as fallback. Drop the legacy lines after the
        # Hub image rebuild propagates and no in-flight binary depends
        # on the old name.
        f"os.environ['NODE_THEME_BRIDGE_ORIGINS'] = {','.join(_allowed_ancestors)!r}\n"
        f"os.environ['STORELY_THEME_BRIDGE_ORIGINS'] = {','.join(_allowed_ancestors)!r}\n"
        f"os.environ['NODE_SNIPPET_BRIDGE_ORIGINS'] = {','.join(_allowed_ancestors)!r}\n"
        f"os.environ['STORELY_SNIPPET_BRIDGE_ORIGINS'] = {','.join(_allowed_ancestors)!r}\n"
        # ── Phase 4.x: Node snapshot post-save hook ──
        # Fires after every .ipynb save. POSTs to the SDK snapshot
        # endpoint so the Training Studio picker's adapter scan stays
        # in sync with the user's latest edits without requiring them
        # to trigger anything manually. Reads NODE_NOTEBOOK_ID /
        # NODE_API_BASE / NODE_API_TOKEN / NODE_BRANCH_ID from env
        # (pre_spawn_hook injects them). Best-effort: any failure is
        # logged and swallowed so the save itself never breaks.
        "\n"
        "def _node_post_save_hook(model=None, os_path=None, contents_manager=None, **kwargs):\n"
        "    if not model or model.get('type') != 'notebook':\n"
        "        return\n"
        "    import os as _os, json as _json, urllib.request as _ur\n"
        "    nb_id = _os.environ.get('NODE_NOTEBOOK_ID')\n"
        "    api   = _os.environ.get('NODE_API_BASE')\n"
        "    tok   = _os.environ.get('NODE_API_TOKEN')\n"
        "    br_id = _os.environ.get('NODE_BRANCH_ID')\n"
        "    if not (nb_id and api and tok):\n"
        "        return\n"
        "    payload = {'trigger': 'save_hook'}\n"
        "    if br_id:\n"
        "        payload['branchId'] = br_id\n"
        "    try:\n"
        "        req = _ur.Request(\n"
        "            api.rstrip('/') + '/api/sdk/v1/notebooks/' + nb_id + '/snapshot',\n"
        "            data=_json.dumps(payload).encode('utf-8'),\n"
        "            method='POST',\n"
        "            headers={\n"
        "                'Authorization': 'Bearer ' + tok,\n"
        "                'Content-Type':  'application/json',\n"
        "            },\n"
        "        )\n"
        "        with _ur.urlopen(req, timeout=5):\n"
        "            pass\n"
        "    except Exception as _e:\n"
        "        if contents_manager is not None:\n"
        "            contents_manager.log.warning('[node] snapshot push failed for %s: %s', nb_id, _e)\n"
        "\n"
        "c.FileContentsManager.post_save_hook = _node_post_save_hook\n",
        encoding="utf-8",
    )
    # World-readable so the unprivileged spawned user can load it.
    _singleuser_config_path.chmod(0o644)
    c.Spawner.args = [f"--config={_singleuser_config_path}"]


# ──────────────────────────────────────────────────────────────────
# Logging
# ──────────────────────────────────────────────────────────────────


c.JupyterHub.log_level = os.environ.get("JUPYTERHUB_LOG_LEVEL", "INFO")

# Structured-ish format so Railway logs are scannable.
c.Application.log_format = (
    "[%(levelname)1.1s %(asctime)s.%(msecs).03d %(name)s] %(message)s"
)
c.Application.log_datefmt = "%Y-%m-%d %H:%M:%S"
