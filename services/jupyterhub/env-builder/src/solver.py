"""micromamba wrapper that builds + installs a per-notebook env.

Phase 3: full env-on-disk lifecycle. The lock is no longer the
final product — the env directory at
`<workspace_volume>/<workspace_id>/<notebook_id>/.env/` is. The
lock is the immutable description of what's installed there.

Layout (per Phase 0 D4):

    /workspace/
    ├── .mamba-cache/                  # shared package cache (hardlinks)
    └── <workspace_id>/
        └── <notebook_id>/
            ├── .env/                  # current usable env
            ├── .env.previous/         # last good env (rollback target, Phase 6)
            ├── .env.tmp/              # in-progress build (atomic move target)
            └── .env-meta/
                ├── manifest.yaml
                ├── lock.yaml
                └── build.log

Lifecycle:

    1. Cleanup any stale .env.tmp from a prior crashed build.
    2. micromamba create --prefix .env.tmp --file <manifest>
    3. (callback: jobs.py flips DB status to 'building')
    4. micromamba env export --explicit --prefix .env.tmp → lock body
    5. Atomic move:
         · rm -rf .env.previous (if exists)
         · mv .env → .env.previous (if exists)
         · mv .env.tmp → .env
       Each step is a single rename(2) syscall, atomic on the same
       filesystem. The combined window where neither .env nor
       .env.previous holds the prior good env is sub-millisecond.
    6. Write meta files (manifest.yaml, lock.yaml, build.log) so a
       human reading the volume can audit the env without the DB.

On failure, .env.tmp is removed and the previous .env stays
exactly as it was — failed builds NEVER touch the live env.
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import shutil
import tempfile
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Awaitable, Callable, Optional

import structlog

from .config import get_config
from .fsutil import dir_size_bytes

log = structlog.get_logger(__name__)


@dataclass
class SolveSuccess:
    lock_yaml: str
    log_tail: str
    duration_ms: int
    env_path: str  # final installed location, for diagnostics
    # Phase 7.4 — total bytes consumed by the live env on disk.
    # Computed after the atomic swap by walking the new .env/ tree.
    # Written back to notebook_environments.env_size_bytes so the
    # workspace disk-quota check has a real number to sum.
    env_size_bytes: int


@dataclass
class SolveFailure:
    error: str  # short tag: solver_conflict | timeout | runtime_error | etc
    log_tail: str
    duration_ms: int


SolveResult = SolveSuccess | SolveFailure


def _hash_manifest(manifest_yaml: str) -> str:
    return hashlib.sha256(manifest_yaml.encode("utf-8")).hexdigest()


def _tail(text: str, max_bytes: int) -> str:
    """Trim from the LEFT (older logs go first when truncated)."""
    encoded = text.encode("utf-8", errors="replace")
    if len(encoded) <= max_bytes:
        return text
    cut = encoded[-max_bytes:]
    return "…(truncated)…\n" + cut.decode("utf-8", errors="replace")


def _build_lock(
    manifest_yaml: str,
    explicit_body: str,
    *,
    triggered_by: str | None,
) -> str:
    header = "\n".join(
        [
            "# === Node lock metadata ===",
            f"# manifest_sha256: {_hash_manifest(manifest_yaml)}",
            f"# locked_at:       {datetime.now(timezone.utc).isoformat()}",
            f"# locked_by:       {triggered_by or ''}",
            "# solver:          micromamba",
            "",
        ]
    )
    return header + explicit_body


async def _run_micromamba(
    args: list[str],
    *,
    timeout_seconds: int,
    extra_env: dict[str, str] | None = None,
) -> tuple[int, str, str]:
    """Run micromamba and return (exit_code, stdout, stderr).

    `extra_env` overlays on the existing environ — used to point
    micromamba at the shared package cache (MAMBA_PKGS_DIRS).
    """
    proc_env = os.environ.copy()
    if extra_env:
        proc_env.update(extra_env)

    proc = await asyncio.create_subprocess_exec(
        "micromamba",
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=proc_env,
    )
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout_seconds)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        raise
    return (
        proc.returncode if proc.returncode is not None else -1,
        stdout.decode("utf-8", errors="replace"),
        stderr.decode("utf-8", errors="replace"),
    )


def _ensure_dir(path: str, *, mode: int = 0o755) -> None:
    """mkdir -p. Honors mode on creation; pre-existing dirs are not
    chmod'd (that could interact with the Hub-side permissions)."""
    os.makedirs(path, mode=mode, exist_ok=True)


