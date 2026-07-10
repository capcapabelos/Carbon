#!/usr/bin/env python3
"""
F0 · SMOKE runner — DuckDB ↔ Lakekeeper (Iceberg REST) ↔ R2.

Ejecuta scripts/duckdb/f0-smoke.sql inyectando secretos desde el ENTORNO.
No hardcodea secretos. Ver docs/architecture/duckdbengine.md §5 (F0) y §7.

Uso:
    pip install duckdb            # DuckDB ≥1.5.3 (MERGE/ALTER/V3)
    python scripts/duckdb/f0_smoke.py [--smoke-table main.default.ds_<uuid>]

Dónde correr:
    · Ruta recomendada — job/one-off en Railway junto a ml-runner: ya tiene los
      env LAKEHOUSE_* y red al Lakekeeper vivo. `pip install duckdb && python ...`.
    · Local — exportar los ~7 env (o poblar un .env) y tener DuckDB ≥1.5.3.

Env requerido (mismo contrato que services/ml-runner/.env.example):
    LAKEHOUSE_REST_URI                     endpoint Iceberg REST de Lakekeeper (.../catalog)
    LAKEHOUSE_REST_WAREHOUSE               nombre del warehouse (prod: lakehouse)
    LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI    token endpoint de Keycloak
    LAKEHOUSE_CATALOG_CREDENTIAL           "<client-id>:<client-secret>"
    LAKEHOUSE_CATALOG_SCOPE                scope OIDC
    LAKEHOUSE_S3_ENDPOINT                  https://<account>.r2.cloudflarestorage.com
    LAKEHOUSE_S3_ACCESS_KEY_ID             llave R2 estática (interim, §7.2)
    LAKEHOUSE_S3_SECRET_ACCESS_KEY         secreto R2 estático
    LAKEHOUSE_S3_REGION                    default 'auto'
Opcional:
    SMOKE_TABLE                            FQN a contar; si falta, se autoelige.

⚠️ La sintaxis del .sql es best-effort (doc DuckDB + issues, no ejecutada).
   Corregir lo que el primer run revele ES el trabajo de F0.
"""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path
from string import Template

HERE = Path(__file__).resolve().parent
SQL_TEMPLATE = HERE / "f0-smoke.sql"


def die(msg: str, code: int = 1) -> "None":
    print(f"\n✗ F0 FALLÓ: {msg}", file=sys.stderr)
    sys.exit(code)


def load_env() -> dict:
    """Construye el dict de sustitución desde el entorno, derivando lo que el
    contrato de env guarda 'comprimido' (credential = id:secret, endpoint con
    esquema)."""
    def need(name: str) -> str:
        v = os.environ.get(name, "").strip()
        if not v:
            die(f"falta env requerido: {name}")
        return v

    credential = need("LAKEHOUSE_CATALOG_CREDENTIAL")
    if ":" not in credential:
        die("LAKEHOUSE_CATALOG_CREDENTIAL debe ser '<client-id>:<client-secret>'")
    client_id, client_secret = credential.split(":", 1)

    # DuckDB S3 SECRET quiere el host sin esquema.
    s3_endpoint = need("LAKEHOUSE_S3_ENDPOINT")
    s3_host = re.sub(r"^https?://", "", s3_endpoint).rstrip("/")

    return {
        "OAUTH_CLIENT_ID": client_id,
        "OAUTH_CLIENT_SECRET": client_secret,
        "OAUTH2_SERVER_URI": need("LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI"),
        "OAUTH2_SCOPE": need("LAKEHOUSE_CATALOG_SCOPE"),
        "S3_ACCESS_KEY_ID": need("LAKEHOUSE_S3_ACCESS_KEY_ID"),
        "S3_SECRET_ACCESS_KEY": need("LAKEHOUSE_S3_SECRET_ACCESS_KEY"),
        "S3_ENDPOINT_HOST": s3_host,
        "S3_REGION": os.environ.get("LAKEHOUSE_S3_REGION", "auto").strip() or "auto",
        "REST_WAREHOUSE": need("LAKEHOUSE_REST_WAREHOUSE"),
        "REST_URI": need("LAKEHOUSE_REST_URI"),
        # SMOKE_TABLE se resuelve aparte (puede autoelegirse); placeholder neutro
        # para que la sustitución del template no falle antes de tiempo.
        "SMOKE_TABLE": os.environ.get("SMOKE_TABLE", "").strip(),
    }


