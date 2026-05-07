# ═══════════════════════════════════════════════════════════════════
# services/env-builder/Dockerfile
#
# Phase 2 of the per-notebook env paradigm. A small companion
# service whose only job is to take a manifest YAML, run micromamba
# to produce a pinned lock, and write the result back to the
# `notebook_environments` row in Supabase.
#
# Phase 3 will extend this image with the env-on-disk creation
# step (`micromamba create --target-prefix /workspace/<ws>/<id>/.env/`).
# That requires a Railway volume mount shared with the JupyterHub
# service. Phase 2 produces the lock only; no shared volume yet.
#
# Why mambaorg/micromamba:debian-slim:
#   · ~80 MB base, micromamba pre-installed at /bin/micromamba.
#   · Built on debian-slim — small + boring; no surprises.
#   · The image already runs as a non-root user `mambauser`
#     which we keep for least-privilege.
# ═══════════════════════════════════════════════════════════════════

FROM mambaorg/micromamba:2.0.5

USER root

# Base utilities — curl for health checks, ca-certificates for TLS,
# git for any pip dep that's a git URL (rare but supported).
RUN apt-get update && apt-get install -y --no-install-recommends \
      curl ca-certificates git \
    && rm -rf /var/lib/apt/lists/*

# Install Python deps into the base micromamba env. We use micromamba
# directly here instead of pip-on-system-python because the base
# image already has python via micromamba's `base` env.
COPY requirements.txt /tmp/requirements.txt
RUN micromamba install -y -n base -c conda-forge \
        "python=3.13" \
        "pip" \
    && micromamba run -n base pip install --no-cache-dir -r /tmp/requirements.txt \
    && rm /tmp/requirements.txt \
    && micromamba clean --all --yes

# Service code.
WORKDIR /app
COPY src /app/src

# Phase 3 expects a Railway volume mounted at /workspace, shared
# with the JupyterHub service (so per-notebook envs land in the
# same dir tree the kernels read from). Volume creation happens
# at the Railway dashboard layer; declaring it here makes it
# explicit for local docker runs (`docker run -v ./vol:/workspace`).
VOLUME ["/workspace"]

# Shared package cache. Same path on every container reading or
# writing the volume — micromamba hardlinks pkgs from here into
# each per-notebook env, so 100 notebooks sharing pandas only
# store ONE copy. Configurable via ENV_BUILDER_MAMBA_CACHE_DIR.
ENV ENV_BUILDER_WORKSPACE_VOLUME_ROOT=/workspace
ENV ENV_BUILDER_MAMBA_CACHE_DIR=/workspace/.mamba-cache

# The HTTP server. Railway sets PORT; we honor it. uvicorn loads
# main:app where `app` is the FastAPI instance.
ENV PORT=8000
EXPOSE 8000

# Phase 3 runs as root inside the container. Justification:
# the per-notebook env directories at /workspace/<ws>/<id>/ are
# created by the JupyterHub spawner and chowned to dynamic UIDs
# per kernel user — env-builder needs to write .env/ inside those
# dirs regardless of who owns them. Running as root inside this
# container is the simplest correct answer; the container itself
# is HMAC-protected on the internal Railway network and not
# exposed publicly. Phase 7 may revisit with an UID-coordination
# scheme if a more granular split becomes necessary.
USER root

# Health check — Railway also has its own; this is for local docker.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS "http://localhost:${PORT}/health" || exit 1

CMD ["sh", "-c", "micromamba run -n base uvicorn src.main:app --host 0.0.0.0 --port ${PORT}"]
