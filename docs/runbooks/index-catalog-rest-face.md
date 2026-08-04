# Runbook · Encender la cara Iceberg REST de Index Catalog (C5 · N·3a)

> # 🏁 **CERRADO — los cinco pasos, el 2026-08-04.**
>
> Un motor externo (Trino) entra por la cara, **el camino directo al catálogo está
> cerrado** para él, y **lee R2 con una credencial que acuña la puerta**: acotada a
> esa tabla y con caducidad. No le queda ninguna llave permanente.
> Ancla: [index-catalog-sota.md](../architecture/index-catalog-sota.md) §6·C5 ·
> [storage-tenancy-approach.md](../architecture/storage-tenancy-approach.md).
>
> ⚠️ **La frase que resumía el riesgo, y por qué ya no aplica:** *mientras los
> motores puedan seguir apuntando a Lakekeeper directamente, esta puerta es una
> puerta con la pared al lado.* La pared se tiró en ⑤ — pero **no como estaba
> escrito**: no con la red (la cara vive en Vercel, fuera de la red privada) sino
> con la **audiencia del token**. Ver §5.
>
> **Lo que este runbook conserva y sigue valiendo:** el orden, que no es
> negociable; los tres bloqueantes de §0-bis, que no se veían leyendo el código; y
> el gate negativo, que es lo único que distingue gobernar de cambiar una URL.

---

## 0 · Lo que ya está construido

| Pieza | Qué hace |
|---|---|
| `app/api/iceberg/v1/[...path]` | La superficie. Un despachador, no un endpoint por operación |
| `lib/governance/catalog-route.ts` | Traduce ruta+método → operación gobernada. **Lo que no sabe traducir, no lo sirve** |
| `lib/governance/catalog-principal.ts` | Valida el token **de Keycloak** (firma contra JWKS). No emitimos identidad |
| `lib/governance/catalog-tenant.ts` | ⭐ **En nombre de qué inquilino** habla el motor — el `prefix` de la spec |
| `lib/governance/catalog-upstream.ts` | Cómo habla la cara con Lakekeeper: credencial y prefijo del warehouse |
| `lib/governance/catalog-authz.ts` | Decide con C3, registra con C2, resuelve la cadena de C1 |
| `scripts/governance/c5-grants-seed.ts` | Siembra la cadena de privilegios (paso ②) · `--apply` · `--revoke` |
| `scripts/governance/c5-face-gate.ts` | ⭐ El gate del camino ENTERO, con token real. En proceso o `--base <url>` |

**Se enciende con una variable, y por defecto la cara devuelve 404:**

```bash
ENABLE_INDEX_REST_CATALOG=true
```

---

## 0-bis · ⚠️ Los tres bloqueantes que aparecieron al medirla (2026-08-03)

La cara estaba escrita, pero **no había atravesado nunca su propio camino**. Al
hacerlo con un token real, los tres primeros intentos fallaron — y ninguno de los
tres se veía leyendo el código:

| | Qué pasaba | Cómo se veía | Arreglo |
|---|---|---|---|
| **A** | El inquilino se sacaba del NOMBRE del namespace (`{env}.w_{ws}`), pero los namespaces vivos son `main.default` / `main.test`. Y `listNamespaces` —el `SHOW SCHEMAS`— **no lleva namespace**, así que no había de dónde sacarlo nunca | **403 en toda operación de namespace** | El **`prefix` de la spec** — abajo |
| **B** | La cara reenviaba con `LAKEHOUSE_CATALOG_TOKEN`, **una variable que no existe en Carbon** (todos los servicios usan `LAKEHOUSE_CATALOG_CREDENTIAL` + Keycloak). Lakekeeper contesta `401 MissingAuthorizationHeader` sin cabecera | 401 del catálogo, que el motor lee como *«no me dejan»* | `catalog-upstream.ts` pide el token con `client_credentials` y lo cachea |
| **C** | Lakekeeper sólo sirve `/v1/{prefix}/namespaces/…`, con `prefix` = su warehouse-id (viene en `defaults` de su `/v1/config`). La cara reenviaba sin él | **404 con cuerpo vacío** — se lee como «la tabla no existe» | La cara **estampa el prefijo del destino** al salir |

> **La lección, y es la de siempre en este repo:** *el código estaba escrito y
> probado por unidades; lo que no existía era el camino.* Un gate que llama al
> autorizador prueba que la puerta decide bien. Sólo un e2e que la atraviese
> prueba que la puerta ABRE.

