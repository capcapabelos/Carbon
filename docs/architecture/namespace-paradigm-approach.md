# El paradigma de nombres — approach de construcción

> **Fecha de la medición: 2026-08-11 (noche).** Nace de una pregunta del owner —*«¿por
> qué el paradigma de namespacing es difuso?»*— que resultó tener una respuesta
> estructural, no cosmética.
>
> **Manda [`sustrato-05.md`](sustrato-05.md) sobre los hechos.** Sucede a
> [`index-n0-n2-approach.md`](index-n0-n2-approach.md), que cerró N·0 y N·1 y **cuyo
> trabajo sigue APAGADO**; esto es lo que falta para que sirva.
>
> **Regla de la casa: cada hecho lleva el comando que lo demuestra.** Lo que no lo lleva
> va marcado como propuesta (§7) o decisión del owner (§6).

---

## 0 · El problema, en una frase

> **El namespace físico es una COPIA del nombre editable.** De ahí salen todos los
> síntomas: el nombre decide dónde viven los bytes, y el aislamiento real —el
> warehouse— es **invisible desde el nombre**.

Dos ejes que deberían ser independientes, hoy cruzados:

```
EJE A · CÓMO SE LLAMA      catalog . schema . table      ← editable por el usuario
EJE B · DÓNDE VIVEN BYTES  warehouse → key-prefix        ← inmutable, del inquilino

hoy:   namespace físico  =  {catalog.slug}.{schema.slug}   ⚠️ A metido dentro de B
```

---

## 1 · Lo medido el 2026-08-11 — con su comando

| | Hecho | Comando |
|---|---|---|
| ① | **`main.default` es un namespace Iceberg REAL con 99 tablas**; Index sólo estampa 84 | `npx tsx scripts/warehouse/ns-fisicos.ts` |
| ② | **`main.my_first_project` está estampado en Index y NO existe físicamente** — un fantasma vivo | ídem + `ns-censo.ts` |
| ③ | **25 tablas en namespaces que Index desconoce** (`datasets`, `bench`, `test.*`) | `ns-fisicos.ts` |
| ④ | 9 catálogos en Index, **8 llamados `main`** (uno por workspace) + `karma` vacío | `ns-censo.ts` |
| ⑤ | ⭐ **Crear catálogo y esquema es un `INSERT` en Postgres y NADA más** ⇒ `CREATE TABLE test.test1.x` → `NoSuchNamespaceException` | `npx tsx scripts/governance/n3-namespace-nuevo.ts` |
| ⑥ | ⭐ **La coordenada `catalog.schema` se TIRA**: `rewriteDottedFromRefs` colapsa `FROM a.b.c` → `FROM c` y se resuelve por nombre dentro del workspace | `npm run check:plan-diferencial` (§«los 4 empates que esconden una pérdida») |
| ⑦ | Los 8 warehouses por inquilino **existen y están `active`**, con fila en Index y `warehouse_id`… | `n2-que-es-w-uuid.ts` |
| ⑧ | ⛔ …**pero `dedicated_storage=false` y `jurisdiction=default` en los 8** ⇒ `isDedicated()` falso ⇒ **la cara sirve el compartido a todos** | ídem |
| ⑨ | `_ensure_namespace` del writer **crea el namespace y sus padres** (`create_namespace(parts[:i])`) | `services/ml-runner/app/lakehouse/writer.py:908-918` |
| ⑩ | `LAKEHOUSE_ENV` = **`prod` en Railway** (workers), **ausente en Vercel** | `railway variables --service "Carbon Jobs"` · `vercel env ls production` |
| ⑪ | ⚠️ **Divergencia de token**: el workspace activo está provisionado como `carbon-**test**-w-…` mientras los workers dicen `prod` | `n2-que-es-w-uuid.ts` |
| ⑫ | **N catálogos en una sesión cuestan ~1.062 ms cada uno, UNA vez**, perezoso, sin impuesto por query y sin degradar a los ya registrados | `npx tsx scripts/bridge/n1-coste-n-catalogos.ts` |

---

## 2 · Las tres cadenas que se confunden

`w_<uuid>` **no es un warehouse**. Son tres cosas, en tres espacios de direcciones:

| Cadena | Qué es | Quién la usa |
|---|---|---|
| `w_<hex>` | la dirección del **INQUILINO** en NUESTRO espacio | motor ↔ cara |
| `carbon-<env>-w-<hex>` | el warehouse **REAL** de Lakekeeper (`tenantWarehouseName`) | cara → Lakekeeper |
| `<env>/w_<hex>` | el **key-prefix** en R2 (`tenantKeyPrefix`) | Lakekeeper → R2 |

Y la cara **traduce**, sustituyendo el prefijo del motor por el del catálogo destino:

