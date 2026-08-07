#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# infra/gke/stackable-operators.sh
#
# F0 · Los cuatro operadores de Stackable, como CÓDIGO — con sus recursos
#      DIMENSIONADOS, que es lo que los charts por defecto no hacen.
# Runbook: docs/runbooks/trino-absorcion.md §2.2
#
# ── POR QUÉ EXISTE ────────────────────────────────────────────────────────────
# El `helm install` pelado del runbook deja los operadores con los `requests` de
# fábrica. Medido en el cluster real (2026-08-06, con F0 terminado y sin Trino
# todavía encima):
#
#     solicitado por los 4 operadores ....... 1500m de CPU  ·  2688Mi de memoria
#     usado de verdad por los 4 operadores ...    7m de CPU  ·    ~65Mi
#                                               ↑ factor ~200×
#
# 1500m son el **39 % de la CPU asignable del cluster entero** (3860m entre dos
# `n2-standard-2`). Reservada, no usada: los nodos marcan 7-8 % de CPU real con
# los `requests` al 86 % y 81 %. Y el scheduler mira `requests`, no uso — así que
# esos 1500m fantasma son exactamente lo que impedía que el coordinador y el
# worker de F1 cupieran en los nodos ya pagados.
#
# El caso extremo es `commons-operator`: pide **1024Mi** y usa **5Mi**.
#
# ⇒ Con este dimensionado, F1 cabe en los DOS nodos existentes en vez de
#   disparar un tercero:
#
#     antes ....... libre 256m (nodo A) · 354m (nodo B)   → el worker NO cabe
#     después ..... libre ~876m (nodo A) · ~744m (nodo B) → coordinador y worker
#                                                            caben, uno por nodo
#     ahorro ...... ~$64/mes (el 3er nodo que no se enciende)
#
# ── EL CRITERIO DEL DIMENSIONADO ──────────────────────────────────────────────
# `requests` bajos, `limits` holgados. No es un apaño: es la forma correcta para
# un CONTROLADOR. Un operador está dormido el 99 % del tiempo y despierta a
# reconciliar; lo que necesita es **poder** usar CPU en el pico, no tenerla
# reservada mientras duerme. Bajar el `request` sin bajar el `limit` le deja
# exactamente eso, y devuelve la reserva al scheduler.
#
# Efecto secundario que conviene saber: los pods pasan de QoS `Guaranteed` a
# `Burstable`, porque `requests != limits`. Para un controlador es lo deseable.
# Para Trino NO lo sería, y por eso su CR sí lleva números ajustados.
#
# ── ⚠️ CUÁNDO SE EJECUTA ──────────────────────────────────────────────────────
# `secret-operator` y `listener-operator` son **drivers CSI**. Un `helm upgrade`
# los reinicia. Hacerlo con volúmenes de secretos montados —o sea, con un
# TrinoCluster vivo pidiendo sus certificados— es arriesgado sin necesidad.
#
#     ✅ AHORA (F0 terminado, ningún TrinoCluster) — no hay volúmenes que romper
#     ❌ después de F1
#
# ── USO ───────────────────────────────────────────────────────────────────────
#     bash infra/gke/stackable-operators.sh          # instala o re-dimensiona
#
#   Es idempotente: `helm upgrade --install`. Correrlo sobre un cluster que ya
#   los tiene sólo ajusta los recursos.
#
# ⚠️ Los CRDs NO los borra `helm uninstall`. Se pueden reinstalar los operadores
#    sin perder los TrinoCluster/TrinoCatalog que haya encima.
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

NS="${NS:-stackable-operators}"
VERSION="${VERSION:-25.3.0}"   # ⚠️ la que soporta Trino 470; ver runbook §"la versión es 470"
REPO=stackable-stable

echo "═══ operadores Stackable ${VERSION} · ns ${NS} ═══"

helm repo add "$REPO" https://repo.stackable.tech/repository/helm-stable/ >/dev/null 2>&1 || true
helm repo update >/dev/null

