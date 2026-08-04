# El perímetro del storage — fijar el paradigma de acceso

> **Qué fija este doc.** Quién puede tocar los bytes del warehouse, con qué credencial, y
> qué lo mantiene cierto con el tiempo.
>
> **De dónde sale.** De mirar cómo lo resuelven Databricks y Snowflake
> ([warehouse-infrastructure-priorities.md §P1](warehouse-infrastructure-priorities.md)):
> **ninguno de los dos delega al cliente — tienen el cómputo del lado del servicio y el
> storage se toca con las credenciales del servicio.** Ese es el paradigma que adoptamos, y
> resulta que ya estamos casi en él por accidente. Este doc lo convierte en decisión.
>
> Medido el 2026-07-31.

---

## 0 · La regla, en una línea

> **El storage tiene un PERÍMETRO: sólo el cómputo entra.**
> Todo lo demás —Next, la UI, la SDK, los workers de negocio— pide por la puerta.
> Nadie fuera del perímetro tiene credenciales de R2, ni las necesita.

Es la misma forma que la cintura estrecha, un nivel más abajo: la cintura dice *«un solo
catálogo, motores plurales»*; el perímetro dice *«un solo sitio con llaves, consumidores
plurales»*.

---

## 1 · Dónde estamos, medido

**Lo bueno, y no es poco:** la superficie ya es pequeña y tiene la forma correcta.

**Estado ✅ tras el cutover del 2026-07-31:**

| Componente | Credencial R2 | |
|---|---|---|
| **`warehouse-writer`** | **read-write** | el único escritor · acotada al bucket |
| **`duck-server`** | **read-only** | motor de consulta · acotada al bucket |
| **Lakekeeper** | read-write *(propia)* | ⚠️ el 4º sitio — ver B1 |
| **`ml-runner`** | **ninguna** ✅ | `SERVICE_PROFILE=compute`; `/lakehouse/*` → **404** |
| **Next / Node** · `kuzu-service` · `jupyterhub` | ninguna | ✅ piden por la puerta |
| `edc-service` | ⚠️ sí | `diag-r2.sh` · `run-cycle-r2.sh` — la grieta, ver abajo |
| scripts | 2 | `edc-full-e2e.ts` · `f0_smoke.py` |

**Verificado en vivo:** `ml-runner` devuelve **404** en los cuatro endpoints del lakehouse
mientras su compute sigue en 422/405; `warehouse-writer` escribe (200); `facade-smoke`
verde de punta a punta; `duck-server` lee tablas Iceberg reales.

Esa forma *es* el paradigma Snowflake — **el proceso que commitea no es el que corre código
de usuario** — con dos cosas que ellos no tienen: **cómputo plural** (Snowflake tiene uno) y
**catálogo abierto** (Iceberg REST estándar).

> ### ⚠️ El perímetro ya tiene una grieta, y está justo donde este doc predecía
>
> `services/edc-service/run-cycle-r2.sh` construye el payload de un transfer EDC
> (`AmazonS3-PUSH`) y mete dentro **la credencial plena de R2**:
>
> ```json
> "dataDestination": {
>   "type": "AmazonS3", "bucketName": "$BUCKET",
>   "accessKeyId": "$R2_KEY", "secretAccessKey": "$R2_SECRET"
> }
> ```
>
> Es decir: para que una contraparte del data space empuje datos a nuestro warehouse, se le
> entregan **nuestras llaves completas** — las mismas que escriben todo lo demás.
>
> **Matiz que evita la alarma equivocada:** es un ciclo E2E **local** (`provider:19194`,
> `consumer`, docker-compose), no un camino de producción. El perímetro no está roto hoy.
> **Lo que está roto es el patrón que se está ensayando** — y §4 daba el caso Gaia-X/EDC
> como el que rompería el perímetro «en el futuro». No es futuro: ya se está diseñando, y
> se está diseñando mal.
>
> Corregirlo mientras es un script de prueba cuesta una tarde. Después, no.
>
> ### 🐛 Y una lección sobre la medición
>
> La primera pasada de este censo **no vio esto**: filtré por `--include=*.ts --include=*.py`
> y los `.sh` quedaron fuera. Lo cazó un grep más ancho lanzado en paralelo.
>
> Las credenciales no viven sólo en el código de aplicación: viven en scripts, en YAML de
> despliegue, en payloads JSON. **Un trinquete que mire sólo `.ts`/`.py` tendría exactamente
> mi mismo punto ciego** — de ahí la lista de extensiones del paso C.

