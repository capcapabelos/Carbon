# La infraestructura del warehouse — qué es, y en qué orden atacarla

> **Qué es este doc.** El terreno medido sobre el que se va a construir el plano de datos
> Iceberg + Parquet, y las cuatro decisiones que esa medición impone, priorizadas.
>
> **Qué NO es.** El diseño del plano de datos. Aquí no se elige motor ni formato: se
> establece qué **permite y qué prohíbe** el sustrato, que es lo que hace que esa
> elección sea una deducción y no una opinión.
>
> Medido el 2026-07-31 contra la infraestructura viva. Censo reproducible:
> `scripts/dataspaces/warehouse-census.ts`.

---

## 0 · Las tres capas, y sus roles asimétricos

```
   R2  ──────────────  los BYTES        inmutables, baratos, egress gratis
   Lakekeeper  ──────  la AUTORIDAD     quién puede qué, y cuál es la versión buena
   Postgres (suyo)  ─  la ATOMICIDAD    un puntero por tabla, con compare-and-swap
```

**R2** es S3-compatible pero no es S3: **egress gratis**, storage $0.015/GB-mes, y el
coste real en las OPERACIONES (Class A escritura $4.50/M · Class B lectura $0.36/M).
Soporta conditional writes (`If-Match`/`If-None-Match`), multipart, CopyObject,
DeleteObjects. **No soporta versioning de objeto.**

**Lakekeeper** es la Iceberg REST Catalog spec en Rust. Jerarquía
`Server > Project > Warehouse > Namespace > Table/View`. Hace *table maintenance* por su
cuenta (expira snapshots tras el commit, no por cron; limpia huérfanos en workers), tiene
soft-delete con retención (**undrop**), y **no** tiene multi-table transactions ni
server-side scan planning.

### ⭐ Y el hecho que reencuadra todo: dónde vive la atomicidad

**Iceberg no logra ACID en el storage. Lo logra en el catálogo.** El catálogo guarda
exactamente un dato por tabla —el puntero al `metadata.json` vigente— y un commit es un
**compare-and-swap** sobre ese puntero. Lakekeeper está respaldado por Postgres, así que
**ese CAS es una transacción de PostgreSQL**.

Acabamos de demoler el plano de datos de Postgres, y la infraestructura del warehouse
tiene Postgres en el corazón. **No es una recaída: es la tesis funcionando.**

| | Qué guardaba | Con qué crecía |
|---|---|---|
| El PG que demolimos | **las filas** | con el DATO |
| El PG de Lakekeeper | **un puntero por tabla** | con el nº de TABLAS |

Corolario operativo que conviene tener presente: hay **tres Postgres** en la plataforma
—Index (gobernanza), el catálogo de Lakekeeper, y su almacén de secretos— y su `/health`
los expone como pools separados. Dos de los tres no son nuestros.

---

## Las cuatro prioridades

### 🥇 P1 · El acceso a R2 no está delegado — y eso encierra la pluralidad de motores

**El síntoma:** el ml-runner reporta `vending: false`. Todo acceso a R2 va hoy con
**credenciales estáticas nuestras**, embebidas en el servicio.

**La consecuencia, que es la que importa:** cualquier motor que quiera leer el warehouse
tiene que **pasar por nuestro backend o llevar las llaves puestas**. La arquitectura
entera —cintura estrecha, motores plurales detrás de la puerta— está apoyada en una
capacidad que hoy está apagada. DuckDB no puede leer R2 directo. Un cliente externo,
tampoco. Y el catálogo no puede aplicar SUS permisos, porque no participa en el acceso.

