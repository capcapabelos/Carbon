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

# Hub config + custom Authenticator
WORKDIR /srv/jupyterhub

COPY jupyterhub_config.py /srv/jupyterhub/jupyterhub_config.py
COPY clerk_authenticator.py /srv/jupyterhub/clerk_authenticator.py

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
