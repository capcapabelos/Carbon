#!/usr/bin/env bash
# =============================================================================
# Fase 1 PoC — ciclo DSP completo entre dos conectores EDC.
#   catálogo → negociación → acuerdo → transferencia (consumer pull) → dato
#
# Sin dependencias (curl + grep/sed). Cada respuesta se guarda en ./out/ para
# el documento de hallazgos. Ejecutar tras `docker compose up -d`.
# =============================================================================
set -uo pipefail
cd "$(dirname "$0")"

PROVIDER="http://localhost:19193/management/v3"
CONSUMER="http://localhost:29193/management/v3"
CT='content-type: application/json'
OUT="out"; mkdir -p "$OUT"

# --- helpers -----------------------------------------------------------------
nap() { sleep "$1" 2>/dev/null || perl -e "select(undef,undef,undef,$1)" 2>/dev/null || true; }
# primer valor string de una clave: jval <json> <key>
jval() { printf '%s' "$1" | grep -oE "\"$2\"[[:space:]]*:[[:space:]]*\"[^\"]+\"" | head -1 | sed -E 's/.*"([^"]+)"$/\1/'; }
step() { printf '\n\033[1;36m== %s\033[0m\n' "$1"; }
ok()   { printf '\033[1;32m   ✓ %s\033[0m\n' "$1"; }
die()  { printf '\033[1;31m   ✗ %s\033[0m\n' "$1"; exit 1; }

# --- 0. readiness ------------------------------------------------------------
step "0. Esperando a que ambos conectores respondan…"
for target in "$PROVIDER|provider" "$CONSUMER|consumer"; do
  url="${target%%|*}"; name="${target##*|}"; ready=""
  for i in $(seq 1 60); do
    code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url/assets/request" -H "$CT" -d '{}' 2>/dev/null || true)
    if [ "$code" = "200" ] || [ "$code" = "400" ]; then ready=1; ok "$name arriba (HTTP $code)"; break; fi
    nap 1
  done
  [ -n "$ready" ] || die "$name no respondió a tiempo (¿build/arranque?)"
done

# --- 1-3. provider publica el producto de datos ------------------------------
step "1. Provider · crear Asset"
curl -s -o "$OUT/1-asset.json" -w '   HTTP %{http_code}\n' -d @requests/create-asset.json -H "$CT" "$PROVIDER/assets"
step "2. Provider · crear Policy (ODRL)"
curl -s -o "$OUT/2-policy.json" -w '   HTTP %{http_code}\n' -d @requests/create-policy.json -H "$CT" "$PROVIDER/policydefinitions"
step "3. Provider · crear Contract Definition"
curl -s -o "$OUT/3-contractdef.json" -w '   HTTP %{http_code}\n' -d @requests/create-contract-definition.json -H "$CT" "$PROVIDER/contractdefinitions"

# --- 4. consumer pide el catálogo (primer mensaje DSP) -----------------------
step "4. Consumer · fetch catalog (DSP → provider)"
CATALOG=$(curl -s -X POST "$CONSUMER/catalog/request" -H "$CT" -d @requests/fetch-catalog.json)
printf '%s' "$CATALOG" > "$OUT/4-catalog.json"
OFFER_ID=$(printf '%s' "$CATALOG" | grep -oE '"@id"[[:space:]]*:[[:space:]]*"[^"]*:[^"]*"' | head -1 | sed -E 's/.*"([^"]+)"$/\1/')
[ -n "$OFFER_ID" ] || { echo "$CATALOG"; die "no se encontró el offer id en el catálogo"; }
ok "offer id = $OFFER_ID"

# --- 5. negociación de contrato ----------------------------------------------
step "5. Consumer · iniciar negociación de contrato"
sed "s#__OFFER_ID__#$OFFER_ID#" requests/negotiate-contract.tpl.json > "$OUT/5-negotiate-req.json"
NEG=$(curl -s -X POST "$CONSUMER/contractnegotiations" -H "$CT" -d @"$OUT/5-negotiate-req.json")
printf '%s' "$NEG" > "$OUT/5-negotiate-resp.json"
NEG_ID=$(jval "$NEG" "@id")
[ -n "$NEG_ID" ] || { echo "$NEG"; die "sin negotiation id"; }
ok "negotiation id = $NEG_ID"

