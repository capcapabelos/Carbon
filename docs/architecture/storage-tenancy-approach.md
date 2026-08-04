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

**F1 · Provisión, idempotente y por script.** Por organización: bucket
`carbon-w-<workspace sin guiones>` + token de R2 acotado **a ese bucket**. El script se
puede volver a correr y no duplica nada; y **el alta de una organización nueva pasa a
incluirlo**, que es el «creando tu espacio…» que hoy no existe.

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

## 3-bis · ⚠️ El riesgo que hay que medir en las primeras horas de F1

**¿Cuántos tokens de API admite la cuenta?** Un token por organización significa que el
número de organizaciones que la plataforma puede tener **está acotado por un límite de
Cloudflare**, no por el producto. Si ese tope es del orden de decenas, el diseño no
escala y hay que saberlo con tres organizaciones, no con trescientas.

Se mide creando los primeros y consultando el límite documentado de la cuenta. **Es el
primer entregable de F1**, antes de escribir el script de provisión: si el tope es bajo,
la alternativa es un token por *grupo* de organizaciones —lo que degrada el aislamiento a
grupos— o pedir ampliación a Cloudflare. Mejor descubrirlo ahora.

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
