#!/usr/bin/env bash
# =============================================================================
# Fase 2 — ciclo DSP con transferencia S3→S3 (AmazonS3-PUSH) vía MinIO.
#   asset S3 → catálogo → negociación → acuerdo → transfer PUSH → verificar objeto
# Sin dependencias (curl + grep/sed). Verificación con mc en un contenedor.
# Ejecutar tras `docker compose up -d --build`.
# =============================================================================
set -uo pipefail
cd "$(dirname "$0")"

PROVIDER="http://localhost:19193/management/v3"
CONSUMER="http://localhost:29193/management/v3"
CT='content-type: application/json'
KH="x-api-key: ${EDC_MGMT_KEY:-dev-edc-mgmt-key}"   # Fase 3 Paso 0: auth Management API
NET="edc-s3_edc"        # red de compose (proyecto edc-s3 + red edc)
OUT="out"; mkdir -p "$OUT"

nap() { sleep "$1" 2>/dev/null || perl -e "select(undef,undef,undef,$1)" 2>/dev/null || true; }
jval() { printf '%s' "$1" | grep -oE "\"$2\"[[:space:]]*:[[:space:]]*\"[^\"]+\"" | head -1 | sed -E 's/.*"([^"]+)"$/\1/'; }
step() { printf '\n\033[1;36m== %s\033[0m\n' "$1"; }
ok()   { printf '\033[1;32m   ✓ %s\033[0m\n' "$1"; }
die()  { printf '\033[1;31m   ✗ %s\033[0m\n' "$1"; exit 1; }

# --- 0. readiness ------------------------------------------------------------
step "0. Esperando conectores…"
for target in "$PROVIDER|provider" "$CONSUMER|consumer"; do
  url="${target%%|*}"; name="${target##*|}"; ready=""
  for i in $(seq 1 90); do
    code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url/assets/request" -H "$CT" -H "$KH" -d '{}' 2>/dev/null || true)
    if [ "$code" = "200" ] || [ "$code" = "400" ]; then ready=1; ok "$name arriba (HTTP $code)"; break; fi
    nap 1
  done
  [ -n "$ready" ] || die "$name no respondió"
done

# --- 1-3. provider publica el asset S3 ---------------------------------------
step "1. Provider · crear Asset S3 (source = MinIO/provider-src)"
curl -s -o "$OUT/1-asset.json" -w '   HTTP %{http_code}\n' -d @requests/create-asset-s3.json -H "$CT" -H "$KH" "$PROVIDER/assets"
step "2. Provider · crear Policy"
curl -s -o "$OUT/2-policy.json" -w '   HTTP %{http_code}\n' -d @requests/create-policy.json -H "$CT" -H "$KH" "$PROVIDER/policydefinitions"
step "3. Provider · crear Contract Definition"
curl -s -o "$OUT/3-contractdef.json" -w '   HTTP %{http_code}\n' -d @requests/create-contract-definition.json -H "$CT" -H "$KH" "$PROVIDER/contractdefinitions"

# --- 4. catálogo -------------------------------------------------------------
step "4. Consumer · fetch catalog"
CATALOG=$(curl -s -X POST "$CONSUMER/catalog/request" -H "$CT" -H "$KH" -d @requests/fetch-catalog.json)
printf '%s' "$CATALOG" > "$OUT/4-catalog.json"
OFFER_ID=$(printf '%s' "$CATALOG" | grep -oE '"@id"[[:space:]]*:[[:space:]]*"[^"]*:[^"]*"' | head -1 | sed -E 's/.*"([^"]+)"$/\1/')
[ -n "$OFFER_ID" ] || { echo "$CATALOG"; die "sin offer id"; }
ok "offer id = $OFFER_ID"

# --- 5. negociación ----------------------------------------------------------
step "5. Consumer · negociar contrato"
sed "s#__OFFER_ID__#$OFFER_ID#" requests/negotiate-contract.tpl.json > "$OUT/5-negotiate-req.json"
NEG=$(curl -s -X POST "$CONSUMER/contractnegotiations" -H "$CT" -H "$KH" -d @"$OUT/5-negotiate-req.json")
NEG_ID=$(jval "$NEG" "@id"); [ -n "$NEG_ID" ] || { echo "$NEG"; die "sin negotiation id"; }
ok "negotiation id = $NEG_ID"

step "6. Consumer · esperar acuerdo"
AGREEMENT=""
for i in $(seq 1 40); do
  N=$(curl -s -H "$KH" "$CONSUMER/contractnegotiations/$NEG_ID"); S=$(jval "$N" "state")
  printf '   estado: %s\n' "${S:-?}"
  [ "$S" = "FINALIZED" ] && { AGREEMENT=$(jval "$N" "contractAgreementId"); break; }
  [ "$S" = "TERMINATED" ] && { echo "$N"; die "negociación TERMINATED"; }
  nap 1
done
[ -n "$AGREEMENT" ] || die "no FINALIZED"
ok "contractAgreementId = $AGREEMENT"

# --- 7. transferencia S3 PUSH ------------------------------------------------
step "7. Consumer · iniciar Transfer S3-PUSH (dest = MinIO/consumer-inbox)"
sed "s#__AGREEMENT_ID__#$AGREEMENT#" requests/start-transfer-s3.tpl.json > "$OUT/7-transfer-req.json"
TR=$(curl -s -X POST "$CONSUMER/transferprocesses" -H "$CT" -H "$KH" -d @"$OUT/7-transfer-req.json")
printf '%s' "$TR" > "$OUT/7-transfer-resp.json"
TR_ID=$(jval "$TR" "@id"); [ -n "$TR_ID" ] || { echo "$TR"; die "sin transfer id"; }
ok "transfer id = $TR_ID"

step "8. Consumer · esperar COMPLETED"
TSTATE=""
for i in $(seq 1 60); do
  T=$(curl -s -H "$KH" "$CONSUMER/transferprocesses/$TR_ID"); TSTATE=$(jval "$T" "state")
  printf '   estado: %s\n' "${TSTATE:-?}"
  printf '%s' "$T" > "$OUT/8-transfer-last.json"
  [ "$TSTATE" = "COMPLETED" ] && break
  [ "$TSTATE" = "TERMINATED" ] && { echo "$T"; die "transfer TERMINATED (ver logs del provider)"; }
  nap 1
done
[ "$TSTATE" = "COMPLETED" ] || die "el transfer no llegó a COMPLETED (estado: ${TSTATE:-?})"
ok "transfer COMPLETED"

# --- 9. verificar el objeto en el bucket destino -----------------------------
step "9. Verificar objeto en MinIO/consumer-inbox"
docker run --rm --network "$NET" --entrypoint sh minio/mc -c \
  "mc alias set local http://minio:9000 minioadmin minioadmin >/dev/null 2>&1; mc ls -r local/consumer-inbox" \
  | tee "$OUT/9-dest-listing.txt"
grep -q "sample.parquet" "$OUT/9-dest-listing.txt" && ok "objeto sample.parquet presente en destino" \
  || die "el objeto NO aparece en consumer-inbox"

printf '\n\033[1;32m========== TRANSFER S3→S3 COMPLETO ✓ ==========\033[0m\n'
printf 'El data plane S3 de EDC movió el objeto entre buckets bajo contrato.\n'
printf 'Siguiente: repetir con destino = R2 real (ver run-cycle-r2.sh / findings).\n'
