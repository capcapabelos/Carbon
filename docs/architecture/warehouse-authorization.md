# P2 · La autorización del warehouse — de la geografía a la lógica

> **El problema.** `authz-backend: allow-all`. Cualquier portador de un token puede hacer
> **cualquier cosa** sobre **cualquier tabla**. Hoy el daño está contenido por el
> [perímetro](storage-perimeter.md) — pero **la contención es geográfica, no lógica**:
> depende de que nadie más consiga las llaves, no de que se le nieguen.
>
> **Qué añade P2.** El perímetro dice *quién tiene la llave*. La autorización dice *qué se
> le permite a cada quién*. Son complementarios: sin perímetro la autorización no sirve
> (cualquiera va directo a R2); sin autorización el perímetro es todo lo que hay.
>
> ⚠️ **Esto es un APPROACH, no una ejecución.** Activar autorización mal deja el warehouse
> inaccesible para los servicios. Medido el 2026-07-31.

---

## 1 · El estado, medido

```
authz-backend            allow-all
roles                    []            ← ninguno definido
/management/v1/permissions  404        ← el endpoint no existe sin authorizer
```

**Identidades vivas en el catálogo:**

| Identidad | Tipo | Quién la usa |
|---|---|---|
| `service-account-lakekeeper-ml-runner` | `application` | **`ml-runner` Y `duck-server`** — y pronto `warehouse-writer` |
| `Victor Obregon` | `human` | la UI / operación |

⇒ **Los servicios comparten una sola identidad**, cuyo nombre además ya quedó rancio: se
llama `ml-runner` y va a usarla el servicio que precisamente estamos separando de él.
Mientras `allow-all` esté puesto da igual — pero es lo primero que hay que deshacer,
porque **sin identidades separadas no hay nada que autorizar de forma distinta.**

---

## 2 · La decisión: **Cedar, no OpenFGA** — 🔴 **CON UNA PREMISA CAÍDA (2026-08-04)**

> **Cedar no está en el build open-source de Lakekeeper.** Se intentó activar en
> producción sobre la v0.13.0: el proceso arranca sin quejarse y escribe `Using AllowAll
> authorizer`. En el código, el workspace sólo tiene `crates/authz-openfga` y el binario
> hace `bail!("Unsupported authz backend")` para cualquier valor que no sea `openfga`.
> La doc lo describe y las release notes lo anuncian en 0.13.0, pero la distribución
> Apache-2.0 no lo incluye — es de su build comercial.
>
> **Lo que sigue en pie de esta sección:** el modelo de permisos de §3 (quién puede qué)
> y el orden de §4. **Lo que cae:** *«Cedar compone mejor porque es una librería embebida
> y no un servicio»* — cierto como diseño, **falso como capacidad disponible**. Y con él
> cae *«Cedar permite escalonar»*: no hay nada que escalonar si no se puede cargar.
>
> **Lo que se hace en su lugar** (runbook C5 §5): cerrar el camino en la **autenticación**
> con `LAKEKEEPER__OPENID_AUDIENCE`, que es todo-o-nada por identidad. Las reglas por
> acción ya viven arriba, en Index Catalog (C3+C5) — el autorizador del catálogo siempre
> fue defensa en profundidad, no el punto de aplicación. Si algún día hacen falta ahí,
> las opciones son **OpenFGA** (sí está en OSS, reabre la comparación de abajo con
> información nueva) o el build comercial.

<details><summary>La decisión original, tal como se tomó el 2026-07-31</summary>

Lakekeeper ofrece tres backends. Descartado `allow-all` (es el problema), quedan dos:

| | OpenFGA | **Cedar** |
|---|---|---|
| Servicio aparte | **sí, uno más que operar** | **no — integrado en Lakekeeper** |
| Cómo se declara el permiso | grafo de relaciones en un store | **ficheros de política** |
| Puesta en marcha | `migrate` + `reconcile` + **re-bootstrap** + recrear grants a mano | configurar `LAKEKEEPER__CEDAR__POLICY_SOURCES__LOCAL_FILES` |
| Al migrar desde `allow-all` | la jerarquía se reconstruye, pero **ownership, grants y roles NO** | no hay nada que reconstruir: las políticas se escriben |
| Disponibilidad | OSS | ~~integrado, sin servicio externo~~ 🔴 **falso: no está en el build OSS** (medido 2026-08-04) |

**Cedar gana por dos razones, y la segunda pesa más que la primera:**

**① No añade un servicio.** OpenFGA sería una cuarta pieza de infraestructura que desplegar,
monitorizar y mantener disponible — y de la que dependería *cada* operación del catálogo.

**② Las políticas son FICHEROS.** Eso las hace versionables, revisables en un diff y
desplegables con el código. Es exactamente la disciplina que ya funciona en esta
plataforma: la regla se ve en la revisión, no en el estado de una base de datos. Un grafo
de relaciones en un store es un estado opaco; una política en el repo es una decisión
legible.

Y hay un tercer factor operativo: **Cedar permite escalonar**. Se escriben las políticas,
se prueban, y sólo entonces se activa la comprobación — mientras que el camino de OpenFGA
pasa por un re-bootstrap que reabre el acceso inicial.

</details>

---

## 3 · El modelo de permisos a escribir

Siguiendo el patrón que Databricks tiene bien resuelto
([baselines §P2](warehouse-industry-baselines.md)): **el permiso de sacar datos fuera no se
hereda de ningún otro.**

### Identidades (una por servicio, en Keycloak)

