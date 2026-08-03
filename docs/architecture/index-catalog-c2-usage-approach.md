# Approach · C2 — Eventos y métricas de uso del Index Catalog

> **Qué desbloquea.** Hoy `lifecycle_audit` tiene **0 filas** y no sabemos **qué tablas se leen, quién las lee, ni cuáles no toca nadie**. Sin eso no hay *popularity*, ni tablas muertas, ni coste por consumidor, ni —lo que importa para el norte— forma de que un agente sepa **qué Pod es el bueno**. Es la debilidad **D4** de [index-catalog-sota.md](index-catalog-sota.md) y el concepto **C2** que se calca de Polaris.
>
> ⚠️ **Esto es un APPROACH, no una ejecución.** Ninguna de las fases está hecha. El orden y los gates son lo que se compromete; los nombres de columna se afinan al escribir la migración.
>
> Cruza con: [index-catalog-sota.md](index-catalog-sota.md) (de dónde sale) · [openmetadata-positioning.md](openmetadata-positioning.md) (**quién es first-party de estos hechos** — léelo antes de la Fase C2·4) · [junction.md](junction.md) (la puerta que se instrumenta) · [agentic-data-cloud.md](agentic-data-cloud.md) §7-8 (el bucle que esto cierra).

---

## 0 · ⚠️ La premisa que se cayó antes de empezar

En [index-catalog-sota.md §6·C2](index-catalog-sota.md) escribí que el atajo era el `MetricsReporter` de Iceberg: *«es de la spec, no del catálogo ⇒ lo emite el motor ⇒ no depende de nadie»*.

**Medido: es verdad como spec y falso como capacidad disponible.**

