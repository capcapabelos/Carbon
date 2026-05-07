# services/jupyterhub/Dockerfile
#
# Single-stage build over the official JupyterHub image. The base image
# ships a virtualenv at /srv/venv (with PATH pre-pointed at it), so
# `pip install` lands deps in the right place automatically.
#
# Phase 7 sidecar layout: this image now also packages the env-builder
# microservice. JupyterHub runs it as a managed service (declared in
# jupyterhub_config.py via c.JupyterHub.services), so the Hub spawns,
# monitors, and restarts uvicorn the same way it does for storely-fs
# and idle-culler. The two share /workspace + /srv/venv, which is the
# whole reason we collapsed env-builder into this container instead of
# a separate Railway service (Railway volumes can't be mounted on more
# than one service).
#
# Build context: services/jupyterhub/ (the dir this Dockerfile lives in).
# The env-builder code lives at services/jupyterhub/env-builder/src/ so
# Docker COPY can reach it without escaping the build context. This
# keeps Railway's per-service Root Directory unchanged from the pre-
# Phase-7 setup — the storelyAI service (which shares the same repo)
# is unaffected.

FROM quay.io/jupyterhub/jupyterhub:5

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8000

# System tools:
#   - curl    → Railway/Docker healthcheck + micromamba install
#   - sudo    → LocalAuthenticator.create_system_users runs useradd/userdel
#               via sudo without password (allowed below)
#   - bzip2   → micromamba tarball is bz2-compressed; the slim base image
#               ships gunzip but not bunzip2 by default
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
    curl \
    sudo \
    bzip2 \
 && rm -rf /var/lib/apt/lists/*

# Allow the Hub (running as root in this container) to provision Linux
# users without a password prompt. Spawned single-user kernels drop
# privileges to the unprivileged user `useradd` provisions for them.
RUN echo 'root ALL=(ALL) NOPASSWD: /usr/sbin/useradd, /usr/sbin/userdel, /usr/sbin/usermod, /bin/chown' \
    > /etc/sudoers.d/jupyterhub \
 && chmod 0440 /etc/sudoers.d/jupyterhub

# ── micromamba binary (Phase 2-7 sidecar) ────────────────────────
# env-builder shells out to `micromamba` to resolve manifests and
# install per-notebook envs into /workspace. We pull the standalone
# binary (no conda installation needed) — this is exactly how the
# mambaorg/micromamba base image gets it.
#
# Pinned to the same version the standalone env-builder image was
# built against so behavior is identical between the old separate-
# service deployment and this sidecar layout.
RUN curl -L "https://micro.mamba.pm/api/micromamba/linux-64/2.0.5" \
    | tar -xj -C /usr/local bin/micromamba \
 && /usr/local/bin/micromamba --version

# Install our Python deps into the base image's existing /srv/venv
# (PATH already prepends /srv/venv/bin, so `pip` is the venv pip).
# This now covers env-builder's deps too (fastapi, uvicorn, pydantic,
# structlog) — see requirements.txt.
COPY requirements.txt /tmp/requirements.txt
RUN pip install --upgrade pip \
 && pip install -r /tmp/requirements.txt \
 && rm /tmp/requirements.txt

# Re-register the python3 kernelspec into the venv's share dir so
# `/srv/venv/share/jupyter/kernels/python3/` contains a fresh kernel.json
# AND the logo files (logo-svg.svg + logo-32x32.png + logo-64x64.png).
# Without this, JupyterLab's launcher cards render a broken-image
# placeholder where the Python logo should be — pip-installing
# ipykernel doesn't always backfill the data files into share/.
RUN python -m ipykernel install --sys-prefix \
        --name python3 --display-name "Python 3"

# Theme bridge — server extension that pipes the parent app's dark-mode
# toggle into JupyterLab's IThemeManager via postMessage. See the module
# docstring in storely_jupyter_theme_bridge/__init__.py for the protocol.
# Local path install (PEP 660 editable not used so the wheel/share-data
# is materialised properly in /srv/venv).
COPY extensions/theme-bridge /tmp/theme-bridge
RUN pip install /tmp/theme-bridge \
 && rm -rf /tmp/theme-bridge

# Snippet bridge — server extension that receives code snippets from
# the side-panel pickers and inserts/runs them in the targeted notebook
# tab via JupyterLab commands. Same shape as the theme bridge: monkey-
# patched LabHandler, postMessage handler, public Lab commands only.
COPY extensions/snippet-bridge /tmp/snippet-bridge
RUN pip install /tmp/snippet-bridge \
 && rm -rf /tmp/snippet-bridge

# node-sdk — Python package that exposes `from node.transforms import
# Dataset` inside every kernel. The SDK reads NODE_API_BASE +
# NODE_API_TOKEN that the pre_spawn_hook injects, hits /api/sdk/v1/*
# on the Vercel deployment, and surfaces datasets as pandas/polars
# DataFrames. Pinned in lockstep with the Hub image: rebuilding the
# image is the canonical way to roll out a new SDK version.
#
# pandas + polars come from requirements.txt above (the data-science
# stack), so node-sdk's optional extras stay un-requested here.
# httpx is also already in requirements.txt; pyjwt is a tiny pull.
#
# We COPY into /srv/node-sdk (NOT /tmp) and don't delete the source
# after install: jupyterhub_config.py syncs /srv/node-sdk →
# /workspace/.node-sdk-source on every Hub boot, so per-notebook envs
# can pip install the SDK from that path. Without the source dir
# persisted in the image the bridge logs a warning and the env-
# builder's manifest installs fail trying to fetch a non-existent
# `file:///workspace/.node-sdk-source`.
COPY node-sdk /srv/node-sdk
RUN pip install /srv/node-sdk \
 && python -c "from node.transforms import Dataset; assert hasattr(Dataset, 'get'), 'node.transforms.Dataset.get missing'; print('node-sdk smoke test ok')"

# ── Baseline libraries manifest (Phase 5 rebuild) ────────────────
# Capture the post-install pip list as a JSON manifest. The
# LibrariesPanel falls back to this list when a notebook has no
# lock_yaml yet (= no Build run), so the user sees the actual
# pre-installed packages instead of "No libraries yet".
#
# Generated last so it includes EVERY pip install above (data-
# science stack, env-builder deps, theme/snippet bridges, node-sdk).
# The storely-fs service serves this file as-is at
# `/services/storely-platform/baseline-libraries`.
RUN pip list --format=json > /srv/baseline-libraries.json \
 && python -c "import json; print(f'baseline-libraries.json: {len(json.load(open(\"/srv/baseline-libraries.json\")))} packages')"

# Hub config + custom Authenticator
WORKDIR /srv/jupyterhub

COPY jupyterhub_config.py /srv/jupyterhub/jupyterhub_config.py
COPY clerk_authenticator.py /srv/jupyterhub/clerk_authenticator.py
# Managed service that handles per-artifact workspace-dir cleanup on
# hard-delete. The Hub launches it as a subprocess and proxies
# /services/storely-platform/* to it (see jupyterhub_config.py).
COPY storely_fs_service.py /srv/jupyterhub/storely_fs_service.py

# ── env-builder source (Phase 7 sidecar) ─────────────────────────
# Shipped at /srv/env-builder/src/. JupyterHub's managed-services
# spec in jupyterhub_config.py runs:
#   uvicorn src.main:app --app-dir /srv/env-builder --port 8081
# from this dir. Same Python + venv as the Hub, same /workspace
# volume — no inter-container coordination needed.
#
# The source lives at services/jupyterhub/env-builder/src/ in the
# repo (colocated with the consumer service so a single Railway
# build context picks it up). The other files in env-builder/
# (Dockerfile, requirements.txt, railway.json) are kept as
# historical reference for the standalone-service layout we'd
# revert to if Railway ever supports multi-mount volumes.
COPY env-builder/src /srv/env-builder/src

# Workspace volume mount point. Per-workspace notebook dirs are created
# on first spawn (see pre_spawn_hook in jupyterhub_config.py). Same
# /workspace mount the env-builder writes into for per-notebook envs.
RUN mkdir -p /workspace && chmod 0755 /workspace

# State directory (Hub's SQLite, cookies, etc.) — persists on volume.
RUN mkdir -p /srv/jupyterhub/state && chmod 0755 /srv/jupyterhub/state

EXPOSE 8000

# Same IPv4-vs-IPv6 reason as `hub_connect_ip` in jupyterhub_config.py:
# `localhost` resolves to ::1 inside Linux containers but the Hub binds
# IPv4 only. Force 127.0.0.1 so the healthcheck doesn't hit ECONNREFUSED.
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD curl -fsS http://127.0.0.1:${PORT}/hub/health || exit 1

CMD ["jupyterhub", "-f", "/srv/jupyterhub/jupyterhub_config.py"]