Es la prioridad 1 porque **es la única que bloquea a las otras tres**: sin delegación no
hay motores plurales, y sin motores plurales la conversación sobre Spark/DuckDB/Karma es
teórica. → [Detalle abajo](#-p1-en-detalle--por-qué-el-vending-no-es-encender-un-flag).

---

### 🥈 P2 · El coste y la latencia escalan con el METADATA, no con el dato

**Medido:** el warehouse son ~60 MB en ~86 tablas. Un fichero de datos por tabla.
Fichero medio de **9 KB** en el namespace de producción.

Con egress gratis y lecturas a $0.36/M, el dato es prácticamente gratis. Lo que se paga
—en dinero y sobre todo en **latencia**— es la cadena que hay que recorrer para servirlo:

```
catálogo REST → metadata.json → manifest list → manifest → footer Parquet → datos
```

Seis round-trips para entregar 4 KB. **El cuello no es el cómputo: es el metadata.**

Esto reordena las prioridades técnicas de forma contraintuitiva: cambiar de motor mueve
poco; **cachear o colapsar los round-trips de metadata lo mueve todo**. Y es la razón
concreta por la que la reputación de un motor ("Spark escala") no aplica aquí.

---

### 🥉 P3 · No hay transacciones multi-tabla, y es una restricción DURA

No es una carencia de nuestro código: **la Iceberg REST spec no las tiene y Lakekeeper
tampoco**. Cualquier operación que toque dos tablas no puede ser atómica en el warehouse.

El caso vivo es el **split de pipeline**: escribe dos salidas y, desde D·5, cada una es un
snapshot Iceberg independiente. Hoy lo envuelve un `SAVEPOINT` de Postgres — que protege
la parte de *Index*, no los dos snapshots. Si el segundo falla, el primero ya está
publicado.

Es la restricción que el JOP intenta acotar, y hay que **diseñar con ella**, no contra
ella: o se acepta la no-atomicidad y se compensa (el camino del JOP), o se evita el caso
(una sola tabla por operación).

---

### 4️⃣ P4 · Lakekeeper mantiene, pero no computa

Expira snapshots y limpia ficheros huérfanos **él solo**. Eso es más de lo que suele
asumirse de un catálogo, y quita trabajo.

Pero **compactar no**: reescribir datos exige un motor. Con el layout actual (un fichero
por tabla) **no hay nada que compactar** — es P4 y no P2 precisamente por eso. Pasará a
importar cuando el write path sea append-frecuente, y entonces la pregunta «¿qué motor?»
tendrá una respuesta empírica en vez de una preferencia.

---

## 🥇 P1 en detalle — por qué el vending NO es «encender un flag»

### Ya se intentó, y falló. Medido en vivo el 2026-07-09

`LAKEHOUSE_REST_VENDING=1` existe y está documentado en el código
(`services/ml-runner/app/lakehouse/writer.py`). Se probó contra la infraestructura real:

| | |
|---|---|
| **WRITES** | fallan en `CreateMultipartUpload` |
| **READS** | fallan en `HeadObject` — HTTP 400 |

**La causa no es de Lakekeeper ni nuestra: es de R2.** Su API de Temporary Credentials
**no soporta scoping por `actions`** — sólo lo admite mediante *firma local*, no en el
endpoint que Lakekeeper llama (`/accounts/{id}/r2/temp-access-credentials`). La credencial
temporal que R2 emite no concede multipart, y sin multipart no hay escritura de Parquet
de tamaño real. Seguimiento: `lakekeeper#1630`.

**Y un detalle que hace la trampa peor:** los overrides del cliente son **inertes** — manda
la configuración del catálogo. Así que no se puede parchear desde nuestro lado; hay que
cambiar de mecanismo.

> **Re-verificado el 2026-07-31**, tres semanas después: la documentación de Cloudflare
> sigue diciendo que *«scope by action is currently supported via local signing only»*.
> **Nada ha cambiado. El diagnóstico sigue vigente.**

### La ruta buena es REMOTE SIGNING, no vended-credentials

Son dos mecanismos distintos y conviene no confundirlos:

| | Vended credentials | Remote signing |
|---|---|---|
| Qué entrega el catálogo | una credencial temporal | **una firma por request** |
| Quién habla con R2 | el motor, con esa credencial | el motor, con la firma del catálogo |
| Depende de STS del storage | **sí** ← aquí muere en R2 | **no** |
| Soporte en R2 | ⛔ bloqueado | ✅ funciona: usa SigV4 estándar |

Lakekeeper implementa remote signing en `/<warehouse-id>/v1/aws/s3/sign`, y su
documentación lo declara compatible con *«almost all S3 solutions on the market»* porque
sólo exige SigV4 — que R2 sí soporta plenamente.

### El coste real de cambiar: el FileIO

Aquí está el trade-off que hay que decidir con datos, y por eso no lo cierro yo:

**En PyIceberg, remote signing sólo está implementado para `FsspecFileIO`.** Hoy usamos
`PyArrowFileIO` (`py-io-impl` en el config del writer). Cambiar de uno a otro **cambia el
motor de I/O de todo el lakehouse**, no sólo la autenticación.

- Con el layout actual —ficheros de 9 KB— el rendimiento de I/O es **irrelevante**: se
  pierde más en los round-trips que lo que cualquier FileIO pueda recuperar.
- Con tablas grandes, PyArrow suele rendir mejor sobre Parquet. Ahí sí importaría.

⇒ **La ventana para hacer este cambio es AHORA**, mientras las tablas son diminutas y el
coste de equivocarse es nulo. Es el mismo argumento que hizo barata la demolición: se
mueve un sustrato cuando no hay nada encima.

> **Nota de higiene:** hubo un bug de PyIceberg por el que, tras el refactor de
> `AuthManager`, el signer dejaba de recibir el token y remote signing daba **401** contra
> Lakekeeper. **Está corregido** (`iceberg-python#2846`), pero conviene fijar una versión
> que lo incluya antes de invertir en esta vía.

### Lo que hay que verificar antes de comprometerse

Ninguna de estas tres se puede responder desde el repo, y las tres cambian el plan:

1. **¿El warehouse de Lakekeeper tiene configurado un credential de tipo R2?** Sin él no
   hay ni vending ni signing que valgan. Se ve en la Management API.
2. **¿Qué versión de Lakekeeper corre?** Determina si `/v1/aws/s3/sign` está disponible y
   con qué contrato.
3. **¿Rinde `FsspecFileIO` aceptablemente sobre R2 para nuestro caso?** Es una medición,
   no una opinión — y con el warehouse actual se puede medir en minutos.

---

## Lo que hace falta para cerrar esto

Las credenciales del catálogo y de R2 **no están en el entorno local** (son
`<PLACEHOLDER>`; viven en Railway), así que hoy no se puede interrogar la Management API
de Lakekeeper ni tocar R2 directamente. Ver [§ variables](#variables-que-faltan) más abajo.

### Variables que faltan

| Variable | Para qué | Formato |
|---|---|---|
| `LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI` | Obtener el token OIDC con el que hablar con Lakekeeper | URL del token endpoint de Keycloak |
| `LAKEHOUSE_CATALOG_CREDENTIAL` | La credencial de cliente para ese token | `client_id:client_secret` |
| `LAKEHOUSE_S3_ACCESS_KEY_ID` | Leer R2 directo: verificar el layout real de los ficheros y medir round-trips | access key de R2 |
| `LAKEHOUSE_S3_SECRET_ACCESS_KEY` | ídem | secret key de R2 |

`LAKEHOUSE_CATALOG_SCOPE` (`openid`), `LAKEHOUSE_REST_URI`, `LAKEHOUSE_REST_WAREHOUSE`
(`lakehouse`) y `LAKEHOUSE_S3_ENDPOINT` **ya están** en `.env.local`.

Con ellas se puede: interrogar la Management API (versión, storage profile del warehouse,
si hay credential R2 configurado, si el signing endpoint responde), medir el coste real de
los round-trips de metadata, y probar `FsspecFileIO` + remote signing contra el warehouse
real sin tocar nada.

---
*Cruza con: [warehouse-as-narrow-waist.md](warehouse-as-narrow-waist.md) (la tesis) · [warehouse-open-catalog.md](warehouse-open-catalog.md) (la cara abierta, donde se decidió Lakekeeper) · [legacy-plane-removal.md](legacy-plane-removal.md) (el terreno que se despejó) · [junction.md](junction.md) (la puerta por la que entrarán los motores) · [INFRA.md](../INFRA.md).*