### ⭐ El contrato nuevo: el inquilino viaja en el `prefix`

No es invención nuestra: es **el mecanismo de multi-inquilino de Iceberg REST**,
el mismo que usa Lakekeeper para su warehouse.

```
  motor → GET /api/iceberg/v1/config?warehouse=w_<workspace sin guiones>
  cara  → { "overrides": { "prefix": "w_<…>", … } }
  motor → GET /api/iceberg/v1/w_<…>/namespaces/main%1Fdefault/tables/ds_<uuid>
```

Tres cosas se ganan, y la tercera es la que cierra el agujero:

- el inquilino viaja en **todas** las operaciones, incluida `listNamespaces`;
- la gobernanza **deja de depender del nombre del namespace** ⇒ `main.default`
  sigue valiendo tal cual y **la migración N·1 deja de ser un bloqueante** de esto;
- el motor lo declara **explícitamente** — un plano que adivina el inquilino es
  uno que un día sirve al que no era (la misma decisión que C4 con `?workspace=`).

Y lo que **no** cambia: el prefijo **declara, no autoriza**. Nombrar `w_<X>` no da
acceso a `X`; lo da el grant. Nombrar la tabla de otro bajo tu prefijo es **403 y
queda anotado** como `cross-tenant` — es el intento denegado más valioso que
registra la puerta.

**Dos dividendos que salieron de aquí:**

- `listNamespaces` **filtra por pertenencia**: el catálogo destino tiene
  namespaces que no son de este inquilino (`bench`, `datasets`) y la cara ya no
  los enseña. Autorizar el acceso y regalar el mapa era media puerta.
- El motor **no sabe nada de Lakekeeper**: nuestro prefijo se *sustituye* por el
  suyo al reenviar. El día que se re-cree el warehouse, cambia una variable aquí
  y ningún motor se entera.

---

## 1 · El orden. No es negociable

```
① Fase A: identidades separadas en Keycloak      ✅ HECHO (2026-08-03)
② Poblar la cadena de C3 para esas identidades   ✅ HECHO (2026-08-03) — 21 grants
③ Encender la cara REST (ENABLE_INDEX_REST_CATALOG)   ✅ HECHO (2026-08-04) — 16 verdes en prod
④ Repuntar UN motor a la cara nueva              ✅ HECHO (2026-08-04) — Trino, con 403 real
⑤ ⭐ QUE SEA EL ÚNICO CAMINO                     ✅ HECHO (2026-08-04) — trino directo = 401
```

**Por qué ⑤ va al final:** si se cierra la red antes de que la cara funcione, todo
el warehouse queda inaccesible de golpe — writer incluido. Y por qué no puede
quedarse sin hacer: sin ⑤, un motor con credenciales de catálogo sigue teniendo
el camino viejo abierto.

---

## 2 · Paso ② — la cadena de privilegios · ✅ HECHO

```bash
npx dotenv -e .env.local -- npx tsx scripts/governance/c5-grants-seed.ts --apply
```

Sembrado sobre el único workspace con datasets (`7b500f4d…`, 112 tablas). **21
grants, 5 catalog roles, 4 principal roles** — y el `principal_id` es el
`client_id` de Keycloak tal cual, que es lo que la cara saca del `azp` del token:

| Identidad | Puede |
|---|---|
| `lakekeeper-warehouse-writer` | `CATALOG_MANAGE_CONTENT` en el workspace — crear, soltar, commitear, leer |
| `lakekeeper-duck-server` | leer metadata **y datos** de todo el workspace. Nada de escritura |
| `lakekeeper-trino` | **listar** todo el workspace · **leer sólo el schema `default`** |
| `lakekeeper-operator` | administrar el warehouse **y** los permisos (`MANAGE_ACCESS` va aparte) |

> ### ⭐ El schema `test` se queda SIN grant para Trino, y es a propósito
>
> **Sin una tabla sin grant, el canario no puede probar nada** — el gate de ④ pide
> que «una tabla SIN grant devuelva 403», y si todo está concedido, encender la
> cara sólo ha cambiado una URL. El control negativo es parte del diseño.
>
> **Consecuencia que hay que ver venir:** cuando Trino entre por la cara,
> OpenMetadata **dejará de perfilar las 21 tablas de `main.test`**. Es el primer
> efecto real de la gobernanza, y es el que se busca.