def _atomic_swap_env(
    notebook_dir: str,
    *,
    env_path: str,
    env_tmp_path: str,
    env_prev_path: str,
) -> None:
    """Move .env.tmp/ → .env/, demoting the current .env/ to
    .env.previous/. Each step is a single rename syscall.

    If .env.previous/ already exists (from a prior build), it's
    deleted first — Phase 6 will replace this with a versioned
    history table. For Phase 3 we keep one rollback target only.
    """
    # Step 1: drop any stale .env.previous from older rebuilds.
    if os.path.exists(env_prev_path):
        shutil.rmtree(env_prev_path, ignore_errors=True)

    # Step 2: demote current to previous (if it exists).
    if os.path.exists(env_path):
        os.rename(env_path, env_prev_path)

    # Step 3: promote tmp to current. If this fails, manual recovery
    # is rename .env.previous → .env (lossy: most recent build is
    # gone but the prior one is restored). We don't auto-recover
    # in Phase 3 — atomic rename failure is rare and warrants the
    # build_status=failed signal so a human investigates.
    os.rename(env_tmp_path, env_path)


def _write_meta_files(
    meta_dir: str,
    *,
    manifest_yaml: str,
    lock_yaml: str,
    full_log: str,
) -> None:
    """Persist the manifest, lock, and full build log alongside the
    env. The DB has tail-only versions; the on-disk ones are the
    audit-friendly source for operators with shell access."""
    _ensure_dir(meta_dir)
    for filename, content in [
        ("manifest.yaml", manifest_yaml),
        # `.lock`, not `.yaml`: the @EXPLICIT format isn't valid YAML
        # (comments + directive + URLs). Matches the user-facing
        # path written in <notebook_dir>/environment.lock.
        ("environment.lock", lock_yaml),
        ("build.log", full_log),
    ]:
        path = os.path.join(meta_dir, filename)
        # Write to .tmp + rename to keep readers from seeing partial
        # writes if the kernel tries to read mid-write.
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(content)
        os.replace(tmp, path)