```ts
prefijoDestino = tenantUpstreamPrefix(workspaceId) ?? upstreamPrefix()   // hoy: siempre el 2º
```

---

## 3 · El norte: **nombre ≠ ubicación**, que es lo que hace la referencia

⭐ **Y no por la razón que parece.** Unity Catalog no mete `catalog.schema` en la ruta:
guarda las tablas gestionadas en `<managed-location>/tables/<table_id UUID>`, y los
motores **resuelven por nombre a través del catálogo**, nunca por ruta. **UC es limpio
porque SEPARÓ el nombre de la ubicación.** Nosotros somos los que los tenemos pegados.

| | El nombre | La ubicación física |
|---|---|---|
| **Unity Catalog** | `catalog.schema.table` (metastore) | `<managed-location>/tables/<uuid>` |
| **Carbon HOY** | `catalog.schema.table` (Index) | ⛔ `main.default` / `ds_<uuid>` — el nombre va dentro |
| **Carbon, el norte** | `catalog.schema.table` (Index) | ✅ `{env}.w_{workspace}` / `ds_{uuid}` |

El principio ya está escrito en `lib/lakehouse/opaque-namespace.ts`:

> **El namespace físico debe espejar lo INMUTABLE (el tenant), no lo EDITABLE (la
> taxonomía).**

### ⭐ Y lo que esto RESUELVE, más allá de renombrar

Prohibir el renombrado —decisión legítima del owner— **quita el síntoma, no el coste**:

1. La fórmula `{catalog.slug}.{schema.slug}` existe **en dos lenguajes** (TS y Python) y
   se mantiene a mano. **Ya se rompió una vez** (F3: DuckDB y ml-runner apuntando a
   tablas distintas).
2. **Dos sistemas se declaran autoridad** del namespace (Index y Lakekeeper) — de ahí el
   pin defensivo de `datasets.iceberg_namespace`.
3. ⭐⭐ **OpenFGA hereda jerárquicamente sobre namespaces.** Con el namespace espejando la
   taxonomía, la tenencia **no es aplicable en el catálogo**; con `w_<workspace>` sí.
   **Es lo que hoy deja la gobernanza de usuario en 0 grants** (§5 del sustrato).
4. ⭐ **Los fantasmas dejan de ser posibles**: el namespace de destino existe siempre
   (uno por inquilino), así que el hecho ② no puede repetirse.
5. ⭐ **Crear un catálogo o un esquema vuelve a ser lo que debe ser: una fila en Index.**
   No hay nada físico que crear ⇒ el hecho ⑤ **desaparece en vez de arreglarse**.

---

## 4 · Lo que ya está construido, y por qué no sirve todavía

| | Estado | Lo que le falta |
|---|---|---|
| **N·0** un solo resolvedor | 🏁 hecho (`7dd8035`) — 8 sitios migrados | — |
| **N·1** romper el espejo | 🏁 hecho, **gate 6/6 verde en vivo** (se renombró un esquema y la lectura siguió) | ⛔ **INERTE**: `LAKEHOUSE_OPAQUE_NS_WORKSPACES` no existe en Vercel · `LAKEHOUSE_ENV` tampoco |
| `_ensure_namespace` | 🏁 crea el namespace y sus padres | — |

### ⛔ Y el hueco que hace que encenderlo hoy NO resuelva el caso del owner

`opaqueNamespaceFor` tiene **un solo llamante**: `iceberg-native-write.ts:132` — ingesta y
pipelines. **El `CREATE TABLE` del SQL Editor va por `table-materialise.ts`**, que estampa
`normalizeNamespace(input.namespace)`, es decir **el namespace que vino en el SQL**.

⇒ Con N·1 encendido tal cual, `CREATE TABLE test.test1.item` desde el editor **seguiría
fallando igual**. Es la razón por la que este documento existe en vez de un `vercel env add`.

---

## 5 · Las fases, con su gate

| | Qué | Gate |
|---|---|---|
| **N·3** | ⭐ **medir si un catálogo/esquema nuevo funciona** | 🏁 `n3-namespace-nuevo.ts` — **NO**, y el punto de rotura es un `INSERT` sin efecto físico (hecho ⑤) |
| **N·3·a** | ⭐⭐ **el token de entorno, decidido y ÚNICO** — resolver la divergencia ⑪ **antes** de acuñar nada | una sonda que afirme que Vercel, Railway y lo provisionado dicen **lo mismo**. ⚠️ Bloquea todo lo demás: el token se acuña **permanente** en cada tabla nueva |
| **N·3·b** | **cubrir el SEGUNDO camino de nacimiento**: `opaqueNamespaceFor` en `table-materialise.ts` | `n3-namespace-nuevo.ts` **en verde**: `CREATE` + `UPDATE` + `SELECT` sobre `test.test1` |
| **N·3·c** | **encender el canary sobre UN workspace** (`LAKEHOUSE_OPAQUE_NS_WORKSPACES=<id>`, nunca `*`) | el mismo N·3, contra ese workspace, **más** el censo físico enseñando `{env}.w_<hex>` recién creado |
| **N·3·d** | ⚠️ **el control negativo**: un workspace SIN canary sigue naciendo en el espejo, sin regresión | dos corridas de N·3, una por régimen |
| **N·4** | **retirar la fórmula del espejo** + trinquete que impida reintroducirla | `check:` propio, en frío |
| **N·5** | ⭐ **la coordenada lógica pasa a GOBERNARSE** — hoy se tira (hecho ⑥): `test.test1.item` y `otro.cosa.item` resuelven al mismo dataset | un gate que exija que una coordenada equivocada **falle**, no que resuelva |
| **N·6** | *(horizonte)* `catalog = warehouse`, el mapeo canónico | reabrir con ⑫ medido: el coste **no** es el obstáculo; la mudanza sí |

