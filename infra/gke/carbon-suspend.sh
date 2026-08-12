#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# infra/gke/carbon-suspend.sh   ·   suspender el cómputo cuando no se usa
#
#     bash infra/gke/carbon-suspend.sh off      # a cero
#     bash infra/gke/carbon-suspend.sh on       # de vuelta
#     bash infra/gke/carbon-suspend.sh status
#
# Sucede a `trino-suspend.sh`, que quedó obsoleto: **el namespace `trino` está
# vacío** desde que salió del norte (2026-08-09 · Spark = cómputo).
#
# ── ⚠️ LO QUE SUSPENDER APAGA DE VERDAD ───────────────────────────────────────
#
# **El SQL Editor deja de leer.** Y no es un efecto colateral: es la consecuencia
# buscada de que NO haya fallback (ver docs/piezas/COMPUTE.md §capa 3) —
# «preferimos el editor caído y ruidoso al editor sano y mentiroso». Con el
# cómputo a cero, `elegirMotorDeLectura` sigue devolviendo `spark` y la petición
# falla nombrando lo que falta, en vez de salir por otro motor con otro dialecto.
#
# ⚠️ **Y el error que se verá NO dirá «suspendido».** Medido: un cluster con el
# cómputo a cero da un `503 unconditional drop overload` del Gateway, que MIENTE
# — no es carga, es **ausencia de destino**.
#
# ── LA SUSPENSIÓN NO VIVE EN UN SOLO SITIO ────────────────────────────────────
#
# Son TRES piezas y hay que tocar las tres, porque el operador de Stackable sólo
# gobierna la primera:
#
#   ① SparkConnectServer  → `clusterOperation.stopped` (el CR; se lleva los executors)
#   ② spark-bridge        → réplicas a 0  (Deployment NUESTRO: el operador no lo ve)
#   ③ gravitino-irc       → réplicas a 0  (idem; inerte, pero ocupa 250m/1Gi)
#
# Escalar el StatefulSet de Spark a mano NO sirve: el operador lo revierte.
#
# ── EL ORDEN, Y POR QUÉ ES ÉSTE ───────────────────────────────────────────────
# Al APAGAR: primero el puente, luego el motor. Así nada intenta usar una sesión
# de Spark que se está muriendo — el fallo se da en la puerta, no a mitad de una
# query. Al ENCENDER, al revés.
# ═══════════════════════════════════════════════════════════════════════════════
set -u
NS_SPARK=spark
NS_CAT=catalog
CR=carbon-connect

estado() {
  echo "── SparkConnectServer/${CR}"
  kubectl -n "$NS_SPARK" get sparkconnectserver "$CR" \
    -o jsonpath='   stopped: {.spec.clusterOperation.stopped}{"\n"}' 2>/dev/null
  echo "── Deployments"
  kubectl -n "$NS_SPARK" get deploy spark-bridge \
    -o jsonpath='   spark-bridge   deseadas={.spec.replicas} listas={.status.readyReplicas}{"\n"}' 2>/dev/null
  kubectl -n "$NS_CAT" get deploy gravitino-irc \
    -o jsonpath='   gravitino-irc  deseadas={.spec.replicas} listas={.status.readyReplicas}{"\n"}' 2>/dev/null
  echo "── Pods"
  kubectl get pods -A --no-headers 2>/dev/null \
    | grep -E "^(spark|catalog) " | awk '{printf "   %-46s %s\n", $2, $4}'
  echo "── Nodos"
  kubectl get nodes --no-headers 2>/dev/null | awk '{printf "   %s\n", $1}'
}

case "${1:-status}" in
  off)
    echo "⏸  suspendiendo el cómputo…"
    kubectl -n "$NS_SPARK" scale deploy/spark-bridge --replicas=0
    kubectl -n "$NS_CAT"   scale deploy/gravitino-irc --replicas=0 2>/dev/null || true
    kubectl -n "$NS_SPARK" patch sparkconnectserver "$CR" --type=merge \
      -p '{"spec":{"clusterOperation":{"stopped":true}}}'
    echo ""; estado
    echo ""
    echo "⚠️  El SQL Editor NO puede leer hasta 'on'. Y el error que verá será un"
    echo "    503 del Gateway, que dice CARGA y significa AUSENCIA DE DESTINO."
    ;;
  on)
    echo "▶  reanudando el cómputo…"
    kubectl -n "$NS_SPARK" patch sparkconnectserver "$CR" --type=merge \
      -p '{"spec":{"clusterOperation":{"stopped":false}}}'
    kubectl -n "$NS_CAT"   scale deploy/gravitino-irc --replicas=1 2>/dev/null || true
    kubectl -n "$NS_SPARK" scale deploy/spark-bridge --replicas=1
    echo ""; estado
    echo ""
    echo "⏱  La primera query paga la sesión fría: ~5.8 s frente a ~125 ms en"
    echo "    caliente (el 47× de B0). No es un fallo — es el arranque."
    ;;
  status) estado ;;
  *) echo "uso: $0 {on|off|status}"; exit 1 ;;
esac