def split_statements(sql: str) -> list:
    """Divide el script en sentencias por ';'. Suficiente para el smoke: los
    secretos/URIs no llevan ';'. Descarta comentarios y líneas vacías."""
    out = []
    for chunk in sql.split(";"):
        lines = [ln for ln in chunk.splitlines() if not ln.strip().startswith("--")]
        stmt = "\n".join(lines).strip()
        if stmt:
            out.append(stmt)
    return out


def redact(stmt: str) -> str:
    """Nunca imprimir secretos: enmascara valores de CREATE SECRET."""
    return re.sub(r"('(?:[^']{4})[^']*')", "'***'", stmt) if "SECRET" in stmt.upper() else stmt


def main() -> None:
    # Consolas Windows (cp1252) no encodean los glifos de caja/tick → UTF-8.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
        except Exception:  # noqa: BLE001
            pass

    smoke_table_cli = None
    args = sys.argv[1:]
    if "--smoke-table" in args:
        i = args.index("--smoke-table")
        smoke_table_cli = args[i + 1] if i + 1 < len(args) else None

    try:
        import duckdb  # type: ignore
    except ImportError:
        die("falta el paquete 'duckdb' — `pip install duckdb` (≥1.5.3)")

    print(f"· DuckDB {duckdb.__version__}")  # type: ignore
    subs = load_env()
    subs["SMOKE_TABLE"] = smoke_table_cli or subs["SMOKE_TABLE"] or "__AUTO__"

    template = SQL_TEMPLATE.read_text(encoding="utf-8")
    # Quita líneas de comentario antes de sustituir: evita que un ${...} de
    # ejemplo dentro de un comentario dispare KeyError en string.Template.
    template = "\n".join(
        ln for ln in template.splitlines() if not ln.lstrip().startswith("--")
    )
    try:
        rendered = Template(template).substitute(subs)
    except KeyError as e:
        die(f"placeholder sin valor en el template: {e}")

    con = duckdb.connect()  # in-memory: cómputo stateless, las tablas viven en R2
    statements = split_statements(rendered)

    # Separar el setup (todo menos los 3 SELECT de smoke) de las pruebas.
    smoke_prefixes = ("SELECT",)
    setup = [s for s in statements if not s.lstrip().upper().startswith(smoke_prefixes)]
    smokes = [s for s in statements if s.lstrip().upper().startswith(smoke_prefixes)]

    print("\n── Setup (install/load/secret/attach) ──")
    for stmt in setup:
        label = redact(stmt).splitlines()[0][:70]
        try:
            con.execute(stmt)
            print(f"  ✓ {label}")
        except Exception as e:  # noqa: BLE001
            die(f"setup falló en `{label}`\n    {e}")

    # Si no se dio SMOKE_TABLE, autoelegir la primera tabla del catálogo.
    if subs["SMOKE_TABLE"] == "__AUTO__":
        try:
            row = con.execute(
                "SELECT schema_name, table_name FROM duckdb_tables() "
                "WHERE database_name = 'lake' ORDER BY schema_name, table_name LIMIT 1"
            ).fetchone()
        except Exception as e:  # noqa: BLE001
            die(f"no pude listar tablas para autoelegir SMOKE_TABLE: {e}")
        if not row:
            die("el catálogo no devolvió tablas — ¿warehouse/creds correctos?")
        auto = f"lake.{row[0]}.{row[1]}"
        print(f"\n· SMOKE_TABLE autoelegida: {auto}")
        smokes = [s.replace("__AUTO__", auto) for s in smokes]

    print("\n── Smoke queries ──")
    ok = True
    for stmt in smokes:
        label = stmt.splitlines()[-1][:70]
        try:
            res = con.execute(stmt).fetchall()
            print(f"  ✓ {label}")
            for r in res[:10]:
                print(f"      {r}")
        except Exception as e:  # noqa: BLE001
            ok = False
            print(f"  ✗ {label}\n      {e}", file=sys.stderr)

    if not ok:
        die("al menos un smoke query falló (ver arriba)", code=2)
    print("\n✓ F0 OK — catalog-binding + information_schema real + lectura R2 verificados.")


if __name__ == "__main__":
    main()
