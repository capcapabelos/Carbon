# ─── builder ─────────────────────────────────────────────
# Resolve all Python deps once. The runtime image only carries the venv
# + the JupyterHub config files, not the pip toolchain.
FROM quay.io/jupyterhub/jupyterhub:5 AS builder

ENV PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build

COPY requirements.txt .

# JupyterHub is pre-installed in the base image; we layer the
# single-user notebook UI + DS stack + auth helpers on top.
RUN pip install --upgrade pip \
 && pip install -r requirements.txt


# ─── runtime ─────────────────────────────────────────────
FROM quay.io/jupyterhub/jupyterhub:5 AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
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

# Allow the Hub to run useradd/userdel/chown without a password prompt.
# Hub itself runs as root in this container; spawned single-user kernels
# drop privileges to the unprivileged Linux user `useradd` creates.
RUN echo 'root ALL=(ALL) NOPASSWD: /usr/sbin/useradd, /usr/sbin/userdel, /usr/sbin/usermod, /bin/chown' \
    > /etc/sudoers.d/jupyterhub \
 && chmod 0440 /etc/sudoers.d/jupyterhub

# Bring in the Python environment (deps installed in the builder stage).
COPY --from=builder /usr/local/lib/python3.12/site-packages /usr/local/lib/python3.12/site-packages
COPY --from=builder /usr/local/bin /usr/local/bin

# Hub config + custom Authenticator
WORKDIR /srv/jupyterhub

COPY jupyterhub_config.py /srv/jupyterhub/jupyterhub_config.py
COPY clerk_authenticator.py /srv/jupyterhub/clerk_authenticator.py

# Workspace volume mount point. Per-workspace notebook directories are
# created on first spawn (see pre_spawn_hook in jupyterhub_config.py).
RUN mkdir -p /workspace && chmod 0755 /workspace

# State directory (Hub's SQLite, cookies, etc.) — persists on volume.
RUN mkdir -p /srv/jupyterhub/state && chmod 0755 /srv/jupyterhub/state

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD curl -fsS http://localhost:${PORT}/hub/health || exit 1

CMD ["jupyterhub", "-f", "/srv/jupyterhub/jupyterhub_config.py"]
