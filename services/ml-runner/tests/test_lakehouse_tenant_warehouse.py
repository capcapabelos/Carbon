"""P3 · El warehouse del llamante — el espacio de la organización.

Lo que se fija aquí es casi todo NEGATIVO, y por un motivo concreto: si el
override del warehouse se pierde, **no falla nada**. La tabla nace en el espacio
compartido, la escritura devuelve 200 y todo parece correcto — hasta que alguien
audita dónde están los bytes de un cliente.

Y el segundo test es una regresión de verdad: al añadir este override se coló una
línea con la indentación equivocada que **se tragó el resto del bloque `rest`**,
dejando la configuración de auth (`token`, `credential`, `oauth2-server-uri`)
dentro del `if warehouse:`. Sin override, el escritor se habría quedado sin
credenciales contra Lakekeeper. Eso no puede volver a pasar en silencio.
"""

from __future__ import annotations

import pytest

from app.lakehouse.writer import catalog_config_from_env


ENV_REST = {
    "LAKEHOUSE_CATALOG_TYPE": "rest",
    "LAKEHOUSE_CATALOG_URI": "postgresql://ignorado",
    "LAKEHOUSE_WAREHOUSE": "lakehouse",
    "LAKEHOUSE_REST_URI": "https://catalogo.example/catalog",
    "LAKEHOUSE_REST_WAREHOUSE": "lakehouse",
    "LAKEHOUSE_S3_ENDPOINT": "https://r2.example",
    "LAKEHOUSE_S3_ACCESS_KEY_ID": "ak",
    "LAKEHOUSE_S3_SECRET_ACCESS_KEY": "sk",
    "LAKEHOUSE_CATALOG_CREDENTIAL": "cliente:secreto",
    "LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI": "https://kc.example/token",
}


@pytest.fixture()
def env_rest(monkeypatch):
    for k, v in ENV_REST.items():
        monkeypatch.setenv(k, v)


def test_sin_override_usa_el_del_entorno(env_rest):
    """El comportamiento de siempre: quien no tiene espacio propio va al compartido."""
    assert catalog_config_from_env()["warehouse"] == "lakehouse"


def test_el_warehouse_del_llamante_gana(env_rest):
    """⭐ El override es lo único que hace que una tabla nazca en su organización."""
    config = catalog_config_from_env("carbon-prod-w-7b500f4d")
    assert config["warehouse"] == "carbon-prod-w-7b500f4d"


def test_el_override_se_aplica_DESPUES_de_la_rama_rest(env_rest):
    """La rama `rest` pisa `warehouse` con `LAKEHOUSE_REST_WAREHOUSE`.

    Si el override se aplicara antes, esa línea lo machacaría y el fallo sería
    silencioso: la tabla nacería en el espacio compartido sin que nada avisara.
    """
    assert catalog_config_from_env("otro")["warehouse"] == "otro"


def test_regresion_el_override_no_se_traga_la_config_de_auth(env_rest):
    """🔴 Regresión: la auth de REST tiene que sobrevivir CON y SIN override.

    Se rompió exactamente así una vez —una indentación de más metió estas claves
    dentro del `if warehouse:`— y el síntoma habría sido un 401 de Lakekeeper en
    cada escritura, sin relación aparente con el cambio que lo causó.
    """
    for warehouse in (None, "carbon-prod-w-7b500f4d"):
        config = catalog_config_from_env(warehouse)
        assert config["credential"] == "cliente:secreto", f"sin credential con warehouse={warehouse!r}"
        assert config["oauth2-server-uri"] == "https://kc.example/token"
        assert config["rest_vending"] == "0"
        assert config["uri"] == "https://catalogo.example/catalog"
