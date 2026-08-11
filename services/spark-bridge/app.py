# services/spark-bridge/app.py
#
# ⭐ EL PUENTE HTTP → SPARK CONNECT.
#
# Approach: docs/architecture/b-spark-bridge-approach.md
#
# ── QUÉ ES ESTO, Y POR QUÉ EXISTE ─────────────────────────────────────────────
#
# El SQL Editor es Next.js sobre Vercel y **no existe cliente Node de Spark
# Connect** (oficiales: PySpark y Scala). Éste es el traductor: HTTP entra, gRPC
# sale. Es la pieza que se descartó por «hay que desplegarla y mantenerla»
# mientras se planificaba absorber un motor entero de 8 vCPU para evitarla.
#
# Cuesta medio núcleo.
#
# ── LA FORMA LA COPIAMOS DE DATABRICKS, NO LA INVENTAMOS ─────────────────────
#
#   · **asíncrona con `wait_timeout`**  -> las cortas se sienten síncronas y las
#     largas no bloquean una función de Vercel;
#   · **estados terminales explícitos** -> el estado NO se infiere del
#     control-flow (la lección B1/B2 de Junction);
#   · **cancelación explícita**         -> una query huérfana en un editor es la
#     forma normal de tirar un cluster.
#
# ── ⭐⭐ LO QUE B0 MIDIÓ, Y QUE MANDA SOBRE EL DISEÑO ─────────────────────────
#
#     primera query : 5.832 ms      ·      p50 en caliente : 125 ms      ->  47x
#
# Por eso el puente es un servicio **con estado** y no una función: su trabajo no
# es traducir —eso es trivial— sino **sostener sesiones calientes** (`sesiones.py`).
#
# ── ESTADO DE LAS FASES ──────────────────────────────────────────────────────
#
#   ✅ B1 · SQL por HTTP, estados, cancelación, sesión de larga vida
#   ✅ B2 · identidad (`identidad.py`) y una sesión POR INQUILINO (`sesiones.py`)
#   ⬜ B3 · `EXTERNAL_LINKS` a R2 para resultados grandes
#   ⬜ B4 · el brazo de escritura        ⬜ B5 · el dialecto

from __future__ import annotations

import os
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Literal

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from identidad import IdentidadInvalida, Llamante, verificar
from sesiones import POOL, SPARK_REMOTE

MAX_INLINE_ROWS = int(os.environ.get("MAX_INLINE_ROWS", "10000"))

Estado = Literal["PENDING", "RUNNING", "SUCCEEDED", "FAILED", "CANCELED"]
TERMINALES: set[str] = {"SUCCEEDED", "FAILED", "CANCELED"}


def _resumir_error(e: BaseException, tope: int = 1400) -> str:
    """⭐⭐ Truncar un error por UN solo extremo destruye justo la parte útil, y no
    siempre el mismo extremo:

      · `Py4JJavaError`  -> el `Caused by:` va al **FINAL**. Cortar por delante
        deja «An error occurred while calling o99.append» y nada más.
      · Spark Connect    -> `AnalysisException` pone el mensaje
        (`TABLE_OR_VIEW_NOT_FOUND`) al **PRINCIPIO** y luego 40 marcos de pila.

    Las dos trampas ocurrieron el 2026-08-09, la segunda **al arreglar la
    primera** (sustrato-02 §12, nº2 y nº7).

    ⇒ **No se elige un extremo: se conservan los dos** y se marca el hueco.
    """
    ja = getattr(e, "java_exception", None)
    texto = f"{type(e).__name__}: {e}"
    if ja is not None:
        texto = f"{texto}\n--- java ---\n{ja}"
    if len(texto) <= tope:
        return texto
    mitad = tope // 2
    return f"{texto[:mitad]}\n…[{len(texto) - tope} caracteres omitidos]…\n{texto[-mitad:]}"


@dataclass
class Sentencia:
    """Una ejecución. El estado es un CAMPO, nunca algo que se deduzca de si hay
    resultado o excepción."""

    id: str
    sql: str
    # ⛔ El inquilino DUEÑO. Sin esto, un `statement_id` filtrado dejaría a un
    # inquilino leer el resultado de otro por un GET — la fuga más barata posible.
    workspace_id: str
    estado: Estado = "PENDING"
    columnas: list[str] = field(default_factory=list)
    filas: list[list[Any]] = field(default_factory=list)
    truncado: bool = False
    error: str | None = None
    ms: float | None = None
    _hecho: threading.Event = field(default_factory=threading.Event)


_sentencias: dict[str, Sentencia] = {}
_lock = threading.Lock()