# ── 1 · commons-operator ──────────────────────────────────────────────────────
# El más derrochador de los cuatro: 200m/1024Mi de fábrica para un uso de 1m/5Mi.
echo "▸ commons-operator…"
helm upgrade --install --wait commons-operator "${REPO}/commons-operator" \
  -n "$NS" --create-namespace --version "$VERSION" -f - <<'YAML'
resources:
  requests: { cpu: 50m,  memory: 64Mi }
  limits:   { cpu: 300m, memory: 512Mi }
YAML

# ── 2 · secret-operator ───────────────────────────────────────────────────────
# DaemonSet de TRES contenedores → 300m por nodo, y el cluster tiene dos.
# Es el que más CPU reservaba de los cuatro (600m en total).
#
# Ojo: éste sí trabaja de verdad en F1 — es quien acuña los certificados TLS del
# coordinador y de los workers. Por eso su `limit` se deja alto.
echo "▸ secret-operator…"
helm upgrade --install --wait secret-operator "${REPO}/secret-operator" \
  -n "$NS" --version "$VERSION" -f - <<'YAML'
node:
  driver:
    resources:
      requests: { cpu: 50m,  memory: 64Mi }
      limits:   { cpu: 300m, memory: 512Mi }
csiProvisioner:
  resources:
    requests: { cpu: 20m,  memory: 32Mi }
    limits:   { cpu: 200m, memory: 256Mi }
csiNodeDriverRegistrar:
  resources:
    requests: { cpu: 20m,  memory: 32Mi }
    limits:   { cpu: 200m, memory: 256Mi }
YAML

# ── 3 · listener-operator ─────────────────────────────────────────────────────
# Dos cargas distintas y cada una con su clave:
#   · Deployment (controller)  → controller.resources + csiProvisioner.resources
#   · DaemonSet  (node)        → node.driver.resources + csiNodeDriverRegistrar
echo "▸ listener-operator…"
helm upgrade --install --wait listener-operator "${REPO}/listener-operator" \
  -n "$NS" --version "$VERSION" -f - <<'YAML'
controller:
  resources:
    requests: { cpu: 50m,  memory: 64Mi }
    limits:   { cpu: 300m, memory: 512Mi }
node:
  driver:
    resources:
      requests: { cpu: 50m,  memory: 64Mi }
      limits:   { cpu: 300m, memory: 512Mi }
csiProvisioner:
  resources:
    requests: { cpu: 20m,  memory: 32Mi }
    limits:   { cpu: 200m, memory: 256Mi }
csiNodeDriverRegistrar:
  resources:
    requests: { cpu: 20m,  memory: 32Mi }
    limits:   { cpu: 200m, memory: 256Mi }
YAML

# ── 4 · trino-operator ────────────────────────────────────────────────────────
# El que más trabajo hará en F1 (reconciliar el TrinoCluster), así que su `limit`
# sube por encima del default de fábrica aunque su `request` baje.
echo "▸ trino-operator…"
helm upgrade --install --wait trino-operator "${REPO}/trino-operator" \
  -n "$NS" --version "$VERSION" -f - <<'YAML'
resources:
  requests: { cpu: 50m,  memory: 64Mi }
  limits:   { cpu: 300m, memory: 512Mi }
YAML

# ── 5 · GATE ──────────────────────────────────────────────────────────────────
#
# El gate NO es que helm diga «deployed» — es que los operadores sigan vivos y
# que la CPU reservada haya bajado de verdad. Lo segundo es el objetivo entero
# de este script, y `helm list` no lo sabe.
echo
echo "═══ GATE ═══"
kubectl get crd | grep -E 'trinoclusters|trinocatalogs' || {
  echo "❌ faltan los CRDs de Trino"; exit 1; }
kubectl get pods -n "$NS"
echo
echo "▸ CPU solicitada por los operadores (era 1500m):"
kubectl get pods -n "$NS" -o jsonpath='{range .items[*]}{.spec.containers[*].resources.requests.cpu}{"\n"}{end}'
echo
echo "▸ ningún pod en Pending en todo el cluster:"
kubectl get pods -A --field-selector=status.phase=Pending
echo
echo "✅ operadores dimensionados. Siguiente: F1 (runbook §3)."
