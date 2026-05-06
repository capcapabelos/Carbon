"""storely_fs_service.py — JupyterHub managed service that handles
filesystem-level cleanup for storelyAI artifacts.

The Hub-API alone does not let us remove a per-artifact workspace
directory (`/workspace/<workspace_id>/<server_name>/`). The Hub stops
the named server but the directory persists on the volume. To close
the loop we run a tiny Tornado service inside the same container
(same volume mount) and let the Next backend hit:

    DELETE /services/storely-platform/workspace/<workspace_id>/<server_name>

…which the Hub proxies to this service at /workspace/<ws>/<sn>.

Phase 5 added a second responsibility: bootstrap files inside the
per-notebook env-meta dir so JupyterLab can open them (manifest.yaml
in particular — it doesn't exist on disk until the first build, but
the user wants to edit it BEFORE the first build). The
`POST /env-files/<ws>/<sn>/manifest` endpoint writes the seed manifest
when the file is missing; idempotent on re-call.

Auth: header `Authorization: token <X>` where X must equal the
JUPYTERHUB_PLATFORM_TOKEN env var (the same token Next uses to call
the Hub API). The Hub validates the caller's scope
(`access:services!service=storely-platform`) before proxying.

Path safety: both segments are validated — the workspace_id against
[A-Za-z0-9_-]+ and the server name against the canonical UUID-v4
shape. After the path is built, we resolve it and require it to live
under /workspace/ — anything that escapes (symlinks, '..', whatever)
is rejected with 400.

The service exits non-zero if JUPYTERHUB_PLATFORM_TOKEN is missing,
so the deployment fails loudly instead of silently accepting any
caller.
"""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
from pathlib import Path

from tornado.ioloop import IOLoop
from tornado.web import Application, HTTPError, RequestHandler

logger = logging.getLogger(__name__)

PLATFORM_TOKEN = (os.environ.get("JUPYTERHUB_PLATFORM_TOKEN", "") or "").strip()
WORKSPACE_ROOT = Path("/workspace")
SERVICE_PORT = int(os.environ.get("STORELY_FS_PORT", "9080"))

UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)
WORKSPACE_RE = re.compile(r"^[A-Za-z0-9_-]+$")


def _is_authorized(handler: RequestHandler) -> bool:
    """Constant-time-ish token compare. Tornado strips/normalises the
    `Authorization` header, so the caller's `token <X>` arrives as-is."""
    auth = handler.request.headers.get("Authorization", "")
    if not auth.startswith("token "):
        return False
    presented = auth[len("token "):].strip()
    if not presented or not PLATFORM_TOKEN:
        return False
    # Constant-time compare to avoid leaking length-based timing info.
    if len(presented) != len(PLATFORM_TOKEN):
        return False
    diff = 0
    for a, b in zip(presented, PLATFORM_TOKEN):
        diff |= ord(a) ^ ord(b)
    return diff == 0


class WorkspaceDirHandler(RequestHandler):
    """DELETE /workspace/<workspace_id>/<server_name>

    rmtree's the per-artifact directory. Idempotent: returns 204 even
    if the directory was already gone — callers (Next hard-delete)
    treat 'already missing' the same as 'just deleted'.
    """

    SUPPORTED_METHODS = ("DELETE",)  # type: ignore[assignment]

    def set_default_headers(self) -> None:
        # No content type on 204; tornado defaults are fine otherwise.
        pass

    def delete(self, workspace_id: str, server_name: str) -> None:
        if not PLATFORM_TOKEN:
            raise HTTPError(503, "JUPYTERHUB_PLATFORM_TOKEN not set on the FS service")
        if not _is_authorized(self):
            raise HTTPError(401, "invalid token")

        if not WORKSPACE_RE.match(workspace_id):
            raise HTTPError(400, f"bad workspace_id: {workspace_id!r}")
        if not UUID_RE.match(server_name):
            raise HTTPError(400, f"bad server_name (not a UUID): {server_name!r}")

        target = WORKSPACE_ROOT / workspace_id / server_name

        # Resolve (without strict, the dir may not exist yet) and require
        # the result lives under WORKSPACE_ROOT. Defends against symlink
        # tricks where /workspace/<ws>/<id> happens to be a symlink to
        # /etc — `relative_to` raises ValueError in that case.
        try:
            resolved = target.resolve(strict=False)
            resolved.relative_to(WORKSPACE_ROOT.resolve())
        except (ValueError, OSError) as err:
            logger.warning(
                "workspace dir resolve escape: %s -> %s (%s)",
                target, resolved if 'resolved' in locals() else '?', err,
            )
            raise HTTPError(400, "path resolves outside the workspace root") from err

        if resolved.exists():
            try:
                shutil.rmtree(resolved)
                logger.info("rmtree %s", resolved)
            except OSError as err:
                logger.exception("rmtree failed for %s", resolved)
                raise HTTPError(500, f"rmtree failed: {err}") from err
        else:
            logger.info("rmtree no-op (already gone): %s", resolved)

        self.set_status(204)


