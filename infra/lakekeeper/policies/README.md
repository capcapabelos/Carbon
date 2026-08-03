# Políticas de autorización del warehouse (Cedar)

Políticas [Cedar](https://www.cedarpolicy.com/) para el catálogo Lakekeeper.
Approach y decisión: [warehouse-authorization.md](../../../docs/architecture/warehouse-authorization.md).

## Por qué viven en el repo

Porque **una política en un fichero es una decisión legible en un diff**. Se revisa como
cualquier otro cambio, se despliega con el código, y se puede razonar sin consultar el
estado de un servicio. La alternativa —OpenFGA— guarda los permisos como un grafo de
relaciones en un store: estado opaco que no aparece en ninguna revisión.

Es la misma disciplina que los cinco trinquetes de la plataforma: la regla se ve en la
revisión.

## Estado: **escritas, NO activas**

El catálogo corre con `authz-backend: allow-all`. Estas políticas no están en vigor.

Activarlas es la Fase C del approach, y **no es un paso trivial**: mal hecho deja el
warehouse inaccesible para los servicios.

## Antes de activar

**1 · Identidades separadas (Fase A) — ✅ CREADAS Y SUSTITUIDAS (2026-08-03).**

Los tres clientes existen en Keycloak (realm `lakehouse`), están dados de alta en
Lakekeeper y **sus ids reales ya están puestos en `warehouse.cedar`**:

| Cliente | Id en Lakekeeper | Quién lo usa · dónde corre |
|---|---|---|
| `lakekeeper-warehouse-writer` | `oidc~21a12588-76ec-4da6-bee6-5fef4345d91a` | warehouse-writer · Railway |
| `lakekeeper-duck-server` | `oidc~c3219179-5134-4f44-94e3-0afdb32f7af8` | duck-server · Railway |
| `lakekeeper-trino` | `oidc~4ae04c42-32c1-497f-8549-c9c9aa2417e2` | Trino · **VM de GCP, fuera de Railway** |
| `lakekeeper-operator` | `oidc~8cd1e1be-f1df-465d-8de1-466af0486d75` | humanos y scripts · `.env.local` |
| *(el compartido, que se retira)* `lakekeeper-ml-runner` | `oidc~b3f95571-eaf6-48f5-a201-378f75ffdb1b` | — |

> **Un cliente de Keycloak es una IDENTIDAD, no un servicio.** No corre en ningún
> sitio: es un nombre y un secreto que algo ya existente usa para demostrar quién
> es. Nunca hay que desplegar nada para dar de alta una identidad — se mete en el
> entorno de lo que ya corre.

> 🔎 **Hallazgo de la Fase A, para no perder media hora la próxima vez:** un
> cliente recién creado en Keycloak da **404 `UserNotFound`** en `whoami`. No es
> un fallo de configuración — **Lakekeeper mantiene su propio registro de
> principals** y el alta ocurre en la primera llamada real al catálogo (la ficha
> lo dice: `"last-updated-with": "config-call-creation"`). El servicio se da de
> alta solo al arrancar con su credencial; para forzarlo antes:
> `FASE_A_PROVISION=true LAKEHOUSE_CATALOG_CREDENTIAL=… npx tsx scripts/governance/fase-a-identities.ts`

**Lo que queda de la Fase A: REPARTIRLAS.** Cada servicio de Railway debe pasar a
usar la suya en `LAKEHOUSE_CATALOG_CREDENTIAL`, y verificarse que sigue
funcionando — con `allow-all` puesto, el cambio debe ser transparente.

⚠️ **`lakekeeper-operator` no es un servicio y no se despliega en ningún sitio.**
Es la identidad de **los humanos y los scripts de operación** (las sondas, los
gates, los runbooks). Hoy todo eso corre con la credencial de `.env.local`, que
es la de `ml-runner` — es decir, **el trabajo de operación se hace con la
identidad del escritor**. Repartirla significa cambiar `.env.local`, no desplegar
nada.

⚠️ **Los cuatro tienen `is-instance-admin: false`.** Si al activar Cedar el
operador necesita administrar a nivel de servidor (y no sólo de warehouse), eso
es un flag **de Lakekeeper**, aparte de estas políticas.

**2 · Validar los nombres de acción.** Están inferidos del schema documentado, no
verificados contra la instalación (ver la cabecera del `.cedar`). Una acción inexistente
que Cedar ignore en vez de rechazar convierte un `forbid` en decoración.

**3 · Activar y verificar en positivo Y en negativo.**

```
LAKEKEEPER__AUTHZ_BACKEND=cedar
LAKEKEEPER__CEDAR__POLICY_SOURCES__LOCAL_FILES=<ruta a este directorio>
```

- [ ] `warehouse-writer` **escribe** (facade-smoke en verde)
- [ ] `duck-server` **lee**
- [ ] `duck-server` **NO puede commitear** ← sin esta, sólo has cambiado una variable

Esa última no es ceremonia: en esta misma línea de trabajo, un token que decía
`read-only` resultó escribir, y sólo se supo al intentarlo.

**Rollback:** volver a `allow-all` es una variable de entorno.
