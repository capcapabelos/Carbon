# ─── builder ─────────────────────────────────────────────
# venv con las deps de runtime, en su propio stage (la imagen final no carga pip).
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
    PATH="/opt/venv/bin:$PATH" \
    DUCKDB_EXTENSION_DIR=/opt/duckdb-ext

# curl — healthcheck de Railway/Docker contra /health.
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /opt/venv /opt/venv

# ⭐ M0 · Materializa las extensiones EN LA IMAGEN y deja constancia de QUÉ versión.
#
# `INSTALL` NO basta: `LOAD iceberg` arrastra `avro` de forma transitiva, y el
# build anterior sólo instalaba iceberg/httpfs/icu. Resultado medido: `avro` se
# descargaba de extensions.duckdb.org **en cada arranque en frío** — dependencia de
# egress en el boot, y una versión que puede cambiar sin que nadie toque el repo.
# Aquí se hace INSTALL **y LOAD**, así lo transitivo también aterriza en la imagen.
#
# Y se escribe un MANIFIESTO con las versiones exactas del build. El arranque lo
# compara (ver `verify_extension_pin` en app/duck.py): si en runtime se carga algo
# que no está en el manifiesto, o con otra versión, es que se bajó de la red — y eso
# significa que el motor NO es el que creíamos. Se falla ruidosamente.
RUN mkdir -p /opt/duckdb-ext && python -c "\
import duckdb, json; \
c = duckdb.connect(config={'extension_directory': '/opt/duckdb-ext'}); \
[c.execute(f'INSTALL {e}') for e in ('iceberg','httpfs','icu')]; \
[c.execute(f'LOAD {e}') for e in ('iceberg','httpfs','icu')]; \
rows = c.execute(\"SELECT extension_name, extension_version FROM duckdb_extensions() WHERE install_mode = 'REPOSITORY' ORDER BY 1\").fetchall(); \
m = {n: v for n, v in rows}; \
open('/opt/duckdb-ext/manifest.json','w').write(json.dumps(m, indent=2)); \
print('extensiones pineadas en la imagen:', m)"

COPY app /app/app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD curl -fsS http://localhost:${PORT}/health || exit 1

# exec + shell form: ${PORT}/${UVICORN_WORKERS} expanden Y uvicorn reemplaza al
# shell como PID 1 (recibe SIGTERM → cierre limpio de la conexión DuckDB).
CMD ["/bin/sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers ${UVICORN_WORKERS:-1} --timeout-keep-alive ${UVICORN_TIMEOUT_KEEP_ALIVE:-75}"]
