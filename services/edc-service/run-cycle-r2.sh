#!/usr/bin/env bash
# =============================================================================
# Fase 2 — MONEY SHOT: transferencia a R2 REAL vía el data plane S3 de EDC.
#   source = MinIO/provider-src   →   destino = R2 (prefijo scratch dataspace-inbox/)
#
# Reutiliza el stack S3 ya levantado (run `docker compose up -d --build` antes).
# Lee credenciales de services/ml-runner/.env.lakehouse (o $ENVFILE) y NO las
# imprime: sólo aterrizan en out/ (gitignored) y en variables en memoria.
# Verifica con aws-cli y BORRA el objeto de prueba al terminar (R2 impoluto).
# =============================================================================
set -uo pipefail
cd "$(dirname "$0")"

ENVFILE="${ENVFILE:-../ml-runner/.env.lakehouse}"
CONSUMER="http://localhost:29193/management/v3"
PROVIDER="http://localhost:19193/management/v3"
CT='content-type: application/json'
KH="x-api-key: ${EDC_MGMT_KEY:-dev-edc-mgmt-key}"   # Fase 3 Paso 0: auth Management API
OUT="out"; mkdir -p "$OUT"
# NOTA (hallazgo Fase 2): el sink S3 de EDC 0.17 IGNORA el prefijo del keyName de
# destino y escribe el objeto con el NOMBRE BASE del source en la RAÍZ del bucket.
# Pedimos "dataspace-inbox/sample.parquet" pero aterriza como "sample.parquet".
# Controlar la clave/prefijo de destino es un tema de Fase 4.
PREFIX="dataspace-inbox"; KEY="$PREFIX/sample.parquet"
LANDED="sample.parquet"   # dónde EDC realmente deja el objeto (raíz del bucket)

nap() { sleep "$1" 2>/dev/null || perl -e "select(undef,undef,undef,$1)" 2>/dev/null || true; }
jval() { printf '%s' "$1" | grep -oE "\"$2\"[[:space:]]*:[[:space:]]*\"[^\"]+\"" | head -1 | sed -E 's/.*"([^"]+)"$/\1/'; }
get()  { grep -E "^$1=" "$ENVFILE" | head -1 | cut -d= -f2- | tr -d '"' | tr -d "'" ; }
step() { printf '\n\033[1;36m== %s\033[0m\n' "$1"; }
ok()   { printf '\033[1;32m   ✓ %s\033[0m\n' "$1"; }
die()  { printf '\033[1;31m   ✗ %s\033[0m\n' "$1"; exit 1; }

# --- leer creds R2 (sin imprimirlas) -----------------------------------------
[ -f "$ENVFILE" ] || die "no existe $ENVFILE"
R2_ENDPOINT=$(get LAKEHOUSE_S3_ENDPOINT)
R2_KEY=$(get LAKEHOUSE_S3_ACCESS_KEY_ID)
R2_SECRET=$(get LAKEHOUSE_S3_SECRET_ACCESS_KEY)
R2_REGION=$(get LAKEHOUSE_S3_REGION); R2_REGION="${R2_REGION:-auto}"
WAREHOUSE=$(get LAKEHOUSE_WAREHOUSE)
BUCKET=$(printf '%s' "$WAREHOUSE" | sed -E 's#^s3://##; s#/.*##')
for v in R2_ENDPOINT R2_KEY R2_SECRET BUCKET; do
  eval "val=\${$v}"; [ -n "$val" ] || die "$v vacío en $ENVFILE"
done
ok "R2 destino: bucket=<oculto> prefijo=$PREFIX/ region=$R2_REGION (creds cargadas, no impresas)"

# --- readiness ---------------------------------------------------------------
step "0. Conectores arriba?"
for url in "$PROVIDER" "$CONSUMER"; do
  for i in $(seq 1 60); do
    code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url/assets/request" -H "$CT" -H "$KH" -d '{}' 2>/dev/null || true)
    { [ "$code" = "200" ] || [ "$code" = "400" ]; } && break; nap 1
  done
done
ok "ok"

# --- asegurar asset/policy/contractdef (idempotente; 409 si ya existen) -------
step "1. Provider · asegurar Asset S3 + Policy + Contract Definition"
curl -s -o /dev/null -w '   asset: HTTP %{http_code}\n' -d @requests/create-asset-s3.json -H "$CT" -H "$KH" "$PROVIDER/assets"
curl -s -o /dev/null -w '   policy: HTTP %{http_code}\n' -d @requests/create-policy.json -H "$CT" -H "$KH" "$PROVIDER/policydefinitions"
curl -s -o /dev/null -w '   cdef: HTTP %{http_code}\n' -d @requests/create-contract-definition.json -H "$CT" -H "$KH" "$PROVIDER/contractdefinitions"

# --- catálogo + negociación --------------------------------------------------
step "2. Consumer · catálogo → offer id"
CATALOG=$(curl -s -X POST "$CONSUMER/catalog/request" -H "$CT" -H "$KH" -d @requests/fetch-catalog.json)
OFFER_ID=$(printf '%s' "$CATALOG" | grep -oE '"@id"[[:space:]]*:[[:space:]]*"[^"]*:[^"]*"' | head -1 | sed -E 's/.*"([^"]+)"$/\1/')
[ -n "$OFFER_ID" ] || { echo "$CATALOG"; die "sin offer id"; }
ok "offer id = $OFFER_ID"