**Rollback:** `--revoke --apply` (los grants son filas).

⚠️ **Este script escribe en Postgres, no por la API de control**, y es la única
vez que eso es correcto: C4 exige `WORKSPACE_MANAGE_ACCESS` para conceder, y el
primer grant no puede pasar por la puerta que él mismo abre. **A partir de aquí,
todo lo demás va por C4.**

---

## 3 · Paso ③ — encender

En Vercel (el proyecto de Carbon), variables de entorno:

```bash
ENABLE_INDEX_REST_CATALOG=true
ENABLE_ACCESS_EVENTS=true          # sin esto la puerta decide pero no deja constancia
```

Y **comprobar que estas tres ya están** en ese mismo entorno — son las que la
cara usa para hablar con Lakekeeper, y su ausencia es el bloqueante **B**:

```bash
LAKEHOUSE_REST_URI                  = https://heroic-victory-production-41dd.up.railway.app/catalog
LAKEHOUSE_CATALOG_CREDENTIAL        = <client_id>:<secret>
LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI = https://charming-consideration-production.up.railway.app/realms/lakehouse/protocol/openid-connect/token
```

> **¿Con qué identidad habla la cara?** Hoy, con la que se le ponga en
> `LAKEHOUSE_CATALOG_CREDENTIAL`. Lo correcto es **una propia**
> (`lakekeeper-index-catalog`), no reutilizar la de un servicio: la cara es el
> único que hablará con Lakekeeper cuando se cierre la red, y en un incidente sus
> llamadas tienen que distinguirse. Es Fase A aplicada a la puerta.

**Gate de ③** — el mismo que ya corre en verde en local:

```bash
npx dotenv -e .env.local -- npx tsx scripts/governance/c5-face-gate.ts --base https://<carbon>
```

---

## 3-bis · ⚠️ El que tapaba la puerta, y no era el catálogo

Encender `ENABLE_INDEX_REST_CATALOG` no bastó: **cada petición de un motor moría
con un 404 antes de llegar a la cara**. La causa estaba en
[`proxy.ts`](../../proxy.ts) — el middleware de Clerk, que en Next 16 se llama
`proxy.ts` y no `middleware.ts`:

```js
if (!isPublicRoute(req)) { await auth.protect(); }   // Clerk responde 404, no 401
```

La cara valida **tokens de Keycloak**, no sesiones de Clerk; un motor externo no
tiene ni puede tener una. Arreglo: `/api/iceberg(.*)` y `/api/management(.*)` en
`isPublicRoute` — el mismo caso que la SDK, que ya estaba ahí con su aviso.

> **Y la lección de diagnóstico, que costó cuatro hipótesis falsas:** un `curl`
> no lleva sesión, así que **todo** lo que Clerk tapa parece «no desplegado». Se
> descartaron por medición el dominio, la caché, el Build Command y `vercel.json`
> — los cuatro sanos. Lo que rompió el empate fue el log de runtime: `/api/recents`
> a **200 desde el navegador** y `/api/health` a **404 desde curl**, en el mismo
> minuto. Ningún build al que le falten rutas produce eso.

---

## 4 · Paso ④ — el canario · ✅ HECHO (2026-08-04)

El candidato es **Trino**, por dos razones: ya habla Iceberg REST con OAuth2
contra Keycloak (no hay que enseñarle nada nuevo), y **sirve a OpenMetadata, no
al camino principal de Carbon** — si se rompe, no cae producto.

En [`infra/openmetadata/trino/catalog/lakehouse.properties`](../../infra/openmetadata/trino/catalog/lakehouse.properties),
**dos líneas**:

```properties
# antes: iceberg.rest-catalog.uri=https://heroic-victory-…/catalog
iceberg.rest-catalog.uri=https://<carbon>/api/iceberg
# antes: iceberg.rest-catalog.warehouse=lakehouse
iceberg.rest-catalog.warehouse=w_7b500f4dcd7b44be8850f44eaae192d7
```

La segunda es el contrato nuevo: **el `warehouse` que Trino declara es el
inquilino**, y la cara se lo devuelve como `prefix`. El resto de la configuración
**no cambia** — el token lo sigue pidiendo a Keycloak, porque Index Catalog
acepta exactamente los mismos.

⚠️ **El SSH a la VM de OpenMetadata está muerto** (la VM se reconstruyó y cambió
la clave de host). Hay que re-añadir la pública desde la consola de GCP **antes**
de este paso — ver [[om-vm-ssh-access]] y `warehouse-authorization.md §4`.

