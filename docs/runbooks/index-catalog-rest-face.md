# Runbook · Encender la cara Iceberg REST de Index Catalog (C5 · N·3a)

> **Estado: ② HECHO. La cara FUNCIONA extremo a extremo, medida en vivo.**
> Lo que queda es infraestructura (③④⑤), y el orden importa más que los pasos.
> Ancla: [index-catalog-sota.md](../architecture/index-catalog-sota.md) §6·C5.
>
> ⚠️ **La frase que resume el riesgo:** *mientras los motores puedan seguir
> apuntando a Lakekeeper directamente, esta puerta es una puerta con la pared al
> lado.* Encenderla sin cerrar la red no gobierna nada — sólo añade un camino más.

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
③ Encender la cara REST (ENABLE_INDEX_REST_CATALOG)   ← Vercel
④ Repuntar UN motor a la cara nueva              ← canario (Trino)
⑤ ⭐ CERRAR LA RED a Lakekeeper                  ← aquí, y no antes, empieza a gobernar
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

## 4 · Paso ④ — el canario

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

- [ ] `SHOW SCHEMAS` sigue listando lo mismo;
- [ ] una tabla con grant se lee;
- [ ] **una tabla SIN grant devuelve 403** ← sin esta, sólo has cambiado una URL;
- [ ] el intento denegado aparece en `access_events` con su razón.

---

## 5 · Paso ⑤ — cerrar la red

**Lakekeeper deja de ser alcanzable desde fuera; sólo Carbon habla con él.**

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

- **El vending de credenciales acotadas** (`N·3b`): bloqueado por la Temp-Credentials
  API de R2 ([lakekeeper#1630](https://github.com/lakekeeper/lakekeeper/issues/1630)).
  La cara autoriza `X-Iceberg-Access-Delegation` y lo reenvía; lo que Lakekeeper
  devuelva es asunto suyo.
- **El filtrado por tabla en `listTables`**: hoy se autoriza la operación a nivel de
  namespace y la respuesta se reenvía entera. (El de `listNamespaces` **sí** entró:
  ver §0-bis.) Filtrar tabla a tabla cuesta una consulta por lote y entra cuando el
  namespace deje de ser mono-inquilino.
- **Una identidad propia para la cara** (`lakekeeper-index-catalog`): ver §3.
- **Activar Cedar** en Lakekeeper: es la defensa en profundidad de la frontera de
  almacenamiento, y va por su propio approach ([warehouse-authorization.md](../architecture/warehouse-authorization.md)).
