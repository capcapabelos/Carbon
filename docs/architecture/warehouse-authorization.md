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

## 2 · La decisión: **Cedar, no OpenFGA**

Lakekeeper ofrece tres backends. Descartado `allow-all` (es el problema), quedan dos:

| | OpenFGA | **Cedar** |
|---|---|---|
| Servicio aparte | **sí, uno más que operar** | **no — integrado en Lakekeeper** |
| Cómo se declara el permiso | grafo de relaciones en un store | **ficheros de política** |
| Puesta en marcha | `migrate` + `reconcile` + **re-bootstrap** + recrear grants a mano | configurar `LAKEKEEPER__CEDAR__POLICY_SOURCES__LOCAL_FILES` |
| Al migrar desde `allow-all` | la jerarquía se reconstruye, pero **ownership, grants y roles NO** | no hay nada que reconstruir: las políticas se escriben |
| Disponibilidad | OSS | integrado, sin servicio externo |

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

**Fase A · Separar identidades** *(sin riesgo, reversible, hoy)*
- [ ] Crear en Keycloak `lakekeeper-warehouse-writer` y `lakekeeper-duck-server`
- [ ] Cada servicio usa la suya en `LAKEHOUSE_CATALOG_CREDENTIAL`
- [ ] Verificar que **todo sigue funcionando** — con `allow-all` debe ser transparente
- [ ] `/management/v1/whoami` desde cada servicio devuelve una identidad distinta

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
