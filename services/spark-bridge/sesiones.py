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
# B8 · el AuthManager pluggable (Iceberg ≥ 1.9). Configurable por si cambia el
# artefacto, pero el valor por defecto es el que va con el JAR del CR.
AUTH_MANAGER = os.environ.get(
    "CATALOG_AUTH_MANAGER", "com.dremio.iceberg.authmgr.oauth2.OAuth2Manager"
)

# ⭐ P·5·b · el namespace que la sesión adopta al nacer. Vacío = no se fija (el
# comportamiento de antes).
#
# ⚠️ **CORRECCIÓN (mismo día): esto NO es «el mismo que `LAKEHOUSE_NAMESPACE`».** Son
# dos defaults distintos y confundirlos fue un error de encuadre:
#
#   · `LAKEHOUSE_NAMESPACE` (Node) → **COLOCACIÓN**: dónde nace un dataset sin coordenada.
#   · `DEFAULT_NAMESPACE` (aquí)   → **RESOLUCIÓN**: qué significa un nombre pelado al leer.
#
# Databricks también los separa. La regla dura es sólo una: el de RESOLUCIÓN tiene que
# ser donde están las tablas de quien pregunta.
#
# ⚠️⚠️ Y por eso este valor GLOBAL es **transitorio**: vale mientras haya un solo
# inquilino con datos. La forma correcta es **por workspace** —como el *workspace default
# catalog* de Databricks—, y el sitio ya existe: este pool crea una sesión por inquilino
# y recibe su `workspace_id`. Declarado en `carbon-sql-contract.ts::NAMESPACE_POR_DEFECTO`
# para que no se fosilice como constante.
DEFAULT_NAMESPACE = os.environ.get("DEFAULT_NAMESPACE", "").strip()
MAX_SESIONES = int(os.environ.get("MAX_SESIONES", "8"))
INACTIVIDAD_S = float(os.environ.get("INACTIVIDAD_S", "1800"))  # 30 min


