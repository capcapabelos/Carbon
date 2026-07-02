# ─── builder ─────────────────────────────────────────────
# Builds a virtualenv with all runtime deps. Kept in its own stage so
# the runtime image doesn't carry pip/build chain.
FROM python:3.12-slim AS builder

ENV PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt .
RUN pip install --upgrade pip && pip install -r requirements.txt


# ─── runtime ─────────────────────────────────────────────
FROM python:3.12-slim AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8000 \
    PATH="/opt/venv/bin:$PATH"

# curl       — Docker / Railway healthcheck against /health
# libgomp1   — OpenMP runtime required by LightGBM, XGBoost, sklearn n_jobs;
#              missing from python:3.12-slim
# libstdc++6 — C++ runtime needed by CatBoost + some AutoGluon native ops
# libgcc-s1  — companion to libstdc++6
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl libgomp1 libstdc++6 libgcc-s1 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv
COPY app /app/app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD curl -fsS http://localhost:${PORT}/health || exit 1

# Fase 4 — ingest scaling. Default UVICORN_WORKERS=1 preserves the single-process
# behavior; set it to N (≈ vCPUs) on Railway to run N worker processes and lift the
# throughput ceiling for concurrent ingests across the 14 sources. Multi-process is
# now safe because Lakekeeper (REST catalog) serializes commits server-side, so the
# in-process G1 catalog lock is no longer the multi-replica blocker.
#
# IMPORTANT: the ingest admission bound (max_concurrent_ingest × chunk × in-flight
# flushes) is PER PROCESS, so peak ingest RAM scales with workers — size the box for
# UVICORN_WORKERS × that per-process bound. Horizontal Railway replicas are an
# equivalent alternative and don't need this flag.
#
# exec + shell form so ${UVICORN_WORKERS}/${PORT} expand AND uvicorn replaces the
# shell as PID 1 (receives SIGTERM → drains the ingest executor on shutdown).
CMD ["/bin/sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers ${UVICORN_WORKERS:-1} --timeout-keep-alive ${UVICORN_TIMEOUT_KEEP_ALIVE:-75}"]