⭐ **N·3·a va primero y no se puede saltar.** El resto son reversibles; **el token no**:
`datasets.iceberg_namespace` se pinea al commitear, así que un token mal elegido es
permanente para esa tabla y deshacerlo **es copiar bytes**.

⚠️ **N·5 es el que más sorprende y el que más importa a largo plazo.** Hoy el tercer
nivel del nombre es **decorativo en el camino de lectura**. Con el namespace opaco, la
coordenada deja de tener respaldo físico y pasa a depender **enteramente** de que Index la
valide. Si N·5 no entra, `catalog.schema` es un adorno con aspecto de frontera — que es
peor que no tenerlo.

---

## 6 · Las decisiones del owner (no de implementación)

| | La pregunta | Por qué no la decide el código |
|---|---|---|
| ⭐ **El token de entorno** | Vercel no lo tiene · Railway dice `prod` · el workspace activo está provisionado como `test`. ¿Cuál es EL token? | Se acuña **permanente**. Elegir mal no se deshace sin mover bytes |
| **La coordenada lógica** | ¿`test.test1.item` con la coordenada equivocada **falla** o resuelve igual? | Hacerla fallar rompe queries que hoy funcionan por accidente |
| **`dedicated_storage`** | ¿Se encienden los 8 warehouses por inquilino? | Encenderlo dirige al inquilino a su warehouse **vacío**: la mudanza es **copiar bytes** (Lakekeeper valida el `key-prefix` antes de leer la metadata ⇒ `register_table` no adopta cross-warehouse) |

---

## 7 · Los costes, declarados

| | |
|---|---|
| ⚠️ **El token se acuña permanente** | mitigado por N·3·a (decidirlo antes) y por el canary por workspace, **nunca global** |
| ⚠️ **El canary por workspace mezcla dos regímenes** | a propósito: es lo que permite el control negativo de N·3·d. El coste es que el censo tiene dos formas a la vez durante la transición |
| ⚠️ **N·5 puede romper queries que hoy funcionan** | porque hoy funcionan **por accidente** (la coordenada se tira). Es una corrección, y se declara como tal |
| ⚠️ **`LAKEHOUSE_ENV` en Vercel desbloquea `/api/organization/storage`** | hoy esa ruta **falla**; ponerlo la arregla. No arma el provisioning: el webhook de Clerk **encola** y el worker ya tiene el token (hecho ⑩) |

---

## 8 · Lo que este documento NO decide

| | |
|---|---|
| **Si `catalog` pasa a ser `warehouse`** | es N·6. ⑫ retira el argumento del coste, pero la mudanza de los datos sigue siendo el obstáculo |
| **Renombrar** | el owner decidió que no se permite. Este approach **no depende** de esa decisión: resuelve los otros cuatro costes igual |
| **La UI del Warehouse** | qué enseña y cómo, fuera de alcance |

---

## 9 · Los comandos

```bash
# en frío / contra Index
npx dotenv -e .env.local -- npx tsx scripts/warehouse/ns-censo.ts        # taxonomía en Index
npx dotenv -e .env.local -- npx tsx scripts/warehouse/ns-fisicos.ts      # namespaces REALES
npx dotenv -e .env.local -- npx tsx scripts/warehouse/n2-que-es-w-uuid.ts # las 3 cadenas
npx dotenv -e .env.local -- npx tsx scripts/governance/n3-namespace-nuevo.ts  # ⭐ el gate

# contra el motor (port-forward al puente)
npx tsx scripts/bridge/n1-coste-n-catalogos.ts    # el coste de N catálogos
```

⚠️ **`ListNamespaces` NO es recursivo**: sin `?parent=` sólo devuelve el primer nivel, y
`main` sale con 0 tablas mientras `main.default` tiene 99. Leerlo sin recorrer los hijos
concluye que el warehouse está casi vacío — falso, y es la trampa nº1 de este censo.