# ⭐⭐ B8 · LAS FIRMAS DE UN FALLO DE AUTENTICACIÓN, y por qué se listan.
#
# Spark Connect envuelve la excepción de la JVM, así que lo que llega aquí es
# texto. No hay tipo que capturar: hay que RECONOCER. Se enumera lo que emiten
# Iceberg y la cara —`NotAuthorizedException`, el 401 y el mensaje literal de la
# cara— en vez de buscar «auth» o «401» sueltos, que casarían con un error de SQL
# del usuario que mencione esas palabras y le costarían 6 segundos de sesión fría.
#
# ⚠️ El detector va DELIBERADAMENTE justo: un falso positivo cuesta una sesión
# recreada (5.832 ms); un falso negativo deja al usuario con el editor muerto
# hasta que alguien reinicie el puente. Aun así se prefiere corto a genérico,
# porque el AuthManager ya cubre la causa conocida y esto es la red, no el suelo.
_FIRMAS_AUTH = (
    "NotAuthorizedException",
    "token ausente o inválido",   # el literal de nuestra cara (route.ts)
    "Not authorized:",
    "401 Unauthorized",
)


def _es_fallo_de_auth(mensaje: str) -> bool:
    return any(f in mensaje for f in _FIRMAS_AUTH)


def _ejecutar(s: Sentencia, spark: Any, reintentar: Any = None) -> None:
    inicio = time.perf_counter()
    try:
        with _lock:
            if s.estado == "CANCELED":
                return
            s.estado = "RUNNING"
        df = spark.sql(s.sql)
        # `limit(N+1)` para poder DECIR que se truncó en vez de mentir con N filas
        # que parecen el resultado completo. Un truncado silencioso es un dato
        # incorrecto presentado como correcto.
        recogidas = df.limit(MAX_INLINE_ROWS + 1).collect()
        with _lock:
            if s.estado == "CANCELED":
                return
            s.columnas = list(df.columns)
            s.truncado = len(recogidas) > MAX_INLINE_ROWS
            s.filas = [list(r) for r in recogidas[:MAX_INLINE_ROWS]]
            s.estado = "SUCCEEDED"
    except BaseException as e:  # noqa: BLE001 — un fallo del motor NO tumba el puente
        mensaje = _resumir_error(e)
        # ⭐⭐ B8 · UNA sola recuperación, y sólo ante un fallo de AUTENTICACIÓN.
        #
        # `reintentar` es la función que tira la sesión y devuelve una nueva; que
        # llegue como argumento —en vez de llamar al POOL desde aquí— es lo que
        # hace que el reintento sea IMPOSIBLE en la segunda pasada: la recursión se
        # invoca con `None` y no hay forma de encadenar una tercera. Un bucle de
        # reintentos contra un IdP caído sería peor que el fallo original.
        if reintentar is not None and _es_fallo_de_auth(mensaje):
            try:
                nuevo = reintentar()
            except BaseException:  # noqa: BLE001
                nuevo = None
            if nuevo is not None:
                with _lock:
                    if s.estado == "CANCELED":
                        return
                    s.estado = "PENDING"
                _ejecutar(s, nuevo, reintentar=None)
                return
        with _lock:
            if s.estado != "CANCELED":
                s.error = mensaje
                s.estado = "FAILED"
    finally:
        with _lock:
            s.ms = (time.perf_counter() - inicio) * 1000.0
        s._hecho.set()


class PeticionSql(BaseModel):
    statement: str = Field(min_length=1)
    # 0 = puramente asíncrona. El tope de 50 s deja margen bajo el límite de una
    # función serverless; por encima, el cliente sondea.
    wait_timeout_s: float = Field(default=10.0, ge=0, le=50)


app = FastAPI(title="carbon-spark-bridge", version="0.2.0")


def _quien(authorization: str | None) -> Llamante:
    """⚠️ Un token inválido responde **401 a secas**. Decir POR QUÉ falla —firma,
    caducidad, audiencia— es ayudar a fabricar el siguiente. El motivo se queda en
    el log del puente."""
    try:
        return verificar(authorization)
    except IdentidadInvalida as e:
        print(f"[auth] rechazado: {e}", flush=True)
        raise HTTPException(status_code=401, detail="no autorizado") from e


def _vista(s: Sentencia) -> dict[str, Any]:
    cuerpo: dict[str, Any] = {"statement_id": s.id, "status": s.estado, "elapsed_ms": s.ms}
    if s.estado == "SUCCEEDED":
        cuerpo["result"] = {"columns": s.columnas, "rows": s.filas, "truncated": s.truncado}
    if s.estado == "FAILED":
        cuerpo["error"] = s.error
    return cuerpo