# --- 6. esperar FINALIZED → contractAgreementId ------------------------------
step "6. Consumer · esperar acuerdo (máquina de estados async)"
AGREEMENT=""; STATE=""
for i in $(seq 1 40); do
  N=$(curl -s "$CONSUMER/contractnegotiations/$NEG_ID")
  STATE=$(jval "$N" "state")
  printf '   estado: %s\n' "${STATE:-?}"
  if [ "$STATE" = "FINALIZED" ]; then AGREEMENT=$(jval "$N" "contractAgreementId"); printf '%s' "$N" > "$OUT/6-negotiation-final.json"; break; fi
  if [ "$STATE" = "TERMINATED" ]; then echo "$N"; die "negociación TERMINATED"; fi
  nap 1
done
[ -n "$AGREEMENT" ] || die "no se alcanzó FINALIZED"
ok "contractAgreementId = $AGREEMENT"

# --- 7. iniciar transferencia (consumer pull) --------------------------------
step "7. Consumer · iniciar Transfer Process (HttpData-PULL)"
sed "s#__AGREEMENT_ID__#$AGREEMENT#" requests/start-transfer.tpl.json > "$OUT/7-transfer-req.json"
TR=$(curl -s -X POST "$CONSUMER/transferprocesses" -H "$CT" -d @"$OUT/7-transfer-req.json")
printf '%s' "$TR" > "$OUT/7-transfer-resp.json"
TR_ID=$(jval "$TR" "@id")
[ -n "$TR_ID" ] || { echo "$TR"; die "sin transfer id"; }
ok "transfer id = $TR_ID"

# --- 8. esperar STARTED ------------------------------------------------------
step "8. Consumer · esperar STARTED"
TSTATE=""
for i in $(seq 1 40); do
  T=$(curl -s "$CONSUMER/transferprocesses/$TR_ID")
  TSTATE=$(jval "$T" "state")
  printf '   estado: %s\n' "${TSTATE:-?}"
  if [ "$TSTATE" = "STARTED" ]; then printf '%s' "$T" > "$OUT/8-transfer-started.json"; break; fi
  if [ "$TSTATE" = "TERMINATED" ]; then echo "$T"; die "transfer TERMINATED"; fi
  nap 1
done
[ "$TSTATE" = "STARTED" ] || die "el transfer no llegó a STARTED"
ok "transfer STARTED"

# --- 9. obtener el EDR (Endpoint Data Reference) -----------------------------
step "9. Consumer · obtener EDR (endpoint + token)"
EDR="";
for i in $(seq 1 20); do
  EDR=$(curl -s "$CONSUMER/edrs/$TR_ID/dataaddress")
  ENDPOINT=$(jval "$EDR" "endpoint"); AUTH=$(jval "$EDR" "authorization")
  [ -n "${AUTH:-}" ] && break; nap 1
done
printf '%s' "$EDR" > "$OUT/9-edr.json"
[ -n "${AUTH:-}" ] || { echo "$EDR"; die "EDR sin authorization"; }
ok "endpoint = $ENDPOINT"
ok "token    = ${AUTH:0:32}…"

# --- 10. pull real del dato --------------------------------------------------
step "10. Cliente · PULL del dato (host → data plane del provider)"
curl -s -o "$OUT/10-pulled-data.json" -w '   HTTP %{http_code}\n' "$ENDPOINT" -H "Authorization: $AUTH"
BYTES=$(wc -c < "$OUT/10-pulled-data.json" | tr -d ' ')
HEAD=$(head -c 120 "$OUT/10-pulled-data.json")
ok "recibidos $BYTES bytes"
printf '   preview: %s…\n' "$HEAD"

printf '\n\033[1;32m========== CICLO DSP COMPLETO ✓ ==========\033[0m\n'
printf 'Artefactos capturados en ./%s/ (superficie de API para edc-client.ts)\n' "$OUT"
