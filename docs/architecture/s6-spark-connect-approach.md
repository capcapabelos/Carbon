# S6 · Approach — `SparkConnectServer`, y el número que decide el motor del SQL Editor

> **2026-08-09.** Se adelanta S6 por delante de S5·2-5 **a propósito**: S5 mide
> salud de tablas, no concurrencia interactiva — y lo que hay que decidir es el
> motor del SQL Editor. Estado de partida en [`sustrato-02.md`](sustrato-02.md).

---

## 0 · Por qué S6 ahora, y no al final

La decisión pendiente es **Spark Connect vs StarRocks** para el SQL Editor. Hoy
sólo hay argumentos; **S6 produce el brazo Spark del comparativo.** Sin él,
StarRocks entraría por folleto, que es exactamente el error que ya cometimos con
la federación de Trino.

Y es barato: `SparkConnectServer` es **un CRD de primera clase** del operador que
ya corre, el Gateway L7 con su certificado está **conservado** de F6, y los
`SecretClass` de TLS siguen ahí. No hay que construir infraestructura.

⚠️ **S6 NO desbloquea S5·1.** El `can_commit` sigue abierto; Spark Connect lee
igual que S2 y chocará con lo mismo el día que escriba.

---

## 1 · Qué es, y qué NO es

| | |
|---|---|
| **Es** | una **sesión de Spark de larga vida** con endpoint gRPC. El cliente manda plan lógico, el servidor lo ejecuta. Quita el arranque de sesión |
| **No es** | un motor nuevo, ni un acelerador. **No quita la planificación por stages** |

⚠️ **Ningún acelerador arregla la latencia interactiva por sí solo.** Gluten y
Comet miden 3-4× en TPC-H (picos de 23×) pero aceleran la **ejecución**, no el
arranque ni la planificación. Photon funciona en Databricks porque va con un SQL
Warehouse **siempre encendido** — que es justo lo que `SparkConnectServer` es.

**Limitaciones documentadas:**
- Spark Connect **no se integra con el History Server** (Stackable, desde 25.7).
- Soporte S3 de primera clase desde **26.3** — la nuestra es 26.7, así que está.

---

## 2 · Lo que hay que montar

### ① El `SparkConnectServer`

Reusa la configuración de catálogo **exacta** de S2 (`s2-spark-catalogo.yaml`):
`type=rest`, la cara, el prefijo de inquilino, OAuth2 y
`X-Iceberg-Access-Delegation: vended-credentials`. Lo único nuevo es que **vive**
en vez de morir con el job.

⚠️ **Identidad:** hoy sería `lakekeeper-spark` (rol `reader`) — correcto para
medir lectura. El editor multiusuario exige más, y ahí está el techo del §5.

### ② La exposición

El `Gateway` `136.69.107.171` y su certificado de Google Trust Services **siguen
en pie** (se conservaron a propósito al demoler Trino). Hace falta una
`HTTPRoute` nueva y un nombre — `spark.paladio.io` — sobre la **misma** IP.

⚠️ Spark Connect habla **gRPC**, no HTTP/1.1. Hay que verificar que el Gateway
L7 global de GKE lo enruta (soporta HTTP/2, que es lo que gRPC necesita, pero
**esto se mide, no se supone**).

### ③ La suspensión

El CRD lleva `clusterOperation.stopped`, igual que `TrinoCluster`. El patrón de
`trino-suspend.sh` **sirve tal cual**. Y aquí hay una diferencia de coste real
frente a StarRocks: **una capa de serving no se puede apagar**; un
`SparkConnectServer` sí.

---

## 3 · ⭐ El gate — que es una MEDIDA, no un «funciona»

S1-S4 tenían gates binarios. Éste no: su producto es **un número comparable**.

| | Qué se mide | Por qué |
|---|---|---|
| **①** | la sesión responde `SELECT 1` | el gate barato: gRPC llega por el Gateway |
| **②** | `SELECT count(*)` sobre una tabla real | paridad con S2, ya conocida |
| **③** | ⭐ **latencia p50/p95 con la sesión CALIENTE** | lo que ve un analista |
| **④** | ⭐ **N sesiones concurrentes** (1, 5, 20) | donde StarRocks presume y Spark no |
| **⑤** | ⭐ **la segunda vez de la misma query** | mide el efecto de caché — **el argumento nº1 de StarRocks para nuestra topología** |

⚠️ **El ⑤ es el que decide.** Los **3,4 s/query** que medimos con Trino eran
**topología** (GKE `europe-west1` → R2 WEUR), no motor. StarRocks ataca eso con
caché local en los pods; Spark Connect no tiene equivalente. Si ⑤ no mejora entre
la primera y la segunda pasada, **el problema no es el motor y cambiarlo no lo
arregla**.

### Control negativo

Comparar contra **DuckDB**, que sirve el editor hoy. Si Spark Connect no le gana
a 144 tablas, el argumento para cambiarlo tiene que ser tenencia o escala — **no
velocidad**, y hay que decirlo.

---

## 4 · Lo que S6 NO resuelve

- **La tenencia del editor.** `SparkConnectServer` es **una** sesión con **una**
  identidad de catálogo. El multiusuario real exige o un servidor por inquilino,
  o **Kyuubi** (aislamiento de sesión por usuario, Arrow desde 1.7) — que **no
  está en la familia Stackable**: sería infraestructura propia.
- **La identidad en el catálogo.** Con Spark Connect, Lakekeeper sigue viendo a
  `lakekeeper-spark`, no al usuario. **StarRocks 4.0 hace JWT identity
  passthrough** — es la ventaja de gobernanza que ningún camino Spark da hoy, y
  es exactamente lo que ha causado el bloqueo de S5·1.
- **La escritura.** Ver §0.

---

## 5 · El techo, dicho antes de medir

```
DuckDB           1 instancia, 1 warehouse por ATTACH   → no sirve a N inquilinos
Spark Connect    1 sesión, 1 identidad de catálogo     → concurrencia moderada
Kyuubi           1 sesión por usuario                  → multiusuario, infra propia
StarRocks        MPP + caché local + JWT passthrough   → serving, siempre encendido
```

Van en orden creciente de techo **y de coste operativo**. La pregunta de S6 no es
*«¿funciona Spark Connect?»* —funcionará— sino **«¿dónde está su techo, medido?»**,
para saber si hace falta subir un escalón.

---

## 6 · Fases

| | Fase | Gate |
|---|---|---|
| **S6·0** | el `SparkConnectServer` arriba | pod `Running`, catálogo montado |
| **S6·1** | conectividad por el Gateway | `SELECT 1` desde fuera, gRPC sobre TLS |
| **S6·2** | paridad con S2 | `count(*)` y `SELECT *` sobre tabla real |
| **S6·3** | ⭐ latencia caliente | p50/p95, y **la segunda pasada** |
| **S6·4** | ⭐ concurrencia | 1 / 5 / 20 sesiones, y dónde se cae |
| **S6·5** | el veredicto | tabla comparativa vs DuckDB, y el caso —o no— de StarRocks |
