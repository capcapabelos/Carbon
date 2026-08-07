#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# infra/gke/trino-suspend.sh   ·   F5·b1 — suspender Trino cuando no se usa
#
#     bash infra/gke/trino-suspend.sh off     # a cero
#     bash infra/gke/trino-suspend.sh on      # de vuelta
#     bash infra/gke/trino-suspend.sh status
#
# Approach: docs/architecture/f5-fte-autoescalado-approach.md §5
# Coste:    docs/runbooks/trino-gke-coste.md §P3
#
# ── QUÉ ES ESTO, Y QUÉ NO ES ──────────────────────────────────────────────────
#
# **NO es el «autoescalado por cola» que pedía F5·b.** Ese resultó no ser posible
# con Stackable 25.3, y está medido en el approach: el CRD `TrinoCluster` no tiene
# subrecurso `/scale` (sólo `status`), así que KEDA no puede apuntarle; y escalar
# el StatefulSet por debajo **lo revierte el operador en 25 segundos**.
#
# La única forma de que KEDA funcione es `clusterOperation.reconciliationPaused`,
# y eso apaga la reconciliación **entera**: a partir de ahí `kubectl apply` del CR
# da verde y no cambia nada. En un repo que ya se ha comido tres veces ese fallo
# exacto en una sola sesión, armarlo de forma permanente es peor negocio que el
# ahorro que compra.
#
# ⭐ Y HAY UNA RAZÓN DE FONDO, que no es de producto sino estructural:
#
#     **No se puede autoescalar por profundidad de cola un sistema cuya cola sólo
#     existe mientras está encendido.**
#
# Con el coordinador a cero no hay `queuedqueries` que observar. «Autoescalado por
# cola» y «scale-to-zero» suenan a lo mismo y son dos mecanismos con dos
# disparadores distintos: el primero mueve workers de 1 a N con el motor vivo; el
# segundo apaga el motor y necesita que le despierte **algo de fuera**. El runbook
# los tenía juntos en una línea, y no lo están.
#
# ⇒ Esto es lo segundo: la suspensión. El disparador hoy es humano (o un cron); el
# día que exista el Gateway (F6), el disparador natural es la primera petición.
#
# ── LO QUE NO APAGA ───────────────────────────────────────────────────────────
# El **nodo de sistema**. `kube-system` necesita dónde vivir, así que el pool no
# puede bajar de 1 (lo avisa P3 del doc de coste). El cargo de gestión del cluster
# (63 €/mes por ser regional) tampoco se toca: eso sólo lo quita **borrar** el
# cluster, que es la otra forma de P3 y para la que está `carbon-compute.sh`.
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

NS="${NS:-trino}"
CR="${CR:-carbon}"

case "${1:-status}" in
  off)
    echo "▸ Trino → 0 (vía nativa del operador)"
    kubectl patch trinocluster "$CR" -n "$NS" --type=merge \
      -p '{"spec":{"clusterOperation":{"stopped":true}}}'
    # ⚠️ El bridge de OPA es un Deployment NUESTRO (infra/gke/f4-opa-bridge.yaml),
    # no lo gestiona el operador de Trino: `stopped` no lo toca y se queda
    # corriendo solo, consumiendo un hueco de nodo para no autorizar a nadie.
    kubectl scale deploy/opa-bridge -n "$NS" --replicas=0 2>/dev/null || true
    echo "  el autoescalador tarda ~10 min en retirar los nodos que sobran"
    ;;
  on)
    echo "▸ Trino → arriba"
    kubectl scale deploy/opa-bridge -n "$NS" --replicas=1 2>/dev/null || true
    kubectl patch trinocluster "$CR" -n "$NS" --type=merge \
      -p '{"spec":{"clusterOperation":{"stopped":false}}}'
    # ⚠️ El despertar NO es instantáneo y conviene saber por qué: si el
    # autoescalador ya retiró los nodos, hay que sumar el arranque de las VMs
    # (~1-2 min) ANTES de que Trino empiece a arrancar. Con los nodos calientes
    # es sólo Trino.
    kubectl rollout status sts/"$CR"-coordinator-default -n "$NS" --timeout=900s || true
    kubectl rollout status sts/"$CR"-worker-default      -n "$NS" --timeout=900s || true
    ;;
  status)
    kubectl get trinocluster "$CR" -n "$NS" \
      -o jsonpath='stopped={.spec.clusterOperation.stopped}{"\n"}' 2>/dev/null || true
    kubectl get pods -n "$NS"
    kubectl get nodes --no-headers | wc -l | xargs echo "nodos:"
    ;;
  *)
    echo "uso: $0 {on|off|status}" >&2; exit 2;;
esac
