# services/spark-bridge/sesiones.py
#
# ⭐ B2 · EL POOL DE SESIONES — una por inquilino, con LRU y caducidad.
#
# ── POR QUÉ ESTE FICHERO ES EL CORAZÓN DEL PUENTE ────────────────────────────
#
# B0 midió lo único que de verdad manda en el diseño:
#
#     primera query : 5.832 ms      ·      p50 en caliente : 125 ms      ->  47x
#
# **Una sesión fría cuesta 47 veces más que una caliente.** De ahí que el puente
# sea un servicio CON ESTADO: su trabajo no es traducir HTTP a gRPC —eso es
# trivial— sino **sostener sesiones calientes**.
#
# ── Y POR QUÉ NO PUEDEN SER INFINITAS ────────────────────────────────────────
#
# Cada sesión consume memoria del **driver** de Spark, que es un proceso único y
# el recurso que se agota primero. Sin tope, con muchos inquilinos el driver muere
# **de golpe y sin señal previa**.
#
# Decisión del owner (2026-08-09): **LRU con tope + caducidad por inactividad**.
# Acota la memoria y mantiene calientes las de los inquilinos activos, que es
# donde vive el 47×.
#
# ── ⚠️ DOS COSAS MEDIDAS QUE NO SE ADIVINAN ──────────────────────────────────
#
# 1. **`newSession()` NO EXISTE en Spark Connect** — `[JVM_ATTRIBUTE_NOT_SUPPORTED]`.
#    La sesión nueva se pide con `.create()`; `.getOrCreate()` reutiliza la activa
#    y devolvería LA MISMA a dos inquilinos distintos. Ese error sería una fuga
#    entre inquilinos, no un fallo visible.
# 2. **El catálogo SÍ se puede definir por sesión** (B2·1, medido): la sesión B no
#    ve el catálogo de A. Es lo que permite un solo Connect server para N
#    inquilinos en vez de uno por inquilino.

from __future__ import annotations

import os
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any

SPARK_REMOTE = os.environ.get("SPARK_REMOTE", "sc://localhost:15002")
CATALOG_URI = os.environ.get("CATALOG_URI", "")
CATALOG_OAUTH_URI = os.environ.get("CATALOG_OAUTH_URI", "")
CATALOG_CREDENTIAL = os.environ.get("CATALOG_CREDENTIAL", "")
CATALOG_NAME = os.environ.get("CATALOG_NAME", "carbon")

MAX_SESIONES = int(os.environ.get("MAX_SESIONES", "8"))
INACTIVIDAD_S = float(os.environ.get("INACTIVIDAD_S", "1800"))  # 30 min


@dataclass
class Entrada:
    spark: Any
    prefijo: str
    ultimo_uso: float
    creada_ms: float


class PoolSesiones:
    """LRU de sesiones de Spark Connect, una por inquilino.

    ⚠️ **La clave es el `workspace_id`, no el usuario.** Una sesión por usuario no
    escala en memoria del driver; una sesión GLOBAL sería una fuga entre
    inquilinos esperando a ocurrir. El inquilino es la unidad correcta porque es
    la unidad de aislamiento del catálogo.
    """

    def __init__(self) -> None:
        self._e: OrderedDict[str, Entrada] = OrderedDict()
        self._lock = threading.RLock()

    # ── construcción ────────────────────────────────────────────────────────
    def _crear(self, prefijo: str):
        from pyspark.sql import SparkSession

        t0 = time.perf_counter()
        # ⚠️ `.create()`, NUNCA `.getOrCreate()`: ver la cabecera. Con
        # `getOrCreate()` dos inquilinos compartirían sesión y catálogo.
        spark = SparkSession.builder.remote(SPARK_REMOTE).create()

        c = spark.conf
        n = CATALOG_NAME
        c.set(f"spark.sql.catalog.{n}", "org.apache.iceberg.spark.SparkCatalog")
        c.set(f"spark.sql.catalog.{n}.type", "rest")
        c.set(f"spark.sql.catalog.{n}.uri", CATALOG_URI)
        # ⭐ EL PREFIJO ES LA MULTI-TENENCIA. La cara lo lee, comprueba que el
        # principal tenga grants en ese inquilino, y NIEGA si la tabla pedida
        # pertenece a otro. Es el único campo que cambia entre inquilinos.
        c.set(f"spark.sql.catalog.{n}.warehouse", prefijo)
        c.set(f"spark.sql.catalog.{n}.oauth2-server-uri", CATALOG_OAUTH_URI)
        c.set(f"spark.sql.catalog.{n}.scope", "openid")
        c.set(f"spark.sql.catalog.{n}.credential", CATALOG_CREDENTIAL)
        c.set(f"spark.sql.catalog.{n}.header.X-Iceberg-Access-Delegation", "vended-credentials")
        c.set(f"spark.sql.catalog.{n}.io-impl", "org.apache.iceberg.aws.s3.S3FileIO")
        c.set("spark.sql.defaultCatalog", n)
        return spark, (time.perf_counter() - t0) * 1000.0

    # ── ciclo de vida ───────────────────────────────────────────────────────
    def _cerrar(self, ws: str, e: Entrada) -> None:
        try:
            e.spark.stop()
        except BaseException:  # noqa: BLE001 — cerrar nunca puede tumbar el puente
            pass

    def _podar(self, ahora: float) -> None:
        """Caduca por inactividad y luego por tope. En ese orden: si primero se
        aplicara el tope, se podría expulsar una sesión activa mientras se
        conserva otra muerta."""
        for ws, e in list(self._e.items()):
            if ahora - e.ultimo_uso > INACTIVIDAD_S:
                self._cerrar(ws, e)
                del self._e[ws]
        while len(self._e) > MAX_SESIONES:
            ws, e = self._e.popitem(last=False)  # la menos usada recientemente
            self._cerrar(ws, e)

    def obtener(self, workspace_id: str, prefijo: str):
        ahora = time.monotonic()
        with self._lock:
            self._podar(ahora)
            e = self._e.get(workspace_id)
            if e is not None:
                # ⛔ Invariante: una sesión cacheada DEBE llevar el prefijo de su
                # inquilino. Si no casa, el pool está corrupto y servirla sería
                # una fuga entre inquilinos — se tira y se rehace.
                if e.prefijo != prefijo:
                    self._cerrar(workspace_id, e)
                    del self._e[workspace_id]
                else:
                    e.ultimo_uso = ahora
                    self._e.move_to_end(workspace_id)
                    return e.spark

            spark, ms = self._crear(prefijo)
            self._e[workspace_id] = Entrada(spark=spark, prefijo=prefijo, ultimo_uso=ahora, creada_ms=ms)
            self._e.move_to_end(workspace_id)
            self._podar(ahora)
            return spark

    def estado(self) -> dict[str, Any]:
        ahora = time.monotonic()
        with self._lock:
            return {
                "vivas": len(self._e),
                "max": MAX_SESIONES,
                "inactividad_s": INACTIVIDAD_S,
                # Se exponen los prefijos, NO los workspace-id: basta para operar
                # y no reparte el censo de inquilinos por un endpoint de salud.
                "sesiones": [
                    {"prefijo": e.prefijo, "ociosa_s": round(ahora - e.ultimo_uso, 1), "apertura_ms": round(e.creada_ms)}
                    for e in self._e.values()
                ],
            }


POOL = PoolSesiones()
