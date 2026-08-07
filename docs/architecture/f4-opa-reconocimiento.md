# F4 · Reconocimiento del terreno — **la premisa del runbook es falsa**

> **2026-08-06.** Escrito ANTES de proponer nada, porque la duda era legítima: *«no sé en
> qué estado está OpenFGA ni Cedar, ni si están activos ninguno de los dos»*.
>
> **La respuesta corta: ninguno de los dos está activo, y uno de ellos NO SE PUEDE
> activar.** Todo lo de aquí está medido contra Railway, el catálogo vivo y el repo.

---

## 1 · Lo que dice el runbook, y por qué no se sostiene

[trino-absorcion.md §6](../runbooks/trino-absorcion.md):

> *«**Lakekeeper publica un bridge OPA oficial** que traduce sus permisos OpenFGA al
> formato que Trino espera. **No hay que escribir políticas desde cero.**»*

Las dos frases dependen de una premisa: **que tengamos permisos en OpenFGA**. Medido:

| Pieza | Estado **medido** |
|---|---|
| **`LAKEKEEPER__AUTHZ_BACKEND`** | **`allowall`** ⇒ **Lakekeeper NO autoriza nada hoy** |
| **OpenFGA** | ❌ **no desplegado** — ni servicio en Railway, ni una sola variable `LAKEKEEPER__OPENFGA__*` |
| **Cedar** | políticas escritas y versionadas (`infra/lakekeeper/policies/warehouse.cedar`, 6 `permit` · 3 `forbid`)… **e IMPOSIBLES de activar** |
| **El bridge OPA** | traduce **OpenFGA** — que está **vacío**. ⇒ traduciría **nada** |

⇒ **`No hay que escribir políticas desde cero` es falso.** Sí hay que escribirlas.

---

## 2 · Cedar: la trampa ya documentada, y es la peor clase de fallo

`infra/lakekeeper/policies/README.md`, medido el 2026-08-04 contra la v0.13.0 que
corremos:

- con `LAKEKEEPER__AUTHZ_BACKEND=cedar` y la política dentro del contenedor, **el proceso
  arranca sin una sola queja** y escribe `Using AllowAll authorizer`;
- en el código de Lakekeeper: el workspace sólo tiene **`crates/authz-openfga`**, no hay
  crate de Cedar, y el binario hace `bail!("Unsupported authz backend")` para todo lo que
  no sea `openfga`;
- la documentación lo describe y las release notes lo anuncian — **pero la distribución
  Apache-2.0 no lo lleva.** Es de su build **comercial**.

> ⚠️ **«Una configuración que parece aplicada y no lo está.»** Es el modo de fallo más
> caro que existe, y sólo lo cazó tener el gate calibrado contra el estado permisivo.
> **La variable sigue puesta hoy** (`LAKEKEEPER__CEDAR__POLICY_SOURCES__LOCAL_FILES`)
> junto a `AUTHZ_BACKEND=allowall` — es decir, **el fichero de política está desplegado y
> nadie lo lee**.

---

## 3 · ⭐ Pero hay una buena noticia, y la verifiqué en vivo

**El paso que Cedar debía cerrar YA ESTÁ CERRADO — por otra vía.** Medido hoy:

```
lakekeeper-trino     aud="account"   →  Lakekeeper directo:  401
lakekeeper-operator  aud=<otro>      →  Lakekeeper directo:  400 (autentica)
```

`LAKEKEEPER__OPENID_AUDIENCE=lakekeeper` exige que el token traiga esa audiencia. El de
`lakekeeper-trino` trae `aud: account` ⇒ **Trino NO PUEDE hablar directamente con
Lakekeeper.** Tiene que entrar por la cara.

> **Es exactamente el `forbid` de Trino de la política Cedar** —*«⭐ NADA. `forbid` sobre
> toda acción»*— **conseguido en la AUTENTICACIÓN en vez de en la autorización.** Es
> todo-o-nada por identidad en vez de por acción, y para este objetivo **basta**.
>
> Y lo encontré sin buscarlo: en F2 intenté consultar Lakekeeper con el token de Trino
> para un diagnóstico y me dio 401. Lo atribuí a *«el token no vale contra Lakekeeper»* y
> seguí. **Era la gobernanza funcionando.**

## 4 · Y la autorización que SÍ aplica hoy es la NUESTRA

Demostrado en F2, no razonado:

| | |
|---|---|
| `lakekeeper-trino` sobre `main.default` | **200**, lee los bytes |
| `lakekeeper-trino` sobre `main.my_first_project` | **403 · falta `TABLE_READ_PROPERTIES`** |
| `CREATE TABLE` | **403 · falta `TABLE_CREATE`** |
| `INSERT` | **`Access Denied` de S3** — la credencial acuñada es read-only |

⇒ **La cara + `principal_grants` de Index ya discriminan por schema dentro del mismo
inquilino.** No es una promesa: son los gates de F2.

---

## 5 · ⇒ Las tres salidas para F4

