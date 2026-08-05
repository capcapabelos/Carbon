"""Superficie de query del motor: /query (tipado), /tables, /config.

F1 read-first: /query bloquea DML por defecto (guard read-only) — abrir con
allow_writes=true será el camino gobernado en F4. La gobernanza real (RLS,
purpose, lineage) vive aguas arriba en la facade/Junction; este servicio es
el ejecutor. El caller se identifica por JWT de workspace (ver app/auth.py).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .. import __version__
from ..arrow import table_to_ipc
from ..auth import Principal, require_principal
from ..duck import (
    EngineBusy,
    QueryTimeout,
    classify_statement,
    extract_write_target,
    is_read_only,
    parse_duck_error,
    write_target_matches,
)

logger = logging.getLogger(__name__)
router = APIRouter()


def _as_http(err: Exception) -> HTTPException:
    """Traduce los fallos de EJECUCIÓN a códigos que el cliente pueda distinguir.

    Un error de SQL (400) y un motor que no contesta NO son lo mismo, y colapsarlos
    hace que el cliente reintente lo que no debe. `parse_duck_error` es para lo
    primero; esto, para lo segundo:
      · 503 — no te tocó turno (o la conexión está atascada): reintentable
      · 504 — tu query corrió demasiado y fue interrumpida: NO la repitas igual
    """
    if isinstance(err, EngineBusy):
        return HTTPException(status_code=503, detail={
            "error_type": "engine_busy", "message": str(err),
        })
    if isinstance(err, QueryTimeout):
        return HTTPException(status_code=504, detail={
            "error_type": "query_timeout", "message": str(err), "wedged": err.wedged,
        })
    return HTTPException(status_code=400, detail=parse_duck_error(err))


def _normaliza(sql: str) -> str:
    """Colapsa espacios y caja para comparar dos SQL semánticamente iguales.

    El motor re-imprime el AST con SU formato (`sum(b)`, paréntesis explícitos en los
    predicados…), así que una comparación literal daría diff en todo. Lo que interesa
    saber es si difieren en algo que NO sea presentación.
    """
    return " ".join(sql.split()).lower()


def _first_keyword(sql: str) -> str:
    """Solo para el MENSAJE de error write_blocked (la DECISIÓN read/write la toma
    el clasificador robusto `classify_statement`, que pela EXPLAIN/ANALYZE + CTEs)."""
    s = re.sub(r"--[^\n]*", " ", sql)
    s = re.sub(r"/\*.*?\*/", " ", s, flags=re.S)
    m = re.match(r"[A-Za-z_]+", s.strip())
    return m.group(0).upper() if m else ""


def _engine(request: Request):
    engine = getattr(request.app.state, "engine", None)
    if engine is None:
        raise HTTPException(
            status_code=503,
            detail="duck_engine_unavailable: catálogo no adjunto (ver /health)",
        )
    return engine


def _exige_warehouse(engine, pedido: "str | None") -> None:
    """⭐ P2 · Si piden un warehouse que este proceso no sirve, se RECHAZA.

    La alternativa —ignorar el campo y servir el de siempre— es la peor de las tres
    posibles: el cliente cree que su query fue al espacio del inquilino, la respuesta
    llega con datos del compartido, y no hay ninguna señal de que se sustituyó nada.
    Un 409 es ruidoso y reparable; una sustitución silenciosa es una fuga de tenencia
    que sólo se descubre auditando.

    Servirlo de verdad es F-B (un adjunto por warehouse), y NO cabe en este proceso
    tal cual: `ATTACH` es de la INSTANCIA de DuckDB, no de la conexión —medido en el
    pool de cursores de P1—, así que el alias `lake` no puede significar dos
    warehouses a la vez. F-B necesita una instancia por inquilino, con su propio
    pool y su propia evicción; es su propia fase, no una línea aquí.
    """
    if not pedido:
        return
    servido = engine.warehouse
    if pedido != servido:
        raise HTTPException(status_code=409, detail={
            "error_type": "warehouse_no_servido",
            "message": (
                f"este proceso sirve el warehouse '{servido}'; se pidió '{pedido}'. "
                "El enrutado por inquilino (un adjunto por warehouse) es F-B y todavía "
                "no está: se rechaza en vez de servir el compartido, que sería una "
                "sustitución silenciosa."
            ),
            "warehouse_servido": servido,
            "warehouse_pedido": pedido,
        })


class QueryRequest(BaseModel):
    sql: str = Field(..., min_length=1)
    format: Literal["json", "arrow"] = "json"
    max_rows: int | None = Field(default=None, ge=1)
    allow_writes: bool = False
    # ── ⭐ P2 · El warehouse del INQUILINO ───────────────────────────────────────
    #
    # Ausente = «el que este proceso sirve», que es el comportamiento de siempre.
    # Presente y DISTINTO = 409, nunca una sustitución silenciosa (ver `_exige_warehouse`).
    #
    # Que el campo exista y se compruebe es la mitad de P2 que no puede esperar a
    # F-B: sin él, el día que Node empiece a resolver el inquilino, duck-server
    # ignoraría el dato —Pydantic descarta los campos que no conoce— y seguiría
    # sirviendo el warehouse compartido. Node creería estar aislando y no lo
    # estaría: una fuga de tenencia que no deja ni una línea de log.
    warehouse: str | None = None
    # F4.1 — namespace destino a asegurar (parent-first) antes de un CTAS. Solo se
    # honra en el write-path (allow_writes=true). El caller gobernado lo deriva de
    # la coordenada del dataset destino.
    ensure_namespace: str | None = None
    # F4.2 — destino de escritura AUTORIZADO fuera-de-banda por Node (FQN físico).
    # Si va, el DML DEBE escribir exactamente esa tabla (deny-by-default de
    # tenencia); un target distinto → 403. Requerido en modo estricto
    # (DUCK_REQUIRE_WRITE_TARGET).
    write_target: str | None = None
    # Read-shadow (F1.1): {pg_rows:int, pg_cols:[str], label?:str}. Si va,
    # logueamos el diff PG↔DuckDB aquí (Railway) tras ejecutar. No altera nada.
    shadow: dict | None = None
    # ── M2c · LA REBANADA AUTORIZADA ────────────────────────────────────────────
    # `{nombre lógico en minúsculas: "catalogo.esquema.tabla_fisica"}` — el mapa que
    # la puerta YA construye (`buildWarehouseCatalog`) y que hasta ahora sólo usaba
    # para sustituir nombres con expresiones regulares antes de enviar.
    #
    # Mandándolo, la resolución pasa a ser ESTRUCTURAL: el motor descubre las tablas
    # en su propio AST —no las adivina un escáner tras `FROM`/`JOIN`— y **lo que no
    # está en la rebanada no se reescribe y se DELATA**. Deny-by-default por
    # construcción: hoy un escáner puede no ver una tabla y dejarla pasar entera.
    #
    # Opcional y en SOMBRA por defecto: sin `resolve_mode='enforce'` se compara con lo
    # que mandó Node y se LOGuea el diff, sin alterar lo que se ejecuta.
    catalog_slice: dict | None = None
    resolve_mode: Literal["shadow", "enforce"] = "shadow"
    # ⭐ El SQL con los nombres LÓGICOS, tal cual lo escribió el usuario.
    #
    # Sin esto la sombra medía lo que no es: Node manda `sql` YA CUALIFICADO, así que
    # el AST resolvía algo que ya era físico —un no-op— y salía idéntico siempre. Eso
    # prueba que el round-trip no corrompe, pero NO que el AST resuelva nombres
    # lógicos como lo hace el texto, que es justo lo que el flip necesita.
    #
    # Con `logical_sql`, la comparación pasa a ser la correcta:
    #     AST(lógico, rebanada)   vs   el `sql` que Node cualificó por texto
    logical_sql: str | None = None


@router.post("/query")
async def post_query(
    body: QueryRequest,
    request: Request,
    principal: Principal = Depends(require_principal),
) -> Response:
    engine = _engine(request)
    settings = request.app.state.settings
    # ⭐ P2 · Antes de mirar el SQL siquiera: si la petición es para otro inquilino,
    # este proceso no es quien la sirve. Se comprueba lo PRIMERO para que ninguna
    # ruta de salida —ni un error de parseo, ni el guard de escritura— pueda
    # devolver algo leído del warehouse equivocado.
    _exige_warehouse(engine, body.warehouse)

    sql = body.sql.strip().rstrip(";").strip()
    if ";" in sql:
        raise HTTPException(status_code=400, detail="multiple_statements_not_allowed")
    # Clasificación ROBUSTA (no primer-keyword): pela EXPLAIN/ANALYZE + CTEs para
    # que `WITH … INSERT …` y `EXPLAIN ANALYZE INSERT …` NO se cuelen como lectura.
    # ── M2b · DECIDE EL PARSER DEL MOTOR ────────────────────────────────────────
    #
    # La autoridad pasa a ser el parser que va a ejecutar la sentencia. Es la única
    # que no puede divergir del ejecutor, y el diferencial en frío lo respalda: sobre
    # 109 formas en la frontera con verdad conocida, el parser acierta 101/101 y la
    # heurística 98/101 (`scripts/shadow_differential.py`).
    #
    # La heurística NO se borra: baja a **verificador que falla cerrado**. Si ella dice
    # «escritura» y el parser «lectura», gana el NO — dos opiniones discordantes sobre
    # si algo escribe no se resuelven a favor de ejecutar. Convierte «dos parsers que
    # deben coincidir» —una carrera que se pierde tarde o temprano— en «una autoridad
    # más un guardián que se cierra cuando no entiende».
    #
    # Y los papeles de la sombra se INVIERTEN: ahora se anota cuánto se aparta la
    # heurística de quien manda, para detectar una regresión del parser.
    heuristica = "read" if is_read_only(sql) else "write"
    try:
        diagnostico = engine.diagnosticar(sql)
    except Exception as err:  # noqa: BLE001 — si el parser no contesta, fail-closed
        logger.warning("[m2] el parser no pudo clasificar (fail-closed a write): %s", err)
        diagnostico = "write"

    del_parser = "read" if diagnostico == "read" else "write"
    # La conjunción es deliberada: hace falta que AMBOS digan lectura.
    is_read = del_parser == "read" and heuristica == "read"

    try:
        engine.anotar_sombra(heuristica, diagnostico, sql)
        if del_parser != heuristica and diagnostico != "no_parsea":
            logger.info(
                "[m2-divergencia] %s",
                json.dumps({
                    "manda_parser": del_parser,
                    "heuristica": heuristica,
                    "efecto": "bloqueado por el verificador" if heuristica == "write" else "el parser lo bloquea",
                    "ws": principal.workspace_id,
                    "sql": sql[:200],
                }),
            )
    except Exception as err:  # noqa: BLE001 — la anotación jamás tumba una query
        logger.warning("[m2] fallo al anotar la divergencia (ignorado): %s", err)

    if not body.allow_writes and not is_read:
        raise HTTPException(
            status_code=400,
            detail=(
                f"write_blocked: el verbo '{_first_keyword(sql)}' no es de lectura; "
                "usa allow_writes=true para DML (camino gobernado, F4)"
            ),
        )

    # ── WRITE path (F4.1/F4.2) — DML/DDL gobernado. Solo con allow_writes=true.
    #    Gobernanza real (RLS/purpose/tenencia) aguas arriba en Node; aquí el
    #    ejecutor + la DEFENSA-EN-PROFUNDIDAD de tenencia (deny-by-default del
    #    destino): con la god-key R2 compartida el object store no aísla tenants,
    #    así que el DML solo puede escribir la tabla que Node autorizó fuera-de-banda.
    if body.allow_writes and not is_read:
        if body.write_target:
            if not write_target_matches(sql, body.write_target):
                raise HTTPException(status_code=403, detail={
                    "error_type": "write_target_mismatch",
                    "message": "el DML no escribe la tabla autorizada (deny-by-default de tenencia)",
                    "authorized": body.write_target,
                    "target": extract_write_target(sql),
                })
        elif settings.duck_require_write_target:
            raise HTTPException(status_code=403, detail={
                "error_type": "write_target_required",
                "message": "falta write_target (destino autorizado) — requerido en modo estricto",
                "verb": _first_keyword(sql),
            })
        try:
            result = await asyncio.to_thread(
                engine.execute_write,
                sql,
                body.ensure_namespace,
                settings.duck_write_max_retries,
                settings.duck_write_retry_base_ms,
            )
        except Exception as err:  # noqa: BLE001
            logger.info("write failed: %s", err)
            raise _as_http(err) from err
        payload = {
            "write": True,
            "rows_affected": result.get("rows_affected"),
            "workspace_id": principal.workspace_id,
        }
        return Response(content=json.dumps(payload, default=str), media_type="application/json")

    # ── M2c · RESOLUCIÓN ESTRUCTURAL (sombra por defecto) ───────────────────────
    #
    # Node lleva enviando el SQL ya pre-cualificado con expresiones regulares que
    # buscan tablas tras `FROM`/`JOIN`. Eso tiene un punto ciego demostrable: no ve la
    # tabla de un `PIVOT`, y en general no ve lo que no case el patrón. El AST del
    # motor las descubre TODAS, y lo que no está en la rebanada autorizada se delata.
    #
    # En sombra se compara y se LOGuea; con `resolve_mode='enforce'` manda el AST.
    # ⚠️ M5 · N5 — `is not None`, NO truthiness. Una rebanada VACÍA significa «nada
    # autorizado», no «no compruebes». La diferencia se volvió alcanzable con N5: una
    # lectura que sólo toca `information_schema` no tiene tablas base, así que llegaba
    # con `{}` y **se saltaba el resolutor entero**. Con `{}` explícito, una tabla real
    # colada en esa query se delata en vez de pasar.
    if body.catalog_slice is not None:
        try:
            # ⭐ M5 · N4 — QUÉ SE RESUELVE, y por qué NO es lo mismo en sombra que en
            # enforce. Aquí ponía `entrada = body.logical_sql or sql` para los dos
            # modos, y en enforce eso resultó ser un DEFECTO VIVO:
            #
            #   · en SOMBRA se compara, así que hay que resolver el LÓGICO — si no, se
            #     mediría un no-op (la lección de M2c).
            #   · en ENFORCE se EJECUTA lo resuelto, así que hay que resolver **el SQL
            #     que va a ejecutarse**. Y no son el mismo texto cuando el plan expandió
            #     una VISTA: `sql` lleva la vista como CTE con sus tablas base dentro,
            #     mientras el lógico sólo dice el nombre de la vista.
            #
            # Consecuencias medidas del error (2026-08-01, contra producción):
            #   ① toda lectura de una vista daba 403 `tabla_no_autorizada` — el nombre
            #      de la vista NUNCA está en la rebanada, que son sus tablas base;
            #   ② y de haber estado, se habría ejecutado el lógico resuelto, o sea
            #      **sin la expansión**: la vista no existe físicamente;
            #   ③ peor como gobernanza: resolver el lógico deja las tablas de DENTRO
            #      del cuerpo de la vista **sin comprobar**, que es justo lo que la
            #      rebanada existe para comprobar (F4a).
            en_enforce = body.resolve_mode == "enforce"
            entrada = sql if en_enforce else (body.logical_sql or sql)

            # ── M3 · F1 · EL CATÁLOGO DEL MOTOR NO CONTESTA PREGUNTAS ───────────
            #
            # La rebanada gobierna las TABLAS. No gobernaba los constructos de
            # catálogo, porque no son nodos `BASE_TABLE` — y el motor no sabe filtrar
            # por tenencia. Medido en vivo con `enforce` puesto: una lectura legítima
            # con `(SHOW ALL TABLES)` dentro devolvía las 144 tablas del lago, de
            # todos los workspaces. Ver `sqlast.refs_de_catalogo`.
            #
            # Va ANTES de resolver: si la sentencia pregunta por el catálogo, no hay
            # nada que resolver.
            prohibidas = await asyncio.to_thread(engine.inspeccionar_catalogo, entrada)
            if prohibidas:
                if body.resolve_mode == "enforce":
                    raise HTTPException(status_code=403, detail={
                        "error_type": "catalogo_no_autorizado",
                        "message": (
                            "la query le pregunta al catálogo del motor, que no sabe de quién "
                            "es cada tabla. Las preguntas de catálogo las contesta el Warehouse "
                            "(SHOW / DESCRIBE / information_schema)"
                        ),
                        "constructos": prohibidas,
                    })
                logger.info("[m3-catalogo] %s", json.dumps({
                    "modo": body.resolve_mode,
                    "constructos": prohibidas,
                    "ws": principal.workspace_id,
                    "sql": entrada[:180],
                }))

            resuelto, sin_resolver, testigo = await asyncio.to_thread(
                engine.resolver, entrada, body.catalog_slice
            )
            if sin_resolver and body.resolve_mode == "enforce":
                raise HTTPException(status_code=403, detail={
                    "error_type": "tabla_no_autorizada",
                    "message": "la query referencia tablas que no están en la rebanada autorizada",
                    "tablas": sin_resolver,
                })
            # Contra el TESTIGO (la entrada re-impresa por el motor), no contra el
            # texto crudo: si no, `count(*)` vs `count_star()` contaría como diff.
            # El patrón de comparación depende de qué se resolvió:
            #   · con `logical_sql` → contra lo que Node cualificó (el `sql`), pasado
            #     por la MISMA impresora para que lo cosmético no cuente;
            #   · sin él → contra el testigo (la propia entrada re-impresa).
            #
            # ⚠️ P1 · el testigo llega DEVUELTO por `resolver()`. Antes se leía de
            # `engine.ultimo_testigo`, estado compartido del motor: con una query a la
            # vez daba igual, con el pool de cursores otra petición se cuela entre la
            # llamada y esta línea y la sombra compara contra un testigo ajeno.
            if body.logical_sql and not en_enforce:
                patron = await asyncio.to_thread(engine.reimprimir, sql)
            else:
                # En enforce la entrada YA es `sql`, así que el testigo (esa misma
                # entrada re-impresa) es el patrón correcto.
                patron = testigo
            mismo = (
                resuelto is not None
                and _normaliza(resuelto) == _normaliza(patron or sql)
            )
            engine.anotar_resolucion(
                iguales=mismo, sin_resolver=sin_resolver,
                sin_ast=resuelto is None, node_sql=sql, ast_sql=resuelto,
            )
            if resuelto is not None:
                if not mismo:
                    logger.info("[m2c-resolucion] %s", json.dumps({
                        "modo": body.resolve_mode,
                        "sin_resolver": sin_resolver,
                        "node": sql[:180],
                        "ast": resuelto[:180],
                        "ws": principal.workspace_id,
                    }))
                if body.resolve_mode == "enforce":
                    sql = resuelto
        except HTTPException:
            raise
        except Exception as err:  # noqa: BLE001 — en sombra JAMÁS tumba una query
            if body.resolve_mode == "enforce":
                raise _as_http(err) from err
            logger.warning("[m2c-resolucion] fallo (ignorado en sombra): %s", err)

    cap = min(body.max_rows or settings.max_query_rows, settings.max_query_rows)

    # Formato arrow (canónico para Junction/consumidores Arrow): tabla cruda.
    if body.format == "arrow":
        try:
            table = await asyncio.to_thread(engine.query_arrow, sql)
        except Exception as err:  # noqa: BLE001
            logger.info("query failed (arrow): %s", err)
            raise _as_http(err) from err
        truncated = table.num_rows > cap
        if truncated:
            table = table.slice(0, cap)
        return Response(
            content=table_to_ipc(table),
            media_type="application/vnd.apache.arrow.stream",
            headers={"X-Row-Count": str(table.num_rows), "X-Truncated": str(truncated).lower()},
        )

    # Formato json TIPADO (el que consume la route Node → envelope).
    try:
        columns, rows, total, truncated = await asyncio.to_thread(engine.query_typed, sql, cap)
    except Exception as err:  # noqa: BLE001
        logger.info("query failed (json): %s", err)
        raise _as_http(err) from err

    # Read-shadow: diffea contra el conteo/columnas PG que mandó Node y LOGuea
    # aquí (Railway). Compara las filas DEVUELTAS (ambos capados por el mismo
    # límite del editor), no `total` (evita falso-diff cuando hay auto-LIMIT).
    if body.shadow:
        pg_rows = body.shadow.get("pg_rows")
        pg_cols = body.shadow.get("pg_cols") or []
        # Excluye las columnas de identidad reservadas (__row_index/__row_id/
        # __created_at): son artefactos del storage Iceberg que el shim PG no
        # proyecta, no columnas de negocio → si no, todo SELECT * daría ok:false.
        duck_cols = [c["name"] for c in columns if not c["name"].startswith("__")]
        only_duck = [c for c in duck_cols if c not in pg_cols]
        only_pg = [c for c in pg_cols if c not in duck_cols]
        duck_returned = len(rows)
        delta = (duck_returned - pg_rows) if isinstance(pg_rows, int) else None
        ok = delta == 0 and not only_duck and not only_pg
        logger.info(
            "[shadow] %s",
            json.dumps({
                "label": body.shadow.get("label"),
                "ok": ok,
                "ws": principal.workspace_id,
                "pg_rows": pg_rows,
                "duck_rows": duck_returned,
                "delta": delta,
                "cols_only_duck": only_duck,
                "cols_only_pg": only_pg,
                "sql": sql[:200],
            }),
        )

    payload = {
        "columns": columns,           # [{name, type(BASE_TYPE lógico), nullable}]
        "rows": rows,                 # int64/decimal/binary como string (precisión)
        "row_count": len(rows),
        "total_rows": total,
        "truncated": truncated,
        "workspace_id": principal.workspace_id,
    }
    return Response(
        content=json.dumps(payload, default=str),
        media_type="application/json",
        headers={"X-Row-Count": str(len(rows)), "X-Truncated": str(truncated).lower()},
    )


@router.get("/shadow")
async def get_shadow(request: Request, principal: Principal = Depends(require_principal)) -> dict:
    """M2a · El veredicto acumulado de la sombra — el gate de M2b, consultable.

    `total` sentencias clasificadas por ambos · `discrepancias` y su desglose:
      · `escritura_colada`  — la heurística la daba por lectura y el parser dice que
        escribe. Es la clase GRAVE: un bypass write-as-read.
      · `lectura_rechazada` — la heurística la rechazaba y era una lectura. Capacidad
        perdida, no riesgo.
    `muestras` guarda hasta 25 SQL distintas de las que discreparon, truncadas.

    Volátil: se reinicia con el proceso. Es la cuenta del canary, no una auditoría.
    """
    engine = _engine(request)
    return {
        # Quién decide read/write. Tras M2b: el PARSER, con la heurística de
        # verificador que falla cerrado.
        "m2a_sombra": engine.sombra(),
        "decide": "parser (M2b) · heuristica como verificador fail-closed",
        # Si el AST puede sustituir a la pre-cualificación por texto. Gobierna el
        # flip de M2c a `enforce`, y con él el borrado de sql-parse.ts.
        "m2c_resolucion": engine.sombra_resolucion(),
        "resuelve": "el AST del motor (M2c enforce) · Node DESCUBRE y autoriza",
        # ⚠️ En `enforce`, `difieren` cambia de significado: ya no es «discrepan dos
        # resoluciones» sino «el AST hizo trabajo» — Node manda el SQL LÓGICO y el
        # resuelto lógicamente difiere. Lo que sigue significando lo mismo, y es lo
        # que hay que vigilar, es `sin_resolver` (403) y `sin_ast` (cobertura).
        "nota_difieren": "en enforce, `difieren` = el AST resolvio; vigila sin_resolver y sin_ast",
    }


@router.get("/tables")
async def get_tables(request: Request, principal: Principal = Depends(require_principal)) -> dict:
    engine = _engine(request)
    tables = await asyncio.to_thread(engine.list_tables)
    return {"catalog": engine.alias, "count": len(tables), "tables": tables}


@router.get("/config")
async def get_config(request: Request, principal: Principal = Depends(require_principal)) -> dict:
    """MODE auto-descriptivo (no-secreto) — espeja ml-runner /lakehouse/config."""
    engine = _engine(request)
    settings = request.app.state.settings
    schemas = await asyncio.to_thread(engine.list_schemas)
    return {
        "engine": "duckdb",
        "service_version": __version__,
        "duckdb_version": engine.duckdb_version,
        "catalog_alias": engine.alias,
        "warehouse": settings.lakehouse_rest_warehouse,
        "rest_host": re.sub(r"^https?://", "", settings.lakehouse_rest_uri),
        "schemas": schemas,
        "auth_mode": "jwt" if settings.duck_jwt_secret else ("token" if settings.duck_server_token else "open"),
        "credential_vending": "off",
        "access_delegation_mode": "none",
        "note": "vending Lakekeeper→DuckDB roto (#792) → creds R2 estáticas interim (§7.2)",
    }