### Las cinco brechas frente a Databricks / Snowflake

**B1 · La credencial está en CUATRO sitios — y el cuarto es el que se olvida.**
`warehouse-writer`, `duck-server`, *(ya no `ml-runner`)* … **y el propio Lakekeeper**.

> #### 🐞 El cuarto sitio nos costó una tarde (2026-07-31)
>
> Al rotar el token de R2, los tres servicios recibieron el nuevo y **el catálogo se quedó
> con el viejo**. Como Lakekeeper **valida y opera sobre el storage con SU credencial** al
> crear o commitear una tabla, **toda escritura fallaba** aunque los servicios tuvieran
> llaves correctas.
>
> **El síntoma es engañoso** y merece recordarse: `LIST tables` respondía **200** —sólo
> toca el catálogo— mientras cualquier commit daba `S3 list failed: Unauthorized`. Parecía
> un problema de los servicios y no lo era. Lo aisló pedir al catálogo una operación que
> SÍ toca R2: `POST …/storage-credential` devolvía **400 · `S3 write failed: Authorization`**.
>
> Se actualiza con `POST /management/v1/warehouse/{id}/storage-credential`, y el propio
> Lakekeeper **la valida contra R2 antes de aceptarla** — por eso el 400 era informativo.
>
> ⇒ **Cualquier rotación (D) debe cubrir los cuatro.** Tres de cuatro deja el warehouse
> en modo sólo-lectura sin que ningún health-check lo diga.

En Unity Catalog el *storage credential* es **un objeto del catálogo** — existe una vez y
se gobierna. Aquí existe cuatro veces y se gobierna cero.

**B2 · ✅ RESUELTA (2026-07-31).** Había una sola credencial con permisos plenos para
todos. Hoy `warehouse-writer` lleva **read-write** y `duck-server` **read-only**, las dos
acotadas al bucket `lakehouse` — antes el token alcanzaba *todos* los buckets de la cuenta.
Es el consejo literal de Databricks para R2, y convierte «un motor comprometido» de
catástrofe en incidente. Verificado en vivo: la llave de duck **no puede escribir** (403) y
**no alcanza otros buckets** (403).

**B3 · El catálogo no autoriza** (`authz-backend: allow-all`) — 🟡 **matizado el 2026-08-04.**
Sigue sin haber autorización *por acción* en el catálogo, y **no la va a haber pronto**:
Cedar no está en el build OSS de Lakekeeper (medido; con `AUTHZ_BACKEND=cedar` arranca en
`AllowAll` sin quejarse). Lo que sí se cerró es **quién puede hablarle**: sólo las
identidades cuyo token lleva la audiencia `lakekeeper`, que son las cinco internas —
`LAKEKEEPER__OPENID_AUDIENCE`. Un motor externo ya no llega (Trino: `401`).

⇒ La contención dejó de ser sólo geográfica: hay una puerta, y es la cara REST de Index
Catalog, que **sí** decide por acción y por objeto. Lo que el catálogo no puede hacer es
negarle el commit a `duck-server` — esa regla vive únicamente en Index (C3).

**B4 · Nada impide que el perímetro crezca.** Ningún trinquete vigila que mañana un tercer
servicio lea `LAKEHOUSE_S3_*`, o que Next empiece a hablar con R2 «sólo para esto». Es
exactamente el modo en que se creó el plano de datos de Postgres: nadie decidió que
creciera.

**B5 · ⬅ PENDIENTE.** Rotar es una operación coordinada **a cuatro bandas** —los tres
servicios **y el catálogo** (B1)— y sigue sin estar escrita. Con las llaves de la sesión del
2026-07-31 en el historial de una conversación, esto no es teórico: es el trabajo D.