| Runtime | ¿Emite `ScanReport`/`CommitReport`? | Nuestro motor |
|---|---|---|
| Iceberg **Java** | ✅ `RESTMetricsReporter` es el **default** con un catálogo REST | ⚠️ sólo **Trino** |
| **pyiceberg** | ❌ petición de función abierta ([iceberg-python#847](https://github.com/apache/iceberg-python/issues/847)) | `warehouse-writer`, `ml-runner` |
| **iceberg-rust** | ❌ issue abierto ([iceberg-rust#1496](https://github.com/apache/iceberg-rust/issues/1496)) | **Karma** |
| **DuckDB iceberg** | ❌ ni metrics ni Scan API ([duckdb-iceberg#977](https://github.com/duckdb/duckdb-iceberg/issues/977)) | `duck-server` — **el motor principal** |

⇒ **Tres de nuestros cuatro motores no pueden emitir**, y el único que sí (Trino) lo instalamos para OpenMetadata, no para servir a Carbon. **C2 no se puede construir sobre el hook de la spec.**

**Y eso no lo debilita: lo redirige al sitio correcto.** El hecho de uso se emite **desde la puerta**, que es lo que controlamos — y es exactamente donde la decisión ① del owner va a poner la cara Iceberg REST (`N·3a`). Instrumentar la puerta ahora significa que, cuando los motores externos entren por ella, **caen dentro del mismo instrumento sin trabajo adicional**.

---

## 1 · El principio

> **Un hecho de uso se EMITE desde el punto que lo conoce. No se infiere de un log después.**

Es la diferencia estructural con cómo lo resuelve un producto del plano de metadata (OpenMetadata parsea *query logs* en un workflow por lotes y produce **percentiles** — «0th = nunca consultada»). Un parser de logs no puede ver una hidratación de Pod, ni una lectura de features de ML, ni una llamada de agente, ni **por qué** se permitió. Nosotros estamos en el camino: lo sabemos exactamente, en el momento, y sabemos **qué política lo decidió**.

De ahí las cinco reglas que gobiernan el diseño:

| # | Regla | Por qué |
|---|---|---|
| **R1** | **Emitir NUNCA puede romper la lectura.** Fallo de emisión = warn, jamás excepción propagada | Una telemetría que tumba el camino caliente se apaga en la primera incidencia, y entonces no hay telemetría |
| **R2** | **Append-only. Un evento no se UPDATE-a jamás** | Un hecho no cambia. Lo que cambia son las proyecciones, que se recomputan |
| **R3** | **El reloj es el del servidor de BD**, no el del cliente | Misma disciplina que ya rige en los workflows: un `Date.now()` de cliente hace irreproducible cualquier agregado |
| **R4** | **Nunca el texto de la consulta en crudo — su HUELLA** | Un `WHERE email = '…'` mete PII en la tabla de auditoría. Se guarda el SQL normalizado + hash; el texto literal, sólo bajo política |
| **R5** | **Los accesos DENEGADOS son los eventos más valiosos** | Casi todos los sistemas registran sólo los éxitos. El intento denegado es la señal de seguridad y la de cobertura («alguien quiso esto y no pudo») |

---

## 2 · El modelo

Dos tablas: **el hecho** (append-only, mucho volumen) y **la proyección** (recomputable, poco volumen). Nunca se consulta la primera desde la UI.

### 2.1 · `access_events` — el hecho

**Grano: una fila por PASO POR LA PUERTA.** No por fila leída (sería el dato, no el registro sobre el dato) y no por sesión (perdería el objeto).

```
id             uuid
occurred_at    timestamptz  DEFAULT now()      ← R3: reloj del servidor
workspace_id   uuid         NOT NULL

-- QUIÉN
actor_kind     text     'user' | 'service' | 'agent' | 'job'
actor_id       text                             ← user id, service account, agent id

-- QUÉ
securable_kind text     'workspace'|'catalog'|'schema'|'dataset'   ← el vocabulario de C1
securable_id   uuid
operation      text     'resolve'|'read'|'query'|'write'|'ddl'|'hydrate'

-- POR DÓNDE
surface        text                             ← sql_editor, pipeline, dashboard, pod, sdk, mcp…
engine         text                             ← duckdb | pyiceberg | karma | trino | node
port           text                             ← el puerto del PortRegistry, cuando aplique

-- CÓMO FUE
outcome        text     'ok' | 'denied' | 'error'
denied_reason  text                             ← R5
duration_ms    integer
rows           bigint   NULL                    ← NULL = «no se sabe», nunca 0
bytes_scanned  bigint   NULL                    ← idem; sólo algunos motores lo saben

-- LOS ENGANCHES QUE LO HACEN VALER
policy_id      uuid  NULL  → policies(id)       ← ⭐ C1: QUÉ decidió, no sólo qué pasó
txn_id         uuid  NULL  → dataset_transactions(id)   ← une lectura y escritura
query_hash     text  NULL                       ← R4
request_id     text  NULL                       ← idempotencia y correlación
```

**Las tres columnas que separan esto de un log de acceso cualquiera:**

- **`policy_id`** — registra **qué política decidió**. Es lo que convierte la tabla en una auditoría defendible, y es imposible para cualquiera que no esté en el camino. Es también el primer **consumidor real de C1**.
- **`txn_id`** — cose el uso con el ledger de intención (907 filas): por primera vez, «quién leyó lo que esta escritura produjo».
- **`outcome='denied'` + `denied_reason`** — el evento que nadie guarda.

**Volumen y retención.** `occurred_at` como clave de partición mensual desde el día 1 (retrofitear particiones sobre una tabla caliente es caro). La retención **se declara como una política de C1** (`type='retention'` adjunta al workspace) — que es el primer sitio donde C1 y C2 se necesitan mutuamente.

### 2.2 · `usage_daily` — la proyección

```
(workspace_id, securable_kind, securable_id, day, operation, actor_kind, surface)
   → events, ok_count, denied_count, rows_sum, p95_duration_ms, distinct_actors
```

**Recomputable desde el hecho**, nunca autoritativa. Es lo que leen la UI y OpenMetadata. Regla: **si una pregunta se puede responder desde `usage_daily`, no se toca `access_events`.**

> **Y el invariante del pilar se respeta.** Esto **no** es una copia de nada que el catálogo sepa: Lakekeeper no sabe quién leyó, ni por qué superficie, ni bajo qué política. *Index guarda lo que el catálogo no puede saber* — el uso es el ejemplo más puro que hay.

---

## 3 · Dónde se instrumenta

**En un solo sitio, y ya existe.** No se instrumentan N call-sites: se instrumenta la puerta.

| Punto | Qué emite | Estado |
|---|---|---|
| `loadItemForConsumption` | `resolve` + `read` — **la lectura gobernada, única y real** | ✅ existe, es único |
| `runQuery` | `query` con `query_hash`, motor y veredicto de tenencia | ✅ existe |
| El brazo de escritura de Junction | `write`/`ddl`, **cosido a `txn_id`** | ✅ existe |
| Hidratación de Pods | `hydrate` por atributo | 🔜 cuando exista el Pod Layer |
| **`N·3a`** (la cara REST) | `resolve` de motores **externos** | 🔜 y **cae solo**: es la misma puerta |
| Trino / Lakekeeper | `ScanReport` (Java) · CloudEvents | 🔜 opcional, enriquece — no es la fuente |

> ⭐ **El argumento de secuencia:** instrumentar la puerta **antes** de N·3a significa que el día que Spark o Trino entren por Index Catalog, su uso queda registrado sin escribir una línea más. Al revés —N·3a primero— habría que volver a pasar por ahí.

---

## 4 · Las fases

Cada una con su harness, en `scripts/governance/`.

### ✅ C2·0 · El esquema + el emisor **inerte** — **HECHO (2026-08-03)**

| Pieza | |
|---|---|
| **Migración** | [`20261267_access_events.sql`](../../supabase/migrations/20261267_access_events.sql) — **aplicada y auto-verificada**. `access_events` particionada por mes + `usage_daily` |
| **El emisor** | [`lib/governance/access-event.ts`](../../lib/governance/access-event.ts) — fire-and-forget, buffer acotado, **INERTE** tras `ENABLE_ACCESS_EVENTS` |
| **Tests** | [`access-event.test.ts`](../../lib/governance/access-event.test.ts) — **15 verdes** (la huella y el buffer, las dos mitades puras) |
| **Gate en vivo** | [`scripts/governance/access-event-gate.ts`](../../scripts/governance/access-event-gate.ts) — **16 verdes / 0 rojos** contra producción |

**Cuatro decisiones de forma, para no re-litigarlas:**

1. **Particionada por mes, con partición `DEFAULT`.** La DEFAULT no es pereza: es **R1 hecha esquema**. Sin ella, el mes en que nadie creara la partición siguiente, *cada* INSERT fallaría — y un fallo de telemetría se convertiría en un fallo de producto. ⚠️ Con la DEFAULT poblada, crear después la partición que solapa **falla**: hay que mover las filas primero. Por eso se crean **tres meses por adelantado**.
2. **PK = `(id, occurred_at)`** — Postgres exige la clave de partición en toda restricción única.
3. **⭐ Sin claves ajenas, a propósito.** `policy_id` y `txn_id` son referencias **blandas**: un `ON DELETE CASCADE` significaría que **borrar una política borra la evidencia de que se aplicó** —eso no es integridad, es destruir pruebas— y un `SET NULL` mutaría una tabla append-only. De paso se ahorran dos comprobaciones por INSERT en el camino caliente.
4. **`rows_returned`/`bytes_scanned` NULL = «no se sabe», nunca 0** (§0: tres de nuestros cuatro motores no pueden reportarlo).

**Lo que el gate demostró en vivo** (todo en una transacción con `ROLLBACK`): el enrutado a `access_events_2026_08` · **una fecha sin partición cae en la DEFAULT en vez de fallar** · los tres CHECK de vocabulario rechazan · **acepta `policy_id`/`txn_id` inexistentes y declara cero FKs** · RLS activa en las dos · el emisor nace inerte.

> 🔴 **Y una lección: `BUFFER_LIMIT` era código muerto, y lo destapó su propia prueba.** `flushAccessEvents` hace el `splice` **antes** del primer `await` —o sea, síncrono—, así que la cola se vaciaba al tocar el umbral y jamás llegaba al tope. El bulto no estaba en la cola sino en el **número de lotes en vuelo**: con la base lenta se apilaban N inserciones concurrentes, que es la misma memoria sin límite por otro camino. Se añadió una guarda `flushing` (soltada en `finally`, o un solo fallo dejaría el emisor bloqueado para siempre). **Una cota que no se ha visto morder no es una cota.**

### ✅ C2·1 · Instrumentar la puerta de LECTURA — **HECHO (2026-08-03)**

Las **dos** entradas de Junction quedan medidas, y la instrumentación vive **en la puerta**, no en los llamantes: un camino nuevo queda contado por existir, no por acordarse.

| Entrada | Qué emite |
|---|---|
| `loadItemForConsumption` | `read` (intent `read`/`stream`) o `resolve`, con `duration_ms`, y `denied`/`error` si lanza |
| `runQuery` | **dos granos**: un `query` por llamada (workspace, huella, filas, motor) **+ un `read` por tabla base** |

**⭐ La decisión que hace esto barato: `runQuery` se ENVUELVE, no se siembra por dentro.** Su cuerpo tiene **una docena de puntos de rechazo** (verbo no autorizado, sin workspace, sin tablas, plan fallido, cross-workspace ×2…); sembrar `recordAccessEvent` en cada uno garantizaba que el siguiente naciera sin medir. Envolviendo, un rechazo futuro queda contado por construcción. Y el grano por tabla sale **sin tocar una línea del cuerpo**, porque `QueryResult.bindings` —que ya existía como observabilidad para el editor— trae los `datasetId` resueltos.

**Por qué hacen falta los dos granos:** el `query` responde *quién consulta y cuánto*; sólo el `read` por tabla responde *qué tablas se leen y cuáles no toca nadie* — que es la pregunta 1 de C2·2.

**Gate en vivo** ([`scripts/governance/c21-door-gate.ts`](../../scripts/governance/c21-door-gate.ts)) — **11 verdes / 0 rojos**, y borra lo que escribe:
- inerte por defecto: 50 llamadas → cero acumulado;
- **el camino apagado cuesta 18,6 µs por llamada** — cuatro órdenes de magnitud por debajo del criterio de parada de 5 ms, así que **la cifra comprometida se cumple con margen**;
- los dos granos aterrizan con su forma; el grano por tabla deja `rows_returned` en **NULL** («no se sabe», no 0);
- un rechazo aterriza como `denied` con su razón (`cross-workspace`);
- `occurred_at` lo pone el **servidor** (R3), aunque el emisor no lo mande.

⚠️ **Lo que el gate NO prueba, dicho aquí y no descubierto luego:** no ejercita un `SELECT` real del SQL Editor de punta a punta — eso exige ml-runner y duck-server vivos y es trabajo de `facade-smoke`. Que la puerta *llame* al emisor lo sostienen el tipado y los 301 tests de la suite, no esta sonda. **Encender en un workspace real sigue pendiente**, y es el primer paso de C2·2.

### ✅ C2·2 · La proyección + las tres preguntas — **HECHO (2026-08-03)**

| Pieza | |
|---|---|
| **Migración** | [`20261268_usage_projection.sql`](../../supabase/migrations/20261268_usage_projection.sql) — **aplicada y auto-verificada** |
| **El barrido** | `rebuild_usage_daily(from, to)` — UPSERT idempotente, agregación **en SQL** |
| **Las tres preguntas** | **vistas**: `usage_dead_datasets` · `usage_top_datasets` · `usage_by_consumer` |
| **El scheduler** | [`usage-rollup-scheduler.ts`](../../lib/workers/lakehouse/usage-rollup-scheduler.ts), cableado en `start-workers` · **opt-in** `ENABLE_USAGE_ROLLUP` (cron `20 * * * *`) |
| **Gate en vivo** | [`c22-projection-gate.ts`](../../scripts/governance/c22-projection-gate.ts) — **17 verdes / 0 rojos**, y borra lo que siembra |

**Las decisiones que lo hacen robusto:**

1. **⭐ Las preguntas son VISTAS, no consultas en TypeScript.** La pregunta *es* el entregable: escrita en el esquema la contestan por igual la UI, un script, OpenMetadata o un `psql`, y no hay dos definiciones de «tabla muerta» compitiendo. Las tres con **`security_invoker = true`** — una vista sobre tablas con RLS y sin eso es un agujero de tenencia silencioso, así que **la migración lo comprueba** en vez de confiarlo.
2. **El agregado se hace en SQL.** Un `percentile_cont` y un `count(distinct)` sobre millones de filas no se traen a Node.
3. **UPSERT, no DELETE+INSERT.** `access_events` es append-only ⇒ el juego de claves de un día sólo puede crecer. Recomputar sin borrar evita la ventana en la que la UI vería ceros a media pasada — y hace que **solapar ventanas sea gratis**, que es lo que permite la ventana de **dos días** del scheduler (eventos que llegan tarde, bordes de huso).
4. **El barrido no tiene dry-run, a propósito**: no muta dato ni catálogo, sólo recomputa una derivada idempotente. Un fallo tampoco detiene el scheduler — la pasada siguiente converge sola.

**Lo que el gate demostró:** el agregado (15 eventos → 12 ok / 3 denegados, p95, actores distintos) · **`rows_sum` es NULL y no 0 cuando nadie supo contar filas** —el «no se sabe» sobrevive al agregado— y suma cuando sí se sabe · **tres barridos seguidos dan los mismos 15** · la tabla fría sale como muerta y la caliente no · el ranking dice **por qué superficie** · y los denegados salen por consumidor.

> 📊 **Primer número real del pilar:** **111 de 112 datasets no tienen un solo acceso registrado.** Es el estado esperado —el emisor está apagado— y es exactamente la línea base contra la que se leerá el primer día encendido.

⚠️ **El gate de «una semana real» sigue pendiente**, y depende de una sola cosa: encender `ENABLE_ACCESS_EVENTS` en un workspace. Nada más bloquea.

### 🔁 C2·3 · Los denegados y el enganche con C1 — **PARTIDO, y una mitad ya está**

**La mitad de los denegados llegó con C2·1 y está verificada**: el envoltorio de `runQuery` mapea todo `QueryRejectedError` a `outcome='denied'` con su `code` como razón — incluidos los dos rechazos cross-workspace que antes ocurrían **en silencio**. El gate de C2·2 lo ve por consumidor.

**La mitad de `policy_id` está BLOQUEADA, y no por nosotros:** registrar *qué política decidió* exige que **alguna política decida algo**, y hoy ninguna lo hace — la entidad de C1 nace vacía y la puerta aún no la consulta. Aplicar política es **C3 + C5**. La columna existe, el emisor la acepta y el gate la ejercita; lo que falta es el productor.

> **Consecuencia práctica: C2·3 no es una fase pendiente, es una casilla que rellena C3.** No hay trabajo que hacer aquí ahora.

<details><summary>El plan original de C2·3</summary>
`outcome='denied'` en la validación de tenencia de `runQuery` (que **ya rechaza** cross-workspace y hoy lo hace en silencio) + `policy_id` poblado cuando la decisión venga de una política.
- **Gate:** un intento cross-workspace deja **una fila `denied`** con su razón; y una lectura gobernada por una política de C1 deja el `policy_id` que la decidió.
</details>

### 🔁 C2·4 · La proyección hacia OpenMetadata — **RE-ENCUADRADA por la tesis de plataforma**

Se escribió cuando OM iba a ser la superficie donde se leyera el uso. [platform-thesis.md](platform-thesis.md) y [openmetadata-positioning.md](openmetadata-positioning.md) cambiaron eso: **OM deja de ser autoridad de gobernanza**, y su papel se encoge a superficie humana y especificación.

**Sigue siendo válida como PROYECCIÓN** —N2-ter dice literalmente que de lo que pasa por Junction somos first-party y proyectamos—, pero deja de ser una fase del registro y pasa a ser **un conector de salida**, decidible cuando el uso real exista. `usage_daily` ya tiene la forma para ello.

### 🔒 C2·5 · Enriquecer con los motores — **CONGELADA, con disparador**

§0 midió que **sólo Iceberg Java emite** métricas, y nuestro único motor Java es Trino, que sirve a OM y no a Carbon. Enriquecer `bytes_scanned` desde ahí cubriría una fracción del tráfico y ninguno del camino principal.

**Disparador para volver a la mesa:** que pyiceberg ([#847](https://github.com/apache/iceberg-python/issues/847)), iceberg-rust ([#1496](https://github.com/apache/iceberg-rust/issues/1496)) o duckdb-iceberg ([#977](https://github.com/duckdb/duckdb-iceberg/issues/977)) implementen el reporter. Entra por el mismo hueco, sin rediseño.

---

## 4·bis · ⭐ Dónde queda C2

**El registro está COMPLETO como sustrato.** Hecho y verificado en vivo: el hecho (C2·0), la puerta que lo emite (C2·1) y la proyección con sus tres preguntas (C2·2) — **44 comprobaciones en vivo y 15 tests unitarios, todo en verde**.

**Lo único que separa esto de tener datos es una variable de entorno:**

```bash
ENABLE_ACCESS_EVENTS=true    # la puerta empieza a emitir
ENABLE_USAGE_ROLLUP=true     # el barrido empieza a proyectar
```

Y una decisión pequeña que **no es técnica**: en qué workspace se enciende primero. El resto de C2 —③, ④ y ⑤— o lo rellena C3, o lo decide un conector, o espera a un tercero.

---

## 5 · Lo que C2 **no** hace

- **No autoriza.** Registra la decisión; no la toma. Tomarla es C3+C5.
- **No sustituye al ledger.** `dataset_transactions` es la **intención antes**; `access_events` es el **hecho después**. Se cosen por `txn_id`, no se funden.
- **No mide el dato, mide el acceso al dato.** Perfilado y calidad de columna son de OM/Trino y ya están en marcha.
- **No es un log de aplicación.** Si el evento no es sobre un securable gobernado, no va aquí.

---

## 6 · Los riesgos, sin adornos

| Riesgo | Mitigación |
|---|---|
| **Volumen** — es la tabla que más crece del Index | Partición mensual desde el día 1 + retención como política C1 + la UI lee sólo la proyección |
| **Latencia en el camino caliente** | R1 (fire-and-forget con buffer acotado) + criterio de parada numérico en C2·1 |
| **PII en el texto de consulta** | R4: huella normalizada, nunca el literal. Y el `query_hash` es **suficiente** para las tres preguntas de C2·2 |
| **Doble contabilidad** | `request_id` + idempotencia por `(request_id, operation, securable_id)` |
| **Se instrumenta y nadie lo mira** | Es el riesgo REAL, y por eso C2·2 es una fase con gate propio: **el entregable no es la tabla, son las tres respuestas** |
| **Cobertura falsa** | Un camino que no pase por la puerta no se registra, y su ausencia **parece «no se usa»**. Contención: el censo de puertos del `PortRegistry` como lista de lo que debe aparecer — y lo que no aparezca, se investiga |

> ⚠️ **El último es el que más se parece a un error nuestro anterior**: `iceberg_freshness()` comparaba dos tablas de PG y daba una respuesta con sentido aparente sobre una premisa que había dejado de ser cierta. Un evento ausente y un objeto no usado se ven **exactamente igual** en un `SELECT`. Por eso la cobertura se declara, no se supone.

---

## 7 · Por qué este orden y no otro

C2 va **después** de C1 y **antes** de N·3a, y las dos cosas por la misma razón: `policy_id` sólo se puede registrar si la entidad Policy existe (C1, ✅ hecha), y la puerta sólo se instrumenta una vez si se instrumenta **antes** de que entren los motores externos.

Y hay un tercer motivo, del norte: [`agentic-data-cloud.md §8`](agentic-data-cloud.md) promete *«materializar un Pod caliente cuando el patrón de uso lo justifique — una decisión de plano de datos, tomada desde el conocimiento del uso»*. **Ese conocimiento del uso es exactamente esta tabla.** Sin C2, esa frase del norte no tiene sustrato.
