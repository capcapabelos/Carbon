"""FastAPI entry point del duck-server.

Lifespan: construye el motor (attach al catálogo) al boot. Si falla, el
servicio SIGUE arriba con /health degradado (503) y /query respondiendo 503,
para que un catálogo temporalmente inalcanzable no mate el contenedor —
mismo criterio que ml-runner con su data-plane.
"""

from __future__ import annotations

import asyncio
import logging
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from . import __version__
from .config import get_settings
from .duck import build_engine
from .logging_setup import setup_logging
from .routers import metadata as metadata_router
from .routers import query as query_router

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    setup_logging(settings.log_level)
    app.state.settings = settings
    app.state.engine = None
    app.state.engine_error = None

    # ⚠️ P1 · El OTRO techo, el que no se ve. Los handlers llaman al motor con
    # `asyncio.to_thread`, que usa el executor por defecto del loop: `min(32, cpu+4)`
    # hilos — **6 en un contenedor de 2 vCPU**. Subir el semáforo del pool a 8 y dejar
    # ése en 6 no habría quitado el cuello de botella: lo habría mudado a un sitio
    # donde además no hay fail-fast, porque el noveno request esperaría encolado en el
    # executor sin llegar nunca a pedir turno ni a recibir su 503.
    #
    # Se dimensiona desde la MISMA cifra que el pool, para que no puedan divergir.
    executor = ThreadPoolExecutor(
        max_workers=settings.duck_max_concurrent_queries + 8,   # +8: /health, /tables, parseo
        thread_name_prefix="duck-io",
    )
    asyncio.get_running_loop().set_default_executor(executor)

    logger.info(
        "duck-server starting (v%s, port %s, concurrencia %d, executor %d hilos)",
        __version__, settings.port, settings.duck_max_concurrent_queries,
        settings.duck_max_concurrent_queries + 8,
    )
    try:
        # build_engine bloquea (INSTALL/ATTACH/red) → fuera del event loop.
        app.state.engine = await asyncio.to_thread(build_engine, settings)
        logger.info("duck engine ready — catalog '%s' attached", settings.catalog_alias)
    except Exception as err:  # noqa: BLE001 — degradar, no tumbar el contenedor
        app.state.engine_error = str(err)
        logger.exception("duck engine build failed — /query devolverá 503 hasta arreglarlo")

    try:
        yield
    finally:
        engine = getattr(app.state, "engine", None)
        if engine is not None:
            try:
                engine.close()
                logger.info("duck engine closed")
            except Exception as err:  # noqa: BLE001
                logger.warning("engine close failed: %s", err)
        # No se espera a los hilos: si alguno quedó dentro de una query atascada,
        # bloquear aquí cuelga el apagado del contenedor por el mismo motivo que ya
        # aprendimos en `DuckEngine.close`.
        executor.shutdown(wait=False, cancel_futures=True)


app = FastAPI(title="duck-server", version=__version__, lifespan=lifespan)
app.include_router(query_router.router)
app.include_router(metadata_router.router)


@app.get("/health")
async def health(request: Request):
    """Liveness/readiness. 200 si el motor está adjunto; 503 si degradado.
    `?deep=1` añade una sonda real al catálogo (cuenta tablas)."""
    engine = getattr(request.app.state, "engine", None)
    if engine is None:
        return JSONResponse(
            status_code=503,
            content={
                "status": "degraded",
                "engine": "down",
                "error": getattr(request.app.state, "engine_error", None),
                "version": __version__,
            },
        )

    # Una query que ignoró su interrupt retiene su cursor para siempre. Antes esto
    # devolvía `200 ok` —el health-check no tocaba la conexión— mientras `/query`
    # colgaba; un servicio inservible se reportaba sano.
    #
    # P1 · Ahora eso cuesta UN slot de N, así que `wedged` sólo es cierto cuando se han
    # perdido TODOS. El estado intermedio —quedan slots, pero menos— no es salud ni es
    # muerte: se publica en `concurrencia.slots_perdidos`, que es lo que hay que
    # vigilar. Un 200 con slots perdidos > 0 es un aviso, no un visto bueno.
    if getattr(engine, "wedged", False):
        return JSONResponse(
            status_code=503,
            content={
                "status": "degraded",
                "engine": "wedged",
                "error": "ninguna query respondió a su interrupt; todos los cursores retenidos",
                "duckdb_version": engine.duckdb_version,
                "concurrencia": engine.concurrencia(),
                "version": __version__,
            },
        )

    body = {
        "status": "ok",
        "engine": "duckdb",
        "duckdb_version": engine.duckdb_version,
        "catalog": engine.alias,
        # ⭐ P2 · QUÉ warehouse hay detrás del alias. Una petición dirigida a otro se
        # rechaza con 409; publicarlo aquí es lo que hace comprobable ese contrato.
        "warehouse": engine.warehouse,
        "concurrencia": engine.concurrencia(),
        # Qué llave de R2 lleva el motor. Se publica porque «la variable está puesta»
        # no prueba nada: en prod la RO y la RW eran el mismo token.
        "storage_credential": engine.storage_credential,
        "version": __version__,
    }
    if request.query_params.get("deep"):
        try:
            body["tables"] = await asyncio.to_thread(engine.probe)
        except Exception as err:  # noqa: BLE001
            return JSONResponse(
                status_code=503,
                content={
                    "status": "degraded",
                    "engine": "attached_but_unreachable",
                    "error": str(err),
                    "version": __version__,
                },
            )
    return body