**B6 · ✅ RESUELTA (2026-07-31).** La llave que escribe el warehouse vivía en el proceso que ejecuta de todo.
`ml-runner` no es «el servicio del lakehouse»: son **100 módulos y 10 routers** —`train`,
`train_v2`, `predict`, `llm`, `jobs`, `deploy`, `materialize`, `import_headless`— y
`lakehouse` es **uno** de ellos. Sus variables lo confirman: `ANTHROPIC_API_KEY`,
`GEMINI_API_KEY`, `JUPYTERHUB_PLATFORM_TOKEN`, `DATABASE_URL_READER`.

Es decir: la credencial capaz de reescribir el warehouse entero comparte proceso con el
código que entrena modelos, habla con LLMs externos e importa datos de terceros. La
superficie de exposición no es «el writer»: es **toda la plataforma Python**.

Y es exactamente lo que Databricks y Snowflake no hacen — **el proceso que commitea no es
el que corre código de usuario**. Era la más grave de las seis —las otras cinco acotan *quién tiene* la llave; ésta acotaba
*qué puede pasarle a la llave que ya tenemos*—. **Cerrada con la Fase 1**: `warehouse-writer`
es un servicio aparte y `ml-runner` se quedó sin credenciales de storage. Censo y plan:
[warehouse-writer-extraction.md](warehouse-writer-extraction.md).

---

## 2 · El approach — cuatro pasos, de menor a mayor coste

### A · ✅ Una sola FUENTE de la credencial — **HECHO**

Cada servicio es hoy dueño de la credencial que le corresponde, en literal: el writer la
suya read-write, duck la suya read-only. **Nadie referencia a nadie para el storage** — que
resultó ser lo correcto: mientras el writer referenciaba a `ml-runner`, heredó una llave
vieja al desplegarse antes de que el otro la actualizara.

<details><summary>El diseño original</summary>

El `README` de `duck-server` ya apunta la solución y no se aplicó: **reference vars** de
Railway (`${{ml-runner.LAKEHOUSE_S3_SECRET_ACCESS_KEY}}`). Una fuente, N consumidores.

No elimina que la credencial esté en dos procesos —eso sólo lo arregla el vending, que R2
bloquea— pero **elimina las copias divergentes**, que es de donde salen los incidentes de
rotación.

- [ ] `duck-server` toma sus `LAKEHOUSE_S3_*` por referencia, no por valor
- [ ] ningún `.env` de servicio contiene el secreto literal

</details>

### B · ✅ Separar READ de WRITE — **HECHO**

<details><summary>El plan</summary>

Crear en R2 un segundo token **read-only** y dárselo a quien sólo lee.

| Servicio | Token | Por qué |
|---|---|---|
| `ml-runner` | read-write | es quien escribe snapshots |
| `duck-server` | **read-only** | ejecuta consultas; su DML va por la puerta |
| scripts de censo/diagnóstico | **read-only** | sólo miran |

Es el consejo literal de Databricks para R2, y convierte «un motor comprometido» de
catástrofe en incidente.

</details>

### C · El trinquete del perímetro — ✅ **HECHO**

`npm run check:storage-perimeter`, quinto trinquete de la plataforma, en `ci.yml`.

**Marcador de salida:** 2.382 ficheros escaneados · **5 dentro del perímetro** ·
**6 catalogados fuera**, cada uno con su razón escrita.

Verificado con **tres casos de control plantados**, y los dos últimos son precisamente los
puntos ciegos que me mordieron al censar a mano:

| Control | Detectado |
|---|---|
| un `.ts` nuevo leyendo `LAKEHOUSE_S3_SECRET_ACCESS_KEY` | ✅ |
| un **`.sh`** exportando `AWS_SECRET_ACCESS_KEY` | ✅ ← el punto ciego de `edc-service` |
| un `.py` usando el campo **snake_case** de pydantic | ✅ ← el punto ciego de `duck-server` |

Ese tercero merece explicación: `duck-server` **no cita** `LAKEHOUSE_S3_ACCESS_KEY_ID` en
ninguna línea — usa pydantic-settings, que mapea la env var al campo
`lakehouse_s3_access_key_id`. Un trinquete que sólo mirase MAYÚSCULAS **no habría visto al
segundo servicio que toca R2**.

<details><summary>El diseño original (para contexto)</summary>

Lo que ha funcionado tres veces en esta plataforma: **una regla que se mide sola**.