step "3. Consumer · negociar → acuerdo"
sed "s#__OFFER_ID__#$OFFER_ID#" requests/negotiate-contract.tpl.json > "$OUT/r2-negotiate-req.json"
NEG=$(curl -s -X POST "$CONSUMER/contractnegotiations" -H "$CT" -H "$KH" -d @"$OUT/r2-negotiate-req.json")
NEG_ID=$(jval "$NEG" "@id"); [ -n "$NEG_ID" ] || { echo "$NEG"; die "sin negotiation id"; }
AGREEMENT=""
for i in $(seq 1 40); do
  N=$(curl -s -H "$KH" "$CONSUMER/contractnegotiations/$NEG_ID"); S=$(jval "$N" "state")
  printf '   estado: %s\n' "${S:-?}"
  [ "$S" = "FINALIZED" ] && { AGREEMENT=$(jval "$N" "contractAgreementId"); break; }
  [ "$S" = "TERMINATED" ] && { echo "$N"; die "negociación TERMINATED"; }
  nap 1
done
[ -n "$AGREEMENT" ] || die "no FINALIZED"
ok "agreement = $AGREEMENT"

# --- construir transfer con destino R2 (creds sólo a out/, gitignored) -------
step "4. Consumer · transfer S3-PUSH → R2 real"
cat > "$OUT/r2-transfer-req.json" <<EOF
{
  "@context": { "@vocab": "https://w3id.org/edc/v0.0.1/ns/" },
  "@type": "TransferRequestDto",
  "connectorId": "provider",
  "counterPartyAddress": "http://provider:19194/protocol/2025-1",
  "contractId": "$AGREEMENT",
  "protocol": "dataspace-protocol-http:2025-1",
  "transferType": "AmazonS3-PUSH",
  "dataDestination": {
    "type": "AmazonS3",
    "region": "$R2_REGION",
    "bucketName": "$BUCKET",
    "keyName": "$KEY",
    "endpointOverride": "$R2_ENDPOINT",
    "accessKeyId": "$R2_KEY",
    "secretAccessKey": "$R2_SECRET"
  }
}
EOF
TR=$(curl -s -X POST "$CONSUMER/transferprocesses" -H "$CT" -H "$KH" -d @"$OUT/r2-transfer-req.json")
TR_ID=$(jval "$TR" "@id"); [ -n "$TR_ID" ] || { echo "$TR"; die "sin transfer id"; }
ok "transfer id = $TR_ID"

step "5. Esperar COMPLETED"
TSTATE=""
for i in $(seq 1 60); do
  T=$(curl -s -H "$KH" "$CONSUMER/transferprocesses/$TR_ID"); TSTATE=$(jval "$T" "state")
  printf '   estado: %s\n' "${TSTATE:-?}"
  printf '%s' "$T" > "$OUT/r2-transfer-last.json"
  [ "$TSTATE" = "COMPLETED" ] && break
  [ "$TSTATE" = "TERMINATED" ] && { echo "$T"; die "transfer TERMINATED (revisar logs provider / permisos R2 / path-style)"; }
  nap 1
done
[ "$TSTATE" = "COMPLETED" ] || die "no COMPLETED (estado ${TSTATE:-?})"
ok "transfer COMPLETED"

# --- verificar en R2 real (aws-cli; creds por env, no impresas) --------------
step "6. Verificar el objeto en R2 real (EDC lo deja en la raíz como $LANDED)"
docker run --rm \
  -e AWS_ACCESS_KEY_ID="$R2_KEY" -e AWS_SECRET_ACCESS_KEY="$R2_SECRET" -e AWS_DEFAULT_REGION="$R2_REGION" \
  amazon/aws-cli s3 ls "s3://$BUCKET/" --endpoint-url "$R2_ENDPOINT" | sed -E "s#$BUCKET#<bucket>#g" | tee "$OUT/r2-listing.txt"
grep -q "$LANDED" "$OUT/r2-listing.txt" && ok "objeto presente en R2 (s3://<bucket>/$LANDED)" || die "el objeto NO aparece en R2"

# --- limpieza: borrar el objeto de prueba (R2 impoluto) ----------------------
step "7. Limpieza · borrar el objeto de prueba de R2"
docker run --rm \
  -e AWS_ACCESS_KEY_ID="$R2_KEY" -e AWS_SECRET_ACCESS_KEY="$R2_SECRET" -e AWS_DEFAULT_REGION="$R2_REGION" \
  amazon/aws-cli s3 rm "s3://$BUCKET/$LANDED" --endpoint-url "$R2_ENDPOINT" >/dev/null 2>&1 && ok "objeto de prueba borrado" || printf '   (aviso: no se pudo borrar; hazlo a mano si procede)\n'

printf '\n\033[1;32m========== MONEY SHOT R2 ✓ ==========\033[0m\n'
printf 'El data plane S3 de EDC escribió en el R2 REAL del lakehouse, bajo contrato.\n'
