# services/spark-bridge/identidad.py
#
# ⭐ B2 · IDENTIDAD Y MULTI-TENENCIA del puente.
#
# ── LA CADENA, Y POR QUÉ ES COHERENTE CON LO YA DECIDIDO ─────────────────────
#
#   Vercel (token de la app)  ->  PUENTE valida y fija el inquilino
#                             ->  sesión de Spark POR INQUILINO (su prefijo)
#                             ->  la cara /api/iceberg  ->  Index autoriza
#
# El puente **valida el token y NO lo reenvía**: Spark se presenta ante la cara con
# su propia credencial. Eso es exactamente el *proxy de confianza* que decidió
# S5·1 (*«Index es la autoridad para lo que entra por la puerta»*), sin duplicar
# política en dos almacenes.
#
# ── ⭐ LA PROPIEDAD QUE HACE QUE ESTO NO DESCANSE SÓLO EN EL PUENTE ──────────
#
# La cara NO deduce el inquilino de quién llama: **el motor lo DECLARA** en el
# prefijo del catálogo (`w_<hex>`), Index comprueba que el principal tenga grants
# ahí, **y además verifica que la tabla no contradiga al prefijo declarado** — si
# lo contradice, niega.
#
# ⇒ Aunque al puente lo engañaran para declarar otro inquilino, **la comprobación
# cruzada de la cara sigue en pie**. El aislamiento tiene dos líneas, no una.
#
# ── DECISIÓN DEL OWNER (2026-08-09): token propio, firmado por la app ────────
#
# El Next.js **ya sabe** qué workspace tiene delante, así que acuña un token corto
# con `sub` y `workspaceId` y lo firma con un secreto compartido. El puente sólo
# verifica firma, caducidad y audiencia — **no consulta la base de datos**, que es
# lo que habría costado usar el JWT de Keycloak.
#
# ⚠️ El secreto es **simétrico**: quien lo tenga puede acuñar tokens para
# CUALQUIER inquilino. Por eso vive sólo en Vercel y en el puente, y por eso los
# tokens duran segundos, no horas.

from __future__ import annotations

import os
import time
from dataclasses import dataclass

import jwt  # PyJWT

SECRETO = os.environ.get("BRIDGE_JWT_SECRET", "")
AUDIENCIA = os.environ.get("BRIDGE_JWT_AUDIENCE", "carbon-bridge")
ALGORITMO = os.environ.get("BRIDGE_JWT_ALG", "HS256")
# Margen para desfase de reloj. 60 s es lo estándar; más sería alargar la vida
# útil de un token que se quiere corto a propósito.
DESFASE_S = 60


class IdentidadInvalida(Exception):
    """Un token que no vale. El mensaje se queda DENTRO: hacia fuera se responde
    401 sin explicar por qué, porque decirlo es ayudar a fabricar el siguiente."""


@dataclass(frozen=True)
class Llamante:
    sujeto: str
    workspace_id: str
    # ⭐ El namespace de RESOLUCIÓN del inquilino — qué significa un nombre PELADO.
    #
    # ⚠️ Viaja en el token, y eso NO contradice la regla del prefijo (que se DERIVA):
    # el prefijo lo pueden calcular las dos partes, así que transportarlo crearía un
    # segundo sitio donde equivocarse. El namespace vive en Index y **el puente no
    # tiene base de datos, a propósito** — no hay segunda fuente con la que divergir.
    #
    # Y no autoriza nada: sólo decide qué significa un nombre sin cualificar. La cara
    # sigue comprobando que la tabla no contradiga el prefijo declarado.
    namespace: str = ""

    @property
    def prefijo(self) -> str:
        """El prefijo del inquilino tal como lo espera la cara: `w_<uuid sin guiones>`
        (`lib/governance/catalog-tenant.ts::tenantPrefix`). Se deriva, no se
        transporta: un prefijo que viajara en el token sería un segundo lugar
        donde equivocarse."""
        return f"w_{self.workspace_id.replace('-', '').lower()}"


_RE_NS = __import__("re").compile(r"^[A-Za-z_][\w$]*\.[A-Za-z_][\w$]*$")


def _es_namespace(v: str) -> bool:
    """`catalogo.esquema`. Se valida porque este valor acaba en un `USE`."""
    return bool(_RE_NS.match(v))


def _es_uuid(v: str) -> bool:
    bare = v.replace("-", "").lower()
    return len(bare) == 32 and all(c in "0123456789abcdef" for c in bare)


def verificar(cabecera: str | None) -> Llamante:
    """`Authorization: Bearer <token>` → el llamante, o `IdentidadInvalida`.

    ⚠️ **Sin secreto configurado NO se degrada a «permitir»**: se rechaza todo. Un
    puente que se abre solo porque falta una variable de entorno es la forma más
    silenciosa de publicar el warehouse entero.
    """
    if not SECRETO:
        raise IdentidadInvalida("BRIDGE_JWT_SECRET sin configurar")
    if not cabecera or not cabecera.lower().startswith("bearer "):
        raise IdentidadInvalida("falta Authorization: Bearer")

    bruto = cabecera[7:].strip()
    try:
        carga = jwt.decode(
            bruto,
            SECRETO,
            algorithms=[ALGORITMO],  # lista CERRADA: sin esto, `alg: none` entra
            audience=AUDIENCIA,
            leeway=DESFASE_S,
            options={"require": ["exp", "sub", "aud"]},
        )
    except Exception as e:  # noqa: BLE001
        raise IdentidadInvalida(f"token rechazado: {type(e).__name__}") from e

    ws = str(carga.get("workspaceId") or "").strip()
    if not ws or not _es_uuid(ws):
        # Sin inquilino no se abre sesión. La cara tampoco autorizaría, pero
        # dejarlo llegar allí convertiría un error de contrato en un 403 confuso.
        raise IdentidadInvalida("workspaceId ausente o con forma inválida")

    # El `ns` es OPCIONAL: un token sin él es válido y la sesión cae al global. Así el
    # despliegue no tiene que ser simultáneo con el de Node — que es lo que permite
    # desplegar el puente primero y sin coordinar.
    ns = str(carga.get("ns") or "").strip()
    # Forma `catalogo.esquema`, validada aquí porque esto acaba en un `USE`. Lo que no
    # case se IGNORA (se cae al global) en vez de mandarse al motor.
    if ns and not _es_namespace(ns):
        ns = ""

    return Llamante(sujeto=str(carga["sub"]), workspace_id=ws, namespace=ns)


def acunar_para_pruebas(workspace_id: str, sujeto: str = "gate", ttl_s: int = 120) -> str:
    """Sólo para los gates. Existe aquí —y no copiado en el arnés— para que el
    token de prueba se firme EXACTAMENTE como el de producción: un arnés que
    fabrica su propio token acaba probando su propia idea del contrato."""
    ahora = int(time.time())
    return jwt.encode(
        {"sub": sujeto, "workspaceId": workspace_id, "aud": AUDIENCIA, "iat": ahora, "exp": ahora + ttl_s},
        SECRETO,
        algorithm=ALGORITMO,
    )