def _resolve_under_workspace(target: Path) -> Path:
    """Resolve `target` and confirm it lives under WORKSPACE_ROOT.
    Raises HTTPError 400 if the resolved path escapes (symlinks,
    '..', etc). Returns the resolved Path on success.

    Used by every handler that touches files on the volume — keeps
    path-injection logic in ONE place.
    """
    try:
        resolved = target.resolve(strict=False)
        resolved.relative_to(WORKSPACE_ROOT.resolve())
    except (ValueError, OSError) as err:
        raise HTTPError(400, "path resolves outside the workspace root") from err
    return resolved


class EnvFilesManifestHandler(RequestHandler):
    """POST /env-files/<workspace_id>/<server_name>/manifest

    Idempotent bootstrap of `.env-meta/manifest.yaml` for a notebook.
    Body JSON: { "manifestYaml": "<text>", "force": <bool, default false> }

      · file missing → write body, return { "created": true }
      · file present + force=false → no-op, return { "created": false, "exists": true }
      · file present + force=true → overwrite, return { "created": false, "overwritten": true }

    Why a dedicated endpoint instead of a generic "write any file":
      · Phase 5 only needs manifest.yaml. Generalising opens up a
        whole permissions surface (which paths are writable, who can
        write what) we don't need yet.
      · The manifest path is the only one we want the Vercel API
        layer to be able to bootstrap; lock.yaml is owned by the
        env-builder service and writing to it here would cross
        responsibility boundaries.

    The .env-meta/ dir is created if missing (mode 0o755). Files are
    written with mode 0o644 — the kernel reads as a different UID
    via LocalProcessSpawner; world-readable is the simplest correct
    answer for Phase 5.
    """

    SUPPORTED_METHODS = ("POST",)  # type: ignore[assignment]

    def post(self, workspace_id: str, server_name: str) -> None:
        if not PLATFORM_TOKEN:
            raise HTTPError(503, "JUPYTERHUB_PLATFORM_TOKEN not set on the FS service")
        if not _is_authorized(self):
            raise HTTPError(401, "invalid token")

        if not WORKSPACE_RE.match(workspace_id):
            raise HTTPError(400, f"bad workspace_id: {workspace_id!r}")
        if not UUID_RE.match(server_name):
            raise HTTPError(400, f"bad server_name (not a UUID): {server_name!r}")

        try:
            payload = json.loads(self.request.body or b"{}")
        except json.JSONDecodeError as err:
            raise HTTPError(400, f"invalid JSON body: {err}") from err
        if not isinstance(payload, dict):
            raise HTTPError(400, "JSON body must be an object")

        manifest_yaml = payload.get("manifestYaml")
        if not isinstance(manifest_yaml, str) or not manifest_yaml.strip():
            raise HTTPError(400, "manifestYaml (non-empty string) required")
        if len(manifest_yaml.encode("utf-8")) > 64 * 1024:
            raise HTTPError(400, "manifestYaml too large (max 64 KB)")

        force = bool(payload.get("force", False))

        meta_dir = _resolve_under_workspace(
            WORKSPACE_ROOT / workspace_id / server_name / ".env-meta",
        )
        manifest_path = _resolve_under_workspace(meta_dir / "manifest.yaml")

        # mkdir -p the parent (idempotent). chmod-on-create only —
        # if .env-meta already exists with different perms the
        # operator is in charge of those.
        try:
            meta_dir.mkdir(parents=True, exist_ok=True, mode=0o755)
        except OSError as err:
            logger.exception("mkdir %s failed", meta_dir)
            raise HTTPError(500, f"mkdir failed: {err}") from err

        existed = manifest_path.exists()
        if existed and not force:
            self.set_status(200)
            self.write({
                "created": False,
                "exists": True,
                "overwritten": False,
                "path": str(manifest_path),
            })
            return

        # Atomic write: tmp-file + rename, so a reader (the user
        # opening manifest.yaml in JupyterLab) never sees a
        # half-written file.
        tmp = manifest_path.with_suffix(manifest_path.suffix + ".tmp")
        try:
            tmp.write_text(manifest_yaml, encoding="utf-8")
            os.chmod(tmp, 0o644)
            os.replace(tmp, manifest_path)
        except OSError as err:
            logger.exception("write %s failed", manifest_path)
            try:
                tmp.unlink(missing_ok=True)
            except Exception:
                pass
            raise HTTPError(500, f"write failed: {err}") from err

        self.set_status(200 if existed else 201)
        self.write({
            "created": not existed,
            "exists": True,
            "overwritten": existed and force,
            "path": str(manifest_path),
        })


