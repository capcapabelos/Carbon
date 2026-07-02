#!/usr/bin/env bash
# Fase 3 Paso 0 (Parte B) — sondeo de versiones de la Management API + auth.
# Verifica que el api-key protege /management y descubre v3 vs v4alpha.
set -uo pipefail
KEY="${EDC_MGMT_KEY:-dev-edc-mgmt-key}"
BASE="http://localhost:19193"
code() { curl -s -o /dev/null -w '%{http_code}' "$@" 2>/dev/null || echo ERR; }
body() { curl -s "$@" 2>/dev/null; }

echo "===== A) AUTH: la Management API exige x-api-key ====="
echo "sin key   → POST /management/v3/assets/request : $(code -X POST "$BASE/management/v3/assets/request" -H 'content-type: application/json' -d '{}')   (esperado 401/403)"
echo "con key   → POST /management/v3/assets/request : $(code -X POST "$BASE/management/v3/assets/request" -H 'content-type: application/json' -H "x-api-key: $KEY" -d '{}')   (esperado 200)"
echo "key mala  → POST /management/v3/assets/request : $(code -X POST "$BASE/management/v3/assets/request" -H 'content-type: application/json' -H 'x-api-key: WRONG' -d '{}')   (esperado 401/403)"

echo
echo "===== B) DESCUBRIMIENTO de versiones de API ====="
for p in \
  "/.well-known/api/version" \
  "/api/version" \
  "/management/version"; do
  echo "GET $p : $(code -H "x-api-key: $KEY" "$BASE$p")"
done
echo "--- cuerpo de /.well-known/api/version (si existe) ---"
body -H "x-api-key: $KEY" "$BASE/.well-known/api/version"; echo

echo
echo "===== C) v3 vs v4alpha (mismos recursos) ====="
for v in v3 v4alpha; do
  echo "POST /management/$v/assets/request         : $(code -X POST "$BASE/management/$v/assets/request" -H 'content-type: application/json' -H "x-api-key: $KEY" -d '{}')"
  echo "POST /management/$v/catalog/request (vacío) : $(code -X POST "$BASE/management/$v/catalog/request" -H 'content-type: application/json' -H "x-api-key: $KEY" -d '{}')"
done
echo
echo "(404 = esa versión no existe para ese recurso; 200/400 = existe)"