async def solve_and_install_manifest(
    *,
    workspace_id: str,
    notebook_id: str,
    manifest_yaml: str,
    triggered_by: str | None,
    mode: str = "solve",
    lock_yaml: str | None = None,
    on_solve_done: Optional[Callable[[], Awaitable[None]]] = None,
) -> SolveResult:
    """Phase 3+ entrypoint. Builds the env at the per-notebook
    location, returns the lock + log + final path on success.

    `on_solve_done` is invoked AFTER micromamba finishes the heavy
    work (resolve + extract + link) and BEFORE we run the atomic
    move + meta writes. The caller (jobs.py) uses this to flip the
    DB status from 'solving' to 'building' so the UI reflects the
    ~ms-to-seconds finalization phase honestly.

    Phase 6 added `mode` + `lock_yaml`:
      · mode='solve' — pass manifest to micromamba, get a fresh lock.
      · mode='install_from_lock' — skip the solver, install directly
        from `lock_yaml`. Used for rollback/import where byte-
        identical reproducibility matters more than picking up
        compatible package updates. The provided lock IS what we
        write to .env-meta/lock.yaml on success — no header re-
        wrapping; we trust the caller already serialized it correctly.
    """
    cfg = get_config()
    started = asyncio.get_event_loop().time()

    notebook_dir = os.path.join(
        cfg.workspace_volume_root, workspace_id, notebook_id
    )
    env_path = os.path.join(notebook_dir, ".env")
    env_tmp_path = os.path.join(notebook_dir, ".env.tmp")
    env_prev_path = os.path.join(notebook_dir, ".env.previous")
    meta_dir = os.path.join(notebook_dir, ".env-meta")

    log_buffer: list[str] = []

    def _ms() -> int:
        return int((asyncio.get_event_loop().time() - started) * 1000)

    def _failure(error: str) -> SolveFailure:
        # Best-effort cleanup of the half-built env. The previous
        # .env/ is untouched — failed builds NEVER displace the
        # live env.
        shutil.rmtree(env_tmp_path, ignore_errors=True)
        return SolveFailure(
            error=error,
            log_tail=_tail("\n".join(log_buffer), cfg.log_tail_bytes),
            duration_ms=_ms(),
        )

    # Ensure parent dirs exist. The Hub's pre_spawn_hook normally
    # creates these on first kernel spawn, but the env-builder
    # might race ahead — be defensive.
    _ensure_dir(cfg.mamba_cache_dir, mode=0o755)
    _ensure_dir(notebook_dir, mode=0o755)

    # Cleanup any stale .env.tmp from a previous crashed build.
    # micromamba refuses to install into a non-empty prefix unless
    # --force is passed; we always start from clean tmp.
    if os.path.exists(env_tmp_path):
        log_buffer.append("[env-builder] removing stale .env.tmp from prior build")
        shutil.rmtree(env_tmp_path, ignore_errors=True)

    # Write the install spec (manifest in 'solve' mode, the
    # provided lock in 'install_from_lock' mode) to a temp file.
    # micromamba's --file accepts both formats and auto-detects.
    tmp_holder = tempfile.mkdtemp(prefix="env-builder-job-")
    install_spec_path = os.path.join(tmp_holder, "spec.yaml")
    try:
        if mode == "install_from_lock":
            if not lock_yaml:
                return _failure("install_from_lock_missing_lock")
            with open(install_spec_path, "w", encoding="utf-8") as f:
                f.write(lock_yaml)
            log.info(
                "solver.install_from_lock.start",
                notebook_id=notebook_id,
                prefix=env_tmp_path,
            )
        else:
            # 'solve' mode (default + Phase 3 behavior).
            with open(install_spec_path, "w", encoding="utf-8") as f:
                f.write(manifest_yaml)
            log.info(
                "solver.create.start",
                notebook_id=notebook_id,
                prefix=env_tmp_path,
                cache=cfg.mamba_cache_dir,
            )

        # ── Step 1 — micromamba create ──
        try:
            code, out, err = await _run_micromamba(
                [
                    "create",
                    "--yes",
                    "--no-rc",
                    "--prefix", env_tmp_path,
                    "--file", install_spec_path,
                ],
                timeout_seconds=cfg.solve_timeout_seconds,
                extra_env={"MAMBA_PKGS_DIRS": cfg.mamba_cache_dir},
            )
        except asyncio.TimeoutError:
            log_buffer.append(
                f"[env-builder] micromamba create timed out after "
                f"{cfg.solve_timeout_seconds}s"
            )
            return _failure("timeout")

        log_buffer.append(
            "$ micromamba create ..." +
            (" (install_from_lock)" if mode == "install_from_lock" else "")
        )
        if out:
            log_buffer.append(out)
        if err:
            log_buffer.append(err)

        if code != 0:
            return _failure(_classify_error(err or out))

        # ── Step 2 — produce the lock body ──
        # In 'solve' mode we ask micromamba for the explicit lock of
        # what it just installed (this is the canonical post-solve
        # snapshot). In 'install_from_lock' mode we already have the
        # lock the caller passed — re-export would just reproduce
        # the same content with our metadata header swapped, so we
        # use the caller's bytes verbatim. That keeps the imported
        # version's manifest_hash + lock_hash byte-stable across
        # rollback chains, which is the whole point.
        final_lock_yaml: str
        if mode == "install_from_lock":
            assert lock_yaml is not None  # narrowed by the early return above
            final_lock_yaml = lock_yaml
        else:
            log.info("solver.export.start", notebook_id=notebook_id)
            try:
                code, lock_out, lock_err = await _run_micromamba(
                    [
                        "env", "export",
                        "--explicit",
                        "--prefix", env_tmp_path,
                    ],
                    timeout_seconds=60,
                    extra_env={"MAMBA_PKGS_DIRS": cfg.mamba_cache_dir},
                )
            except asyncio.TimeoutError:
                log_buffer.append("[env-builder] micromamba env export timed out (60s)")
                return _failure("export_timeout")

            log_buffer.append("$ micromamba env export --explicit ...")
            if lock_err:
                log_buffer.append(lock_err)

            if code != 0:
                return _failure("export_failed")

            final_lock_yaml = _build_lock(manifest_yaml, lock_out, triggered_by=triggered_by)

        # ── Step 3 — DB status: solving → building ──
        # The heavy work is done; we're entering finalize. The
        # callback runs before we touch .env/, so a worker watching
        # the DB sees the transition before any atomic moves land.
        if on_solve_done:
            try:
                await on_solve_done()
            except Exception as e:
                # The DB transition is best-effort; we still complete
                # the env install. The next refresh will catch up.
                log.warning(
                    "solver.on_solve_done.failed",
                    notebook_id=notebook_id,
                    error=str(e),
                )

        # ── Step 4 — atomic swap ──
        try:
            _atomic_swap_env(
                notebook_dir,
                env_path=env_path,
                env_tmp_path=env_tmp_path,
                env_prev_path=env_prev_path,
            )
        except OSError as e:
            log_buffer.append(f"[env-builder] atomic swap failed: {e}")
            return _failure("atomic_swap_failed")

        # ── Step 5 — write meta files ──
        # If this fails the env is already live; the DB lock is
        # still authoritative. We log + swallow.
        full_log = "\n".join(log_buffer)
        try:
            _write_meta_files(
                meta_dir,
                manifest_yaml=manifest_yaml,
                lock_yaml=final_lock_yaml,
                full_log=full_log,
            )
        except OSError as e:
            log.warning(
                "solver.meta_write.failed",
                notebook_id=notebook_id,
                error=str(e),
            )

        # ── Step 5b — refresh user-facing environment.lock in notebook_dir ──
        # The Hub's pre_spawn_hook seeds <notebook_dir>/environment.lock
        # from DB at spawn time. If the user already has a kernel running
        # when this build finishes, that on-disk file is now stale
        # (the DB has a fresher lock that the env-builder is about to
        # write back). We mirror the same path here so the LibrariesPanel
        # Lockfile button shows the just-built lock without forcing
        # the user to respawn the kernel.
        #
        # Naming: `environment.lock` (NOT `lock.yaml`) — the @EXPLICIT
        # format isn't valid YAML; `.lock` is the conda/mamba convention.
        #
        # Best-effort: a failure here doesn't void the build — DB
        # write is the source of truth, and the file will be regenerated
        # on the next respawn anyway.
        user_lock_path = os.path.join(notebook_dir, "environment.lock")
        try:
            tmp_user_lock = user_lock_path + ".tmp"
            with open(tmp_user_lock, "w", encoding="utf-8") as f:
                f.write(final_lock_yaml)
            os.chmod(tmp_user_lock, 0o644)
            os.replace(tmp_user_lock, user_lock_path)
        except OSError as e:
            log.warning(
                "solver.user_lock_write.failed",
                notebook_id=notebook_id,
                error=str(e),
            )

        # ── Step 6 — measure env size for quota accounting ──
        # Done after meta writes so the .env-meta/ files aren't part
        # of the count (they're a fixed ~10s of KB and not what disk-
        # quota cares about). Best-effort: a failure here returns 0,
        # which the quota check treats as "unknown size" — better to
        # ship a successful build with no size data than fail it for
        # an accounting issue.
        try:
            env_size = dir_size_bytes(env_path)
        except Exception as e:
            log.warning(
                "solver.size_measure.failed",
                notebook_id=notebook_id,
                error=str(e),
            )
            env_size = 0

        return SolveSuccess(
            lock_yaml=final_lock_yaml,
            log_tail=_tail(full_log, cfg.log_tail_bytes),
            duration_ms=_ms(),
            env_path=env_path,
            env_size_bytes=env_size,
        )

    finally:
        shutil.rmtree(tmp_holder, ignore_errors=True)


def _classify_error(stderr: str) -> str:
    """Map a micromamba stderr blob to a short, queryable tag.

    Best-effort heuristics — the full text is preserved in the
    build_log column so the user can read it. The short tag is
    just for indexing + Phase 7 telemetry."""
    s = (stderr or "").lower()
    if "could not solve" in s or "unsatisfiable" in s or "conflict" in s:
        return "solver_conflict"
    if "could not connect" in s or "name resolution" in s or "ssl" in s:
        return "channel_unreachable"
    if "no space left on device" in s or "disk full" in s:
        return "disk_full"
    if "no such file" in s or "permission denied" in s:
        return "filesystem_error"
    return "runtime_error"
