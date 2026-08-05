"""Settings — validadas al boot vía pydantic-settings (fail-fast).

Los LAKEHOUSE_* son REQUERIDOS: sin catálogo no hay motor, así que un deploy
mal configurado falla al arrancar, no en la primera query. `DUCK_SERVER_TOKEN`
es opcional en F1 (servicio privado); si se setea, `/query` exige Bearer.
"""

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ── Auth ────────────────────────────────────────────────────
    # Orden de enforcement (el primero seteado gana):
    #   1) DUCK_JWT_SECRET → exige un JWT de workspace firmado por el tier Node
    #      (HS256), con claim `workspace_id`. Es el modo de producción (decisión
    #      2026-07-09: JWT firmado, el editor pre-cualifica y la puerta es Node).
    #   2) DUCK_SERVER_TOKEN → Bearer estático compartido (dev/interim).
    #   3) ninguno → abierto (solo red privada / local).
    duck_jwt_secret: str | None = None
    duck_jwt_algorithm: str = "HS256"
    duck_server_token: str | None = None

    # ── Catálogo Lakekeeper (Iceberg REST) ──────────────────────
    lakehouse_rest_uri: str = Field(...)                     # …/catalog
    lakehouse_rest_warehouse: str = "lakehouse"
    lakehouse_catalog_oauth2_server_uri: str = Field(...)    # token endpoint keycloak
    lakehouse_catalog_credential: str = Field(...)           # "<client-id>:<client-secret>"
    lakehouse_catalog_scope: str = "openid"

    # ── R2 (S3-compat) — creds ESTÁTICAS interim ────────────────
    # El vending Lakekeeper→DuckDB está roto (duckdb-iceberg #792) → estáticas +
    # ACCESS_DELEGATION_MODE 'none'. Ver duckdbengine.md §7.2.
    lakehouse_s3_endpoint: str = Field(...)                  # https://<acct>.r2.cloudflarestorage.com
    lakehouse_s3_access_key_id: str = Field(...)
    lakehouse_s3_secret_access_key: str = Field(...)
    lakehouse_s3_region: str = "auto"

    # ── B · La credencial de SÓLO LECTURA (docs/architecture/storage-perimeter.md) ──
    # duck-server EJECUTA CONSULTAS: no escribe snapshots. Que lleve la misma llave que
    # escribe todo el warehouse convierte «un motor comprometido» en catástrofe en vez
    # de en incidente. Databricks recomienda exactamente esto para R2: un token
    # read-write para quien escribe y uno read-only para los motores que consultan.
    #
    # OPCIONALES a propósito: si no están, se cae a las de arriba y el servicio arranca
    # igual — así el código puede desplegarse ANTES de que exista el token en Cloudflare,
    # sin ventana de rotura. En cuanto se pongan, esta credencial deja de poder escribir.
    lakehouse_s3_ro_access_key_id: str | None = None
    lakehouse_s3_ro_secret_access_key: str | None = None
    # H5 · SCOPE de la SECRET de R2. Sin él la credencial alcanza TODO `s3://`, así
    # que una función de tabla (`read_parquet('s3://ajeno/…')`) leería cualquier
    # bucket con la llave compartida. Con él, DuckDB no le asigna credencial a nada
    # fuera del prefijo → la lectura foránea falla por falta de credencial.
    #
    # DEFAULT None (comportamiento de hoy) A PROPÓSITO: acertar el prefijo mal deja
    # el servicio sin poder leer NADA, y el bucket real es un hecho del runtime, no
    # del repo. Se activa con una env-var tras confirmarlo (típicamente
    # `s3://lakehouse`). La defensa que NO depende de esto es la de la puerta, que
    # rechaza las funciones de tabla antes de llegar aquí.
    duck_s3_scope: str | None = None

    # ── Motor ───────────────────────────────────────────────────
    catalog_alias: str = "lake"          # cómo se llama el catálogo adjunto en SQL
    port: int = 8000
    log_level: str = "INFO"
    max_query_rows: int = 100_000        # tope de filas devueltas por /query
    # ── Escritura gobernada (F4.1) — INERTE hasta que la route mande allow_writes ──
    # Reintentos ante conflicto OCC de Iceberg (optimistic concurrency). 0 = sin
    # retry (default seguro): un retry a ciegas de DML NO idempotente ante un 409
    # falso-negativo duplicaría el efecto → subir solo emparejado con idempotencia
    # (commit-uuid + read-back, F4.5).
    duck_write_max_retries: int = 0
    duck_write_retry_base_ms: int = 100  # backoff base (exponencial + jitter)
    # F4.2 · deny-by-default de tenencia. Cuando True, un write DEBE traer
    # `write_target` (destino autorizado fuera-de-banda) o se rechaza (403). Default
    # False para no romper harnesses/probes; flipear a True cuando la route
    # gobernada SIEMPRE mande el destino. (Si va write_target, se enforcea SIEMPRE,
    # con o sin este flag.)
    duck_require_write_target: bool = False
    # ── Concurrencia (P1) ───────────────────────────────────────
    # Cuántas queries pueden correr A LA VEZ. Antes de P1 la respuesta era 1 —no por
    # DuckDB, sino por un lock nuestro— y ése era el techo real del servicio, muy por
    # debajo del "single node".
    #
    # No multiplica el trabajo del motor: el planificador de tareas de DuckDB es de la
    # INSTANCIA, así que `threads` se reparte entre las queries en vuelo en vez de
    # sumarse. Lo que sí comparten es el `memory_limit`, también global (medido: un
    # `SET` desde un cursor cambia el de todos) — por eso este número se sube mirando
    # la memoria del contenedor, no el número de núcleos.
    duck_max_concurrent_queries: int = 8
    # ── Timeouts de ejecución ───────────────────────────────────
    # Sin timeout, una query atascada (típicamente esperando a la red del storage)
    # retiene su cursor para siempre; antes de P1 ese cursor era el único que había y
    # el servicio quedaba inservible mientras /health seguía diciendo ok — medido el
    # 2026-07-31: >4 min con el proceso "sano". Estos tres cortan eso:
    #   · query_timeout_s  — cuánto puede correr una query antes del interrupt
    #   · lock_timeout_s   — cuánto espera un request SU TURNO antes de 503
    #                        (fail-fast en vez de encolarse detrás de un atasco)
    #   · interrupt_grace_s— margen que se le da al interrupt antes de dar el cursor
    #                        por retenido (y perder ESE slot, no el servicio)
    duck_query_timeout_s: float = 120.0
    duck_lock_timeout_s: float = 20.0
    duck_interrupt_grace_s: float = 5.0
    # Directorio de extensiones DuckDB pre-instaladas en la imagen (Dockerfile).
    # None → default (~/.duckdb) con auto-descarga (dev local).
    duckdb_extension_dir: str | None = None


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Accessor memoizado. Los tests lo sobreescriben vía env antes del 1er call."""
    return Settings()
