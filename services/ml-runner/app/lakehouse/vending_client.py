"""P4-bis · F3 · El escritor PIDE la llave en vez de llevarla.

Approach: docs/architecture/storage-vending-p4bis-approach.md §6·F3

── QUÉ CAMBIA ────────────────────────────────────────────────────────────────
Hasta aquí `warehouse-writer` llevaba en su entorno una llave de R2 con permiso
de escritura sobre **todo el bucket** — es decir, sobre el dato de todas las
organizaciones. Ahora la pide a la puerta, que decide con `TABLE_WRITE_DATA` y
la entrega **acotada al espacio de esa organización** y con caducidad.

Es el patrón de la *token vending machine* de AWS: el proceso que sirve a un
inquilino no sostiene una credencial duradera.

── POR QUÉ ESTO NO AÑADE LATENCIA ────────────────────────────────────────────
Porque la puerta acuña **firmando en proceso** (medido: 0,94 ms) y porque aquí se
cachea por (dataset, modo) hasta 60 s antes de caducar. Una ingesta que escribe
cien veces la misma tabla pide la llave **una vez**.

── ⚠️ FALLO ABIERTO, A PROPÓSITO ─────────────────────────────────────────────
Si la puerta no contesta, esto devuelve `None` y el llamante **cae a la llave del
entorno**. Es transitorio y es deliberado: durante la migración, un writer que
deja de escribir porque Carbon tuvo un hipo sería peor que uno que escribe con la
llave vieja. Cuando F5 retire esa llave del entorno, el fallback desaparece solo
— no habrá a qué caer, y entonces el fallo será cerrado sin escribir una línea.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from typing import Any

import httpx

logger = logging.getLogger(__name__)

# (dataset_id, mode) → (credencial, epoch de caducidad efectiva)
_cache: dict[tuple[str, str], tuple[dict[str, str], float]] = {}
_lock = threading.Lock()
_token: tuple[str, float] | None = None


def _keycloak_token() -> str | None:
    """El token con el que el escritor se identifica ante la puerta.

    Es el MISMO que ya usa contra Lakekeeper (`LAKEHOUSE_CATALOG_CREDENTIAL`), y
    por eso no hay identidad nueva que crear ni repartir: el `client_id` de
    Keycloak ES el `principal_id` de la cadena de privilegios, así que los grants
    que ya existen deciden aquí sin tocar nada.
    """
    global _token
    now = time.time()
    if _token and _token[1] > now:
        return _token[0]

    uri = os.environ.get("LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI")
    cred = os.environ.get("LAKEHOUSE_CATALOG_CREDENTIAL", "")
    if not uri or ":" not in cred:
        return None
    client_id, _, client_secret = cred.partition(":")
    try:
        r = httpx.post(
            uri,
            data={
                "grant_type": "client_credentials",
                "client_id": client_id,
                "client_secret": client_secret,
                "scope": os.environ.get("LAKEHOUSE_CATALOG_SCOPE", "openid"),
            },
            timeout=10.0,
        )
        r.raise_for_status()
        body = r.json()
    except Exception as err:  # noqa: BLE001 — ver la cabecera: fallo abierto
        logger.warning("vending: no se pudo obtener token de Keycloak: %s", err)
        return None

    access = body.get("access_token")
    if not access:
        return None
    # 60 s de margen: un token que caduca en vuelo da un 401 que parece un
    # problema de permisos y no lo es.
    _token = (access, now + max(60, int(body.get("expires_in", 300))) - 60)
    return access


def fetch_storage_credential(dataset_id: str, mode: str = "write") -> dict[str, str] | None:
    """La credencial de almacenamiento para este dataset, o `None`.

    `None` significa **«sigue con lo que tenías»**, no «no tienes permiso»: la
    puerta niega con un 403 explícito, y eso también devuelve `None` pero deja un
    aviso en el log. Los dos casos caen al entorno mientras exista la llave vieja.
    """
    base = (os.environ.get("CARBON_API_URL") or "").rstrip("/")
    if not base:
        return None  # este despliegue no pide llaves todavía

    clave = (dataset_id, mode)
    now = time.time()
    with _lock:
        hit = _cache.get(clave)
        if hit and hit[1] > now:
            return hit[0]

    token = _keycloak_token()
    if not token:
        return None

    try:
        r = httpx.post(
            f"{base}/api/storage/credential",
            json={"datasetId": dataset_id, "mode": mode},
            headers={"authorization": f"Bearer {token}"},
            timeout=10.0,
        )
    except Exception as err:  # noqa: BLE001
        logger.warning("vending: la puerta no contesta (%s) — se usa la llave del entorno", err)
        return None

    if r.status_code == 403:
        # ⚠️ Esto NO es un fallo de red: es la puerta diciendo que no. Se avisa
        # distinto porque el día que se retire la llave del entorno, este caso
        # deja de escribir — y hay que poder verlo venir en los logs de hoy.
        logger.warning(
            "vending: DENEGADA para dataset=%s mode=%s (%s). Cuando se retire la "
            "llave del entorno, esta escritura fallará.",
            dataset_id, mode, r.text[:200],
        )
        return None
    if r.status_code >= 400:
        logger.warning("vending: la puerta respondió %s — se usa la llave del entorno", r.status_code)
        return None

    body: dict[str, Any] = r.json()
    cred = {
        "s3.access-key-id": body["accessKeyId"],
        "s3.secret-access-key": body["secretAccessKey"],
        "s3.session-token": body["sessionToken"],
    }
    # `expiresAt` viene en epoch ms; se renueva 60 s antes para no usar una
    # credencial que caduca a mitad de una subida multiparte.
    exp = float(body.get("expiresAt", 0)) / 1000.0
    with _lock:
        _cache[clave] = (cred, max(now + 60, exp - 60))
    logger.info(
        "vending: credencial acotada a %s (%s) para dataset=%s",
        body.get("scopePrefix"), body.get("scopeKind"), dataset_id,
    )
    return cred


def reset_cache() -> None:
    """Para los tests y para un cambio de credencial en caliente."""
    global _token
    with _lock:
        _cache.clear()
    _token = None