| Cliente | Servicio | Puede |
|---|---|---|
| `lakekeeper-warehouse-writer` | `warehouse-writer` | crear/soltar tablas · **commitear** · leer |
| `lakekeeper-duck-server` | `duck-server` | **leer** — nada más |
| `lakekeeper-operator` | humanos / scripts de operación | administrar |
| *(futuro)* `lakekeeper-edc` | connector Gaia-X | **entregar credenciales** — explícito y sólo sobre lo compartido |

Hoy los tres primeros son **uno solo**. Separarlos es el paso 1 y no requiere Cedar: se
puede hacer **antes**, con `allow-all` puesto, sin cambiar el comportamiento. Es la parte
reversible y sin riesgo.

### La política, en una frase por regla

```
· warehouse-writer  PUEDE  crear, commitear y soltar tablas en el warehouse `lakehouse`
· duck-server       PUEDE  leer tablas y metadata;  NO PUEDE  commitear ni soltar
· operator          PUEDE  administrar warehouse y permisos
· nadie             PUEDE  pedir credenciales vendidas — salvo declaración explícita
```

Esa última línea es el patrón de Databricks trasladado: aunque el vending esté hoy
apagado (P1), **la política debe negarlo por defecto** para que el día que se encienda no
lo herede nadie por ser dueño de una tabla.

---

## 4 · El orden, con el riesgo acotado

**Fase A · Separar identidades — ✅ CERRADA (2026-08-03)**
- [x] Identidades creadas en Keycloak y **dadas de alta en Lakekeeper**
- [x] Cada consumidor usa la suya en `LAKEHOUSE_CATALOG_CREDENTIAL`
- [x] `/management/v1/whoami` devuelve una identidad **distinta** para cada una
- [x] ⭐ **`LAKEHOUSE_CATALOG_CREDENTIAL` SUPRIMIDA de `ml-runner`** — lo que de verdad cierra la fase
- [x] Verificado que todo sigue funcionando

| Identidad | Id en Lakekeeper | Quién · dónde corre |
|---|---|---|
| `lakekeeper-warehouse-writer` | `oidc~21a12588-76ec-4da6-bee6-5fef4345d91a` | warehouse-writer · Railway |
| `lakekeeper-duck-server` | `oidc~c3219179-5134-4f44-94e3-0afdb32f7af8` | duck-server · Railway |
| `lakekeeper-trino` | `oidc~4ae04c42-32c1-497f-8549-c9c9aa2417e2` | Trino · **VM de GCP** |
| `lakekeeper-operator` | `oidc~8cd1e1be-f1df-465d-8de1-466af0486d75` | humanos y scripts · `.env.local` |

> ⭐ **Crear las nuevas no separa nada. Separar es que la vieja deje de servir.**
> Por eso la fase no se cierra con cuatro identidades: se cierra **quitándole la
> credencial a `ml-runner`**. Y era seguro por una razón medible, no por confianza:
> el único sitio del servicio que la lee es `app/lakehouse/writer.py`, el módulo
> que con `SERVICE_PROFILE=compute` **ya no monta**.

**La verificación, y no fue un health-check** *(«el proceso vive» no es «el camino
existe» — lección 4 de `legacy-plane-removal.md`)*:

| Prueba | Resultado |
|---|---|
| `facade-smoke` (write nativo → read/aggregate/schema + gobernanza propagada) | ✅ E2E completo |
| Los 5 gates de gobernanza en vivo | ✅ **73 verdes / 0 rojos** |
| Suites de `lib/{governance,compute,lakehouse}` | ✅ 342 tests |
| `ml-runner` `/health` | 200 *(dato de apoyo, no prueba)* |

**Pendiente, y es higiene:** rotar los **cinco** secretos (los cuatro nuevos y el
de `ml-runner`) — todos pasaron por un chat.

⚠️ **El SSH a la VM de OpenMetadata está muerto**: la VM se reconstruyó, cambió la
clave de host y nuestra pública ya no está en `authorized_keys`. Hay que
re-añadirla desde la consola de GCP — y hace falta antes del paso ⑤ de C5, porque
Trino es el único consumidor del catálogo que vive fuera de la red privada.

Con esto, el catálogo ya **sabe quién es quién** aunque todavía no le niegue nada. Y el
día del incidente, los logs distinguen qué servicio hizo qué — que es valor por sí solo.

**Fase B · Escribir las políticas** *(sin activarlas)*
- [ ] Políticas Cedar en el repo, versionadas
- [ ] Repasadas en un diff como cualquier otro cambio

**Fase C · Activar** *(el paso delicado)*
- [ ] `LAKEKEEPER__AUTHZ_BACKEND=cedar` + `…__CEDAR__POLICY_SOURCES__LOCAL_FILES`
- [ ] **Verificar en positivo Y en negativo**: que el writer escribe, que duck lee, **y que
      duck NO puede commitear**. Sin la comprobación negativa, sólo has cambiado una
      variable — es la misma lección que el token que decía read-only y escribía
- [ ] Un rollback preparado: volver a `allow-all` es una variable

---

## 5 · Lo que NO resuelve P2

**No sustituye al perímetro.** Cedar autoriza operaciones del *catálogo*; una vez un motor
tiene la credencial de R2, **habla con R2 directamente y Cedar no está en ese camino**. Por
eso el perímetro (quién tiene llaves) y la autorización (qué puede pedir al catálogo) son
capas distintas y hacen falta las dos.

Sólo el día que el vending funcione —y hoy R2 lo bloquea (P1)— el catálogo estaría en el
camino del dato y una sola capa bastaría.

---
*Cruza con: [storage-perimeter.md](storage-perimeter.md) (la capa de abajo) · [warehouse-industry-baselines.md](warehouse-industry-baselines.md) (el patrón de Databricks) · [warehouse-infrastructure-priorities.md](warehouse-infrastructure-priorities.md).*