**Gate del canario** — corriendo el gate **con la credencial de Trino**, que es lo
que activa el control negativo:

```bash
TRINO_LAKEKEEPER_CREDENTIAL=… \
LAKEHOUSE_CATALOG_CREDENTIAL="$TRINO_LAKEKEEPER_CREDENTIAL" \
npx dotenv -e .env.local -- npx tsx scripts/governance/c5-face-gate.ts --base https://<carbon>
```

**Resultado, medido en vivo el 2026-08-04:**

| Gate | Antes (Lakekeeper) | Después (Index Catalog) |
|---|---|---|
| `SHOW SCHEMAS` | `bench` · `datasets` · `main` · `main.default` · `main.test` · `test` · `test.w_7b50…` | **`main` · `main.default` · `main.test`** ✅ |
| tablas en `main.default` / `main.test` | 78 / 45 | **78 / 45** — idénticas ✅ |
| `DESCRIBE` en `main.default` (con grant) | ok | **ok** ✅ |
| `DESCRIBE` en `main.test` (sin grant) | ok | **falla** ✅ |
| el intento denegado, en `access_events` | *(no existía)* | `no-privilege:VIEW_READ_PROPERTIES` ✅ |

⭐ **Ojo al primer renglón: `SHOW SCHEMAS` NO lista lo mismo, y ése es el punto.**
El gate original pedía paridad porque se escribió antes de que la cara filtrara.
Desaparecieron `bench`, `datasets` y `test.w_…`: son namespaces del warehouse que
**no son de este inquilino**, y hasta hoy Trino los veía. Autorizar el acceso y
regalar el mapa era media puerta.

Y el registro del canario en sus primeros minutos: **17 `ok` · 1 `denied`**, todos
con `actor_id = lakekeeper-trino` y `engine = Apache-HttpClient/5.6.2 (Java/25.0.3)`.
Es la primera vez que un motor externo aparece en la auditoría de Carbon.

⚠️ **Consecuencia buscada:** OpenMetadata deja de perfilar `main.test`. No es un
fallo de la ingesta — es el grant.

---

## 5 · Paso ⑤ — que la puerta sea el ÚNICO camino · ✅ **HECHO (2026-08-04)**

> **Cerrado en la autenticación, con `LAKEKEEPER__OPENID_AUDIENCE=lakekeeper`.**
> Los cinco clientes internos llevan un *audience mapper* en Keycloak; `lakekeeper-trino`
> no. Medido en vivo al activarlo, en la misma vuelta de sondeo:
>
> ```
> [4] operator=200  trino=200  cara=200
> [5] operator=200  trino=401  cara=200   ⇐ la audiencia entra en vigor
> ```
>
> Y el gate, con el motor real y no con `curl`:
>
> | | |
> |---|---|
> | ① `trino` **directo** a Lakekeeper | **401** — el camino viejo está cerrado |
> | ② `trino` **por la cara** | **200** — sigue leyendo, gobernado y auditado |
> | ③ `duck-server` directo | **200** — el SQL Editor no se entera |
> | Trino en la VM: `SHOW SCHEMAS` | `main` · `main.default` · `main.test` |
> | Trino en la VM: `DESCRIBE` en `main.default` | devuelve el esquema |
>
> **La frase que cierra el runbook:** *la puerta ya no es una convención.* Hasta hoy
> Trino entraba por ella porque se lo pedimos; ahora es el único sitio por donde puede.
>
> ⚠️ **Lo que este cierre NO da, y hay que decirlo:** es todo-o-nada **por identidad**.
> El catálogo no puede negarle el commit a `duck-server` — esa regla vive sólo en Index
> (C3) y el gate la marca como hueco abierto. Para aplicarla también abajo harían falta
> OpenFGA o el build comercial de Lakekeeper.
>
> **Los cinco clientes con audiencia:** `index-catalog` · `warehouse-writer` ·
> `duck-server` · `operator` · **`lakekeeper-ui`** ← el que se olvida: la interfaz de
> Lakekeeper usa su propio cliente, y sin la audiencia se pierde el acceso a la UI sin
> que nada apunte a esto como causa.
>
> **Rollback:** quitar `LAKEKEEPER__OPENID_AUDIENCE`. Una variable.

