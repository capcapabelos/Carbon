# Punto 2 — El catálogo como contrato abierto (Iceberg REST + credential vending)

> ⚠️ **PARCIALMENTE OBSOLETO (predata 2026-07-09).** Estado real y vigente: [`docs/INFRA.md`](../INFRA.md). Correcciones respecto a este doc: **catálogo activo = Lakekeeper (`type=rest`); SqlCatalog RETIRADO** como modo de runtime (P2.5); el vending **`vended` está ROTO sobre R2 → la ruta SOTA es remote-signing** (no vended-credentials; lakekeeper#1630); el hop `/lakehouse/plan-files` fue **suprimido**. Queda como registro de diseño.

> **Entregable del Punto 2** de [`warehouse-unification-program.md`](warehouse-unification-program.md).
> Convierte la puerta de la unidad compacta (Punto 1) en una **interfaz estándar**: la
> **Iceberg REST Catalog spec** + **credential vending**. Cualquier motor (incl. Karma)
> resuelve tablas y obtiene credenciales R2 scoped **por la spec**, no por una API interna.
> Defiende la **SPEC, no un binario**. Es donde la unidad compacta empieza a **servir**, y la
> semilla de **"Doberman = el Unity Catalog de Carbon"**.
>
> **Marco:** [`warehouse-as-narrow-waist.md`](warehouse-as-narrow-waist.md) · **modelo:**
> [`warehouse-object-model.md`](warehouse-object-model.md).

---

## 0 · Por qué (de puerta interna a contrato abierto)

El Punto 1 dio la unidad compacta + **la puerta** (`loadItemForConsumption`) — pero es una
API TypeScript, **interna**. Para ser la cintura estrecha (como Unity Catalog), la resolución
de la puerta debe ser un **estándar abierto** (Iceberg REST), o el lock-in se traslada del
motor a un catálogo propietario. Hoy (cotejado):
- Catálogo = **PyIceberg `SqlCatalog` sobre Postgres** (default `'sql'`, `writer.py:643-665`);
  `RestCatalog`/Lakekeeper existe como slot **gated** (`type='rest'`).
- Lecturas **proxeadas por el ml-runner** (`/lakehouse/read`); **ningún motor lee R2 directo**.
- Credenciales `{ kind: 'proxied' }` (`item-consumption.ts:515`, "vending real = último paso").

---

## 1 · La arquitectura de dos capas (la forma de Unity Catalog)

El estado del arte separa **gobernanza** (propietaria, el valor) de **catálogo técnico**
(abierto, commodity). Esa es la forma de UC, y la que hace de Doberman un producto:

```
   ┌───────────────────────────────────────────────────────────────┐
   │  GOBERNANZA / SEMÁNTICA  — Carbon (propietario = "Doberman")   │
   │  catalogs·schemas·datasets·volumes + la puerta                 │
   │  loadItemForConsumption · tenancy · tier · lineage · ACL       │
   │  AUTORIZA (quién ve qué) y DELEGA la resolución física ↓       │
   └───────────────────────────┬───────────────────────────────────┘
                               │ Iceberg REST (la SPEC = la cintura, abierta, swappable)
                               ▼
   ┌───────────────────────────────────────────────────────────────┐
   │  CATÁLOGO TÉCNICO Iceberg REST — Lakekeeper (open, commodity)  │
   │  namespaces·tables·snapshots + CAS commit + credential vending │
   └───────────────────────────┬───────────────────────────────────┘
                               │ credenciales R2 scoped + vended
                               ▼
   ┌───────────────────────────────────────────────────────────────┐
   │  STORAGE — R2 (Parquet + metadata.json)                        │
   └───────────────────────────────────────────────────────────────┘

   El motor (Karma, y otros) habla Iceberg REST con el catálogo técnico y lee R2
   directo con la credencial vendida. Carbon gobierna por encima. = la forma UC.
```

**El valor propietario (Doberman) es la capa de gobernanza**; el catálogo técnico + vending
es la commodity abierta debajo. Mantener la SPEC como cintura (no el binario Lakekeeper) es lo
que evita re-introducir lock-in.

---

## 1.5 · La relación con los módulos: una singularidad, dos caras

La pregunta "¿cómo se relaciona la singularidad con los módulos?" tiene una respuesta
elegante: **la singularidad no se conecta a los módulos — expone UN contrato con dos caras,
y todos son clientes.**

- **Cara interna — la puerta** (`loadItemForConsumption` v1.1): los módulos de Carbon
  (SQL Editor, Dashboards, Pipeline, SDK, Graph, ML) la consumen como clientes.
- **Cara abierta — Iceberg REST + vending** (Lakekeeper): cualquier motor (Karma, Trino,
  DuckDB, Spark, …) la consume por el estándar.
- **Unificación:** la puerta **delega** la resolución física + el vending de credenciales a
  la cara REST → el *mismo* contrato sirve a módulos internos y a motores externos. **Un
  contrato, dos audiencias, una gobernanza** = la forma Unity Catalog, la semilla de Doberman.

### Estado del seam en código (flip-ready, cotejado)
- **El flip a REST ya existe:** `services/ml-runner/app/lakehouse/writer.py` `build_catalog`
  tiene la rama `type='rest'` → `RestCatalog(Lakekeeper)`; `catalog_config_from_env` lee
  `LAKEHOUSE_CATALOG_TYPE=rest` + `LAKEHOUSE_REST_URI` (+ `_WAREHOUSE`/`_TOKEN`/`_CREDENTIAL`).
- **Vending desbloqueado por R2:** el bloqueo "access-delegation" era de la era **Supabase**
  (sin STS). En **R2**, Lakekeeper `cloudflare-r2` vende creds scoped → gateado por
  `LAKEHOUSE_REST_VENDING=1` (default off = metadata-only; on = la cara abierta *real*).
- **Karma listo:** `crates/karma-parquet/src/rest.rs` `RestResolver` (feature `rest-catalog`)
  consume Lakekeeper vía iceberg-rust (`connect`→`load_table`→`plan_files`→paths), sin
  reimplementar Iceberg. Su swap en `karma-server` (MlRunnerResolver→RestResolver) es Punto 4.

## 2 · El catálogo técnico: **Lakekeeper** (recomendado)

**Recomendación: adoptar Lakekeeper** como catálogo técnico Iceberg REST. La razón decisiva
es el **vending sobre R2**:

- Lakekeeper tiene el tipo de credencial **`cloudflare-r2` de primera clase** (`account-id`,
  keys, un `token` Admin-API, `endpoint`; internamente `flavor=s3-compat`, `sts-enabled=true`).
  **Traduce el vending a la API de temp-credentials de R2** en vez del `AssumeRole` de AWS.[^lakekeeper]
- Esto **desbloquea R2** donde Supabase estaba bloqueado: R2 **sí** tiene credenciales
  temporales scoped (bucket + `prefixes`, `sessionToken` SigV4, TTL default 900s / máx 7d),
  solo que por API propietaria, no AWS STS — y Lakekeeper habla esa API.[^r2creds]

**Coste:** Lakekeeper tiene su **propio metastore Postgres** — **no envuelve** el SqlCatalog
actual. La migración es **re-registrar las 82 tablas** vía el **register API** (apuntar a los
`metadata.json` actuales en R2; **datos y metadata Iceberg se quedan en su sitio**; el
SqlCatalog viejo se mantiene read-only durante la transición). Es re-catalogar punteros, no
re-escribir datos.[^lakekeeper-migrate]

**Alternativa considerada y descartada:** un **REST server sobre JDBC**
(`databricks/iceberg-rest-image`) apuntando al **mismo Postgres** del SqlCatalog (PyIceberg
`SqlCatalog` y el `JdbcCatalog` de Java comparten el layout `iceberg_tables`) — **reusa el
catálogo sin re-registrar**, pero **no trae vending R2** (habría que añadir remote-signing o
proxy).[^restimage] Se descarta porque el vending es capacidad núcleo de la visión UC/Doberman;
Lakekeeper lo da llave-en-mano y es justo el catálogo que Karma ya targetea (`RestResolver`).

---

## 3 · Credential vending sobre R2

**El estándar** (Iceberg REST): el motor manda el header
**`X-Iceberg-Access-Delegation: vended-credentials`**; `loadTable` devuelve `config` /
`storage-credentials` con **`s3.access-key-id` / `secret-access-key` / `session-token`**
scoped al **prefijo de la TABLA**, TTL ~15–60 min. **Gotcha crítico:** el scope debe cubrir
`…/data/` **y** `…/metadata/`, no solo metadata (bug real reportado) — Lakekeeper scopea a la
tabla.[^vending][^scopegotcha]

**Sobre R2 vía Lakekeeper:** credenciales temporales nativas (bucket + `prefixes`,
`sts-token-validity-seconds` default 3600). **Fallback universal (STS-independiente):**
**remote-signing** — el catálogo firma cada request S3 del motor (no entrega credenciales);
funciona con cualquier storage SigV4, pero pone al catálogo en el **hot path de firma** y no
todos los motores lo soportan.[^remotesign] Default: **vended**; remote-signing = plan B
documentado.

**En Carbon:** el slot `CredentialSlot { kind: 'proxied' → 'vended' }`
(`consumption-contract.ts` / `item-consumption.ts:515`) pasa a llevar la credencial vendida.
**La gobernanza autoriza ANTES de vender** (tenancy por workspace, `tier`, ACLs) — server-side,
engine-agnostic (el motor recibe acceso *just-in-time y scoped*, nunca la llave maestra).

---

## 4 · Mapeo al código de Carbon

| Pieza | Hoy | Con el Punto 2 |
|---|---|---|
| Namespace físico | `datasets.iceberg_namespace` (NULL=legacy `'datasets'`) | `{catalog.slug}.{schema.slug}` (**D3**) = el namespace Lakekeeper |
| Tabla | `datasets.ds_<uuid>` en SqlCatalog | misma tabla registrada en Lakekeeper (register API) |
| Resolución (lectura) | proxy ml-runner `/lakehouse/read` | motor resuelve por Iceberg REST + lee R2 directo (vended) |
| Motor | — (Karma sin acoplar) | Karma `RestResolver` (`crates/karma-parquet/src/rest.rs`, feature `rest-catalog`) consume Lakekeeper — sin hop |
| Escritura (commit) | `writer.py` SqlCatalog CAS | `writer.py` `type='rest'` → commit CAS en Lakekeeper (el seam ya existe) |
| Credencial | `{ kind: 'proxied' }` | `{ kind: 'vended', token, expiresAt, scopePath }` |
| Gobernanza | facade (tenancy/tier/freshness) | igual — autoriza antes de vender |

---

## 5 · Rollout (fases)

| # | Fase | Entrega | Dependencia |
|---|---|---|---|
| **P2.0** | **D3 — namespace físico** | `{catalog.slug}.{schema.slug}` en las 82 tablas (para catalogar el namespace canónico) | **es el "then D3"** |
| **P2.1** | **Stand up Lakekeeper** | su Postgres + `serve` contra R2; credencial `cloudflare-r2` | P2.0 |
| **P2.2** | **Registrar las 82 tablas** | register API (SqlCatalog read-only en transición) | P2.1 |
| **P2.3** | **Read-path abierto** | motores resuelven por Iceberg REST + vended creds (leen R2 directo); cablear Karma `RestResolver`; `CredentialSlot` `proxied→vended` | P2.2 |
| **P2.4** | **Write-path por REST** | commits CAS vía Lakekeeper (`writer.py type='rest'`) | P2.3 |
| **P2.5** | **Retirar SqlCatalog + proxy de lectura** | una vez REST sirve todo | P2.4 |

---

## 6 · No-goals y decisiones abiertas

**No-goals:** implementar Karma como motor (Punto 4 / `compute-integration.md`); D6b/D4-b;
productizar la capa de gobernanza como Doberman (viene después de la unidad compacta).

**Decisiones abiertas:**
- **Vended vs remote-signing por defecto** — recomendado vended nativo (Lakekeeper `cloudflare-r2`);
  remote-signing como fallback si un motor no soporta vended o el scoping de prefijo falla.
- **Metastore de Lakekeeper** — su Postgres propio (acepta el re-registro), vs. insistir en un
  REST-over-JDBC sobre el PG actual (reusa, pero sin vending R2). Recomendado: **Lakekeeper**.
- **Multi-tenancy en Lakekeeper** — un warehouse por tenant vs. compartido con scoping por
  prefijo/credencial. (La gobernanza fina sigue en Carbon.)
- **Corte de escritura** — ¿P2.4 mueve el commit a REST ya, o el ml-runner sigue commiteando
  hasta estabilizar la lectura? Recomendado: lectura primero, escritura después.

---

[^lakekeeper]: Lakekeeper — storage `cloudflare-r2` (flavor s3-compat, sts-enabled, traduce a
    temp-creds R2). https://docs.lakekeeper.io/docs/latest/storage/ · https://github.com/lakekeeper/lakekeeper
[^r2creds]: Cloudflare R2 — Temporary credentials (bucket + `prefixes`/`objects`, `sessionToken`
    SigV4, `ttlSeconds` default 900 / máx 604800); NO es AWS STS.
    https://developers.cloudflare.com/r2/api/s3/temporary-credentials/ ·
    https://developers.cloudflare.com/api/resources/r2/subresources/temporary_credentials/methods/create/
[^lakekeeper-migrate]: Lakekeeper — Postgres propio; migración por **register API** (re-registra
    punteros `metadata.json`, no re-escribe datos). https://docs.lakekeeper.io/getting-started/
[^restimage]: `databricks/iceberg-rest-image` — REST server sobre backend JDBC (reusa el layout
    `iceberg_tables` del SqlCatalog); sin vending R2 de fábrica.
    https://github.com/databricks/iceberg-rest-image · https://py.iceberg.apache.org/reference/pyiceberg/catalog/sql/
[^vending]: Iceberg REST — vended credentials en `loadTable` (`storage-credentials`,
    `s3.access-key-id/secret/session-token`). https://github.com/apache/iceberg/issues/11118 ·
    https://www.dremio.com/blog/apache-iceberg-rest-catalog-what-it-is-and-how-to-use-it/
[^scopegotcha]: El scope debe cubrir el prefijo de la tabla (data + metadata), no solo metadata.
    https://github.com/duckdb/duckdb-iceberg/issues/792
[^remotesign]: Remote-signing como alternativa STS-independiente (el catálogo firma cada request).
    https://github.com/duckdb/duckdb-iceberg/issues/670