> # 🔴 LA RECOMENDACIÓN DE ESTA SECCIÓN QUEDÓ SUSTITUIDA — ver [catalogo-como-origen-del-grafo.md](catalogo-como-origen-del-grafo.md)
>
> Abajo se recomienda **B** (OPA alimentado por Index) y se descarta **A** (OpenFGA)
> llamándolo *«un store opaco que duplica `principal_grants`»*.
>
> **Ese descarte estaba mal fundado.** Es cierto **si la autorización fuera el fin**; es
> **falso** cuando el fin es un **grafo de contexto que HEREDA del catálogo**: OpenFGA es
> ReBAC, y la herencia por relación es **el mecanismo de la tesis de producto**, no un
> detalle de implementación. Con B habría que programar esa herencia a mano.
>
> ⇒ **Gana A.** Y tres hechos verificados después lo refuerzan: el **bridge OPA es OSS**
> (ficheros Rego, no como Cedar) · la **herencia bottom-up resuelve C2/C3 nativamente**
> (*«only items in the direct path are presented to users»*) · y en la edición OSS
> **OpenFGA es el único backend**, así que no había alternativa real.
>
> Se deja lo de abajo porque el **terreno medido (§1-§4) sigue siendo válido y es lo que
> importa**: `allowall`, Cedar imposible, el bridge vacío sin OpenFGA, y el paso ⑤ ya
> cerrado por audiencia.

| | Salida | Qué cuesta | Veredicto |
|---|---|---|---|
| **A** | **Desplegar OpenFGA** + poblar el grafo + usar el bridge oficial | un servicio más · **y poblar los permisos en un store opaco**, duplicando lo que ya está en `principal_grants` | ⭐ **LA ELEGIDA** *(ver el bloque de arriba — este veredicto era erróneo)* |
| **B** | **OPA con políticas alimentadas por INDEX** | escribir las políticas (Rego) y un endpoint/bundle que sirva los grants | ❌ descartada: **no da herencia topológica**, y la herencia es el mecanismo de la tesis |
| **C** | Comprar el build **comercial** de Lakekeeper (Cedar) | licencia | decisión de negocio, no de arquitectura |

### Por qué B encaja tan bien — y no es una racionalización

Tres piezas ya están puestas y **hablan el mismo idioma**:

1. **El principal coincide.** F3·a dejó `SELECT current_user` → **`trino-junction`**, que
   es **exactamente** el `principal_grants.principal_id` de Index. Sin traducción.
2. **Los grants ya existen y ya discriminan** (§4) — 21 filas en el workspace, con el
   control negativo incluido.
3. **El modelo de privilegios ya es de tres niveles** (`CATALOG_*`, `SCHEMA_*`, `TABLE_*`),
   que es la forma que OPA necesita para responder a Trino.

⇒ **F4·B no construye una capa nueva: le pone brazo ejecutor a la que ya decide.**

> ### ⚠️ Y lo que B **no** resuelve, dicho antes de empezar
>
> **Row filters y column masks NO salen de `principal_grants`.** Los grants dicen
> *«puede leer esta tabla»*; un row filter dice *«ve sólo las filas donde `region =
> 'norte'`»*. **Eso es un modelo de datos que Index HOY NO TIENE** — no hay tabla de
> políticas de fila.
>
> Y es justo la capacidad por la que el runbook adopta OPA (*«row filters y column masks
> **no se pueden precalcular en Node**, porque dependen de la fila»*). ⇒ **F4 se parte**:
>
> - **F4·a — paridad**: OPA responde lo que la cara ya decide (allow/deny por tabla).
>   Sin capacidad nueva, pero **cierra el motor** y valida el camino entero.
> - **F4·b — la capacidad nueva**: row filters y column masks. **Exige diseñar y añadir
>   el modelo de políticas de fila en Index**, que hoy no existe.

---

## 6 · Lo que hay que decidir

1. **¿A, B o C?** Recomendación: **B**, y por coherencia con el viraje, no por descarte.
2. **¿Se acepta la partición F4·a / F4·b?** La primera es cableado; la segunda es **una
   capacidad de producto nueva** en Index, y merece su propio approach.
3. **⚠️ Limpieza pendiente, independiente de todo lo anterior:** hoy conviven
   `AUTHZ_BACKEND=allowall` **y** `CEDAR__POLICY_SOURCES__LOCAL_FILES` apuntando a un
   fichero. **Una configuración que sugiere una protección que no existe** es la trampa
   del §2 esperando a la próxima persona. O se quita la variable de Cedar, o el README
   se enlaza desde ella.

> ### 📌 Y una corrección al corpus que hay que propagar
>
> Varios documentos afirman que **«Lakekeeper autoriza con OpenFGA»** y lo usan como
> argumento (p. ej. el bonus de tenencia del namespace opaco en
> [index-n0-n2-approach.md §3](index-n0-n2-approach.md): *«OpenFGA hace herencia
> jerárquica sobre namespaces»*).
>
> **Es cierto como capacidad del producto y FALSO como capacidad desplegada**: nuestro
> Lakekeeper corre en `allowall`. Ese «bonus» **no está cobrado**, y ningún plan debe
> apoyarse en él sin desplegar OpenFGA primero. *(Es el mismo error que §3.1 de
> [trino-openmetadata-warehouse.md](trino-openmetadata-warehouse.md) ya tiene escrito:
> «se midió una implementación y se concluyó sobre una capacidad» — aquí, al revés.)*

---

*Cruza con: [../runbooks/trino-absorcion.md](../runbooks/trino-absorcion.md) (§6, que esto
corrige) · [warehouse-authorization.md](warehouse-authorization.md) ·
[`infra/lakekeeper/policies/README.md`](../../infra/lakekeeper/policies/README.md) (el
diagnóstico de Cedar) · [trino-first-viraje.md](trino-first-viraje.md) (por qué B).*
