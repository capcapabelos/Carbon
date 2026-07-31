"""FastAPI entry point del duck-server.

Lifespan: construye el motor (attach al catálogo) al boot. Si falla, el
servicio SIGUE arriba con /health degradado (503) y /query respondiendo 503,
para que un catálogo temporalmente inalcanzable no mate el contenedor —
mismo criterio que ml-runner con su data-plane.
"""

from __future__ import annotations

import asyncio
import logging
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

    logger.info("duck-server starting (v%s, port %s)", __version__, settings.port)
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

    # Una query que ignoró su interrupt dejó la conexión ocupada para siempre: el
    # proceso vive, pero el motor no vuelve a servir a nadie. Antes esto devolvía
    # `200 ok` —el health-check no tocaba la conexión— mientras `/query` colgaba;
    # un servicio inservible se reportaba sano. Ahora se dice.
    if getattr(engine, "wedged", False):
        return JSONResponse(
            status_code=503,
            content={
                "status": "degraded",
                "engine": "wedged",
                "error": "una query no respondió al interrupt; la conexión sigue ocupada",
                "duckdb_version": engine.duckdb_version,
                "version": __version__,
            },
        )

    body = {
        "status": "ok",
        "engine": "duckdb",
        "duckdb_version": engine.duckdb_version,
        "catalog": engine.alias,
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