class HealthHandler(RequestHandler):
    """GET /health — no auth, used by the Hub during managed-service
    startup probing."""

    def get(self) -> None:
        self.write({"status": "ok"})


def make_app() -> Application:
    """Tornado app for the storely-platform managed service.

    Routing tolerance: JupyterHub's ConfigurableHTTPProxy forwards
    /services/storely-platform/X to this service WITHOUT stripping
    the /services/storely-platform/ prefix from the path. So we
    register every route TWICE — once at the bare path (in case a
    future JupyterHub or alternate proxy strips the prefix) and once
    with the explicit /services/storely-platform/ prefix that we see
    in production today. Whichever the proxy hands us, one matches.

    Without this, every Vercel-side call to the storely-fs service
    (manifest bootstrap, hard-delete workspace cleanup, etc) returns
    Tornado's default 404 HTML, even though the Hub-level routing
    succeeded.
    """
    routes = [
        (r"/health", HealthHandler),
        (r"/workspace/([^/]+)/([^/]+)", WorkspaceDirHandler),
        # Phase 5 — env-meta file bootstrap for the Libraries panel.
        (r"/env-files/([^/]+)/([^/]+)/manifest", EnvFilesManifestHandler),
    ]
    prefixed = [
        (rf"/services/storely-platform{pattern}", handler)
        for pattern, handler in routes
    ]
    return Application(
        routes + prefixed,
        # Don't try to be clever about errors — let HTTPError propagate
        # with the body Tornado writes by default.
        compress_response=False,
    )


def main() -> None:
    logging.basicConfig(
        level=os.environ.get("STORELY_FS_LOG_LEVEL", "INFO"),
        format="[%(levelname)s %(asctime)s storely-fs] %(message)s",
    )

    if not PLATFORM_TOKEN:
        # Crash fast so deploy errors are obvious. Without the token
        # _is_authorized would 401 every call anyway, but failing here
        # is louder than a 401 wall.
        raise SystemExit(
            "JUPYTERHUB_PLATFORM_TOKEN is required for storely_fs_service. "
            "Set it on both the Hub deployment AND the Next deployment "
            "(same value), then restart the Hub.",
        )

    app = make_app()
    # Bind to localhost only — only the Hub (in the same container) is
    # supposed to talk to this service. External traffic flows through
    # /services/storely-platform/* on the Hub which the Hub proxies.
    app.listen(SERVICE_PORT, address="127.0.0.1")
    logger.info("storely-fs listening on http://127.0.0.1:%d", SERVICE_PORT)
    IOLoop.current().start()


if __name__ == "__main__":
    main()
