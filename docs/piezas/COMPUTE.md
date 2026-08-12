# ⚙️ PIEZA · COMPUTE — dónde se ejecuta el SQL

| | |
|---|---|
| **Versión** | **v0.1** — *capa 1 de N: el sustrato físico* |
| **Estado** | ⚠️ **Un nodo, al 88 % de CPU** |
| **Última medición** | **2026-08-12** |

> ⚠️ **Esta pieza se traza por capas y va por la primera.** Aquí está **el sustrato
> físico**: qué hay encendido, con qué versiones y con cuánto sitio. Las capas
> siguientes —el registro de motores, la elección, el puente y el protocolo— vienen
> después.
>
> **Y COMPUTE no es Junction.** Junction *elige* y *despacha*; COMPUTE es **lo que hay
> al otro lado**. Junction tendrá su propia pieza.

---

## Qué es

> **Un único cluster de Kubernetes en `europe-west1` con Spark encima**, y un puente
> HTTP delante porque Spark Connect no habla con Node.

### Qué NO es

- **No es la ingesta.** La ingesta es Node + PyIceberg y **no toca este cluster**
  ([INGESTION](INGESTION.md)).
- **No es plural, hoy.** Hay un registro de motores, pero *elegible* es uno.
- **No está expuesto.** Ningún `Service` tiene IP externa: **todo es `ClusterIP`**.

---

## Capa 1 · El sustrato físico, medido

### El nodo — uno

```
n2-standard-4 · 4 vCPU · 16 GiB · GKE v1.35.6
pool: main-pool-4 (autoescalado 1→4)   ⛔ techo real: CPUS_ALL_REGIONS = 12
```

⚠️ **Ocupación actual: 88 % de CPU y 87 % de memoria reservadas.** Quedan ~500m y
~2 GiB. El límite agregado va al **432 %** de la capacidad: está **sobrecomprometido a
propósito** —los picos se solapan— pero eso significa que **una sola pieza más obliga
a un segundo nodo**.

*(La subida de 82 %→88 % es el IRC de Gravitino que entró hoy — [mapa §8·quater](../architecture/index-gobernanza-mapa.md).)*

### Qué corre dentro

| Pod | Imagen | CPU req | Mem req |
|---|---|---|---|
| `carbon-connect-server-0` | `spark-k8s:4.1.2-stackable26.7.0` | 500m | 3 Gi |
| `spark-connect-server-…-exec-1` | idem | 300m | 2 Gi |
| `spark-connect-server-…-exec-2` | idem | 300m | 2 Gi |
| `spark-bridge` | `python:3.12-slim` | 250m | 768 Mi |
| `gravitino-irc` | `apache/gravitino-iceberg-rest:1.2.0` | 250m | 1 Gi |

⭐ **El puente es un `python:3.12-slim` de 250m.** No es un motor: es un **traductor de
protocolo**, y su tamaño lo dice.

### Cómo está declarado

**Un solo CR**, gestionado por el operador de Stackable:

```
sparkconnectserver.spark.stackable.tech/carbon-connect     (3 días de vida)
   productVersion: 4.1.2
   server.cpu.max: 2     ·  executor.cpu.max: 1
   clusterOperation.stopped: false  ·  reconciliationPaused: false
```

Operadores: `spark-k8s` · `commons` · `listener` · `secret`, **todos 26.7.0**.

⚠️ **`executor.replicas` no está declarado** — los 2 ejecutores que corren salen del
default del operador, no de una decisión nuestra escrita.

### El perímetro de red

```
carbon-connect-server            ClusterIP   ← Spark Connect (gRPC)
carbon-connect-server-headless   ClusterIP
carbon-connect-server-metrics    ClusterIP
spark-bridge                     ClusterIP   ← el puente HTTP
gravitino-irc                    ClusterIP
```

✅ **Nada tiene IP externa.** El cómputo **no es alcanzable desde internet**; se entra
por el puente, y al puente sólo desde dentro del cluster (o por `port-forward`).

### Lo que ya NO está

**El namespace `trino` existe y está vacío.** Trino salió —era la decisión de
2026-08-09 (Spark = cómputo · StarRocks = serving)— y con él el pool bajó de 3 nodos a
1. **Esa salida es el presupuesto de todo lo que entre ahora.**

---

## Lo que esta capa ya deja ver

| | |
|---|---|
| ⚠️ | **88 % de CPU reservada en un solo nodo.** No hay margen para una pieza más sin un segundo nodo — y el techo de cuota es 12 vCPU |
| ⚠️ | **Los 2 ejecutores son un default, no una decisión.** `executor.replicas` no está en el CR |
| ⚠️ | **Un solo `carbon-connect-server`, sin réplica.** Si cae, no hay cómputo — y el puente también es **1 réplica** |
| ✅ | **Nada expuesto a internet**, y las versiones de operador y producto son coherentes (26.7.0 / 4.1.2) |

---

## Capas pendientes de esta pieza

```
capa 2 · EL REGISTRO DE MOTORES   qué motores existen en código y cuáles son ELEGIBLES
capa 3 · LA ELECCIÓN              elegirMotorDeLectura / getSqlEngine, y sus ramas
capa 4 · EL PUENTE                por qué existe, qué traduce, y el 47× de sesión fría
capa 5 · EL PROTOCOLO             Spark Connect: sesión, catálogo, y quién la construye
```

---

## Historial

| Versión | Fecha | |
|---|---|---|
| v0.1 | 2026-08-12 | Capa 1: el sustrato físico. Un nodo al 88 %, Spark 4.1.2 sobre Stackable 26.7.0, todo `ClusterIP`, y Trino ya fuera |
