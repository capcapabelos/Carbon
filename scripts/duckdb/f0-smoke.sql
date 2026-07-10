-- ============================================================================
-- F0 · SMOKE: DuckDB  ↔  Lakekeeper (Iceberg REST)  ↔  R2
-- ----------------------------------------------------------------------------
-- Valida catalog-binding + information_schema REAL + lectura de data en R2,
-- ANTES de tocar el SQL Editor. Ver docs/architecture/duckdbengine.md §5 (F0).
--
-- Decisiones (§7): duck-server dedicado (F1+) · creds R2 = ESTÁTICAS interim.
-- ⚠️ El credential-vending Lakekeeper→DuckDB está ROTO hoy (data files → 403;
--    scope metadata≠data). Issues: duckdb-iceberg #792 / #670, duckdb #19185.
--    Por eso: SECRET s3 estático + ATTACH con ACCESS_DELEGATION_MODE 'none'.
--
-- ⚠️ SINTAXIS BEST-EFFORT (doc DuckDB + issues, NO ejecutada aún). Validar
--    contra DuckDB ≥1.5.3 — corregir aquí lo que el primer run revele ES F0.
--
-- Este fichero es el TEMPLATE canónico. Placeholders ${VAR} los inyecta
-- scripts/duckdb/f0_smoke.py desde el entorno (Railway / .env). No hardcodear
-- secretos aquí.
-- ============================================================================

INSTALL iceberg;  LOAD iceberg;
INSTALL httpfs;   LOAD httpfs;
INSTALL icu;      LOAD icu;      -- TIMESTAMP WITH TIME ZONE (las ds_* llevan __created_at tz)

-- ── SECRET 1 · OAuth2 al catálogo Lakekeeper (keycloak client-credentials) ──
CREATE OR REPLACE SECRET lake_oauth (
    TYPE ICEBERG,
    CLIENT_ID '${OAUTH_CLIENT_ID}',
    CLIENT_SECRET '${OAUTH_CLIENT_SECRET}',
    OAUTH2_SERVER_URI '${OAUTH2_SERVER_URI}',
    OAUTH2_SCOPE '${OAUTH2_SCOPE}'
);

-- ── SECRET 2 · R2 estáticas (interim; vending diferido, §7.2) ───────────────
-- ENDPOINT = host sin esquema (p.ej. <account>.r2.cloudflarestorage.com).
-- URL_STYLE 'path' + REGION 'auto' es lo habitual para R2.
CREATE OR REPLACE SECRET r2 (
    TYPE S3,
    KEY_ID '${S3_ACCESS_KEY_ID}',
    SECRET '${S3_SECRET_ACCESS_KEY}',
    ENDPOINT '${S3_ENDPOINT_HOST}',
    REGION '${S3_REGION}',
    URL_STYLE 'path',
    USE_SSL true
);

-- ── ATTACH del catálogo · vending OFF (usa el SECRET r2 de arriba) ──────────
ATTACH '${REST_WAREHOUSE}' AS lake (
    TYPE ICEBERG,
    SECRET lake_oauth,
    ENDPOINT '${REST_URI}',
    ACCESS_DELEGATION_MODE 'none'
);

-- ── Smoke 1 · catalog-binding · nº de tablas del catálogo vivo ─────────────
-- Nota F2: en un catálogo Iceberg REST adjunto la introspección real va por
-- duckdb_tables()/duckdb_columns() (NO existe lake.information_schema).
SELECT count(*) AS n_tables FROM duckdb_tables() WHERE database_name = 'lake';

-- ── Smoke 2 · muestra de tablas (schema.table) del catálogo vivo ───────────
SELECT schema_name, table_name
FROM duckdb_tables()
WHERE database_name = 'lake'
ORDER BY schema_name, table_name
LIMIT 10;

-- ── Smoke 3 · count (metadata Iceberg) sobre 1 tabla real ──────────────────
-- ${SMOKE_TABLE} = FQN completo, p.ej. lake.datasets.ds_<uuid>. Si va vacío,
-- el runner autoelige la primera tabla del catálogo.
SELECT count(*) AS n_rows FROM ${SMOKE_TABLE};

-- ── Smoke 4 · lectura REAL de data files en R2 (count solo lee metadata) ────
SELECT * FROM ${SMOKE_TABLE} LIMIT 5;
