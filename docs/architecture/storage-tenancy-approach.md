# Bucket y llave por organización — el aislamiento del almacenamiento

> **Estado: approach. Nada implementado.** Sucede a [index-catalog-rest-face.md](../runbooks/index-catalog-rest-face.md),
> que cerró el camino del **catálogo**. Éste cierra el del **almacenamiento**, que es
> la capa donde hoy la tenencia sigue siendo lógica.
>
> Cruza con: [warehouse-storage-perimeter](storage-perimeter.md) · [warehouse-authorization.md](warehouse-authorization.md) · [agentic-data-cloud.md](agentic-data-cloud.md)

---

## 0 · Lo medido (2026-08-04, en vivo)

| | |
|---|---|
| Warehouses en Lakekeeper | **1** — `lakehouse` |
| Su storage profile | bucket `lakehouse` · `key-prefix: warehouse` · `sts-enabled: **false**` · soft-delete 7 d |
| Datasets | 112, **todos de un workspace** (`7b500f4d…`); hay 4 workspaces |
| Ficheros del repo que nombran bucket o llaves | **19** (TS y Python) |
| Tokens de R2 | se acotan **por bucket, no por prefijo**; el scoping por prefijo sólo existe en la API de *temporary credentials* — la que está rota para nosotros ([lakekeeper#1630](https://github.com/lakekeeper/lakekeeper/issues/1630)) |
| La cara Iceberg REST | resuelve y **cachea UN** prefijo de warehouse (`upstreamPrefix()`) |

### F0 · El censo de Cloudflare (2026-08-04)

**Un solo bucket: `lakehouse`.** Y cuatro tokens:

| Token | Alcance | Permiso | Quién |
|---|---|---|---|
| `R2 Account Token writer` | bucket `lakehouse` | Object **Read & Write** | warehouse-writer |
| `R2 Account Token` | bucket `lakehouse` | Object Read only | duck-server |
| `R2 Account Token Trino` | bucket `lakehouse` | Object Read only | Trino |
| 🔴 `Cloudflare Agent Token - 2026-06-30` | **All buckets** | Admin Read only | *(de usuario, sin dueño declarado)* |

Dos lecturas, y la segunda no la buscábamos:

- **la higiene de partida es buena**: los tres tokens de servicio ya están acotados al
  bucket y separados por permiso — el de escritura es uno solo;
- 🔴 **hay un token comodín sobre TODOS los buckets.** Hoy da igual porque sólo hay uno;
  **el día que existan buckets por organización, ese token los verá todos por
  construcción, incluidos los que aún no existen.** Es un token *de usuario* (muere si
  el usuario sale de la organización) y `Admin Read` no lee objetos, pero es exactamente
  la clase de comodín que convierte el aislamiento en aparente. **Revisar quién lo usa y
  retirarlo entra en F1, no en «algún día».**

**El hecho que ordena el diseño:** en Lakekeeper, **el bucket y su credencial son una
propiedad del *warehouse***. No del namespace, no de la tabla. Así que «un bucket por
organización» se dice, en el modelo que ya usamos, **«un warehouse por organización»** —
y eso arrastra una consecuencia buena y una incómoda:

- **buena:** la llave deja de vivir en el entorno de cada motor y pasa a vivir **en el
  catálogo**, cifrada (`LAKEKEEPER__PG_ENCRYPTION_KEY`). Es donde debe estar;
- **incómoda:** nuestra cara asume un único warehouse. Eso hay que deshacerlo.

---

## 1 · La pregunta que decide todo lo demás: **¿quién sostiene la llave?**

Crear buckets es la parte fácil. Lo difícil es que la llave de cada organización llegue
al motor que la necesita sin volver a convertirse en lo que estamos quitando: una llave
larga y compartida en el entorno de un servicio.

**A · Cada motor lleva la llave de cada organización.** No escala: son N organizaciones ×
M motores de variables de entorno, y basta una fuga para exponer un inquilino. Reintroduce
el problema con más piezas. **Descartada.**

**B · La llave vive en el catálogo y el motor la pide — el vending de la spec.** Es la
respuesta correcta y **está bloqueada**: R2 no soporta `actions` en su Temp-Credentials
API, y la ruta alternativa (remote signing) Trino no la implementa. Medido dos veces.

**C · ⭐ La llave vive en el catálogo y LA PUERTA la entrega al motor autorizado.**

Es B hecho por nosotros, y encaja con lo que ya está construido:

- la spec ya tiene el mecanismo: `loadTable` con `X-Iceberg-Access-Delegation` devuelve
  las credenciales dentro del `config` de la tabla — es literalmente cómo viaja el vending;
- **nuestra cara ya autoriza esa cabecera aparte**: `loadTable` pide
  `TABLE_READ_PROPERTIES`; con delegación pide **además `TABLE_READ_DATA`**. Ese
  privilegio existe desde C3 y hoy no abre nada — con esto pasa a decidir quién recibe llave;
- la granularidad que ganamos es **por organización**, no por tabla. Menos que el vending
  ideal, infinitamente más que hoy;
- y **degrada solo**: el día que R2 soporte `actions`, se sustituye lo que la puerta
  inyecta por lo que Lakekeeper venda, sin tocar a ningún motor.

> **La frase que lo resume:** hoy la llave es un secreto de despliegue; con esto pasa a
> ser **una respuesta autorizada y auditada**. Es el mismo movimiento que hicimos con el
> catálogo, una capa más abajo.

⚠️ **Y su límite, dicho ahora:** una vez el motor tiene la llave del bucket de su
organización, puede leer **todos** los bytes de esa organización, tenga grant o no sobre
cada tabla. El control por tabla sigue viviendo arriba. Esto no es una regresión —hoy esa
misma llave abre los bytes de **todas** las organizaciones— pero no hay que venderlo como
lo que no es.

---

## 2 · Las fases

**F0 · Reconocimiento en Cloudflare** *(no se puede medir desde el repo)*
Cuántos buckets hay, qué tokens existen y a qué están acotados, y si la cuenta tiene el
tope de buckets subido. El límite documentado es 1.000.000, pero hay cuentas con 1.000 por
defecto.

**F1 · ⭐ El spike de las credenciales temporales** *(sustituye a la provisión como primer
paso — ver §3-ter)*. Llamar a la Temp-Credentials API de R2 directamente, acotar por
prefijo, y **hacer un `GET` real de un objeto** con la credencial obtenida. Media hora, y
decide si el diseño es «credencial efímera por petición» o el repliegue de §3-quater.
Sólo si sale bien tiene sentido escribir la provisión: bucket
`carbon-w-<workspace sin guiones>` por organización, idempotente, con región, y **el alta
de una organización nueva pasa a incluirlo** — el «creando tu espacio…» que hoy no existe.

> **✅ F1 completo (2026-08-04):** el spike salió verde y la provisión está escrita —
> [`lib/storage/tenant-bucket.ts`](../../lib/storage/tenant-bucket.ts) (14 tests) y
> [`scripts/storage/provision-tenant-bucket.ts`](../../scripts/storage/provision-tenant-bucket.ts),
> con modo plan y `--apply` idempotente.
>
> **Una desviación deliberada del nombre:** se acuña `carbon-<env>-w-<workspace>`, no
> `carbon-w-<workspace>`. Dev y prod comparten la **misma cuenta de Cloudflare**, así que
> sin el token de entorno los dos despliegues resolverían al MISMO bucket para el mismo
> workspace — y el de test escribiría dentro del de producción sin que nada fallara. Es el
> problema que N·1 ya resolvió en los namespaces, y la respuesta es la misma.
>
> ⚠️ **Crear el bucket no aísla nada todavía.** Es espacio reservado hasta F2 (un
> warehouse por organización) y F3 (la cara resolviendo el prefijo por inquilino). El
> script lo dice al terminar, para que nadie confunda «provisionado» con «aislado».

**F2 · Un warehouse por organización en Lakekeeper**, con su storage profile apuntando a
su bucket y su credencial guardada ahí. Aquí la llave sale de los entornos.

**F3 · La cara deja de asumir un solo warehouse.** `upstreamPrefix()` pasa a resolver
—y cachear— **por inquilino**. Es pequeño y localizado, y sin él F2 no se puede servir.

**F4 · La puerta entrega la credencial** (opción C), detrás del privilegio
`TABLE_READ_DATA` que ya existe. Gate negativo obligatorio: **sin ese privilegio, la
petición con delegación no recibe llave** — ya está probado en `c5-catalog-gate`, aquí se
prueba de extremo a extremo.

**F5 · Migrar las 112 tablas existentes.** Copia de objetos entre buckets + re-registro en
el warehouse nuevo. Es la parte cara y la única con riesgo de pérdida. **Decisión abierta
—§3—: puede no hacerse.**

**F6 · ⭐ Retirar la llave global de los motores.** Igual que en la Fase A de identidades:
*crear las nuevas no separa nada — separar es que la vieja deje de servir para algo.*
Mientras la llave global exista en el entorno de un servicio, todo lo anterior es
decoración. El trinquete `check:storage-perimeter` es el sitio donde esto se fija.

---

## 3 · Las dos decisiones — ✅ **TOMADAS (2026-08-04)**

> **① Migración: piloto de 5 tablas, no las 112.** Y eso obliga a una secuencia que el
> approach no tenía, porque **durante la ventana un inquilino tendría tablas en DOS
> warehouses** — y la cara resuelve el warehouse *por inquilino*, no por tabla:
>
> 1. **Primero el camino, con datos que no duelen:** provisión + warehouse + **5 tablas
>    NUEVAS** en uno de los tres workspaces vacíos. Prueba la cadena entera —bucket,
>    llave, warehouse, cara, entrega de credencial, escritura y lectura— sin tocar
>    producción y sin el problema de los dos warehouses.
> 2. **Después la migración, con 5 tablas REALES.** Es lo único que prueba la copia y el
>    re-registro, que es la parte con riesgo de pérdida.
>
> Son dos gates distintos y fallan por motivos distintos; juntarlos es cómo un fallo de
> copia se diagnostica como un fallo de provisión.
>
> **② La región entra ya en la provisión**, aunque todas las organizaciones nazcan en la
> misma. Cuesta un campo ahora y otra migración después.

<details><summary>Cómo estaban planteadas</summary>

**① ¿Se migran las 112 tablas existentes, o sólo nacen así las nuevas?**
Migrar es copiar objetos y re-registrar, con una ventana en la que una tabla existe en dos
sitios. No migrar deja el bucket compartido vivo indefinidamente para el inquilino
histórico — que hoy es *el* inquilino con datos, así que «sólo las nuevas» significa que
el aislamiento no aplica a nada de lo que hay. **Recomendación: migrar, pero después de
F1-F4, y con el bucket viejo en sólo-lectura durante la ventana.**

**② ¿Bucket por organización, o también por región?**
La residencia del dato es lo que bloquea contratos en Europa, y R2 tiene *location hints*.
Decidirlo ahora cuesta un campo en la provisión; decidirlo después cuesta otra migración.
**Recomendación: el campo entra en F1 aunque todas las organizaciones nazcan en la misma
región.**

</details>

---

## 3-ter · 🔴 EL TECHO, MEDIDO — y por qué mejora el diseño

**Cloudflare admite 500 tokens de cuenta y 50 de usuario, y no está pensado para miles.**

Eso no son 500 organizaciones: si cada una necesita un token de escritura y otro de
lectura, el techo real ronda las **160-250**. Un producto no puede tener su límite de
clientes en la cuota de API de su proveedor de almacenamiento.

**Lo que cae NO es el bucket por organización — es el TOKEN por organización.** Y sin
token por organización sólo queda la forma que siempre fue la correcta: **credencial
efímera y acotada por petición**.

### La forma nueva

```
  UN token padre (todos los buckets, RW) ── vive SÓLO en la puerta, jamás en un motor
            │
            ├─ la puerta autoriza `loadTable` + delegación (TABLE_READ_DATA, C3)
            └─ y ACUÑA una credencial temporal acotada al prefijo de esa tabla, con TTL
                        │
                        ▼
              el motor recibe una llave que caduca y que sólo abre lo que pidió
```

Tres cosas cambian, y las tres a mejor:

- **el techo desaparece**: las credenciales temporales no son tokens de API;
- **el radio de daño se concentra**: la llave larga existe en **un** sitio —la puerta—
  en vez de en el entorno de cada motor;
- **la granularidad sube de organización a TABLA**: es más de lo que el bucket por
  organización iba a dar, porque el prefijo se puede acotar por petición.

⚠️ **Y hay que decir qué se midió y qué no.** Lo que se probó roto el 2026-07-09 fue el
**vending de Lakekeeper contra R2** (`actions` no soportadas, [lakekeeper#1630](https://github.com/lakekeeper/lakekeeper/issues/1630)):
es la implementación de un tercero llamando a esa API, no la API. La
[Temp-Credentials API de R2](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/)
**sí documenta acotado por prefijo y TTL**, y llamándola nosotros no nos ata la forma en
que Lakekeeper la usa.

### ✅ El spike, corrido — **3 verdes / 0 rojos (2026-08-04)**

`scripts/storage/r2-vending-spike.ts`, contra el R2 de producción:

```
   «inquilino A» : warehouse/019f1982-ce86-7aa1-afc6-91eac5dce76d/
   «inquilino B» : warehouse/019f19a0-127f-76a0-85c9-b9216b429c4a/

① credencial acuñada — caduca en 900 s
② 200 — lee un objeto DENTRO del prefijo (1.726 bytes)
③ ⭐ AccessDenied — y NO puede leer uno FUERA
```

> ## 🔴 Y esto corrige una premisa que cuatro documentos daban por cerrada
>
> *«R2 no soporta vending»* es **falso**. Lo verdadero, y es otra cosa: **el vending
> de Lakekeeper contra R2 está roto**. La Temp-Credentials API de R2, llamada
> directamente, **acuña credenciales acotadas por prefijo con TTL, y el acotado
> aísla de verdad** — medido con el control negativo, que es el único que vale.
>
> La deducción que se hizo en julio —«falló por aquí, luego no se puede»— es la
> misma forma de error que el 404 de Clerk de esta mañana: **se midió una
> implementación y se concluyó sobre una capacidad.**

⚠️ **Lo que el spike NO prueba, y es el siguiente gate:** que **los motores** sepan
consumir una credencial de sesión. DuckDB tiene `s3_session_token` y Trino lo soporta
por la vía de las vended credentials, pero **hasta que no se vea a Trino leer una tabla
con una llave temporal, esto está probado con un SDK, no con el producto.**

<details><summary>Cómo estaba planteado el spike antes de correrlo</summary>

**⇒ F1 pasa a ser un spike de media hora, y decide todo lo demás:** llamar a la
Temp-Credentials API directamente, obtener una credencial acotada a un prefijo, y hacer
un `GET` real de un objeto con ella. Si funciona, el diseño de arriba es el bueno y el
bucket por organización deja de ser el mecanismo de aislamiento para ser sólo la frontera
física. Si no funciona, el plan de repliegue está en §3-quater.

</details>

### §3-quater · El repliegue, si las credenciales temporales no sirven — *(no hace falta: el spike salió verde)*

Bucket + token por organización **como *tier*, no como arquitectura**: sirve para las
decenas de clientes que exigen aislamiento físico por contrato, y el resto se queda en
bucket compartido con aislamiento lógico (el que ya aplica la puerta). Es peor, es
honesto, y no ata el techo de clientes al de la cuota — porque sólo consumen token los
que lo pagan.

---

## 3-bis · ⚠️ El riesgo que había que medir — ✅ **MEDIDO (2026-08-04)**

**¿Cuántos tokens de API admite la cuenta?** Un token por organización significa que el
número de organizaciones que la plataforma puede tener **está acotado por un límite de
Cloudflare**, no por el producto. Si ese tope es del orden de decenas, el diseño no
escala y hay que saberlo con tres organizaciones, no con trescientas.

**Resultado: 500 tokens de cuenta · 50 de usuario · y el sistema no está diseñado para
miles**, ni siquiera pidiendo ampliación. El techo es real y la consecuencia está en
§3-ter.

> **La lección, que vale más que el dato:** esto se midió **antes** de escribir el script
> de provisión, y ha cambiado el diseño entero. Si se descubre con trescientos clientes
> en producción, no se cambia el diseño: se rehace la plataforma.

---

## 4 · Los gates

En positivo:
- [ ] `warehouse-writer` escribe en el bucket de su organización — `facade-smoke`;
- [ ] el SQL Editor lee;
- [ ] Trino sigue leyendo por la cara.

En negativo — **sin esto sólo se han creado buckets**:
- [ ] ⭐ con la llave de la organización **A**, un `GET` a un objeto de **B** falla;
- [ ] ⭐ una petición con `X-Iceberg-Access-Delegation` **sin `TABLE_READ_DATA` no recibe llave**;
- [ ] ningún servicio conserva la llave global (trinquete, no inspección a ojo).

---

## 5 · Lo que este approach NO cubre

- **El aislamiento de la capa semántica** (ontología, embeddings, contexto de agentes).
  Es la joya del producto y merece su propio approach: una recuperación mal acotada no da
  error, **devuelve contexto ajeno**.
- **La política de egress al LLM** — qué proveedor y qué región puede ver el dato de cada
  organización. La primitiva existe (`egress_policies`) y está vacía.
- **El *dedicated deployment* como tier.** No es arquitectura: es topología, y sólo se
  sostiene si todo lo del inquilino se sigue direccionando por su id.
