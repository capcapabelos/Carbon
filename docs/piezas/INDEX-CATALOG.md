# 📇 PIEZA · INDEX-CATALOG — el plano de control

| | |
|---|---|
| **Versión** | **v1.0** — primera imagen completa, trazada en código |
| **Estado** | ⚠️ **Cinco pilares construidos · dos de ellos APAGADOS · uno vacío** |
| **Última medición** | **2026-08-12** |

---

## Qué es

> **El tercer vértice del tridente.** Los otros dos son de otros: **R2** tiene los
> bytes y **Lakekeeper** tiene los punteros. **Index tiene todo lo demás** — y «todo
> lo demás» es lo que convierte un lago de ficheros en un catálogo gobernado.

```
R2            los bytes Parquet          ← no sabe de nadie
Lakekeeper    los punteros Iceberg       ← el CAS del commit
⭐ INDEX      quién existe · quién puede · qué se escribió · quién tocó · bajo qué regla
```

### El invariante que lo define

> **Index guarda lo que el catálogo NO PUEDE saber.**

Un catálogo Iceberg sabe *qué tablas hay y dónde están sus ficheros*. **No sabe** de
inquilinos, ni de roles, ni de por qué se escribió algo, ni de quién lo leyó, ni de
qué regla de retención rige. Eso es Index.

### Qué NO es

- ⛔ **No es la base de datos que lo aloja.** Index Catalog son **15 tablas y 6,5 MB
  — el 1,21 %** del Postgres donde vive. `brain_embeddings`, `chat_sessions` y los
  27.042 `objects` del plano ontológico **no son Index**.
- **No es el catálogo de registro.** El commit lo serializa Lakekeeper; Index **nunca
  serializa escrituras** (invariante nº4).
- **No es un servicio.** Es un esquema + **4.668 líneas** en `lib/governance/` que
  consultan la puerta, la cara y el escritor.
- **No aplica por sí mismo.** Es la **fuente**; quien impide son [la cara](ICEBERG-FACE.md)
  y [Junction](JUNCTION.md).

---

## Los cinco pilares, y su estado real

| | Pilar | Qué gobierna | Estado |
|---|---|---|---|
| **C1** | **POLICY** — política tipada, adjuntable y **heredable** | La regla que rige un securable | ⚠️ **construido y VACÍO**: 0 políticas, 0 adjuntos |
| **C2** | **ACCESS EVENTS** — los hechos de uso | Quién tocó qué, y si se le negó | ✅ **4.558 eventos** · `ENABLE_ACCESS_EVENTS` puesto |
| **C3** | **PRIVILEGE** — vocabulario y cadena de roles | Quién puede qué | 🏁 **380 grants · aplicando** ([GRANTS](GRANTS.md)) |
| **C4** | **MANAGEMENT API** — el plano de control | Administrar todo lo anterior por API | ⛔ **APAGADO**: `/api/management/v1/*` → **404** |
| **C5** | **LA CARA** — cómo Index habla con Lakekeeper | El punto de aplicación | ✅ viva, **1 de 4 carriles** ([ICEBERG-FACE](ICEBERG-FACE.md)) |

### ⭐⭐ Y el patrón que comparten todos: **puro + I/O, separados**

```
policy.ts       (PURO: resolvedor de herencia)   ·  policy-queries.ts     (Postgres)
privilege.ts    (PURO: vocabulario + decisión)   ·  privilege-queries.ts  (Postgres)
membership-grants.ts (PURO: la proyección)       ·  …-queries.ts          (Postgres)
```

*«No toca la base de datos, no importa el cliente, no hace I/O. El resolvedor es una
función de (cadena de securables, adjuntos) → políticas efectivas, y por eso **se
puede probar exhaustivamente sin infraestructura**.»*

⇒ **La decisión de gobernanza es código puro y probado; la persistencia es un
detalle.** Es la propiedad más fuerte de la pieza — y lo que haría barato mudar el
almacén.

---

## C1 · La política — construida, heredable, y sin una sola fila

**Lo que colapsó, y por qué importa.** Antes de C1 la «política» estaba esparcida en
**cinco superficies que no compartían forma, no se heredaban y no aplicaban nada**:

```
retention_policies (0) · egress_policies (0) · credential_egress_policies (0)
file_access_grants (2, «y su propia cabecera dice que no aplica»)
tier-policy.ts (una constante en un fichero que sólo lee un componente de UI)
```

⇒ **La forma de Apache Polaris las colapsa en UNA primitiva:** política **tipada** +
**adjunta** a un securable + **resolución que hereda** por la cadena
`workspace › catalog › schema › dataset`.

### ⛔ Pero los siete tipos que existen NO son de acceso

```ts
export type PolicyType =
  | 'retention' | 'snapshot_expiry' | 'compaction' | 'orphan_cleanup'
  | 'egress'    | 'tier_expectation' | 'custom'
```

**Todos son de mantenimiento y ciclo de vida.** ⛔ **No hay `row_filter` ni
`column_mask`.** La primitiva de política existe, hereda y está probada —
**y la política de datos no está entre sus tipos**.