def _mia(statement_id: str, quien: Llamante) -> Sentencia:
    """La sentencia, **si es de tu inquilino**.

    ⛔ Ajena ⇒ **404, no 403**. Un 403 confirmaría que el id existe, y eso ya es
    filtrar: con un 404 no se puede sondear qué ids hay.
    """
    with _lock:
        s = _sentencias.get(statement_id)
    if s is None or s.workspace_id != quien.workspace_id:
        raise HTTPException(status_code=404, detail="statement desconocido")
    return s


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    """⚠️ Dice que el PROCESO vive, no que el camino funcione. Por eso existe
    `/readyz`, y son distintos a propósito: un health-check que no ejecuta nada
    declara «sano» un camino que no existe.

    ⛔ **NO devuelve el detalle del pool, y es una corrección de seguridad.** La
    primera versión incluía `POOL.estado()`, que lista los **prefijos de inquilino**
    (`w_<hex>`) de las sesiones vivas. Mientras el puente era `ClusterIP` daba igual;
    en el momento en que se expone, ese endpoint —que va sin autenticar por
    definición— **reparte el censo de qué inquilinos están activos** a cualquiera que
    lo pida. El detalle se movió a `/admin/pool`, autenticado.
    """
    return {"ok": True, "sesiones_vivas": POOL.estado()["vivas"]}


@app.get("/admin/pool")
def pool(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """El detalle del pool, sólo para quien trae un token válido."""
    _quien(authorization)
    return POOL.estado()


@app.get("/readyz")
def readyz() -> dict[str, Any]:
    """Éste sí EJECUTA. Es la diferencia entre «el proceso vive» y «el camino existe».

    ⚠️ Va **sin catálogo**: comprueba el enlace con Spark Connect, no el warehouse
    de ningún inquilino. Un readiness que dependiera del catálogo dejaría el pod
    fuera de servicio por un fallo del control-plane que no es suyo.
    """
    try:
        from pyspark.sql import SparkSession

        t0 = time.perf_counter()
        SparkSession.builder.remote(SPARK_REMOTE).getOrCreate().sql("SELECT 1").collect()
        return {"ok": True, "ms": (time.perf_counter() - t0) * 1000.0}
    except BaseException as e:  # noqa: BLE001
        raise HTTPException(status_code=503, detail=str(e)[:500]) from e


@app.post("/v1/statements")
def ejecutar(p: PeticionSql, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    quien = _quien(authorization)
    # ⭐ El prefijo se DERIVA del workspace del token, no llega del cliente. Un
    # prefijo transportado sería un segundo sitio donde mentir.
    spark = POOL.obtener(quien.workspace_id, quien.prefijo, quien.namespace)

    # ⭐ B8 · la recuperación se pasa como CIERRE, no como acceso al POOL desde
    # `_ejecutar`. Así el reintento sólo puede hacer exactamente esto —tirar la
    # sesión de ESTE inquilino y pedir otra—, y `_ejecutar` no puede inventarse un
    # segundo intento con otro prefijo.
    def _rehacer_sesion() -> Any:
        POOL.invalidar(quien.workspace_id)
        return POOL.obtener(quien.workspace_id, quien.prefijo, quien.namespace)

    s = Sentencia(id=str(uuid.uuid4()), sql=p.statement, workspace_id=quien.workspace_id)
    with _lock:
        _sentencias[s.id] = s
    threading.Thread(target=_ejecutar, args=(s, spark), kwargs={"reintentar": _rehacer_sesion}, daemon=True).start()
    if p.wait_timeout_s > 0:
        s._hecho.wait(timeout=p.wait_timeout_s)
    return _vista(s)


@app.get("/v1/statements/{statement_id}")
def estado(statement_id: str, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    return _vista(_mia(statement_id, _quien(authorization)))


@app.post("/v1/statements/{statement_id}/cancel")
def cancelar(statement_id: str, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    quien = _quien(authorization)
    s = _mia(statement_id, quien)
    with _lock:
        # Cancelar algo ya terminado NO lo reescribe: un estado terminal es
        # terminal. Devolver el estado real es más útil que fingir obediencia.
        if s.estado in TERMINALES:
            return _vista(s)
        s.estado = "CANCELED"
    # ⚠️ Esto marca la sentencia, pero **no interrumpe el job en Spark** todavía:
    # hace falta `interruptTag` con etiquetas por sesión. Se dice aquí en vez de
    # dejar creer que la cancelación libera cómputo.
    return _vista(s)