`check:storage-perimeter` falla si un fichero fuera de la lista permitida
(`services/ml-runner/**`, `services/duck-server/**`) referencia `LAKEHOUSE_S3_ACCESS_KEY_ID`,
`LAKEHOUSE_S3_SECRET_ACCESS_KEY` o construye un cliente S3 apuntando a R2.

Igual que `check:dataset-rows-seam`, no impide crecer: **impide crecer sin decidirlo**.
Y como aquel, empieza con una allowlist de lo que ya hay —hoy: los dos scripts de
`edc-service`— y sólo baja.

⚠️ **Que escanee `.sh`, `.yml`, `.json` y `.env*`, no sólo `.ts`/`.py`.** El punto ciego
está documentado arriba: es justo el que me hizo dar por limpio a `edc-service`.

- [x] `scripts/check-storage-perimeter.ts` + entrada en `ci.yml`

</details>

### D · La rotación, escrita y probada *(coste: un runbook)*

- [ ] `docs/runbooks/rotate-storage-credentials.md`: orden exacto (Lakekeeper primero o
      último), cómo verificar cada salto, y qué se rompe si se hace al revés
- [ ] **Rotar las credenciales actuales** al cerrar este trabajo — están en el historial
      de una conversación

---

## 3 · Lo que este paradigma NOS PERMITE decir (y a quién)

Con el perímetro fijado, la posición frente a Databricks / Snowflake es **la misma
arquitectura, no una aproximación**:

- el cómputo vive del lado del servicio y es **plural** (`ml-runner` para Iceberg nativo,
  `duck-server` para SQL) — Snowflake tiene uno solo;
- el catálogo es **abierto** (Iceberg REST estándar), así que un motor externo puede
  entrar el día que se decida — Snowflake no lo permite;
- el storage es **egress-free**, que ninguno de los dos puede ofrecer.

Y lo que NO podemos decir todavía, por honestidad: **la autorización por acción no está en
el catálogo, y no va a estarlo** (B3) — vive en Index Catalog, en su cara Iceberg REST, que
es por donde ahora entran los motores externos porque el camino directo está cerrado. Es
una arquitectura defendible, pero hay que decirla como es: *un punto de aplicación arriba,
y abajo un catálogo que sólo distingue quién entra, no qué hace.*

Lo que sigue abierto es **el aislamiento entre organizaciones en el almacenamiento**: un
solo bucket para todas, y las llaves estáticas que quedan (`warehouse-writer`,
`duck-server`, Lakekeeper) lo abren entero. Ver
[storage-tenancy-approach.md](storage-tenancy-approach.md).

---

## 4 · Cuándo cambia esto

El perímetro es la respuesta correcta **mientras el cómputo sea nuestro**. Cambia con el
caso **Gaia-X / EDC**: una contraparte que escribe en —o lee de— nuestro warehouse sin
pasar por nuestra infraestructura.

**Y ese día ya empezó**: el ciclo E2E del EDC entrega hoy la credencial plena en el payload
del transfer (§1). Así que la delegación deja de ser «cuando llegue» y pasa a ser el
**primer requisito concreto** del connector. Las dos salidas, por orden de coste:

1. **Credencial dedicada y acotada por prefijo** — un token de R2 distinto, con permiso
   sólo sobre `dataspace-inbox/`. No es downscoping dinámico, pero acota el radio de daño
   a un prefijo y es lo que R2 permite hoy.
2. **Bucket aparte con STS completo** para lo que se comparte fuera, dejando R2 para todo
   lo demás (egress gratis). Es la salida híbrida, y sólo se justifica cuando haya
   contrapartes reales.

**Lo que NO hay que hacer es lo que hace hoy el script**: entregar la llave que escribe
todo el warehouse para que alguien deposite un fichero en una carpeta.

---
*Cruza con: [warehouse-infrastructure-priorities.md](warehouse-infrastructure-priorities.md) (de dónde sale) · [warehouse-as-narrow-waist.md](warehouse-as-narrow-waist.md) (la misma forma, un nivel arriba) · [dataspace-router.md](dataspace-router.md) (el connector EDC, que es quien ya está rompiendo el perímetro).*