> ### 🔴 CORRECCIÓN (2026-08-04, medida): **Cedar NO existe en el build OSS de Lakekeeper**
>
> Se activó `LAKEKEEPER__AUTHZ_BACKEND=cedar` con la política dentro del contenedor, y
> el proceso arrancó **sin una sola queja** escribiendo `Using AllowAll authorizer`.
> La causa está en el código de la v0.13.0 que corremos:
>
> - el workspace sólo tiene `crates/authz-openfga` — **no hay crate de Cedar**;
> - el binario resuelve `AuthZBackend::External(e) if e == "openfga"` y para cualquier
>   otro valor hace `bail!("Unsupported authz backend")`.
>
> La documentación de Lakekeeper describe Cedar y las release notes lo anuncian en
> 0.13.0, pero **la distribución Apache-2.0 no lo lleva** (encaja con el `license-status`
> de `/management/v1/info`): es de su build comercial.
>
> ⚠️ **El modo de fallo es el peor que hay: una configuración que parece aplicada y no
> lo está.** Servicio verde, variable correcta byte a byte, fichero en su sitio, y la
> autorización apagada. Sólo lo cazó tener el gate **calibrado contra el estado
> permisivo** — si el gate no supiera distinguir «permitido» de «denegado», esto se
> habría dado por cerrado.
>
> ⇒ Tumba una premisa de la decisión **P2**: *«Cedar compone mejor que OpenFGA porque es
> una librería embebida y no un servicio»*. Cierto como diseño, **falso como capacidad
> disponible**.
>
> ### ⭐ El plan que sí se puede ejecutar: cerrar en la AUTENTICACIÓN
>
> Lakekeeper tiene `LAKEKEEPER__OPENID_AUDIENCE`: **rechaza todo token cuya audiencia no
> sea la esperada**, antes de mirar permisos. Y en Keycloak la audiencia se concede por
> cliente. Entonces:
>
> - `index-catalog`, `warehouse-writer`, `duck-server` y `operator` la reciben → siguen entrando;
> - **`trino` no la recibe → Lakekeeper le rechaza el token**, y no hace falta autorizador;
> - y su token **sigue valiendo en nuestra cara**, que verifica la firma contra el JWKS
>   y no mira la audiencia.
>
> Eso cumple el objetivo de ⑤ —que la puerta sea el único camino— sin un cuarto
> servicio, sin licencia y sin migración.
>
> **Su límite, dicho claro:** es todo-o-nada **por identidad**, no por acción. El
> catálogo deja de poder negarle el commit a `duck-server`. Pero esa regla ya vive
> arriba (C3: `duck-server` no tiene `TABLE_WRITE_DATA`) y el gate la declara como hueco
> abierto en vez de fingir que la cubre.
>
> **⚠️ EL ORDEN, y es el mismo tipo de trampa que ②-⑤:** poner `OPENID_AUDIENCE` antes
> de que las identidades internas lleven esa audiencia deja el catálogo inaccesible
> **para todas ellas, el escritor incluido** — y el síntoma parecería del escritor.
> Por eso el gate mide la audiencia de cada identidad ANTES de tocar nada:
>
> ```bash
> npx dotenv -e .env.local -- npx tsx scripts/governance/c5-cedar-gate.ts
> ```
>
> 1. Keycloak → cada cliente interno → *Client scopes* → `<cliente>-dedicated` →
>    *Add mapper* → *By configuration* → **Audience** → *Included Custom Audience* =
>    `lakekeeper`, con *Add to access token* activado. **A `trino` no se le pone.**
> 2. Correr el gate: las cuatro internas en verde, `trino` en verde por no llevarla.
> 3. Sólo entonces, en Railway: `LAKEKEEPER__OPENID_AUDIENCE=lakekeeper`.
> 4. Gate otra vez: ① pasa a **401** y ② sigue en **200**.
>
> **Rollback:** quitar `LAKEKEEPER__OPENID_AUDIENCE`. Una variable.

<details><summary>El plan de Cedar, conservado porque la política sigue escrita y vale el día que haya un autorizador</summary>

