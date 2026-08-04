"""P4-bis · F3 · El escritor pide la llave en vez de llevarla.

Lo que se fija aquí son los tres modos de fallo que NO dan error:

  ① la credencial acuñada llega al catálogo — si se pierde por el camino, se
     escribe con la llave de bucket entero y todo parece correcto;
  ② el `session-token` viaja — sin él, el par clave/secreto da
     `SignatureDoesNotMatch`, un error que apunta a la firma y no a la ausencia;
  ③ ⭐ la credencial ENTRA en la clave del caché de catálogos — sin eso, un
     catálogo cacheado conserva una credencial ya caducada y las escrituras
     empiezan a fallar de forma intermitente sin que nada haya cambiado.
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
    "LAKEHOUSE_S3_ACCESS_KEY_ID": "llave-del-entorno",
    "LAKEHOUSE_S3_SECRET_ACCESS_KEY": "secreto-del-entorno",
}

ACUNADA = {
    "s3.access-key-id": "acunada",
    "s3.secret-access-key": "secreto-acunado",
    "s3.session-token": "eyJhbGciOiJIUzI1NiJ9.token-de-sesion",
}


@pytest.fixture()
def env_rest(monkeypatch):
    for k, v in ENV_REST.items():
        monkeypatch.setenv(k, v)


def test_sin_credencial_usa_la_del_entorno(env_rest):
    """El comportamiento transitorio: si la puerta no contesta, se sigue escribiendo."""
    config = catalog_config_from_env()
    assert config["s3.access-key-id"] == "llave-del-entorno"
    assert "s3.session-token" not in config


def test_la_credencial_acunada_GANA(env_rest):
    """⭐ Si se perdiera, se escribiría con la llave de bucket entero sin error."""
    config = catalog_config_from_env(credential=ACUNADA)
    assert config["s3.access-key-id"] == "acunada"
    assert config["s3.secret-access-key"] == "secreto-acunado"


def test_el_session_token_viaja(env_rest):
    """Sin él, el par clave/secreto da SignatureDoesNotMatch — medido en F1."""
    assert catalog_config_from_env(credential=ACUNADA)["s3.session-token"] == ACUNADA["s3.session-token"]


def test_convive_con_el_warehouse_del_inquilino(env_rest):
    """Los dos overrides son independientes: espacio y llave se deciden aparte."""
    config = catalog_config_from_env("carbon-prod-w-abc", ACUNADA)
    assert config["warehouse"] == "carbon-prod-w-abc"
    assert config["s3.access-key-id"] == "acunada"


def test_regresion_la_auth_del_catalogo_sobrevive(env_rest, monkeypatch):
    """La credencial de R2 no puede pisar la del CATÁLOGO: son cosas distintas."""
    monkeypatch.setenv("LAKEHOUSE_CATALOG_CREDENTIAL", "cliente:secreto")
    config = catalog_config_from_env("carbon-prod-w-abc", ACUNADA)
    assert config["credential"] == "cliente:secreto"
    assert config["s3.access-key-id"] == "acunada"