⭐ Y la semántica de combinación ya está resuelta (`override` — gana el más
específico — *«no existen dos ventanas de retención vigentes a la vez»*), que es
justo la decisión que una política de celda tendría que tomar al revés: **las de
celda se ACUMULAN, no se sobreescriben**.

---

## C4 · El plano de control existe entero — y devuelve 404

`management-api.ts` calca la Management API del estándar y declara **ocho recursos**:

```
principal-roles · principal-role-members · catalog-roles · catalog-role-bindings
grants · policies · policy-attachments · usage
```

```bash
curl https://app.paladio.io/api/management/v1/grants     # → 404
curl https://app.paladio.io/api/management/v1/policies   # → 404
```

**Porque `ENABLE_INDEX_MANAGEMENT_API` no está puesto**: la ruta contesta
*«plano de control no habilitado»*.

⇒ ⛔ **Hoy la única forma de administrar Index es SQL directo o un script.** Y eso es
exactamente lo que bloquea *«que el cliente defina sus roles»* — la superficie del
cliente no es un desarrollo pendiente: **es un interruptor apagado sobre una API que
ya está escrita**.

---

## ⭐⭐⭐ De qué DEPENDE Index para existir

Y aquí está el punto de inflexión de esta pieza:

```
                    ┌──────────────────────────────────────┐
   INDEX CATALOG ──▶│ el CATÁLOGO DE REGISTRO (hoy Lakekeeper) │
   (la autoridad)   │  · el nombre → puntero de metadata     │
                    │  · el CAS del commit  ← la ATOMICIDAD  │
                    └──────────────────────────────────────┘
```

**Index no puede existir solo.** Sabe *quién puede* y *bajo qué regla*, pero **no sabe
dónde están los ficheros ni puede serializar un commit**. Esa mitad la pone el
catálogo de registro — y por eso la conversación de Lakekeeper ↔ Gravitino **es una
conversación sobre Index**, no sobre una pieza de infraestructura ajena.

⚠️ **Y las dos mitades viven separadas por un océano:** Index en `us-east-1`
(Supabase), el catálogo en Railway, el cómputo en `europe-west1`
([mapa §8·quater·bis](../architecture/index-gobernanza-mapa.md)).

---

## Frente a Unity Catalog / Snowflake Horizon — qué tenemos y qué falta

| Concepto | UC / Horizon | Index hoy |
|---|---|---|
| Securables con jerarquía | ✅ | ✅ `workspace › catalog › schema › dataset` |
| Privilegios con herencia e implicaciones | ✅ | ✅ 40 privilegios · cadena de roles · **aplicando** |
| Propiedad de primera clase | ✅ | ⛔ `created_by` es *«quién lo tecleó»* |
| Política como objeto **versionado con dueño** | ✅ | ⚠️ objeto sí, **0 filas**, y **sin tipos de acceso** |
| **Etiquetas / ABAC** | ✅ (GA 2026) | ⛔ **no existe** — y el hueco ya está reservado en el contrato de la puerta |
| Filtro de fila · máscara de columna | ✅ | ⛔ |
| Linaje | ✅ | 🟡 parcial (`sourceDatasetIds` en la procedencia) |
| Auditoría de acceso | ✅ | ✅ **C2, con 4.558 eventos** |
| **API de administración** | ✅ | ⚠️ **escrita y apagada** |
| Contrato / calidad del activo | 🟡 | ⛔ |

> ⭐ **La distancia con Unity no es de arquitectura: el eje de securables, la
> herencia, las implicaciones y la auditoría ya están, y son los correctos.** La
> distancia son **tres piezas concretas** —etiquetas, política de celda, contrato— y
> **un interruptor**.

---

## Lo que falta — con su gate

| | Qué | Gate |
|---|---|---|
| ⛔ | **Encender C4** (`ENABLE_INDEX_MANAGEMENT_API`) | `/api/management/v1/grants` deja de dar 404 · y un cliente concede un rol sin que intervenga nadie |
| ⛔ | **Tipos de política de ACCESO** (`row_filter`, `column_mask`, `projection`) | C1 admite un tipo cuya combinación **acumula** en vez de sobreescribir |
| ⛔ | **Etiquetas** | El sustantivo sobre el que se escribe la política. Sin ellas, cada política es por objeto |
| 🟡 | **La propiedad como eje** | Una columna que signifique *dueño*, y que sea de un **rol** |
| ⚠️ | **La locación**: Index y el catálogo de registro, juntos y cerca del cómputo | Cierra §4·4 del plano de escritura — commit y asiento en **una** transacción |

---

## Historial

| Versión | Fecha | |
|---|---|---|
| **v1.0** | 2026-08-12 | Primera imagen completa. **Cinco pilares: uno aplicando, uno con datos, uno vacío, uno apagado, uno parcial.** Y la constatación de que **Index depende del catálogo de registro para existir** — por eso Lakekeeper↔Gravitino es una decisión sobre Index |