> ### El plan CAMBIÓ de forma: no se cierra con la red, se cierra con Cedar
>
> El paso ⑤ decía «quitarle a Lakekeeper el dominio público y dejarlo en la red
> privada de Railway». **No se puede: la cara vive en Vercel, que está fuera de
> esa red privada.** Cerrar el dominio dejaría sin catálogo a la propia puerta —y
> con ella al SQL Editor— mientras `warehouse-writer` y `duck-server`, que sí son
> de Railway, seguirían tan tranquilos. El firewall no distingue lo que hay que
> distinguir.
>
> **Lo que sí lo distingue es la identidad.** Activar Cedar en Lakekeeper
> (`authz-backend`, hoy en `allow-all`) y permitir sólo a `lakekeeper-index-catalog`,
> `warehouse-writer` y `duck-server` — **prohibiendo a `lakekeeper-trino`**. A partir
> de ahí el único camino con permisos para un motor externo es la cara, que es lo
> que ⑤ perseguía desde el principio. Las políticas están escritas y con los
> nombres de acción validados en [`infra/lakekeeper/policies/`](../../infra/lakekeeper/policies/);
> les falta la entrada de la identidad de la cara y el primer gate negativo.
>
> **El gate de ⑤, y es negativo:** con la credencial de Trino, hablar **directamente**
> con Lakekeeper tiene que fallar, mientras la misma consulta por `app.paladio.io`
> sigue funcionando. Hasta que eso pase, Trino entra por la puerta **porque se lo
> pedimos, no porque no le quede otra**.

</details>

<details><summary>El plan original (cerrar la red), conservado porque su tabla de olvidos sigue valiendo</summary>

En Railway, el servicio de Lakekeeper: quitar el dominio público y dejarlo sólo
en la red privada del proyecto. Los tres clientes internos (`warehouse-writer`,
`duck-server`, y Carbon) pasan a resolverlo por su nombre privado.

⚠️ **Los que se olvidan, y rompen de formas distintas:**

| Quién | Síntoma si se olvida |
|---|---|
| **La VM de OpenMetadata** (Trino) | está FUERA de Railway ⇒ pierde el catálogo entero. Es el que obliga a decidir: o entra por la cara REST (paso ④) o necesita una vía explícita |
| `duck-server` | el SQL Editor deja de resolver tablas |
| `warehouse-writer` | **toda escritura muere**, y el síntoma parece del writer |
| Los scripts de operación (`warehouse-infra-probe`, gates, **`c5-face-gate` en proceso**) | dejan de correr desde local — hay que decidir si eso es aceptable o hace falta un túnel |

**Prueba de que se cerró de verdad**, y es la única que vale:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://heroic-victory-production-41dd.up.railway.app/health
# esperado: fallo de conexión / 000 — NO un 200
```

Un `200` ahí significa que la puerta sigue teniendo la pared al lado.

</details>

---

## 6 · Rollback

Cada paso se deshace solo y en orden inverso:

| Falla en… | Deshacer |
|---|---|
| ⑤ | volver a exponer el dominio de Lakekeeper (1 clic) |
| ④ | devolver la URI **y el warehouse** de Trino a Lakekeeper (las dos líneas) |
| ③ | `ENABLE_INDEX_REST_CATALOG=false` → la cara vuelve a devolver 404 |
| ② | `c5-grants-seed.ts --revoke --apply` |
| ① | las identidades nuevas conviven con la vieja; nada obliga a usarlas |

---

## 7 · Lo que este runbook NO cubre

- ~~**El vending de credenciales acotadas** (`N·3b`)~~ → ✅ **HECHO el 2026-08-04, y por
  aquí.** La cara ya no se limita a reenviar `X-Iceberg-Access-Delegation`: **acuña ella la
  credencial**, acotada al prefijo de esa tabla y con caducidad, detrás de
  `TABLE_READ_DATA`. Lo que estaba roto era el vending de *Lakekeeper* contra R2
  ([lakekeeper#1630](https://github.com/lakekeeper/lakekeeper/issues/1630)), no la
  Temp-Credentials API de R2. Trino lee sin ninguna llave permanente.
  Ver [storage-tenancy-approach.md](../architecture/storage-tenancy-approach.md).
- **El filtrado por tabla en `listTables`**: hoy se autoriza la operación a nivel de
  namespace y la respuesta se reenvía entera. (El de `listNamespaces` **sí** entró:
  ver §0-bis.) Filtrar tabla a tabla cuesta una consulta por lote y entra cuando el
  namespace deje de ser mono-inquilino.
- **Una identidad propia para la cara** (`lakekeeper-index-catalog`): ver §3.
- **Activar Cedar** en Lakekeeper: es la defensa en profundidad de la frontera de
  almacenamiento, y va por su propio approach ([warehouse-authorization.md](../architecture/warehouse-authorization.md)).
