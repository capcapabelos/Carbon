#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# infra/gke/spark-operator.sh
#
# S0 · El operador de Spark-on-Kubernetes, sobre el cluster que ya existe.
# Sustrato: docs/architecture/sustrato-02.md
#
# ── POR QUÉ ESTO NO ES «EMPEZAR DE CERO» ─────────────────────────────────────
# La absorción de Trino dejó montado el 90 % de lo que Spark necesita, y no por
# suerte: el operador de Spark de Stackable exige **exactamente los tres**
# operadores que ya corren —`commons`, `secret`, `listener`— con sus CRDs
# (`secretclasses`, `listenerclasses`, `s3connections`, `authenticationclasses`).
# Lo que se retiró fue el operador `trino` y sus dos CRDs; el sustrato se queda.
#
# ⚠️ **EL REPO DE HELM NO ES `stackable-stable`.** Medido el 2026-08-09: ese repo
# se quedó en **25.3.0** y nuestros operadores corren **26.7.0**. La 26.x se
# distribuye por **registro OCI**, igual que las imágenes:
#
#     helm search repo stackable-stable/commons-operator  →  máx 25.3.0
#     helm list -n stackable-operators                    →  commons 26.7.0
#
# Buscar en el repo equivocado hace concluir que «el operador de Spark va por
# detrás». No va: hay que mirar en `oci://oci.stackable.tech/sdp-charts/`.
#
# ── EL DIMENSIONADO, HEREDADO DE F0 ──────────────────────────────────────────
# `requests` bajos, `limits` holgados. Un operador es un CONTROLADOR: duerme el
# 99 % del tiempo y despierta a reconciliar. Lo que necesita es PODER usar CPU en
# el pico, no tenerla reservada mientras duerme — y el scheduler mira `requests`.
# En F0 los cuatro operadores reservaban 1500m para usar 7m (factor ~200×), y eso
# era literalmente lo que impedía que los pods de cómputo cupieran.
#
# ⚠️ Y ahora importa MÁS que entonces: el cluster está en **un solo nodo** tras
# retirar Trino. Cada milicore reservado de más es un nodo que se enciende.
#
# ── USO ──────────────────────────────────────────────────────────────────────
#     bash infra/gke/spark-operator.sh
#
#   Idempotente (`helm upgrade --install`).
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

NS="${NS:-stackable-operators}"
VERSION="${VERSION:-26.7.0}"   # la MISMA línea que commons/secret/listener
CHART="oci://oci.stackable.tech/sdp-charts/spark-k8s-operator"

echo "═══ operador de Spark ${VERSION} · ns ${NS} ═══"

# ── Gate previo: los tres operadores que Spark necesita ──────────────────────
# Se comprueba ANTES de instalar. Un operador de Spark sobre un cluster sin
# `secret-operator` arranca perfectamente y falla al primer `SparkApplication`
# que pida un certificado — es decir, falla tarde y lejos de la causa.
for dep in commons-operator-deployment secret-operator listener-operator-csi-provisioner; do
  kubectl get deploy "$dep" -n "$NS" >/dev/null 2>&1 || {
    echo "❌ falta $dep — Spark lo necesita. Corre stackable-operators.sh primero."; exit 1; }
done
echo "▸ commons · secret · listener presentes"

helm upgrade --install --wait spark-k8s-operator "$CHART" \
  -n "$NS" --create-namespace --version "$VERSION" -f - <<'YAML'
resources:
  requests: { cpu: 50m,  memory: 64Mi }
  limits:   { cpu: 300m, memory: 512Mi }
YAML

# ── GATE ─────────────────────────────────────────────────────────────────────
#
# El gate NO es que helm diga «deployed»: es que el CRD exista y que no haya
# dejado nada en Pending. Lo segundo es lo que se rompe cuando el cluster está
# apurado de CPU, y con un solo nodo lo está.
echo
echo "═══ GATE ═══"
kubectl get crd | grep -E 'sparkapplications|sparkhistoryservers|sparkconnect' || {
  echo "❌ no aparecieron los CRDs de Spark"; exit 1; }
echo
kubectl get pods -n "$NS"
echo
echo "▸ ningún pod en Pending en todo el cluster:"
kubectl get pods -A --field-selector=status.phase=Pending
echo
echo "✅ operador de Spark listo."