@dataclass
class Entrada:
    spark: Any
    prefijo: str
    ultimo_uso: float
    creada_ms: float
    # ⭐ El namespace de resolución con el que está la sesión AHORA. Se guarda para no
    # re-emitir el `USE` en cada petición —sería un viaje de más por query— y para
    # detectar cuándo el inquilino ha cambiado su default.
    namespace: str = ""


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
        # ⭐⭐ B8 · CUÁNTAS VECES SE TIRÓ UNA SESIÓN VIVA POR UN FALLO DE AUTH.
        #
        # No es una métrica decorativa: es la ÚNICA forma de distinguir «el
        # AuthManager renovó» de «la red de seguridad lo tapó». Las dos devuelven
        # el resultado correcto al usuario, así que sin este contador un sistema
        # que se cae y se levanta cada cinco minutos aprueba igual que uno sano.
        #
        # El primer gate de B8 lo dedujo del TIEMPO de la query, y por poco da un
        # veredicto equivocado: 4.879 ms no era una sesión nueva (≈8.000 ms), era
        # una sesión caliente con la metadata Iceberg fría. Un umbral de tiempo es
        # una inferencia; esto es un hecho.
        self._recreaciones = 0

    # ── construcción ────────────────────────────────────────────────────────
    def _crear(self, prefijo: str, ns: str = ""):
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

        # ── ⭐⭐ B8 · EL AUTH MANAGER, y por qué NO el OAuth2 nativo de Iceberg ──
        #
        # El nativo NO RENUEVA el token, y eso dejaba la sesión inservible a los
        # **5 minutos** (medido: `expires_in: 300`). Toda operación —incluido
        # `SHOW NAMESPACES`— devolvía `NotAuthorizedException`, y la sesión seguía
        # viva en el LRU porque el pool sólo mira INACTIVIDAD, no validez.
        #
        # No es un fallo de configuración nuestro: es el issue **apache/iceberg
        # #12363**, con este mismo stack (Spark + Lakekeeper + Keycloak + 5 min),
        # **cerrado como «not planned»**. El reportante añade el dato que decide:
        # *«a similar setup on Trino works correctly»* — el hueco es de Spark.
        #
        # Y hay dos razones más para no parchear el nativo:
        #   · su endpoint OAuth2 está **DEPRECADO** desde Iceberg (Java) 1.6.0 y
        #     **se elimina en Iceberg 2.0**;
        #   · falla con proveedores de identidad externos por no cumplir el
        #     estándar OAuth2 — que es exactamente nuestro caso (Keycloak).
        #
        # ⇒ Se usa el **AuthManager pluggable** (API de Iceberg ≥ 1.9; aquí 1.11.0)
        # con la implementación de Dremio, que refresca EN SEGUNDO PLANO. El JAR
        # entra por `--packages` en el CR `carbon-connect`.
        #
        # ⛔ Se descartó habilitar `token-exchange` en Keycloak: arreglaría hoy el
        # mecanismo que Iceberg retira mañana. Y se descartó subir el TTL: 5 min no
        # es el problema —OAuth2 recomienda tokens cortos PORQUE el cliente
        # renueva—, y alargarlos empeora lo que ya está anotado como deuda
        # («secretos por rotar»).
        cid, _, csec = CATALOG_CREDENTIAL.partition(":")
        c.set(f"spark.sql.catalog.{n}.rest.auth.type", AUTH_MANAGER)
        c.set(f"spark.sql.catalog.{n}.rest.auth.oauth2.token-endpoint", CATALOG_OAUTH_URI)
        c.set(f"spark.sql.catalog.{n}.rest.auth.oauth2.client-id", cid)
        c.set(f"spark.sql.catalog.{n}.rest.auth.oauth2.client-secret", csec)
        c.set(f"spark.sql.catalog.{n}.rest.auth.oauth2.scope", "openid")
        # ⚠️ El `idle-timeout` por defecto es **PT30S**: el agente de refresco se
        # duerme a los 30 s sin uso. Nuestras sesiones viven ociosas hasta
        # `INACTIVIDAD_S` (30 min) — un editor SQL pasa minutos sin lanzar nada—,
        # así que se alinea con la ventana REAL del pool en vez de confiar en que
        # el agente se despierte a tiempo. Dos relojes distintos para la misma
        # sesión es cómo se cuelan los fallos que sólo pasan «a veces».
        c.set(f"spark.sql.catalog.{n}.rest.auth.oauth2.token-refresh.idle-timeout", f"PT{int(INACTIVIDAD_S)}S")
        c.set(f"spark.sql.catalog.{n}.header.X-Iceberg-Access-Delegation", "vended-credentials")
        c.set(f"spark.sql.catalog.{n}.io-impl", "org.apache.iceberg.aws.s3.S3FileIO")
        c.set("spark.sql.defaultCatalog", n)

        # ── ⭐⭐ P·5·b · EL NAMESPACE POR DEFECTO DE LA SESIÓN ──────────────
        #
        # Medido en B9 (`scripts/bridge/b9-use-namespace.ts`): una sesión nace con
        # `current_schema()` **VACÍO**. Ésa —y no una carencia del motor— es la causa de
        # que `FROM diets` diera `UnresolvedRelation`, y por tanto la razón de que el
        # plan de lectura antepusiera un **prólogo de CTEs** cualificando cada tabla.
        #
        # Ese prólogo salió caro: es el origen de tres de los seis fallos de dialecto de
        # la semana, y en P·6 se midió que su CTE homónima **hacía imposible el único
        # rodeo seguro** del corruptor del `DELETE`.
        #
        # B9 probó las tres propiedades que hacen viable la alternativa: `USE` se
        # acepta, **persiste entre peticiones HTTP** (el pool las reutiliza) y el nombre
        # pelado resuelve **sin regresión** de la coordenada completa.
        #
        # ⚠️ Va en `try`: si el namespace no existe para el prefijo de este inquilino,
        # **la sesión tiene que nacer igual**. Sin la red, un inquilino sin ese namespace
        # se quedaría sin poder consultar nada — cambiaríamos un prólogo incómodo por
        # una caída. Y se DICE, porque una sesión sin namespace por defecto se comporta
        # distinto y eso no puede ser invisible.
        if ns:
            self._usar(spark, ns, prefijo)

        return spark, (time.perf_counter() - t0) * 1000.0

    def _usar(self, spark: Any, ns: str, prefijo: str) -> None:
        """Fija el namespace de resolución de una sesión.

        ⚠️ **Nunca propaga**: si el namespace no existe para el prefijo de este
        inquilino, la sesión tiene que seguir sirviendo — un default de comodidad no
        puede convertirse en una caída. Y se DICE, porque una sesión sin él resuelve
        los nombres pelados de otra manera y eso no puede ser invisible.
        """
        try:
            spark.sql(f"USE {ns}")
        except BaseException as e:  # noqa: BLE001
            print(
                f"[p5b] la sesión se queda SIN namespace de resolución · prefijo={prefijo} "
                f"· ns={ns} · {type(e).__name__}",
                flush=True,
            )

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

    def obtener(self, workspace_id: str, prefijo: str, namespace: str = ""):
        ahora = time.monotonic()
        ns = namespace or DEFAULT_NAMESPACE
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
                    # ⭐ El namespace es estado MUTABLE de la sesión, no config de
                    # catálogo: si cambió, se re-emite el `USE` y ya está. Tirar la
                    # sesión costaría el 47× de una fría por un ajuste que se arregla
                    # con una sentencia — y el prefijo, que sí es identidad, ya se ha
                    # comprobado arriba.
                    if ns and e.namespace != ns:
                        self._usar(e.spark, ns, prefijo)
                        e.namespace = ns
                    return e.spark

            spark, ms = self._crear(prefijo, ns)
            self._e[workspace_id] = Entrada(spark=spark, prefijo=prefijo, namespace=ns, ultimo_uso=ahora, creada_ms=ms)
            self._e.move_to_end(workspace_id)
            self._podar(ahora)
            return spark

    def invalidar(self, workspace_id: str) -> bool:
        """Tira la sesión de un inquilino. Devuelve si había alguna que tirar.

        ⭐⭐ B8 · LA RED DE SEGURIDAD, y es SEPARADA del AuthManager a propósito.

        El AuthManager cura la causa conocida (el token que no se renovaba). Esto
        cura la CLASE: **una sesión con estado que no se recupera de un fallo de
        autenticación es frágil por diseño**, venga el fallo de donde venga —un
        secreto rotado, el IdP reiniciado, un reloj desfasado, o el próximo bug del
        cliente. El pool caduca por INACTIVIDAD, que no tiene nada que ver con que
        la sesión siga siendo válida; hasta hoy, las dos cosas se confundían.

        ⚠️ Y el precio se paga a sabiendas: recrear cuesta el **47×** de la sesión
        fría (5.832 ms vs 125 ms). Por eso esto NO es un reintento de propósito
        general: se usa sólo ante un fallo de AUTENTICACIÓN y **una sola vez**. Si
        se reintentara todo, un error de SQL del usuario costaría 6 segundos.
        """
        with self._lock:
            e = self._e.pop(workspace_id, None)
            if e is None:
                return False
            self._cerrar(workspace_id, e)
            self._recreaciones += 1
            # ⚠️ Y se DICE. Una recuperación silenciosa es un sistema que se cae y
            # se levanta sin que nadie se entere: el usuario ve una query lenta y
            # nadie sabe por qué. El prefijo sí; el workspace-id no (no se reparte
            # el censo de inquilinos por un log).
            print(
                f"[b8] sesión invalidada por fallo de auth · prefijo={e.prefijo} "
                f"· recreaciones={self._recreaciones}",
                flush=True,
            )
            return True

    def estado(self) -> dict[str, Any]:
        ahora = time.monotonic()
        with self._lock:
            return {
                "vivas": len(self._e),
                "max": MAX_SESIONES,
                "inactividad_s": INACTIVIDAD_S,
                # B8 · lo que separa «renovó» de «se recuperó». Ver `invalidar`.
                "recreaciones_por_auth": self._recreaciones,
                # Se exponen los prefijos, NO los workspace-id: basta para operar
                # y no reparte el censo de inquilinos por un endpoint de salud.
                "sesiones": [
                    {"prefijo": e.prefijo, "ociosa_s": round(ahora - e.ultimo_uso, 1), "apertura_ms": round(e.creada_ms)}
                    for e in self._e.values()
                ],
            }


POOL = PoolSesiones()
