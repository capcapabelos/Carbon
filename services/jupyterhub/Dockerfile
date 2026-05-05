# services/jupyterhub/Dockerfile
#
# Single-stage build over the official JupyterHub image. The base image
# ships a virtualenv at /srv/venv (with PATH pre-pointed at it), so
# `pip install` lands deps in the right place automatically. We tried a
# multi-stage layout first but the COPY paths broke against the venv
# layout — single-stage is simpler, image size diff is negligible
# (~200 MB), and Railway's disk doesn't care.

FROM quay.io/jupyterhub/jupyterhub:5

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8000

# System tools:
#   - curl   → Railway/Docker healthcheck
#   - sudo   → LocalAuthenticator.create_system_users runs useradd/userdel
#              via sudo without password (allowed below)
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
    curl \
    sudo \
 && rm -rf /var/lib/apt/lists/*

# Allow the Hub (running as root in this container) to provision Linux
# users without a password prompt. Spawned single-user kernels drop
# privileges to the unprivileged user `useradd` provisions for them.
RUN echo 'root ALL=(ALL) NOPASSWD: /usr/sbin/useradd, /usr/sbin/userdel, /usr/sbin/usermod, /bin/chown' \
    > /etc/sudoers.d/jupyterhub \
 && chmod 0440 /etc/sudoers.d/jupyterhub

# Install our Python deps into the base image's existing /srv/venv
# (PATH already prepends /srv/venv/bin, so `pip` is the venv pip).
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
COPY node-sdk /tmp/node-sdk
RUN pip install /tmp/node-sdk \
 && rm -rf /tmp/node-sdk \
 && python -c "from node.transforms import Dataset; assert hasattr(Dataset, 'get'), 'node.transforms.Dataset.get missing'; print('node-sdk smoke test ok')"

# Hub config + custom Authenticator
WORKDIR /srv/jupyterhub

COPY jupyterhub_config.py /srv/jupyterhub/jupyterhub_config.py
COPY clerk_authenticator.py /srv/jupyterhub/clerk_authenticator.py
# Managed service that handles per-artifact workspace-dir cleanup on
# hard-delete. The Hub launches it as a subprocess and proxies
# /services/storely-platform/* to it (see jupyterhub_config.py).
COPY storely_fs_service.py /srv/jupyterhub/storely_fs_service.py

# Workspace volume mount point. Per-workspace notebook dirs are created
# on first spawn (see pre_spawn_hook in jupyterhub_config.py).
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
